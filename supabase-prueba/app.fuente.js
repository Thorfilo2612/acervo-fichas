/* Acervo · app del inventario de muebles de Boleita.
 * Una sola página: cada pantalla se dibuja según la dirección (#/inventario, #/m/ACV-0001…).
 * Los datos vienen de la app web de Apps Script (config.js → api). */
(function () {
  'use strict';
  const CFG = window.ACERVO || {};
  const PREF = CFG.prefijo || 'acervo';   // la versión de pruebas guarda sus datos aparte (otro prefijo)
  const app = document.getElementById('app');
  const hojaFondo = document.getElementById('hoja');
  const avisoEl = document.getElementById('aviso');

  /* ================= Utilidades ================= */
  const guardar = (k, v) => { try { v === null ? localStorage.removeItem(PREF + '.' + k) : localStorage.setItem(PREF + '.' + k, JSON.stringify(v)); } catch (e) {} };
  const leer = (k, d) => { try { const v = localStorage.getItem(PREF + '.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const plural = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);
  // Muebles agregados solo con la foto: se llaman «Sin nombre · ACV-…» hasta que alguien los completa.
  const esSinNombre = n => /^sin nombre( · |$)/i.test(String(n || '').trim());
  const nombreVisible = n => esSinNombre(n) ? 'Sin nombre' : String(n || '');
  const porCompletar = m => esSinNombre(m.nombre) || !m.tipo;
  // Estados: los manda el inventario (hoja Listas, columna F); si aún no llegaron, los de antes.
  const ESTADOS_ANTES = ['Buen estado', 'Mal estado', 'Se debe mandar a reparación', 'En reparación'];
  const listaEstados = () => (S.listas && S.listas.estados && S.listas.estados.length) ? S.listas.estados : ESTADOS_ANTES;
  const corto = e => e === 'Se debe mandar a reparación' ? 'Por reparar' : String(e);
  const cortos = () => listaEstados().map(corto);
  // Color de cada estado según su nombre (verde = bueno, ámbar = regular, rojo = dañado, azul = reparación).
  function claseEstado(i) {
    const s = norm(listaEstados()[i]);
    if (/buen|nuevo|excelente/.test(s)) return 'e0';
    if (/mandar|regular|desgast/.test(s)) return 'e2';
    if (/repar/.test(s)) return 'e3';
    if (/mal|estrop|dan|roto|averi/.test(s)) return 'e1';
    return 'e4';
  }
  // Acciones que dependen de la lista de estados: el inventario revisa que la app use la misma lista.
  const ESCRIBEN_ESTADO = ['agregar', 'entrada', 'salida', 'estado', 'mover', 'baja'];

  // Si la app pasó a otro inventario (otra dirección de datos), se olvida lo guardado del anterior.
  if (CFG.api && leer('api', '') !== CFG.api) {
    ['sesion', 'usuario', 'listas', 'foto', 'inventario', 'datos', 'recientes', 'ultimoLugar'].forEach(k => guardar(k, null));
    try { caches.delete(PREF + '-fotos-v1'); caches.delete(PREF + '-minis-v1'); } catch (e) {}
    guardar('api', CFG.api);
  }

  const S = {
    sesion: leer('sesion', ''), usuario: leer('usuario', null), listas: leer('listas', null), foto: leer('foto', ''),
    datos: leer('datos', null), inventario: null, filtro: { q: '', estado: -1, ubic: '', tipo: '', pend: false, donde: leer('filtroDonde', '') || '' }, instalar: null,
    buscaCajas: '', buscaEnCaja: { cod: '', q: '' }
  };
  if (S.datos) S.inventario = { t: S.datos.t, muebles: S.datos.muebles };

  /* ================= Datos: una sola carga, guardada en el teléfono =================
   * Al abrir se muestra lo guardado al instante y se pide todo de nuevo en un solo viaje («todo»).
   * Si algo cambió, se vuelve a dibujar la pantalla. Los cambios devuelven los datos ya al día. */
  const firmaDatos = d => d ? JSON.stringify([d.muebles, d.cajas, d.resumen, (d.historial || []).slice(0, 30), d.listas, d.usuario]) : '';
  function aplicarDatos(j) {
    const antes = firmaDatos(S.datos);
    S.datos = { t: Date.now(), usuario: j.usuario, listas: j.listas, muebles: j.muebles, cajas: j.cajas, resumen: j.resumen, historial: j.historial };
    S.usuario = j.usuario; S.listas = j.listas;
    S.inventario = { t: S.datos.t, muebles: j.muebles };
    guardar('datos', S.datos); guardar('usuario', S.usuario); guardar('listas', S.listas);
    return antes !== firmaDatos(S.datos);
  }
  let refrescando = null;
  function refrescar(forzar) {
    if (!S.sesion || !CFG.api) return Promise.resolve(false);
    if (!forzar && S.datos && Date.now() - S.datos.t < 15000) return Promise.resolve(false);
    if (refrescando) return refrescando;
    refrescando = api('todo').then(j => {
      const cambio = aplicarDatos(j);
      if (cambio) alCambiarDatos();
      setTimeout(() => { sincronizarMinis(cambio).then(() => rellenarMinis()).catch(() => {}); }, 300);
      return cambio;
    }).finally(() => { refrescando = null; });
    return refrescando;
  }
  const muebleDe = cod => S.datos && S.datos.muebles.find(m => m.codigo.toLowerCase() === String(cod || '').trim().toLowerCase());

  function aviso(texto) {
    avisoEl.textContent = texto; avisoEl.hidden = false;
    clearTimeout(aviso.t); aviso.t = setTimeout(() => { avisoEl.hidden = true; }, 3800);
  }

  async function api(accion, datos) {
    if (!CFG.api) throw new Error('La app aún no está conectada al inventario.');
    const ve = ESCRIBEN_ESTADO.indexOf(accion) >= 0 ? { ve: ((S.listas && S.listas.estados) || []).join('|') } : {};
    const cuerpo = JSON.stringify(Object.assign({ accion: accion, sesion: S.sesion }, ve, datos || {}));
    let r;
    try {
      r = await fetch(CFG.api, { method: 'POST', body: cuerpo, credentials: 'omit', redirect: 'follow' });
    } catch (e) {
      throw new Error(navigator.onLine === false ? 'No hay conexión a internet.' : 'No se pudo conectar con el inventario. Intenta de nuevo.');
    }
    let j;
    try { j = await r.json(); } catch (e) { throw new Error('El inventario respondió algo inesperado. Intenta de nuevo.'); }
    if (!j.ok) {
      const err = new Error(j.error || 'Algo salió mal.');
      err.codigo = j.codigo;
      if (accion !== 'entrar' && (j.codigo === 'sesion' || j.codigo === 'sin_acceso')) { salir(false); aviso(err.message); }
      if (j.codigo === 'estados') { try { refrescar(true).catch(() => {}); } catch (e) {} }   // trae la lista nueva de estados
      throw err;
    }
    return j;
  }

  /* ================= Íconos ================= */
  const I = {
    inicio: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    inventario: '<path d="M5 11V8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3"/><path d="M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3z"/>',
    qr: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8 12h8"/>',
    caja: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
    reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    entrada: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    salida: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
    mover: '<path d="M4 12h13M13 7l5 5-5 5"/><path d="M4 6v12"/>',
    estado: '<path d="M14.5 5.5a4 4 0 0 0-5 5L4 16l4 4 5.5-5.5a4 4 0 0 0 5-5L16 12l-2.5-.5L13 9z"/>',
    buscar: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    atras: '<path d="m15 6-6 6 6 6"/>',
    adelante: '<path d="m9 6 6 6-6 6"/>',
    flecha: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    cerrar: '<path d="M6 6l12 12M18 6 6 18"/>',
    imprimir: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
    mas: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
    pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    menos: '<path d="M5 12h14"/>', sumar: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="m5 12 4.5 4.5L19 7"/>',
    rayo: '<path d="M13 2 5 13h6l-1 9 8-11h-6z"/>',
    salir: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h11"/>',
    instalar: '<path d="M12 3v12M7 10l5 5 5-5"/><rect x="4" y="17" width="16" height="4" rx="1.5"/>',
    camara: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    basura: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
    actualizar: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/>'
  };
  const ico = (n, extra) => '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"' + (extra ? ' ' + extra : '') + '>' + I[n] + '</svg>';
  const ARCO = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 27V14a10 10 0 0 1 20 0v13"/><path d="M11.5 27V15a4.5 4.5 0 0 1 9 0v12"/></svg>';
  const SOFA = '<path d="M12 44V30a8 8 0 0 1 8-8h40a8 8 0 0 1 8 8v14"/><path d="M4 46a6 6 0 0 1 12 0v10h48V46a6 6 0 0 1 12 0v16H4z" fill="#DFC9A8"/><path d="M16 56V46h48v10"/><path d="M12 62v6M68 62v6"/>';
  function dibujoTipo(tipo) {
    const t = norm(tipo);
    let p;
    if (/silla|banco|taburete|butaca/.test(t)) p = '<path d="M26 8h28v32H26z"/><path d="M20 40h40v8H20z" fill="#DFC9A8"/><path d="M24 48v26M56 48v26M26 62h28"/>';
    else if (/mesa|escritorio|comedor/.test(t)) p = '<path d="M6 30h68v5H6z" fill="#DFC9A8"/><path d="M30 35 22 70M50 35l8 35M26 54h28"/>';
    else if (/cama|colchon/.test(t)) p = '<path d="M8 30v36M72 44v22M8 46h64M8 56h64"/><rect x="14" y="34" width="20" height="12" rx="4" fill="#DFC9A8"/>';
    else if (/lampara|luz/.test(t)) p = '<path d="M28 10h24l8 24H20z" fill="#DFC9A8"/><path d="M40 34v34M28 70h24"/>';
    else if (/estante|biblio|repisa|armario|closet|gabinete|nevera|refri/.test(t)) p = '<rect x="18" y="6" width="44" height="68" rx="4"/><path d="M18 30h44M26 16h12M26 40v12"/>';
    else if (/sofa|sillon|mueble/.test(t)) p = SOFA;
    else p = '<path d="M10 28 40 14l30 14v30L40 72 10 58z"/><path d="M10 28l30 14 30-14M40 42v30"/>';
    return '<svg viewBox="0 0 80 80" aria-hidden="true">' + p + '</svg>';
  }
  const miniatura = (m, clase) => { const src = miniDe(m.codigo) || m.foto; return '<div class="mini ' + (clase || '') + '">' +
    (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : dibujoTipo(m.tipo)) + '</div>'; };

  function estadoPrincipal(estados) {
    let mejor = -1, max = 0;
    (estados || []).forEach((n, i) => { if (n > max) { max = n; mejor = i; } });
    return mejor;
  }
  const pillEstados = estados => {
    const partes = (estados || []).map((n, i) => n > 0 ? '<span class="pill ' + claseEstado(i) + '">' + n + ' · ' + esc(corto(listaEstados()[i]).toLowerCase()) + '</span>' : '').filter(Boolean);
    return partes.length ? partes.join('') : '<span class="pill neutra">Sin unidades</span>';
  };
  const desglose = num => (num || []).map((n, i) => n > 0 ? n + ' ' + corto(listaEstados()[i]).toLowerCase() : '').filter(Boolean).join(' · ') || 'sin unidades';

  function cuando(iso) {
    if (!iso) return '';
    const d = new Date(iso.replace(' ', 'T'));
    if (isNaN(d)) return iso;
    const min = Math.round((Date.now() - d) / 60000);
    if (min < 1) return 'ahora';
    if (min < 60) return 'hace ' + min + ' min';
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const hora = d.toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit' });
    if (d >= hoy) return 'hoy, ' + hora;
    if (d >= hoy - 86400000) return 'ayer, ' + hora;
    return d.toLocaleDateString('es', { day: 'numeric', month: 'short' }) + ', ' + hora;
  }
  function saludoHora() { const h = new Date().getHours(); return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'; }
  const inicial = n => esc(String(n || '?').trim().charAt(0).toUpperCase());
  const avatar = () => '<div class="avatar">' + (S.foto ? '<img src="' + esc(S.foto) + '" alt="" referrerpolicy="no-referrer">' : '<div>' + inicial(S.usuario && S.usuario.nombre) + '</div>') + '</div>';

  function recordar(item) {
    const r = leer('recientes', []).filter(x => !(x.tipo === item.tipo && x.codigo === item.codigo));
    r.unshift(item); guardar('recientes', r.slice(0, 6));
  }

  /* ================= Estructura ================= */
  const NAV = [['#/', 'inicio', 'Inicio'], ['#/inventario', 'inventario', 'Inventario'], ['#/escanear', 'qr', 'Escanear QR'],
               ['#/cajas', 'caja', 'Cajas'], ['#/historial', 'reloj', 'Historial'], ['#/ia', 'rayo', 'Fotos con IA']];
  function marco(activo, contenido) {
    const lateral = '<nav class="lateral" aria-label="Menú principal"><div class="perfil">' + avatar() +
      '<div style="font-weight:800;font-size:15px;letter-spacing:.04em;text-transform:uppercase">' + esc(S.usuario ? S.usuario.nombre : '') + '</div>' +
      '<div style="font-size:12px;color:var(--verde-claro)">' + esc(S.usuario ? S.usuario.email : '') + '</div>' +
      (CFG.entorno ? '<span class="prueba">' + esc(CFG.entorno) + '</span>' : '') + '</div>' +
      NAV.map(([h, i, t]) => '<a class="nav" href="' + h + '"' + (activo === i ? ' aria-current="page"' : '') + '>' + ico(i) + t + '</a>').join('') +
      '<div class="pie"><div class="logo">' + ARCO + '</div><div style="flex:1"><div style="font-family:Fraunces,Georgia,serif;font-style:italic;font-weight:600;font-size:20px;line-height:1">Acervo</div>' +
      '<div style="font-size:11px;color:var(--verde-claro);margin-top:3px">Inventario · Boleita</div></div>' +
      '<button type="button" class="btn-banda" data-salir aria-label="Salir">' + ico('salir') + '</button></div></nav>';
    const barra = '<nav class="barra" aria-label="Secciones">' +
      [NAV[0], NAV[1]].map(([h, i, t]) => '<a class="pest" href="' + h + '"' + (activo === i ? ' aria-current="page"' : '') + '>' + ico(i) + t + '</a>').join('') +
      '<a class="centro" href="#/escanear" aria-label="Escanear QR">' + ico('qr', 'style="width:26px;height:26px"') + '</a>' +
      [NAV[3], NAV[4]].map(([h, i, t]) => '<a class="pest" href="' + h + '"' + (activo === i ? ' aria-current="page"' : '') + '>' + ico(i) + t + '</a>').join('') + '</nav>';
    return '<div class="marco">' + lateral + '<main class="contenido">' + contenido + '</main></div>' + barra;
  }
  function pintar(activo, contenido) { app.innerHTML = marco(activo, contenido); window.scrollTo(0, 0); }
  const cargando = (n) => '<div class="cargando" aria-label="Cargando">' + '<i></i>'.repeat(n || 4) + '</div>';
  const errorHtml = (e, reintentar) => '<div class="vacio" role="alert"><p style="margin:0 0 14px;font-weight:700;color:var(--mal-t)">' + esc(e.message || e) + '</p>' +
    (reintentar ? '<button type="button" class="boton suave" data-reintentar>' + ico('actualizar') + 'Reintentar</button>' : '') + '</div>';

  /* ================= Entrar ================= */
  function vistaEntrar(mensaje) {
    app.innerHTML = '<div class="entrar"><div class="sol" aria-hidden="true"></div><div class="luna" aria-hidden="true"></div>' +
      '<div class="marca"><div class="logo">' + ARCO + '</div>Boleita' + (CFG.entorno ? ' <span class="prueba" style="margin-left:auto">' + esc(CFG.entorno) + '</span>' : '') + '</div>' +
      '<div class="arco" aria-hidden="true"><svg viewBox="0 0 80 74">' + SOFA + '<path d="M30 30v14M50 30v14"/></svg></div>' +
      '<section class="tarjeta-entrar"><h1>Acervo</h1><p>El inventario de muebles de Boleita, en tu teléfono y tu computador. Escanea, consulta y registra.</p>' +
      (mensaje ? '<div class="error" role="alert">' + esc(mensaje) + '</div>' : '') +
      '<div class="boton-google" id="entrar-google"><div class="giro" style="border-color:rgba(62,90,85,.2);border-top-color:var(--verde)" aria-label="Cargando"></div></div>' +
      '<div class="nota-acceso">Solo entran las cuentas que el administrador agregó.</div></section></div>';
    if (!CFG.api) { document.getElementById('entrar-google').innerHTML = '<div class="error">La app aún no está conectada al inventario.</div>'; return; }
    botonGoogle();
  }
  function botonGoogle(intentos) {
    const caja = document.getElementById('entrar-google');
    if (!caja) return;
    if (!(window.google && google.accounts && google.accounts.id)) {
      if ((intentos || 0) > 60) { caja.innerHTML = '<div class="error">No cargó el inicio de sesión de Google. Revisa la conexión y recarga.</div>'; return; }
      return setTimeout(() => botonGoogle((intentos || 0) + 1), 150);
    }
    google.accounts.id.initialize({ client_id: CFG.clientId, callback: alEntrar, auto_select: false, ux_mode: 'popup',
                                    itp_support: true, use_fedcm_for_prompt: true, context: 'signin' });
    caja.innerHTML = '';
    google.accounts.id.renderButton(caja, { type: 'standard', theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with',
                                            logo_alignment: 'left', width: Math.min(caja.clientWidth || 320, 400), locale: 'es' });
  }
  async function alEntrar(resp) {
    const caja = document.getElementById('entrar-google');
    if (caja) caja.innerHTML = '<div class="giro" style="border-color:rgba(62,90,85,.2);border-top-color:var(--verde)" aria-label="Entrando"></div>';
    try {
      const j = await api('entrar', { idToken: resp.credential });
      S.sesion = j.sesion; S.usuario = j.usuario; S.listas = j.listas; S.foto = j.foto || '';
      guardar('sesion', S.sesion); guardar('usuario', S.usuario); guardar('listas', S.listas); guardar('foto', S.foto);
      location.hash = '#/'; rutear();
      refrescar(true).catch(() => {});
    } catch (e) {
      vistaEntrar(e.message);
    }
  }
  /* ================= Instalar (abierta sin iniciar sesión: el enlace de la hoja lleva aquí) ================= */
  function vistaInstalar() {
    const ua = navigator.userAgent;
    const instalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const ios = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
    const android = /android/i.test(ua);
    const GUIAS = {
      ios: ['iPhone o iPad', ['Abre este enlace en Safari.', 'Toca el botón Compartir (el cuadrado con la flecha hacia arriba).', 'Elige «Agregar a inicio» y luego «Agregar».']],
      android: ['Teléfono Android', ['Abre este enlace en Chrome.', 'Toca el menú ⋮ de arriba a la derecha.', 'Elige «Instalar app» o «Agregar a la pantalla principal».']],
      pc: ['Computador', ['Abre este enlace en Chrome o Edge.', 'Pulsa el icono de instalar que aparece a la derecha de la barra de direcciones, o abre el menú ⋮ y busca «Instalar».', 'Confirma. Acervo queda en tu escritorio y en tus aplicaciones.']]
    };
    const mio = ios ? 'ios' : android ? 'android' : 'pc';
    const guia = k => '<ol class="pasos">' + GUIAS[k][1].map(t => '<li>' + esc(t) + '</li>').join('') + '</ol>';
    const cuerpo = instalada
      ? '<div class="listo-chico">' + ico('check') + 'Ya estás usando Acervo como app.</div>'
      : (S.instalar
          ? '<button type="button" class="boton oro boton-ancho" data-instalar>' + ico('instalar') + 'Instalar Acervo</button>' +
            '<p class="muted" style="font-size:14px;text-align:center">Un toque y queda como una app más.</p>'
          : '<p class="lab">' + esc(GUIAS[mio][0]) + '</p>' + guia(mio)) +
        '<details class="otros"><summary>Instrucciones para otros dispositivos</summary>' +
        Object.keys(GUIAS).filter(k => k !== mio).map(k => '<p class="lab" style="margin-top:14px">' + esc(GUIAS[k][0]) + '</p>' + guia(k)).join('') + '</details>';
    app.innerHTML = '<div class="entrar"><div class="sol" aria-hidden="true"></div><div class="luna" aria-hidden="true"></div>' +
      '<div class="marca"><div class="logo">' + ARCO + '</div>Boleita' + (CFG.entorno ? ' <span class="prueba" style="margin-left:auto">' + esc(CFG.entorno) + '</span>' : '') + '</div>' +
      '<div class="arco" aria-hidden="true"><svg viewBox="0 0 80 74">' + SOFA + '<path d="M30 30v14M50 30v14"/></svg></div>' +
      '<section class="tarjeta-entrar"><h1>Instala Acervo</h1><p>Tenla en tu teléfono o computador como una app, sin pasar por la hoja de cálculo.</p>' +
      cuerpo + '<a class="boton verde boton-ancho" href="#/">' + (S.sesion ? 'Abrir Acervo' : 'Entrar a Acervo') + '</a></section></div>';
    window.scrollTo(0, 0);
  }
  function salir(volver) {
    S.sesion = ''; S.usuario = null; S.inventario = null; S.datos = null;
    ['sesion', 'usuario', 'foto', 'inventario', 'datos', 'recientes'].forEach(k => guardar(k, null));
    try { caches.delete(CACHE_FOTOS); } catch (e) {}
    try { google.accounts.id.disableAutoSelect(); } catch (e) {}
    cerrarHoja(); cerrarEscaner();
    if (volver !== false) { location.hash = '#/'; }
    vistaEntrar();
  }

  /* ================= Inicio ================= */
  async function vistaInicio() {
    const sinInstalar = !matchMedia('(display-mode: standalone)').matches && !navigator.standalone;
    const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    pintar('inicio',
      '<div class="banda"><div class="envoltura" style="padding:0">' +
      '<div class="saludo">' + avatar() + '<div style="flex:1;min-width:0"><div class="sub-banda">' + saludoHora() + '</div>' +
      '<div class="titulo-banda" style="font-size:20px">' + esc(S.usuario.nombre) + '</div></div>' +
      (CFG.entorno ? '<span class="prueba">' + esc(CFG.entorno) + '</span>' : '') +
      '<button type="button" class="btn-banda" data-salir aria-label="Salir">' + ico('salir') + '</button></div>' +
      '<form class="buscador" role="search" data-buscar>' + ico('buscar') + '<label for="b-inicio" class="oculto">Buscar</label>' +
      '<input id="b-inicio" type="search" placeholder="Buscar mueble o código" enterkeyhint="search" autocomplete="off"></form></div></div>' +
      '<div class="envoltura"><div class="solapa"><div class="col-a">' +
      '<a class="escanear" href="#/escanear"><div class="cuadro">' + ico('qr', 'style="width:38px;height:38px"') + '</div>' +
      '<div style="flex:1"><div class="lab" style="color:var(--codigo)">Lo más rápido</div><div class="esc-titulo">Escanear un QR</div>' +
      '<div class="muted esc-sub">Abre la ficha de un mueble o una caja</div></div>' + ico('adelante', 'style="color:var(--gris)"') + '</a>' +
      '<div class="rapidas">' + [['entrada', 'Entrada', 'Sumar unidades'], ['salida', 'Salida', 'Sacar unidades'], ['mover', 'Mover', 'A otro lugar o caja'], ['estado', 'Estado', 'Cambiar su estado']]
        .map(([k, t, d]) => '<a class="rapida" href="#/escanear/' + k + '"><span class="b">' + ico(k) + '</span><span class="rt">' + t + '<small>' + d + '</small></span></a>').join('') + '</div>' +
      (soloConsulta() ? '' : '<button type="button" class="tarjeta agregar-fila" data-agregar><div class="mini">' + ico('sumar') + '</div>' +
        '<div style="flex:1;text-align:left"><div class="nombre-grande">Agregar mueble nuevo</div><div class="muted esc-sub">Solo hace falta la foto; lo demás, después</div></div>' + ico('adelante', 'style="color:var(--gris)"') + '</button>') +
      '<div id="ia-inicio"></div>' +
      '<div id="resumen"><div class="cargando"><i style="height:104px"></i></div></div>' +
      (sinInstalar ? '<a class="tarjeta instalar-fila" href="#/instalar"><div class="mini">' + ico('instalar') + '</div>' +
        '<div style="flex:1"><div class="nombre-grande">Instala Acervo</div><div class="muted esc-sub">' +
        (esIOS ? 'En Safari: Compartir › «Agregar a inicio».' : 'Ábrela como una app desde tu pantalla o escritorio.') + '</div></div>' +
        '<span class="boton oro" style="height:44px;padding:0 18px">' + (S.instalar ? 'Instalar' : 'Ver cómo') + '</span></a>' : '') +
      '</div><section class="col-b"><div class="cabecera"><h2>Actividad reciente</h2><a class="enlace-chico" href="#/historial">Ver todo</a></div><div id="actividad">' + cargando(5) + '</div></section>' +
      '</div></div>');
    if (S.datos) pintarInicioDatos();
    if (window.ACERVO_IA) window.ACERVO_IA.inicio();
    try {
      await refrescar(!S.datos);
      if (S.datos) pintarInicioDatos();
    } catch (e) {
      if (S.datos) return aviso(e.message);
      const act = document.getElementById('actividad');
      if (act) act.innerHTML = errorHtml(e, true);
    }
  }
  function pintarInicioDatos() {
    const r = S.datos.resumen;
    const res = document.getElementById('resumen');
    if (res) res.innerHTML = '<div class="tarjeta resumen">' +
      [[r.muebles, 'Muebles', '#/inventario'], [r.unidades, 'Unidades', '#/inventario'], [r.cajas, 'Cajas', '#/cajas'], [r.porReparar, 'A reparar', '']].map(([n, t, h]) =>
        (h ? '<a href="' + h + '">' : '<div>') + '<div class="num-grande">' + n + '</div><div class="lab">' + t + '</div>' + (h ? '</a>' : '</div>')).join('') + '</div>';
    const act = document.getElementById('actividad');
    if (act) act.innerHTML = listaEventos(S.datos.historial.slice(0, 12), true);
  }
  function iconoAccion(a) {
    const t = norm(a);
    if (/entrada/.test(t)) return 'entrada';
    if (/salida|baja|elimin/.test(t)) return 'salida';
    if (/traslado|caja movida|mover/.test(t)) return 'mover';
    if (/estado/.test(t)) return 'estado';
    if (/caja/.test(t)) return 'caja';
    return 'inventario';
  }
  function listaEventos(lista, conEnlace) {
    if (!lista || !lista.length) return '<div class="vacio">Todavía no hay actividad.</div>';
    return '<div class="lista' + (conEnlace === 'rejilla' ? ' rejilla' : '') + '">' + lista.map(h => {
      const esCaja = /^cj-/i.test(h.codigo);
      const dest = h.codigo ? (esCaja ? '#/c/' : '#/m/') + encodeURIComponent(h.codigo) : '';
      const tag = conEnlace && dest ? 'a href="' + dest + '"' : 'div';
      const det = [h.antes && h.despues ? h.antes + ' → ' + h.despues : '', h.detalle].filter(Boolean).join(' · ');
      return '<' + tag + ' class="fila"><div class="mini' + (esCaja ? ' caja' : '') + '">' + ico(h.codigo ? iconoAccion(h.accion) : (/caja/i.test(h.accion + ' ' + h.mueble) ? 'caja' : 'reloj')) + '</div>' +
        '<div class="cuerpo">' + (h.codigo ? '<div class="codigo">' + esc(h.codigo) + '</div>' : '') +
        '<div class="nombre">' + esc(h.mueble || h.accion) + '</div>' +
        '<div class="detalle">' + esc(h.accion) + ' · ' + esc(h.usuario) + ' · ' + esc(cuando(h.cuando)) + '</div>' +
        (det ? '<div class="detalle" style="white-space:normal">' + esc(det) + '</div>' : '') + '</div></' + tag.split(' ')[0] + '>';
    }).join('') + '</div>';
  }

  /* ================= Inventario ================= */
  async function cargarInventario(forzar) {
    await refrescar(forzar || !S.datos);
    return S.datos ? S.datos.muebles : [];
  }
  function vistaInventario(q) {
    if (q !== undefined) S.filtro.q = q;
    const L = S.listas || { ubicaciones: [], tipos: [] };
    pintar('inventario',
      '<div class="banda banda-baja"><div class="envoltura" style="padding:0"><div style="display:flex;align-items:center;gap:12px">' +
      '<div style="flex:1"><div class="sub-banda">Todos los muebles</div><h1 class="titulo-banda">Inventario</h1></div>' +
      (soloConsulta() ? '' : '<button type="button" class="btn-banda btn-banda-texto" data-agregar aria-label="Agregar mueble nuevo">' + ico('sumar') + '<span>Agregar</span></button>') +
      '<button type="button" class="btn-banda" data-actualizar aria-label="Actualizar">' + ico('actualizar') + '</button></div>' +
      '<form class="buscador" role="search" data-filtrar>' + ico('buscar') + '<label for="b-inv" class="oculto">Buscar en el inventario</label>' +
      '<input id="b-inv" type="search" placeholder="Buscar mueble, código, material…" value="' + esc(S.filtro.q) + '" enterkeyhint="search" autocomplete="off"></form></div></div>' +
      '<div class="envoltura" style="padding-top:18px;display:flex;flex-direction:column;gap:14px">' +
      '<div class="segmento" role="group" aria-label="Qué muebles ver">' +
      [['', 'Todo'], ['fuera', 'Fuera de cajas'], ['cajas', 'En cajas']].map(([k, t]) =>
        '<button type="button" data-donde="' + k + '" aria-pressed="' + (S.filtro.donde === k) + '">' + t + '<span class="seg-n" id="seg-' + (k || 'todo') + '"></span></button>').join('') + '</div>' +
      '<div class="filtros" role="group" aria-label="Filtros">' +
      '<button type="button" class="chip" data-estado="-1" aria-pressed="' + (S.filtro.estado === -1) + '">Todos</button>' +
      '<button type="button" class="chip chip-pend" id="chip-pend" data-pend aria-pressed="' + !!S.filtro.pend + '" hidden>Por completar</button>' +
      cortos().map((e, i) => '<button type="button" class="chip" data-estado="' + i + '" aria-pressed="' + (S.filtro.estado === i) + '">' + esc(e) + '</button>').join('') +
      '<label class="oculto" for="f-ubic">Ubicación</label><select id="f-ubic" class="selector" data-f="ubic"><option value="">Ubicación: todas</option>' +
      (L.ubicaciones || []).map(u => '<option' + (S.filtro.ubic === u ? ' selected' : '') + '>' + esc(u) + '</option>').join('') + '</select>' +
      '<label class="oculto" for="f-tipo">Tipo</label><select id="f-tipo" class="selector" data-f="tipo"><option value="">Tipo: todos</option>' +
      tiposOrden().map(u => '<option' + (S.filtro.tipo === u ? ' selected' : '') + '>' + esc(u) + '</option>').join('') + '</select></div>' +
      '<div id="resultado">' + (S.inventario ? '' : cargando(5)) + '</div></div>');
    if (S.inventario) dibujarResultado(S.inventario.muebles);
    cargarInventario(!S.inventario)
      .then(dibujarResultado)
      .catch(e => { if (!S.inventario) { const r = document.getElementById('resultado'); if (r) r.innerHTML = errorHtml(e, true); } else aviso(e.message); });
  }
  // Solo la parte del mueble que está fuera de cajas, o dentro de cajas (con sus unidades). Un mueble repartido sale en las dos.
  function porDonde(m, donde) {
    if (!donde) return m;
    const ls = m.lugares.filter(l => donde === 'cajas' ? (l.caja && l.total > 0) : !l.caja);
    if (!ls.length) return null;
    const estados = m.estados.map(() => 0);
    ls.forEach(l => (l.num || []).forEach((n, i) => { if (i < estados.length) estados[i] += n; }));
    return Object.assign({}, m, { lugares: ls, estados: estados, total: ls.reduce((a, l) => a + l.total, 0) });
  }
  function filtrar(muebles) {
    const f = S.filtro, q = norm(f.q).trim();
    return muebles.map(m => porDonde(m, f.donde)).filter(Boolean).filter(m => {
      if (f.estado >= 0 && !(m.estados[f.estado] > 0)) return false;
      if (f.ubic && !m.lugares.some(l => l.ubic === f.ubic)) return false;
      if (f.tipo && m.tipo !== f.tipo) return false;
      if (f.pend && !porCompletar(m)) return false;
      if (!q) return true;
      const texto = norm([m.codigo, m.nombre, m.tipo, m.categoria, m.material, m.medidas, m.color, m.descripcion].concat(m.lugares.map(l => l.texto)).join(' '));
      return q.split(/\s+/).every(p => texto.indexOf(p) >= 0);
    });
  }
  function dibujarResultado(muebles) {
    const r = document.getElementById('resultado');
    if (!r) return;
    const lista = filtrar(muebles || []);
    const unidades = lista.reduce((a, m) => a + m.total, 0);
    const chip = document.getElementById('chip-pend');
    if (chip) { const n = (muebles || []).filter(porCompletar).length; chip.hidden = !n && !S.filtro.pend; chip.textContent = 'Por completar · ' + n; }
    [['', 'todo'], ['fuera', 'fuera'], ['cajas', 'cajas']].forEach(([k, id]) => {
      const el = document.getElementById('seg-' + id);
      if (el) el.textContent = String((muebles || []).filter(m => porDonde(m, k)).length);
    });
    r.innerHTML = '<p class="cuenta">' + plural(lista.length, 'mueble', 'muebles') + ' · ' + plural(unidades, 'unidad', 'unidades') + '</p>' +
      (lista.length ? '<div class="lista tickets" style="margin-top:12px">' + lista.slice(0, 400).map(m => {
        const e = estadoPrincipal(m.estados);
        const lugarTxt = m.lugares.length === 1 ? m.lugares[0].texto : plural(m.lugares.length, 'lugar', 'lugares');
        return '<a class="ticket" href="#/m/' + encodeURIComponent(m.codigo) + '">' + miniatura(m) +
          '<div class="info"><span class="codigo">' + esc(m.codigo) + '</span><span class="grande' + (esSinNombre(m.nombre) ? ' sin-nombre' : '') + '">' + esc(nombreVisible(m.nombre)) + '</span>' +
          '<span class="muted" style="font-size:13px">' + (porCompletar(m) ? '<span class="pill pend">Por completar</span> ' : '') + esc([m.tipo, m.categoria].filter(Boolean).join(' · ')) + '</span></div>' +
          '<div class="dato"><span class="lab">Dónde</span><b>' + esc(lugarTxt) + '</b></div>' +
          '<div class="dato"><span class="lab">' + plural(m.total, 'unidad', 'unidades') + '</span>' +
          (e >= 0 ? '<span class="pill ' + claseEstado(e) + '">' + esc(cortos()[e]) + '</span>' : '<span class="pill neutra">Sin unidades</span>') + '</div></a>';
      }).join('') + '</div>' : '<div class="vacio" style="margin-top:12px">' + (S.filtro.donde === 'cajas' && !S.filtro.q ? 'No hay nada guardado en cajas con esos filtros.' : 'No hay muebles con esos filtros.') + '</div>');
  }

  /* ================= Ficha del mueble ================= */
  let fichaActual = null;
  let fotoVista = 0;
  async function vistaFicha(codigo, accionInicial) {
    const m = muebleDe(codigo);
    const guardadas = await fotosGuardadas(m ? m.codigo : codigo);
    if (m) {
      fichaActual = Object.assign({}, m, { fotos: guardadas || [], enlaceQR: m.qr, historial: null });
      fotoVista = 0;
      recordar({ tipo: 'm', codigo: m.codigo, nombre: m.nombre });
      dibujarFicha(fichaActual, 0);
      if (accionInicial) abrirAccion(accionInicial);
    } else {
      pintar('inventario', '<div class="envoltura" style="padding-top:24px">' + cargando(4) + '</div>');
    }
    try {
      const f = await api('ficha', { codigo: codigo, tengo: (guardadas || []).map(x => x.fp) });
      if (!/^#\/m\//.test(location.hash) || (fichaActual && m && fichaActual.codigo !== f.codigo)) return;
      const fotos = await fotosNuevas(f.codigo, f.fotos, guardadas);
      const nueva = Object.assign(f, { fotos: fotos });
      revisarMini(f.codigo, fotos, guardadas);
      if ((hojaEstado || formu) && fichaActual && fichaActual.codigo === f.codigo) {   // hay un formulario abierto: no se mueven los lugares
        fichaActual.fotos = fotos; fichaActual.historial = f.historial;
      } else fichaActual = nueva;
      recordar({ tipo: 'm', codigo: f.codigo, nombre: f.nombre });
      if (m) sinSalto(() => dibujarFicha(fichaActual, fotoVista)); else dibujarFicha(fichaActual, fotoVista);
      if (!m && accionInicial) abrirAccion(accionInicial);
    } catch (e) {
      if (m) { if (fichaActual && !fichaActual.historial) { fichaActual.historial = []; dibujarFicha(fichaActual, fotoVista); } return aviso(e.message); }
      pintar('inventario', '<div class="envoltura" style="padding-top:24px">' + errorHtml(e, true) +
        '<p style="text-align:center"><a class="enlace-chico" href="#/inventario">Ir al inventario</a></p></div>');
    }
  }

  /* Fotos guardadas en el teléfono (ya reducidas): la segunda vez no se descargan. */
  const CACHE_FOTOS = PREF + '-fotos-v1';
  const claveFoto = cod => new Request('https://acervo.local/foto/' + encodeURIComponent(String(cod).toLowerCase()));
  async function fotosGuardadas(cod) {
    try { const c = await caches.open(CACHE_FOTOS); const r = await c.match(claveFoto(cod)); return r ? await r.json() : null; } catch (e) { return null; }
  }
  async function fotosNuevas(cod, recibidas, guardadas) {
    const out = [];
    for (const x of recibidas || []) {
      if (x.igual) { const g = (guardadas || []).find(y => y.fp === x.fp); if (g) out.push(g); continue; }
      out.push({ tipo: x.tipo, fp: x.fp, src: await achicar(x.src) });
    }
    try { const c = await caches.open(CACHE_FOTOS); await c.put(claveFoto(cod), new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } })); } catch (e) {}
    return out;
  }
  // Reduce la foto a 1280 px como máximo (la imagen se ve igual en pantalla, pero pesa mucho menos al guardarla).
  function achicar(src) {
    if (!/^data:image\//.test(src)) return Promise.resolve(src);
    return new Promise(res => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1280 / Math.max(img.width, img.height));
        if (k >= 1 && src.length < 400000) return res(src);
        try {
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          const out = c.toDataURL('image/jpeg', 0.86);
          res(out.length < src.length ? out : src);
        } catch (e) { res(src); }
      };
      img.onerror = () => res(src);
      img.src = src;
    });
  }
  /* ================= Miniaturas (fotos pequeñas) =================
   * El inventario guarda una foto pequeña de cada mueble (hoja oculta «Miniaturas»). La app las trae una vez,
   * las guarda en el teléfono y después solo pide las nuevas. Si a un mueble le falta, la arma ella misma, de a pocos. */
  const CACHE_MINIS = PREF + '-minis-v1';
  const MINIS = {};   // código en minúsculas → { codigo, v, src }
  const claveMini = cod => new Request('https://acervo.local/mini/' + encodeURIComponent(String(cod).toLowerCase()));
  const miniDe = cod => { const x = MINIS[String(cod || '').toLowerCase()]; return x ? x.src : ''; };
  let minisLocales = null;
  function cargarMinisLocales() {
    if (!minisLocales) minisLocales = (async () => {
      try {
        const c = await caches.open(CACHE_MINIS);
        const ks = await c.keys();
        await Promise.all(ks.map(async k => { const r = await c.match(k); const x = r && await r.json(); if (x && x.codigo && x.src) MINIS[x.codigo.toLowerCase()] = x; }));
      } catch (e) {}
      return Object.keys(MINIS).length;
    })();
    return minisLocales;
  }
  async function ponerMini(x) {
    MINIS[x.codigo.toLowerCase()] = x;
    try { const c = await caches.open(CACHE_MINIS); await c.put(claveMini(x.codigo), new Response(JSON.stringify(x), { headers: { 'Content-Type': 'application/json' } })); } catch (e) {}
  }
  async function quitarMini(cod) {
    delete MINIS[String(cod).toLowerCase()];
    try { const c = await caches.open(CACHE_MINIS); await c.delete(claveMini(cod)); } catch (e) {}
  }
  // Foto pequeña (~280 px, menos de 45 000 caracteres) para listas, cajas y la ficha impresa de la caja.
  function hacerMini(src) {
    if (!/^data:image\//.test(src || '')) return Promise.resolve('');
    return new Promise(res => {
      const img = new Image();
      img.onload = () => {
        try {
          let lado = 280, calidad = 0.72, out = '';
          for (let i = 0; i < 4; i++) {
            const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
            const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
            out = c.toDataURL('image/jpeg', calidad);
            if (out.length <= 45000) break;
            lado = Math.round(lado * 0.8); calidad = Math.max(0.5, calidad - 0.1);
          }
          res(out.length <= 45000 ? out : '');
        } catch (e) { res(''); }
      };
      img.onerror = () => res('');
      img.src = src;
    });
  }
  let pintarFotosT = 0;
  const repintarFotos = () => { clearTimeout(pintarFotosT); pintarFotosT = setTimeout(() => alCambiarDatos(), 250); };
  let minisSync = null, minisSyncT = 0;
  function sincronizarMinis(forzar) {
    if (!S.sesion || !CFG.api) return Promise.resolve();
    if (minisSync) return minisSync;
    if (!forzar && Date.now() - minisSyncT < 60000) return Promise.resolve();
    minisSync = (async () => {
      await cargarMinisLocales();
      let cambios = 0;
      for (let i = 0; i < 12; i++) {
        const tengo = {};
        Object.keys(MINIS).forEach(k => { tengo[k] = MINIS[k].v || ''; });
        const j = await api('minis', { tengo: tengo });
        for (const x of j.minis || []) { await ponerMini(x); cambios++; }
        for (const k of j.quitar || []) { await quitarMini(k); cambios++; }
        if (!j.mas) break;
      }
      minisSyncT = Date.now();
      if (cambios) repintarFotos();
    })().catch(() => {}).finally(() => { minisSync = null; });
    return minisSync;
  }
  // Arma las miniaturas que faltan: pide la foto grande de a 3 muebles y sube la pequeña.
  // Sin «solo», hace como mucho unas pocas por vez (para no gastar datos del teléfono).
  let rellenando = false, rellenadas = 0;
  const intentadas = new Set();
  async function rellenarMinis(solo, alAvanzar) {
    if (rellenando || !S.datos || !S.sesion) return 0;
    rellenando = true;
    let hechas = 0;
    try {
      await cargarMinisLocales();
      if (!minisSyncT) await sincronizarMinis(true);   // primero las que ya están en el inventario
      const quiero = solo ? solo.map(c => String(c).toLowerCase()) : null;
      const lista = S.datos.muebles.filter(m => m.conFoto && !m.foto && !MINIS[m.codigo.toLowerCase()] && !intentadas.has(m.codigo.toLowerCase()) &&
                                                (!quiero || quiero.indexOf(m.codigo.toLowerCase()) >= 0));
      const tope = solo ? Infinity : 12;
      while (lista.length && (solo || rellenadas < tope) && document.visibilityState === 'visible' && S.sesion) {
        const grupo = lista.splice(0, 3);
        grupo.forEach(m => intentadas.add(m.codigo.toLowerCase()));
        const j = await api('fotosMini', { codigos: grupo.map(m => m.codigo) });
        const subir = [];
        for (const f of j.fotos || []) { const mini = await hacerMini(f.src); if (mini) subir.push({ codigo: f.codigo, mini: mini }); }
        if (subir.length) {
          await api('miniaturas', { lista: subir });
          for (const x of subir) await ponerMini({ codigo: x.codigo, v: '', src: x.mini });
          rellenadas += subir.length; hechas += subir.length;
          repintarFotos();
        }
        if (alAvanzar) alAvanzar(hechas, lista.length);
      }
    } catch (e) {} finally { rellenando = false; }
    return hechas;
  }
  // Al abrir una ficha: si su foto principal es nueva (o no tiene miniatura), se arma la miniatura con la foto que ya llegó.
  async function revisarMini(cod, fotos, guardadas) {
    const p = (fotos || [])[0];
    if (!p || !/^data:image\//.test(p.src || '')) return;
    if (MINIS[String(cod).toLowerCase()]) return;   // (la huella de Google cambia con el tiempo: no sirve para saber si cambió la foto)
    const mini = await hacerMini(p.src);
    if (!mini) return;
    try { await api('miniaturas', { lista: [{ codigo: cod, mini: mini }] }); await ponerMini({ codigo: cod, v: '', src: mini }); } catch (e) {}
  }

  function dibujarFicha(f, foto) {
    const fotos = f.fotos || [];
    const fx = fotos[foto] || fotos[0];
    const e = estadoPrincipal(f.estados);
    const datos = [['Material', f.material], ['Medidas', f.medidas], ['Color', f.color], ['Categoría', f.categoria]].filter(x => x[1]);
    pintar('inventario', '<article class="vista-ficha">' +
      '<div class="foto-zona">' + (fx ? '<img src="' + esc(fx.src) + '" alt="Foto ' + esc(fx.tipo.toLowerCase()) + ' de ' + esc(f.nombre) + '">' : dibujoTipo(f.tipo).replace('viewBox', 'style="fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round" viewBox')) +
      '<a class="flotante" style="left:20px" href="#/inventario" data-atras aria-label="Volver">' + ico('atras') + '</a>' +
      (f.enlaceQR ? '<a class="flotante" style="right:20px" href="' + esc(f.enlaceQR) + '" target="_blank" rel="noopener" aria-label="Ver e imprimir la ficha con QR">' + ico('imprimir') + '</a>' : '') +
      (fotos.length > 1 ? '<div class="alternar" role="group" aria-label="Foto">' + fotos.map((x, i) =>
        '<button type="button" data-foto="' + i + '" aria-pressed="' + (x === fx) + '">' + esc(x.tipo) + '</button>').join('') + '</div>' : '') + '</div>' +
      '<div class="hoja-ficha">' +
      '<div><div class="codigo">' + esc(f.codigo) + '</div><h1' + (esSinNombre(f.nombre) ? ' class="sin-nombre"' : '') + '>' + esc(nombreVisible(f.nombre)) + '</h1><div class="etiquetas">' +
      [f.tipo].filter(Boolean).map(t => '<span class="pill neutra">' + esc(t) + '</span>').join('') +
      '<span class="pill ' + (e >= 0 ? claseEstado(e) : 'neutra') + '">' + plural(f.total, 'unidad', 'unidades') + (e >= 0 ? ' · ' + esc(cortos()[e].toLowerCase()) : '') + '</span></div></div>' +
      (porCompletar(f) && !soloConsulta() ? '<div class="aviso-suave completar"><span>Faltan datos: ' + esc([esSinNombre(f.nombre) ? 'nombre' : '', f.tipo ? '' : 'tipo'].filter(Boolean).join(' y ')) + '.</span>' +
        '<button type="button" class="boton verde" data-accion="editar">' + ico('lapiz') + 'Completar</button></div>' : '') +
      '<section aria-label="Dónde está" class="donde">' + (f.lugares.length ? f.lugares.map(l =>
        '<div class="donde-fila"><div class="pin">' + ico(l.caja ? 'caja' : 'pin') + '</div><div class="lugar">' + esc(l.texto) +
        '<small>' + esc(desglose(l.num)) + '</small></div><div class="num">×' + l.total + '</div></div>').join('') :
        '<div class="donde-fila"><div class="lugar">Sin lugar registrado</div></div>') + '</section>' +
      '<div class="acciones-ficha"><button type="button" class="boton oro" data-accion="entrada">' + ico('entrada') + 'Entrada</button>' +
      '<button type="button" class="boton suave" data-accion="salida"' + (f.total ? '' : ' disabled') + '>' + ico('salida', 'style="color:var(--codigo)"') + 'Salida</button>' +
      '<button type="button" class="boton verde circular" data-accion="mas" aria-label="Más acciones: mover, cambiar estado, imprimir">' + ico('mas') + '</button></div>' +
      (datos.length ? '<div class="datos">' + datos.map(d => '<div class="dato-caja"><span class="lab">' + esc(d[0]) + '</span><b>' + esc(d[1]) + '</b></div>').join('') + '</div>' : '') +
      (f.descripcion ? '<p class="descripcion">' + esc(f.descripcion) + '</p>' : '') +
      '<section><div class="cabecera"><h2>Historial</h2></div>' + historialFicha(f.historial) + '</section>' +
      '</div></article>');
  }
  function historialFicha(h) {
    if (h === null) return cargando(2);
    if (!h || !h.length) return '<p class="muted" style="margin:0">Sin movimientos registrados.</p>';
    return '<div>' + h.map(x => '<div class="evento"><span class="punto" aria-hidden="true"></span><div><div class="que">' + esc(x.accion) +
      '</div><div class="mas">' + esc([x.antes && x.despues ? x.antes + ' → ' + x.despues : '', x.detalle].filter(Boolean).join(' · ')) +
      '<br>' + esc(x.usuario) + ' · ' + esc(cuando(x.cuando)) + '</div></div></div>').join('') + '</div>';
  }

  /* ================= Formularios (hoja inferior) ================= */
  let hojaEstado = null;
  function abrirHoja(html) {
    const abierta = !hojaFondo.hidden && hojaFondo.querySelector('.hoja-panel');
    if (abierta) {   // ya está abierta: solo se cambia el contenido (sin volver a animar ni mover el foco)
      const a = document.activeElement;
      let sel = '';
      if (a && abierta.contains(a)) {
        if (a.id) sel = '#' + a.id;
        else { const d = Array.from(a.attributes).find(x => /^data-/.test(x.name)); if (d) sel = '[' + d.name + '="' + d.value + '"]'; }
      }
      abierta.innerHTML = html;
      const foco = abierta.querySelector('[data-foco]') || (sel && abierta.querySelector(sel));
      if (foco) foco.focus();
      return;
    }
    hojaFondo.innerHTML = '<div class="hoja-panel" role="dialog" aria-modal="true" aria-labelledby="hoja-t">' + html + '</div>';
    hojaFondo.hidden = false;
    document.body.style.overflow = 'hidden';
    const foco = hojaFondo.querySelector('[data-foco]') || hojaFondo.querySelector('button');
    if (foco) foco.focus();
  }
  function cerrarHoja() {
    const habia = !!formu;
    hojaFondo.hidden = true; hojaFondo.innerHTML = ''; hojaEstado = null; formu = null; document.body.style.overflow = '';
    if (habia) setTimeout(() => { if (!formu && /^#\/(c\/|inventario)/.test(location.hash)) alCambiarDatos(); }, 0);
  }
  const cabHoja = (icono, titulo, f) => '<div class="tirador" aria-hidden="true"></div><div class="hoja-cab"><div class="icono">' + ico(icono) + '</div>' +
    '<div style="flex:1;min-width:0"><h2 id="hoja-t">' + titulo + '</h2><div class="muted" style="font-size:13px;margin-top:2px"><span class="codigo">' +
    esc(f.codigo) + '</span> · ' + esc(f.nombre) + '</div></div><button type="button" class="cerrar" data-cerrar aria-label="Cerrar">' + ico('cerrar') + '</button></div>';

  function abrirAccion(tipo) {
    const f = fichaActual;
    if (!f) return;
    if (tipo === 'mas') {
      abrirHoja('<div class="tirador" aria-hidden="true"></div><div class="hoja-cab"><div style="flex:1"><h2 id="hoja-t">Más acciones</h2></div>' +
        '<button type="button" class="cerrar" data-cerrar aria-label="Cerrar">' + ico('cerrar') + '</button></div><div class="lista">' +
        [['mover', 'Mover unidades', 'De un lugar o caja a otro', true], ['estado', 'Cambiar estado', 'Por ejemplo, de buen estado a por reparar', true],
         ['editar', 'Editar datos', 'Nombre, código, tipo, fotos, medidas…', false, 'lapiz'], ['baja', 'Dar de baja', 'Algunas unidades o el mueble completo', false, 'basura']]
          .map(([k, t, d, pideUnidades, icono]) => '<button type="button" class="fila" style="background:var(--campo)" data-accion="' + k + '"' + (!pideUnidades || f.total ? '' : ' disabled') + '><div class="mini' + (k === 'baja' ? ' peligro-suave' : '') + '">' + ico(icono || k) + '</div>' +
          '<div class="cuerpo"><div class="nombre">' + t + '</div><div class="detalle">' + d + '</div></div>' + ico('adelante') + '</button>').join('') +
        (f.enlaceQR ? '<a class="fila" style="background:var(--campo)" href="' + esc(f.enlaceQR) + '" target="_blank" rel="noopener"><div class="mini">' + ico('imprimir') + '</div>' +
          '<div class="cuerpo"><div class="nombre">Ficha y etiqueta QR</div><div class="detalle">Ver e imprimir</div></div>' + ico('adelante') + '</a>' : '') + '</div>');
      return;
    }
    if (tipo === 'editar' || tipo === 'baja') return abrirForm(tipo);
    const conUnidades = f.lugares.filter(l => l.total > 0);
    if (tipo !== 'entrada' && !conUnidades.length) { aviso('Este mueble no tiene unidades.'); return; }
    const lugarInicial = conUnidades[0] || f.lugares[0];
    hojaEstado = { tipo: tipo, cantidad: 1, nota: '', listo: false, error: '',
                   origen: tipo === 'entrada' ? null : f.lugares.indexOf(conUnidades[0]),
                   destino: tipo === 'entrada' ? destinoDeLugar(lugarInicial) : null, dep: tipo === 'entrada' && lugarInicial && !lugarInicial.caja ? lugarInicial.dep : '',
                   estado: tipo === 'entrada' ? 0 : -1, a: -1 };
    if (tipo !== 'entrada') hojaEstado.estado = primerEstadoCon(f.lugares[hojaEstado.origen]);
    dibujarHoja();
  }
  function destinoDeLugar(l) {
    if (!l) { const u = (S.listas && S.listas.ubicaciones || [])[0]; return u ? { ubic: u } : null; }
    return l.caja ? { caja: l.caja } : { ubic: l.ubic };
  }
  function primerEstadoCon(l) { return l ? l.num.findIndex(n => n > 0) : -1; }
  const mismoDestino = (a, b) => !!a && !!b && (a.caja ? a.caja === b.caja : (!b.caja && a.ubic === b.ubic));

  function opcionesDestino(sel, attr, soloUbic) {
    const L = S.listas || { ubicaciones: [], cajas: [] };
    const ops = (L.ubicaciones || []).map(u => ({ v: { ubic: u }, t: u }))
      .concat(soloUbic ? [] : (L.cajas || []).map(c => ({ v: { caja: c.codigo }, t: 'Caja ' + c.codigo + (c.nombre ? ' · ' + c.nombre : '') })));
    return '<div class="opciones" role="group" aria-label="Lugar">' + ops.map((o, i) => {
      return '<button type="button" class="opcion" data-' + (attr || 'destino') + '="' + i + '" aria-pressed="' + mismoDestino(o.v, sel) + '">' + esc(o.t) + '</button>';
    }).join('') + '</div>';
  }
  function listaDestinos(soloUbic) {
    const L = S.listas || { ubicaciones: [], cajas: [] };
    return (L.ubicaciones || []).map(u => ({ ubic: u })).concat(soloUbic ? [] : (L.cajas || []).map(c => ({ caja: c.codigo })));
  }
  function selectDeposito(dest, dep, attr) {
    if (!dest || dest.caja) return '';
    const deps = ((S.listas && S.listas.depositos) || []).filter(d => d.ubic.toLowerCase() === dest.ubic.toLowerCase());
    if (!deps.length) return '';
    return '<div><label class="lab" for="h-dep" style="display:block;margin-bottom:8px">Depósito (opcional)</label>' +
      '<select id="h-dep" class="select-campo" data-' + (attr || 'dep') + '><option value="">Sin depósito</option>' +
      deps.map(d => '<option' + (d.nombre === dep ? ' selected' : '') + '>' + esc(d.nombre) + '</option>').join('') + '</select></div>';
  }
  function opcionesOrigen(f, sel) {
    return '<div class="opciones" role="group" aria-label="Lugar">' + f.lugares.map((l, i) => l.total > 0 ?
      '<button type="button" class="opcion" data-origen="' + i + '" aria-pressed="' + (i === sel) + '">' + esc(l.texto) + ' <small>×' + l.total + '</small></button>' : '').join('') + '</div>';
  }
  function opcionesEstado(attr, sel, num, excluir) {
    return '<div class="opciones" role="group" aria-label="Estado" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr))">' + cortos().map((e, i) => {
      const n = num ? num[i] : null;
      const deshab = (num && !(n > 0)) || i === excluir;
      return '<button type="button" class="opcion" data-' + attr + '="' + i + '" aria-pressed="' + (i === sel) + '"' + (deshab ? ' disabled' : '') + '>' + esc(e) +
        (num ? ' <small>×' + n + '</small>' : '') + '</button>';
    }).join('') + '</div>';
  }
  function maximo() {
    const h = hojaEstado, f = fichaActual;
    if (h.tipo === 'entrada') return 9999;
    const l = f.lugares[h.origen];
    return l && h.estado >= 0 ? l.num[h.estado] : 0;
  }
  function dibujarHoja() {
    const h = hojaEstado, f = fichaActual;
    if (!h) return;
    const titulos = { entrada: ['entrada', 'Registrar entrada'], salida: ['salida', 'Registrar salida'], mover: ['mover', 'Mover unidades'], estado: ['estado', 'Cambiar estado'] };
    const [icono, titulo] = titulos[h.tipo];
    if (h.listo) {
      abrirHoja(cabHoja(icono, titulo, f) + '<div class="listo"><div class="ok">' + ico('check', 'style="width:44px;height:44px"') + '</div>' +
        '<h2 style="font-size:22px;margin:0">Listo</h2><p role="status" style="margin:0;font-size:15px;line-height:1.5;color:var(--gris)">' + esc(h.mensaje) + '</p>' +
        '<button type="button" class="boton verde" data-cerrar data-foco>Volver a la ficha</button>' +
        '<button type="button" class="boton texto" data-otra>Registrar otra</button></div>');
      return;
    }
    const max = maximo();
    if (h.cantidad > max && max > 0) h.cantidad = max;
    let cuerpo = '';
    const seccion = (t, html) => '<div><p class="lab" style="margin-bottom:8px">' + t + '</p>' + html + '</div>';
    if (h.tipo === 'entrada') {
      cuerpo += seccion('A dónde llegan', opcionesDestino(h.destino)) + selectDeposito(h.destino, h.dep) +
        seccion('Estado de esas unidades', opcionesEstado('est', h.estado, null));
    } else {
      cuerpo += seccion(h.tipo === 'salida' ? 'De dónde salen' : h.tipo === 'mover' ? 'Desde' : 'Dónde están', opcionesOrigen(f, h.origen));
      cuerpo += seccion(h.tipo === 'estado' ? 'Estado actual («de»)' : 'Estado de esas unidades', opcionesEstado('est', h.estado, f.lugares[h.origen] && f.lugares[h.origen].num));
      if (h.tipo === 'estado') cuerpo += seccion('Nuevo estado («a»)', opcionesEstado('a', h.a, null, h.estado));
      if (h.tipo === 'mover') {
        cuerpo += seccion('Hacia', opcionesDestino(h.destino)) + selectDeposito(h.destino, h.dep);
      }
    }
    cuerpo += seccion('Cantidad' + (h.tipo !== 'entrada' && max ? ' (máximo ' + max + ')' : ''),
      '<div class="contador"><button type="button" class="paso" data-paso="-1" aria-label="Una menos">' + ico('menos') + '</button>' +
      '<label for="h-cant" class="oculto">Cantidad</label><input id="h-cant" type="number" inputmode="numeric" min="1"' + (h.tipo !== 'entrada' ? ' max="' + max + '"' : '') + ' value="' + h.cantidad + '" data-cant>' +
      '<button type="button" class="paso mas" data-paso="1" aria-label="Una más">' + ico('sumar') + '</button></div>');
    cuerpo += '<div><label class="lab" for="h-nota" style="display:block;margin-bottom:8px">Nota</label><input id="h-nota" class="texto-campo" type="text" data-nota value="' + esc(h.nota) + '" placeholder="' +
      ({ entrada: 'Ej.: llegó del proveedor', salida: 'Ej.: se entregó al cliente', mover: 'Ej.: para la exhibición', estado: 'Ej.: pata floja' }[h.tipo]) + '"></div>';
    if (h.error) cuerpo += '<div class="error" role="alert">' + esc(h.error) + '</div>';
    const textoCant = plural(h.cantidad, 'unidad', 'unidades');
    const verbo = { entrada: 'Registrar ', salida: 'Sacar ', mover: 'Mover ', estado: 'Cambiar ' }[h.tipo];
    cuerpo += '<button type="button" class="boton oro" data-enviar' + (h.enviando ? ' disabled' : '') + '>' + (h.enviando ? '<span class="giro"></span>Guardando…' : verbo + textoCant) + '</button>' +
      '<p class="muted" style="margin:-8px 0 0;text-align:center;font-size:12px">Queda en el historial a tu nombre, con fecha y hora.</p>';
    const y = hojaFondo.querySelector('.hoja-panel') ? hojaFondo.querySelector('.hoja-panel').scrollTop : 0;
    abrirHoja(cabHoja(icono, titulo, f) + cuerpo);
    const p = hojaFondo.querySelector('.hoja-panel'); if (p) p.scrollTop = y;
  }
  async function enviar() {
    const h = hojaEstado, f = fichaActual;
    h.error = '';
    const d = { codigo: f.codigo, cantidad: h.cantidad, nota: h.nota };
    const lugar = l => l.caja ? { ubicacion: l.caja, deposito: '' } : { ubicacion: l.ubic, deposito: l.dep };
    if (h.tipo === 'entrada') {
      if (!h.destino) h.error = 'Elige a dónde llegan.';
      Object.assign(d, h.destino && h.destino.caja ? { ubicacion: h.destino.caja, deposito: '' } : { ubicacion: h.destino && h.destino.ubic, deposito: h.dep });
      d.estado = (S.listas && S.listas.estados || [])[h.estado];
    } else {
      const o = f.lugares[h.origen];
      if (!o) h.error = 'Elige el lugar.';
      else Object.assign(d, lugar(o));
      if (h.estado < 0) h.error = h.error || 'Elige el estado.';
      d.estado = (S.listas && S.listas.estados || [])[h.estado];
      if (h.tipo === 'estado') {
        if (h.a < 0) h.error = h.error || 'Elige el nuevo estado.';
        d.de = d.estado; d.a = (S.listas && S.listas.estados || [])[h.a];
      }
      if (h.tipo === 'mover') {
        if (!h.destino) h.error = h.error || 'Elige a dónde van.';
        else if (h.destino.caja) { d.hacia = h.destino.caja; d.depHacia = ''; } else { d.hacia = h.destino.ubic; d.depHacia = h.dep; }
      }
      if (h.cantidad > maximo()) h.error = h.error || 'Solo hay ' + maximo() + ' en ese lugar y estado.';
    }
    if (!(h.cantidad >= 1)) h.error = h.error || 'La cantidad debe ser 1 o más.';
    if (h.error) return dibujarHoja();
    h.enviando = true; dibujarHoja();
    try {
      const j = await api(h.tipo, d);
      if (!hojaEstado) return;
      h.enviando = false; h.listo = true; h.mensaje = j.mensaje;
      const fotos = fichaActual.fotos;
      fichaActual = Object.assign(j.ficha, { fotos: fotos });
      if (j.todo) aplicarDatos(j.todo); else refrescar(true).catch(() => {});
      dibujarFicha(fichaActual, fotoVista);
      dibujarHoja();
    } catch (e) {
      if (!hojaEstado) return;
      h.enviando = false; h.error = e.message; dibujarHoja();
    }
  }

  /* ================= Formularios del panel: agregar, editar, dar de baja y cajas =================
   * Hacen lo mismo que las secciones 1, 5, 6 y 7 del panel de la hoja (el inventario usa esa misma lógica). */
  let formu = null;   // { tipo, v: {campos}, destino, dep, estado, cantidad, ... }
  const soloConsulta = () => !!(S.usuario && S.usuario.rol === 'Solo consulta');
  // Listas en orden alfabético (sin repetir). Las categorías salen de la hoja Listas (columna B); si el inventario
  // aún no las manda, de las que ya tienen los muebles.
  const alfa = xs => [...new Set((xs || []).map(x => String(x).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
  const tiposOrden = () => alfa((S.listas && S.listas.tipos) || []);
  const categorias = () => alfa((S.listas && S.listas.categorias && S.listas.categorias.length) ? S.listas.categorias
    : ((S.datos && S.datos.muebles) || []).map(m => m.categoria));
  function siguienteCodigo() {
    let max = 0;
    ((S.datos && S.datos.muebles) || []).forEach(m => { const x = String(m.codigo).match(/^ACV-(\d+)$/i); if (x) max = Math.max(max, Number(x[1])); });
    return 'ACV-' + String(max + 1).padStart(4, '0');
  }
  const cabForm = (icono, titulo, sub) => '<div class="tirador" aria-hidden="true"></div><div class="hoja-cab"><div class="icono">' + ico(icono) + '</div>' +
    '<div style="flex:1;min-width:0"><h2 id="hoja-t">' + esc(titulo) + '</h2>' + (sub ? '<div class="muted" style="font-size:13px;margin-top:2px">' + sub + '</div>' : '') +
    '</div><button type="button" class="cerrar" data-cerrar aria-label="Cerrar">' + ico('cerrar') + '</button></div>';
  const campo = (k, t, extra) => '<div><label class="lab" for="f-' + k + '" style="display:block;margin-bottom:8px">' + t + '</label>' +
    '<input id="f-' + k + '" class="texto-campo" type="text" data-fcampo="' + k + '" value="' + esc(formu.v[k] || '') + '"' + (extra || '') + '></div>';
  const seccionF = (t, html) => '<div><p class="lab" style="margin-bottom:8px">' + t + '</p>' + html + '</div>';

  function abrirForm(tipo, extra) {
    if (soloConsulta()) { aviso('Tu rol es «Solo consulta»: puedes ver, pero no hacer cambios.'); return; }
    const f = fichaActual;
    formu = Object.assign({ tipo: tipo, v: {}, error: '', listo: false, enviando: false, cantidad: 1, estado: 0, destino: null, dep: '' }, extra || {});
    if (tipo === 'agregar') {
      // El lugar: el que se pidió (por ejemplo, la caja abierta) o el último usado, si todavía existe.
      if (!formu.destino) {
        const u = leer('ultimoLugar', null);
        const vale = u && u.destino && listaDestinos().some(d => mismoDestino(d, u.destino));
        formu.destino = vale ? u.destino : destinoDeLugar(null);
        formu.dep = vale && !u.destino.caja && ((S.listas && S.listas.depositos) || []).some(d => d.nombre === u.dep && d.ubic.toLowerCase() === u.destino.ubic.toLowerCase()) ? u.dep : '';
      }
      formu.v = { tipo: '' }; formu.cola = []; formu.hechos = 0; formu.fallidos = [];
    }
    if (tipo === 'editar') {
      formu.v = { nuevoCodigo: f.codigo, nombre: esSinNombre(f.nombre) ? '' : f.nombre, tipo: f.tipo, categoria: f.categoria, material: f.material, medidas: f.medidas, color: f.color, descripcion: f.descripcion };
    }
    if (tipo === 'baja') {
      const con = f.lugares.filter(l => l.total > 0);
      formu.completo = !con.length;
      formu.origen = con.length ? f.lugares.indexOf(con[0]) : -1;
      formu.estado = primerEstadoCon(f.lugares[formu.origen]);
      formu.confirmo = false;
    }
    if (tipo === 'cajaCrear') formu.destino = destinoDeLugar(null);
    if (tipo === 'cajaMover') formu.destino = null;
    if (tipo === 'cajaNombre') { const c0 = cajaDeDatos(formu.caja); formu.v = { nombre: c0 ? c0.nombre : '' }; formu.nombreAntes = c0 ? c0.nombre : ''; }
    dibujarForm();
  }

  function fotoCampo(k, titulo, actual, pie, camara) {
    const nueva = formu.v[k];
    const src = nueva || (actual && actual.src) || '';
    return '<div class="foto-campo' + (camara ? ' foto-rapida' : '') + '">' +
      (src ? '<img src="' + esc(src) + '" alt="' + esc(titulo) + '">' : '<span class="vacia">' + ico('camara', 'style="width:30px;height:30px"') + '</span>') +
      '<span class="foto-pie"><b>' + esc(titulo) + '</b>' + (nueva ? 'Nueva' : src ? 'Actual' : (pie || 'Opcional')) + '</span>' +
      '<label class="boton ' + (camara && !src ? 'oro' : 'suave') + ' foto-boton">' + ico('camara') + (src ? (camara ? 'Otra foto' : 'Cambiar') : (camara ? 'Tomar foto' : 'Poner foto')) +
      '<input type="file" accept="image/*"' + (camara ? ' capture="environment"' : '') + ' class="oculto" data-ffoto="' + k + '"></label>' +
      (nueva ? '<button type="button" class="boton texto foto-quitar" data-fquitar="' + k + '">Quitar</button>' : '') + '</div>';
  }
  // La foto se reduce en el teléfono antes de enviarla (máximo 1280 px): sube rápido y se ve igual.
  function prepararFoto(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          let lado = 1280, calidad = 0.82, out = '';
          for (let i = 0; i < 4; i++) {
            const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
            const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
            out = c.toDataURL('image/jpeg', calidad);
            if (out.length < 900000) break;
            lado = Math.round(lado * 0.8); calidad = Math.max(0.6, calidad - 0.08);
          }
          URL.revokeObjectURL(url); res(out);
        } catch (e) { URL.revokeObjectURL(url); rej(e); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('No se pudo leer esa foto. Prueba con otra (JPG o PNG).')); };
      img.src = url;
    });
  }

  function dibujarForm() {
    const F = formu, f = fichaActual;
    if (!F) return;
    const L = S.listas || { tipos: [], ubicaciones: [] };
    const cajaAbierta = F.caja ? cajaDeDatos(F.caja) : null;
    const TIT = {
      agregar: F.rapido && F.destino && F.destino.caja ? ['caja', 'Agregar a la caja ' + F.destino.caja, 'Solo hace falta la foto; lo demás se completa después']
                                                       : ['sumar', 'Agregar mueble nuevo', 'Solo la foto es obligatoria; lo demás se puede completar después'],
      editar: ['lapiz', 'Editar datos', '<span class="codigo">' + esc(f && f.codigo) + '</span> · ' + esc(f && f.nombre)],
      baja: ['basura', 'Dar de baja', '<span class="codigo">' + esc(f && f.codigo) + '</span> · ' + esc(f && f.nombre)],
      cajaCrear: ['caja', 'Nueva caja', 'Se crea con su código y su QR'],
      cajaMover: ['mover', 'Mover caja', 'Con todo lo que tiene dentro · <span class="codigo">' + esc(F.caja || '') + '</span>'],
      cajaBorrar: ['basura', 'Eliminar caja', '<span class="codigo">' + esc(F.caja || '') + '</span>'],
      cajaNombre: ['lapiz', 'Cambiar nombre de la caja', '<span class="codigo">' + esc(F.caja || '') + '</span>']
    }[F.tipo];
    const cab = cabForm(TIT[0], TIT[1], TIT[2]);
    if (F.listo) {
      const ir = F.ir ? '<a class="boton verde" href="' + F.ir[0] + '" data-cerrar data-foco>' + esc(F.ir[1]) + '</a>' : '<button type="button" class="boton verde" data-cerrar data-foco>Listo</button>';
      const otra = F.tipo === 'agregar' ? '<button type="button" class="boton texto" data-fotra>' + (F.rapido ? 'Agregar otro a esta caja' : 'Agregar otro mueble') + '</button>' : F.tipo === 'cajaCrear' ? '<button type="button" class="boton texto" data-fotra>Crear otra caja</button>' : '';
      abrirHoja(cab + '<div class="listo"><div class="ok">' + ico('check', 'style="width:44px;height:44px"') + '</div>' +
        '<h2 style="font-size:22px;margin:0">Listo</h2><p role="status" style="margin:0;font-size:15px;line-height:1.5;color:var(--gris)">' + esc(F.mensaje) + '</p>' +
        (F.tipo === 'agregar' && (F.hechos || (F.cola && F.cola.length) || (F.fallidos && F.fallidos.length)) ? '<div id="f-cola" class="cola" aria-live="polite">' + htmlCola(F) + '</div>' : '') + ir + otra + '</div>');
      return;
    }
    let c = '';
    if (F.tipo === 'agregar' && F.rapido) {
      // Modo rápido (desde una caja): la foto, y si se quiere el nombre y cuántas. Lo demás, después.
      c += fotoCampo('foto', 'Foto del mueble', null, 'Obligatoria', true);
      c += campo('nombre', 'Nombre (opcional)', ' autocomplete="off" placeholder="Si lo dejas vacío: «Sin nombre»" maxlength="120"');
      c += seccionF('Cuántas unidades', '<div class="contador"><button type="button" class="paso" data-fpaso="-1" aria-label="Una menos">' + ico('menos') + '</button>' +
        '<label for="f-cant" class="oculto">Cantidad</label><input id="f-cant" type="number" inputmode="numeric" min="1" value="' + F.cantidad + '" data-fcant>' +
        '<button type="button" class="paso mas" data-fpaso="1" aria-label="Una más">' + ico('sumar') + '</button></div>');
      c += seccionF('Estado', opcionesEstado('fest', F.estado, null));
      c += '<button type="button" class="boton texto" data-fmas>Poner más datos (tipo, medidas…)</button>';
    }
    if ((F.tipo === 'agregar' && !F.rapido) || F.tipo === 'editar') {
      const actual = t => F.tipo === 'editar' && f && (f.fotos || []).find(x => x.tipo === t);
      const pieFoto = F.tipo === 'agregar' && !F.v.foto && !F.v.fotoReal ? 'Pon al menos una' : '';
      c += '<div class="fotos-campos">' + fotoCampo('foto', 'Foto de catálogo', actual('Catálogo'), pieFoto) + fotoCampo('fotoReal', 'Foto real', actual('Real'), pieFoto) + '</div>';
      c += campo('nombre', F.tipo === 'agregar' ? 'Nombre (opcional)' : 'Nombre', ' autocomplete="off" placeholder="' + (F.tipo === 'agregar' ? 'Si lo dejas vacío: «Sin nombre»' : esSinNombre(f && f.nombre) ? 'Sin nombre' : 'Ej.: Silla Norma') + '" maxlength="120"');
      c += '<div><label class="lab" for="f-tipo" style="display:block;margin-bottom:8px">Tipo</label><select id="f-tipo" class="select-campo" data-fcampo="tipo">' +
        '<option value="">Elige el tipo</option>' + alfa(tiposOrden().concat(F.v.tipo ? [F.v.tipo] : []))
          .map(t => '<option' + (t === F.v.tipo ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select></div>';
      c += '<div><label class="lab" for="f-categoria" style="display:block;margin-bottom:8px">Categoría</label><select id="f-categoria" class="select-campo" data-fcampo="categoria">' +
        '<option value="">Sin categoría</option>' + alfa(categorias().concat(F.v.categoria ? [F.v.categoria] : []))
          .map(t => '<option' + (t === F.v.categoria ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select></div>';
      if (F.tipo === 'agregar') {
        c += seccionF('Dónde está', opcionesDestino(F.destino, 'fdest')) + selectDeposito(F.destino, F.dep, 'fdep');
        c += seccionF('Cuántas unidades', '<div class="contador"><button type="button" class="paso" data-fpaso="-1" aria-label="Una menos">' + ico('menos') + '</button>' +
          '<label for="f-cant" class="oculto">Cantidad</label><input id="f-cant" type="number" inputmode="numeric" min="1" value="' + F.cantidad + '" data-fcant>' +
          '<button type="button" class="paso mas" data-fpaso="1" aria-label="Una más">' + ico('sumar') + '</button></div>');
        c += seccionF('Estado de esas unidades', opcionesEstado('fest', F.estado, null));
      }
      c += '<div class="campos-2">' + campo('material', 'Material', ' autocomplete="off"') + campo('color', 'Color', ' autocomplete="off"') + '</div>';
      c += campo('medidas', 'Medidas', ' autocomplete="off" placeholder="Ej.: 180 x 90 cm"');
      c += '<div><label class="lab" for="f-descripcion" style="display:block;margin-bottom:8px">Descripción</label>' +
        '<textarea id="f-descripcion" class="texto-area" rows="3" data-fcampo="descripcion">' + esc(F.v.descripcion || '') + '</textarea></div>';
      c += F.tipo === 'agregar'
        ? campo('codigoNuevo', 'Código (opcional)', ' autocomplete="off" autocapitalize="characters" placeholder="Automático: ' + esc(siguienteCodigo()) + '"')
        : campo('nuevoCodigo', 'Código *', ' autocomplete="off" autocapitalize="characters"');
    }
    if (F.tipo === 'baja') {
      const con = f.lugares.filter(l => l.total > 0);
      c += '<div class="opciones" role="group" aria-label="Qué dar de baja" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr))">' +
        '<button type="button" class="opcion" data-fcompleto="0" aria-pressed="' + !F.completo + '"' + (con.length ? '' : ' disabled') + '>Algunas unidades</button>' +
        '<button type="button" class="opcion" data-fcompleto="1" aria-pressed="' + !!F.completo + '">El mueble completo</button></div>';
      if (!F.completo) {
        const o = f.lugares[F.origen];
        const max = o && F.estado >= 0 ? o.num[F.estado] : 0;
        if (F.cantidad > max && max > 0) F.cantidad = max;
        c += seccionF('De dónde', opcionesOrigen(f, F.origen).replace(/data-origen=/g, 'data-forigen='));
        c += seccionF('Estado de esas unidades', opcionesEstado('fest', F.estado, o && o.num));
        c += seccionF('Cantidad' + (max ? ' (máximo ' + max + ')' : ''), '<div class="contador"><button type="button" class="paso" data-fpaso="-1" aria-label="Una menos">' + ico('menos') + '</button>' +
          '<label for="f-cant" class="oculto">Cantidad</label><input id="f-cant" type="number" inputmode="numeric" min="1" max="' + max + '" value="' + F.cantidad + '" data-fcant>' +
          '<button type="button" class="paso mas" data-fpaso="1" aria-label="Una más">' + ico('sumar') + '</button></div>');
      } else {
        c += '<div class="aviso-suave">Se quita «' + esc(f.nombre) + '» del inventario' + (f.total === 0 ? '' : f.total === 1 ? ' con su única unidad' : ' con sus ' + f.total + ' unidades') + '. Queda anotado en el historial.</div>';
      }
      c += campo('motivo', 'Motivo *', ' autocomplete="off" placeholder="Ej.: se rompió, se vendió, se donó"');
      c += '<label class="confirmo"><input type="checkbox" data-fconfirmo' + (F.confirmo ? ' checked' : '') + '><span>Confirmo que quiero dar de baja ' + (F.completo ? 'el mueble completo' : 'estas unidades') + '</span></label>';
    }
    if (F.tipo === 'cajaCrear' || F.tipo === 'cajaMover') {
      if (F.tipo === 'cajaCrear') c += campo('nombre', 'Nombre de la caja (opcional)', ' autocomplete="off" placeholder="Ej.: Cojines"');
      if (F.tipo === 'cajaMover' && cajaAbierta) c += '<div class="aviso-suave">Ahora está en ' + esc([cajaAbierta.almacen, cajaAbierta.deposito].filter(Boolean).join(' · ')) + ' · ' + plural(cajaAbierta.unidades, 'unidad', 'unidades') + ' dentro.</div>';
      c += seccionF(F.tipo === 'cajaCrear' ? 'Dónde está la caja *' : 'Hacia *', opcionesDestino(F.destino, 'fdest', true)) + selectDeposito(F.destino, F.dep, 'fdep');
    }
    if (F.tipo === 'cajaNombre') {
      c += campo('nombre', 'Nombre nuevo *', ' autocomplete="off" maxlength="80" placeholder="Ej.: Cojines de la sala"');
      c += '<div class="aviso-suave">El código, lo que hay dentro y el QR no cambian. El QR ya impreso sigue funcionando y mostrará el nombre nuevo; solo la etiqueta pegada conserva el nombre anterior hasta que la vuelvas a imprimir.</div>';
    }
    if (F.tipo === 'cajaBorrar') {
      const u = cajaAbierta ? cajaAbierta.unidades : 0;
      c += u > 0 ? '<div class="error">La caja todavía tiene ' + plural(u, 'unidad', 'unidades') + '. Muévelas o dalas de baja primero.</div>'
                 : '<div class="aviso-suave">La caja está vacía. Al eliminarla, su QR deja de abrir algo. Queda anotado en el historial.</div>';
      c += '<label class="confirmo"><input type="checkbox" data-fconfirmo' + (F.confirmo ? ' checked' : '') + '><span>Confirmo que quiero eliminar la caja ' + esc(F.caja) + '</span></label>';
    }
    if (F.error) c += '<div class="error" role="alert">' + esc(F.error) + '</div>';
    if (F.tipo === 'agregar') {
      // «Guardar y tomar otra»: guarda en segundo plano y deja lista la cámara para el siguiente.
      c += '<div id="f-cola" class="cola" aria-live="polite">' + htmlCola(F) + '</div>';
      c += '<button type="button" class="boton ' + (F.rapido ? 'oro' : 'suave') + '" data-fotra-rapida' + (F.enviando ? ' disabled' : '') + '>' + ico('camara') + 'Guardar y tomar otra</button>';
      if (F.rapido) {
        c += '<button type="button" class="boton suave" data-fenviar' + (F.enviando ? ' disabled' : '') + '>' + (F.enviando ? '<span class="giro"></span>Guardando…' : 'Guardar y terminar') + '</button>' +
          '<p class="muted" style="margin:-8px 0 0;text-align:center;font-size:12px">Queda en el historial a tu nombre, con fecha y hora.</p>';
        const y0 = hojaFondo.querySelector('.hoja-panel') ? hojaFondo.querySelector('.hoja-panel').scrollTop : 0;
        abrirHoja(cab + c);
        const p0 = hojaFondo.querySelector('.hoja-panel'); if (p0) p0.scrollTop = y0;
        return;
      }
    }
    const BOT = { agregar: ['oro', 'Agregar mueble'], editar: ['oro', 'Guardar cambios'], baja: ['peligro', 'Dar de baja'],
                  cajaCrear: ['oro', 'Crear caja'], cajaMover: ['oro', 'Mover caja'], cajaBorrar: ['peligro', 'Eliminar caja'], cajaNombre: ['oro', 'Guardar nombre'] }[F.tipo];
    c += '<button type="button" class="boton ' + BOT[0] + '" data-fenviar' + (F.enviando ? ' disabled' : '') + '>' +
      (F.enviando ? '<span class="giro"></span>' + (F.tieneFoto ? 'Subiendo foto…' : 'Guardando…') : BOT[1]) + '</button>' +
      '<p class="muted" style="margin:-8px 0 0;text-align:center;font-size:12px">Queda en el historial a tu nombre, con fecha y hora.</p>';
    const y = hojaFondo.querySelector('.hoja-panel') ? hojaFondo.querySelector('.hoja-panel').scrollTop : 0;
    abrirHoja(cab + c);
    const p = hojaFondo.querySelector('.hoja-panel'); if (p) p.scrollTop = y;
  }

  async function enviarForm() {
    const F = formu, f = fichaActual;
    F.error = '';
    const v = F.v, d = {};
    const lugar = dest => dest && dest.caja ? { ubicacion: dest.caja, deposito: '' } : { ubicacion: dest ? dest.ubic : '', deposito: dest ? F.dep : '' };
    const estados = (S.listas && S.listas.estados) || [];
    if (F.tipo === 'agregar' || F.tipo === 'editar') {
      ['nombre', 'tipo', 'categoria', 'material', 'medidas', 'color', 'descripcion'].forEach(k => { d[k] = String(v[k] || '').trim(); });
      if (v.foto) d.foto = v.foto;
      if (v.fotoReal) d.fotoReal = v.fotoReal;
      if (F.tipo === 'agregar' && !d.foto && !d.fotoReal) F.error = 'Falta la foto del mueble (de catálogo o real; basta una).';
      if (F.tipo === 'editar' && !d.nombre) d.nombre = f.nombre;   // vacío = se queda como estaba («Sin nombre · …»)
    }
    if (F.tipo === 'agregar') {
      if (!F.destino) F.error = F.error || 'Elige dónde está el mueble.';
      Object.assign(d, lugar(F.destino), { cantidad: F.cantidad, estado: estados[F.estado], codigoNuevo: String(v.codigoNuevo || '').trim() });
      if (!(F.cantidad >= 1)) F.error = F.error || 'La cantidad debe ser 1 o más.';
      const repetido = d.nombre && ((S.datos && S.datos.muebles) || []).find(m => m.nombre.toLowerCase() === d.nombre.toLowerCase());
      if (repetido) F.error = F.error || 'Ya existe «' + repetido.nombre + '» (' + repetido.codigo + '). Para sumar unidades usa Entrada en su ficha.';
    }
    if (F.tipo === 'editar') {
      d.codigo = f.codigo; d.nuevoCodigo = String(v.nuevoCodigo || '').trim();
      if (!d.nuevoCodigo) F.error = F.error || 'El código no puede quedar vacío.';
    }
    if (F.tipo === 'baja') {
      d.codigo = f.codigo; d.motivo = String(v.motivo || '').trim(); d.completo = !!F.completo; d.confirmo = !!F.confirmo;
      if (!F.completo) {
        const o = f.lugares[F.origen];
        if (!o) F.error = 'Elige de qué lugar son las unidades.';
        else Object.assign(d, o.caja ? { ubicacion: o.caja, deposito: '' } : { ubicacion: o.ubic, deposito: o.dep });
        d.estado = estados[F.estado]; d.cantidad = F.cantidad;
        const max = o && F.estado >= 0 ? o.num[F.estado] : 0;
        if (F.estado < 0) F.error = F.error || 'Elige el estado.';
        if (F.cantidad > max) F.error = F.error || 'Solo hay ' + max + ' en ese lugar y estado.';
      }
      if (!d.motivo) F.error = F.error || 'Escribe el motivo.';
      if (!F.confirmo) F.error = F.error || 'Marca la casilla «Confirmo».';
    }
    if (F.tipo === 'cajaCrear' || F.tipo === 'cajaMover') {
      if (!F.destino) F.error = F.tipo === 'cajaCrear' ? 'Elige en qué ubicación está la caja.' : 'Elige a qué ubicación va la caja.';
      Object.assign(d, lugar(F.destino));
      if (F.tipo === 'cajaCrear') d.nombre = String(v.nombre || '').trim(); else d.caja = F.caja;
    }
    if (F.tipo === 'cajaBorrar') {
      d.caja = F.caja;
      if (!F.confirmo) F.error = 'Marca la casilla «Confirmo».';
    }
    if (F.tipo === 'cajaNombre') {
      d.caja = F.caja; d.nombre = String(v.nombre || '').trim();
      const otra = d.nombre && ((S.datos && S.datos.cajas) || []).find(x => x.codigo !== F.caja && x.nombre.toLowerCase() === d.nombre.toLowerCase());
      if (!d.nombre) F.error = 'Escribe el nombre nuevo de la caja.';
      else if (d.nombre === F.nombreAntes) F.error = 'Ese ya es el nombre de la caja.';
      else if (otra) F.error = 'Ya hay una caja llamada «' + otra.nombre + '» (' + otra.codigo + '). Ponle otro nombre.';
    }
    if (F.error) return dibujarForm();
    F.enviando = true; F.tieneFoto = !!(d.foto || d.fotoReal); dibujarForm();
    try {
      await ponerMiniEnDatos(F, d);
      const j = await api(F.tipo, d);
      if (d.mini && j.ficha) await ponerMini({ codigo: j.ficha.codigo, v: '', src: d.mini });
      if (F.tipo === 'editar' && j.ficha && j.ficha.codigo !== f.codigo) quitarMini(f.codigo);
      if (F.tipo === 'agregar') guardar('ultimoLugar', { destino: F.destino, dep: F.dep });
      if (formu !== F) return;
      F.enviando = false; F.listo = true; F.mensaje = j.mensaje;
      if (j.todo) aplicarDatos(j.todo); else refrescar(true).catch(() => {});
      if (F.tipo === 'agregar' && j.ficha) F.ir = F.rapido && F.destino && F.destino.caja ? ['#/c/' + encodeURIComponent(F.destino.caja), 'Volver a la caja'] : ['#/m/' + encodeURIComponent(j.ficha.codigo), 'Ver la ficha'];
      if (F.tipo === 'cajaCrear' && j.caja) F.ir = ['#/c/' + encodeURIComponent(j.caja), 'Ver la caja'];
      if (F.tipo === 'baja' && !j.ficha) F.ir = ['#/inventario', 'Ir al inventario'];
      if (F.tipo === 'cajaBorrar') F.ir = ['#/cajas', 'Ir a cajas'];
      if ((F.tipo === 'editar' || F.tipo === 'baja') && j.ficha) {
        // Las fotos nuevas se ven al momento; la próxima vez llegan del inventario.
        let fotos = (fichaActual && fichaActual.fotos || []).slice();
        [['foto', 'Catálogo'], ['fotoReal', 'Real']].forEach(([k, t]) => {
          if (!d[k]) return;
          fotos = fotos.filter(x => x.tipo !== t); fotos.push({ tipo: t, fp: '', src: d[k] });
        });
        fotos.sort((a, b) => (a.tipo === 'Catálogo' ? 0 : 1) - (b.tipo === 'Catálogo' ? 0 : 1));
        if (d.foto || d.fotoReal) { try { const cc = await caches.open(CACHE_FOTOS); await cc.delete(claveFoto(f.codigo)); } catch (e) {} }
        fichaActual = Object.assign(j.ficha, { fotos: fotos });
        if (j.ficha.codigo !== f.codigo) { F.ir = ['#/m/' + encodeURIComponent(j.ficha.codigo), 'Volver a la ficha']; history.replaceState(null, '', '#/m/' + encodeURIComponent(j.ficha.codigo)); }
        dibujarFicha(fichaActual, 0);
      }
      if (F.tipo === 'cajaMover' || F.tipo === 'cajaNombre') { const c2 = cajaDeDatos(F.caja); if (c2 && /^#\/c\//.test(location.hash)) pintarCaja(c2); }
      if (F.tipo === 'agregar' || F.tipo === 'cajaCrear') alCambiarDatos();
      dibujarForm();
    } catch (e) {
      if (formu !== F) return;
      F.enviando = false; F.error = e.message; dibujarForm();
    }
  }

  // Miniatura de la foto nueva (la principal: la de catálogo o, si no hay, la real), para mandarla junto.
  async function ponerMiniEnDatos(F, d) {
    let src = '';
    if (F.tipo === 'agregar') src = d.foto || d.fotoReal;
    if (F.tipo === 'editar') src = d.foto || (!(fichaActual && (fichaActual.fotos || []).some(x => x.tipo === 'Catálogo')) && d.fotoReal) || '';
    if (src) { const m = await hacerMini(src); if (m) d.mini = m; }
  }
  // Datos de «agregar» listos para enviar (o null, con el error en F.error).
  function datosAgregar(F) {
    const v = F.v, estados = (S.listas && S.listas.estados) || [];
    const d = {};
    ['nombre', 'tipo', 'categoria', 'material', 'medidas', 'color', 'descripcion'].forEach(k => { d[k] = String(v[k] || '').trim(); });
    if (v.foto) d.foto = v.foto;
    if (v.fotoReal) d.fotoReal = v.fotoReal;
    F.error = '';
    if (!d.foto && !d.fotoReal) F.error = 'Falta la foto del mueble (de catálogo o real; basta una).';
    else if (!F.destino) F.error = 'Elige dónde está el mueble.';
    else if (!(F.cantidad >= 1)) F.error = 'La cantidad debe ser 1 o más.';
    const repetido = d.nombre && ((S.datos && S.datos.muebles) || []).find(m => m.nombre.toLowerCase() === d.nombre.toLowerCase());
    if (repetido) F.error = F.error || 'Ya existe «' + repetido.nombre + '» (' + repetido.codigo + '). Para sumar unidades usa Entrada en su ficha.';
    if (F.error) return null;
    Object.assign(d, F.destino.caja ? { ubicacion: F.destino.caja, deposito: '' } : { ubicacion: F.destino.ubic, deposito: F.dep },
                  { cantidad: F.cantidad, estado: estados[F.estado], codigoNuevo: String(v.codigoNuevo || '').trim() });
    return d;
  }
  function htmlCola(F) {
    if (!F.cola) return '';
    const n = F.cola.length, fal = F.fallidos || [];
    return (F.hechos ? '<div class="cola-ok">' + ico('check') + plural(F.hechos, 'mueble guardado', 'muebles guardados') + (F.ultimo ? ' · último: ' + esc(F.ultimo) : '') + '</div>' : '') +
      (n ? '<div class="cola-va"><span class="giro"></span>Guardando ' + plural(n, 'foto', 'fotos') + '…</div>' : '') +
      fal.map((x, i) => '<div class="error cola-mal">No se guardó una foto: ' + esc(x.error) +
        ' <button type="button" class="boton texto" data-freintentar="' + i + '">Reintentar</button></div>').join('');
  }
  function pintarCola(F) { const el = hojaFondo.querySelector('#f-cola'); if (el && formu === F) el.innerHTML = htmlCola(F); }
  // Guarda en segundo plano y deja el formulario listo (y la cámara abierta) para el siguiente mueble.
  async function guardarYOtra() {
    const F = formu;
    const d = datosAgregar(F);
    if (!d) return dibujarForm();
    F.cola.push(d);
    guardar('ultimoLugar', { destino: F.destino, dep: F.dep });
    F.v = { tipo: '' }; F.cantidad = 1;
    dibujarForm();
    const inp = hojaFondo.querySelector('input[data-ffoto="foto"]');
    if (inp) { try { inp.click(); } catch (e) {} }   // mismo toque: el teléfono abre la cámara otra vez
    procesarCola(F);
  }
  async function procesarCola(F) {
    if (F.procesando) return;
    F.procesando = true;
    while (F.cola.length) {
      const d = F.cola[0];
      pintarCola(F);
      try {
        if (!d.mini) { const m = await hacerMini(d.foto || d.fotoReal); if (m) d.mini = m; }
        const j = await api('agregar', d);
        F.hechos++; F.ultimo = j.ficha ? j.ficha.codigo : '';
        if (j.ficha && d.mini) await ponerMini({ codigo: j.ficha.codigo, v: '', src: d.mini });
        if (j.todo) aplicarDatos(j.todo);
      } catch (e) {
        F.fallidos.push({ d: d, error: e.message });
      }
      F.cola.shift();
      pintarCola(F);
    }
    F.procesando = false;
    if (formu !== F) {
      alCambiarDatos();
      aviso(F.fallidos.length ? plural(F.fallidos.length, 'foto no se guardó', 'fotos no se guardaron') + '. Vuelve a agregarlas.' : plural(F.hechos, 'mueble guardado', 'muebles guardados') + '.');
    }
  }

  /* ================= Cajas ================= */
  async function vistaCajas() {
    pintar('caja', '<div class="banda banda-baja"><div class="envoltura" style="padding:0"><div style="display:flex;align-items:center;gap:12px"><div style="flex:1">' +
      '<div class="sub-banda">Lo que está guardado en cajas</div><h1 class="titulo-banda">Cajas</h1></div>' +
      (soloConsulta() ? '' : '<a class="btn-banda btn-banda-texto" href="#/ia/fotos" aria-label="Nueva caja con fotos">' + ico('sumar') + '<span>Nueva caja</span></a>') + '</div>' +
      '<form class="buscador" role="search" data-filtrar>' + ico('buscar') + '<label for="b-cajas" class="oculto">Buscar cajas o lo que tienen dentro</label>' +
      '<input id="b-cajas" type="search" placeholder="Buscar caja o lo que tiene dentro…" value="' + esc(S.buscaCajas) + '" enterkeyhint="search" autocomplete="off"></form></div></div>' +
      '<div class="envoltura" style="padding-top:18px" id="cajas">' + cargando(4) + '</div>');
    if (S.datos) pintarCajas();
    try {
      await refrescar(!S.datos);
      if (S.datos) pintarCajas();
    } catch (e) { const el = document.getElementById('cajas'); if (S.datos) aviso(e.message); else if (el) el.innerHTML = errorHtml(e, true); }
  }
  function pintarCajas() {
      const j = { cajas: S.datos.cajas }, muebles = S.datos.muebles;
      const el = document.getElementById('cajas');
      if (!el) return;
      const dentro = {};
      (muebles || []).forEach(m => m.lugares.forEach(l => {
        if (!l.caja || !l.total) return;
        const k = l.caja.toLowerCase();
        (dentro[k] = dentro[k] || []).push({ nombre: nombreVisible(m.nombre), total: l.total, texto: norm([m.codigo, m.nombre, m.tipo, m.categoria, m.material, m.color, m.descripcion].join(' ')) });
      }));
      // Búsqueda: todas las palabras en la caja (código, nombre, ubicación) o en un mueble de adentro.
      const pal = norm(S.buscaCajas).trim().split(/\s+/).filter(Boolean);
      const tiene = t => pal.every(p => t.indexOf(p) >= 0);
      const lista = j.cajas.map(c => {
        const items = (dentro[c.codigo.toLowerCase()] || []).sort((a, b) => b.total - a.total);
        if (!pal.length) return { c: c, items: items, hallados: null };
        const deCaja = tiene(norm([c.codigo, c.nombre, c.almacen, c.deposito].join(' ')));
        const hallados = items.filter(x => tiene(x.texto));
        return deCaja || hallados.length ? { c: c, items: items, hallados: deCaja ? null : hallados } : null;
      }).filter(Boolean);
      const cuenta = pal.length ? '<p class="cuenta" style="margin-bottom:12px">' + plural(lista.length, 'caja', 'cajas') + ' con «' + esc(S.buscaCajas.trim()) + '»</p>' : '';
      el.innerHTML = !j.cajas.length ? '<div class="vacio">Todavía no hay cajas.</div>' : !lista.length ? cuenta + '<div class="vacio">Ninguna caja ni nada adentro coincide con «' + esc(S.buscaCajas.trim()) + '».</div>' :
        cuenta + '<div class="rejilla-cajas">' + lista.map(({ c, items, hallados }) => {
        const muestra = hallados || items;
        return '<a class="caja-tarjeta" href="#/c/' + encodeURIComponent(c.codigo) + '">' +
          '<div class="caja-cab"><div class="mini caja">' + ico('caja') + '</div><div class="cuerpo">' +
          '<div class="codigo">' + esc(c.codigo) + '</div><div class="caja-nombre">' + esc(c.nombre || 'Caja ' + c.codigo) + '</div>' +
          '<div class="detalle">' + ico('pin', 'style="width:15px;height:15px;vertical-align:-3px"') + ' ' + esc([c.almacen, c.deposito].filter(Boolean).join(' · ') || 'Sin ubicación') + '</div></div>' +
          '<div class="lado"><div class="num-grande">' + c.unidades + '</div><div class="lab">' + (c.unidades === 1 ? 'unidad' : 'unidades') + '</div></div></div>' +
          (muestra.length ? '<ul class="caja-items">' + (hallados ? '<li class="contiene">Contiene:</li>' : '') + muestra.slice(0, 4).map(x => '<li' + (hallados ? ' class="hallado"' : '') + '><span>' + esc(x.nombre) + '</span><b>×' + x.total + '</b></li>').join('') +
            (muestra.length > 4 ? '<li class="mas-items">+ ' + plural(muestra.length - 4, 'mueble más', 'muebles más') + '</li>' : '') + '</ul>'
            : '<p class="caja-vacia">Caja vacía</p>') + '</a>';
      }).join('') + '</div>';
  }
  // Buscador dentro de una caja grande: oculta las tarjetas que no coinciden.
  function filtrarEnCaja() {
    const inp = document.getElementById('b-en-caja'), rej = document.getElementById('rejilla-caja'), cta = document.getElementById('en-caja-cuenta');
    if (!inp || !rej) return;
    const pal = norm(inp.value).trim().split(/\s+/).filter(Boolean);
    S.buscaEnCaja = { cod: inp.dataset.caja, q: inp.value };
    const tarjetas = [...rej.querySelectorAll('.foto-tarjeta')];
    let n = 0;
    tarjetas.forEach(a => { const ok = pal.every(p => a.dataset.q.indexOf(p) >= 0); a.hidden = !ok; if (ok) n++; });
    if (cta) { cta.hidden = !pal.length; cta.textContent = n ? 'Mostrando ' + n + ' de ' + tarjetas.length : 'Nada en esta caja coincide con «' + inp.value.trim() + '».'; }
  }
  // Una caja armada con los datos guardados (igual a lo que devuelve el inventario).
  function cajaDeDatos(codigo) {
    if (!S.datos) return null;
    const c = S.datos.cajas.find(x => x.codigo.toLowerCase() === String(codigo || '').trim().toLowerCase());
    if (!c) return null;
    const contenido = [];
    S.datos.muebles.forEach(m => m.lugares.forEach(l => {
      if (!l.caja || l.caja.toLowerCase() !== c.codigo.toLowerCase() || !l.total) return;
      let x = contenido.find(y => y.codigo === m.codigo);
      if (!x) contenido.push(x = { codigo: m.codigo, nombre: m.nombre, tipo: m.tipo, foto: m.foto, num: [0, 0, 0, 0], total: 0 });
      l.num.forEach((n, i) => { x.num[i] += n; }); x.total += l.total;
    }));
    return { codigo: c.codigo, nombre: c.nombre, almacen: c.almacen, deposito: c.deposito, enlaceQR: c.qr, contenido: contenido,
             lugar: 'Caja ' + c.codigo + (c.nombre ? ' (' + c.nombre + ')' : '') + ' · ' + c.almacen + (c.deposito ? ' · ' + c.deposito : ''),
             unidades: contenido.reduce((a, x) => a + x.total, 0) };
  }
  async function vistaCaja(codigo) {
    const local = cajaDeDatos(codigo);
    if (local) pintarCaja(local); else pintar('caja', '<div class="envoltura" style="padding-top:24px">' + cargando(4) + '</div>');
    try {
      if (local) { await refrescar(false); const c2 = cajaDeDatos(codigo); if (c2 && /^#\/c\//.test(location.hash) && JSON.stringify(c2) !== JSON.stringify(local)) sinSalto(() => pintarCaja(c2)); return; }
      pintarCaja((await api('caja', { codigo: codigo })).caja);
    } catch (e) {
      if (local) return aviso(e.message);
      pintar('caja', '<div class="envoltura" style="padding-top:24px">' + errorHtml(e, true) + '</div>');
    }
  }
  function pintarCaja(c) {
      recordar({ tipo: 'c', codigo: c.codigo, nombre: c.nombre || 'Caja' });
      pintar('caja', '<div class="banda banda-baja"><div class="envoltura" style="padding:0"><div style="display:flex;align-items:center;gap:12px">' +
        '<a class="btn-banda" href="#/cajas" aria-label="Volver a cajas">' + ico('atras') + '</a><div style="flex:1;min-width:0">' +
        '<div class="codigo" style="color:var(--mostaza2)">' + esc(c.codigo) + '</div><h1 class="titulo-banda">' + esc(c.nombre || 'Caja') + '</h1></div>' +
        (soloConsulta() ? '' : '<button type="button" class="btn-banda" data-caja-accion="cajaNombre:' + esc(c.codigo) + '" aria-label="Cambiar el nombre de la caja">' + ico('lapiz') + '</button>') +
        (c.enlaceQR ? '<a class="btn-banda" href="' + esc(c.enlaceQR) + '" target="_blank" rel="noopener" aria-label="Ver e imprimir el QR de la caja">' + ico('imprimir') + '</a>' : '') +
        (soloConsulta() ? '' : '<button type="button" class="btn-banda" data-caja-mas="' + esc(c.codigo) + '" aria-label="Más acciones de la caja: cambiar nombre, mover o eliminar">' + ico('mas') + '</button>') + '</div>' +
        '<div style="display:flex;align-items:center;gap:10px;margin-top:16px;font-weight:700">' + ico('pin', 'style="color:var(--mostaza2)"') + esc(c.lugar) + '</div></div></div>' +
        '<div class="envoltura" style="padding-top:18px"><div class="caja-acciones"><p class="cuenta" style="flex:1">' + plural(c.contenido.length, 'mueble', 'muebles') + ' · ' + plural(c.unidades, 'unidad', 'unidades') + '</p>' +
        (soloConsulta() ? '' : '<a class="boton verde" href="#/ia/fotos/' + encodeURIComponent(c.codigo) + '">' + ico('rayo') + 'Fotos con IA</a>' +
          '<button type="button" class="boton oro" data-agregar-caja="' + esc(c.codigo) + '">' + ico('camara') + 'Agregar a esta caja</button>') + '</div>' +
        (c.contenido.length > 12 ? '<form class="buscador buscador-claro" role="search" data-filtrar>' + ico('buscar') + '<label for="b-en-caja" class="oculto">Buscar en esta caja</label>' +
          '<input id="b-en-caja" type="search" placeholder="Buscar en esta caja…" value="' + esc(S.buscaEnCaja.cod === c.codigo ? S.buscaEnCaja.q : '') + '" data-caja="' + esc(c.codigo) + '" enterkeyhint="search" autocomplete="off"></form>' +
          '<p class="cuenta" id="en-caja-cuenta" hidden></p>' : '') +
        (c.contenido.length ? '<div class="rejilla-fotos" id="rejilla-caja">' + c.contenido.map(x => {
          const src = miniDe(x.codigo) || x.foto;
          const m0 = muebleDe(x.codigo) || x;
          return '<a class="foto-tarjeta" href="#/m/' + encodeURIComponent(x.codigo) + '" data-q="' + esc(norm([x.codigo, x.nombre, x.tipo, m0.categoria, m0.material, m0.color, m0.descripcion].join(' '))) + '"><div class="ft-foto">' +
            (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : dibujoTipo(x.tipo)) +
            '<b class="ft-num">×' + x.total + '</b></div><div class="ft-txt"><div class="codigo">' + esc(x.codigo) + '</div>' +
            '<div class="nombre' + (esSinNombre(x.nombre) ? ' sin-nombre' : '') + '">' + esc(nombreVisible(x.nombre)) + '</div>' +
            '<div class="detalle">' + esc(desglose(x.num)) + '</div></div></a>';
        }).join('') + '</div>' : '<div class="vacio" style="margin-top:12px">La caja está vacía.</div>') + '</div>');
    filtrarEnCaja();
    // Si a algo de la caja le falta su foto pequeña, se arma ahora (solo de lo que hay en esta caja).
    if (c.contenido.some(x => !miniDe(x.codigo) && !x.foto)) setTimeout(() => rellenarMinis(c.contenido.map(x => x.codigo)), 400);
  }

  /* Preparar todas las fotos pequeñas de una vez (#/miniaturas). Mejor con wifi: descarga cada foto grande una vez. */
  async function vistaMinis() {
    pintar('inventario', '<div class="banda banda-baja"><div class="envoltura" style="padding:0"><div class="sub-banda">Para que las listas y las cajas carguen rápido</div>' +
      '<h1 class="titulo-banda">Fotos pequeñas</h1></div></div><div class="envoltura" style="padding-top:18px"><div class="tarjeta" style="padding:20px" id="minis-estado">' + cargando(2) + '</div></div>');
    const el = () => document.getElementById('minis-estado');
    const pinta = (txt, boton) => { if (el()) el().innerHTML = '<p style="margin:0 0 14px;font-size:15px;line-height:1.5">' + txt + '</p>' + (boton || ''); };
    try {
      await refrescar(!S.datos); await sincronizarMinis(true);
      const falta = () => S.datos.muebles.filter(m => m.conFoto && !m.foto && !MINIS[m.codigo.toLowerCase()]);
      const total = S.datos.muebles.filter(m => m.conFoto).length;
      pinta(plural(total - falta().length, 'mueble tiene', 'muebles tienen') + ' su foto pequeña; ' + plural(falta().length, 'falta', 'faltan') + '.',
        falta().length ? '<button type="button" class="boton oro" data-minis-todo>Prepararlas ahora</button><p class="muted" style="font-size:12px;margin:10px 0 0">Mejor con wifi. Deja esta pantalla abierta hasta que termine.</p>' : '');
    } catch (e) { pinta(esc(e.message)); }
  }

  /* ================= Historial ================= */
  async function vistaHistorial() {
    pintar('reloj', '<div class="banda banda-baja"><div class="envoltura" style="padding:0"><div class="sub-banda">Todo lo que se ha hecho, más reciente primero</div><h1 class="titulo-banda">Historial</h1></div></div>' +
      '<div class="envoltura" style="padding-top:18px" id="hist">' + cargando(6) + '</div>');
    const pintarHist = () => { const el = document.getElementById('hist'); if (el) el.innerHTML = listaEventos(S.datos.historial, 'rejilla'); };
    if (S.datos) pintarHist();
    try {
      await refrescar(!S.datos);
      if (S.datos) pintarHist();
    } catch (e) { const el = document.getElementById('hist'); if (S.datos) aviso(e.message); else if (el) el.innerHTML = errorHtml(e, true); }
  }

  // Cuando llegan datos nuevos, se vuelve a dibujar la pantalla abierta (sin tocar formularios ni lo que se escribe).
  const sinSalto = fn => { const y = window.scrollY; fn(); window.scrollTo(0, y); };
  function alCambiarDatos() {
    if (esc_ || !S.datos) return;
    const ruta = (location.hash.replace(/^#/, '') || '/').split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
    if (!ruta[0]) return pintarInicioDatos();
    if (ruta[0] === 'inventario') return dibujarResultado(S.datos.muebles);
    if (ruta[0] === 'cajas') return pintarCajas();
    if (ruta[0] === 'historial') { const el = document.getElementById('hist'); if (el) el.innerHTML = listaEventos(S.datos.historial, 'rejilla'); return; }
    if (ruta[0] === 'c' && !hojaEstado && !formu) { const c = cajaDeDatos(ruta[1]); if (c) sinSalto(() => pintarCaja(c)); return; }
    if (ruta[0] === 'm' && !hojaEstado && !formu && fichaActual) {
      const m = muebleDe(fichaActual.codigo);
      if (m) { fichaActual = Object.assign({}, m, { fotos: fichaActual.fotos, enlaceQR: m.qr, historial: fichaActual.historial }); sinSalto(() => dibujarFicha(fichaActual, fotoVista)); }
    }
  }

  /* ================= Escáner ================= */
  let esc_ = null;   // { el, stream, timer, intent, ocupado }
  function abrirEscaner(intent) {
    cerrarEscaner();
    if (!app.querySelector('.marco')) vistaInicioRapida();
    const rec = leer('recientes', []);
    const el = document.createElement('div');
    el.className = 'escaner'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Escanear QR');
    const titulo = { entrada: 'Entrada: escanea', salida: 'Salida: escanea', mover: 'Mover: escanea', estado: 'Estado: escanea' }[intent] || 'Escanear QR';
    el.innerHTML = '<div class="velo" aria-hidden="true"></div><video playsinline muted aria-hidden="true"></video>' +
      '<div class="arriba"><button type="button" class="flotante" style="position:static" data-cerrar-esc aria-label="Cerrar">' + ico('atras') + '</button>' +
      '<div class="titulo">' + esc(titulo) + '</div><button type="button" class="flotante" style="position:static" data-linterna aria-label="Linterna" hidden>' + ico('rayo') + '</button><span style="width:46px" data-hueco></span></div>' +
      '<div class="mira" aria-hidden="true"><i></i><i></i><i></i><i></i><b></b></div>' +
      '<p class="ayuda" data-ayuda>Apunta a la etiqueta QR de un mueble o de una caja</p>' +
      '<div class="panel"><div class="tirador" aria-hidden="true"></div><form class="en-linea" data-manual><label for="esc-cod" class="oculto">Código</label>' +
      '<input id="esc-cod" class="campo mono" type="text" placeholder="ACV-0001 o CJ-0001" autocomplete="off" autocapitalize="characters" enterkeyhint="go">' +
      '<button type="submit" class="ir" aria-label="Buscar código">' + ico('flecha') + '</button></form>' +
      '<div data-esc-error></div>' +
      (rec.length ? '<p class="lab">Abiertos hace poco</p><div class="lista">' + rec.map(r =>
        '<button type="button" class="fila" style="background:var(--campo)" data-reciente="' + r.tipo + ':' + esc(r.codigo) + '"><div class="mini' + (r.tipo === 'c' ? ' caja' : '') + '">' + ico(r.tipo === 'c' ? 'caja' : 'inventario') + '</div>' +
        '<div class="cuerpo"><div class="codigo">' + esc(r.codigo) + '</div><div class="nombre">' + esc(r.nombre) + '</div></div>' + ico('adelante') + '</button>').join('') + '</div>' : '') + '</div>';
    document.body.appendChild(el);
    document.body.style.overflow = 'hidden';
    esc_ = { el: el, intent: intent, ocupado: false };
    iniciarCamara();
  }
  function vistaInicioRapida() { pintar('qr', '<div class="envoltura" style="padding-top:24px"></div>'); }
  async function iniciarCamara() {
    const est = esc_;
    const ayuda = est.el.querySelector('[data-ayuda]');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { ayuda.textContent = 'Este navegador no puede usar la cámara. Escribe el código abajo.'; return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      if (esc_ !== est) { stream.getTracks().forEach(t => t.stop()); return; }
      est.stream = stream;
      const v = est.el.querySelector('video');
      v.srcObject = stream; await v.play().catch(() => {});
      est.el.querySelector('.velo').style.display = 'none';
      const track = stream.getVideoTracks()[0];
      const cap = track.getCapabilities ? track.getCapabilities() : {};
      if (cap.torch) {
        const b = est.el.querySelector('[data-linterna]'); b.hidden = false; est.el.querySelector('[data-hueco]').remove();
        let on = false;
        b.onclick = () => { on = !on; track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); b.setAttribute('aria-pressed', on); };
      }
      leerQR(est, v);
    } catch (e) {
      ayuda.textContent = e && e.name === 'NotAllowedError' ? 'Sin permiso para la cámara. Actívalo en el navegador o escribe el código abajo.' : 'No se pudo abrir la cámara. Escribe el código abajo.';
    }
  }
  async function leerQR(est, video) {
    let detector = null;
    if ('BarcodeDetector' in window) {
      try { const f = await BarcodeDetector.getSupportedFormats(); if (f.indexOf('qr_code') >= 0) detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch (e) {}
    }
    if (!detector && !window.jsQR) {
      await new Promise(res => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'; s.onload = res; s.onerror = res; document.head.appendChild(s); });
    }
    const lienzo = document.createElement('canvas');
    const ctx = lienzo.getContext('2d', { willReadFrequently: true });
    const paso = async () => {
      if (esc_ !== est) return;
      if (!est.ocupado && video.readyState >= 2) {
        let texto = '';
        try {
          if (detector) { const r = await detector.detect(video); if (r.length) texto = r[0].rawValue; }
          else if (window.jsQR) {
            const w = Math.min(video.videoWidth, 720), h = Math.round(video.videoHeight * w / video.videoWidth);
            lienzo.width = w; lienzo.height = h; ctx.drawImage(video, 0, 0, w, h);
            const r = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
            if (r) texto = r.data;
          }
        } catch (e) {}
        if (texto) { if (navigator.vibrate) navigator.vibrate(60); await abrirCodigo(texto); }
      }
      est.timer = setTimeout(paso, 220);
    };
    paso();
  }
  async function abrirCodigo(texto) {
    const est = esc_;
    if (!est || est.ocupado) return;
    est.ocupado = true;
    const errEl = est.el.querySelector('[data-esc-error]');
    errEl.innerHTML = '<div class="muted" style="display:flex;gap:10px;align-items:center;font-weight:700"><span class="giro" style="border-color:rgba(62,90,85,.2);border-top-color:var(--verde)"></span>Buscando…</div>';
    try {
      const r = resolverLocal(texto) || await api('resolver', { texto: texto });
      const intent = est.intent;
      cerrarEscaner();
      if (r.tipo === 'caja') location.hash = '#/c/' + encodeURIComponent(r.codigo);
      else location.hash = '#/m/' + encodeURIComponent(r.codigo) + (intent ? '?accion=' + intent : '');
    } catch (e) {
      if (esc_ !== est) return;
      errEl.innerHTML = '<div class="error" role="alert">' + esc(e.message) + '</div>';
      setTimeout(() => { if (esc_ === est) est.ocupado = false; }, 1500);
    }
  }
  // Igual que en el inventario: enlace del QR (?mueble= / ?caja=), «Caja CJ-0001…», código o nombre exacto.
  function resolverLocal(texto) {
    if (!S.datos) return null;
    const t = String(texto || '').trim();
    let m = t.match(/[?&]caja=([^&#\s]+)/i);
    let cj = m ? decodeURIComponent(m[1]) : ((t.match(/^caja\s+(\S+)/i) || [])[1] || t.split(/\s+·\s+|\s+/)[0]);
    const caja = S.datos.cajas.find(c => c.codigo.toLowerCase() === String(cj).toLowerCase());
    if (caja) return { tipo: 'caja', codigo: caja.codigo };
    m = t.match(/[?&]mueble=([^&#\s]+)/i);
    const cod = (m ? decodeURIComponent(m[1]) : t).trim().toLowerCase();
    const mu = S.datos.muebles.find(x => x.codigo.toLowerCase() === cod) || S.datos.muebles.find(x => x.nombre.toLowerCase() === cod);
    return mu ? { tipo: 'mueble', codigo: mu.codigo } : null;
  }
  function cerrarEscaner() {
    if (!esc_) return;
    clearTimeout(esc_.timer);
    if (esc_.stream) esc_.stream.getTracks().forEach(t => t.stop());
    esc_.el.remove(); esc_ = null; document.body.style.overflow = '';
  }

  /* ================= Rutas ================= */
  function rutear() {
    if (/^#\/instalar/.test(location.hash)) { cerrarHoja(); cerrarEscaner(); return vistaInstalar(); }
    if (!S.sesion || !S.usuario) { cerrarEscaner(); return vistaEntrar(); }
    cerrarHoja();
    const h = location.hash.replace(/^#/, '') || '/';
    const [ruta, query] = h.split('?');
    const params = new URLSearchParams(query || '');
    const partes = ruta.split('/').filter(Boolean).map(decodeURIComponent);
    if (partes[0] !== 'escanear') cerrarEscaner();
    if (window.ACERVO_IA && window.ACERVO_IA.ruta(partes, params)) return;   // prueba con IA (ia.js)
    switch (partes[0]) {
      case undefined: return vistaInicio();
      case 'inventario': return vistaInventario(params.has('q') ? params.get('q') : undefined);
      case 'm': return vistaFicha(partes[1], params.get('accion'));
      case 'cajas': return vistaCajas();
      case 'c': return vistaCaja(partes[1]);
      case 'historial': return vistaHistorial();
      case 'miniaturas': return vistaMinis();
      case 'escanear': return abrirEscaner(partes[1]);
      default: location.hash = '#/';
    }
  }

  /* ================= Eventos ================= */
  document.addEventListener('click', e => {
    const t = e.target.closest('button, a');
    if (!t) { if (e.target === hojaFondo) cerrarHoja(); return; }
    if (t.hasAttribute('data-salir')) return salir();
    if (t.hasAttribute('data-reintentar') || t.hasAttribute('data-actualizar')) { if (t.hasAttribute('data-actualizar')) { const b = t; b.disabled = true; return refrescar(true).then(() => dibujarResultado(S.datos.muebles)).catch(e => aviso(e.message)).finally(() => { b.disabled = false; }); } return rutear(); }
    if (t.hasAttribute('data-instalar') && S.instalar) { S.instalar.prompt(); S.instalar.userChoice.finally(() => { S.instalar = null; rutear(); }); return; }
    if (t.hasAttribute('data-atras')) { e.preventDefault(); let nav = ''; try { nav = sessionStorage.getItem('acervo.nav'); } catch (x) {} if (nav) history.back(); else location.hash = '#/inventario'; return; }
    if (t.dataset.foto !== undefined) { fotoVista = Number(t.dataset.foto); return dibujarFicha(fichaActual, fotoVista); }
    if (t.dataset.estado !== undefined) { S.filtro.estado = Number(t.dataset.estado); document.querySelectorAll('[data-estado]').forEach(b => b.setAttribute('aria-pressed', b === t)); return dibujarResultado(S.inventario && S.inventario.muebles); }
    if (t.hasAttribute('data-cerrar-esc')) { cerrarEscaner(); if (/^#\/escanear/.test(location.hash)) { let nav = ''; try { nav = sessionStorage.getItem('acervo.nav'); } catch (x) {} if (nav) history.back(); else location.hash = '#/'; } return; }
    if (t.dataset.reciente) { const [tp, cod] = t.dataset.reciente.split(':'); const intent = esc_ && esc_.intent; cerrarEscaner(); location.hash = (tp === 'c' ? '#/c/' : '#/m/') + encodeURIComponent(cod) + (tp === 'm' && intent ? '?accion=' + intent : ''); return; }
    // Hoja inferior
    if (t.hasAttribute('data-cerrar')) return cerrarHoja();
    if (t.dataset.accion) { cerrarHoja(); return abrirAccion(t.dataset.accion); }
    if (t.hasAttribute('data-minis-todo')) {
      t.disabled = true; intentadas.clear();
      const cods = S.datos.muebles.filter(m => m.conFoto && !m.foto && !MINIS[m.codigo.toLowerCase()]).map(m => m.codigo);
      const est = document.getElementById('minis-estado');
      rellenarMinis(cods, (hechas, quedan) => { if (est) est.firstChild.textContent = 'Preparando… ' + hechas + ' listas, quedan ' + quedan + '.'; })
        .then(h => { if (est) est.innerHTML = '<p style="margin:0;font-size:15px">Listo: ' + plural(h, 'foto pequeña preparada', 'fotos pequeñas preparadas') + '.</p>'; });
      return;
    }
    if (t.hasAttribute('data-agregar')) return abrirForm('agregar');
    if (t.dataset.agregarCaja) {
      abrirForm('agregar', { destino: { caja: t.dataset.agregarCaja }, dep: '', rapido: true });
      const inp = hojaFondo.querySelector('input[data-ffoto="foto"]');
      if (inp) { try { inp.click(); } catch (x) {} }   // abre la cámara de una vez
      return;
    }
    if (t.dataset.donde !== undefined) {
      S.filtro.donde = t.dataset.donde; guardar('filtroDonde', S.filtro.donde);
      document.querySelectorAll('[data-donde]').forEach(b => b.setAttribute('aria-pressed', b === t));
      return dibujarResultado(S.inventario && S.inventario.muebles);
    }
    if (t.hasAttribute('data-pend')) { S.filtro.pend = !S.filtro.pend; t.setAttribute('aria-pressed', S.filtro.pend); return dibujarResultado(S.inventario && S.inventario.muebles); }
    if (t.hasAttribute('data-nueva-caja')) return abrirForm('cajaCrear');
    if (t.dataset.cajaMas) {
      const cod = t.dataset.cajaMas, c = cajaDeDatos(cod);
      abrirHoja('<div class="tirador" aria-hidden="true"></div><div class="hoja-cab"><div style="flex:1"><h2 id="hoja-t">Caja ' + esc(cod) + '</h2></div>' +
        '<button type="button" class="cerrar" data-cerrar aria-label="Cerrar">' + ico('cerrar') + '</button></div><div class="lista">' +
        '<button type="button" class="fila" style="background:var(--campo)" data-caja-accion="cajaNombre:' + esc(cod) + '"><div class="mini">' + ico('lapiz') + '</div>' +
        '<div class="cuerpo"><div class="nombre">Cambiar nombre</div><div class="detalle">El código y el QR siguen iguales</div></div>' + ico('adelante') + '</button>' +
        '<button type="button" class="fila" style="background:var(--campo)" data-caja-accion="cajaMover:' + esc(cod) + '"><div class="mini">' + ico('mover') + '</div>' +
        '<div class="cuerpo"><div class="nombre">Mover caja</div><div class="detalle">A otra ubicación, con todo lo que tiene</div></div>' + ico('adelante') + '</button>' +
        '<button type="button" class="fila" style="background:var(--campo)" data-caja-accion="cajaBorrar:' + esc(cod) + '"><div class="mini peligro-suave">' + ico('basura') + '</div>' +
        '<div class="cuerpo"><div class="nombre">Eliminar caja</div><div class="detalle">' + (c && c.unidades ? 'Primero hay que vaciarla (' + plural(c.unidades, 'unidad', 'unidades') + ' dentro)' : 'Solo si está vacía') + '</div></div>' + ico('adelante') + '</button></div>');
      return;
    }
    if (t.dataset.cajaAccion) { const [tipo, cod] = t.dataset.cajaAccion.split(':'); cerrarHoja(); return abrirForm(tipo, { caja: cod, confirmo: false }); }
    if (formu) {
      const F = formu;
      if (t.hasAttribute('data-fenviar')) return enviarForm();
      if (t.hasAttribute('data-fotra')) { const tipo = F.tipo, extra = tipo === 'agregar' ? { destino: F.destino, dep: F.dep, rapido: F.rapido, estado: F.estado } : null; cerrarHoja(); return abrirForm(tipo, extra); }
      if (t.hasAttribute('data-fotra-rapida')) return guardarYOtra();
      if (t.hasAttribute('data-fmas')) { F.rapido = false; return dibujarForm(); }
      if (t.dataset.freintentar !== undefined) { const x = F.fallidos.splice(Number(t.dataset.freintentar), 1)[0]; if (x) { F.cola.push(x.d); pintarCola(F); procesarCola(F); } return; }
      if (t.dataset.fquitar) { delete F.v[t.dataset.fquitar]; return dibujarForm(); }
      if (t.dataset.fdest !== undefined) { F.destino = listaDestinos(F.tipo === 'cajaCrear' || F.tipo === 'cajaMover')[Number(t.dataset.fdest)]; F.dep = ''; return dibujarForm(); }
      if (t.dataset.fest !== undefined) { F.estado = Number(t.dataset.fest); return dibujarForm(); }
      if (t.dataset.forigen !== undefined) { F.origen = Number(t.dataset.forigen); F.estado = primerEstadoCon(fichaActual.lugares[F.origen]); F.cantidad = 1; return dibujarForm(); }
      if (t.dataset.fcompleto !== undefined) { F.completo = t.dataset.fcompleto === '1'; F.confirmo = false; return dibujarForm(); }
      if (t.dataset.fpaso) {
        F.cantidad = Math.max(1, (F.cantidad || 1) + Number(t.dataset.fpaso));
        if (F.tipo === 'baja') { const o = fichaActual.lugares[F.origen]; const m = o && F.estado >= 0 ? o.num[F.estado] : 1; if (F.cantidad > m) F.cantidad = Math.max(1, m); }
        return dibujarForm();
      }
      return;
    }
    const h = hojaEstado;
    if (!h) return;
    if (t.hasAttribute('data-otra')) { const tipo = h.tipo; return abrirAccion(tipo); }
    if (t.hasAttribute('data-enviar')) return enviar();
    if (t.dataset.paso) { h.cantidad = Math.max(1, (h.cantidad || 1) + Number(t.dataset.paso)); const m = maximo(); if (h.tipo !== 'entrada' && h.cantidad > m) h.cantidad = Math.max(1, m); return dibujarHoja(); }
    if (t.dataset.destino !== undefined) { h.destino = listaDestinos()[Number(t.dataset.destino)]; h.dep = ''; return dibujarHoja(); }
    if (t.dataset.origen !== undefined) { h.origen = Number(t.dataset.origen); h.estado = primerEstadoCon(fichaActual.lugares[h.origen]); if (h.a === h.estado) h.a = -1; h.cantidad = 1; return dibujarHoja(); }
    if (t.dataset.est !== undefined) { h.estado = Number(t.dataset.est); if (h.a === h.estado) h.a = -1; return dibujarHoja(); }
    if (t.dataset.a !== undefined) { h.a = Number(t.dataset.a); return dibujarHoja(); }
  });
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'b-inv') { S.filtro.q = t.value; dibujarResultado(S.inventario && S.inventario.muebles); }
    if (t.id === 'b-cajas') { S.buscaCajas = t.value; if (S.datos) pintarCajas(); }
    if (t.id === 'b-en-caja') filtrarEnCaja();
    if (formu) {
      if (t.dataset.fcampo) formu.v[t.dataset.fcampo] = t.value;
      if (t.hasAttribute('data-fcant')) formu.cantidad = parseInt(t.value, 10) || 0;
      return;
    }
    if (!hojaEstado) return;
    if (t.hasAttribute('data-nota')) hojaEstado.nota = t.value;
    if (t.hasAttribute('data-cant')) hojaEstado.cantidad = parseInt(t.value, 10) || 0;
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.f) { S.filtro[t.dataset.f] = t.value; dibujarResultado(S.inventario && S.inventario.muebles); }
    if (formu) {
      const F = formu;
      if (t.dataset.fcampo) F.v[t.dataset.fcampo] = t.value;
      if (t.hasAttribute('data-fdep')) F.dep = t.value;
      if (t.hasAttribute('data-fconfirmo')) F.confirmo = t.checked;
      if (t.hasAttribute('data-fcant')) dibujarForm();
      if (t.dataset.ffoto && t.files && t.files[0]) {
        const k = t.dataset.ffoto;
        prepararFoto(t.files[0]).then(src => { if (formu !== F) return; F.v[k] = src; F.error = ''; dibujarForm(); })
          .catch(err => { if (formu !== F) return; F.error = err.message || 'No se pudo leer esa foto.'; dibujarForm(); });
      }
      return;
    }
    if (hojaEstado && t.hasAttribute('data-dep')) hojaEstado.dep = t.value;
    if (hojaEstado && t.hasAttribute('data-cant')) dibujarHoja();
  });
  document.addEventListener('submit', e => {
    const f = e.target;
    e.preventDefault();
    if (f.hasAttribute('data-buscar')) { const q = f.querySelector('input').value.trim(); location.hash = '#/inventario?q=' + encodeURIComponent(q); }
    if (f.hasAttribute('data-filtrar')) f.querySelector('input').blur();
    if (f.hasAttribute('data-manual')) { const v = f.querySelector('input').value.trim(); if (v) abrirCodigo(v); }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!hojaFondo.hidden) cerrarHoja();
    else if (esc_) { cerrarEscaner(); location.hash = '#/'; }
  });
  window.addEventListener('hashchange', () => { try { sessionStorage.setItem('acervo.nav', '1'); } catch (e) {} rutear(); });
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.instalar = e; if (/^(#?\/?|#\/instalar.*)$/.test(location.hash)) rutear(); });
  window.addEventListener('appinstalled', () => { S.instalar = null; aviso('Listo: Acervo quedó instalada.'); if (/^#\/instalar/.test(location.hash)) rutear(); });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.ACERVO_APP = { CFG, S, api, pintar, esc, ico, aviso, cargando, errorHtml, prepararFoto, hacerMini, miniDe, MINIS, refrescar,
                        soloConsulta, plural, nombreVisible, listaEstados, rutear, salir };
  rutear();
  cargarMinisLocales().then(n => { if (n) alCambiarDatos(); });
  // Al abrir, refresca las listas (ubicaciones, depósitos, cajas) sin bloquear la pantalla.
  if (S.sesion && CFG.api) refrescar(true).catch(() => {});
  // Al volver a la app (otra pestaña, o el teléfono estaba bloqueado) se actualiza sola.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.sesion) refrescar(false).catch(() => {}); });
})();
