/* Acervo · PRUEBA con IA (solo en la versión con Supabase).
 * Pantallas: #/ia (inicio), #/ia/fotos[/CJ-0001] (caja con fotos), #/ia/revisar (muebles por revisar), #/ia/sugerencias (fichas incompletas).
 * La IA solo propone: nada entra ni cambia en el inventario hasta que una persona toca «Aprobar» o «Aplicar». */
(function () {
  'use strict';
  const A = () => window.ACERVO_APP;
  const CAMPOS = [['nombre', 'Nombre'], ['tipo', 'Tipo'], ['categoria', 'Categoría'], ['material', 'Material'], ['color', 'Color'], ['medidas', 'Medidas'], ['descripcion', 'Descripción']];
  const esc = s => A().esc(s), ico = (n, x) => A().ico(n, x);
  const listas = () => A().S.listas || { ubicaciones: [], depositos: [], tipos: [], categorias: [], estados: [] };
  const cajas = () => (A().S.datos && A().S.datos.cajas) || [];
  const cajaDe = cod => cajas().find(c => String(c.codigo).toLowerCase() === String(cod || '').toLowerCase());
  const nuevas = {};   // cajas creadas aquí que quizá aún no llegaron con los datos de la app
  const nombreCaja = cod => { const c = cajaDe(cod) || nuevas[String(cod || '').toLowerCase()]; return c ? c.codigo + (c.nombre ? ' · ' + c.nombre : '') : cod; };

  async function apiIA(accion, datos) {
    const CFG = A().CFG;
    if (!CFG.apiIA) throw new Error('La IA no está conectada en esta versión.');
    let r;
    try {
      r = await fetch(CFG.apiIA, { method: 'POST', body: JSON.stringify(Object.assign({ accion: accion, sesion: A().S.sesion }, datos || {})), credentials: 'omit' });
    } catch (e) { throw new Error(navigator.onLine === false ? 'No hay conexión a internet.' : 'No se pudo conectar. Intenta de nuevo.'); }
    let j;
    try { j = await r.json(); } catch (e) { throw new Error('El servidor respondió algo inesperado. Intenta de nuevo.'); }
    if (!j.ok) {
      const err = new Error(j.error || 'Algo salió mal.'); err.codigo = j.codigo;
      if (j.codigo === 'sesion' || j.codigo === 'sin_acceso') { A().aviso(err.message); A().salir(false); }
      throw err;
    }
    return j;
  }

  /* ---------- Imágenes ---------- */
  function lienzo(img, lado, calidad) {
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    const k = Math.min(1, lado / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', calidad || 0.8);
  }
  const cargarImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('No se pudo leer la foto.')); i.src = src; });
  // Foto pequeña para que la IA la mire (640 px): rápida y gasta poco de la IA gratis.
  async function fotoParaIA(src) { return lienzo(await cargarImg(src), 640, 0.8); }
  async function fotoParaIADesdeUrl(url) {
    const b = await (await fetch(url, { credentials: 'omit' })).blob();
    const u = URL.createObjectURL(b);
    try { return await fotoParaIA(u); } finally { URL.revokeObjectURL(u); }
  }
  // Huella de la foto (64 bits): dos fotos del mismo mueble dan huellas parecidas.
  async function huella(src) {
    try {
      const img = await cargarImg(src);
      const c = document.createElement('canvas'); c.width = 9; c.height = 8;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0, 9, 8);
      const d = x.getImageData(0, 0, 9, 8).data, g = [];
      for (let i = 0; i < 72; i++) g.push(d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11);
      let h = '';
      for (let y = 0; y < 8; y++) for (let xx = 0; xx < 8; xx++) h += g[y * 9 + xx] > g[y * 9 + xx + 1] ? '1' : '0';
      return h;
    } catch (e) { return ''; }
  }
  const distancia = (a, b) => { let n = 0; for (let i = 0; i < 64; i++) if (a[i] !== b[i]) n++; return n; };
  let huellasInv = null;
  async function huellasInventario() {
    if (huellasInv) return huellasInv;
    const out = [];
    for (const m of (A().S.datos && A().S.datos.muebles) || []) {
      const src = A().miniDe(m.codigo);
      if (src) { const h = await huella(src); if (h) out.push({ codigo: m.codigo, h: h }); }
    }
    return (huellasInv = out);
  }

  /* ---------- Estilos de estas pantallas ---------- */
  const css = document.createElement('style');
  css.textContent = [
    '.ia-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:10px;margin-top:14px}',
    '.ia-th{position:relative;aspect-ratio:1;border-radius:16px;overflow:hidden;background:var(--beige)}',
    '.ia-th img{width:100%;height:100%;object-fit:cover;display:block}',
    '.ia-th .x{position:absolute;top:6px;right:6px;width:30px;height:30px;border-radius:50%;border:0;background:rgba(20,30,28,.75);color:#fff;font-size:18px;line-height:30px;cursor:pointer}',
    '.ia-th .st{position:absolute;left:6px;bottom:6px;right:6px;font-size:11px;font-weight:800;padding:3px 8px;border-radius:999px;background:rgba(255,255,255,.92);text-align:center}',
    '.ia-card{display:grid;grid-template-columns:minmax(0,260px) minmax(0,1fr);gap:20px;padding:18px;margin-bottom:16px}',
    '@media (max-width:720px){.ia-card{grid-template-columns:1fr}}',
    '.ia-foto{border-radius:18px;overflow:hidden;background:var(--beige);aspect-ratio:1}',
    '.ia-foto img{width:100%;height:100%;object-fit:cover;display:block}',
    '.ia-campos{display:grid;grid-template-columns:1fr 1fr;gap:12px}',
    '.ia-campos .ancho{grid-column:1/-1}',
    '@media (max-width:520px){.ia-campos{grid-template-columns:1fr}}',
    '.ia-duda .texto-campo,.ia-duda .select-campo,.ia-duda .texto-area{box-shadow:0 0 0 2px #E2B04A}',
    '.ia-pill{display:inline-block;margin-left:6px;font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:#F6E3B8;color:#6E4A06;letter-spacing:0;text-transform:none}',
    '.ia-aviso{border-radius:16px;padding:12px 14px;font-size:14px;line-height:1.45;background:#F3EBDC;margin:0 0 12px}',
    '.ia-aviso.mal{background:#F8E1DE;color:#7A2418}',
    '.ia-botones{display:flex;gap:10px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap}',
    '.ia-sug-fila{display:grid;grid-template-columns:28px 110px minmax(0,1fr);gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid #ECE7DD}',
    '.ia-sug-fila input[type=checkbox]{width:22px;height:22px}',
    '.ia-prog{font-weight:700;font-size:15px;margin:12px 0}',
    '.ia-hub{display:grid;gap:14px}',
    'a.agregar-fila{text-decoration:none;color:inherit}'
  ].join('');
  document.head.appendChild(css);

  const banda = (titulo, sub, atras) => '<div class="banda banda-baja"><div class="envoltura" style="padding:0"><div style="display:flex;align-items:center;gap:12px">' +
    (atras ? '<a class="btn-banda" href="' + atras + '" aria-label="Volver">' + ico('atras') + '</a>' : '') +
    '<div style="flex:1;min-width:0"><div class="sub-banda">' + esc(sub) + '</div><h1 class="titulo-banda">' + esc(titulo) + '</h1></div>' +
    '<span class="prueba">IA · prueba</span></div></div></div>';
  const pintar = html => A().pintar('rayo', html);

  /* ---------- Inicio de la IA ---------- */
  async function hub() {
    pintar(banda('Fotos con IA', 'Ustedes toman las fotos · la IA propone · una persona aprueba') +
      '<div class="envoltura" style="padding-top:18px"><div class="ia-hub">' +
      (A().soloConsulta() ? '' : tarjeta('#/ia/fotos', 'camara', 'Caja con fotos', 'Crea una caja (o elige una) y sube todas sus fotos de una vez')) +
      tarjeta('#/ia/revisar', 'check', 'Por revisar <span id="ia-n1"></span>', 'Muebles que propuso la IA: revisa, corrige y aprueba') +
      tarjeta('#/ia/sugerencias', 'lapiz', 'Fichas incompletas <span id="ia-n2"></span>', 'La IA sugiere los datos que faltan; tú decides qué se aplica') +
      '<div id="ia-estado"></div>' +
      '<p class="muted" style="font-size:14px;line-height:1.5">Nada de lo que propone la IA entra al inventario hasta que alguien lo aprueba. ' +
      'La IA es gratis con un límite diario (unas cien o doscientas fotos al día) y puede equivocarse: revisa siempre.</p></div></div>');
    try {
      const r = await apiIA('resumenIA');
      const n1 = document.getElementById('ia-n1'), n2 = document.getElementById('ia-n2'), est = document.getElementById('ia-estado');
      if (n1) n1.innerHTML = r.porRevisar ? '<span class="ia-pill">' + r.porRevisar + '</span>' : '';
      if (n2) n2.innerHTML = r.sugerencias ? '<span class="ia-pill">' + r.sugerencias + '</span>' : '';
      if (est && (!r.iaConectada || !r.licencia)) est.innerHTML = '<p class="ia-aviso mal">La IA todavía no está lista (' + (!r.iaConectada ? 'faltan las claves de Cloudflare en Supabase' : 'falta aceptar la licencia del modelo') + ').</p>';
    } catch (e) { A().aviso(e.message); }
  }
  const tarjeta = (href, icono, titulo, sub) => '<a class="tarjeta agregar-fila" href="' + href + '"><div class="mini">' + ico(icono) + '</div>' +
    '<div style="flex:1;text-align:left"><div class="nombre-grande">' + titulo + '</div><div class="muted esc-sub">' + esc(sub) + '</div></div>' + ico('adelante', 'style="color:var(--gris)"') + '</a>';

  async function inicio() {
    const el = document.getElementById('ia-inicio');
    if (!el || A().soloConsulta()) return;
    el.innerHTML = tarjeta('#/ia', 'rayo', 'Fotos con IA <span id="ia-n0"></span>', 'Sube las fotos de una caja y la IA llena los datos');
    try {
      const r = await apiIA('resumenIA');
      const n = (r.porRevisar || 0) + (r.sugerencias || 0);
      const s = document.getElementById('ia-n0');
      if (s && n) s.innerHTML = '<span class="ia-pill">' + n + ' por revisar</span>';
    } catch (e) { /* sin aviso en el inicio */ }
  }

  /* ---------- Caja con fotos ---------- */
  let W = null;   // { caja, nueva:{nombre,ubic,dep}, fotos:[{file,url,estado,msg}], enviando }
  function fotos(cajaCod) {
    if (A().soloConsulta()) { A().aviso('Tu rol es «Solo consulta».'); location.hash = '#/ia'; return; }
    if (!W || W.enviando === false && W.terminado) W = null;
    if (!W) W = { caja: cajaCod || '', nueva: { nombre: '', ubic: '', dep: '' }, fotos: [], enviando: false, terminado: false };
    if (cajaCod) W.caja = cajaCod;
    dibujarFotos();
  }
  function dibujarFotos() {
    if (!/^#\/ia\/fotos/.test(location.hash)) return;   // se siguen enviando aunque estés en otra pantalla
    const L = listas(), c = W.caja ? (cajaDe(W.caja) || nuevas[W.caja.toLowerCase()]) : null;
    const opciones = (lista, actual, vacio) => '<option value="">' + esc(vacio) + '</option>' + lista.map(x => '<option' + (x === actual ? ' selected' : '') + '>' + esc(x) + '</option>').join('');
    const deps = L.depositos.filter(d => d.ubic === W.nueva.ubic).map(d => d.nombre);
    let caja = '';
    if (W.caja && c) {
      caja = '<div class="tarjeta" style="padding:16px 18px;display:flex;gap:12px;align-items:center"><div class="mini">' + ico('caja') + '</div><div style="flex:1"><div class="lab">Caja</div><div class="nombre-grande">' + esc(nombreCaja(W.caja)) + '</div></div>' +
        (W.enviando ? '' : '<button type="button" class="boton texto" data-ia-otra-caja>Cambiar</button>') + '</div>';
    } else {
      caja = '<div class="tarjeta" style="padding:18px;display:grid;gap:12px">' +
        '<div><label class="lab" for="ia-caja" style="display:block;margin-bottom:8px">¿En qué caja van?</label><select id="ia-caja" class="select-campo" data-ia-caja>' +
        '<option value="">Una caja nueva</option>' + cajas().map(x => '<option value="' + esc(x.codigo) + '">' + esc(x.codigo + (x.nombre ? ' · ' + x.nombre : '')) + '</option>').join('') + '</select></div>' +
        '<div><label class="lab" for="ia-nom" style="display:block;margin-bottom:8px">Nombre de la caja nueva</label><input id="ia-nom" class="texto-campo" type="text" data-ia-nueva="nombre" value="' + esc(W.nueva.nombre) + '" placeholder="Cocina 2"></div>' +
        '<div><label class="lab" for="ia-ubic" style="display:block;margin-bottom:8px">Dónde está</label><select id="ia-ubic" class="select-campo" data-ia-nueva="ubic">' + opciones(L.ubicaciones, W.nueva.ubic, 'Elige la ubicación') + '</select></div>' +
        (deps.length ? '<div><label class="lab" for="ia-dep" style="display:block;margin-bottom:8px">Depósito (opcional)</label><select id="ia-dep" class="select-campo" data-ia-nueva="dep">' + opciones(deps, W.nueva.dep, 'Sin depósito') + '</select></div>' : '') +
        '</div>';
    }
    const n = W.fotos.length, hechas = W.fotos.filter(f => f.estado === 'ok').length, malas = W.fotos.filter(f => f.estado === 'error').length;
    pintar(banda('Caja con fotos', 'Cada foto será un mueble en borrador hasta que alguien lo apruebe', W.caja ? '#/c/' + encodeURIComponent(W.caja) : '#/ia') +
      '<div class="envoltura" style="padding-top:18px">' + caja +
      '<div class="tarjeta" style="padding:18px;margin-top:14px">' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap">' +
      (W.enviando || W.terminado ? '' :
        '<label class="boton oro">' + ico('camara') + 'Tomar foto<input type="file" accept="image/*" capture="environment" class="oculto" data-ia-archivos></label>' +
        '<label class="boton suave">' + ico('sumar') + 'Elegir de la galería<input type="file" accept="image/*" multiple class="oculto" data-ia-archivos></label>') +
      '</div>' +
      (n ? '<div class="ia-grid">' + W.fotos.map((f, i) => '<div class="ia-th"><img src="' + esc(f.url) + '" alt="Foto ' + (i + 1) + '">' +
        (W.enviando || W.terminado ? '<span class="st">' + esc(f.estado === 'ok' ? 'Lista' : f.estado === 'error' ? 'Error' : f.estado === 'subiendo' ? 'Analizando…' : 'En cola') + '</span>'
          : '<button type="button" class="x" data-ia-quitar="' + i + '" aria-label="Quitar foto ' + (i + 1) + '">×</button>') + '</div>').join('') + '</div>'
        : '<p class="muted" style="margin:14px 0 0">Toma una foto por mueble. Puedes tomar varias seguidas o elegirlas todas de la galería.</p>') +
      (W.enviando ? '<p class="ia-prog" role="status">Enviando y analizando: ' + hechas + ' de ' + n + (malas ? ' · ' + malas + ' con error' : '') + '…</p>' : '') +
      (W.terminado ? '<p class="ia-prog" role="status">Listo: ' + A().plural(hechas, 'foto quedó', 'fotos quedaron') + ' para revisar' + (malas ? ' · ' + malas + ' no se pudieron enviar' : '') + '.</p>' +
        W.fotos.filter(f => f.estado === 'error').map(f => '<p class="ia-aviso mal">' + esc(f.msg) + '</p>').join('') +
        '<div class="ia-botones"><button type="button" class="boton suave" data-ia-mas-fotos>Más fotos</button><a class="boton oro" href="#/ia/revisar">' + ico('check') + 'Revisar ahora</a></div>' : '') +
      (!W.enviando && !W.terminado && n ? '<div class="ia-botones"><button type="button" class="boton oro" data-ia-enviar>' + ico('rayo') + 'Enviar ' + A().plural(n, 'foto', 'fotos') + '</button></div>' : '') +
      '</div></div>');
  }
  async function enviar() {
    const L = listas();
    if (!W.fotos.length) return A().aviso('Agrega al menos una foto.');
    if (!W.caja) {
      if (!W.nueva.nombre.trim()) return A().aviso('Escribe el nombre de la caja nueva o elige una caja.');
      if (!W.nueva.ubic) return A().aviso('Elige dónde está la caja.');
    }
    W.enviando = true; dibujarFotos();
    try {
      if (!W.caja) {
        const r = await apiIA('cajaCrear', { nombre: W.nueva.nombre, ubicacion: W.nueva.ubic, deposito: W.nueva.dep });
        W.caja = r.caja.codigo; nuevas[W.caja.toLowerCase()] = r.caja;
        A().aviso(r.mensaje);
        try { await A().refrescar(true); } catch (e) {}
      }
    } catch (e) { W.enviando = false; dibujarFotos(); return A().aviso(e.message); }
    const lote = String(Date.now());
    const delLote = [];
    const inv = await huellasInventario();
    let i = 0;
    const trabajar = async () => {
      while (i < W.fotos.length) {
        const f = W.fotos[i++];
        f.estado = 'subiendo'; dibujarFotos();
        try {
          const foto = await A().prepararFoto(f.file);
          const fotoIA = await fotoParaIA(foto);
          const mini = await A().hacerMini(foto);
          let parecido = '';
          const h = mini ? await huella(mini) : '';
          if (h) {
            const mismo = delLote.find(x => distancia(x.h, h) <= 8);
            const viejo = inv.find(x => distancia(x.h, h) <= 6);
            parecido = mismo ? 'foto ' + mismo.n : viejo ? viejo.codigo : '';
            delLote.push({ h: h, n: W.fotos.indexOf(f) + 1 });
          }
          await apiIA('borradorCrear', { caja: W.caja, foto: foto, fotoIA: fotoIA, mini: mini, parecido: parecido, lote: lote });
          f.estado = 'ok';
        } catch (e) { f.estado = 'error'; f.msg = 'Foto ' + (W.fotos.indexOf(f) + 1) + ': ' + e.message; }
        dibujarFotos();
      }
    };
    await Promise.all([trabajar(), trabajar()]);
    W.enviando = false; W.terminado = true; dibujarFotos();
  }

  /* ---------- Por revisar ---------- */
  let B = [];
  async function revisar() {
    pintar(banda('Por revisar', 'Lo que propuso la IA. Corrige lo que haga falta y aprueba', '#/ia') + '<div class="envoltura" style="padding-top:18px" id="ia-lista-b">' + A().cargando(3) + '</div>');
    try { B = (await apiIA('borradores')).borradores; dibujarRevisar(); }
    catch (e) { const el = document.getElementById('ia-lista-b'); if (el) el.innerHTML = A().errorHtml(e, true); }
  }
  function dibujarRevisar() {
    const el = document.getElementById('ia-lista-b');
    if (!el) return;
    if (!B.length) { el.innerHTML = '<div class="vacio"><p style="margin:0 0 14px;font-weight:700">No hay nada por revisar.</p><a class="boton oro" href="#/ia/fotos">' + ico('camara') + 'Subir fotos de una caja</a></div>'; return; }
    el.innerHTML = '<p class="cuenta">' + A().plural(B.length, 'mueble espera', 'muebles esperan') + ' revisión. Los campos con borde amarillo son los que la IA no tiene claros.</p>' + B.map(tarjetaBorrador).join('');
  }
  function tarjetaBorrador(b) {
    const L = listas(), p = b.propuesta || {}, dudas = p.dudas || [];
    const campo = (k, t, html) => '<div class="' + (k === 'descripcion' ? 'ancho ' : '') + (dudas.indexOf(k) >= 0 ? 'ia-duda' : '') + '"><label class="lab" for="ia-' + k + '-' + b.id + '" style="display:block;margin-bottom:6px">' + t +
      (dudas.indexOf(k) >= 0 ? '<span class="ia-pill">¿seguro?</span>' : '') + '</label>' + html + '</div>';
    const texto = (k, t) => campo(k, t, '<input id="ia-' + k + '-' + b.id + '" class="texto-campo" type="text" data-ia-v="' + k + '" value="' + esc(p[k] || '') + '">');
    const lista = (k, t, opciones) => {
      const v = p[k] || '', ops = opciones.slice();
      if (v && !ops.some(o => o.toLowerCase() === v.toLowerCase())) ops.unshift(v);
      return campo(k, t, '<select id="ia-' + k + '-' + b.id + '" class="select-campo" data-ia-v="' + k + '"><option value="">—</option>' + ops.map(o => '<option' + (o.toLowerCase() === v.toLowerCase() ? ' selected' : '') + '>' + esc(o) + '</option>').join('') + '</select>');
    };
    const parecido = b.parecido ? (/^foto /.test(b.parecido) ? 'Se parece a la ' + b.parecido + ' de este mismo envío: ¿es el mismo mueble?' :
      'Se parece a <a href="#/m/' + encodeURIComponent(b.parecido) + '">' + esc(b.parecido) + '</a>, que ya está en el inventario: ¿es el mismo mueble?') : '';
    return '<article class="tarjeta ia-card" data-ia-b="' + esc(b.id) + '">' +
      '<div><div class="ia-foto"><img src="' + esc(b.foto) + '" alt="Foto del mueble" loading="lazy"></div>' +
      '<p class="muted" style="font-size:13px;margin:8px 2px 0">Caja ' + esc(nombreCaja(b.caja)) + (b.creadoPor ? ' · subió ' + esc(b.creadoPor) : '') + '</p></div>' +
      '<div>' +
      (b.estado === 'error' ? '<p class="ia-aviso mal">' + esc(b.error || 'La IA no pudo analizar esta foto.') + ' Puedes volver a intentar o llenar los datos a mano.</p>' : '') +
      (b.estado === 'analizando' ? '<p class="ia-aviso">La IA todavía está mirando esta foto…</p>' : '') +
      (parecido ? '<p class="ia-aviso">' + parecido + '</p>' : '') +
      (p.nota ? '<p class="ia-aviso">Nota de la IA: ' + esc(p.nota) + '</p>' : '') +
      '<div class="ia-campos">' + texto('nombre', 'Nombre') + lista('tipo', 'Tipo', L.tipos || []) + lista('categoria', 'Categoría', L.categorias || []) +
      texto('material', 'Material') + texto('color', 'Color') + texto('medidas', 'Medidas') +
      campo('cantidad', 'Cantidad', '<input id="ia-cantidad-' + b.id + '" class="texto-campo" type="number" min="1" step="1" inputmode="numeric" data-ia-v="cantidad" value="' + esc(p.cantidad || 1) + '">') +
      campo('estado', 'Estado', '<select id="ia-estado-' + b.id + '" class="select-campo" data-ia-v="estado">' + (L.estados || []).map(e => '<option>' + esc(e) + '</option>').join('') + '</select>') +
      campo('descripcion', 'Descripción', '<textarea id="ia-descripcion-' + b.id + '" class="texto-area" data-ia-v="descripcion">' + esc(p.descripcion || '') + '</textarea>') + '</div>' +
      '<div class="ia-botones">' + (b.estado === 'error' ? '<button type="button" class="boton suave" data-ia-reintentar>' + ico('actualizar') + 'Volver a intentar</button>' : '') +
      '<button type="button" class="boton suave" data-ia-descartar>Descartar</button><button type="button" class="boton oro" data-ia-aprobar>' + ico('check') + 'Aprobar</button></div>' +
      '</div></article>';
  }
  const valores = card => { const v = {}; card.querySelectorAll('[data-ia-v]').forEach(x => { v[x.dataset.iaV] = x.value; }); return v; };
  async function decidir(card, decision, boton) {
    const id = card.dataset.iaB;
    if (decision === 'descartar' && boton.dataset.seguro !== '1') { boton.dataset.seguro = '1'; boton.textContent = '¿Seguro? Toca otra vez'; return; }
    card.querySelectorAll('button').forEach(b => { b.disabled = true; });
    try {
      const datos = valores(card);
      if (decision === 'aprobar' && !String(datos.nombre || '').trim()) throw new Error('Escribe un nombre antes de aprobar (o déjalo como quieras llamarlo).');
      const r = await apiIA('revisar', { id: id, decision: decision, datos: datos });
      A().aviso(r.mensaje);
      B = B.filter(x => x.id !== id);
      dibujarRevisar();
      if (decision === 'aprobar') A().refrescar(true).catch(() => {});
    } catch (e) { card.querySelectorAll('button').forEach(b => { b.disabled = false; }); A().aviso(e.message); }
  }
  async function reintentar(card, boton) {
    const b = B.find(x => x.id === card.dataset.iaB);
    if (!b) return;
    boton.disabled = true; boton.textContent = 'Analizando…';
    try {
      const fotoIA = await fotoParaIADesdeUrl(b.foto);
      const r = await apiIA('reanalizar', { id: b.id, fotoIA: fotoIA });
      B = B.map(x => x.id === b.id ? r.borrador : x);
      dibujarRevisar();
    } catch (e) { boton.disabled = false; boton.textContent = 'Volver a intentar'; A().aviso(e.message); }
  }

  /* ---------- Fichas incompletas ---------- */
  let SUG = [], buscando = null;
  async function sugerencias() {
    pintar(banda('Fichas incompletas', 'La IA sugiere lo que falta. Marca lo que quieres aplicar', '#/ia') +
      '<div class="envoltura" style="padding-top:18px"><div class="tarjeta" style="padding:18px;margin-bottom:16px">' +
      '<p style="margin:0 0 12px;line-height:1.5">La IA mira la foto de los muebles que tienen datos vacíos (nombre, tipo, material, color…) y propone cómo llenarlos. Nada cambia hasta que tocas «Aplicar».</p>' +
      '<div id="ia-buscar">' + botonBuscar() + '</div></div><div id="ia-lista-s">' + A().cargando(3) + '</div></div>');
    await cargarSug();
  }
  const botonBuscar = () => A().soloConsulta() ? '' : buscando ? '<p class="ia-prog" role="status">' + esc(buscando.texto) + '</p><button type="button" class="boton suave" data-ia-parar>Detener</button>'
    : '<button type="button" class="boton oro" data-ia-buscar>' + ico('rayo') + 'Buscar fichas incompletas</button>';
  async function cargarSug() {
    try { SUG = (await apiIA('sugerencias')).sugerencias; dibujarSug(); }
    catch (e) { const el = document.getElementById('ia-lista-s'); if (el) el.innerHTML = A().errorHtml(e, true); }
  }
  function dibujarSug() {
    const el = document.getElementById('ia-lista-s');
    const bb = document.getElementById('ia-buscar');
    if (bb) bb.innerHTML = botonBuscar();
    if (!el) return;
    if (!SUG.length) { el.innerHTML = '<div class="vacio"><p style="margin:0;font-weight:700">No hay sugerencias pendientes.</p></div>'; return; }
    el.innerHTML = SUG.map(s => {
      const filas = CAMPOS.filter(([k]) => s.campos[k]).map(([k, t]) => '<div class="ia-sug-fila' + (s.dudas.indexOf(k) >= 0 ? ' ia-duda' : '') + '">' +
        '<input type="checkbox" checked data-ia-marca="' + k + '" aria-label="Aplicar ' + esc(t) + '">' +
        '<div><div class="lab">' + esc(t) + (s.dudas.indexOf(k) >= 0 ? '<span class="ia-pill">¿seguro?</span>' : '') + '</div><div class="muted" style="font-size:12px">Ahora: ' + esc(s.actual[k] && !/^sin nombre/i.test(s.actual[k]) ? s.actual[k] : 'vacío') + '</div></div>' +
        (k === 'descripcion' ? '<textarea class="texto-area" data-ia-s="' + k + '">' + esc(s.campos[k]) + '</textarea>' : '<input class="texto-campo" type="text" data-ia-s="' + k + '" value="' + esc(s.campos[k]) + '">') + '</div>').join('');
      return '<article class="tarjeta ia-card" data-ia-sug="' + s.id + '"><div><div class="ia-foto"><img src="' + esc(s.mini || s.foto) + '" alt="Foto del mueble" loading="lazy"></div>' +
        '<p style="margin:8px 2px 0"><a class="enlace-chico" href="#/m/' + encodeURIComponent(s.codigo) + '">' + esc(s.codigo) + '</a> · ' + esc(A().nombreVisible(s.actual.nombre)) + '</p></div>' +
        '<div>' + (s.nota ? '<p class="ia-aviso">Nota de la IA: ' + esc(s.nota) + '</p>' : '') + filas +
        '<div class="ia-botones"><button type="button" class="boton suave" data-ia-sdescartar>Descartar</button><button type="button" class="boton oro" data-ia-saplicar>' + ico('check') + 'Aplicar lo marcado</button></div></div></article>';
    }).join('');
  }
  async function buscar() {
    if (buscando) return;
    buscando = { parar: false, texto: 'Buscando fichas incompletas…' }; dibujarSug();
    let hechas = 0, nuevas = 0;
    try {
      for (let ronda = 0; ronda < 5 && !buscando.parar; ronda++) {
        const p = await apiIA('porSugerir', { limite: 6 });
        if (!p.muebles.length) break;
        for (const m of p.muebles) {
          if (buscando.parar) break;
          buscando.texto = 'La IA está mirando ' + m.codigo + '… (' + A().plural(hechas, 'ficha revisada', 'fichas revisadas') + ')'; dibujarSug();
          try {
            const fotoIA = await fotoParaIADesdeUrl(m.foto);
            const r = await apiIA('sugerirUno', { codigo: m.codigo, fotoIA: fotoIA });
            if (r.campos && r.campos.length) nuevas++;
          } catch (e) { if (e.codigo === 'ia_limite' || e.codigo === 'ia_config' || e.codigo === 'ia_licencia') { A().aviso(e.message); buscando.parar = true; } }
          hechas++;
        }
      }
    } catch (e) { A().aviso(e.message); }
    buscando = null;
    A().aviso(hechas ? 'La IA revisó ' + A().plural(hechas, 'ficha', 'fichas') + ' y dejó ' + A().plural(nuevas, 'sugerencia', 'sugerencias') + '.' : 'No hay fichas incompletas por revisar.');
    if (/^#\/ia\/sugerencias/.test(location.hash)) await cargarSug();
  }
  async function decidirSug(card, decision, boton) {
    const id = Number(card.dataset.iaSug);
    if (decision === 'descartar' && boton.dataset.seguro !== '1') { boton.dataset.seguro = '1'; boton.textContent = '¿Seguro? Toca otra vez'; return; }
    const campos = {};
    card.querySelectorAll('[data-ia-marca]').forEach(c => { if (c.checked) { const v = card.querySelector('[data-ia-s="' + c.dataset.iaMarca + '"]'); campos[c.dataset.iaMarca] = v ? v.value : ''; } });
    card.querySelectorAll('button').forEach(b => { b.disabled = true; });
    try {
      const r = await apiIA('revisarSugerencia', { id: id, decision: decision, campos: campos });
      A().aviso(r.mensaje);
      SUG = SUG.filter(x => x.id !== id); dibujarSug();
      if (decision === 'aplicar') A().refrescar(true).catch(() => {});
    } catch (e) { card.querySelectorAll('button').forEach(b => { b.disabled = false; }); A().aviso(e.message); }
  }

  /* ---------- Eventos ---------- */
  document.addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.iaQuitar !== undefined && W) { const i = Number(t.dataset.iaQuitar); URL.revokeObjectURL(W.fotos[i].url); W.fotos.splice(i, 1); return dibujarFotos(); }
    if (t.hasAttribute('data-ia-enviar')) return enviar();
    if (t.hasAttribute('data-ia-otra-caja')) { W.caja = ''; return dibujarFotos(); }
    if (t.hasAttribute('data-ia-mas-fotos')) { const c = W.caja; W = null; location.hash = '#/ia/fotos/' + encodeURIComponent(c); return fotos(c); }
    const card = t.closest('[data-ia-b]');
    if (card && t.hasAttribute('data-ia-aprobar')) return decidir(card, 'aprobar', t);
    if (card && t.hasAttribute('data-ia-descartar')) return decidir(card, 'descartar', t);
    if (card && t.hasAttribute('data-ia-reintentar')) return reintentar(card, t);
    const sc = t.closest('[data-ia-sug]');
    if (sc && t.hasAttribute('data-ia-saplicar')) return decidirSug(sc, 'aplicar', t);
    if (sc && t.hasAttribute('data-ia-sdescartar')) return decidirSug(sc, 'descartar', t);
    if (t.hasAttribute('data-ia-buscar')) return buscar();
    if (t.hasAttribute('data-ia-parar') && buscando) { buscando.parar = true; buscando.texto = 'Deteniendo…'; return dibujarSug(); }
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.hasAttribute && t.hasAttribute('data-ia-archivos') && W) {
      for (const f of Array.from(t.files || [])) if (/^image\//.test(f.type) || !f.type) W.fotos.push({ file: f, url: URL.createObjectURL(f), estado: 'cola', msg: '' });
      return dibujarFotos();
    }
    if (t.dataset && t.dataset.iaCaja !== undefined && W) { W.caja = t.value; return dibujarFotos(); }
    if (t.dataset && t.dataset.iaNueva && W) { W.nueva[t.dataset.iaNueva] = t.value; if (t.dataset.iaNueva === 'ubic') { W.nueva.dep = ''; dibujarFotos(); } }
  });
  document.addEventListener('input', e => { const t = e.target; if (t.dataset && t.dataset.iaNueva === 'nombre' && W) W.nueva.nombre = t.value; });
  window.addEventListener('beforeunload', e => { if (W && W.enviando) { e.preventDefault(); e.returnValue = ''; } });

  window.ACERVO_IA = {
    inicio: inicio,
    ruta: function (partes) {
      if (partes[0] !== 'ia') return false;
      if (W && W.enviando && partes[1] !== 'fotos') A().aviso('Las fotos se siguen enviando en segundo plano.');
      switch (partes[1]) {
        case undefined: hub(); break;
        case 'fotos': fotos(partes[2]); break;
        case 'revisar': revisar(); break;
        case 'sugerencias': sugerencias(); break;
        default: location.hash = '#/ia';
      }
      return true;
    }
  };
})();
