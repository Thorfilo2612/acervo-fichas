// Acervo · PRUEBA con IA (Supabase + Cloudflare Workers AI).
// La IA solo PROPONE: los muebles nuevos quedan como borradores y las fichas incompletas reciben sugerencias.
// Nada entra ni cambia en el inventario hasta que una persona lo aprueba en la app.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const URL_FOTOS = Deno.env.get('SUPABASE_URL') + '/storage/v1/object/public/fotos/';
const CF_CUENTA = Deno.env.get('CF_ACCOUNT_ID') || '';
const CF_CLAVE = Deno.env.get('CF_API_TOKEN') || '';
// Modelos de Cloudflare que miran fotos. El que se usa se elige con el ajuste «ia_modelo» (por defecto llama32).
const MODELOS: Record<string, string> = {
  llama32: '@cf/meta/llama-3.2-11b-vision-instruct',
  mistral: '@cf/mistralai/mistral-small-3.1-24b-instruct',
  gemma3: '@cf/google/gemma-3-12b-it',
  llama4: '@cf/meta/llama-4-scout-17b-16e-instruct',
};
const modeloActual = async () => { const v = await ajuste('ia_modelo'); return v && MODELOS[v.id] ? v.id : 'llama32'; };
// Respuestas vacías disfrazadas («No se ve», «No se puede leer»…): se dejan en blanco.
const BASURA = /^(no\s+(se\s+)?(ve|ven|lee|leen|puede|pueden|aprecia|distingue|hay|aplica|disponible|visible|identific|especific|indic|sabe)|desconocid|ningun[oa]?\b|n\/?a$|sin (dato|informaci|marca|modelo)|vac[ií]o|-+$|\?+$|no$)/i;
const NOTA_VACIA = /^(no hay (ninguna )?duda|ninguna|sin dudas|no tengo dudas|no se ve nada m[aá]s|no se observan? (daños|defectos)|todo (est[aá] )?claro)/i;
const QR_BASE = 'https://thorfilo2612.github.io/acervo-fichas/app-supabase/';
const FOTO_MAX = 2000000;
const IA_FOTO_MAX = 400000;
const CAMPOS = ['nombre', 'tipo', 'categoria', 'material', 'medidas', 'color', 'descripcion'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
};
class ErrorApp extends Error {
  codigo?: string;
  constructor(m: string, codigo?: string) { super(m); this.codigo = codigo; }
}
const limpio = (x: unknown) => String(x === undefined || x === null ? '' : x).replace(/\s+/g, ' ').trim();
const lower = (x: unknown) => limpio(x).toLowerCase();
const falla = (r: { error: { message: string } | null }) => { if (r.error) throw new ErrorApp(r.error.message); };
const sinNombre = (n: string) => /^sin nombre( · |$)/i.test(limpio(n));

