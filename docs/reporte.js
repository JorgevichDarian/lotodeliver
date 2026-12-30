// Reporte externo del Tablero de ruta.
// Funciona igual abierto desde la extensión (ícono) o publicado en GitHub Pages:
// en los dos casos le pide los datos a la extensión, que lee Nextbyn y Chess con tu sesión.
/* global chrome */
(function () {
  'use strict';

  var EXT_ID = 'fdamkbfagocimdchkjimcekiedpjldjm';
  var GUIA = '#guia';
  var CADA = 5 * 60 * 1000;
  var CLAVE_CFG = 'ldReporteCfg';
  var CLAVE_HIST = 'ldReporteHist';
  var CLAVE_DATOS = 'ldReporteDatos';
  var COLOR = { rojo: 'var(--rojo)', amarillo: 'var(--ambar)', verde: 'var(--verde)', azul: 'var(--azul)', gris: 'var(--gris)' };

  // ---------- utilidades ----------
  function $(id) { return document.getElementById(id); }
  function leerLS(k, def) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } }
  function guardarLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function hhmm(d) { if (!d) return '—'; d = new Date(d); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function horas(h) { if (h == null) return '—'; var m = Math.round(60 * h); return Math.floor(m / 60) + 'h ' + ('0' + (m % 60)).slice(-2) + 'm'; }
  function plata(n) { return '$ ' + Math.round(n || 0).toLocaleString('es-AR'); }
  function num(n) { return Math.round(100 * (n || 0)) / 100; }
  function aHora(base, s) { var m = /^(\d{1,2}):(\d{2})$/.exec(s || '') || [0, 18, 0]; var d = new Date(base); d.setHours(+m[1], +m[2], 0, 0); return d; }
  function sabado(d) { return (d || new Date()).getDay() === 6; }
  function nz(s) { return String(s || '').toUpperCase().normalize('NFD').replace(/[^A-Z0-9]/g, ''); }
  function chapa(p) { return window.LTChoferes && LTChoferes.chapa ? LTChoferes.chapa(p) : '<span class="chapa"><span>' + esc(p) + '</span></span>'; }

  // ---------- configuración ----------
  var CLAVE_AL = 'ldReporteAlertas', alAbierto = !!leerLS(CLAVE_AL, false); // panel de alertas: minimizado por defecto
  var cfg = Object.assign({ objLV: '15:00', objSab: '13:00', sinAvance: 45, demora: 10, cdLL: [-38.889468, -68.103915] }, leerLS(CLAVE_CFG, {}));
  if (!cfg.cdLL) cfg.cdLL = [-38.889468, -68.103915]; // CD Neuquén
  function objetivo(d) { return sabado(d) ? cfg.objSab : cfg.objLV; }
  function ventanaApertura(d) { return sabado(d) ? ['08:00', '08:30'] : ['07:30', '08:00']; }

  // ---------- día de entrega elegido (por defecto hoy; la elección dura hasta que cambia el día) ----------
  var CLAVE_DIA = 'ldReporteDia';
  var selDia = (function () { var x = leerLS(CLAVE_DIA, null); return x && x.en === fechaISO() && /^\d{4}-\d{2}-\d{2}$/.test(x.dia || '') ? x.dia : fechaISO(); })();
  function esHoy() { return selDia === fechaISO(); }
  function fechaDe(iso) { var p = iso.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  // Hora de referencia para el análisis: ahora si es hoy; un día futuro, antes de empezar;
  // un día pasado, al final del día (muestra cómo terminó).
  function ahoraRef() {
    if (esHoy()) return new Date();
    var d = fechaDe(selDia);
    if (selDia > fechaISO()) { var ap = ventanaApertura(d)[0].split(':'); d.setHours(+ap[0], +ap[1], 0, 0); } // antes de salir
    else d.setHours(23, 59, 0, 0);
    return d;
  }

  // ---------- estado ----------
  var guardado = leerLS(CLAVE_DATOS, {});
  var hoy = new Date().toDateString();
  var nb = esHoy() && guardado.nb && new Date(guardado.nb.at).toDateString() === hoy ? guardado.nb : null; // { cams, cli, at }
  var ch = guardado.ch && new Date(guardado.ch.at).toDateString() === hoy && (guardado.ch.dia || fechaISO()) === selDia ? guardado.ch : null; // { data, at, dia }
  var errNb = '', errCh = '', errPr = '', sinExtension = false;
  var CLAVE_PRIO = 'ldReportePrio';
  var pr = leerLS(CLAVE_PRIO, null); // { mapa, at }
  var CLAVE_VENT = 'ldReporteVent', CLAVE_OBS = 'ldReporteObs';
  var vt = leerLS(CLAVE_VENT, null); // { v: 3, mapa: { codigo: { f: [[desde, hasta] en minutos], nota, pago, ll: [lat, lng] } }, at }
  if (vt && vt.v !== 7) vt = null; // caché anterior sin pago pendiente, ubicación o teléfono
  var errVt = '', leyendoVt = false;
  var abiertos = {}, clientesAbiertos = {};
  var ocupado = { nextbyn: false, chess: false };
  var proxima = 0, timer = null;

  // ---------- conexión con la extensión ----------
  function enExtension() { return location.protocol === 'chrome-extension:'; }
  // Versión de la extensión instalada (para avisar si quedó vieja respecto de la página).
  var VERSION_PAG = ((document.querySelector('.ver') || {}).textContent || '').replace(/^v/, '').trim(), extVersion = '';
  function consultarVersion() {
    try {
      var cb = function (r) { if (chrome.runtime.lastError || !r) return; extVersion = r.version || ''; pintar(); };
      if (enExtension()) extVersion = chrome.runtime.getManifest().version;
      else if (window.chrome && chrome.runtime && chrome.runtime.sendMessage) chrome.runtime.sendMessage(EXT_ID, { tipo: 'ping' }, cb);
    } catch (e) { /* sin extensión */ }
  }
  function pedir(tipo, extra) {
    var msg = Object.assign({ tipo: tipo }, extra || {});
    return new Promise(function (resolve, reject) {
      function cb(r) {
        var le = chrome.runtime && chrome.runtime.lastError;
        if (le || !r) return reject(new Error(le ? 'NOEXT' : 'La extensión no respondió.'));
        r.ok ? resolve(r.data) : reject(new Error(r.error));
      }
      try {
        if (enExtension()) chrome.runtime.sendMessage(msg, cb);
        else if (window.chrome && chrome.runtime && chrome.runtime.sendMessage) chrome.runtime.sendMessage(EXT_ID, msg, cb);
        else reject(new Error('NOEXT'));
      } catch (e) { reject(new Error('NOEXT')); }
    });
  }

  // ---------- app de choferes: reemplaza a Nextbyn como fuente de entregas ----------
  var nbNextbyn = nb && nb.fuente !== 'app' ? nb : null; // última lectura real de Nextbyn (para el orden de visita)
  function modoApp() { return !!(window.LTChoferes && LTChoferes.modoApp()); }
  function datosApp() {
    var d = LTChoferes.datosNb();
    if (d) { nb = d; errNb = ''; registrarObservaciones(); }
  }
  if (window.LTChoferes) {
    if (LTChoferes.ponerDia) LTChoferes.ponerDia(selDia);
    LTChoferes.alCambiar = function (cambioFuente) {
      if (modoApp()) datosApp();
      else if (cambioFuente) { nb = esHoy() ? nbNextbyn : null; if (!nb) actualizar('nextbyn'); }
      pintar();
    };
    LTChoferes.alGps = function () { if (window.LTMapa) LTMapa.refrescarGps(); };
    // Nombre del cliente según la base de clientes (para el reporte de modulación).
    // Aviso automático (Web Push): lo manda la extensión; la hora estimada sale de la proyección del Tablero.
    LTChoferes.enviarPush = function (armado) { return pedir('push', armado); };
    LTChoferes.pedirExt = pedir;
    // Celular del cliente para WhatsApp (base de clientes): el móvil si hay, si no el primero.
    LTChoferes.telDe = function (cod) {
      var v = vt && vt.mapa && vt.mapa[cod], t = v && v.tel && (v.tel.filter(function (x) { return x.movil; })[0] || v.tel[0]);
      return t ? String(t.n).replace(/\D/g, '') : '';
    };
    LTChoferes.etaDe = function (pat, cod) {
      var c = listaClientes(pat).filter(function (x) { return x.codigo === cod; })[0];
      if (!c) return null;
      var p = proyeccion(pat, new Date()).porCli[claveCli(c)];
      return p ? { eta: p.eta, antes: p.pos - 1, enCliente: p.enCliente } : null;
    };
    LTChoferes.nombreDe = function (cod) { var v = vt && vt.mapa && vt.mapa[cod]; return (v && v.nombre) || ''; };
    // Ventana horaria del cliente según la base de clientes ('' si no tiene).
    LTChoferes.ventanaDe = function (cod) { var v = vt && vt.mapa && vt.mapa[cod]; return v && v.f && v.f.length ? textoVentana(v.f) : v && v.nota ? v.nota : ''; };
  }

  function actualizar(tipo) {
    if (tipo === 'nextbyn' && modoApp()) { datosApp(); pintar(); return Promise.resolve(); }
    // Nextbyn solo muestra el día en curso.
    if (tipo === 'nextbyn' && !esHoy()) { nb = null; errNb = 'Nextbyn solo tiene las entregas de hoy. Para otro día usá la app de choferes como fuente (pestaña App choferes).'; pintar(); return Promise.resolve(); }
    if (ocupado[tipo]) return Promise.resolve();
    ocupado[tipo] = true;
    pintarBotones();
    var diaPedido = selDia;
    return pedir(tipo, tipo === 'chess' ? { fecha: diaPedido } : null).then(function (data) {
      sinExtension = false;
      if (diaPedido !== selDia) return; // mientras leía, se eligió otro día
      if (tipo === 'nextbyn') { nb = data; nbNextbyn = data; errNb = ''; registrarObservaciones(); } else { data.dia = diaPedido; ch = data; errCh = ''; }
      guardarLS(CLAVE_DATOS, { nb: esHoy() ? nb : nbNextbyn, ch: ch });
    }, function (e) {
      var m = String(e.message || e);
      if (m === 'NOEXT') { sinExtension = true; m = 'Falta la extensión'; }
      if (diaPedido !== selDia) return;
      if (tipo === 'nextbyn') errNb = m; else errCh = m;
    }).then(function () {
      ocupado[tipo] = false; pintar(); quizasGuardar();
      if (diaPedido !== selDia) return actualizar(tipo);
      if (tipo === 'chess' && !errCh) { quizasActualizarBase(); if (window.LTChoferes) LTChoferes.alLeerChess(ch, vt, nbNextbyn); }
    });
  }

  // ---------- base de clientes: una vez por día, de Chess a la hoja de clientes ----------
  var CLAVE_BASE = 'ldReporteBase';
  var base = leerLS(CLAVE_BASE, {}); // { dia, at, clientes, err, intento }
  var baseOcupada = false;
  function quizasActualizarBase() {
    var ahora = new Date();
    if (!hcfg.url || baseOcupada || base.dia === fechaISO(ahora) || ahora.getHours() < 6) return;
    if (base.intento && Date.now() - base.intento < 30 * 6e4) return; // después de un error, reintenta cada 30 min
    actualizarBase(false);
  }
  function actualizarBase(forzar) {
    if (baseOcupada) return;
    if (!hcfg.url) { base.err = 'Primero configurá el script de la hoja en la pestaña Histórico (paso 2).'; pintarBase(); location.hash = '#historico'; return; }
    baseOcupada = true; pintarBase();
    pedir('baseClientes', { url: hcfg.url, forzar: !!forzar }).then(function (d) {
      base = { dia: fechaISO(), at: d.at || Date.now(), clientes: d.clientes, horarios: d.horarios, cadenas: d.cadenas, yaEstaba: !!d.yaEstaba };
      guardarLS(CLAVE_BASE, base);
      if (!d.yaEstaba || !vt || vt.at < base.at) actualizarVentanas(true);
    }, function (e) {
      var m = String(e.message || e);
      base.err = m === 'NOEXT' ? 'Falta la extensión.' : m;
      base.intento = Date.now();
      guardarLS(CLAVE_BASE, base);
    }).then(function () { baseOcupada = false; pintarBase(); });
  }
  function pintarBase() {
    var b = $('b-base');
    if (!b) return;
    var hoyB = base.dia === fechaISO();
    var txt = baseOcupada ? 'actualizando…' : hoyB ? 'hoy ' + hhmm(base.at) : base.err ? 'sin actualizar' : base.at ? 'del ' + new Date(base.at).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' }) : 'sin actualizar';
    b.querySelector('.base-est').textContent = txt;
    b.className = 'base-btn' + (baseOcupada ? ' ocupada' : hoyB ? ' ok' : base.err ? ' err' : '');
    b.disabled = baseOcupada;
    b.title = baseOcupada ? 'Bajando la base de clientes de Chess y guardándola en la hoja…'
      : (hoyB ? 'Base de clientes actualizada hoy a las ' + hhmm(base.at) + (base.clientes ? ' (' + base.clientes + ' clientes)' : '') + '. '
        : base.err ? 'No se pudo actualizar: ' + base.err + ' ' : 'La base de clientes se actualiza sola una vez por día al leer Chess. ')
      + 'Tocá para bajarla de Chess ahora.';
  }

  function actualizarTodo() {
    programar();
    // La hoja de prioridades cambia poco: se vuelve a leer si tiene más de 1 hora.
    if (!pr || Date.now() - pr.at > 36e5) actualizarPrioridades();
    if (!vt || !vt.conTel || Date.now() - vt.at > 36e5) actualizarVentanas();
    // Pedidos no ruteados: la foto del día se toma con la primera actualización (si ya está, no hace nada).
    if (window.LTChoferes && LTChoferes.capturarNoRuteados) LTChoferes.capturarNoRuteados();
    return Promise.all([actualizar('nextbyn'), actualizar('chess')]);
  }

  function actualizarVentanas() {
    if (leyendoVt) return;
    leyendoVt = true;
    pedir('ventanas').then(function (data) {
      var mv = armarVentanas(data.csv);
      vt = { v: 7, mapa: mv, at: data.at, conTel: !!mv.__conTel };
      delete mv.__conTel;
      errVt = '';
      guardarLS(CLAVE_VENT, vt);
      // La hoja de ruta de la app lleva ubicación, ventana y teléfono de esta hoja: se vuelve a publicar.
      if (ch && window.LTChoferes) LTChoferes.alLeerChess(ch, vt, nbNextbyn);
    }).catch(function (e) {
      var m = String(e.message || e);
      errVt = m === 'NOEXT' ? 'falta la extensión' : m;
    }).then(function () { leyendoVt = false; pintar(); });
  }

  var leyendoPr = false;
  function actualizarPrioridades() {
    if (leyendoPr) return;
    leyendoPr = true;
    pedir('prioridades').then(function (data) {
      pr = { mapa: armarPrioridades(data.csv), at: data.at };
      errPr = '';
      guardarLS(CLAVE_PRIO, pr);
    }).catch(function (e) {
      var m = String(e.message || e);
      errPr = m === 'NOEXT' ? 'falta la extensión' : m;
    }).then(function () { leyendoPr = false; refrescarPopover(); });
  }

  function programar() {
    clearTimeout(timer);
    proxima = 0;
    if (!$('auto').checked) return;
    proxima = Date.now() + CADA;
    timer = setTimeout(actualizarTodo, CADA);
  }

  // ---------- análisis (semáforo) ----------
  function analizar(cams, ahora) {
    var hist = leerLS(CLAVE_HIST, {});
    var fin = aHora(ahora, objetivo(ahora));
    var res = cams.map(function (c) {
      var e = Object.assign({}, c);
      e.alertas = []; e.aviso = ''; e.tarde = 0;
      try { e.plan = planRuta(e, ahora); } catch (x) { e.plan = null; }
      var ini = e.inicio ? new Date(e.inicio) : null;
      if (ini && ini.getHours() >= 4) {
        var v = ventanaApertura(ini), v0 = aHora(ini, v[0]), v1 = aHora(ini, v[1]);
        if (ini > v1) { e.tarde = Math.round((ini - v1) / 6e4); e.aviso = 'Levantó ruta tarde: ' + hhmm(ini) + ' (' + e.tarde + ' min después de las ' + v[1] + ')'; }
        else if (ini < v0 - 15 * 6e4) e.aviso = 'Levantó ruta antes de horario: ' + hhmm(ini) + ' (ventana ' + v[0] + ' a ' + v[1] + ')';
      }
      // Jornada cerrada: el tiempo real termina en el cierre (no sigue corriendo hasta ahora).
      e.cierre = e.estado === 'CERRADA' && e.cierre ? new Date(e.cierre) : null;
      var hasta = e.cierre && ini && e.cierre > ini ? e.cierre : ahora;
      var h = ini ? (hasta - ini) / 36e5 : null;
      e.horas = h;
      e.ritmo = h && h > 0.05 ? e.hechos / h : null;
      e.fin = null;
      var o = hist[e.patente];
      if (!(o && o.hechos === e.hechos && o.dia === ahora.toDateString())) o = { hechos: e.hechos, desde: ahora.getTime(), dia: ahora.toDateString() };
      hist[e.patente] = o;
      e.sinAvanceMin = (ahora - o.desde) / 6e4;
      if (e.estado === 'CERRADA') {
        if (e.pendientes > 0) { e.sem = 'rojo'; e.txt = 'Cerró con ' + e.pendientes + ' pendientes'; e.alertas.push('Cerró la jornada con ' + e.pendientes + ' clientes pendientes'); }
        else { e.sem = 'gris'; e.txt = 'Finalizado'; }
      } else if (e.pendientes === 0) { e.sem = 'verde'; e.txt = 'Sin pendientes, falta cerrar'; }
      else if (ini && ini.getHours() < 4) { e.sem = 'amarillo'; e.txt = 'Inicio anómalo'; e.ritmo = null; e.alertas.push('Jornada iniciada a las ' + hhmm(ini) + ': revisar si quedó abierta de antes'); }
      else if (!ini) { e.sem = 'azul'; e.txt = e.estado === 'SIN INICIAR' ? 'Sin iniciar en la app' : 'Sin inicio de jornada'; }
      else if (h !== null && h < 0.75) { e.sem = 'azul'; e.txt = 'Recién sale'; }
      else if (e.ritmo) {
        e.fin = new Date(ahora.getTime() + (e.pendientes / e.ritmo) * 36e5);
        var dif = (e.fin - fin) / 6e4;
        if (dif <= 0) { e.sem = 'verde'; e.txt = 'En horario'; }
        else if (dif <= 60) { e.sem = 'amarillo'; e.txt = 'Ajustado'; }
        else { e.sem = 'rojo'; e.txt = 'Demorado'; }
      } else { e.sem = 'rojo'; e.txt = 'Sin entregas'; e.alertas.push('Lleva ' + horas(h) + ' de jornada sin visitas registradas'); }
      if (e.estado === 'ABIERTA' && e.pendientes > 0 && e.sinAvanceMin >= cfg.sinAvance) e.alertas.push('Sin nuevas visitas hace ' + Math.round(e.sinAvanceMin) + ' min');
      if (e.rechazos > 0) e.alertas.push(e.rechazos + (e.rechazos === 1 ? ' rechazo' : ' rechazos'));
      e.orden = 1000 * { rojo: 0, amarillo: 1, azul: 2, verde: 3, gris: 4 }[e.sem] - 10 * e.alertas.length + (e.ritmo || 0);
      return e;
    });
    guardarLS(CLAVE_HIST, hist);
    return res.sort(function (a, b) { return a.orden - b.orden; });
  }

  // ---------- escala de la línea del día ----------
  function escala(cams, ahora) {
    var desde = 6, hasta = Math.max(aHora(ahora, objetivo(ahora)).getHours() + 2, ahora.getHours() + 1);
    cams.forEach(function (e) {
      var i = e.inicio && new Date(e.inicio);
      if (i && i.getHours() >= 4) desde = Math.min(desde, i.getHours());
      if (e.fin && e.fin.toDateString() === ahora.toDateString()) hasta = Math.max(hasta, Math.ceil(e.fin.getHours() + e.fin.getMinutes() / 60));
      if (e.plan && e.plan.fin.toDateString() === ahora.toDateString()) hasta = Math.max(hasta, Math.ceil(e.plan.fin.getHours() + e.plan.fin.getMinutes() / 60));
    });
    hasta = Math.min(Math.max(hasta, desde + 6), 22);
    var a = aHora(ahora, ('0' + desde).slice(-2) + ':00').getTime();
    var b = aHora(ahora, ('0' + hasta).slice(-2) + ':00').getTime();
    return {
      desde: desde, hasta: hasta,
      x: function (t) { t = +new Date(t); return Math.max(0, Math.min(100, ((t - a) / (b - a)) * 100)); },
      fuera: function (t) { return +new Date(t) > b; },
    };
  }

  // ---------- horario proyectado de la ruta ----------
  // Desde el inicio de ruta (o la apertura, si todavía no salió): viaje del CD al primer cliente, entre
  // clientes en el orden de la ruta y de vuelta al CD, más la demora por cliente.
  // Manejo: tiempos por calle de OSRM (sentido de circulación incluido) corregidos para camión (× 1,25),
  // los mismos que usa la app para la ruta óptima. Mientras no llegan (o si OSRM no responde) se
  // estima en línea recta × 1,3 a 25 km/h.
  var VEL_KMH = 25, FACTOR_CALLES = 1.3, FACTOR_CAMION = 1.25;
  var osrm = { min: {}, km: {}, pedidos: {}, cola: [], activo: false, ok: 0 };
  function claveLL(p) { return (+p[0]).toFixed(4) + ',' + (+p[1]).toFixed(4); }
  function minManejo(a, b) {
    var m = osrm.min[claveLL(a) + '|' + claveLL(b)];
    return m != null ? m : kmEntre(a, b) / VEL_KMH * 60;
  }
  function kmManejo(a, b) { var k = osrm.km[claveLL(a) + '|' + claveLL(b)]; return k != null ? k : kmEntre(a, b); }
  function camionOsrm(a, b) { return osrm.min[claveLL(a) + '|' + claveLL(b)] != null; }
  // Pide a OSRM la matriz de tiempos entre el CD y los clientes del camión (una vez por conjunto de puntos).
  function pedirMatriz(pts) {
    var uni = {}, lista = [];
    pts.forEach(function (p) { if (p && isFinite(p[0]) && isFinite(p[1])) { var k = claveLL(p); if (!uni[k]) { uni[k] = 1; lista.push(p); } } });
    if (lista.length < 2 || lista.length > 100) return;
    var firma = lista.map(claveLL).sort().join(';');
    if (osrm.pedidos[firma]) return;
    var falta = lista.some(function (a) { return lista.some(function (b) { return a !== b && osrm.min[claveLL(a) + '|' + claveLL(b)] == null; }); });
    if (!falta) { osrm.pedidos[firma] = 1; return; }
    osrm.pedidos[firma] = 1;
    osrm.cola.push(lista);
    siguienteOsrm();
  }
  function siguienteOsrm() {
    if (osrm.activo || !osrm.cola.length) return;
    osrm.activo = true;
    var lista = osrm.cola.shift();
    var url = 'https://router.project-osrm.org/table/v1/driving/' + lista.map(function (p) { return (+p[1]).toFixed(6) + ',' + (+p[0]).toFixed(6); }).join(';') + '?annotations=duration,distance';
    fetch(url).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || j.code !== 'Ok') return;
      lista.forEach(function (a, i) {
        lista.forEach(function (b, k) {
          if (i === k) return;
          var d = j.durations[i][k], m = j.distances && j.distances[i][k];
          if (d != null) osrm.min[claveLL(a) + '|' + claveLL(b)] = d / 60 * FACTOR_CAMION;
          if (m != null) osrm.km[claveLL(a) + '|' + claveLL(b)] = m / 1000;
        });
      });
      osrm.ok++;
      cacheProy = {};
      clearTimeout(osrm.tPintar); osrm.tPintar = setTimeout(pintar, 300);
    }).catch(function () { /* sin OSRM: queda la estimación en línea recta */ }).then(function () {
      osrm.activo = false;
      setTimeout(siguienteOsrm, 1100); // el servidor público pide no más de una consulta por segundo
    });
  }
  function puntosCamion(pat) {
    var pts = [cfg.cdLL];
    if (modoApp() && window.LTChoferes && LTChoferes.paradasDe) LTChoferes.paradasDe(pat).forEach(function (p) { pts.push(p.ll); });
    listaClientes(pat).forEach(function (c) { var v = vt && vt.mapa && c.codigo ? vt.mapa[c.codigo] : null; if (v && v.ll) pts.push(v.ll); });
    return pts;
  }
  function kmEntre(a, b) {
    var r = Math.PI / 180, dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
    var x = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * 6371 * Math.asin(Math.sqrt(x)) * FACTOR_CALLES;
  }
  // Inserta las paradas de control bromatológico antes del primer cliente (de la lista) de su ciudad.
  // soloPend: solo las que todavía no se hicieron (para la proyección en vivo).
  function conParadas(pat, orden, soloPend) {
    if (!modoApp() || !window.LTChoferes || !LTChoferes.paradasDe) return orden;
    var ps = LTChoferes.paradasDe(pat).filter(function (p) { return !soloPend || !p.hecha; });
    if (!ps.length) return orden;
    var out = orden.slice();
    ps.forEach(function (p) {
      var i = -1;
      out.some(function (c, k) { if (!c.parada && c.codigo && LTChoferes.ciudadBromato(pat, c.codigo) === p.ciudad) { i = k; return true; } return false; });
      if (i < 0) return;
      out.splice(i, 0, { parada: true, codigo: p.codigo, ll: p.ll, cliente: p.nombre });
    });
    return out;
  }
  function llPara(c) { if (c.parada) return c.ll; var v = vt && vt.mapa && c.codigo ? vt.mapa[c.codigo] : null; return v && v.ll ? v.ll : null; }
  function planRuta(e, ahora) {
    var pat = String(e.patente).toUpperCase(), lista = listaClientes(pat);
    if (!lista.length) return null;
    var orden = lista.map(function (c, i) { return { c: c, k: c.n != null ? c.n : c.seq != null ? c.seq : 1e4 + i, i: i }; })
      .sort(function (a, b) { return a.k - b.k || a.i - b.i; }).map(function (x) { return x.c; });
    orden = conParadas(pat, orden, false);
    var ini = e.inicio ? new Date(e.inicio) : null;
    if (!ini || ini.getHours() < 4) ini = aHora(ahora, ventanaApertura(ahora)[0]);
    pedirMatriz(puntosCamion(pat));
    var km = 0, manejo = 0, sinLl = 0, prev = cfg.cdLL, n = 0, demTot = 0, fuentes = { manual: 0, historial: 0, general: 0 }, porCalle = true;
    orden.forEach(function (c) {
      var ll = llPara(c);
      if (ll) { if (prev) { km += kmManejo(prev, ll); manejo += minManejo(prev, ll); porCalle = porCalle && camionOsrm(prev, ll); } prev = ll; } else sinLl++;
      var d = demoraPlan(c.codigo);
      demTot += d.min;
      if (!c.parada) { fuentes[d.fuente]++; n++; }
    });
    if (cfg.cdLL && prev && prev !== cfg.cdLL) { km += kmManejo(prev, cfg.cdLL); manejo += minManejo(prev, cfg.cdLL); porCalle = porCalle && camionOsrm(prev, cfg.cdLL); }
    var total = manejo + demTot;
    return { ini: ini, fin: new Date(ini.getTime() + total * 6e4), km: km, manejo: manejo, n: n, sinLl: sinLl, conCD: !!cfg.cdLL, demTot: demTot, fuentes: fuentes, porCalle: porCalle };
  }
  function textoPlan(p) {
    var f = p.fuentes, det = [];
    if (f.historial) det.push(f.historial + ' según su historial de check-in');
    if (f.manual) det.push(f.manual + ' con demora fijada a mano');
    if (f.general) det.push(f.general + ' con la general de ' + cfg.demora + ' min');
    return 'Horario proyectado: sale ' + hhmm(p.ini) + ', termina ~' + hhmm(p.fin) + ' (' + p.n + ' clientes con ' + Math.round(p.demTot) + ' min de demora: ' + det.join(', ') + '; + ' +
      Math.round(p.km) + ' km = ' + Math.round(p.manejo) + ' min de manejo ' + (p.porCalle ? 'en camión por calle' : 'estimado en línea recta a ' + VEL_KMH + ' km/h (calculando por calle…)') + (p.conCD ? ', con ida y vuelta al CD' : ', sin el viaje desde y hacia el CD') + ')' +
      (p.sinLl ? '. ' + p.sinLl + ' clientes sin ubicación: solo suman la demora.' : '.');
  }

  function lineaDelDia(e, E, ahora) {
    var v = ventanaApertura(ahora), obj = aHora(ahora, objetivo(ahora));
    var c = '<div class="dia" title="' + esc(lineaTitulo(e)) + '"><div class="carril"></div>' +
      '<div class="ventana" style="left:' + E.x(aHora(ahora, v[0])) + '%;width:' + (E.x(aHora(ahora, v[1])) - E.x(aHora(ahora, v[0]))) + '%"></div>';
    var ini = e.inicio ? new Date(e.inicio) : null;
    var xi = ini && ini.getHours() >= 4 ? E.x(ini) : 0;
    var xa = E.x(ahora), xc = e.cierre ? E.x(e.cierre) : null;
    if (ini) {
      var xr = xc != null ? xc : xa, tardeReal = e.cierre && e.plan && e.cierre - e.plan.fin > 15 * 6e4;
      c += '<div class="hecho' + (e.cierre ? ' cerrado' + (tardeReal ? ' tarde' : '') : '') + '" style="left:' + xi + '%;width:' + Math.max(0, xr - xi) + '%' + (e.estado === 'CERRADA' && !e.cierre ? ';opacity:.35' : '') + '"></div>';
      if (ini.getHours() >= 4) c += '<div class="ini" style="left:' + xi + '%"></div>';
      if (e.cierre) c += '<div class="cierre' + (tardeReal ? ' tarde' : '') + '" style="left:' + xc + '%" title="Cerró la jornada a las ' + hhmm(e.cierre) + '"><span>' + hhmm(e.cierre) + '</span></div>';
    }
    if (e.fin) {
      var fuera = E.fuera(e.fin), xf = fuera ? 100 : E.x(e.fin);
      c += '<div class="proy" style="left:' + xa + '%;width:' + Math.max(0, xf - xa) + '%"></div>';
      c += '<div class="fin' + (fuera ? ' fuera' : '') + '" style="left:' + xf + '%"></div>';
    }
    if (e.plan) {
      var pf = E.fuera(e.plan.fin), xpi = E.x(e.plan.ini), xpf = pf ? 100 : E.x(e.plan.fin);
      c += '<div class="plan' + (e.plan.fin > obj ? ' tarde' : '') + '" style="left:' + xpi + '%;width:' + Math.max(0.5, xpf - xpi) + '%" title="' + esc(textoPlan(e.plan)) + '"></div>' +
        '<div class="plan-fin' + (e.plan.fin > obj ? ' tarde' : '') + '" style="left:' + xpf + '%" title="' + esc(textoPlan(e.plan)) + '"><span>' + hhmm(e.plan.fin) + '</span></div>';
    }
    c += '<div class="obj" style="left:' + E.x(obj) + '%"></div><div class="ahora" style="left:' + xa + '%"></div></div>';
    return c;
  }
  function difPlan(real, plan) {
    var m = Math.round((real - plan) / 6e4);
    return Math.abs(m) < 1 ? 'igual al plan' : (m > 0 ? '+' : '−') + (Math.abs(m) >= 60 ? Math.floor(Math.abs(m) / 60) + ' h ' + (Math.abs(m) % 60) + ' min' : Math.abs(m) + ' min') + ' vs plan';
  }
  function lineaTitulo(e) {
    var t = 'Inicio ' + hhmm(e.inicio);
    if (e.cierre) t += ', cerró ' + hhmm(e.cierre);
    if (e.fin) t += ', fin estimado ' + hhmm(e.fin);
    if (e.plan) t += '. ' + textoPlan(e.plan);
    return t;
  }

  function eje(E, ahora) {
    var h = '<div class="reloj">';
    var paso = E.hasta - E.desde > 10 ? 2 : 1;
    for (var x = E.desde; x <= E.hasta; x += paso) {
      h += '<span style="left:' + ((x - E.desde) / (E.hasta - E.desde)) * 100 + '%">' + ('0' + x).slice(-2) + ':00</span>';
    }
    var obj = aHora(ahora, objetivo(ahora));
    h += '<span class="tag o" style="left:' + E.x(obj) + '%">Fin ' + objetivo(ahora) + '</span>';
    h += '<span class="tag a" style="left:' + E.x(ahora) + '%">' + hhmm(ahora) + '</span>';
    return h + '</div>';
  }

  // ---------- clientes de un camión ----------
  function estadoNextbyn(s) {
    if (/RECHAZO.*PARCIAL|PARCIAL/.test(s)) return 'parcial';
    if (/^RECHAZ/.test(s)) return 'rechazado'; // RECHAZO (Nextbyn) o RECHAZADO (app de choferes)
    if (/^ENTREGA/.test(s)) return 'entregado';
    return '';
  }
  // Rechazos cargados por estos usuarios en Chess son devoluciones.
  var USUARIOS_DEVOLUCION = ['CGORDONES'];
  function esDevolucion(it) { return !!(it && it.rechazado && it.usuario && USUARIOS_DEVOLUCION.indexOf(it.usuario) >= 0); }
  function clienteDevolucion(c) {
    var r = (c.items || []).filter(function (it) { return it.rechazado; });
    return r.length > 0 && r.every(esDevolucion);
  }
  function pillEstado(c) {
    var dev = clienteDevolucion(c);
    if (c.est === 'rechazado') return '<span class="pill p-re">' + (c.noEntApp ? 'No entregado' : dev ? 'Devolución' : 'Rechazado') + '</span>';
    if (c.est === 'parcial') return '<span class="pill p-re">' + (dev ? 'Devolución parcial' : 'Rechazo parcial') + '</span>';
    if (c.est === 'entregado') return '<span class="pill p-ok">Entregado</span>';
    if (c.nc) return '<span class="pill p-nc" title="' + esc('Visita no concretada: ' + c.nc.motivo + (c.nc.nota ? ' (' + c.nc.nota + ')' : '') + ' a las ' + hhmm(c.nc.t)) + '">' +
      (c.nc.estado === 'revisita' ? 'Re-visita confirmada' : c.nc.estado === 'norevisitar' ? 'No re-visitar' : c.nc.estado === 'gestion' ? 'No concretada · en gestión' : 'No concretada') + '</span><span class="motivo">' + esc(c.nc.motivo) + (c.nc.nota ? ': ' + esc(c.nc.nota) : '') + '</span>';
    if (c.nbEstado) return '<span class="pill p-pe">' + esc(c.nbEstado.replace(/_/g, ' ').toLowerCase().replace(/^./, function (x) { return x.toUpperCase(); })) + '</span>';
    return '<span class="pill p-pe">' + (c.leidoNextbyn ? 'Pendiente' : 'En reparto') + '</span>';
  }
  function orden(c) { return { rechazado: 0, parcial: 0, '': 1, entregado: 2 }[c.est || '']; }

  // Cruza cada cliente de Chess con su estado en Nextbyn (por código, o por nombre).
  function cruzar(dc, nbCli) {
    var porNombre = {};
    Object.keys(nbCli).forEach(function (k) { porNombre[nz(nbCli[k].nombre)] = nbCli[k]; });
    return dc.clientes.map(function (c0) {
      var c = Object.assign({}, c0);
      c.codigo = (/^\s*(\d+)/.exec(c.cliente) || [])[1] || '';
      var x = (c.codigo && nbCli[c.codigo]) || porNombre[nz(String(c.cliente).replace(/^\s*\d+\s*-\s*/, ''))];
      c.leidoNextbyn = !!x;
      c.nbEstado = x ? x.estado : '';
      if (x && x.motivo) c.motivos = (c.motivos || []).concat(['App: ' + x.motivo]);
      c.noEntApp = !!(x && x.fuente === 'app' && /^RECHAZ/.test(x.estado) && !c.rechazado);
      c.horaNb = x && x.hora ? x.hora : null;
      c.seq = x && x.seq != null ? x.seq : null;
      c.optPos = x && x.optPos ? x.optPos : null;
      c.n = x && x.n != null ? x.n : null;
      c.demora = x && x.demora != null ? x.demora : null;
      c.enCliente = x && x.enCliente ? x.enCliente : null;
      c.aviso = x && x.aviso ? x.aviso : null;
      c.patAuto = x && x.patAuto ? x.patAuto : null;
      c.nc = x && x.nc ? x.nc : null;
      var s = x && estadoNextbyn(x.estado);
      // Con la app de choferes como fuente, el estado sale solo de lo que marcó el chofer en la app
      // (Chess y Nextbyn no cuentan como visita).
      if (modoApp()) { c.est = s || ''; return c; }
      c.est = c.rechazado ? 'rechazado' : c.parcial ? 'parcial' : c.entregado ? 'entregado' : '';
      if (s === 'rechazado' || s === 'parcial') c.est = s;
      else if (s === 'entregado' && !c.est) c.est = 'entregado';
      // Sin dato de Nextbyn: estado de la liquidación de Chess (ENTREGADO, ENTREGA PARCIAL, NO VISITADO).
      if (!s && !c.est && c.estadoLiq) {
        if (/RECHAZ/.test(c.estadoLiq)) c.est = 'rechazado';
        else if (/ENTREGA/.test(c.estadoLiq)) c.est = 'entregado';
      }
      return c;
    });
  }

  // ---------- prioridad de pedidos pendientes (hoja PL4.2 Carga ruteo) ----------
  var NOMBRE_PRIO = { 1: 'Ganador', 2: 'Básico', 3: 'En crecimiento', 4: 'Ventas bajas' };
  function leerCSV(texto) {
    var filas = [], fila = [], campo = '', comillas = false;
    for (var i = 0; i < texto.length; i++) {
      var c = texto[i];
      if (comillas) {
        if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else comillas = false; }
        else campo += c;
      } else if (c === '"') comillas = true;
      else if (c === ',') { fila.push(campo); campo = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && texto[i + 1] === '\n') i++;
        fila.push(campo); filas.push(fila); fila = []; campo = '';
      } else campo += c;
    }
    if (campo || fila.length) { fila.push(campo); filas.push(fila); }
    return filas;
  }
  // Devuelve { codigo: { p, cluster, ventana, espera } } o lanza un error si no encuentra las columnas.
  // Ojo: Google, al exportar, deja vacío el título de las columnas numéricas (Cod. Cliente y las
  // prioridades), así que esas columnas se ubican por su posición junto a las que sí tienen título.
  function armarPrioridades(csv) {
    var filas = leerCSV(csv), h = -1;
    var norm = function (x) { return String(x || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase(); };
    for (var i = 0; i < Math.min(filas.length, 40); i++) {
      var t = filas[i].map(norm).join('|');
      if (/(^|\|)nombre(\||$)/.test(t) && /cl[uú]ster vigente/.test(t)) { h = i; break; }
    }
    if (h < 0) throw new Error('No encontré las columnas «Nombre» y «Clúster vigente» en la pestaña PL4.2 Carga ruteo.');
    var cab = filas[h].map(norm);
    function col(re) { for (var k = 0; k < cab.length; k++) if (re.test(cab[k])) return k; return -1; }
    var cNom = col(/^nombre$/), cClu = col(/cl[uú]ster vigente/), cC1 = col(/cl[uú]ster corrida 1/);
    var cCod = col(/cod\.?\s*cliente/);
    if (cCod < 0) cCod = cNom - 1;
    var cPrio = col(/prioridad.*ruteo/);
    if (cPrio < 0 && cC1 >= 0) cPrio = cC1 + 2; // Prioridad stock, Prioridad en el ruteo
    var cVen = col(/ventana/), cEsp = col(/espera/);
    if (cEsp < 0) { var cRe = col(/reintento/); if (cRe >= 0) cEsp = cRe + 1; }
    var porCluster = { ganador: 1, 'básico': 2, basico: 2, 'en crecimiento': 3, 'ventas bajas': 4 };
    var mapa = {}, n = 0;
    for (var j = h + 1; j < filas.length; j++) {
      var f = filas[j], cod = String(f[cCod] || '').trim().replace(/\.0+$/, '');
      if (!/^\d+$/.test(cod)) continue;
      var clu = String(f[cClu] || '').trim();
      var desdeCluster = porCluster[norm(clu)] || 0;
      var p = cPrio >= 0 ? parseInt(f[cPrio], 10) : NaN;
      // Si la columna de prioridad no es la esperada, manda el clúster (la prioridad sale de él).
      if (!(p >= 1 && p <= 4) || (desdeCluster && p !== desdeCluster)) p = desdeCluster;
      var esp = cEsp >= 0 ? String(f[cEsp] || '').trim().replace(/\.0+$/, '') : '';
      mapa[cod] = { p: p, cluster: clu, ventana: cVen >= 0 ? String(f[cVen] || '').trim() : '', espera: /^\d+$/.test(esp) ? esp : '' };
      n++;
    }
    if (!n) throw new Error('La pestaña PL4.2 Carga ruteo no tiene clientes con código.');
    return mapa;
  }

  // Pendientes de un camión, ordenados: prioridad del ruteo (1 primero), después mayor importe.
  function pendientesDe(pat) {
    var nbCli = (nb && nb.cli && nb.cli.p && nb.cli.p[pat]) || {};
    var dc = ch && ch.data && ch.data[pat];
    var lista;
    if (dc) lista = sinRecarga(pat, cruzar(dc, nbCli));
    else lista = Object.keys(nbCli).map(function (id) {
      var x = nbCli[id];
      return { codigo: id.indexOf('N:') ? id : '', cliente: (id.indexOf('N:') ? id + ' - ' : '') + x.nombre, domicilio: x.domicilio, est: estadoNextbyn(x.estado), leidoNextbyn: true };
    });
    var mapa = (pr && pr.mapa) || {};
    var pend = lista.filter(function (c) { return !c.est; }).map(function (c) {
      var x = mapa[c.codigo] || null;
      return Object.assign({}, c, { prio: x && x.p ? x.p : 9, plan: x });
    });
    pend.sort(function (a, b) { return a.prio - b.prio || (b.importe || 0) - (a.importe || 0) || String(a.cliente).localeCompare(b.cliente); });
    return { lista: pend, fuente: dc ? 'chess' : lista.length ? 'nextbyn' : '', confirmados: !!(nb && nb.cli && nb.cli.n) };
  }

  // Cantidad para el botón: la lista real de pendientes si ya hay detalle de clientes; si no, el contador de Nextbyn.
  function cantTxtDesc(x) {
    if (x.bultos == null && x.unidades == null) return x.cantidad + ' bultos';
    var b = +x.bultos || 0, u = +x.unidades || 0;
    return (b ? b + (b === 1 ? ' bulto' : ' bultos') : '') + (b && u ? ' y ' : '') + (u ? u + (u === 1 ? ' unidad' : ' unidades') : '') || '0';
  }
  function cantidadPendientes(e) {
    var r = pendientesDe(String(e.patente).toUpperCase());
    return r.fuente ? r.lista.length : e.pendientes;
  }

  function vistaPrioridad(pat) {
    var r = pendientesDe(pat);
    var h = '<div class="pp-cab"><b>Pedidos pendientes de ' + esc(pat) + '</b><span>Orden de visita sugerido por prioridad del ruteo; dentro de cada prioridad, primero el de mayor importe.</span></div>';
    if (!pr) h += '<p class="pp-msg">' + (errPr ? 'No se pudo leer la hoja de prioridades: ' + esc(errPr) : 'Leyendo la hoja de prioridades…') + '</p>';
    if (!r.fuente) return h + '<p class="pp-msg">Todavía no hay detalle de clientes de este camión. Tocá <b>Actualizar todo</b>.</p>';
    if (!r.lista.length) return h + '<p class="pp-msg">No quedan pedidos pendientes.</p>';
    if (r.fuente === 'chess' && !r.confirmados) h += '<p class="pp-msg">Sin estados de Nextbyn: puede incluir clientes ya entregados.</p>';
    h += '<ol class="pp-lista">' + r.lista.map(function (c) {
      var plan = c.plan;
      var nombre = String(c.cliente).replace(/^\s*\d+\s*-\s*/, '');
      return '<li class="p' + c.prio + '"><span class="pp-cli"><b>' + esc(nombre) + '</b><small>' + esc(c.codigo || '') + (c.domicilio ? ', ' + esc(c.domicilio) : '') + '</small></span>' +
        '<span class="pp-plan">' + (plan && plan.p ? '<span class="pp-tag">P' + plan.p + ' ' + esc(plan.cluster || NOMBRE_PRIO[plan.p] || '') + '</span><small>' + esc([plan.ventana, plan.espera ? 'espera máx. ' + plan.espera + ' min' : ''].filter(Boolean).join(', ')) + '</small>' : '<span class="pp-tag sin">' + (plan ? 'Sin prioridad (' + esc(plan.cluster || 'sin clúster') + ')' : 'Sin prioridad en la hoja') + '</span>') + '</span>' +
        (c.importe != null ? '<span class="pp-imp">' + plata(c.importe) + '</span>' : '') + '</li>';
    }).join('') + '</ol>';
    if (pr) h += '<p class="pp-pie">Hoja PL4.2 Carga ruteo leída a las ' + hhmm(pr.at) + '.</p>';
    return h;
  }

  // ---------- OT: entregas dentro de la ventana horaria ----------
  // Hoja de clientes (select D, F, BO, W, CA, T, U): código, razón social, "hh:mm a hh:mm; hh:mm a hh:mm",
  // comentario, descripción de sub-línea, longitud y latitud. Pago pendiente autorizado: comentario
  // con "AUTORIZADO" (no "NO AUTORIZADO") o cliente en cuenta corriente.
  // Teléfonos del cliente (columnas N "Teléfono Móvil" y M "Teléfonos"): [{ n: para marcar, t: como figura, movil }].
  // Números de 10 dígitos (característica + número): móvil → +54 9…, fijo → +54…. Otros, tal cual.
  function telefonos(movil, fijos) {
    var out = [], vistos = {};
    function agregar(txt, esMovil) {
      var s0 = String(txt == null ? '' : txt).trim();
      // Google puede mandar la columna como número: 2996540478, 2.996540478E9 o con separadores de miles.
      if (/^\d+(\.\d+)?e\+?\d+$/i.test(s0)) s0 = Number(s0).toFixed(0);
      else if (/^[\d.,\s]+$/.test(s0) && s0.replace(/\D/g, '').length >= 8 && !/\d\s{2,}\d/.test(s0)) s0 = s0.replace(/\D/g, '');
      s0.split(/[\/;,]| - |\s{2,}/).forEach(function (p) {
        var d = p.replace(/\D/g, '');
        if (d.length < 6) return;
        d = d.replace(/^54/, '').replace(/^0/, '');
        if (d.length === 12 && /^\d{2,4}15/.test(d)) { var m = /^(\d{2,4})15(\d+)$/.exec(d); if (m && (m[1] + m[2]).length === 10) { d = m[1] + m[2]; esMovil = true; } }
        if (d.length === 11 && d[0] === '9') { d = d.slice(1); esMovil = true; }
        if (vistos[d]) return;
        vistos[d] = 1;
        out.push({ n: d.length === 10 ? (esMovil ? '+549' : '+54') + d : d, t: d, movil: !!esMovil });
      });
    }
    agregar(movil, true);
    agregar(fijos, false);
    return out.slice(0, 3);
  }
  function armarVentanas(csv) {
    var filas = leerCSV(csv), mapa = {}, n = 0;
    filas.forEach(function (f) {
      var cod = String(f[0] || '').trim().replace(/\.0+$/, '');
      if (!/^\d+$/.test(cod)) return;
      var txt = String(f[2] || '').trim(), fr = [], re = /(\d{2}):(\d{2}) a (\d{2}):(\d{2})/g, m;
      while ((m = re.exec(txt))) fr.push([+m[1] * 60 + +m[2], +m[3] * 60 + +m[4]]);
      var limpio = /^\d{2}:\d{2} a \d{2}:\d{2}(; \d{2}:\d{2} a \d{2}:\d{2})*$/.test(txt);
      mapa[cod] = { f: limpio ? fr : [], nota: !limpio && txt ? txt : '', pago: pagoAutorizado(f[3], f[4]), ll: ubicacion(f[6], f[5]), tel: telefonos(f[8], f[7]), nombre: String(f[1] || '').trim() };
      n++;
    });
    if (!n) throw new Error('La hoja de ventanas horarias no tiene clientes con código.');
    // Las columnas de teléfono (M y N) llegan solo si la extensión está actualizada (1.5.0 o más).
    mapa.__conTel = filas.some(function (f) { return f.length >= 9; });
    return mapa;
  }
  // Latitud y longitud del cliente (Argentina: ambas negativas). Sin dato o en 0: null.
  function ubicacion(lat, lng) {
    var a = parseFloat(String(lat || '').replace(',', '.')), b = parseFloat(String(lng || '').replace(',', '.'));
    if (!isFinite(a) || !isFinite(b) || !a || !b) return null;
    a = -Math.abs(a); b = -Math.abs(b);
    if (a < -56 || a > -21 || b < -74 || b > -53) return null;
    return [Math.round(a * 1e6) / 1e6, Math.round(b * 1e6) / 1e6];
  }
  function pagoAutorizado(comentario, subLinea) {
    var com = String(comentario || '').toUpperCase(), sub = String(subLinea || '').toUpperCase().trim();
    if (/\bAUTORIZADO\b/.test(com) && !/\bNO\s+AUTORIZADO\b/.test(com)) return 'com';
    if (sub === 'CUENTA CORRIENTE') return 'cc';
    if (sub === 'AUTORIZADO') return 'com';
    return '';
  }
  // Columna "Pago pendiente" de la lista de clientes.
  function pillPago(c) {
    if (!vt) return '<span class="tenue">—</span>';
    var v = c.codigo ? vt.mapa[c.codigo] : null;
    if (!v) return '<span class="pill p-pe" title="El cliente no está en la hoja de clientes">Sin dato</span>';
    if (v.pago === 'cc') return '<span class="pill p-ok" title="Cliente en cuenta corriente">Autorizado</span><span class="pago-por">Cta. corriente</span>';
    if (v.pago) return '<span class="pill p-ok" title="Comentario de la hoja de clientes: AUTORIZADO">Autorizado</span>';
    return '<span class="pill p-na">No autorizado</span>';
  }
  function minDelDia(t) { var d = new Date(t); return d.getHours() * 60 + d.getMinutes(); }
  function hm(min) { return ('0' + Math.floor(min / 60)).slice(-2) + ':' + ('0' + (min % 60)).slice(-2); }
  function textoVentana(f) { return f.map(function (x) { return hm(x[0]) + ' a ' + hm(x[1]); }).join('; '); }

  // Si Nextbyn no informa la hora de entrega, se toma la hora en que este reporte vio el cambio
  // de pendiente a entregado (precisión: el intervalo de actualización). Si el cliente ya figuraba
  // entregado la primera vez que el reporte lo vio, la hora queda desconocida.
  function registrarObservaciones() {
    if (!nb || !esHoy()) return;
    var hoyS = new Date().toDateString(), obs = leerLS(CLAVE_OBS, {});
    if (obs.dia !== hoyS) obs = { dia: hoyS, c: {} };
    var t = nb.at || Date.now();
    Object.keys((nb.cli && nb.cli.p) || {}).forEach(function (pat) {
      var P = nb.cli.p[pat];
      Object.keys(P).forEach(function (id) {
        var k = pat + '|' + id, o = obs.c[k] || {}, est = estadoNextbyn(P[id].estado);
        if (!est) o.pend = t;
        else if (!o.ent && o.pend) o.ent = t;
        else if (!o.ent && !o.pend) o.antes = 1;
        obs.c[k] = o;
      });
    });
    guardarLS(CLAVE_OBS, obs);
  }
  function horaEntrega(pat, c) {
    if (modoApp()) return c.est && c.horaNb ? { t: c.horaNb, fuente: 'app' } : null; // hora en que el chofer marcó la visita
    if (c.horaChess) return { t: c.horaChess, fuente: 'chess', prox: c.proximidad };
    if (c.horaNb) return { t: c.horaNb, fuente: 'nextbyn' };
    var obs = leerLS(CLAVE_OBS, {});
    var o = obs.dia === new Date().toDateString() && obs.c && obs.c[pat + '|' + (c.codigo || '')];
    if (o && o.ent) return { t: o.ent, fuente: 'reporte' };
    return null;
  }

  // Evalúa un cliente. st: ok (a tiempo), fuera, sinhora, vencido, pend, rech.
  function evaluarOT(pat, c, ahora) {
    var v = vt && vt.mapa && c.codigo ? vt.mapa[c.codigo] : null;
    var f = v ? v.f : [], r = { f: f, nota: v ? v.nota : '', sinVentana: !f.length };
    var entregado = c.est === 'entregado' || c.est === 'parcial';
    if (c.est === 'rechazado') { r.st = 'rech'; r.dev = clienteDevolucion(c); return r; }
    if (entregado) {
      if (r.sinVentana) { r.st = 'ok'; r.h = horaEntrega(pat, c); return r; }
      r.h = horaEntrega(pat, c);
      if (!r.h) { r.st = 'sinhora'; return r; }
      var m = minDelDia(r.h.t);
      r.st = f.some(function (x) { return m >= x[0] && m <= x[1]; }) ? 'ok' : 'fuera';
      r.temprano = r.st === 'fuera' && m < f[0][0];
      return r;
    }
    var am = minDelDia(ahora);
    r.st = !r.sinVentana && am > f[f.length - 1][1] ? 'vencido' : 'pend';
    var p = proyeccion(pat, ahora).porCli[claveCli(c)];
    if (p) { r.eta = p.eta; r.riesgo = p.riesgo; r.pos = p.pos; r.minCli = p.m; }
    return r;
  }

  // ---------- proyección: clientes en riesgo de llegar fuera de ventana ----------
  // Orden de visita: secuencia de Nextbyn. Tiempo por cliente: promedio de las últimas entregas
  // de hoy (si hay al menos 3 con hora); si no, el ritmo del camión desde que salió.
  var cacheProy = {};
  function claveCli(c) { return c.codigo || c.cliente; }
  // Llegada estimada a cada pendiente, en el orden de la secuencia (ruta óptima de la app u hoja de ruta):
  // se parte de la última visita (o del cliente con check-in abierto, o del CD si todavía no visitó a nadie)
  // y se suma el manejo entre clientes (línea recta × 1,3 a 25 km/h) más la demora de cada cliente
  // (fijada a mano, la de su historial de check-in o la general).
  function proyeccion(pat, ahora) {
    var dv = window.LTChoferes && LTChoferes.demVersion ? LTChoferes.demVersion() : 0;
    var k = pat + '|' + (nb && nb.at) + '|' + (ch && ch.at) + '|' + (vt && vt.at) + '|' + Math.floor(ahora / 6e4) + '|' + dv + '|' + cfg.demora + '|' + cfg.cdLL + '|' + osrm.ok;
    if (cacheProy[k]) return cacheProy[k];
    var lista = listaClientes(pat), res = { porCli: {}, riesgo: 0, justo: 0, m: null };
    pedirMatriz(puntosCamion(pat));
    var llDe = llPara;
    // Punto de partida: la última visita con hora.
    var ult = null;
    lista.forEach(function (c) { if (!c.est) return; var h = horaEntrega(pat, c); if (h && h.t && (!ult || h.t > ult.t)) ult = { t: +new Date(h.t), ll: llDe(c) }; });
    var t, pos;
    if (ult) { t = Math.max(ahora.getTime(), ult.t); pos = ult.ll || cfg.cdLL; }
    else {
      var cam = nb && nb.cams.filter(function (x) { return String(x.patente).toUpperCase() === pat; })[0];
      var ini = cam && cam.inicio ? new Date(cam.inicio) : null;
      if (!ini || ini.getHours() < 4) ini = aHora(ahora, ventanaApertura(ahora)[0]);
      t = Math.max(ahora.getTime(), ini.getTime()); pos = cfg.cdLL;
    }
    var pend = lista.filter(function (c) { return !c.est; });
    pend.sort(function (a, b) {
      if (a.enCliente || b.enCliente) return (b.enCliente ? 1 : 0) - (a.enCliente ? 1 : 0); // el que tiene check-in va primero
      var sa = a.seq == null ? 1e9 : a.seq, sb = b.seq == null ? 1e9 : b.seq;
      return sa - sb || String(a.cliente).localeCompare(b.cliente);
    });
    var sumaDem = 0, nPar = 0;
    pend = conParadas(pat, pend, true);
    pend.forEach(function (c, i) {
      var ll = llDe(c), dem = demoraPlan(c.codigo).min, eta;
      if (c.parada) { if (pos && ll) t += minManejo(pos, ll) * 6e4; t += dem * 6e4; if (ll) pos = ll; nPar++; return; }
      i -= nPar;
      if (c.enCliente) { eta = c.enCliente; t = Math.max(ahora.getTime(), c.enCliente + dem * 6e4); }
      else {
        if (pos && ll) t += minManejo(pos, ll) * 6e4;
        eta = t;
        t += dem * 6e4;
      }
      if (ll) pos = ll;
      sumaDem += dem;
      var v = vt && vt.mapa && c.codigo ? vt.mapa[c.codigo] : null, f = v ? v.f : [];
      var dias = Math.floor((new Date(eta).setHours(0, 0, 0, 0) - new Date(ahora).setHours(0, 0, 0, 0)) / 864e5);
      var em = minDelDia(eta) + dias * 1440, riesgo = 'sin';
      if (f.length && minDelDia(ahora) > f[f.length - 1][1]) riesgo = 'vencido'; // ya se perdió: no cuenta como riesgo
      else if (f.length) {
        var dentro = f.filter(function (x) { return em >= x[0] && em <= x[1]; })[0];
        if (dentro) riesgo = dentro[1] - em < dem ? 'justo' : 'ok';
        else if (f.some(function (x) { return x[0] > em; })) riesgo = 'antes';
        else riesgo = 'riesgo';
      }
      if (riesgo === 'riesgo') res.riesgo++;
      if (riesgo === 'justo') res.justo++;
      res.porCli[claveCli(c)] = { eta: eta, riesgo: riesgo, pos: i + 1, m: dem, enCliente: !!c.enCliente };
    });
    res.m = pend.length - nPar ? sumaDem / (pend.length - nPar) : +cfg.demora || 10;
    res.fin = pend.length ? new Date(t + (pos && cfg.cdLL ? minManejo(pos, cfg.cdLL) * 6e4 : 0)) : null;
    if (Object.keys(cacheProy).length > 200) cacheProy = {};
    cacheProy[k] = res;
    return res;
  }
  // OT del camión: entregados dentro de la ventana sobre el total de pedidos del día.
  function otDeCamion(pat, ahora) {
    var lista = listaClientes(pat);
    var r = { total: lista.length, ok: 0, fuera: 0, vencido: 0, sinhora: 0, rech: 0, pend: 0 };
    lista.forEach(function (c) { r[evaluarOT(pat, c, ahora).st]++; });
    // OT en vivo: a tiempo sobre visitados con resultado conocido (a tiempo, fuera de ventana, rechazado).
    r.visitados = r.ok + r.fuera + r.rech;
    return r;
  }
  function listaClientes(pat) {
    return sinRecarga(pat, listaClientes0(pat));
  }
  // Los clientes que el modulador pasó a la recarga del camión ({PAT}-REC) salen de su ruta original
  // (Chess los sigue teniendo en la planilla del camión).
  function sinRecarga(pat, l) {
    var rec = window.LTChoferes && LTChoferes.enRecarga ? LTChoferes.enRecarga(pat) : null;
    return rec ? l.filter(function (c) { return !(c.codigo && rec[c.codigo]); }) : l;
  }
  function listaClientes0(pat) {
    var nbCli = (nb && nb.cli && nb.cli.p && nb.cli.p[pat]) || {};
    var dc = ch && ch.data && ch.data[pat];
    if (dc) return cruzar(dc, nbCli).concat(pendientesCh(pat, dc, nbCli));
    return Object.keys(nbCli).map(function (id) {
      var x = nbCli[id];
      return { codigo: id.indexOf('N:') ? id : '', cliente: (id.indexOf('N:') ? id + ' - ' : '') + x.nombre, domicilio: x.domicilio, nbEstado: x.estado, motivos: x.motivo ? [x.motivo] : [], horaNb: x.hora || null, seq: x.seq != null ? x.seq : null, n: x.n != null ? x.n : null, demora: x.demora != null ? x.demora : null, enCliente: x.enCliente || null, aviso: x.aviso || null, patAuto: x.patAuto || null, optPos: x.optPos || null, nc: x.nc || null, leidoNextbyn: true, est: estadoNextbyn(x.estado), pendOrigen: x.pend || null };
    });
  }
  // Pendientes de días anteriores que el Tablero sumó a la ruta del camión: no están en la planilla de
  // Chess de hoy, así que se arman con lo que se publicó en la hoja de ruta (facturas, importe, bultos).
  function pendientesCh(pat, dc, nbCli) {
    var pc = window.LTChoferes && LTChoferes.pendClientes ? LTChoferes.pendClientes(pat) : {}, ya = {};
    dc.clientes.forEach(function (c) { var k = (/^\s*(\d+)/.exec(c.cliente) || [])[1]; if (k) ya[k] = 1; });
    var l = Object.keys(pc).filter(function (k) { return !ya[k]; }).map(function (k) {
      var x = pc[k], items = [];
      (x.facturas || []).forEach(function (f) { (f.items || []).forEach(function (it) { items.push({ articulo: it.sku, bultos: it.bultos, importe: it.importe }); }); });
      return { cliente: k + ' - ' + (x.nombre || ''), domicilio: x.domicilio || '', localidad: x.localidad || '', comprobantes: (x.facturas || []).map(function (f) { return f.nro; }),
        importe: +x.importe || 0, bultos: items.reduce(function (a, it) { return a + (+it.bultos || 0); }, 0), cajones: +x.cajones || 0, items: items, motivos: [] };
    });
    return cruzar({ clientes: l }, nbCli).map(function (c) { c.pendOrigen = pc[c.codigo].pend; return c; });
  }
  // ---------- clic derecho: el modulador carga Entregado / No se entregó ----------
  function attrMarca(pat, c) {
    var cod = c.codigo || (/^\s*(\d+)/.exec(c.cliente || '') || [])[1];
    return cod && !conTodoElDetalle ? ' data-mc="' + esc(pat + '|' + cod) + '" title="Clic derecho: marcar entregado o no entregado"' : '';
  }
  var menuMc = null;
  function cerrarMenuMc() { if (menuMc) { menuMc.remove(); menuMc = null; } }
  function horaMc(t) { var d = new Date(+t); return isNaN(d) ? '' : ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  document.addEventListener('contextmenu', function (ev) {
    var tr = ev.target.closest && ev.target.closest('tr[data-mc]'), L = window.LTChoferes;
    if (!tr || !L || !L.puedeMarcar) return;
    var x = tr.getAttribute('data-mc').split('|'), pat = x[0], cod = x[1];
    if (!L.puedeMarcar(pat)) return;
    ev.preventDefault(); cerrarMenuMc();
    var v = L.visitaDe(pat, cod), nom = (tr.querySelector('b') || {}).textContent || cod;
    var est = v ? (v.estado === 'entregado' ? 'Entregado' : v.estado === 'parcial' ? 'Entrega parcial' : v.estado === 'modulado' ? 'No se entregó' + (v.motivo ? ' (' + v.motivo + ')' : '') : v.estado) : '';
    menuMc = document.createElement('div'); menuMc.className = 'menu-mc';
    menuMc.innerHTML = '<div class="mc-cab"><b>' + esc(nom) + '</b><small>' + esc(pat) + (v ? ' · ' + esc(est) + ' ' + horaMc(v.tLocal) + (v.porTablero ? ' (Tablero: ' + esc(v.porTablero) + ')' : ' (chofer)') : ' · sin visita') + '</small></div>' +
      '<button type="button" data-mc-a="entregado">✓ Entregado</button>' +
      '<div class="mc-sub"><span>✕ No se entregó</span>' + L.motivosNo.map(function (m) { return '<button type="button" data-mc-a="modulado" data-mc-m="' + esc(m) + '">' + esc(m) + '</button>'; }).join('') + '</div>' +
      (v && v.porTablero ? '<button type="button" data-mc-a="quitar" class="mc-quitar">Quitar la marca del Tablero</button>' : '');
    document.body.appendChild(menuMc);
    var w = menuMc.offsetWidth, hgt = menuMc.offsetHeight;
    menuMc.style.left = Math.min(ev.clientX, window.innerWidth - w - 8) + 'px';
    menuMc.style.top = Math.min(ev.clientY, window.innerHeight - hgt - 8) + 'px';
    menuMc.onclick = function (e2) {
      var b = e2.target.closest('[data-mc-a]'); if (!b) return;
      e2.stopPropagation();
      var a = b.getAttribute('data-mc-a'), m = b.getAttribute('data-mc-m'), nota = null;
      if (v && !v.porTablero && !confirm('El chofer ya cargó "' + est + '" para ' + nom + '. ¿Lo reemplazás?')) return;
      if (a === 'quitar') { cerrarMenuMc(); L.quitarMarca(pat, cod); return; }
      if (m === 'Otro') { nota = prompt('Motivo por el que no se entregó a ' + nom + ':', ''); if (nota === null) return; }
      cerrarMenuMc();
      L.marcarVisita(pat, cod, a, m, nota);
    };
  });
  document.addEventListener('click', function (ev) { if (menuMc && !menuMc.contains(ev.target)) cerrarMenuMc(); }, true);
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') cerrarMenuMc(); });
  window.addEventListener('wheel', function (ev) { if (menuMc && !menuMc.contains(ev.target)) cerrarMenuMc(); }, { passive: true });

  // Cartel "Pendiente dd/mm" del cliente y, para el modulador, el botón para descartarlo.
  function chipPend(pat, c) {
    var o = c.pendOrigen;
    if (!o) return '';
    var f = typeof o === 'string' ? o.split('-').reverse().slice(0, 2).join('/') : '';
    var puede = !conTodoElDetalle && !c.est && window.LTChoferes && LTChoferes.puedeDescartarPend && LTChoferes.puedeDescartarPend();
    return ' <span class="chip-pend" title="Quedó sin visita en el reparto' + (f ? ' del ' + f : '') + ' y volvió hoy en esta ruta">Pendiente' + (f ? ' ' + f : '') + '</span>' +
      (puede ? ' <button type="button" class="pend-desc" data-pend-desc="' + esc(pat + '|' + c.codigo) + '" title="Saca este cliente del reparto de hoy y no se vuelve a traer (por ejemplo, si fue un error por falta de información)">Descartar</button>' : '');
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-mover]');
    if (!b || !window.LTChoferes) return;
    ev.stopPropagation(); ev.preventDefault();
    var x = b.getAttribute('data-mover').split('|');
    LTChoferes.fijarOrden(x[0], x[1], +x[2] || null);
  }, true);
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-desarmar]');
    if (!b || !window.LTChoferes) return;
    ev.stopPropagation(); ev.preventDefault();
    b.disabled = true;
    LTChoferes.desarmarRecarga(b.getAttribute('data-desarmar')).then(function (ok) { if (!ok) b.disabled = false; });
  }, true);
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-pend-desc]');
    if (!b || !window.LTChoferes) return;
    ev.stopPropagation(); ev.preventDefault();
    var x = b.getAttribute('data-pend-desc').split('|');
    b.disabled = true;
    LTChoferes.descartarPendCli(x[0], x[1]).then(function (ok) { if (!ok) b.disabled = false; });
  }, true);
  function pct(a, b) { return b ? Math.round((a / b) * 100) + '%' : '—'; }

  // Mini línea del día de un cliente: ventana(s) sombreada(s) y la hora de entrega.
  var TXT_OT = { ok: 'A tiempo', fuera: 'Fuera de ventana', sinhora: 'Sin hora de entrega', vencido: 'Ventana vencida', pend: 'Pendiente', rech: 'Rechazado' };
  function lineaCliente(r, E, ahora) {
    var h = '<div class="ot-linea" title="' + esc(tituloOT(r)) + '"><div class="carril"></div>';
    r.f.forEach(function (x) {
      var a = aHora(ahora, hm(x[0])), b = aHora(ahora, hm(x[1]));
      h += '<div class="ot-ven" style="left:' + E.x(a) + '%;width:' + Math.max(0.8, E.x(b) - E.x(a)) + '%"></div>';
    });
    if (r.h) h += '<div class="ot-pto ' + r.st + '" style="left:' + E.x(r.h.t) + '%"></div>';
    if (r.eta && r.st === 'pend') h += '<div class="ot-eta ' + r.riesgo + '" style="left:' + E.x(r.eta) + '%"></div>';
    h += '<div class="ahora" style="left:' + E.x(ahora) + '%"></div></div>';
    var sub = r.f.length ? textoVentana(r.f) : 'Sin ventana';
    if (r.h) sub += (r.h.fuente === 'reporte' ? ', visto entregado ' : ', entregó ') + hhmm(r.h.t);
    if (r.eta && r.st === 'pend') {
      var cierre = r.f.length ? hm(r.f[r.f.length - 1][1]) : '';
      return h + '<span class="ot-txt pend ' + r.riesgo + '"><b>' + TXT_RIESGO[r.riesgo] + '</b> ' + esc(sub) + ', llega ~' + hhmm(r.eta) +
        (r.riesgo === 'riesgo' ? ' (cierra ' + cierre + ')' : '') + '</span>';
    }
    return h + '<span class="ot-txt ' + r.st + '"><b>' + (r.dev ? 'Devolución' : TXT_OT[r.st]) + (r.temprano ? ' (antes)' : '') + '</b> ' + esc(sub) + '</span>';
  }
  var TXT_RIESGO = { riesgo: 'En riesgo', justo: 'Justo', antes: 'Llega antes', ok: 'Pendiente', sin: 'Pendiente' };
  function tituloOT(r) {
    var t = (r.eta && r.st === 'pend' ? TXT_RIESGO[r.riesgo] + '. Llegada estimada ' + hhmm(r.eta) + ' (' + r.pos + '.º en la secuencia; demora de este cliente ' + fmtMin(r.minCli) + ', manejo en camión por calle)' : TXT_OT[r.st]) + '. Ventana: ' + (r.f.length ? textoVentana(r.f) : 'sin ventana (el OT se da por cumplido)');
    if (r.h) t += '. Entrega: ' + hhmm(r.h.t) + (r.h.fuente === 'reporte' ? ' (hora en que el reporte vio el cambio)' : r.h.fuente === 'chess' ? ' (liquidación de Chess' + (r.h.prox ? ', a ' + Math.round(r.h.prox) + ' m del cliente' : '') + ')' : r.h.fuente === 'app' ? ' (marcada por el chofer en la app)' : ' (Nextbyn)');
    if (r.st === 'sinhora') t += '. Ni la liquidación de Chess ni Nextbyn informan la hora de esta entrega.';
    return t;
  }
  function resumenRiesgo(pat, ahora) {
    var p = proyeccion(pat, ahora);
    if (!p || (!p.riesgo && !p.justo && !Object.keys(p.porCli).length)) return '';
    var fuente = nb && nb.fuente === 'app' ? 'orden de la hoja de ruta publicada para la app' : nb && nb.cli && nb.cli.colSeq ? 'columna ' + nb.cli.colSeq + ' de Nextbyn' : 'orden de la lista de Clientes de Nextbyn';
    return '<span class="ot-res" title="' + esc('Secuencia: ' + fuente + '. Llegadas: desde la última visita, manejo entre clientes en camión por calle (OSRM × 1,25) más la demora de cada cliente (promedio ' + fmtMin(p.m) + ').') + '">En riesgo <b>' + p.riesgo + '</b> <small>' + (p.justo ? p.justo + ' justos, ' : '') + 'demora prom. ' + fmtMin(p.m) + (p.fin ? ' · vuelve al CD ~' + hhmm(p.fin) : '') + '</small></span>';
  }
  // ---------- ruta óptima de la app: orden de los pendientes y cumplimiento ----------
  function optDe(pat) {
    var cam = nb && nb.cams && nb.cams.filter(function (x) { return String(x.patente).toUpperCase() === pat; })[0];
    return cam && cam.optimo ? cam.optimo : null;
  }
  function chipAviso(c) {
    var au = c.codigo && c.patAuto && window.LTChoferes && LTChoferes.avisoAutoCliente ? LTChoferes.avisoAutoCliente(c.patAuto, c.codigo) : null;
    return (au ? '<span class="av-chip auto" title="' + esc('Recibió la notificación automática a las ' + hhmm(au.t) + ' (activó AVISAME)') + '">🔔 Aviso automático ' + hhmm(au.t) + '</span>' : '') + (c.aviso ? '<span class="av-chip" title="' + esc('El chofer avisó por WhatsApp a las ' + hhmm(c.aviso.t) + ' que llegaba a las ' + c.aviso.hora + (c.aviso.veces > 1 ? ' (' + c.aviso.veces + ' avisos)' : '')) + '">Avisado ' + hhmm(c.aviso.t) + '</span>' : '');
  }
  function resumenAvisos(lista) {
    if (!modoApp()) return '';
    var av = lista.filter(function (c) { return c.aviso; }), vis = lista.filter(function (c) { return c.est; }), visAv = vis.filter(function (c) { return c.aviso; });
    return '<span class="ot-res" title="Avisos de próximo cliente enviados por WhatsApp desde la app (el chofer abre el mensaje y lo envía)">Avisos WhatsApp <b>' + av.length + '</b> <small>' +
      (vis.length ? visAv.length + ' de ' + vis.length + ' visitados fueron avisados' : 'de ' + lista.length + ' clientes') + '</small></span>';
  }
  function posOptimo(c, pat) {
    if (c.est) return '';
    var L = window.LTChoferes, fijo = L && L.ordenFijo && c.codigo ? L.ordenFijo(pat, c.codigo) : null;
    var puede = !conTodoElDetalle && c.codigo && L && L.puedeDescartarPend && L.puedeDescartarPend() && L.fijarOrden;
    var h = c.optPos ? (fijo ? '<span class="opt-pos opt-fijo" title="El modulador fijó el lugar de este cliente en la ruta">' + c.optPos + '.º · orden fijado</span>' : '<span class="opt-pos" title="Orden en la ruta óptima que calculó la app">' + c.optPos + '.º en ruta óptima</span>') : '';
    if (puede) h += ' <button type="button" class="opt-mover" data-mover="' + esc(pat + '|' + c.codigo + '|' + (c.optPos || '')) + '" title="Fijar en qué lugar de la ruta va este cliente (prioridad especial)">' + (fijo ? 'Cambiar orden' : 'Mover') + '</button>';
    return h;
  }
  // ---------- demora en el cliente (check-in de la app → estado de la visita) ----------
  function fmtMin(m) { return (Math.round(m * 10) / 10).toFixed(1).replace('.', ',').replace(',0', '') + ' min'; }
  // Demora que usa el horario proyectado para un cliente: manual > historial de check-in > general.
  function demoraPlan(cod) {
    var d = cod && window.LTChoferes && LTChoferes.demoraCliente ? LTChoferes.demoraCliente(cod) : null;
    return d ? d : { min: Math.max(0, +cfg.demora || 0), fuente: 'general', n: 0 };
  }
  function lineaPlanDemora(c) {
    if (!modoApp() || !c.codigo) return '';
    var d = demoraPlan(c.codigo), edita = window.LTChoferes && LTChoferes.puedeEditarDemora && LTChoferes.puedeEditarDemora();
    var t = d.fuente === 'manual' ? 'fijada ' + fmtMin(d.min) : d.fuente === 'historial' ? 'estimada ' + fmtMin(d.min) : 'general ' + fmtMin(d.min);
    var tit = d.fuente === 'manual' ? 'Demora fijada a mano' + (d.por ? ' por ' + d.por : '') + (d.hist != null ? '. Según su historial sería ' + fmtMin(d.hist) + ' (' + d.n + ' visitas).' : '.')
      : d.fuente === 'historial' ? 'Promedio de las últimas ' + d.n + ' visitas con check-in (sin la más larga ni la más corta si hay 5 o más).'
      : 'Todavía no hay visitas con check-in: se usa la demora general de arriba.';
    return '<span class="dem-plan ' + d.fuente + '" title="' + esc(tit) + '">' + t + (d.fuente === 'historial' ? ' · ' + d.n + (d.n === 1 ? ' visita' : ' visitas') : '') +
      (edita ? ' <button type="button" class="dem-edit" data-dem="' + esc(c.codigo) + '" data-nom="' + esc(String(c.cliente).replace(/^\s*\d+\s*-\s*/, '')) + '" data-min="' + (Math.round(d.min * 10) / 10) + '" data-man="' + (d.fuente === 'manual' ? 1 : 0) + '" aria-label="Cambiar la demora de este cliente">✎</button>' : '') + '</span>';
  }
  function celdaDemora(c) { return celdaDemoraHoy(c) + lineaPlanDemora(c); }
  function celdaDemoraHoy(c) {
    if (c.enCliente) return '<span class="dem en" data-ci="' + c.enCliente + '" title="Check-in a las ' + hhmm(c.enCliente) + '">En el cliente <b>' + fmtMin((Date.now() - c.enCliente) / 6e4) + '</b></span>';
    if (c.demora == null) return '<span class="dem nada" title="Sin check-in en la app">—</span>';
    var lim = +cfg.demora || 10;
    return '<span class="dem ' + (c.demora > lim * 1.5 ? 'mal' : c.demora > lim ? 'medio' : 'bien') + '">' + fmtMin(c.demora) + '</span>';
  }
  function demoraProm(lista) {
    var d = lista.filter(function (c) { return c.demora != null; }).map(function (c) { return c.demora; });
    return { n: d.length, prom: d.length ? d.reduce(function (a, b) { return a + b; }, 0) / d.length : null };
  }
  function resumenDemora(lista) {
    if (!modoApp()) return '';
    var d = demoraProm(lista), lim = +cfg.demora || 10, en = lista.filter(function (c) { return c.enCliente; })[0];
    return '<span class="ot-res dem-res" title="Demora por cliente: la configurada arriba (la usa el horario proyectado). Demora actual: promedio real entre el check-in y el estado de la visita en la app.">' +
      'Demora por cliente <b>' + fmtMin(lim) + '</b> · actual <b class="' + (d.prom == null ? '' : d.prom > lim * 1.5 ? 'mal' : d.prom > lim ? 'medio' : 'bien') + '">' + (d.prom == null ? '—' : fmtMin(d.prom)) + '</b>' +
      ' <small>' + (d.n ? d.n + (d.n === 1 ? ' visita' : ' visitas') + ' con check-in' : 'sin check-in todavía') + (en ? ' · ahora en ' + esc(String(en.cliente).replace(/^\s*\d+\s*-\s*/, '')) : '') + '</small></span>';
  }
  function demoraFlota() {
    var t = 0, n = 0;
    ((nb && nb.cams) || []).forEach(function (cam) {
      var d = demoraProm(listaClientes(String(cam.patente).toUpperCase()));
      if (d.n) { t += d.prom * d.n; n += d.n; }
    });
    return { n: n, prom: n ? t / n : null };
  }
  setInterval(function () {
    Array.prototype.forEach.call(document.querySelectorAll('.dem.en'), function (el) { el.querySelector('b').textContent = fmtMin((Date.now() - +el.getAttribute('data-ci')) / 6e4); });
  }, 15000);
  function nivelCump(o) { return !o.n ? '' : o.ok / o.n >= 0.85 ? 'bien' : o.ok / o.n >= 0.65 ? 'medio' : 'mal'; }
  function resumenOptimo(pat) {
    if (!modoApp()) return '';
    var o = optDe(pat);
    if (!o) return '<span class="ot-res opt-res" title="El chofer todavía no calculó la ruta óptima en la app">Ruta óptima <small>sin calcular</small></span>';
    var c = o.cump;
    return '<span class="ot-res opt-res ' + nivelCump(c) + '" title="Visitas hechas en el orden de la ruta óptima, desde que se calculó. Saltear un cliente cuenta una vez.' + (c.fuera.length ? ' Fuera de orden: ' + esc(c.fuera.join(', ')) : '') + '">' +
      'Cumplimiento ruta óptima <b>' + pct(c.ok, c.n) + '</b> <small>' + c.ok + ' de ' + c.n + ' visitas en orden · calculada ' + hhmm(o.at) + (o.planes > 1 ? ' (' + o.planes + ' veces)' : '') +
      (o.km != null ? ' · ' + String(o.km).replace('.', ',') + ' km' : '') + '</small></span>';
  }
  function cumplimientoFlota() {
    var r = { ok: 0, n: 0, cam: 0, con: 0 };
    ((nb && nb.cams) || []).forEach(function (x) { r.cam++; if (x.optimo) { r.con++; r.ok += x.optimo.cump.ok; r.n += x.optimo.cump.n; } });
    return r;
  }
  function resumenOT(o) {
    return '<span class="ot-res" title="OT en vivo: a tiempo sobre clientes ya visitados (entregados o rechazados; no cuenta los entregados sin hora)">OT en vivo <b>' + pct(o.ok, o.visitados) + '</b> <small>' + o.ok + ' de ' + o.visitados + ' visitados</small></span>' +
      '<span class="ot-res">OT del día <b>' + pct(o.ok, o.total) + '</b> <small>' + o.ok + ' de ' + o.total + ' a tiempo' +
      (o.fuera ? ', ' + o.fuera + ' fuera de ventana' : '') + (o.vencido ? ', ' + o.vencido + ' con ventana vencida' : '') +
      (o.sinhora ? ', ' + o.sinhora + ' sin hora' : '') + '</small></span>';
  }

  // Rechazos primero, después pendientes (en la secuencia de Nextbyn) y al final los entregados en el orden en que se entregaron.
  function ordenarClientes(pat, lista, ahora) {
    lista.forEach(function (c) { var h = horaEntrega(pat, c); c._t = h ? h.t : Infinity; });
    lista.sort(function (a, b) {
      var sa = a.seq == null ? 1e9 : a.seq, sb = b.seq == null ? 1e9 : b.seq;
      return orden(a) - orden(b) || (orden(a) === 2 ? a._t - b._t : 0) || (orden(a) === 1 ? sa - sb : 0) || String(a.cliente).localeCompare(b.cliente);
    });
  }

  // Con la app como fuente del estado, los motivos de rechazo de Chess solo se muestran si en la app el
  // cliente también figura rechazado (Chess a veces marca RECHAZADO las líneas de un pedido con descuento o NC).
  function motivosVisibles(c) {
    var m = c.motivos || [];
    if (!modoApp()) return m;
    if (c.est === 'rechazado' || c.est === 'parcial') return m;
    return [];
  }
  // Lo que cargó la app para este cliente: descuentos (con su estado y monto) y facturas rechazadas en una entrega parcial.
  function detalleApp(pat, c) {
    if (!modoApp() || !window.LTChoferes || !LTChoferes.detalleCliente || !c.codigo) return '';
    var d = LTChoferes.detalleCliente(pat, c.codigo), h = '';
    if (d.visita && d.visita.rechazadas && d.visita.rechazadas.length) h += '<div class="rech-res parcial"><b>Entrega parcial en la app</b> Facturas rechazadas: ' + esc(d.visita.rechazadas.join(', ')) + (d.visita.importeRech ? ' (' + plata(d.visita.importeRech) + ')' : '') + (d.visita.nota ? '. Motivo: ' + esc(d.visita.nota) : '') + '</div>';
    if (d.descuentos.length) h += '<div class="app-desc"><b>Descuentos pedidos en la app</b><ul>' + d.descuentos.map(function (x) {
      var its = x.items && x.items.length ? x.items : x.sku ? [{ sku: x.sku, cantidad: x.cantidad }] : [];
      return '<li><span class="pill ' + (x.estado === 'aprobado' ? 'p-ok' : x.estado === 'rechazado' ? 'p-re' : 'p-pe') + '">' + ({ pendiente: 'Pendiente', aprobado: 'Aprobado', rechazado: 'Rechazado' }[x.estado] || x.estado) + '</span> ' +
        esc(x.motivo || '') + ' · ' + esc(x.factura || '') + (its.length ? ' · ' + esc(its.map(function (i) { return (i.sku || '') + (i.desc ? ' - ' + i.desc : '') + (i.cantidad != null || i.bultos != null ? ' (' + cantTxtDesc(i) + ')' : ''); }).join(', ')) : '') +
        (x.monto != null ? ' · <b>' + plata(x.monto) + '</b>' : '') + '</li>';
    }).join('') + '</ul></div>';
    return h;
  }
  // Productos del cliente: si hubo rechazo, primero un resumen (total o parcial) y los SKU rechazados.
  function detalleProductos(c) {
    var items = c.items || [], rech = items.filter(function (it) { return it.rechazado; }), ent = items.filter(function (it) { return !it.rechazado; });
    // En modo app, si el chofer lo marcó entregado, el "rechazo" de Chess no se presenta como rechazo.
    if (rech.length && modoApp() && c.est !== 'rechazado' && c.est !== 'parcial') {
      var chessMot = (c.motivos || []).filter(function (m) { return !/^App: /.test(m); });
      return '<p class="h-nota">En Chess ' + rech.length + ' de ' + items.length + ' SKU figuran como rechazados' + (chessMot.length ? ' (motivo: ' + esc(chessMot.join(', ')) + ')' : '') +
        ', pero en la app el chofer lo marcó ' + (c.est === 'entregado' ? '<b>entregado</b>' : 'sin rechazo') + '. Suele pasar cuando se carga en Chess una nota de crédito o un descuento sobre el pedido; el estado que vale es el de la app.</p>' +
        '<table class="skus"><tbody>' + items.map(function (it) { return '<tr><td>' + esc(it.articulo) + (it.ret ? ' <span class="pill p-pe">RET</span>' : '') + '</td><td class="n">' + num(it.bultos) + ' bultos</td><td class="n">' + plata(it.importe) + '</td></tr>'; }).join('') + '</tbody></table>';
    }
    var dev = rech.length > 0 && rech.every(esDevolucion), mixto = !dev && rech.some(esDevolucion);
    var suma = function (l, k) { return l.reduce(function (a, it) { return a + (+it[k] || 0); }, 0); };
    var fila = function (it) {
      return '<tr' + (it.rechazado ? ' class="sku-rech"' : '') + '><td>' + esc(it.articulo) + (it.ret ? ' <span class="pill p-pe">RET</span>' : '') +
        (mixto && esDevolucion(it) ? ' <span class="pill p-pe">Devolución</span>' : '') +
        '</td><td class="n">' + num(it.bultos) + ' bultos</td><td class="n">' + plata(it.importe) + '</td></tr>';
    };
    var h = '';
    if (rech.length) {
      var total = !ent.length;
      var bR = suma(rech, 'bultos'), bT = suma(items, 'bultos');
      var titulo = dev ? (total ? 'Devolución total' : 'Devolución parcial') : (total ? 'Rechazo total' : 'Rechazo parcial');
      h += '<div class="rech-res ' + (total ? 'total' : 'parcial') + '"><b>' + titulo + '</b> ' +
        rech.length + ' de ' + items.length + ' SKU, ' + num(bR) + ' de ' + num(bT) + ' bultos (' + (bT ? Math.round((bR / bT) * 100) : 0) + '%), ' +
        plata(suma(rech, 'importe')) + ' de ' + plata(suma(items, 'importe')) +
        (c.motivos && c.motivos.length ? '. Motivo: ' + esc(c.motivos.join(', ')) : '') +
        (mixto ? '. Incluye ' + rech.filter(esDevolucion).length + ' SKU de devolución.' : '') + '</div>';
      if (!rech.some(function (it) { return it.usuario; })) h += '<p class="h-nota" title="' + esc('Columnas del reporte de Chess: ' + ((ch && ch.camposRep) || 'sin datos')) + '">Chess no informa el usuario emisor de este rechazo, así que no se puede distinguir si es devolución.</p>';
      h += '<table class="skus"><tbody><tr class="sub"><td colspan="3">' + (dev ? 'SKU devueltos' : 'SKU rechazados') + ' (' + rech.length + ')</td></tr>' + rech.map(fila).join('');
      if (ent.length) h += '<tr class="sub"><td colspan="3">SKU entregados (' + ent.length + ')</td></tr>' + ent.map(fila).join('');
      return h + '</tbody></table>';
    }
    var aviso = c.est === 'rechazado' || c.est === 'parcial' ? '<div class="rech-res parcial"><b>' + (c.est === 'rechazado' ? 'Rechazo total' : 'Rechazo parcial') + ' según Nextbyn</b> Chess todavía no tiene cargado qué SKU se rechazaron.</div>' : '';
    return aviso + '<table class="skus"><tbody>' + items.map(fila).join('') + '</tbody></table>';
  }

  function notaVentana(r) { return r.nota ? '<span class="ot-nota" title="Sin ventana horaria: el OT se da por cumplido">⚠ ' + esc(r.nota) + '</span>' : ''; }
  function avisoOT() {
    if (!vt) return '<span class="ot-aviso">' + (errVt ? 'No se pudo leer la hoja de ventanas: ' + esc(errVt) : 'Leyendo ventanas horarias…') + '</span>';
    if (ch && ch.liq && ch.liq.camiones) return ch.liq.error ? '<span class="ot-aviso" title="' + esc(ch.liq.error) + '">Algunas liquidaciones de Chess no se pudieron leer.</span>' : '';
    if (ch && ch.liq && ch.liq.error) return '<span class="ot-aviso" title="' + esc(ch.liq.error) + '">No se pudo leer la liquidación de Chess: la hora de entrega sale de Nextbyn o de cuándo el reporte vio el cambio.</span>';
    if (!ch) return '<span class="ot-aviso">La hora de entrega sale de la liquidación de Chess: tocá Chess arriba.</span>';
    return '';
  }

  // Chip en la fila del camión: control bromatológico pendiente (azul) o hecho (verde), y aviso automático.
  function chipsParadas(pat) {
    if (!modoApp() || !window.LTChoferes || !LTChoferes.paradasDe) return '';
    var au = LTChoferes.avisoAutoDe && LTChoferes.avisoAutoDe(pat);
    var chipAu = au && au.estado === 'enviado' && au.nOk ? '<span class="chip-auto" title="' + esc('Notificación automática al salir la ruta: ' + au.nOk + ' de ' + (au.nSus || 0) + ' clientes con AVISAME') + '">🔔 Aviso automático a ' + au.nOk + (au.nOk === 1 ? ' cliente' : ' clientes') + ' · ' + hhmm(au.tLocal || au.t) + '</span>' : '';
    var ck = LTChoferes.checklistDe && LTChoferes.checklistDe(pat);
    var chipCk = ck ? '<span class="chip-check ' + (ck.ok ? 'ok' : ck.crit ? 'crit' : 'obs') + '" title="' + esc(ck.detalle) + '">' + esc(ck.texto) + '</span>' : '';
    var cc = LTChoferes.checklistCierreDe && LTChoferes.checklistCierreDe(pat);
    if (cc) chipCk += '<span class="chip-check ' + (cc.ok ? 'ok' : cc.crit ? 'crit' : 'obs') + '" title="' + esc(cc.detalle) + '">' + esc(cc.texto) + '</span>';
    return chipCk + chipAu + LTChoferes.paradasDe(pat).map(function (p) {
      return '<span class="chip-par' + (p.hecha ? ' ok' : '') + '" title="' + esc(p.nombre + ': ' + p.clientes + ' clientes en ' + (p.localidad || p.ciudad) + (p.hecha ? '. Hecho a las ' + hhmm(p.tHecha) + (p.demReal ? ' (' + p.demReal + ' min)' : '') : '. Pendiente')) + '">' +
        (p.hecha ? '✓ ' : '') + 'Bromatología ' + esc(p.localidad || p.ciudad) + (p.hecha ? ' ' + hhmm(p.tHecha) : '') + '</span>';
    }).join('');
  }
  function htmlParadas(pat) {
    if (!modoApp() || !window.LTChoferes || !LTChoferes.paradasDe) return '';
    var ps = LTChoferes.paradasDe(pat);
    if (!ps.length) return '';
    return '<div class="paradas-b">' + ps.map(function (p) {
      return '<p class="' + (p.hecha ? 'ok' : '') + '"><b>' + esc(p.nombre) + '</b> · ' + p.clientes + ' clientes en ' + esc(p.localidad || p.ciudad) + ' · horario ' + esc(p.ventana) + ' · ' +
        (p.hecha ? 'hecho a las ' + hhmm(p.tHecha) + (p.demReal ? ' (' + String(p.demReal).replace('.', ',') + ' min)' : '') : 'pendiente: va antes del primer cliente de ' + esc(p.localidad || p.ciudad)) + '</p>';
    }).join('') + '</div>';
  }
  function detalle(cam, E, ahora) {
    var pat = String(cam.patente).toUpperCase();
    return htmlParadas(pat) + detalle0(cam, E, ahora);
  }
  function detalle0(cam, E, ahora) {
    var pat = String(cam.patente).toUpperCase();
    var nbCli = (nb && nb.cli && nb.cli.p && nb.cli.p[pat]) || {};
    var hayNb = !!(nb && nb.cli && nb.cli.n);
    var dc = ch && ch.data && ch.data[pat];

    // Sin Chess: lista de Nextbyn sola.
    if (!dc) {
      var ids = Object.keys(nbCli);
      var msg = !ch ? (errCh ? 'Chess: ' + esc(errCh) : 'Tocá <b>Chess</b> arriba para sumar importes, bultos y cajones.') : 'Chess no tiene planilla con entrega hoy para ' + esc(pat) + '.';
      if (/-REC$/.test(pat)) msg = (!conTodoElDetalle && window.LTChoferes && LTChoferes.puedeDesarmar && LTChoferes.puedeDesarmar(pat) ? '<button type="button" class="rec-desarmar" data-desarmar="' + esc(pat) + '" title="Devuelve los clientes a la ruta de la que salieron y borra la recarga">Desarmar recarga</button> ' : '') + 'Recarga armada desde el Tablero.';
      if (!ids.length) return '<div class="dres">' + msg + '</div>';
      var lista = listaClientes(pat);
      ordenarClientes(pat, lista, ahora);
      return '<div class="dres"><span>' + msg + '</span><span>Clientes <b>' + lista.length + '</b></span><span>Entregados <b>' + lista.filter(function (c) { return c.est === 'entregado'; }).length + '</b></span>' + resumenOT(otDeCamion(pat, ahora)) + resumenOptimo(pat) + resumenDemora(lista) + resumenAvisos(lista) + resumenRiesgo(pat, ahora) + avisoOT() + '</div>' +
        '<div class="tabla-cli"><table class="cli"><thead><tr><th>Estado</th><th>Cliente</th><th class="h-ot">Ventana y entrega</th><th class="h-dem">Demora</th><th class="h-pago">Pago pendiente</th><th class="h-dom">Domicilio</th></tr></thead><tbody>' +
        lista.map(function (c) { var r = evaluarOT(pat, c, ahora); return '<tr' + attrMarca(pat, c) + '><td>' + pillEstado(c) + '</td><td><b>' + esc(c.cliente) + '</b>' + chipPend(pat, c) + posOptimo(c, pat) + chipAviso(c) + notaVentana(r) + '</td><td class="h-ot">' + lineaCliente(r, E, ahora) + '</td><td class="h-dem">' + celdaDemora(c) + '</td><td class="h-pago">' + pillPago(c) + '</td><td class="h-dom">' + esc(c.domicilio) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    }

    // Con Chess: cruza cada cliente con su estado en Nextbyn.
    var cs = listaClientes(pat); // con los pendientes de días anteriores y sin lo que pasó a la recarga
    // Totales de lo que queda en el camión (sin lo que pasó a la recarga).
    var sumaCs = function (k) { return cs.length === dc.clientes.length && !cs.some(function (c) { return c.pendOrigen; }) ? +dc[k] || 0 : cs.reduce(function (a, c) { return a + (+c[k] || 0); }, 0); };
    ordenarClientes(pat, cs, ahora);
    var nRe = cs.filter(function (c) { return c.est === 'rechazado' || c.est === 'parcial'; }).length;
    var nEnt = cs.filter(function (c) { return c.est === 'entregado'; }).length;
    var h = '<div class="dres"><span>Chofer <b>' + esc(String(dc.chofer || '').replace(/^\d+\s*-\s*/, '')) + '</b></span>' +
      '<span>Planillas <b>' + esc(dc.planillas.join(', ')) + '</b></span>' +
      '<span>Clientes <b>' + cs.length + '</b></span><span>Entregados <b>' + nEnt + '</b></span>' + (nRe ? '<span>Rechazos <b>' + nRe + '</b></span>' : '') +
      '<span>Importe <b>' + plata(sumaCs('importe')) + '</b></span><span>Bultos <b>' + Math.round(sumaCs('bultos')) + '</b></span>' +
      '<span>Cajones retornables <b>' + Math.round(sumaCs('cajones')) + '</b></span>' +
      (hayNb ? '' : '<span>Sin estados de Nextbyn: el estado sale de Chess.</span>') + resumenOT(otDeCamion(pat, ahora)) + resumenOptimo(pat) + resumenDemora(cs) + resumenAvisos(cs) + resumenRiesgo(pat, ahora) + avisoOT() + '</div>' +
      '<div class="tabla-cli"><table class="cli"><thead><tr><th>Estado</th><th>Cliente</th><th class="h-ot">Ventana y entrega</th><th class="h-dem">Demora</th><th class="h-pago">Pago pendiente</th><th class="h-dom">Domicilio</th><th class="h-loc">Localidad</th><th class="h-comp">Comprobante</th><th class="n">Importe</th><th class="n">Bultos</th><th class="n">Cajones</th></tr></thead><tbody>';
    cs.forEach(function (c) {
      var k = pat + '|' + c.cliente, abierto = !!clientesAbiertos[k], rOT = evaluarOT(pat, c, ahora);
      h += '<tr class="cl" data-cl="' + esc(k) + '"' + attrMarca(pat, c) + '><td>' + pillEstado(c) +
        (motivosVisibles(c).length ? '<span class="motivo">' + esc(motivosVisibles(c).join(', ')) + '</span>' : '') +
        '</td><td><span class="car' + (abierto ? ' rot' : '') + '">▸</span><b>' + esc(c.cliente) + '</b>' + chipPend(pat, c) + posOptimo(c, pat) + chipAviso(c) + notaVentana(rOT) + '</td><td class="h-ot">' + lineaCliente(rOT, E, ahora) + '</td><td class="h-dem">' + celdaDemora(c) + '</td><td class="h-pago">' + pillPago(c) + '</td><td class="h-dom">' + esc(c.domicilio) + '</td><td class="h-loc">' + esc(c.localidad) +
        '</td><td class="h-comp" style="font-size:13px">' + esc(c.comprobantes.join(', ')) + '</td><td class="n">' + plata(c.importe) + '</td><td class="n">' + num(c.bultos) + '</td><td class="n">' + num(c.cajones) + '</td></tr>';
      if (abierto || conTodoElDetalle) {
        // Para el visor externo van todos los detalles, cerrados: los abre él tocando el cliente.
        h += '<tr class="prod"' + (abierto ? '' : ' hidden') + '><td colspan="11">' + detalleApp(pat, c) + detalleProductos(c) + '</td></tr>';
      }
    });
    return h + '</tbody></table></div>';
  }

  // ---------- pintar ----------
  function pintarFuente(btn, hora, ocup, err, datos) {
    btn.disabled = ocup;
    btn.className = 'fuente' + (ocup ? ' leyendo' : err ? ' error' : datos ? ' ok' : '');
    hora.textContent = ocup ? 'leyendo…' : err ? 'error' : datos ? hhmm(datos.at) : 'sin datos';
  }
  function pintarBotones() {
    var app = modoApp();
    $('n-nb').textContent = app ? 'App choferes' : 'Nextbyn';
    pintarFuente($('b-nb'), $('t-nb'), ocupado.nextbyn, errNb, nb);
    if (app && !nb) $('t-nb').textContent = 'conectando';
    pintarFuente($('b-ch'), $('t-ch'), ocupado.chess, errCh, ch);
    $('b-todo').disabled = ocupado.nextbyn && ocupado.chess;
    $('b-nb').title = app ? 'Las entregas llegan en vivo desde la app de choferes. Tocá para ir a la pestaña App choferes.'
      : errNb || (nb ? 'Datos de Nextbyn de las ' + hhmm(nb.at) + '. Tocá para volver a leer.' : 'Leer Nextbyn');
    $('b-ch').title = errCh || (ch ? 'Datos de Chess de las ' + hhmm(ch.at) + '. Tocá para volver a leer.' : 'Leer Chess');
  }

  function pintarSub() {
    var t = nb ? (nb.fuente === 'app' ? 'Entregas de la app de choferes, en vivo (último cambio ' + hhmm(nb.at) + '), ' : 'Datos de Nextbyn de las ' + hhmm(nb.at) + ', ') + ((nb.cli && nb.cli.n) || 0) + ' clientes.' : '';
    if (proxima) { var s = Math.max(0, Math.round((proxima - Date.now()) / 1000)); t += ' Próxima actualización en ' + Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2) + '.'; }
    $('sub').textContent = t.trim();
  }

  document.addEventListener('click', function (ev) { var b = ev.target.closest && ev.target.closest('#b-nueva-recarga'); if (b && window.LTChoferes) LTChoferes.nuevaRecarga(); });
  function pintar() {
    if ($('consultas') && !$('consultas').hidden) setTimeout(function () { if (csSel) csMostrar(csSel); else csBuscar(); }, 0); // Consultas al día con cada cambio
    pintarBotones();
    pintarSub();
    if (window.LTMapa) setTimeout(window.LTMapa.refrescar, 0);
    var av = '';
    if (sinExtension) {
      av += '<div class="err">Para traer los datos hace falta la extensión <b>Tablero de ruta - LoToDeliver</b> en este Chrome. <a href="' + GUIA + '">Cómo instalarla</a>.</div>';
    } else {
      if (extVersion && extVersion !== VERSION_PAG) av += '<div class="err">La extensión instalada en este Chrome es la <b>v' + esc(extVersion) + '</b> y el tablero es la <b>v' + VERSION_PAG + '</b>. Reemplazala con el archivo nuevo y tocá recargar en chrome://extensions; si no, algunos datos (como los teléfonos de los clientes) no llegan a la app. <a href="https://jorgevichdarian.github.io/lotodeliver/lotodeliver-extension.zip" download>Descargar</a>.</div>';
      // Avisos separados por equipo: distribución (App choferes) y supermercados (App supermercados).
      [['dist', '#choferes', ''], ['super', '#supermercados', ' de supermercados']].forEach(function (g) {
        var n = window.LTChoferes && LTChoferes.pendientesNC ? LTChoferes.pendientesNC(g[0]) : 0;
        if (n) av += '<div class="aviso-nc">' + n + (n === 1 ? ' visita no concretada' + g[2] + ' espera' : ' visitas no concretadas' + g[2] + ' esperan') + ' tu respuesta para salvar la entrega. <a href="' + g[1] + '">Responder</a></div>';
      });
      var nrSin = window.LTChoferes && LTChoferes.noRuteadosSinAviso ? LTChoferes.noRuteadosSinAviso() : 0;
      if (nrSin) av += '<div class="aviso-desc">' + nrSin + (nrSin === 1 ? ' pedido no ruteado sin aviso' : ' pedidos no ruteados sin aviso') + ' al cliente. <a href="#noruteados">Avisar</a></div>';
      [['dist', '#choferes', ''], ['super', '#supermercados', ' de supermercados']].forEach(function (g) {
        var n = window.LTChoferes ? LTChoferes.pendientes(g[0]) : 0;
        if (n) av += '<div class="aviso-desc">' + n + (n === 1 ? ' pedido de descuento' + g[2] + ' espera' : ' pedidos de descuento' + g[2] + ' esperan') + ' respuesta. <a href="' + g[1] + '">Responder</a></div>';
      });
      if (errNb) av += '<div class="err">Nextbyn: ' + esc(errNb) + (nb ? ' Se muestran los datos de las ' + hhmm(nb.at) + '.' : '') + '</div>';
      if (errCh) av += '<div class="err">Chess: ' + esc(errCh) + (ch ? ' Se muestran los datos de las ' + hhmm(ch.at) + '.' : '') + '</div>';
    }
    $('aviso').innerHTML = av;
    $('vacio').hidden = !!nb;
    if (!nb && modoApp()) $('vacio').innerHTML = window.LTChoferes.conSesion() ? '<h2>Esperando la hoja de ruta ' + (esHoy() ? 'de hoy' : 'del ' + selDia.split('-').reverse().slice(0, 2).join('/')) + '</h2><p>Las entregas llegan desde la app de choferes. La hoja de ruta se publica sola cuando el Tablero lee <b>Chess</b>: tocá <b>Actualizar todo</b>.</p>'
      : '<h2>Entrá como modulador</h2><p>Las entregas llegan desde la app de choferes. Para verlas, entrá con tu usuario en la pestaña <a href="#choferes">App choferes</a>.</p>';
    if (!nb) { $('contenido').innerHTML = ''; return; }

    var ahora = ahoraRef();
    var cams = analizar(nb.cams, ahora);
    var riesgoF = 0;
    cams.forEach(function (e) {
      if (e.estado !== 'ABIERTA' || !e.pendientes) return;
      var p = proyeccion(String(e.patente).toUpperCase(), ahora);
      e.enRiesgo = p.riesgo;
      riesgoF += p.riesgo;
      if (p.riesgo) e.alertas.push(p.riesgo + (p.riesgo === 1 ? ' cliente en riesgo' : ' clientes en riesgo') + ' de llegar fuera de ventana');
    });
    var E = escala(cams, ahora);
    var cuenta = { rojo: 0, amarillo: 0, azul: 0, verde: 0, gris: 0 }, tot = { h: 0, r: 0, t: 0 };
    cams.forEach(function (e) { cuenta[e.sem]++; tot.h += e.hechos; tot.r += e.rechazos; tot.t += e.total; });
    var enRuta = cams.filter(function (e) { return e.estado === 'ABIERTA'; }).length;
    // OT de la flota: suma de los camiones con detalle de clientes.
    var otF = { ok: 0, total: 0, vis: 0, fuera: 0, rech: 0 }, otCam = {};
    cams.forEach(function (e) {
      var o = otDeCamion(String(e.patente).toUpperCase(), ahora);
      otCam[e.patente] = o;
      otF.ok += o.ok; otF.total += o.total; otF.vis += o.visitados;
      otF.fuera += o.fuera; otF.rech += o.rech;
    });

    // Resumen de la flota
    var nombres = { rojo: 'Demorados', amarillo: 'Ajustados', azul: 'Recién salen', verde: 'En horario', gris: 'Finalizados' };
    // Resumen de la flota en cuatro grupos: flota, avance, OT y alertas.
    var avance = tot.t ? Math.round((tot.h / tot.t) * 100) : 0;
    var otV = otF.vis ? otF.ok / otF.vis : 0;
    var nivel = function (v) { return v >= 0.9 ? 'bien' : v >= 0.75 ? 'medio' : 'mal'; };
    var h = '<section class="resumen" aria-label="Resumen de la flota">' +
      // Flota
      '<div class="grupo g-flota"><h2>Flota</h2>' +
      '<p class="dato"><b>' + enRuta + '</b> <span>en ruta de ' + cams.length + '</span></p>' +
      '<div class="comp-barra">' + Object.keys(cuenta).map(function (k) { return cuenta[k] ? '<i class="' + k + '" style="width:' + (cuenta[k] / cams.length) * 100 + '%" title="' + cuenta[k] + ' ' + nombres[k].toLowerCase() + '"></i>' : ''; }).join('') + '</div>' +
      '<div class="comp-ley">' + Object.keys(cuenta).map(function (k) { return '<span' + (cuenta[k] ? '' : ' class="cero"') + '><i class="' + k + '"></i><b>' + cuenta[k] + '</b> ' + nombres[k] + '</span>'; }).join('') + '</div></div>' +
      // Avance
      '<div class="grupo g-avance"><h2>Avance</h2>' +
      '<p class="dato"><b>' + avance + '%</b> <span>' + tot.h + ' de ' + tot.t + ' clientes visitados</span></p>' +
      '<div class="medidor"><i style="width:' + avance + '%"></i></div>' +
      // Bultos entregados sobre los ruteados, con el mismo formato que el avance de clientes.
      (function () {
        var bu = modoApp() && window.LTChoferes && LTChoferes.bultosHoy ? LTChoferes.bultosHoy() : null;
        if (!bu || !bu.tot) return '';
        var pb = Math.min(100, Math.round(bu.ent / bu.tot * 100));
        return '<p class="dato dato-bu" title="Bultos de los clientes entregados (en las entregas parciales, los de las facturas entregadas) sobre los bultos de las hojas de ruta del día"><b>' + pb + '%</b> <span>' + nfB(bu.ent) + ' de ' + nfB(bu.tot) + ' bultos entregados</span></p>' +
          '<div class="medidor medidor-bu"><i style="width:' + pb + '%"></i></div>';
      })() +
      '<p class="pie">Faltan ' + Math.max(0, tot.t - tot.h) + ' clientes</p>' +
      (modoApp() ? (function () {
        var f = cumplimientoFlota();
        return '<p class="pie opt-flota ' + nivelCump(f) + '" title="Visitas hechas en el orden de la ruta óptima calculada en la app, sobre las visitas hechas después de calcularla">Cumplimiento ruta óptima <b>' + pct(f.ok, f.n) + '</b> ' +
          (f.n ? f.ok + ' de ' + f.n + ' visitas en orden' : 'sin visitas con ruta óptima') + ' · ' + f.con + ' de ' + f.cam + ' camiones la calcularon</p>' +
          (function () { var n = 0, cams = 0; ((nb && nb.cams) || []).forEach(function (x) { if (x.avisos) { n += x.avisos; cams++; } }); return '<p class="pie" title="Avisos de próximo cliente enviados por WhatsApp desde la app">Avisos WhatsApp <b>' + n + '</b> ' + (n ? 'de ' + cams + (cams === 1 ? ' camión' : ' camiones') : 'todavía ninguno') + '</p>'; })() +
          (function () { var d = demoraFlota(), lim = +cfg.demora || 10; return '<p class="pie" title="Promedio real entre el check-in y el estado de la visita en la app">Demora por cliente <b>' + fmtMin(lim) + '</b> · actual <b class="' + (d.prom == null ? '' : d.prom > lim * 1.5 ? 'mal' : d.prom > lim ? 'medio' : 'bien') + '">' + (d.prom == null ? '—' : fmtMin(d.prom)) + '</b> ' + (d.n ? d.n + ' visitas con check-in' : 'sin check-in todavía') + '</p>'; })();
      })() : '') + '</div>' +
      // OT
      '<div class="grupo g-ot"><h2>Entregas en ventana (OT)</h2><div class="dos">' +
      '<p class="dato ' + nivel(otV) + '" title="A tiempo sobre clientes ya visitados (entregados o rechazados)"><b>' + pct(otF.ok, otF.vis) + '</b> <span>en vivo<br>' + otF.ok + ' de ' + otF.vis + ' visitados</span></p>' +
      '<p class="dato" title="Pedidos entregados dentro de su ventana sobre el total de pedidos del día"><b>' + pct(otF.ok, otF.total) + '</b> <span>del día<br>sobre ' + otF.total + ' pedidos</span></p></div>' +
      '<div class="medidor ot" title="De los visitados: a tiempo, fuera de ventana y rechazados">' +
      (otF.vis ? '<i class="ok" style="width:' + (otF.ok / otF.vis) * 100 + '%"></i><i class="fuera" style="width:' + (otF.fuera / otF.vis) * 100 + '%"></i><i class="rech" style="width:' + (otF.rech / otF.vis) * 100 + '%"></i>' : '') + '</div>' +
      '<p class="pie"><i class="ok"></i>' + otF.ok + ' a tiempo <i class="fuera"></i>' + otF.fuera + ' fuera de ventana <i class="rech"></i>' + otF.rech + ' rechazados</p></div>' +
      // Alertas
      '<div class="grupo g-alertas"><h2>A revisar</h2>' +
      '<p class="dato' + (riesgoF ? ' mal' : '') + '" title="Pendientes que, con el ritmo actual y la secuencia de Nextbyn, llegarían después de que cierre su ventana"><b>' + riesgoF + '</b> <span>' + (riesgoF === 1 ? 'cliente' : 'clientes') + ' en riesgo de llegar fuera de ventana</span></p>' +
      '<p class="dato chico' + (tot.r ? ' mal' : '') + '"><b>' + tot.r + '</b> <span>' + (tot.r === 1 ? 'rechazo' : 'rechazos') + '</span></p></div>' +
      '</section>';

    // Rutas con su línea del día
    if (modoApp() && LTChoferes.puedeRecarga && LTChoferes.puedeRecarga()) h += '<div class="barra-rec"><button type="button" class="btn-rec" id="b-nueva-recarga">+ Nueva recarga</button></div>';
    h += '<div class="layout' + (alAbierto ? '' : ' al-min') + '"><section class="rutas" aria-label="Rutas de hoy"><div class="eje"><span>Camión</span><span>Estado</span>' + eje(E, ahora) +
      '<span class="n">Clientes</span><span class="n">Ritmo</span><span class="n">Fin est.</span></div>';
    // Fila de un camión (también la usa el visor externo, que la recibe ya armada por Firebase).
    function filaH(e, abierto) {
      var h = '';
      var ancho = function (x) { return e.total ? (x / e.total) * 100 : 0; };
      h += '<div class="fila' + (abierto ? ' open' : '') + '" data-p="' + esc(e.patente) + '" style="--c:' + COLOR[e.sem] + '" tabindex="0" role="button" aria-expanded="' + abierto + '">' +
        '<div class="c-chapa">' + chapa(e.patente) + '<span class="veh">' + esc(e.vehiculo) + '</span></div>' +
        '<div class="estado"><b><i></i>' + esc(e.txt) + '</b>' +
        e.alertas.filter(function (a) { return a.indexOf('Cerró la jornada') !== 0; }).map(function (a) { return '<span class="al">' + esc(a) + '</span>'; }).join('') +
        (e.aviso ? '<span class="al sec">' + esc(e.aviso) + '</span>' : '') +
        chipsParadas(String(e.patente).toUpperCase()) +
        (e.estado === 'ABIERTA' && e.pendientes ? '<button type="button" class="prio" data-prio="' + esc(e.patente) + '" aria-haspopup="dialog">Prioridad pedidos pendientes <span>' + cantidadPendientes(e) + '</span></button>' : '') +
        (modoApp() && window.LTChoferes && LTChoferes.jornadaAbierta && LTChoferes.jornadaAbierta(String(e.patente).toUpperCase()) ? '<button type="button" class="cerrar-jor" data-cj="' + esc(String(e.patente).toUpperCase()) + '" data-pend="' + (e.pendientes || 0) + '" title="Cierra la jornada de este camión en la app de choferes, por si el chofer no lo hizo">Cerrar jornada</button>' : '') + '</div>' +
        lineaDelDia(e, E, ahora) +
        '<div class="c-cli n"><span class="big">' + e.hechos + '</span><span style="color:var(--tenue)">/' + e.total + '</span>' +
        '<div class="avance" title="' + e.entregados + ' entregados, ' + e.parciales + ' parciales, ' + e.rechazos + ' rechazos, ' + e.pendientes + ' pendientes"><i class="e" style="width:' + ancho(e.entregados) + '%"></i><i class="p" style="width:' + ancho(e.parciales) + '%"></i><i class="r" style="width:' + ancho(e.rechazos) + '%"></i></div>' +
        (otCam[e.patente] && otCam[e.patente].total ? '<span class="mini" title="OT en vivo: a tiempo sobre visitados (' + otCam[e.patente].ok + ' de ' + otCam[e.patente].visitados + '). OT del día: ' + pct(otCam[e.patente].ok, otCam[e.patente].total) + ' sobre ' + otCam[e.patente].total + ' pedidos.">OT vivo ' + pct(otCam[e.patente].ok, otCam[e.patente].visitados) + '</span>' : '') + '</div>' +
        '<div class="c-ritmo n"><span class="big">' + (e.ritmo ? e.ritmo.toFixed(1) : '—') + '</span><span class="mini">cli/h</span></div>' +
        '<div class="c-fin n"' + (e.plan ? ' title="' + esc(textoPlan(e.plan)) + '"' : '') + '><span class="big' + (e.cierre && e.plan && e.cierre - e.plan.fin > 15 * 6e4 ? ' tarde' : '') + '"' + (e.cierre ? ' title="Hora real de cierre de jornada"' : '') + '>' + (e.fin ? hhmm(e.fin) : e.cierre ? hhmm(e.cierre) : '—') + '</span><span class="mini">' +
        (e.plan ? '<b class="plan-txt' + (e.plan.fin > aHora(ahora, objetivo(ahora)) ? ' tarde' : '') + '">plan ' + hhmm(e.plan.fin) + '</b> ' : '') +
        (e.fin && e.fin.toDateString() !== ahora.toDateString() ? 'mañana' : e.estado === 'ABIERTA' && e.pendientes ? (e.sinAvanceMin < 1 ? 'visita hace <1 min' : 'visita hace ' + Math.round(e.sinAvanceMin) + ' min') : e.estado === 'CERRADA' ? (e.cierre ? 'real' + (e.plan ? ' · ' + difPlan(e.cierre, e.plan.fin) : '') : 'cerrada') : '') +
        '</span></div></div>';
      return h;
    }
    cams.forEach(function (e) {
      var abierto = !!abiertos[e.patente];
      h += filaH(e, abierto);
      if (abierto) h += '<div class="det">' + detalle(e, E, ahora) + '</div>';
    });
    publicarVisor(cams, function (e) { conTodoElDetalle = true; try { return filaH(e, true) + '<div class="det">' + detalle(e, E, ahora) + '</div>'; } finally { conTodoElDetalle = false; } }, '<div class="eje"><span>Camión</span><span>Estado</span>' + eje(E, ahora) + '<span class="n">Clientes</span><span class="n">Ritmo</span><span class="n">Fin est.</span></div>');
    h += '</section>';

    // Columna de alertas, agrupadas por camión
    var conAlertas = cams.filter(function (e) { return e.alertas.length; });
    var nAl = conAlertas.reduce(function (s, e) { return s + e.alertas.length; }, 0);
    var alRojo = conAlertas.some(function (e) { return e.sem === 'rojo'; });
    h += '<aside class="alertas' + (alAbierto ? '' : ' min') + '"><button type="button" class="al-tog" aria-expanded="' + alAbierto + '" title="' + (alAbierto ? 'Minimizar alertas' : 'Ver alertas') + '">' +
      '<span class="al-tit">Alertas</span><span class="al-n' + (nAl ? (alRojo ? ' rojo' : ' hay') : '') + '">' + nAl + '</span><span class="al-fl" aria-hidden="true">' + (alAbierto ? '›' : '‹') + '</span></button>' +
      (!alAbierto ? '' : conAlertas.length ? '<ul>' + conAlertas.map(function (e) {
        return '<li data-ir="' + esc(e.patente) + '" style="--c:' + COLOR[e.sem] + '">' + chapa(e.patente) + '<div>' + e.alertas.map(function (a) { return '<p>' + esc(a) + '</p>'; }).join('') + '</div></li>';
      }).join('') + '</ul>' : '<p class="sinalertas">Sin alertas por ahora.</p>') + '</aside></div>';

    h += '<p class="nota">La línea de cada camión va desde que levantó ruta hasta ahora (o hasta que cerró la jornada, marcado con su hora); la parte punteada es la proyección al ritmo actual. ' +
      'Línea punteada vertical: fin objetivo. Franja rayada: ventana de apertura (' + ventanaApertura(ahora).join(' a ') + '). ' +
      'Ritmo = clientes visitados por hora desde el inicio de jornada. "Visita hace" se mide desde que este reporte vio el último cambio.</p>';
    $('contenido').innerHTML = h;
    if (popPat) refrescarPopover();
  }

  // ---------- visor externo ----------
  // Los usuarios "visor" (externos) ven en jorgevichdarian.github.io/lotodeliver/visor/ la misma fila y el
  // mismo detalle del Tablero, pero solo de los camiones que el modulador les asignó. El Tablero del
  // modulador les publica ese HTML ya armado en tablero/{día}/{PAT} (cada minuto, si cambió); las reglas solo
  // dejan leer cada camión al visor que lo tiene asignado.
  var visPub = { t: 0, firma: {}, dia: '' }, conTodoElDetalle = false;
  // Datos del mapa de un camión para el visor: los clientes (como en Ver en mapa) y la última ubicación del camión.
  function mapaVisor(pat) {
    var d = datosMapa(), r = d && d.rutas.filter(function (x) { return x.pat === pat; })[0];
    if (!r) return null;
    var g = window.LTChoferes && LTChoferes.gps ? (LTChoferes.gps() || {})[pat] : null;
    return {
      clientes: r.clientes.filter(function (c) { return c.ll; }).map(function (c) {
        return { cod: c.codigo, nombre: c.nombre, dom: [c.domicilio, c.localidad].filter(Boolean).join(', '), ll: c.ll, est: c.est, dev: c.dev ? 1 : 0, riesgo: c.riesgo || '', st: c.st || '', pos: c.pos || null, hora: c.hora || '', t: c.t || null, eta: c.eta || '', ventana: c.ventana || '' };
      }),
      camion: g && g.lat != null ? { lat: g.lat, lng: g.lng, t: g.tLocal || g.t || null } : null,
    };
  }
  function publicarVisor(cams, html, ejeH) {
    var C = window.LTChoferes;
    if (!modoApp() || !C || !C.patentesVisores || !C.publicarVisor) return;
    if (Date.now() - visPub.t < 6e4) return;
    var pats = C.patentesVisores();
    if (!pats || !cams.some(function (e) { return pats[String(e.patente).toUpperCase().replace(/-(REC|PEND)$/, '')]; })) return;
    visPub.t = Date.now();
    var dia = fechaISO(new Date());
    if (visPub.dia !== dia) { visPub.dia = dia; visPub.firma = {}; }
    cams.forEach(function (e) {
      var pat = String(e.patente).toUpperCase(), base = pat.replace(/-(REC|PEND)$/, '');
      if (!pats[base]) return;
      var h = html(e), m = mapaVisor(pat), f = h.length + ':' + hashTxt(h + ejeH + JSON.stringify(m));
      if (visPub.firma[pat] === f) return;
      visPub.firma[pat] = f;
      C.publicarVisor(dia, pat, { v: 2, eje: ejeH, html: h, sem: e.sem || '', mapa: m }); // v: las reglas rechazan lo que publica un Tablero viejo
    });
  }
  function hashTxt(t) { var x = 0; for (var i = 0; i < t.length; i++) x = (x * 31 + t.charCodeAt(i)) | 0; return x; }

  // ---------- histórico OT ----------
  var HOJA_HIST_URL = 'https://docs.google.com/spreadsheets/d/1kqOCYxMQEhT1TWf43lYzvaN4Oc0m-2GKAhoh2IaPC7k/edit';
  var CLAVE_HIST_CFG = 'ldReporteHistCfg';
  var hcfg = Object.assign({ url: '', dias: 30, ultimo: 0, cerrados: '', foto18: '' }, leerLS(CLAVE_HIST_CFG, {}));
  var hdat = null, herr = '', hleyendo = false, hguardando = false, hmsg = '';
  function guardarCfgHist() { guardarLS(CLAVE_HIST_CFG, hcfg); }
  function fechaISO(d) { d = d || new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  // Arma lo que se guarda: una fila por camión con detalle de clientes y una por cliente.
  function datosHistorico() {
    if (!nb) return null;
    var ahora = new Date(), fecha = fechaISO(ahora), camiones = [], clientes = [];
    nb.cams.forEach(function (cam) {
      var pat = String(cam.patente).toUpperCase(), lista = listaClientes(pat);
      if (!lista.length) return;
      var o = otDeCamion(pat, ahora), dc = ch && ch.data && ch.data[pat];
      camiones.push({ fecha: fecha, patente: pat, chofer: dc ? String(dc.chofer || '').replace(/^\d+\s*-\s*/, '') : '',
        jornada: dc && dc.jornadaLiq ? dc.jornadaLiq.join(', ') : '', estado: cam.estado === 'CERRADA' ? 'Cerrada' : 'Abierta',
        pedidos: o.total, ok: o.ok, fuera: o.fuera, sinhora: o.sinhora, vencido: o.vencido, pend: o.pend, rech: o.rech });
      lista.forEach(function (c) {
        var r = evaluarOT(pat, c, ahora);
        clientes.push({ fecha: fecha, patente: pat, codigo: c.codigo || '', cliente: String(c.cliente).replace(/^\s*\d+\s*-\s*/, ''),
          ventana: r.f.length ? textoVentana(r.f) : r.nota || 'Sin ventana', hora: r.h ? hhmm(r.h.t) : '',
          resultado: TXT_OT[r.st], fuente: r.h ? ({ chess: 'Liquidación Chess', nextbyn: 'Nextbyn', reporte: 'Visto por el reporte', app: 'App de choferes' })[r.h.fuente] : '',
          prox: r.h && r.h.prox != null ? Math.round(r.h.prox) : '' });
      });
    });
    return camiones.length ? { camiones: camiones, clientes: clientes } : null;
  }

  // Guarda cada 30 minutos, cuando un camión cierra la jornada y una vez después de las 18:00.
  function quizasGuardar() {
    if (!hcfg.url || !nb || !ch || hguardando || !esHoy()) return;
    var ahora = new Date(), hoyS = fechaISO(ahora);
    var cerrados = nb.cams.filter(function (c) { return c.estado === 'CERRADA'; }).map(function (c) { return c.patente; }).sort().join(',');
    var motivo = '';
    if (Date.now() - hcfg.ultimo > 30 * 6e4) motivo = 'periódico';
    else if (cerrados !== hcfg.cerrados) motivo = 'cierre de jornada';
    else if (ahora.getHours() >= 18 && hcfg.foto18 !== hoyS) motivo = 'cierre del día';
    if (motivo) guardarHistorico();
  }
  function guardarHistorico() {
    var datos = datosHistorico();
    if (!hcfg.url) { hmsg = 'Falta pegar la dirección del script (paso 2).'; pintarHistorico(); return Promise.resolve(); }
    if (!datos) { hmsg = 'Todavía no hay datos de hoy para guardar: tocá Actualizar todo en el Tablero.'; pintarHistorico(); return Promise.resolve(); }
    hguardando = true; pintarHistorico();
    return pedir('guardarHistorico', { url: hcfg.url, datos: datos }).then(function (r) {
      var ahora = new Date();
      hcfg.ultimo = Date.now();
      hcfg.cerrados = nb.cams.filter(function (c) { return c.estado === 'CERRADA'; }).map(function (c) { return c.patente; }).sort().join(',');
      if (ahora.getHours() >= 18) hcfg.foto18 = fechaISO(ahora);
      guardarCfgHist();
      hmsg = 'Guardado a las ' + hhmm(ahora) + ': ' + r.camiones + (r.camiones === 1 ? ' camión' : ' camiones') + ' y ' + r.clientes + (r.clientes === 1 ? ' cliente.' : ' clientes.');
      herr = '';
    }).catch(function (e) {
      hmsg = '';
      herr = String(e.message || e) === 'NOEXT' ? 'Falta la extensión.' : 'No se pudo guardar: ' + (e.message || e);
    }).then(function () { hguardando = false; pintarHistorico(); });
  }

  function abrirHistorico() { if (!hdat && !hleyendo) leerHistorico(); else pintarHistorico(); }
  function leerHistorico() {
    hleyendo = true; pintarHistorico();
    var d = new Date(); d.setDate(d.getDate() - hcfg.dias + 1);
    return pedir('historico', { desde: fechaISO(d) }).then(function (r) {
      hdat = { camiones: filasHist(r.camiones, ['fecha', 'patente', 'chofer', 'pedidos', 'ok', 'fuera', 'sinhora', 'vencido', 'pend', 'rech']),
        clientes: filasHist(r.clientes, ['fecha', 'patente', 'codigo', 'cliente', 'ventana', 'resultado']), at: r.at };
      herr = '';
      leerAvisosHist();
    }).catch(function (e) { herr = String(e.message || e) === 'NOEXT' ? 'Falta la extensión.' : String(e.message || e); })
      .then(function () { hleyendo = false; pintarHistorico(); });
  }
  // % de clientes avisados por día (sin supermercados), desde los datos de la app de choferes.
  var hav = null, havLeyendo = false;
  function leerAvisosHist() {
    if (!hdat || !window.LTChoferes || !LTChoferes.avisosDias) return;
    var f = {}; hdat.camiones.forEach(function (r) { if (r.fecha) f[r.fecha] = 1; });
    havLeyendo = true;
    LTChoferes.avisosDias(Object.keys(f).sort()).then(function (r) { hav = r; }, function () { hav = {}; }).then(function () { havLeyendo = false; pintarHistorico(); });
  }
  function graficoAvisos(dias) {
    var W = Math.max(640, dias.length * 34), H = 200, pad = { l: 40, r: 10, t: 22, b: 34 };
    var bw = (W - pad.l - pad.r) / dias.length, y = function (v) { return pad.t + (1 - v) * (H - pad.t - pad.b); };
    var g = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" class="h-graf" role="img" aria-label="Clientes avisados por día">';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (v) {
      g += '<line x1="' + pad.l + '" x2="' + (W - pad.r) + '" y1="' + y(v) + '" y2="' + y(v) + '" class="h-grid"/><text x="' + (pad.l - 6) + '" y="' + (y(v) + 4) + '" class="h-eje" text-anchor="end">' + Math.round(v * 100) + '%</text>';
    });
    dias.forEach(function (d, i) {
      var a = d.av, x = pad.l + i * bw + bw * 0.18, w = bw * 0.64;
      if (dias.length <= 16 || i % Math.ceil(dias.length / 16) === 0) g += '<text x="' + (x + w / 2) + '" y="' + (H - 12) + '" class="h-eje" text-anchor="middle">' + d.fecha.slice(8, 10) + '/' + d.fecha.slice(5, 7) + '</text>';
      if (!a || !a.tot) { g += '<text x="' + (x + w / 2) + '" y="' + (y(0) - 5) + '" class="h-eje" text-anchor="middle">–</text>'; return; }
      var v = a.avisados / a.tot, vAu = a.auto / a.tot;
      g += '<rect x="' + x + '" y="' + y(v) + '" width="' + w + '" height="' + (y(0) - y(v)) + '" class="b-av" rx="2"><title>' + d.fecha + ': ' + Math.round(v * 100) + '% avisados (' + a.avisados + ' de ' + a.tot + ' clientes sin supermercados; WhatsApp del chofer: ' + a.manual + ', aviso automático: ' + a.auto + ')</title></rect>';
      if (a.auto) g += '<rect x="' + x + '" y="' + y(vAu) + '" width="' + w + '" height="' + (y(0) - y(vAu)) + '" class="b-au" rx="2"><title>Aviso automático: ' + a.auto + '</title></rect>';
      if (dias.length <= 31) g += '<text x="' + (x + w / 2) + '" y="' + (y(v) - 5) + '" class="h-val" text-anchor="middle">' + Math.round(v * 100) + '</text>';
    });
    return g + '</svg>';
  }
  function nfB(n) { return (Math.round(+n * 10) / 10).toLocaleString('es-AR'); }
  // Bultos entregados sobre los ruteados por día (de la app de choferes; viene junto con los avisos).
  function graficoBultos(dias) {
    var W = Math.max(640, dias.length * 34), H = 200, pad = { l: 40, r: 10, t: 22, b: 34 };
    var bw = (W - pad.l - pad.r) / dias.length, y = function (v) { return pad.t + (1 - v) * (H - pad.t - pad.b); };
    var g = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" class="h-graf" role="img" aria-label="Bultos entregados por día">';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (v) {
      g += '<line x1="' + pad.l + '" x2="' + (W - pad.r) + '" y1="' + y(v) + '" y2="' + y(v) + '" class="h-grid"/><text x="' + (pad.l - 6) + '" y="' + (y(v) + 4) + '" class="h-eje" text-anchor="end">' + Math.round(v * 100) + '%</text>';
    });
    dias.forEach(function (d, i) {
      var b = d.av && d.av.bultos, x = pad.l + i * bw + bw * 0.18, w = bw * 0.64;
      if (dias.length <= 16 || i % Math.ceil(dias.length / 16) === 0) g += '<text x="' + (x + w / 2) + '" y="' + (H - 12) + '" class="h-eje" text-anchor="middle">' + d.fecha.slice(8, 10) + '/' + d.fecha.slice(5, 7) + '</text>';
      if (!b || !b.tot) { g += '<text x="' + (x + w / 2) + '" y="' + (y(0) - 5) + '" class="h-eje" text-anchor="middle">–</text>'; return; }
      var v = Math.min(1, b.ent / b.tot);
      g += '<rect x="' + x + '" y="' + y(v) + '" width="' + w + '" height="' + (y(0) - y(v)) + '" class="b-bu" rx="2"><title>' + d.fecha + ': ' + Math.round(v * 100) + '% de bultos entregados (' + nfB(b.ent) + ' de ' + nfB(b.tot) + ')</title></rect>';
      if (dias.length <= 20) g += '<text x="' + (x + w / 2) + '" y="' + (y(v) - 4) + '" class="h-eje" text-anchor="middle">' + Math.round(v * 100) + '%</text>';
    });
    return g + '</svg>';
  }
  function bloqueBultos(fechas) {
    if (!modoApp() || !hav) return '';
    var dias = fechas.map(function (f) { return { fecha: f, av: hav[f] }; }), t = { tot: 0, ent: 0 };
    var con = dias.filter(function (d) { return d.av && d.av.bultos && d.av.bultos.tot; });
    if (!con.length) return '';
    con.forEach(function (d) { t.tot += d.av.bultos.tot; t.ent += d.av.bultos.ent; });
    var ult = con[con.length - 1].av.bultos;
    return '<section class="h-bloque"><div class="h-kpis"><div class="cifra"><b>' + pct(t.ent, t.tot) + '</b><span>bultos entregados en el período, ' + nfB(t.ent) + ' de ' + nfB(t.tot) + ' ruteados</span></div>' +
      '<div class="cifra"><b>' + pct(ult.ent, ult.tot) + '</b><span>último día (' + con[con.length - 1].fecha.slice(8, 10) + '/' + con[con.length - 1].fecha.slice(5, 7) + '): ' + nfB(ult.ent) + ' de ' + nfB(ult.tot) + '</span></div>' +
      '<div class="cifra"><b>' + nfB(Math.round(t.tot / con.length)) + '</b><span>bultos ruteados por día en promedio</span></div></div>' +
      '<h3>Bultos entregados sobre los ruteados del día</h3><div class="h-scroll">' + graficoBultos(dias) + '</div>' +
      '<p class="h-nota">Entregado cuenta todos los bultos del cliente; entrega parcial, los de las facturas entregadas; no entregado y rechazado, ninguno. "–": día sin datos de la app de choferes.</p></section>';
  }
  function bloqueAvisos(fechas) {
    if (!modoApp()) return '';
    if (!hav) return '<section class="h-bloque"><h3>Clientes avisados</h3><p class="h-vacio">' + (havLeyendo ? 'Calculando los avisos de cada día…' : 'Entrá con tu usuario en la pestaña App choferes para ver los avisos.') + '</p></section>';
    var dias = fechas.map(function (f) { return { fecha: f, av: hav[f] }; }), t = { tot: 0, avisados: 0, manual: 0, auto: 0 };
    dias.forEach(function (d) { if (d.av) ['tot', 'avisados', 'manual', 'auto'].forEach(function (k) { t[k] += d.av[k] || 0; }); });
    var conDatos = dias.filter(function (d) { return d.av && d.av.tot; });
    if (!conDatos.length) return '<section class="h-bloque"><h3>Clientes avisados</h3><p class="h-vacio">No hay datos de la app de choferes en estos días.</p></section>';
    var ult = conDatos[conDatos.length - 1];
    return '<section class="h-bloque"><div class="h-kpis"><div class="cifra"><b>' + pct(t.avisados, t.tot) + '</b><span>clientes avisados en el período, ' + t.avisados + ' de ' + t.tot + ' (sin supermercados)</span></div>' +
      '<div class="cifra"><b>' + pct(ult.av.avisados, ult.av.tot) + '</b><span>último día (' + ult.fecha.slice(8, 10) + '/' + ult.fecha.slice(5, 7) + ')</span></div>' +
      '<div class="cifra"><b>' + t.manual + ' · ' + t.auto + '</b><span>avisos por WhatsApp del chofer · automáticos</span></div></div>' +
      '<h3>Clientes avisados de que su pedido iba en camino (% sin supermercados)</h3><div class="h-scroll">' + graficoAvisos(dias) + '</div>' +
      '<p class="h-nota">Barra completa: avisados por WhatsApp del chofer o por aviso automático (un cliente cuenta una vez aunque tenga los dos). Parte naranja oscura: aviso automático (AVISAME). "–": día sin datos de la app de choferes.</p></section>';
  }
  function filasHist(csv, campos) {
    return leerCSV(csv || '').slice(1).filter(function (f) { return f[0]; }).map(function (f) {
      var o = {};
      campos.forEach(function (c, i) { o[c] = f[i] == null ? '' : String(f[i]).trim(); });
      var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(o.fecha);
      if (m) o.fecha = m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
      o.fecha = o.fecha.slice(0, 10);
      ['pedidos', 'ok', 'fuera', 'sinhora', 'vencido', 'pend', 'rech'].forEach(function (k) { if (k in o) o[k] = +o[k] || 0; });
      return o;
    });
  }

  // Gráfico de barras del OT diario de la flota (SVG).
  function graficoOT(dias) {
    if (!dias.length) return '<p class="h-vacio">Todavía no hay días guardados en este rango.</p>';
    var W = Math.max(640, dias.length * 34), H = 220, pad = { l: 40, r: 10, t: 22, b: 34 };
    var bw = (W - pad.l - pad.r) / dias.length, y = function (v) { return pad.t + (1 - v) * (H - pad.t - pad.b); };
    var g = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" class="h-graf" role="img" aria-label="OT diario de la flota">';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (v) {
      g += '<line x1="' + pad.l + '" x2="' + (W - pad.r) + '" y1="' + y(v) + '" y2="' + y(v) + '" class="h-grid"/><text x="' + (pad.l - 6) + '" y="' + (y(v) + 4) + '" class="h-eje" text-anchor="end">' + Math.round(v * 100) + '%</text>';
    });
    dias.forEach(function (d, i) {
      var v = d.pedidos ? d.ok / d.pedidos : 0, x = pad.l + i * bw + bw * 0.18, w = bw * 0.64;
      var cls = v >= 0.9 ? 'b-ok' : v >= 0.75 ? 'b-med' : 'b-mal';
      g += '<rect x="' + x + '" y="' + y(v) + '" width="' + w + '" height="' + (y(0) - y(v)) + '" class="' + cls + '" rx="2"><title>' + d.fecha + ': OT ' + Math.round(v * 100) + '% (' + d.ok + ' de ' + d.pedidos + ' a tiempo, ' + d.camiones + ' camiones)</title></rect>';
      if (dias.length <= 31) g += '<text x="' + (x + w / 2) + '" y="' + (y(v) - 5) + '" class="h-val" text-anchor="middle">' + Math.round(v * 100) + '</text>';
      if (dias.length <= 16 || i % Math.ceil(dias.length / 16) === 0) g += '<text x="' + (x + w / 2) + '" y="' + (H - 12) + '" class="h-eje" text-anchor="middle">' + d.fecha.slice(8, 10) + '/' + d.fecha.slice(5, 7) + '</text>';
    });
    return g + '</svg>';
  }

  function pintarHistorico() {
    var el = $('historico');
    if (!el) return;
    var h = '<div class="h-cab"><div><h2>Histórico de OT</h2><p>Pedidos entregados dentro de su ventana horaria sobre el total de pedidos de cada día. Los datos quedan en la hoja <a href="' + HOJA_HIST_URL + '" target="_blank" rel="noopener">Histórico OT</a>.</p></div>' +
      '<div class="h-ctrl"><label>Período <select id="h-dias">' + [7, 30, 90, 365].map(function (n) { return '<option value="' + n + '"' + (hcfg.dias === n ? ' selected' : '') + '>Últimos ' + n + ' días</option>'; }).join('') + '</select></label>' +
      '<button type="button" id="h-leer"' + (hleyendo ? ' disabled' : '') + '>' + (hleyendo ? 'Leyendo…' : 'Actualizar histórico') + '</button>' +
      '<button type="button" id="h-guardar"' + (hguardando ? ' disabled' : '') + '>' + (hguardando ? 'Guardando…' : 'Guardar el día ahora') + '</button></div></div>';
    if (herr) h += '<div class="err">' + esc(herr) + '</div>';
    if (hmsg) h += '<p class="h-msg">' + esc(hmsg) + '</p>';
    if (!hcfg.url) h += '<div class="h-setup"><h3>Configurar el guardado (una sola vez)</h3><ol>' +
      '<li>Abrí la hoja <a href="' + HOJA_HIST_URL + '" target="_blank" rel="noopener">Histórico OT</a> y entrá a <b>Extensiones → Apps Script</b>.</li>' +
      '<li>Borrá lo que aparece y pegá todo el código del archivo <a href="https://drive.google.com/file/d/1fqx8tlNRBFWFlebCBAclVuUMPtxloKUg/view" target="_blank" rel="noopener">Codigo.gs</a> (está en la misma carpeta de Drive). Guardá con el ícono del disquete.</li>' +
      '<li>Tocá <b>Implementar → Nueva implementación</b>, elegí el tipo <b>Aplicación web</b>, con <b>Ejecutar como: Yo</b> y <b>Quién tiene acceso: Cualquier persona</b>. Autorizá los permisos que pide Google.</li>' +
      '<li>Copiá la <b>URL de la aplicación web</b> (termina en /exec) y pegala acá:</li></ol>' +
      '<div class="h-url"><input id="h-url" placeholder="https://script.google.com/macros/s/…/exec"><button type="button" id="h-url-ok">Guardar dirección</button></div>' +
      '<p class="h-nota">La dirección queda guardada en este Chrome. Cada PC que tenga el reporte abierto guarda los datos del día; si varias lo tienen abierto, queda el último envío. El mismo script actualiza una vez por día la base de clientes desde Chess.</p></div>';
    else h += '<p class="h-estado">Guardado automático activo en este Chrome' + (hcfg.ultimo ? ', último envío a las ' + hhmm(hcfg.ultimo) : '') + '. <button type="button" class="h-link" id="h-url-cambiar">Cambiar dirección del script</button></p>' +
      '<p class="h-nota">Si cambia el código del script (archivo <a href="https://drive.google.com/file/d/1fqx8tlNRBFWFlebCBAclVuUMPtxloKUg/view" target="_blank" rel="noopener">Codigo.gs</a>): pegalo en Apps Script, guardá y tocá <b>Implementar → Administrar implementaciones → lápiz → Versión: Nueva versión → Implementar</b>. Así la dirección no cambia.</p>';

    if (hdat) {
      var porDia = {}, porCam = {}, porCli = {};
      hdat.camiones.forEach(function (r) {
        var d = (porDia[r.fecha] = porDia[r.fecha] || { fecha: r.fecha, pedidos: 0, ok: 0, camiones: 0 });
        d.pedidos += r.pedidos; d.ok += r.ok; d.camiones++;
        var c = (porCam[r.patente] = porCam[r.patente] || { patente: r.patente, chofer: r.chofer, dias: 0, pedidos: 0, ok: 0, fuera: 0, vencido: 0 });
        c.dias++; c.pedidos += r.pedidos; c.ok += r.ok; c.fuera += r.fuera; c.vencido += r.vencido; if (r.chofer) c.chofer = r.chofer;
      });
      hdat.clientes.forEach(function (r) {
        var k = r.codigo || r.cliente;
        var c = (porCli[k] = porCli[k] || { codigo: r.codigo, cliente: r.cliente, ventana: r.ventana, pedidos: 0, ok: 0, fuera: 0 });
        c.pedidos++; if (r.resultado === 'A tiempo') c.ok++; if (r.resultado === 'Fuera de ventana' || r.resultado === 'Ventana vencida') c.fuera++;
        c.ventana = r.ventana || c.ventana;
      });
      var dias = Object.keys(porDia).sort().map(function (k) { return porDia[k]; });
      var tot = dias.reduce(function (a, d) { a.p += d.pedidos; a.o += d.ok; return a; }, { p: 0, o: 0 });
      var ult = dias[dias.length - 1];
      h += '<section class="h-bloque"><div class="h-kpis"><div class="cifra"><b>' + pct(tot.o, tot.p) + '</b><span>OT del período, ' + tot.o + ' de ' + tot.p + ' pedidos</span></div>' +
        (ult ? '<div class="cifra"><b>' + pct(ult.ok, ult.pedidos) + '</b><span>último día guardado (' + ult.fecha.slice(8, 10) + '/' + ult.fecha.slice(5, 7) + ')</span></div>' : '') +
        '<div class="cifra"><b>' + dias.length + '</b><span>días con datos</span></div></div>' +
        '<h3>OT diario de la flota</h3><div class="h-scroll">' + graficoOT(dias) + '</div><p class="h-nota">Verde: 90% o más. Ámbar: de 75% a 89%. Rojo: menos de 75%.</p></section>';
      h += bloqueBultos(dias.map(function (d) { return d.fecha; })) + bloqueAvisos(dias.map(function (d) { return d.fecha; }));
      var cams = Object.keys(porCam).map(function (k) { return porCam[k]; }).sort(function (a, b) { return (a.pedidos ? a.ok / a.pedidos : 0) - (b.pedidos ? b.ok / b.pedidos : 0); });
      h += '<div class="h-dos"><section class="h-bloque"><h3>OT por camión</h3><table class="cli"><thead><tr><th>Camión</th><th>Chofer</th><th class="n">Días</th><th class="n">Pedidos</th><th class="n">Fuera de ventana</th><th class="n">OT</th></tr></thead><tbody>' +
        cams.map(function (c) { return '<tr><td>' + chapa(c.patente) + '</td><td>' + esc(c.chofer) + '</td><td class="n">' + c.dias + '</td><td class="n">' + c.pedidos + '</td><td class="n">' + (c.fuera + c.vencido) + '</td><td class="n"><b>' + pct(c.ok, c.pedidos) + '</b></td></tr>'; }).join('') +
        '</tbody></table></section>';
      var clis = Object.keys(porCli).map(function (k) { return porCli[k]; }).filter(function (c) { return c.fuera; })
        .sort(function (a, b) { return b.fuera - a.fuera || a.cliente.localeCompare(b.cliente); }).slice(0, 20);
      h += '<section class="h-bloque"><h3>Clientes con más entregas fuera de ventana</h3>' + (clis.length ? '<table class="cli"><thead><tr><th>Cliente</th><th>Ventana</th><th class="n">Fuera</th><th class="n">Pedidos</th><th class="n">OT</th></tr></thead><tbody>' +
        clis.map(function (c) { return '<tr><td><b>' + esc(c.codigo ? c.codigo + ' - ' : '') + esc(c.cliente) + '</b></td><td>' + esc(c.ventana) + '</td><td class="n">' + c.fuera + '</td><td class="n">' + c.pedidos + '</td><td class="n">' + pct(c.ok, c.pedidos) + '</td></tr>'; }).join('') +
        '</tbody></table>' : '<p class="h-vacio">Ningún cliente quedó fuera de ventana en este período.</p>') + '</section></div>';
    } else if (!hleyendo && !herr) h += '<p class="h-vacio">Tocá <b>Actualizar histórico</b> para ver los datos guardados.</p>';
    el.innerHTML = h;
  }
  $('historico').addEventListener('click', function (ev) {
    var t = ev.target;
    if (t.id === 'h-leer') leerHistorico();
    else if (t.id === 'h-guardar') guardarHistorico();
    else if (t.id === 'h-url-cambiar') { hcfg.url = ''; guardarCfgHist(); pintarHistorico(); }
    else if (t.id === 'h-url-ok') {
      var u = $('h-url').value.trim();
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u)) { herr = 'La dirección tiene que ser la de la aplicación web y terminar en /exec.'; pintarHistorico(); return; }
      hcfg.url = u; herr = ''; guardarCfgHist(); guardarHistorico();
    }
  });
  $('historico').addEventListener('change', function (ev) {
    if (ev.target.id === 'h-dias') { hcfg.dias = +ev.target.value; guardarCfgHist(); leerHistorico(); }
  });

  // ---------- eventos ----------
  function alternar(p) { abiertos[p] = !abiertos[p]; pintar(); }
  $('b-todo').addEventListener('click', actualizarTodo);
  $('b-nb').addEventListener('click', function () { if (modoApp()) location.hash = '#choferes'; else actualizar('nextbyn'); });
  $('b-ch').addEventListener('click', function () { actualizar('chess'); });
  $('auto').addEventListener('change', function () { programar(); pintarSub(); });
  // ---------- vista previa de prioridad (hover, foco o toque) ----------
  var pop = document.createElement('div');
  pop.className = 'pp';
  pop.setAttribute('role', 'dialog');
  pop.hidden = true;
  document.body.appendChild(pop);
  var popPat = '', popBtn = null, popFijo = false, popCierre = null;
  function abrirPopover(btn, fijo) {
    clearTimeout(popCierre);
    popBtn = btn; popPat = btn.getAttribute('data-prio'); popFijo = !!fijo;
    pop.innerHTML = vistaPrioridad(popPat);
    pop.setAttribute('aria-label', 'Prioridad de pedidos pendientes de ' + popPat);
    pop.hidden = false;
    var r = btn.getBoundingClientRect(), w = pop.offsetWidth, hgt = pop.offsetHeight;
    var x = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    var y = r.bottom + 6;
    if (y + hgt > window.innerHeight - 8 && r.top - hgt - 6 > 8) y = r.top - hgt - 6;
    pop.style.left = x + window.scrollX + 'px';
    pop.style.top = y + window.scrollY + 'px';
  }
  function cerrarPopover() { pop.hidden = true; popPat = ''; popBtn = null; popFijo = false; }
  function cerrarLuego() { clearTimeout(popCierre); popCierre = setTimeout(function () { if (!popFijo) cerrarPopover(); }, 180); }
  function refrescarPopover() {
    if (!popPat) return;
    var b = document.querySelector('button.prio[data-prio="' + popPat.replace(/"/g, '') + '"]');
    if (b) abrirPopover(b, popFijo); else cerrarPopover();
  }
  $('contenido').addEventListener('mouseover', function (ev) {
    var b = ev.target.closest && ev.target.closest('button.prio');
    if (b && !popFijo && b !== popBtn) abrirPopover(b, false);
    else if (b) clearTimeout(popCierre);
  });
  $('contenido').addEventListener('mouseout', function (ev) {
    var b = ev.target.closest && ev.target.closest('button.prio');
    if (b && !b.contains(ev.relatedTarget) && !pop.contains(ev.relatedTarget)) cerrarLuego();
  });
  pop.addEventListener('mouseenter', function () { clearTimeout(popCierre); });
  pop.addEventListener('mouseleave', cerrarLuego);
  $('contenido').addEventListener('focusin', function (ev) {
    var b = ev.target.closest && ev.target.closest('button.prio');
    if (b && !popFijo) abrirPopover(b, false);
  });
  $('contenido').addEventListener('focusout', function (ev) {
    var b = ev.target.closest && ev.target.closest('button.prio');
    if (b && !popFijo) cerrarLuego();
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && popPat) { var b = popBtn; cerrarPopover(); if (b) b.focus(); } });
  document.addEventListener('click', function (ev) {
    if (popPat && !pop.contains(ev.target) && !(ev.target.closest && ev.target.closest('button.prio'))) cerrarPopover();
  });
  window.addEventListener('resize', function () { if (popPat) cerrarPopover(); });

  $('contenido').addEventListener('click', function (ev) {
    var bcj = ev.target.closest('button.cerrar-jor');
    if (bcj) {
      ev.stopPropagation();
      var pj = bcj.getAttribute('data-cj'), np = +bcj.getAttribute('data-pend') || 0;
      if (!confirm('¿Cerrás la jornada de ' + pj + ' en la app de choferes?' + (np ? '\nQuedan ' + np + ' clientes pendientes: van a quedar sin visitar.' : '') + '\nSi el chofer sigue usando la app, le va a avisar y va a tener que volver a abrirla.')) return;
      bcj.disabled = true; bcj.textContent = 'Cerrando…';
      LTChoferes.cerrarJornada(pj).then(null, function (e) { alert('No se pudo cerrar la jornada: ' + e.message); bcj.disabled = false; bcj.textContent = 'Cerrar jornada'; });
      return;
    }
    var bd = ev.target.closest('button.dem-edit');
    if (bd) {
      ev.stopPropagation();
      var cod = bd.getAttribute('data-dem'), man = bd.getAttribute('data-man') === '1';
      var v = window.prompt('Demora por visita para ' + bd.getAttribute('data-nom') + ' (minutos).\n' +
        (man ? 'Dejalo vacío para volver a la estimación automática.' : 'Ahora es ' + bd.getAttribute('data-min') + ' min. Dejalo vacío para no cambiarla.'), man ? bd.getAttribute('data-min') : '');
      if (v === null) return;
      v = String(v).trim().replace(',', '.');
      if (v === '' && !man) return;
      if (v !== '' && !(+v >= 0 && +v <= 180)) { alert('Poné un número de minutos entre 0 y 180.'); return; }
      LTChoferes.guardarDemora(cod, v === '' ? null : Math.round(+v * 10) / 10).then(null, function (e) { alert('No se pudo guardar: ' + e.message); });
      return;
    }
    var bp = ev.target.closest('button.prio');
    if (bp) {
      ev.stopPropagation();
      // Clic o toque: deja la vista fija (en el celular no hay hover). Otro clic la cierra.
      if (popFijo && popBtn === bp) cerrarPopover(); else abrirPopover(bp, true);
      return;
    }
    var cl = ev.target.closest('tr.cl');
    if (cl) { var k = cl.getAttribute('data-cl'); clientesAbiertos[k] = !clientesAbiertos[k]; pintar(); return; }
    if (ev.target.closest('button.al-tog')) { alAbierto = !alAbierto; guardarLS(CLAVE_AL, alAbierto); pintar(); return; }
    var ir = ev.target.closest('li[data-ir]');
    if (ir) {
      var p0 = ir.getAttribute('data-ir');
      abiertos[p0] = true; pintar();
      var f = document.querySelector('.fila[data-p="' + p0.replace(/"/g, '') + '"]');
      if (f) f.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    var fila = ev.target.closest('.fila');
    if (fila) alternar(fila.getAttribute('data-p'));
  });
  $('contenido').addEventListener('keydown', function (ev) {
    if (ev.target.closest && ev.target.closest('button.prio')) return;
    var fila = ev.target.closest && ev.target.closest('.fila');
    if (fila && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); alternar(fila.getAttribute('data-p')); }
  });
  $('l-obj').firstChild.textContent = 'Fin objetivo ' + (sabado() ? '(sábados)' : '(lun a vie)');
  $('obj').value = objetivo(new Date());
  $('sin').value = cfg.sinAvance;
  $('demora').value = cfg.demora;
  $('cd-ll').value = cfg.cdLL ? cfg.cdLL.join(', ') : '';
  $('demora').addEventListener('change', function (e) {
    var v = +e.target.value;
    if (!(v >= 0 && v <= 120)) { e.target.value = cfg.demora; return; }
    cfg.demora = v; guardarLS(CLAVE_CFG, cfg); pintar();
  });
  $('cd-ll').addEventListener('change', function (e) {
    var m = /(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/.exec(e.target.value || '');
    if (!e.target.value.trim()) cfg.cdLL = null;
    else if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) cfg.cdLL = [+m[1], +m[2]];
    else { e.target.value = cfg.cdLL ? cfg.cdLL.join(', ') : ''; return; }
    e.target.value = cfg.cdLL ? cfg.cdLL.join(', ') : '';
    guardarLS(CLAVE_CFG, cfg); pintar();
  });
  $('obj').addEventListener('change', function (e) {
    if (!/^\d{1,2}:\d{2}$/.test(e.target.value)) { e.target.value = objetivo(new Date()); return; }
    if (sabado()) cfg.objSab = e.target.value; else cfg.objLV = e.target.value;
    guardarLS(CLAVE_CFG, cfg); pintar();
  });
  $('sin').addEventListener('change', function (e) {
    if (!(+e.target.value > 0)) { e.target.value = cfg.sinAvance; return; }
    cfg.sinAvance = +e.target.value; guardarLS(CLAVE_CFG, cfg); pintar();
  });
  var dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  var meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  function pintarDia() {
    var d0 = fechaDe(selDia);
    $('hoy').textContent = 'CD Neuquén, ' + dias[d0.getDay()] + ' ' + d0.getDate() + ' de ' + meses[d0.getMonth()] + (esHoy() ? '' : selDia > fechaISO() ? ' (próximo día de entrega)' : ' (día anterior)');
    $('f-dia').value = selDia;
    $('b-hoy').hidden = esHoy();
    document.body.classList.toggle('otro-dia', !esHoy());
    $('l-obj').firstChild.textContent = 'Fin objetivo ' + (sabado(d0) ? '(sábados)' : '(lun a vie)');
    $('obj').value = objetivo(d0);
  }
  function cambiarDia(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) d = fechaISO();
    if (d === selDia) return pintarDia();
    selDia = d;
    guardarLS(CLAVE_DIA, { dia: selDia, en: fechaISO() });
    ch = null; errCh = ''; errNb = '';
    nb = modoApp() ? null : esHoy() ? nbNextbyn : null;
    abiertos = {}; clientesAbiertos = {};
    if (window.LTChoferes && LTChoferes.ponerDia) LTChoferes.ponerDia(selDia);
    pintarDia();
    pintar();
    actualizar('chess');
    if (!modoApp()) actualizar('nextbyn');
  }
  $('f-dia').addEventListener('change', function (e) { cambiarDia(e.target.value); });
  $('b-hoy').addEventListener('click', function () { cambiarDia(fechaISO()); });
  pintarDia();
  setInterval(pintarSub, 1000);
  // Redibuja cada minuto para que la línea de "ahora" avance aunque no haya datos nuevos.
  setInterval(function () { if (nb && location.hash !== '#guia') pintar(); }, 60000);

  // ---------- datos para la pestaña Ver en mapa (mapa.js) ----------
  function datosMapa() {
    if (!nb) return null;
    var ahora = ahoraRef();
    var rutas = analizar(nb.cams, ahora).map(function (e) {
      var pat = String(e.patente).toUpperCase();
      var dc = ch && ch.data && ch.data[pat];
      var lista = listaClientes(pat);
      return {
        pat: pat, vehiculo: e.vehiculo || '', sem: e.sem, txt: e.txt, estado: e.estado,
        chofer: dc ? String(dc.chofer || '').replace(/^\d+\s*-\s*/, '') : '',
        clientes: lista.map(function (c) {
          var r = evaluarOT(pat, c, ahora), v = vt && vt.mapa && c.codigo ? vt.mapa[c.codigo] : null;
          var he = c.est ? horaEntrega(pat, c) : null; // hora de la visita (entregados y rechazados)
          return {
            codigo: c.codigo || '', nombre: String(c.cliente || '').replace(/^\s*\d+\s*-\s*/, ''),
            domicilio: c.domicilio || '', localidad: c.localidad || '',
            est: c.est || '', dev: !!r.dev, ll: v ? v.ll : null, st: r.st, riesgo: r.riesgo || '', pos: r.pos || null,
            ventana: r.f.length ? textoVentana(r.f) : (r.nota || 'Sin ventana'),
            hora: he ? hhmm(he.t) : '', t: he ? +new Date(he.t) : null, eta: r.eta ? hhmm(r.eta) : '',
          };
        }),
      };
    });
    return { rutas: rutas, at: nb.at, chAt: ch ? ch.at : null, vtAt: vt ? vt.at : null, sinVentanas: !vt };
  }
  window.LTReporte = { datosMapa: datosMapa, esc: esc, hhmm: hhmm };

  // ---------- pestañas: Tablero / Ver en mapa / Histórico / Guía instalación extensión ----------
  // ---------- Consultas equipo comercial ----------
  // Busca en la base de clientes y en las rutas del día elegido; muestra estado, llegada estimada y ruta.
  var csSel = '';
  function mmhh(m) { m = Math.round(m) % 1440; return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); }
  // Con la pestaña abierta, el resultado se refresca cada minuto (y con cada actualización de datos).
  setInterval(function () { if (!$('consultas').hidden && csSel) csMostrar(csSel); }, 60000);
  function csIndice() {
    var idx = {}, ahora = ahoraRef();
    if (vt && vt.mapa) Object.keys(vt.mapa).forEach(function (cod) { idx[cod] = { cod: cod, nombre: vt.mapa[cod].nombre || '', rutas: [] }; });
    ((nb && nb.cams) || []).forEach(function (cam) {
      var pat = String(cam.patente).toUpperCase();
      listaClientes(pat).forEach(function (c) {
        var cod = c.codigo || String(c.cliente).split(' - ')[0];
        var x = idx[cod] || (idx[cod] = { cod: cod, nombre: '', rutas: [] });
        if (!x.nombre) x.nombre = String(c.cliente).replace(/^\s*\d+\s*-\s*/, '');
        x.rutas.push({ pat: pat, cam: cam, c: c });
      });
    });
    return idx;
  }
  function csBuscar() {
    var q = ($('cs-q').value || '').trim(), lista = $('cs-lista');
    $('cs-dia').textContent = (function () { var d = fechaDe(selDia); return dias[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1); })();
    if (!q) { lista.innerHTML = ''; if (!csSel) $('cs-res').innerHTML = ''; else csMostrar(csSel); return; }
    var idx = csIndice(), pal = q.split(/\s+/).map(nz).filter(Boolean);
    var hits = Object.keys(idx).map(function (k) { return idx[k]; }).filter(function (x) {
      var n = nz(x.nombre);
      return x.cod === q || pal.every(function (p) { return n.indexOf(p) >= 0 || x.cod.indexOf(p) === 0; });
    }).sort(function (a, b) { return (b.cod === q) - (a.cod === q) || (b.rutas.length > 0) - (a.rutas.length > 0) || a.nombre.localeCompare(b.nombre); });
    if (hits.length === 1 || (hits.length && hits[0].cod === q)) { lista.innerHTML = ''; csMostrar(hits[0].cod); return; }
    lista.innerHTML = !hits.length ? '<p class="cs-nada">No se encontró ningún cliente con "' + esc(q) + '" en la base ni en las rutas del día.</p>'
      : hits.slice(0, 25).map(function (x) { return '<button type="button" role="option" class="cs-op" data-cs="' + esc(x.cod) + '"><b>' + esc(x.cod) + '</b> ' + esc(x.nombre) + (x.rutas.length ? '<span class="cs-tiene">con pedido</span>' : '<span class="cs-no">sin pedido</span>') + '</button>'; }).join('') +
        (hits.length > 25 ? '<p class="cs-nada">Hay ' + hits.length + ' coincidencias: escribí más para acotar.</p>' : '');
  }
  // Productos del pedido, visita no concretada (con su respuesta y chat) y descuentos del cliente en el día.
  var CS_EST_NC = { pendiente: 'Esperando respuesta del modulador', gestion: 'En gestión', revisita: 'Re-visita confirmada', norevisitar: 'No re-visitar' };
  function csDetalle(pat, cod) {
    var d = window.LTChoferes && LTChoferes.detalleCliente ? LTChoferes.detalleCliente(pat, cod) : null;
    if (!d) return '';
    var h = '', nf = function (n) { return (Math.round(+n * 100) / 100).toLocaleString('es-AR'); };
    var ncs = (d.nc ? [d.nc] : []).concat(d.ncManual || []);
    if (ncs.length) {
      h += '<section class="cs-blq cs-nc"><h4>Visita no concretada</h4>' + ncs.map(function (n) {
        var est = n.visitado && n.estado !== 'revisita' && n.estado !== 'norevisitar' ? 'Resuelta: el chofer volvió a visitarlo' : CS_EST_NC[n.estado] || n.estado;
        return '<div class="cs-nc-it"><p><b>' + esc(n.motivo || '') + '</b>' + (n.nota ? ': ' + esc(n.nota) : '') + (n.foto && n.foto.id ? ' <button type="button" class="cs-foto" data-ncfoto="' + esc(n.foto.id) + '">🖼 Ver foto</button>' : '') + ' <span class="cs-sub">' + (n.origen === 'manual' ? 'cargada a mano' : (n.chofer ? esc(n.chofer) + ' · ' : '') + hhmm(n.tLocal)) + '</span></p>' +
          '<p><span class="cs-pill-nc ' + esc(n.estado || '') + '">' + esc(est) + '</span>' + (n.respuesta ? ' ' + esc(n.respuesta) : '') + (n.respondio ? ' <span class="cs-sub">(' + esc(n.respondio) + (n.tResp ? ' · ' + hhmm(n.tResp) : '') + ')</span>' : '') + '</p>' +
          (n.mensajes && n.mensajes.length ? '<details><summary>Chat con el chofer (' + n.mensajes.length + ')</summary><ul class="cs-chat">' + n.mensajes.map(function (m) { return '<li><b>' + esc(m.nombre || m.de) + '</b> <span class="cs-sub">' + hhmm(m.tLocal) + '</span>: ' + esc(m.texto) + '</li>'; }).join('') + '</ul></details>' : '') + '</div>';
      }).join('') + '</section>';
    }
    if (d.descuentos.length) {
      var ap = d.descuentos.filter(function (x) { return x.estado === 'aprobado'; }).reduce(function (a, x) { return a + (+x.monto || 0); }, 0);
      h += '<section class="cs-blq cs-desc"><h4>Descuentos' + (ap ? ' <span class="cs-sub">aprobado: $ ' + nf(ap) + '</span>' : '') + '</h4><ul class="cs-lista">' + d.descuentos.map(function (x) {
        var its = x.items && x.items.length ? x.items : x.sku ? [{ sku: x.sku, cantidad: x.cantidad }] : [];
        return '<li><div><b>' + esc(x.motivo || '') + '</b> <span class="cs-sub">' + esc(x.factura || '') + ' · ' + hhmm(x.tLocal) + '</span>' +
          (its.length ? '<span class="cs-sub">' + its.map(function (i) { return esc((i.sku || '') + (i.desc ? ' - ' + i.desc : '')) + (i.cantidad != null || i.bultos != null ? ' (' + esc(cantTxtDesc(i)) + ')' : ''); }).join(' · ') + '</span>' : '') + '</div>' +
          '<div class="cs-der"><span class="cs-pill-d ' + esc(x.estado) + '">' + ({ pendiente: 'Pendiente', aprobado: 'Aprobado', rechazado: 'Rechazado' }[x.estado] || x.estado) + '</span>' + (x.monto != null ? '<b>$ ' + nf(x.monto) + '</b>' : '') + '</div></li>';
      }).join('') + '</ul></section>';
    }
    if (d.facturas && d.facturas.length) {
      var rech = d.visita && d.visita.rechazadas || [];
      h += '<section class="cs-blq"><h4>Detalle del pedido</h4>' + d.facturas.map(function (f) {
        var nc = /NOTA\s*(DE\s*)?CR[EÉ]D|N\.?\s*CR[EÉ]D|CREDITO/i.test(String(f.nro || '')) || +f.importe < 0, re = rech.indexOf(f.nro) >= 0;
        var its = f.items || [], b = its.reduce(function (a, i) { return a + (+i.bultos || 0); }, 0);
        return '<details class="cs-fact"' + (d.facturas.length <= 2 ? ' open' : '') + '><summary><span><b>' + esc(f.nro) + '</b>' + (nc ? ' <span class="cs-pill-d">Nota de crédito</span>' : '') + (re ? ' <span class="cs-pill-d rechazado">Rechazada</span>' : '') + '</span><span class="cs-sub">' + nf(b) + ' bultos · $ ' + nf(Math.abs(+f.importe || 0)) + '</span></summary>' +
          (its.length ? '<table class="cs-tabla"><thead><tr><th>SKU</th><th>Producto</th><th class="n">Bultos</th><th class="n">Importe</th></tr></thead><tbody>' + its.map(function (i) {
            return '<tr><td>' + esc(i.sku) + '</td><td>' + esc(i.desc || '') + '</td><td class="n">' + nf(i.bultos) + '</td><td class="n">$ ' + nf(i.importe) + '</td></tr>';
          }).join('') + '</tbody></table>' : '<p class="cs-sub">Sin detalle de productos.</p>') + '</details>';
      }).join('') + '</section>';
    } else if (!d.facturas) h += '<p class="cs-sub cs-blq">El detalle de productos aparece cuando la hoja de ruta está publicada para la app de choferes.</p>';
    return h;
  }
  function csMostrar(cod) {
    csSel = cod;
    var idx = csIndice(), x = idx[cod], res = $('cs-res'), ahora = ahoraRef();
    var d = fechaDe(selDia), diaTxt = dias[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1);
    if (!x) { res.innerHTML = '<div class="cs-alerta">No se encontró el cliente ' + esc(cod) + '.</div>'; return; }
    var h = '<div class="cs-cab"><span class="cs-cod">' + esc(x.cod) + '</span><h3>' + esc(x.nombre || 'Cliente ' + x.cod) + '</h3></div>';
    if (!nb) h += '<div class="cs-alerta">Todavía no se cargaron las rutas del ' + diaTxt + '. Esperá a que termine la actualización.</div>';
    else if (!x.rutas.length) h += '<div class="cs-alerta"><b>⚠ El cliente no tiene pedido para el ' + diaTxt + '.</b> No figura en ninguna hoja de ruta de ese día.</div>';
    x.rutas.forEach(function (r) {
      var c = r.c, cam = r.cam, pr = proyeccion(r.pat, ahora).porCli[claveCli(c)] || null;
      var ses = window.LTChoferes && LTChoferes.sesionDe ? LTChoferes.sesionDe(r.pat) : null;
      var ruta = modoApp()
        ? (ses && ses.inicio && !ses.fin ? ['abierta', 'Ruta abierta', 'Salió a las ' + hhmm(ses.inicio) + (ses.nombre ? ' · chofer ' + ses.nombre : '')]
          : ses && ses.fin ? ['cerrada', 'Ruta cerrada', 'Cerró a las ' + hhmm(ses.fin)] : ['espera', 'La ruta todavía no salió', ''])
        : (cam.estado === 'ABIERTA' ? ['abierta', 'Ruta abierta', cam.inicio ? 'Salió a las ' + hhmm(cam.inicio) : ''] : cam.estado === 'CERRADA' ? ['cerrada', 'Ruta cerrada', ''] : ['espera', 'La ruta todavía no salió', '']);
      var he = c.est ? horaEntrega(r.pat, c) : null, v = vt && vt.mapa ? vt.mapa[x.cod] : null;
      var llegada = c.est ? (he ? 'Visitado a las ' + hhmm(he.t) : 'Visitado') : pr && pr.eta ? (pr.enCliente ? 'El camión está en el cliente' : '~' + hhmm(pr.eta)) : '—';
      var riesgo = !c.est && pr ? { riesgo: 'Podría llegar fuera de su horario', justo: 'Llegaría justo antes de que cierre su horario', antes: 'Llegaría antes de que abra su horario', vencido: 'Su horario de entrega ya pasó' }[pr.riesgo] || '' : '';
      // Chofer debajo de la patente: el que abrió la ruta en la app y, si todavía no la abrió, el de la planilla de Chess.
      var dc = ch && ch.data && ch.data[r.pat], chofer = (ses && (ses.nombre || ses.usuario)) || cam.chofer || (dc && dc.chofer) || '';
      h += '<div class="cs-ruta"><div class="cs-ruta-cab"><div class="cs-cam">' + chapa(r.pat) + '<span class="cs-chofer">' + (chofer ? esc(chofer) : 'Sin chofer asignado') + '</span></div><span class="cs-est ' + ruta[0] + '">' + ruta[1] + '</span></div>' +
        '<dl class="cs-dl"><dt>Estado del pedido</dt><dd>' + pillEstado(c) + '</dd>' +
        '<dt>' + (c.est ? 'Entrega' : 'Llegada estimada') + '</dt><dd><b class="cs-eta">' + llegada + '</b>' + (riesgo ? '<span class="cs-riesgo">' + riesgo + '</span>' : '') +
          (!c.est && pr && pr.pos ? '<span class="cs-sub">' + (pr.pos === 1 ? 'Es la próxima entrega del camión' : (pr.pos - 1) + ' entregas antes que la suya') + '</span>' : '') + '</dd>' +
        '<dt>Ruta</dt><dd>' + ruta[1] + (ruta[2] ? ' <span class="cs-sub">' + esc(ruta[2]) + '</span>' : '') + '</dd>' +
        '<dt>Horario del cliente</dt><dd>' + esc(v && v.f && v.f.length ? v.f.map(function (w) { return mmhh(w[0]) + ' a ' + mmhh(w[1]); }).join('; ') : v && v.nota ? v.nota : 'Sin horario') + '</dd>' +
        (c.importe ? '<dt>Importe del pedido</dt><dd>$ ' + Math.round(c.importe).toLocaleString('es-AR') + '</dd>' : '') +
        (c.aviso ? '<dt>Aviso al cliente</dt><dd>WhatsApp a las ' + hhmm(c.aviso.t) + ' (llegada informada ' + esc(c.aviso.hora) + ')</dd>' : '') +
        '</dl>' + '<section class="cs-blq cs-nchist" data-nch="' + esc(x.cod) + '" hidden></section>' + csDetalle(r.pat, x.cod) + '</div>';
    });
    if (window.LTUI) LTUI.redibujar(res, h); else res.innerHTML = h;
    csNcHist(res);
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-ncfoto]');
    if (!b || !window.LTChoferes || !LTChoferes.verComprobante) return;
    ev.preventDefault(); LTChoferes.verComprobante(b.getAttribute('data-ncfoto'), 'foto-no-concretada.jpg');
  });
  // "Últimas visitas no concretadas" del cliente (las de días anteriores; las de hoy salen arriba).
  var NCH_EST = { revisita: 'se re-visitó', norevisitar: 'el modulador indicó no volver', gestion: 'en gestión' };
  function csNcHist(res) {
    var L = window.LTChoferes; if (!L || !L.ncHist) return;
    Array.prototype.forEach.call(res.querySelectorAll('[data-nch]'), function (el) {
      var cod = el.getAttribute('data-nch'), hoy = selDia;
      L.ncHist(cod).then(function (v) {
        var l = Object.keys(v || {}).map(function (k) { return v[k]; }).filter(function (n) { return n && n.dia && n.dia < hoy; })
          .sort(function (a, b) { return String(b.dia).localeCompare(String(a.dia)) || (b.tLocal || 0) - (a.tLocal || 0); }).slice(0, 3);
        if (!l.length || !el.isConnected) return;
        el.innerHTML = '<h4>Últimas visitas no concretadas</h4><ul class="cs-lista cs-nch">' + l.map(function (n) {
          return '<li><div><b>' + esc(n.dia.split('-').reverse().slice(0, 2).join('/')) + '</b> · ' + esc(n.motivo || 'Sin motivo') + (n.nota ? ': <i>' + esc(n.nota) + '</i>' : '') +
            '<span class="cs-sub">' + esc([n.chofer, n.pat].filter(Boolean).join(' · ')) + (NCH_EST[n.estado] ? ' · ' + esc(NCH_EST[n.estado]) : '') + (n.respuesta ? ' · Modulador: ' + esc(n.respuesta) : '') + '</span></div></li>';
        }).join('') + '</ul>';
        el.hidden = false;
      });
    });
  }
  $('cs-q').addEventListener('input', function () { csSel = ''; csBuscar(); });
  $('cs-lista').addEventListener('click', function (e) { var b = e.target.closest('[data-cs]'); if (b) { $('cs-lista').innerHTML = ''; csMostrar(b.getAttribute('data-cs')); } });

  // Links apps complementarias: copiar al portapapeles.
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-copiar]');
    if (!b) return;
    var u = b.getAttribute('data-copiar'), listo = function () { var t = b.textContent; b.textContent = '¡Copiado!'; setTimeout(function () { b.textContent = t; }, 1500); };
    if (navigator.clipboard) navigator.clipboard.writeText(u).then(listo, function () { prompt('Copiá el link:', u); }); else prompt('Copiá el link:', u);
  });
  function mostrarVista() {
    var v = location.hash === '#pagos' ? 'pagos' : location.hash === '#noruteados' ? 'noruteados' : location.hash === '#modulacion' ? 'modulacion' : location.hash === '#consultas' ? 'consultas' : location.hash === '#guia' ? 'guia' : location.hash === '#links' ? 'links' : location.hash === '#historico' ? 'historico' : location.hash === '#mapa' ? 'mapa' : location.hash === '#choferes' ? 'choferes' : location.hash === '#supermercados' ? 'supers' : 'tablero';
    $('main').hidden = v !== 'tablero';
    $('guia').hidden = v !== 'guia';
    $('historico').hidden = v !== 'historico';
    $('mapa').hidden = v !== 'mapa';
    $('choferes').hidden = v !== 'choferes' && v !== 'supers'; // App supermercados usa la misma vista, filtrada
    $('consultas').hidden = v !== 'consultas';
    $('modulacion').hidden = v !== 'modulacion';
    $('noruteados').hidden = v !== 'noruteados';
    $('pagos').hidden = v !== 'pagos';
    $('links').hidden = v !== 'links';
    document.body.classList.toggle('ver-guia', v !== 'tablero');
    document.body.classList.toggle('ver-mapa', v === 'mapa');
    document.body.classList.toggle('ver-consultas', v === 'consultas');
    if (v === 'consultas') { csBuscar(); setTimeout(function () { $('cs-q').focus(); }, 50); }
    ['tablero', 'mapa', 'choferes', 'supers', 'historico', 'consultas', 'modulacion', 'noruteados', 'pagos', 'links', 'guia'].forEach(function (k) {
      $('tab-' + k).classList.toggle('act', v === k);
      $('tab-' + k).setAttribute('aria-selected', String(v === k));
    });
    if (v === 'historico') abrirHistorico();
    if (window.LTMapa) window.LTMapa.visible(v === 'mapa');
    if ((v === 'choferes' || v === 'supers') && window.LTChoferes) LTChoferes.abrir($('choferes'), v === 'supers' ? 'super' : 'dist');
    if (v === 'modulacion' && window.LTChoferes && LTChoferes.abrirModulacion) LTChoferes.abrirModulacion($('modulacion'));
    if (v === 'noruteados' && window.LTChoferes && LTChoferes.abrirNoRuteados) LTChoferes.abrirNoRuteados($('noruteados'));
    if (v === 'pagos' && window.LTChoferes && LTChoferes.abrirPagos) LTChoferes.abrirPagos($('pagos'));
  }
  window.addEventListener('hashchange', function () { mostrarVista(); window.scrollTo(0, 0); });
  mostrarVista();

  $('b-base').addEventListener('click', function () { actualizarBase(true); });
  pintarBase();
  pintar();
  consultarVersion();
  actualizarTodo();
})();