/* ---------- Ajustes y sesión (la misma sesión que la app) ---------- */
type Listas = { ubicaciones: string[]; depositos: { nombre: string; ubic: string }[]; tipos: string[]; categorias: string[]; estados: string[] };
const memo: Record<string, { t: number; v: unknown }> = {};
async function enMemoria<T>(k: string, seg: number, fn: () => Promise<T>): Promise<T> {
  const x = memo[k];
  if (x && Date.now() - x.t < seg * 1000) return x.v as T;
  const v = await fn();
  memo[k] = { t: Date.now(), v };
  return v;
}
const ajuste = (clave: string) => enMemoria('aj:' + clave, 30, async () => {
  const r = await db.from('ajustes').select('valor').eq('clave', clave).maybeSingle(); falla(r);
  return r.data ? r.data.valor : null;
});
const listas = async (): Promise<Listas> => {
  const v = (await ajuste('listas')) || {};
  return { ubicaciones: v.ubicaciones || [], depositos: v.depositos || [], tipos: v.tipos || [], categorias: v.categorias || [], estados: v.estados || [] };
};
const admins = () => enMemoria('admins', 30, async () => {
  const r = await db.from('admins').select('email,nombre,rol,activo'); falla(r);
  return r.data as { email: string; nombre: string; rol: string; activo: boolean }[];
});
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
async function firma(datos: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(await ajuste('clave_sesion'))), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(datos))));
}
async function usuario(sesion: string) {
  const malo = () => new ErrorApp('Tu sesión terminó. Vuelve a entrar.', 'sesion');
  const partes = String(sesion || '').split('.');
  if (partes.length !== 2) throw malo();
  let datos = '';
  try { datos = deB64url(partes[0]); } catch { throw malo(); }
  if (await firma(datos) !== partes[1]) throw malo();
  const [email, vence] = datos.split('|');
  if (!(Number(vence) > Date.now())) throw malo();
  const a = (await admins()).find(x => x.email === email && x.activo);
  if (!a) throw new ErrorApp('Tu cuenta ya no tiene acceso.', 'sin_acceso');
  return { email, nombre: a.nombre || email.split('@')[0], rol: a.rol };
}
const puedeCambiar = (u: { rol: string }) => { if (u.rol === 'Solo consulta') throw new ErrorApp('Tu rol es «Solo consulta»: puedes ver, pero no hacer cambios.'); };

/* ---------- Fotos ---------- */
function bytesDeTexto(s: string, max: number) {
  const m = String(s || '').match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
  if (!m) throw new ErrorApp('La foto no se pudo leer. Toma otra.');
  if (s.length > max) throw new ErrorApp('La foto es demasiado grande. Toma otra.');
  return { tipo: m[1].toLowerCase(), bytes: Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)) };
}
async function subirFoto(texto: string) {
  let { tipo, bytes } = bytesDeTexto(texto, FOTO_MAX);
  if (!/^image\/(jpeg|png|webp|gif)$/.test(tipo)) tipo = 'image/jpeg';
  const ruta = 'm/' + crypto.randomUUID() + '.' + (tipo === 'image/jpeg' ? 'jpg' : tipo.split('/')[1]);
  const r = await db.storage.from('fotos').upload(ruta, bytes, { contentType: tipo, cacheControl: '31536000', upsert: false });
  if (r.error) throw new ErrorApp('No se pudo guardar la foto: ' + r.error.message);
  return ruta;
}

/* ---------- La IA (Cloudflare Workers AI) ---------- */
async function llamarIA(cuerpo: unknown, modelo = 'llama32') {
  if (!CF_CUENTA || !CF_CLAVE) throw new ErrorApp('Falta conectar la IA (los secretos CF_ACCOUNT_ID y CF_API_TOKEN en Supabase).', 'ia_config');
  const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(CF_CUENTA) + '/ai/run/' + MODELOS[modelo], {
    method: 'POST', headers: { Authorization: 'Bearer ' + CF_CLAVE, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.success) {
    const msj = ((j.errors || [])[0] || {}).message || ('HTTP ' + r.status);
    if (/agree|license/i.test(msj)) throw new ErrorApp('Falta aceptar la licencia del modelo de IA (una sola vez).', 'ia_licencia');
    if (r.status === 429 || /neuron|limit|quota|exceed/i.test(msj)) throw new ErrorApp('Se acabó la IA gratis de hoy. Mañana se renueva.', 'ia_limite');
    if (r.status === 401 || r.status === 403) throw new ErrorApp('Cloudflare rechazó la clave de la IA. Revisa los secretos en Supabase.', 'ia_config');
    throw new ErrorApp('La IA no respondió: ' + String(msj).slice(0, 200), 'ia_error:' + String(msj).slice(0, 400));
  }
  return j.result;
}

async function analizar(fotoIA: string, contexto: string, modeloPedido?: string) {
  const { bytes } = bytesDeTexto(fotoIA, IA_FOTO_MAX);
  const modelo = modeloPedido && MODELOS[modeloPedido] ? modeloPedido : await modeloActual();
  const L = await listas();
  const sistema = 'Eres un asistente que ayuda a hacer el inventario de muebles y equipos de una empresa en Venezuela. ' +
    'Miras UNA foto y describes SOLO lo que se ve, en español. No inventes marcas, modelos ni medidas que no se lean o no se vean claramente. ' +
    'Respondes SOLO con un objeto JSON, sin texto antes ni después.';
  const pedido = 'Describe el objeto principal de la foto para el inventario.' + (contexto ? ' ' + contexto : '') + '\n' +
    'Tipos que ya usa el inventario (elige uno si encaja): ' + L.tipos.slice(0, 80).join(', ') + '.\n' +
    'Categorías que ya usa (elige una si encaja): ' + L.categorias.slice(0, 40).join(', ') + '.\n' +
    'En cantidad pon cuántas unidades iguales se ven (un número). Devuelve exactamente este JSON, con comillas dobles:\n' +
    '{"nombre": "nombre corto y claro, por ejemplo Silla de comedor de madera o Cámara Hikvision DS-2CD1063G2", ' +
    '"tipo": "", "categoria": "", "material": "", "color": "", "medidas": "solo si se leen en la foto; si no, vacío", ' +
    '"descripcion": "una o dos frases con lo que se ve (estado, detalles, marca o modelo si se leen)", ' +
    '"marca": "solo si se lee", "modelo": "solo si se lee", "cantidad": 1, ' +
    '"dudas": ["nombres de los campos de los que no estás seguro"], "nota": "una frase corta sobre tus dudas, o vacío"}';
  const res = await llamarIA(modelo === 'llama32'
    ? { messages: [{ role: 'system', content: sistema }, { role: 'user', content: pedido }], image: Array.from(bytes), max_tokens: 500, temperature: 0.2 }
    : { messages: [{ role: 'system', content: sistema }, { role: 'user', content: [{ type: 'text', text: pedido }, { type: 'image_url', image_url: { url: fotoIA } }] }], max_tokens: 500, temperature: 0.2 },
    modelo);
  const resp = res && (res.response ?? res.output);
  let j: Record<string, unknown> = {};
  if (resp && typeof resp === 'object') j = resp as Record<string, unknown>;
  else {
    const texto = String(resp || '').replace(/```(json)?/gi, '');
    const i = texto.indexOf('{'), f = texto.lastIndexOf('}');
    const bruto = i >= 0 && f > i ? texto.slice(i, f + 1) : '';
    const intentos = [bruto, bruto.replace(/[“”«»]/g, '"').replace(/,\s*([}\]])/g, '$1'),
      bruto.replace(/[“”«»]/g, '"').replace(/,\s*([}\]])/g, '$1').replace(/:\s*([^"\[{\s][^,}\n]*?)\s*([,}])/g, (m0, v, fin) => /^(-?\d+(\.\d+)?|true|false|null)$/.test(v.trim()) ? m0 : ': ' + JSON.stringify(v.trim()) + fin)];
    let bien = false;
    for (const t of intentos) { if (!t) continue; try { j = JSON.parse(t); bien = true; break; } catch { /* sigue */ } }
    if (!bien) throw new ErrorApp('La IA respondió algo que no se pudo leer. Prueba de nuevo.', 'ia_error:' + texto.slice(0, 600));
  }
  const s = (k: string) => {
    let v = limpio(j[k]).slice(0, k === 'descripcion' ? 400 : 120);
    if (k === 'descripcion') v = v.replace(/[^.]*\b(no se (lee|leen|puede|pueden|ve|ven)|modelo no|marca no)[^.]*\.?/gi, '').trim();
    if (k === 'nota') return NOTA_VACIA.test(v) ? '' : v;
    return BASURA.test(v) ? '' : v;
  };
  const elegir = (v: string, lista: string[]) => lista.find(x => lower(x) === lower(v)) || v;
  const p = {
    nombre: s('nombre'), tipo: elegir(s('tipo'), L.tipos), categoria: elegir(s('categoria'), L.categorias),
    material: s('material'), color: s('color'), medidas: s('medidas'), descripcion: s('descripcion'),
    marca: s('marca'), modelo: s('modelo'),
    cantidad: Math.max(1, Math.min(999, Math.round(Number(j.cantidad) || 1))),
    dudas: (Array.isArray(j.dudas) ? j.dudas : []).map((x: unknown) => lower(x)).filter((x: string) => [...CAMPOS, 'cantidad', 'marca', 'modelo'].includes(x)),
    nota: s('nota'),
  };
  if (p.tipo && L.tipos.length && !L.tipos.some(x => lower(x) === lower(p.tipo)) && !p.dudas.includes('tipo')) p.dudas.push('tipo');
  if (p.categoria && L.categorias.length && !L.categorias.some(x => lower(x) === lower(p.categoria)) && !p.dudas.includes('categoria')) p.dudas.push('categoria');
  if (p.modelo && !lower(p.nombre).includes(lower(p.modelo)) && !lower(p.descripcion).includes(lower(p.modelo))) p.descripcion = (p.descripcion + ' Modelo ' + p.modelo + '.').trim();
  return Object.assign(p, { ia: modelo });
}

/* ---------- Cajas ---------- */
async function cajaCrear(u: any, q: any) {
  puedeCambiar(u);
  const nombre = limpio(q.nombre);
  if (!nombre) throw new ErrorApp('Escribe el nombre de la caja.');
  const L = await listas();
  const ub = L.ubicaciones.find(x => lower(x) === lower(q.ubicacion));
  if (!ub) throw new ErrorApp('Elige dónde está la caja.');
  let dep = '';
  if (limpio(q.deposito)) {
    const d = L.depositos.find(x => lower(x.nombre) === lower(q.deposito) && lower(x.ubic) === lower(ub));
    if (!d) throw new ErrorApp('El depósito «' + limpio(q.deposito) + '» no pertenece a ' + ub + '.');
    dep = d.nombre;
  }
  const r = await db.rpc('acv_caja_crear', { p: { nombre, almacen: ub, deposito: dep, qrBase: QR_BASE, usuario: u.nombre, correo: u.email } }); falla(r);
  return { ok: true, mensaje: 'Caja ' + r.data.codigo + ' «' + nombre + '» creada.', caja: r.data };
}

/* ---------- Borradores (muebles nuevos que propone la IA) ---------- */
async function borradorCrear(u: any, q: any) {
  puedeCambiar(u);
  const cajas = await db.from('cajas').select('codigo').ilike('codigo', limpio(q.caja).replace(/[%_\\]/g, '\\$&')); falla(cajas);
  if (!cajas.data!.length) throw new ErrorApp('No existe la caja ' + limpio(q.caja) + '.');
  if (!q.foto) throw new ErrorApp('Falta la foto.');
  const ruta = await subirFoto(q.foto);
  const ins = await db.from('borradores').insert({
    caja: cajas.data![0].codigo, foto: ruta, mini: /^data:image\//.test(q.mini || '') && q.mini.length <= 60000 ? q.mini : null,
    parecido: limpio(q.parecido).slice(0, 40), lote: limpio(q.lote).slice(0, 60), estado: 'analizando', creado_por: u.nombre, correo: u.email,
  }).select('id').single();
  if (ins.error) { await db.storage.from('fotos').remove([ruta]); throw new ErrorApp(ins.error.message); }
  return await analizarBorrador(ins.data.id, q.fotoIA || q.foto);
}
async function analizarBorrador(id: string, fotoIA: string) {
  let cambios: Record<string, unknown>;
  try {
    const p = await analizar(fotoIA, 'La foto la tomaron al guardar cosas dentro de una caja.');
    cambios = { estado: 'pendiente', propuesta: p, error: '' };
  } catch (e) {
    cambios = { estado: 'error', error: (e as Error).message, codigo_error: String((e as ErrorApp).codigo || '').split(':')[0] };
  }
  const r = await db.from('borradores').update(cambios).eq('id', id).select('*').single(); falla(r);
  return { ok: true, borrador: borradorDe(r.data) };
}
const borradorDe = (b: any) => ({
  id: b.id, caja: b.caja, foto: URL_FOTOS + b.foto, mini: b.mini || '', parecido: b.parecido || '', estado: b.estado,
  propuesta: b.propuesta || {}, error: b.error || '', codigoError: b.codigo_error || '', creado: b.creado, creadoPor: b.creado_por || '',
});
async function borradores() {
  const r = await db.from('borradores').select('*').order('creado'); falla(r);
  return { ok: true, borradores: r.data!.map(borradorDe) };
}
async function reanalizar(u: any, q: any) {
  puedeCambiar(u);
  if (!q.fotoIA) throw new ErrorApp('Falta la foto para la IA.');
  return analizarBorrador(String(q.id), q.fotoIA);
}
async function revisar(u: any, q: any) {
  puedeCambiar(u);
  const b = await db.from('borradores').select('*').eq('id', String(q.id)).maybeSingle(); falla(b);
  if (!b.data) throw new ErrorApp('Ese borrador ya no está (quizá otra persona lo revisó).', 'no_existe');
  if (q.decision === 'descartar') {
    falla(await db.from('borradores').delete().eq('id', b.data.id));
    await db.storage.from('fotos').remove([b.data.foto]);
    return { ok: true, mensaje: 'Descartado. No entró nada al inventario.' };
  }
  if (q.decision !== 'aprobar') throw new ErrorApp('Elige aprobar o descartar.');
  const d = q.datos || {};
  const L = await listas();
  const estado = L.estados.find(x => lower(x) === lower(d.estado)) || L.estados[0];
  const cant = Math.round(Number(d.cantidad));
  if (!Number.isInteger(cant) || cant <= 0) throw new ErrorApp('La cantidad debe ser un número entero mayor que 0.');
  const c = await db.from('cajas').select('codigo,nombre,almacen,deposito').eq('codigo', b.data.caja).single(); falla(c);
  const lugar = 'Caja ' + c.data.codigo + (c.data.nombre ? ' (' + c.data.nombre + ')' : '') + ' · ' + c.data.almacen + (c.data.deposito ? ' · ' + c.data.deposito : '');
  const p: Record<string, unknown> = {
    usuario: u.nombre, correo: u.email, id: b.data.id, codigo: '', ubic: c.data.almacen, dep: c.data.deposito, caja: c.data.codigo, lugar,
    cant, estado, foto_catalogo: '', foto_real: b.data.foto, mini: b.data.mini || '', qrBase: QR_BASE,
  };
  for (const k of CAMPOS) p[k] = limpio(d[k]).slice(0, k === 'descripcion' ? 600 : 160);
  const r = await db.rpc('acv_aprobar_borrador', { p }); falla(r);
  return { ok: true, mensaje: r.data.mensaje, codigo: r.data.codigo };
}

/* ---------- Sugerencias (fichas que ya están, con datos vacíos) ---------- */
const faltan = (m: any) => CAMPOS.filter(k => k === 'nombre' ? sinNombre(m.nombre) : !limpio(m[k]));
async function porSugerir(q: any) {
  const r = await db.from('muebles').select('codigo,nombre,tipo,categoria,material,medidas,color,descripcion,foto_catalogo,foto_real,orden').order('orden'); falla(r);
  const ya = await db.from('sugerencias').select('codigo'); falla(ya);
  const hechos = new Set(ya.data!.map((x: any) => x.codigo));
  const lista = r.data!.filter((m: any) => (m.foto_real || m.foto_catalogo) && !hechos.has(m.codigo) && faltan(m).filter(k => k !== 'medidas').length);
  const n = Math.min(Math.max(Number(q.limite) || 6, 1), 20);
  return { ok: true, quedan: lista.length, muebles: lista.slice(0, n).map((m: any) => ({ codigo: m.codigo, nombre: m.nombre, foto: URL_FOTOS + (m.foto_real || m.foto_catalogo), faltan: faltan(m) })) };
}
async function sugerirUno(u: any, q: any) {
  puedeCambiar(u);
  const r = await db.from('muebles').select('codigo,nombre,tipo,categoria,material,medidas,color,descripcion').ilike('codigo', limpio(q.codigo).replace(/[%_\\]/g, '\\$&')).maybeSingle(); falla(r);
  if (!r.data) throw new ErrorApp('No hay ningún mueble con el código ' + limpio(q.codigo) + '.', 'no_existe');
  const m = r.data as any;
  const contexto = 'Este mueble ya está en el inventario' + (sinNombre(m.nombre) ? '' : ' con el nombre «' + m.nombre + '»') + (m.tipo ? ', tipo ' + m.tipo : '') + '.';
  const p = await analizar(q.fotoIA, contexto);
  const campos: Record<string, string> = {};
  for (const k of faltan(m)) if ((p as any)[k]) campos[k] = (p as any)[k];
  const fila = { codigo: m.codigo, campos, dudas: p.dudas.filter((k: string) => k in campos), nota: p.nota, estado: Object.keys(campos).length ? 'pendiente' : 'sin_cambios' };
  falla(await db.from('sugerencias').insert(fila));
  return { ok: true, codigo: m.codigo, campos: Object.keys(campos) };
}
async function sugerencias() {
  const r = await db.from('sugerencias').select('id,codigo,campos,dudas,nota,creado,muebles(nombre,tipo,categoria,material,medidas,color,descripcion,mini,foto_real,foto_catalogo)').eq('estado', 'pendiente').order('id'); falla(r);
  return { ok: true, sugerencias: r.data!.map((s: any) => ({
    id: s.id, codigo: s.codigo, campos: s.campos || {}, dudas: s.dudas || [], nota: s.nota || '',
    actual: { nombre: s.muebles?.nombre, tipo: s.muebles?.tipo, categoria: s.muebles?.categoria, material: s.muebles?.material, medidas: s.muebles?.medidas, color: s.muebles?.color, descripcion: s.muebles?.descripcion },
    mini: s.muebles?.mini || '', foto: s.muebles ? URL_FOTOS + (s.muebles.foto_real || s.muebles.foto_catalogo) : '',
  })) };
}
async function revisarSugerencia(u: any, q: any) {
  puedeCambiar(u);
  if (q.decision === 'descartar') {
    const r = await db.from('sugerencias').update({ estado: 'descartada', revisado_por: u.nombre, revisado: new Date().toISOString() }).eq('id', Number(q.id)).eq('estado', 'pendiente').select('id'); falla(r);
    if (!r.data!.length) throw new ErrorApp('Esa sugerencia ya fue revisada.', 'no_existe');
    return { ok: true, mensaje: 'Sugerencia descartada. La ficha quedó igual.' };
  }
  if (q.decision !== 'aplicar') throw new ErrorApp('Elige aplicar o descartar.');
  const campos: Record<string, string> = {};
  for (const k of CAMPOS) if (q.campos && limpio(q.campos[k])) campos[k] = limpio(q.campos[k]).slice(0, k === 'descripcion' ? 600 : 160);
  if (!Object.keys(campos).length) throw new ErrorApp('No marcaste ningún dato para aplicar.');
  const r = await db.rpc('acv_completar', { p: { id: Number(q.id), campos, usuario: u.nombre, correo: u.email } }); falla(r);
  return { ok: true, mensaje: r.data.mensaje, codigo: r.data.codigo };
}

/* ---------- Estado de la IA y licencia ---------- */
async function resumenIA() {
  const [b, s] = await Promise.all([
    db.from('borradores').select('id', { count: 'exact', head: true }),
    db.from('sugerencias').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente'),
  ]);
  falla(b); falla(s);
  return { ok: true, porRevisar: b.count || 0, sugerencias: s.count || 0, iaConectada: !!(CF_CUENTA && CF_CLAVE), licencia: !!(await ajuste('ia_licencia')), modelo: await modeloActual() };
}
async function aceptarLicencia(u: any) {
  if (u.rol !== 'Administrador') throw new ErrorApp('Solo un administrador puede hacer esto.');
  let respuesta = '';
  try { const res = await llamarIA({ prompt: 'agree' }); respuesta = String(res && res.response || ''); }
  catch (e) { if ((e as ErrorApp).codigo !== 'ia_licencia') throw e; respuesta = 'Cloudflare registró la aceptación.'; }
  falla(await db.from('ajustes').upsert({ clave: 'ia_licencia', valor: { por: u.email, cuando: new Date().toISOString() } }));
  delete memo['aj:ia_licencia'];
  return { ok: true, mensaje: 'Licencia aceptada.', respuesta: respuesta.slice(0, 200) };
}

/* ---------- Elegir el modelo (solo administradores) ---------- */
async function probarIA(u: any, q: any) {
  if (u.rol !== 'Administrador') throw new ErrorApp('Solo un administrador puede hacer esto.');
  const t0 = Date.now();
  const p = await analizar(q.fotoIA, limpio(q.contexto), String(q.modelo || ''));
  return { ok: true, propuesta: p, msIA: Date.now() - t0 };
}
async function elegirModelo(u: any, q: any) {
  if (u.rol !== 'Administrador') throw new ErrorApp('Solo un administrador puede hacer esto.');
  if (!MODELOS[q.modelo]) throw new ErrorApp('Ese modelo no está en la lista.');
  falla(await db.from('ajustes').upsert({ clave: 'ia_modelo', valor: { id: q.modelo, por: u.email, cuando: new Date().toISOString() } }));
  delete memo['aj:ia_modelo'];
  return { ok: true, mensaje: 'Modelo elegido: ' + q.modelo };
}

/* ---------- Entrada ---------- */
async function responder(q: any) {
  const u = await usuario(q.sesion);
  switch (q.accion) {
    case 'resumenIA': return resumenIA();
    case 'cajaCrear': return cajaCrear(u, q);
    case 'borradorCrear': return borradorCrear(u, q);
    case 'borradores': return borradores();
    case 'reanalizar': return reanalizar(u, q);
    case 'revisar': return revisar(u, q);
    case 'porSugerir': return porSugerir(q);
    case 'sugerirUno': return sugerirUno(u, q);
    case 'sugerencias': return sugerencias();
    case 'revisarSugerencia': return revisarSugerencia(u, q);
    case 'aceptarLicencia': return aceptarLicencia(u);
    case 'probarIA': return probarIA(u, q);
    case 'elegirModelo': return elegirModelo(u, q);
    default: throw new ErrorApp('Acción desconocida.');
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let out: any;
  const t0 = Date.now();
  try {
    if (req.method !== 'POST') throw new ErrorApp('Usa POST.');
    out = await responder(JSON.parse(await req.text() || '{}'));
    out.ms = Date.now() - t0;
  } catch (e) {
    const err = e as ErrorApp;
    const cod = String(err && err.codigo || '');
    out = { ok: false, error: err && err.message ? err.message : 'Algo salió mal.', codigo: cod.split(':')[0] || undefined, detalle: cod.includes(':') ? cod.slice(cod.indexOf(':') + 1) : undefined };
    if (!(e instanceof ErrorApp)) console.error(e);
  }
  return new Response(JSON.stringify(out), { headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
});
