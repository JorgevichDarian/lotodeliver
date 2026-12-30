/* Tablero de ruta — conexión con la app de choferes (Firebase).
   - Publica la hoja de ruta del día (clientes, ubicación, ventana, facturas y SKU de Chess) para la app.
   - Escucha en vivo las visitas, las jornadas, el GPS y los pedidos de descuento.
   - Arma con eso los mismos datos que antes salían de Nextbyn, así el Tablero funciona igual.
   - Pestaña "App choferes": entrar como modulador, responder descuentos, ver camiones y dar de alta choferes. */
/* global LTFirebase */
// Al redibujar una sección con datos nuevos, conserva lo que la persona está haciendo:
// lo escrito en cuadros de texto, el foco y el cursor, los desplegables abiertos y el scroll de las listas.
window.LTUI = (function () {
  var ATR = ['data-keep', 'data-r', 'data-m', 'data-rn', 'data-nrm', 'data-nrc', 'id', 'name'];
  function clave(x) {
    for (var i = 0; i < ATR.length; i++) { var v = x.getAttribute(ATR[i]); if (v) return ATR[i] + '=' + v + (x.type === 'radio' || x.type === 'checkbox' ? '|' + x.value : ''); }
    return null;
  }
  function base(x) { // lo que trae el dibujo (sin lo que tocó la persona)
    if (x.type === 'checkbox' || x.type === 'radio') return x.defaultChecked;
    if (x.tagName === 'SELECT') { for (var i = 0; i < x.options.length; i++) if (x.options[i].defaultSelected) return x.options[i].value; return x.options.length ? x.options[0].value : ''; }
    return x.defaultValue;
  }
  function actual(x) { return x.type === 'checkbox' || x.type === 'radio' ? x.checked : x.value; }
  function textoDet(d) { var s = d.querySelector('summary'); return s ? s.textContent.replace(/[\d()]+/g, '').replace(/\s+/g, ' ').trim() : ''; }
  function claveDet(d, todos) { var t = textoDet(d), n = 0; for (var i = 0; i < todos.length && todos[i] !== d; i++) if (textoDet(todos[i]) === t) n++; return t + '#' + n; }
  function leer(el) {
    var u = { v: {}, det: {}, scroll: {}, foco: null, sel: null };
    if (!el) return u;
    Array.prototype.forEach.call(el.querySelectorAll('input,textarea,select'), function (x) {
      if (x.type === 'file' || x.type === 'hidden' || x.type === 'submit' || x.type === 'button') return;
      var k = clave(x); if (!k) return;
      u.v[k] = { base: base(x), val: actual(x) };
    });
    var a = document.activeElement;
    if (a && el.contains(a) && a !== el) { u.foco = clave(a); try { u.sel = [a.selectionStart, a.selectionEnd]; } catch (e) { /* no aplica */ } }
    var dets = el.querySelectorAll('details');
    Array.prototype.forEach.call(dets, function (d) { u.det[claveDet(d, dets)] = d.open; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-scroll],.ch-chat,.rm-tabla-w,.ch-scroll'), function (x, i) { if (x.scrollTop || x.scrollLeft) u.scroll[i] = [x.scrollTop, x.scrollLeft]; });
    return u;
  }
  function poner(el, u) {
    if (!el || !u) return;
    Array.prototype.forEach.call(el.querySelectorAll('input,textarea,select'), function (x) {
      var k = clave(x), o = k && u.v[k];
      // Solo se devuelve lo que tocó la persona, y si el dibujo nuevo no trae otro valor para ese campo.
      if (!o || o.val === o.base || base(x) !== o.base) return;
      if (x.type === 'checkbox' || x.type === 'radio') x.checked = o.val; else x.value = o.val;
    });
    var dets = el.querySelectorAll('details');
    Array.prototype.forEach.call(dets, function (d) { var k = claveDet(d, dets); if (k in u.det) d.open = u.det[k]; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-scroll],.ch-chat,.rm-tabla-w,.ch-scroll'), function (x, i) { if (u.scroll[i]) { x.scrollTop = u.scroll[i][0]; x.scrollLeft = u.scroll[i][1]; } });
    if (u.foco) {
      var f = null;
      Array.prototype.forEach.call(el.querySelectorAll('input,textarea,select,button'), function (x) { if (!f && clave(x) === u.foco) f = x; });
      if (f && document.activeElement !== f) { try { f.focus({ preventScroll: true }); if (u.sel && u.sel[0] != null) f.setSelectionRange(u.sel[0], u.sel[1]); } catch (e) { /* no aplica */ } }
    }
  }
  // Reemplaza el contenido de el con html (o corre fn) conservando lo anterior. Si no cambió nada, no toca la página.
  function redibujar(el, html, fn) {
    if (!el) return;
    if (html != null && el.__ltHtml === html && el.__ltDom === el.innerHTML) return false; // mismo contenido y nadie lo tocó
    var u = leer(el);
    if (html != null) { el.innerHTML = html; el.__ltHtml = html; }
    if (fn) fn();
    poner(el, u);
    if (html != null) el.__ltDom = el.innerHTML;
    return true;
  }
  return { leer: leer, poner: poner, redibujar: redibujar };
})();
(function () {
  'use strict';
  var fb = window.LTFirebase && LTFirebase.crear(window.LT_FIREBASE, { prefijo: 'ldTab' });
  var APP_URL = 'https://jorgevichdarian.github.io/lotodeliver/app/';
  var CLAVE = 'ldTabChoferes';
  var cfg = leer(CLAVE, { fuente: 'app' });
  var DIA = window.LTFirebase ? LTFirebase.dia() : '';
  var sigueHoy = true; // false cuando el Tablero eligió otro día de entrega
  var st = { perfil: null, rutas: null, visitas: {}, sesiones: {}, gps: {}, optimo: {}, nc: {}, desc: {}, descViejos: {}, usuarios: null, error: '', at: null, pub: leer('ldTabPublicado', {}) };
  var oyentes = [], timer = null, raiz = null, publicando = false;

  function leer(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hhmm(t) { if (!t) return '—'; var d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function hace(t) { if (!t) return '—'; var m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'recién' : m < 60 ? 'hace ' + m + ' min' : 'hace ' + Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; }
  function chapa(p) {
    var h = '<span class="chapa"><span>' + esc(patBase(p)) + '</span></span>', t = tipoDer(p);
    return t ? '<span class="chapa-pend">' + h + '<b class="cartel-pend' + (t === 'rec' ? ' rec' : '') + '">' + (t === 'rec' ? 'Recarga' : 'Pendientes') + '</b></span>' : h;
  }
  // Repartos derivados de un camión (otra ruta del mismo día, con su cartel):
  // {PAT}-PEND = clientes que quedaron sin visita en días anteriores; {PAT}-REC = clientes que el modulador pasó a recarga.
  var SUF_DER = { pend: '-PEND', rec: '-REC' }, SUF_PEND = SUF_DER.pend, SUF_REC = SUF_DER.rec;
  function tipoDer(p) { p = String(p || ''); for (var k in SUF_DER) { var s = SUF_DER[k]; if (p.length > s.length && p.slice(-s.length) === s) return k; } return ''; }
  function esPend(p) { return tipoDer(p) === 'pend'; }
  function esRec(p) { return tipoDer(p) === 'rec'; }
  function patBase(p) { var t = tipoDer(p); return t ? String(p).slice(0, -SUF_DER[t].length) : String(p == null ? '' : p); }
  function avisarCambio() { st.at = Date.now(); if (api.alCambiar) api.alCambiar(); pintar(); pintarPagos(); }
  function esModulador() { return !!(st.perfil && st.perfil.rol === 'modulador'); }

  // ---------- sesión ----------
  function conectar() {
    if (!fb || !fb.sesion()) { pintar(); return; }
    fb.get('usuarios/' + fb.sesion().uid).then(function (p) {
      if (!p) { st.error = 'Tu usuario no está habilitado en la app.'; fb.salir(); pintar(); return; }
      st.perfil = p; st.error = '';
      escuchar();
      pintar();
      if (rm.el && !rm.el.hidden) api.abrirModulacion(rm.el);
      setTimeout(revisarCierres, 5000);
      setTimeout(function () { prepararPush(); revisarAvisosAuto(); }, 6000);
      setTimeout(limpiarComprobantes, 15000);
      setTimeout(cargarHorasHistoricas, 20000);
    }, function (e) { st.error = e.message; pintar(); });
  }
  // Hora habitual de entrega: la app guarda la hora de cada entrega exitosa en horasEntrega/{cliente}.
  // Una sola vez, el Tablero de un modulador carga las de los últimos 45 días para que la ruta óptima
  // ya tenga con qué trabajar desde el primer día.
  function cargarHorasHistoricas() {
    if (!fb || !fb.sesion() || !esModulador() || !window.LTFirebase) return;
    fb.get('horasEntregaInit').then(function (ya) {
      if (ya) return;
      var hoy = LTFirebase.dia(), dias = [];
      for (var i = 1; i <= 45; i++) dias.push(diaMas(hoy, -i));
      var out = {}, n = 0;
      return dias.reduce(function (cad, d) {
        return cad.then(function () {
          return fb.get('dias/' + d + '/visitas').then(function (v) {
            Object.keys(v || {}).forEach(function (pat) {
              Object.keys(v[pat] || {}).forEach(function (cod) {
                var x = v[pat][cod];
                if (/^BROMA-/.test(cod) || !x || !(x.estado === 'entregado' || x.estado === 'parcial') || !x.tLocal) return;
                var t = new Date(x.tLocal); out[cod + '/' + d + '_' + pat] = { m: t.getHours() * 60 + t.getMinutes(), dia: d }; n++;
              });
            });
          }, function () { /* día sin datos */ });
        });
      }, Promise.resolve()).then(function () {
        var ks = Object.keys(out), lotes = [];
        for (var j = 0; j < ks.length; j += 400) lotes.push(ks.slice(j, j + 400));
        return lotes.reduce(function (cad, l) { return cad.then(function () { var b = {}; l.forEach(function (k) { b[k] = out[k]; }); return fb.patch('horasEntrega', b); }); }, Promise.resolve());
      }).then(function () { return fb.put('horasEntregaInit', { t: fb.AHORA, por: st.perfil.nombre || fb.sesion().usuario, entregas: n, dias: 45 }); });
    }).then(null, function () { /* se reintenta la próxima vez que se abra el Tablero */ });
  }
  // Los comprobantes de pago (fotos y PDF) se guardan 14 días: ocupan casi todo el espacio de la base.
  // Una vez por día, el Tablero de un modulador borra los más viejos (el registro del pago queda).
  var DIAS_COMP = 14;
  // Versión publicada de la app de choferes (para avisar qué camiones tienen una vieja).
  var verAppActual = '';
  function leerVerApp() {
    fetch('https://jorgevichdarian.github.io/lotodeliver/app/version.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && j.v && j.v !== verAppActual) { verAppActual = j.v; pintarCamiones(); } }, function () {});
  }
  setTimeout(leerVerApp, 3000); setInterval(leerVerApp, 10 * 6e4);
  function limpiarComprobantes() {
    if (!fb || !fb.sesion() || !esModulador() || !window.LTFirebase) return;
    var hoy = LTFirebase.dia(), lim = diaMas(hoy, -DIAS_COMP);
    try { if (localStorage.getItem('ldCompLimpio') === hoy) return; } catch (e) { /* sin almacenamiento */ }
    fb.get('comprobantes', '&shallow=true').then(function (v) {
      var viejos = Object.keys(v || {}).filter(function (k) { var d = k.slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) && d < lim; });
      if (!viejos.length) return;
      // De a 50 por pedido, para no mandar todo junto.
      var lotes = [];
      for (var i = 0; i < viejos.length; i += 50) lotes.push(viejos.slice(i, i + 50));
      return lotes.reduce(function (cad, l) {
        return cad.then(function () { var b = {}; l.forEach(function (k) { b[k] = null; }); return fb.patch('comprobantes', b); });
      }, Promise.resolve());
    }).then(function () { try { localStorage.setItem('ldCompLimpio', hoy); } catch (e) { /* sin almacenamiento */ } }, function () { /* se reintenta la próxima vez */ });
  }
  function escuchar() {
    cerrar();
    st.descOk = st.diaOk = false; conocidos = null; // el aviso sonoro arranca de cero
    var d = 'dias/' + DIA + '/';
    var err = function (e) { st.error = e.message; pintar(); };
    // Una sola conexión en vivo para todo el día. El navegador abre como mucho 6 conexiones a la vez
    // con Firebase: con una por cada dato (visitas, sesiones, GPS, …) se llenaban y los guardados
    // (publicar la hoja de ruta, responder avisos) quedaban esperando para siempre.
    var firmas = {};
    function cambio(k, v) { var f = JSON.stringify(v || {}); if (firmas[k] === f) return false; firmas[k] = f; return true; }
    oyentes = [
      fb.escuchar('dias/' + DIA, function (v) {
        v = v || {};
        var cv = cambio('visitas', v.visitas), cs = cambio('sesiones', v.sesiones), co = cambio('optimo', v.optimo), cn = cambio('nc', v.noconcretadas), cc = cambio('com', v.comodatos), cm = cambio('ncman', v.ncmanual), ca = cambio('avAuto', v.avisosAuto), ck = cambio('check', v.checklist) | cambio('checkC', v.checklistCierre), cg = cambio('gps', v.gps), cnr = cambio('nr', v.noruteados), cpg = cambio('pagos', v.pagos), cpd = cambio('pend', v.pendientes), cof = cambio('ordenM', v.ordenManual);
        st.diaOk = true;
        var cr = cambio('rutas', v.rutas); if (cr) st.rutas = v.rutas || {};
        st.visitas = v.visitas || {}; st.sesiones = v.sesiones || {}; st.optimo = v.optimo || {}; st.nc = v.noconcretadas || {}; st.com = v.comodatos || {}; st.ncman = v.ncmanual || {}; st.avAuto = v.avisosAuto || {}; st.check = v.checklist || {}; st.checkC = v.checklistCierre || {}; st.gps = v.gps || {}; st.nr = v.noruteados || {}; st.pagos = v.pagos || {}; st.pend = v.pendientes || {}; st.ordenM = v.ordenManual || {};
        if (cn) { pintarBadge(); pintarNC(); }
        if (cv) { pintarBadge(); pintarRechazos(); }
        if (cc) { pintarBadge(); pintarComodatos(); }
        if (cm) pintarKpis();
        if (ca) pintarCamiones();
        if (cs || ca) setTimeout(revisarAvisosAuto, 500);
        if (cg) { if (api.alGps) api.alGps(); pintarCamiones(); }
        if (cnr) { pintarNR(); if (api.alCambiar) api.alCambiar(); }
        if (cpg || cv || cr) pintarPagos();
        setTimeout(capturarNR, 0);
        setTimeout(traerPendientes, 0);
        if (cn || cm) setTimeout(syncNcCli, 0);
        if (cn) setTimeout(revisarAvisosMod, 1500);
        setTimeout(backfillNcCli, 5000);
        if (cpd || cr) setTimeout(curarPend, 0);
        if (cv || cs || co || cn || cr || ca || ck || cpd || cof) avisarCambio();
        if (ck) { pintarCamiones(); pintarBadge(); }
      }, err),
      fb.escuchar('descuentos', function (v) { st.desc = v || {}; st.descOk = true; pintarBadge(); pintarDescuentos(); if (api.alCambiar) api.alCambiar(); setTimeout(revisarAvisosMod, 1500); }, err, '&orderBy=' + encodeURIComponent('"dia"') + '&equalTo=' + encodeURIComponent('"' + DIA + '"')),
    ];
    // La hoja de ruta llega por la misma conexión en vivo del día (no hace falta pedirla aparte).
    leerViejos();
    leerDemoras();
    clearInterval(timer);
    timer = setInterval(function () {
      if (sigueHoy && LTFirebase.dia() !== DIA) { DIA = LTFirebase.dia(); st.rutas = null; escuchar(); return; } // cambió el día
      leerViejos(); leerDemoras();
    }, 5 * 6e4);
    if (esModulador()) fb.get('usuarios').then(function (u) { st.usuarios = u || {}; pintarChoferes(); }, function () {});
  }
  function cerrar() { oyentes.forEach(function (o) { o.cerrar(); }); oyentes = []; clearInterval(timer); }
  function leerRutas() {
    return fb.get('dias/' + DIA + '/rutas').then(function (r) { st.rutas = r || {}; avisarCambio(); }, function (e) { st.error = e.message; pintar(); });
  }
  // Pedidos de descuento de días anteriores que siguen sin respuesta.
  // ---------- demora estimada por cliente ----------
  // demoras/{cliente}/{id} = { d (min), dia, pat }: muestras de check-in → entrega.
  // demoraManual/{cliente} = { min, por, t }: valor fijado por el modulador (manda sobre el historial).
  var MUESTRAS = 10, demVer = 0;
  function leerDemoras() {
    if (!fb || !fb.sesion()) return;
    Promise.all([fb.get('demoras'), fb.get('demoraManual')]).then(function (r) {
      var est = {};
      Object.keys(r[0] || {}).forEach(function (cod) {
        var m = Object.keys(r[0][cod] || {}).map(function (k) { return r[0][cod][k]; }).filter(function (x) { return x && +x.d > 0 && +x.d <= 180; });
        m.sort(function (a, b) { return String(a.dia).localeCompare(String(b.dia)) || (a.t || 0) - (b.t || 0); });
        m = m.slice(-MUESTRAS).map(function (x) { return +x.d; });
        if (!m.length) return;
        // Promedio sin el valor más alto y el más bajo cuando hay 5 o más (descarta visitas raras).
        var s = m.slice().sort(function (a, b) { return a - b; });
        if (s.length >= 5) s = s.slice(1, -1);
        est[cod] = { prom: s.reduce(function (a, b) { return a + b; }, 0) / s.length, n: m.length };
      });
      st.demEst = est; st.demMan = r[1] || {}; demVer++;
      if (rm.el && !rm.el.hidden && rm.datos) pintarModulacion();
      if (api.alCambiar) api.alCambiar();
    }, function () { /* sin permiso todavía: se usa la demora general */ });
  }
  function leerViejos() {
    fb.get('descuentos', '&orderBy=' + encodeURIComponent('"estado"') + '&equalTo=' + encodeURIComponent('"pendiente"')).then(function (v) {
      st.descViejos = {};
      Object.keys(v || {}).forEach(function (k) { if (v[k].estado === 'pendiente' && v[k].dia !== DIA) st.descViejos[k] = v[k]; });
      pintarBadge(); pintarDescuentos();
    }, function () {});
  }

  // ---------- historial de visitas no concretadas por cliente: ncCli/{cod}/{dia}_{pat} ----------
  // La app del chofer lo muestra en la ficha del cliente ("Últimas visitas no concretadas"). La app escribe al
  // crear la no concretada; el Tablero del modulador lo completa con la respuesta y con las cargadas a mano.
  function entradaNc(n, dia) { return { dia: dia, pat: n.pat || null, motivo: n.motivo || null, nota: n.nota || null, chofer: n.chofer || null, estado: n.estado || null, respuesta: n.respuesta || null, tLocal: n.tLocal || null }; }
  function ncDeDia(nc, ncman, dia) {
    var o = {};
    Object.keys(nc || {}).forEach(function (pat) { Object.keys(nc[pat] || {}).forEach(function (cod) { if (!/^BROMA-/.test(cod)) o[cod + '/' + dia + '_' + pat] = entradaNc(Object.assign({ pat: pat }, nc[pat][cod]), dia); }); });
    Object.keys(ncman || {}).forEach(function (id) { var n = ncman[id]; if (n && n.cod) o[n.cod + '/' + dia + '_m_' + id] = entradaNc(n, dia); });
    return o;
  }
  var ncSync = '', ncHistCache = {};
  function syncNcCli() {
    if (!fb || !fb.sesion() || !esModulador()) return;
    var o = ncDeDia(st.nc, st.ncman, DIA), firma = JSON.stringify(o);
    if (firma === ncSync || !Object.keys(o).length) return;
    ncSync = firma;
    fb.patch('ncCli', o).then(null, function () { ncSync = ''; });
  }
  // Una sola vez por PC: carga el historial de los últimos 60 días.
  function backfillNcCli() {
    if (!fb || !fb.sesion() || !esModulador()) return;
    try { if (localStorage.getItem('ldNcCliBack') === '1') return; localStorage.setItem('ldNcCliBack', '1'); } catch (e) { return; }
    var hoy = LTFirebase.dia(), dias = []; for (var i = 1; i <= 60; i++) dias.push(diaMenos(hoy, i));
    (function lote() {
      var t = dias.splice(0, 4); if (!t.length) return;
      Promise.all(t.map(function (d) { return Promise.all([fb.get('dias/' + d + '/noconcretadas'), fb.get('dias/' + d + '/ncmanual')]).then(function (r) { return ncDeDia(r[0], r[1], d); }); }))
        .then(function (os) { var o = Object.assign.apply(null, [{}].concat(os)); return Object.keys(o).length ? fb.patch('ncCli', o) : null; })
        .then(lote, function () { try { localStorage.removeItem('ldNcCliBack'); } catch (e) { } });
    })();
  }

  // ---------- visita cargada por el modulador desde el Tablero ----------
  // Clic derecho sobre un cliente en el Tablero: Entregado o No se entregó (mismos estados que la app:
  // 'entregado' y 'modulado'). Queda en visitas/{PAT}/{cod} como si la cargara el chofer, con porTablero.
  var MOTIVOS_NO_TAB = ['Cerrado', 'Sin dinero', 'Rechaza la mercadería', 'No hizo pedido', 'No se encontró la dirección', 'Otro'];
  function marcarVisita(pat, cod, estado, motivo, nota) {
    if (!esModulador() || DIA !== LTFirebase.dia()) return Promise.resolve(false);
    var x = { estado: estado, motivo: estado === 'modulado' ? motivo || null : null, nota: nota || null, tLocal: Date.now(), t: fb.AHORA,
      uid: fb.sesion().uid, usuario: fb.sesion().usuario, porTablero: (st.perfil && st.perfil.nombre) || fb.sesion().usuario };
    return fb.put('dias/' + DIA + '/visitas/' + pat + '/' + cod, x).then(function () { return true; }, function (e) { alert('No se pudo guardar: ' + e.message); return false; });
  }
  function quitarMarca(pat, cod) {
    var v = st.visitas[pat] && st.visitas[pat][cod];
    if (!v || !v.porTablero || !esModulador()) return Promise.resolve(false);
    return fb.del('dias/' + DIA + '/visitas/' + pat + '/' + cod).then(function () { return true; }, function (e) { alert('No se pudo quitar: ' + e.message); return false; });
  }

  // ---------- orden fijado por el modulador ----------
  // dias/DIA/ordenManual/{PAT}/{cod} = { pos: número de entrega del día (1 = primera), por, t }. La app del
  // chofer recalcula la ruta óptima respetándolo; acá se aplica en el momento sobre el orden que se muestra.
  function conOrdenFijo(pendOrd, fij, nVis) {
    var f = pendOrd.filter(function (c) { return fij[c] && +fij[c].pos > 0; }).sort(function (a, b) { return fij[a].pos - fij[b].pos; });
    if (!f.length) return pendOrd;
    var resto = pendOrd.filter(function (c) { return f.indexOf(c) < 0; });
    f.forEach(function (c) { resto.splice(Math.min(Math.max(0, fij[c].pos - 1 - nVis), resto.length), 0, c); });
    return resto;
  }
  function ordenFijo(pat, cod) { var x = st.ordenM && st.ordenM[pat] && st.ordenM[pat][cod]; return x && +x.pos > 0 ? x : null; }
  function fijarOrden(pat, cod, actual) {
    var r = st.rutas && st.rutas[pat], cli = r && r.clientes && r.clientes[cod];
    if (!cli || !esModulador()) return Promise.resolve(false);
    var vis = st.visitas[pat] || {}, nVis = Object.keys(vis).filter(function (c) { return r.clientes[c]; }).length;
    var nPend = Object.keys(r.clientes).length - nVis, x = ordenFijo(pat, cod);
    var resp = prompt('¿En qué lugar tiene que ir ' + cod + ' ' + (cli.nombre || '') + ' entre los ' + nPend + ' clientes que le faltan a ' + pat + '?\n' +
      '1 = la próxima entrega. Ahora está ' + (actual ? actual + '.º' : 'sin orden') + (x ? ' (fijado)' : '') + '.\n' +
      'Dejalo vacío para quitar el orden fijado y que vuelva a decidir la ruta óptima.', x ? String(Math.max(1, x.pos - nVis)) : (actual ? String(actual) : '1'));
    if (resp === null) return Promise.resolve(false);
    resp = resp.trim();
    var ruta = 'dias/' + DIA + '/ordenManual/' + pat + '/' + cod;
    if (!resp) return x ? fb.del(ruta).then(function () { return true; }, function (e) { alert('No se pudo quitar: ' + e.message); return false; }) : Promise.resolve(false);
    var n = parseInt(resp, 10);
    if (!(n >= 1 && n <= nPend)) { alert('Poné un número entre 1 y ' + nPend + '.'); return Promise.resolve(false); }
    return fb.put(ruta, { pos: nVis + n, por: (st.perfil && st.perfil.nombre) || fb.sesion().usuario, t: fb.AHORA })
      .then(function () { return true; }, function (e) { alert('No se pudo guardar el orden: ' + e.message); return false; });
  }

  // ---------- ruta óptima (calculada en la app) ----------
  // Planes del camión en orden de cálculo: [{ tLocal, orden: [códigos], km, fin, … }].
  function planes(pat) {
    var x = st.optimo[pat] || {};
    return Object.keys(x).map(function (k) { return x[k]; }).filter(function (p) { return p && p.orden && p.orden.length && p.tLocal; })
      .sort(function (a, b) { return a.tLocal - b.tLocal; });
  }
  // Cumplimiento: de las visitas hechas después de calcular una ruta óptima, cuántas fueron al cliente
  // que seguía en esa ruta. "El que seguía" = el próximo no visitado después del último visitado con
  // ese mismo plan (así saltear un cliente cuenta una sola vez, no corre toda la secuencia).
  function cumplimiento(pat, vis) {
    var P = planes(pat), r = { ok: 0, n: 0, fuera: [] };
    if (!P.length) return r;
    var hechas = Object.keys(vis).map(function (cod) { return { cod: cod, t: vis[cod].tLocal || 0 }; }).filter(function (v) { return v.t; })
      .sort(function (a, b) { return a.t - b.t; });
    var visto = {}, prevPlan = null, prev = null;
    hechas.forEach(function (v) {
      var plan = null;
      for (var i = P.length - 1; i >= 0; i--) if (P[i].tLocal <= v.t) { plan = P[i]; break; }
      if (plan && plan.orden.indexOf(v.cod) >= 0) {
        if (plan !== prevPlan) prev = null;
        var o = plan.orden, desde = prev ? o.indexOf(prev) + 1 : 0, esperado = null;
        for (var j = 0; j < o.length && !esperado; j++) { var c = o[(desde + j) % o.length]; if (!visto[c]) esperado = c; }
        r.n++;
        if (esperado === v.cod) r.ok++; else r.fuera.push(v.cod);
        prev = v.cod; prevPlan = plan;
      }
      visto[v.cod] = 1;
    });
    return r;
  }

  // ---------- datos para el Tablero (mismo formato que Nextbyn) ----------
  function datosNb() {
    if (!st.rutas) return null;
    var cams = [], p = {}, n = 0;
    Object.keys(st.rutas).sort().forEach(function (pat) {
      var r = st.rutas[pat], s = st.sesiones[pat], vis = st.visitas[pat] || {}, cli = {};
      var c = { e: 0, p: 0, r: 0, pend: 0 };
      // Pendientes en el orden de la última ruta óptima (los que no están en ella, después, en el orden de la hoja).
      var P = planes(pat), ult = P.length ? P[P.length - 1] : null, posOpt = {}, fij = (st.ordenM && st.ordenM[pat]) || {};
      if (ult || Object.keys(fij).length) {
        var pendOrd = Object.keys(r.clientes || {}).filter(function (cod) { return !vis[cod]; }).sort(function (a, b) {
          var pa = ult ? ult.orden.indexOf(a) : -1, pb = ult ? ult.orden.indexOf(b) : -1;
          return (pa < 0 ? 1e4 + (r.clientes[a].n || 0) : pa) - (pb < 0 ? 1e4 + (r.clientes[b].n || 0) : pb);
        });
        pendOrd = conOrdenFijo(pendOrd, fij, Object.keys(vis).filter(function (c) { return r.clientes && r.clientes[c]; }).length);
        pendOrd.forEach(function (cod, i) { posOpt[cod] = i + 1; });
      }
      Object.keys(r.clientes || {}).forEach(function (cod) {
        var x = r.clientes[cod], v = vis[cod];
        var est = !v ? '' : v.estado === 'entregado' ? 'ENTREGADO' : v.estado === 'parcial' ? 'ENTREGA PARCIAL' : 'RECHAZADO';
        if (!v) c.pend++; else if (v.estado === 'entregado') c.e++; else if (v.estado === 'parcial') c.p++; else c.r++;
        cli[cod] = {
          nombre: x.nombre, domicilio: x.domicilio, estado: est, hora: v ? v.tLocal || v.t : null, seq: posOpt[cod] || x.n, n: x.n, optPos: posOpt[cod] || null,
          demora: v && v.demora != null ? v.demora : null,
          enCliente: !v && s && s.checkin && s.checkin.cod === cod && !s.fin ? s.checkin.tIn : null,
          patAuto: pat,
          aviso: s && s.avisos && s.avisos[cod] ? { t: s.avisos[cod].tLocal, hora: s.avisos[cod].hora, veces: s.avisos[cod].veces || 1 } : null,
          nc: !v && st.nc[pat] && st.nc[pat][cod] ? { estado: st.nc[pat][cod].estado, motivo: st.nc[pat][cod].motivo, nota: st.nc[pat][cod].nota || '', t: st.nc[pat][cod].tLocal } : null,
          motivo: v ? [v.motivo, v.nota].filter(Boolean).join(': ') : '', fuente: 'app', pend: x.pend || null,
        };
        n++;
      });
      p[pat] = cli;
      cams.push({
        patente: pat, estado: !s ? 'SIN INICIAR' : s.fin ? 'CERRADA' : 'ABIERTA',
        vehiculo: s ? 'App: ' + (s.nombre || s.usuario) : 'Sin chofer en la app', inicio: s && s.inicio ? s.inicio : null, cierre: s && s.fin ? s.fin : null,
        entregados: c.e, parciales: c.p, rechazos: c.r, pendientes: c.pend, hechos: c.e + c.p + c.r, total: c.e + c.p + c.r + c.pend, pct: null,
        avisos: s && s.avisos ? Object.keys(s.avisos).length : 0,
        optimo: ult ? { cump: cumplimiento(pat, vis), at: ult.tLocal, km: ult.km, fin: ult.fin, nTarde: ult.nTarde, planes: P.length } : null,
      });
    });
    return { cams: cams, cli: { n: n, p: p, campos: [], colHora: 'app', colSeq: '' }, at: st.at || Date.now(), fuente: 'app' };
  }

  // ---------- publicar la hoja de ruta desde Chess ----------
  function textoVentana(v) {
    if (!v) return 'Sin ventana';
    if (v.f && v.f.length) return v.f.map(function (x) { var a = function (m) { return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); }; return a(x[0]) + ' a ' + a(x[1]); }).join('; ');
    return v.nota || 'Sin ventana';
  }
  // ---------- control bromatológico ----------
  // En Plottier, Cipolletti y Centenario hay que pasar por la oficina de bromatología si el camión lleva
  // más de 3 clientes de esa ciudad. Se agrega como parada fija, antes del primer cliente de esa ciudad.
  var BROMATO = {
    PLOTTIER: { codigo: 'BROMA-PLO', nombre: 'Control bromatológico Plottier', ll: [-38.95463535469641, -68.2373742298305] },
    CIPOLLETTI: { codigo: 'BROMA-CIP', nombre: 'Control bromatológico Cipolletti', ll: [-38.95207878906935, -67.9916307670504] },
    CENTENARIO: { codigo: 'BROMA-CEN', nombre: 'Control bromatológico Centenario', ll: [-38.83227277699123, -68.11656364398223] },
  };
  var BROMATO_VENTANA = '07:30 a 15:30', BROMATO_MIN_CLIENTES = 4, BROMATO_DEMORA = 15;
  function ciudadNorm(x) { return String(x || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function ciudadBromato(loc) { var c = ciudadNorm(loc); return Object.keys(BROMATO).filter(function (k) { return c === k || c.indexOf(k) >= 0; })[0] || ''; }
  function paradasRuta(clientes) {
    var cuenta = {};
    Object.keys(clientes).forEach(function (cod) { var k = ciudadBromato(clientes[cod].localidad); if (k) cuenta[k] = (cuenta[k] || 0) + 1; });
    var out = {};
    Object.keys(cuenta).forEach(function (k) {
      if (cuenta[k] < BROMATO_MIN_CLIENTES) return;
      var b = BROMATO[k];
      out[b.codigo] = { tipo: 'bromato', ciudad: k, nombre: b.nombre, ll: b.ll, ventana: BROMATO_VENTANA, demora: BROMATO_DEMORA, clientes: cuenta[k], domicilio: 'Oficina de bromatología', localidad: k.charAt(0) + k.slice(1).toLowerCase() };
    });
    return Object.keys(out).length ? out : null;
  }
  function armarRutas(ch, vt, nbReal) {
    var out = {};
    Object.keys((ch && ch.data) || {}).forEach(function (pat) {
      var dc = ch.data[pat], prev = (st.rutas && st.rutas[pat] && st.rutas[pat].clientes) || {};
      var seqNb = (nbReal && nbReal.cli && nbReal.cli.p && nbReal.cli.p[pat]) || {};
      var lista = (dc.clientes || []).map(function (c, i) {
        var cod = (/^\s*(\d+)/.exec(c.cliente) || [])[1];
        if (!cod) return null;
        var orden = seqNb[cod] && seqNb[cod].seq != null ? seqNb[cod].seq : prev[cod] && prev[cod].n ? prev[cod].n + 0.5 : 1000 + i;
        return { cod: cod, c: c, orden: orden };
      }).filter(Boolean).sort(function (a, b) { return a.orden - b.orden; });
      var enRec = (st.rutas && st.rutas[pat + SUF_REC] && st.rutas[pat + SUF_REC].clientes) || {};
      lista = lista.filter(function (x) { return !enRec[x.cod]; }); // pasados a recarga desde el Tablero
      var clientes = {};
      lista.forEach(function (x, i) {
        var c = x.c, v = vt && vt.mapa ? vt.mapa[x.cod] : null, facts = {};
        (c.items || []).forEach(function (it) {
          var nro = it.comp || (c.comprobantes && c.comprobantes[0]) || 'Sin número';
          var f = facts[nro] || (facts[nro] = { nro: nro, importe: 0, items: [] });
          f.importe += +it.importe || 0;
          var ya = f.items.filter(function (y) { return y.sku === String(it.articulo); })[0];
          // Precio por bulto de la línea; si el SKU está en dos líneas se guarda el más caro (el de menos descuento).
          var ppb = +it.bultos > 0 ? Math.round((+it.importe || 0) / +it.bultos * 100) / 100 : 0;
          if (ya) { ya.bultos += +it.bultos || 0; ya.importe += +it.importe || 0; if (ppb > (ya.ppb || 0)) ya.ppb = ppb; ya.lineas = (ya.lineas || 1) + 1; }
          else f.items.push({ sku: String(it.articulo), desc: it.desc || '', bultos: +it.bultos || 0, importe: Math.round(+it.importe || 0), ppb: ppb || null, upb: unidadesPorBulto(String(it.articulo) + ' ' + (it.desc || '')) });
        });
        var fl = Object.keys(facts).map(function (k) { facts[k].importe = Math.round(facts[k].importe); return facts[k]; });
        clientes[x.cod] = {
          n: i + 1, nombre: String(c.cliente).replace(/^\s*\d+\s*-\s*/, ''), domicilio: c.domicilio || '', localidad: c.localidad || '',
          // Si este Tablero leyó la base sin teléfonos (por ejemplo, otra PC con la extensión vieja), se
          // conservan los que ya estaban publicados en vez de borrarlos.
          ll: v && v.ll ? v.ll : prev[x.cod] && prev[x.cod].ll || null, ventana: v ? textoVentana(v) : prev[x.cod] && prev[x.cod].ventana || textoVentana(v),
          tel: v && v.tel && v.tel.length ? v.tel : prev[x.cod] && prev[x.cod].tel || null,
          pago: v ? (v.pago === 'cc' ? 'Autorizado (cta. corriente)' : v.pago ? 'Autorizado' : 'No autorizado') : null,
          facturas: fl, importe: Math.round(+c.importe || 0), cajones: Math.round(+c.cajones || 0),
          // Vendedor de Chess (por la ruta de venta del cliente): la app de vendedores filtra por este dato.
          vend: c.vend && c.vend.c ? { c: c.vend.c, n: c.vend.n } : prev[x.cod] && prev[x.cod].vend || null,
        };
      });
      out[pat] = { pat: pat, chofer: String(dc.chofer || '').replace(/^\d+\s*-\s*/, ''), clientes: clientes, paradas: paradasRuta(clientes),
        cargas: (dc.planillas || []).filter(function (x) { return x != null && x !== ''; }).map(String) }; // números de carga (planillas) de Chess
    });
    // Pendientes de días anteriores: van dentro de la ruta del camión (aunque hoy no tenga planilla en Chess).
    Object.keys(st.pend || {}).forEach(function (p) { if (!out[p] && !tipoDer(p)) out[p] = null; });
    var enChess = codsChess(out);
    Object.keys(out).forEach(function (p) { var r = conPend(p, out[p], enChess); if (r) out[p] = r; else delete out[p]; });
    return out;
  }
  // Publica la hoja de ruta camión por camión (rutas/{PAT}) y solo los que cambiaron: con muchos camiones
  // y el detalle de productos, un único envío de todo el día puede tardar más de lo que Firebase espera.
  // Marca de versión de la hoja de ruta: las reglas de Firebase rechazan publicar o borrar una ruta sin
  // ella, así un Tablero con una versión vieja no pisa los pendientes ni borra rutas que no salen de Chess.
  var RUTA_V = 2;
  function borrarRuta(p) { return fb.patch('dias/' + DIA + '/rutas/' + p, { borrar: true }).then(function () { return fb.del('dias/' + DIA + '/rutas/' + p); }); }
  // Antes de publicar se vuelven a leer de Firebase las rutas y los pendientes del día: si la conexión en
  // vivo de esta PC se cortó, no se publica con datos viejos (por ejemplo, con pendientes ya descartados).
  function frescos() {
    return Promise.all([fb.get('dias/' + DIA + '/rutas'), fb.get('dias/' + DIA + '/pendientes')]).then(function (x) {
      st.rutas = x[0] || {}; st.pend = x[1] || {};
    });
  }
  function alLeerChess(ch, vt, nbReal) {
    if (!fb || !fb.sesion() || !esModulador() || publicando || !ch || !ch.data) return;
    if (ch.dia && ch.dia !== DIA) return; // lectura de Chess de otro día
    publicando = true;
    var dia0 = DIA;
    frescos().then(function () { publicando = false; if (DIA === dia0) publicarRutas(ch, vt, nbReal); }, function (e) {
      publicando = false; st.error = 'No se pudo leer Firebase antes de publicar: ' + e.message + '. Se reintenta con la próxima lectura de Chess.'; pintar();
    });
  }
  function publicarRutas(ch, vt, nbReal) {
    var rutas = armarRutas(ch, vt, nbReal), pats = Object.keys(rutas);
    if (!pats.length) return;
    var firmas = {}; pats.forEach(function (p) { firmas[p] = JSON.stringify(rutas[p]); });
    var previas = st.pub.dia === DIA && st.pub.firmas ? st.pub.firmas : {};
    var cambian = pats.filter(function (p) { return previas[p] !== firmas[p] || !(st.rutas && st.rutas[p]) || clavesCli(rutas[p]) !== clavesCli(st.rutas[p]); });
    var sobran = Object.keys(st.rutas || {}).filter(function (p) { return !rutas[p] && !tipoDer(p); }); // pendientes y recargas no salen de Chess
    if (!cambian.length && !sobran.length) return;
    publicando = true; st.pubProg = { hechos: 0, total: cambian.length + sobran.length }; pintarCamiones();
    var ok = Object.assign({}, previas), fallas = [];
    Object.keys(ok).forEach(function (p) { if (!rutas[p]) delete ok[p]; });
    function uno(p, intento) {
      var r = Object.assign({}, rutas[p], { v: RUTA_V, at: fb.AHORA });
      var vieja = st.rutas && st.rutas[p];
      if (vieja && vieja.arrastrada) r.arrastrada = vieja.arrastrada; // si se republica un día anterior, no se pierde la marca de pendientes ya traídos
      return fb.put('dias/' + DIA + '/rutas/' + p, r).then(function () { ok[p] = firmas[p]; }, function (e) {
        if (intento < 2) return new Promise(function (res) { setTimeout(res, 2000 * intento); }).then(function () { return uno(p, intento + 1); });
        fallas.push(p + ' (' + e.message + ')');
      }).then(function () { st.pubProg.hechos++; pintarCamiones(); });
    }
    // De a 3 camiones a la vez.
    var cola = cambian.slice(), trabajos = [];
    function hilo() { var p = cola.shift(); return p ? uno(p, 1).then(hilo) : Promise.resolve(); }
    for (var i = 0; i < 3; i++) trabajos.push(hilo());
    Promise.all(trabajos).then(function () {
      return Promise.all(sobran.map(function (p) { return borrarRuta(p).then(null, function () { /* se reintenta en la próxima lectura */ }); }));
    }).then(function () {
      st.pub = { dia: DIA, firmas: ok, at: Date.now(), n: pats.length - fallas.length };
      guardar('ldTabPublicado', st.pub);
      st.error = fallas.length ? 'No se pudieron publicar ' + fallas.length + ' camiones: ' + fallas.join(', ') + '. Se reintenta solo con la próxima lectura de Chess.' : '';
    }).then(function () { publicando = false; st.pubProg = null; pintar(); });
  }

  // ---------- pestaña App choferes ----------
  // ---------- aviso sonoro: un "ding" corto y suave cuando entra un descuento o una visita no concretada ----------
  var CLAVE_SON = 'ldReporteSonido', sonidoOn = (function () { try { return localStorage.getItem(CLAVE_SON) !== '0'; } catch (e) { return true; } })();
  var actx = null, conocidos = null;
  function contexto() {
    if (!actx) { var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; actx = new AC(); }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  // El navegador deja sonar solo después de un clic en la página: se "despierta" el audio con el primero.
  document.addEventListener('pointerdown', function () { if (sonidoOn) contexto(); }, { once: true, capture: true });
  function ding() {
    if (!sonidoOn) return;
    var c = contexto();
    if (!c) return;
    var t0 = c.currentTime + 0.02, gral = c.createGain();
    gral.gain.value = 0.18; gral.connect(c.destination);
    [[659.25, 0], [987.77, 0.13]].forEach(function (n) { // mi5 → si5: dos notas suaves, ~0,7 s en total
      var o = c.createOscillator(), g = c.createGain();
      o.type = 'sine'; o.frequency.value = n[0];
      g.gain.setValueAtTime(0.0001, t0 + n[1]);
      g.gain.exponentialRampToValueAtTime(1, t0 + n[1] + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + n[1] + 0.55);
      o.connect(g); g.connect(gral);
      o.start(t0 + n[1]); o.stop(t0 + n[1] + 0.6);
    });
  }
  // El sonido es para el equipo que usa este navegador: el de la última pestaña de app que se abrió
  // (App choferes o App supermercados). Si nunca se abrió ninguna, suena por todo.
  function segSonido() { try { return localStorage.getItem('ldSegSonido') || 'todos'; } catch (e) { return 'todos'; } }
  // Suena solo por pedidos nuevos (no al abrir el Tablero ni por los que ya estaban).
  function revisarNuevos() {
    if (!esModulador() || !st.descOk || !st.diaOk) return;
    var sg = segSonido();
    var ids = pendientesRech(sg).map(function (r) { return 'r:' + r.pat + '/' + r.cod + '/' + (r.tLocal || ''); }).concat(Object.keys(st.desc || {}).filter(function (k) { var d = st.desc[k]; return d && d.estado === 'pendiente' && enSeg(d.pat, d.cliente, d.nombreCliente, sg); }).map(function (k) { return 'd:' + k; }).concat(pendientesNC(sg).map(function (n) { return 'n:' + n.pat + '/' + n.cod + '/' + (n.tLocal || ''); }))).concat(pendientesCom(sg).map(function (x) { return 'c:' + x.pat + '/' + x.id; })).concat(Object.keys(st.check || {}).filter(function (p) { return st.check[p] && st.check[p].criticos && st.check[p].criticos.length; }).map(function (p) { return 'k:' + p + '/' + st.check[p].tLocal; })).concat([].concat.apply([], pendientesNC(sg).map(function (n) { return msjsNC(n).filter(function (m) { return m.de === 'chofer'; }).map(function (m) { return 'm:' + n.pat + '/' + n.cod + '/' + m.id; }); })));
    if (conocidos === null) { conocidos = {}; ids.forEach(function (i) { conocidos[i] = 1; }); return; }
    var hay = ids.some(function (i) { return !conocidos[i]; });
    ids.forEach(function (i) { conocidos[i] = 1; });
    if (hay) ding();
  }
  function pintarSonido() {
    var b = document.getElementById('ch-son');
    if (b) { b.textContent = sonidoOn ? '🔔 Sonido de avisos: activado' : '🔕 Sonido de avisos: desactivado'; b.setAttribute('aria-pressed', String(sonidoOn)); }
  }
  function pintarBadge() {
    revisarNuevos();
    pintarKpis();
    [['tab-choferes', 'dist', 'App choferes'], ['tab-supers', 'super', 'App supermercados']].forEach(function (x) { badgeSeg(x[0], x[1], x[2]); });
  }
  function badgeSeg(id, seg, txt) {
    var t = document.getElementById(id);
    if (!t) return;
    var n = pendientes(seg).length, m = pendientesNC(seg).length, rq = pendientesRech(seg).length, cq = pendientesCom(seg).length;
    t.innerHTML = txt + (m ? ' <i class="ch-badge nc" title="' + m + ' visitas no concretadas esperando respuesta">' + m + '</i>' : '') +
      (n ? ' <i class="ch-badge" title="' + n + ' pedidos de descuento esperando respuesta">' + n + '</i>' : '') +
      (rq ? ' <i class="ch-badge rech" title="' + rq + ' rechazos por efectuar">' + rq + '</i>' : '') +
      (cq ? ' <i class="ch-badge com" title="' + cq + ' comodatos por efectuar">' + cq + '</i>' : '');
  }
  // ---------- dos equipos: "App choferes" (distribución) y "App supermercados" ----------
  // Cada pedido, rechazo, visita no concretada o comodato va a la pestaña según el cliente: si es un
  // supermercado (RE_SUPER), a Supermercados; si no, a App choferes. SEG es la pestaña que se está viendo.
  var SEG = 'dist';
  function nombreCli(pat, cod, nombre) {
    var r = st.rutas && st.rutas[pat] && st.rutas[pat].clientes && st.rutas[pat].clientes[cod];
    return (r && r.nombre) || nombre || '';
  }
  // Supermercado: el nombre (cadenas conocidas) o el vendedor de Chess "SUPERMERCADO" (código 90) del cliente.
  function esSuperCli(pat, cod, nombre) {
    var c = st.rutas && st.rutas[pat] && st.rutas[pat].clientes && st.rutas[pat].clientes[cod], v = c && c.vend;
    if (v && (+v.c === 90 || /SUPERMERC/i.test(v.n || ''))) return true;
    return RE_SUPER.test(nombreCli(pat, cod, '')) || RE_SUPER.test(nombre || '');
  }
  function enSeg(pat, cod, nombre, seg) {
    seg = seg || SEG;
    return seg === 'todos' || esSuperCli(pat, cod, nombre) === (seg === 'super');
  }
  function visitasDeSeg(seg) {
    var out = {};
    Object.keys(st.visitas || {}).forEach(function (pat) {
      Object.keys(st.visitas[pat] || {}).forEach(function (cod) { if (enSeg(pat, cod, '', seg)) { (out[pat] = out[pat] || {})[cod] = st.visitas[pat][cod]; } });
    });
    return out;
  }
  function pendientes(seg) {
    var todos = Object.assign({}, st.descViejos, st.desc);
    return Object.keys(todos).map(function (k) { var d = todos[k]; d.id = k; return d; }).filter(function (d) { return d.estado === 'pendiente' && enSeg(d.pat, d.cliente, d.nombreCliente, seg); }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
  }
  // Visitas no concretadas: [{ pat, cod, … }]. Pendientes = sin respuesta y sin visita cargada después.
  function listaNC(seg) {
    var out = [];
    Object.keys(st.nc || {}).forEach(function (pat) {
      Object.keys(st.nc[pat] || {}).forEach(function (cod) {
        if (!enSeg(pat, cod, (st.nc[pat][cod] || {}).nombre, seg)) return;
        var n = Object.assign({}, st.nc[pat][cod]); n.pat = pat; n.cod = cod;
        n.visitado = !!(st.visitas[pat] && st.visitas[pat][cod]);
        out.push(n);
      });
    });
    return out;
  }
  // Abiertas: esperando respuesta o "En gestión" (con chat con el chofer).
  function pendientesNC(seg) {
    return listaNC(seg).filter(function (n) { return (n.estado === 'pendiente' || n.estado === 'gestion') && !n.visitado; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
  }
  function msjsNC(n) {
    return Object.keys(n.chat || {}).map(function (k) { return Object.assign({ id: k }, n.chat[k]); }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
  }
  function htmlChat(n, abierto) {
    var m = msjsNC(n);
    if (!m.length && !abierto) return '';
    return '<div class="ch-chat" role="log" aria-label="Chat con el chofer">' + (m.length ? m.map(function (x) {
      return '<div class="ch-msj ' + (x.de === 'modulador' ? 'yo' : 'el') + '"><span>' + esc(x.texto) + '</span><small>' + esc(x.nombre || (x.de === 'modulador' ? 'Modulador' : 'Chofer')) + ' · ' + hhmm(x.tLocal) + '</small></div>';
    }).join('') : '<p class="ch-sub">Todavía no hay mensajes. El chofer ve este chat en la app, en "No concretadas".</p>') + '</div>' +
      (abierto ? '' : '<p class="ch-chat-cerrado">Chat cerrado</p>');
  }
  function pintarNC() {
    var el = document.getElementById('ch-nc');
    if (!el) return;
    var pend = pendientesNC();
    var resp = listaNC().filter(function (n) { return !((n.estado === 'pendiente' || n.estado === 'gestion') && !n.visitado); }).sort(function (a, b) { return (b.tResp || b.tLocal || 0) - (a.tResp || a.tLocal || 0); });
    var cli = function (n) { var r = st.rutas && st.rutas[n.pat] && st.rutas[n.pat].clientes[n.cod]; return r || {}; };
    var item = function (n, abierto) {
      var c = cli(n), id = n.pat + '/' + n.cod, enG = n.estado === 'gestion';
      var pill = n.visitado ? '<span class="ch-pill">Ya visitado</span>' : n.estado === 'revisita' ? '<span class="ch-pill aprobado">Re-visita</span>' : n.estado === 'norevisitar' ? '<span class="ch-pill rechazado">No re-visitar</span>' : '<span class="ch-pill">Sin respuesta</span>';
      return '<li class="ch-d nc ' + n.estado + '"><div class="ch-d-cab">' + chapa(n.pat) + '<div><b>' + esc(n.cod + ' · ' + (n.cliente || c.nombre || '')) + '</b><span>' + esc(n.chofer || n.usuario) + ' · ' + hhmm(n.tLocal) + (n.intento > 1 ? ' · ' + n.intento + '.º aviso' : '') + '</span></div>' +
        '<div class="ch-d-der">' + chipEspera(n, abierto && !n.visitado, [5, 10]) + (abierto ? (enG ? '<span class="ch-pill gestion">En gestión' + (n.gestiona ? ' · ' + esc(n.gestiona) : '') + '</span>' : '') : pill) + '</div></div>' +
        '<dl><dt>Motivo</dt><dd><b>' + esc(n.motivo) + '</b>' + (n.nota ? ': ' + esc(n.nota) : '') + '</dd>' +
        (n.foto && n.foto.id ? '<dt>Foto</dt><dd><button type="button" class="ch-mini" data-comp="' + esc(n.foto.id) + '" data-nom="foto-' + esc(n.cod) + '.jpg">🖼 Ver foto del chofer</button></dd>' : '') +
        (c.domicilio ? '<dt>Domicilio</dt><dd>' + esc(c.domicilio + (c.localidad ? ', ' + c.localidad : '')) + '</dd>' : '') +
        (c.ventana ? '<dt>Ventana</dt><dd>' + esc(c.ventana) + '</dd>' : '') +
        (c.tel && c.tel.length ? '<dt>Teléfono</dt><dd>' + c.tel.map(function (t) { return esc(t.t); }).join(' / ') + '</dd>' : '') + '</dl>' +
        (abierto && enG ? htmlChat(n, true) + '<form class="ch-chat-f" data-chat="' + esc(id) + '"><input data-keep="c:' + esc(id) + '" maxlength="500" placeholder="Mensaje para el chofer" aria-label="Mensaje para el chofer" autocomplete="off"><button type="submit" class="ch-btn">Enviar</button></form>' : !abierto ? htmlChat(n, false) : '') +
        (abierto ? '<div class="ch-resp"><textarea rows="2" placeholder="' + (enG ? 'Comentario final (opcional)' : 'Mensaje para el chofer (opcional). Ej.: el cliente abre a las 15, pasá después') + '" data-rn="' + esc(id) + '" data-keep="r:' + esc(id) + '"></textarea>' +
          '<div>' + (enG ? '' : '<button type="button" class="ch-btn gest" data-eg="' + esc(id) + '">En gestión</button>') + '<button type="button" class="ch-btn ok" data-rv="' + esc(id) + '">Confirmar re-visita</button><button type="button" class="ch-btn malo" data-nr="' + esc(id) + '">No re-visitar</button></div></div>'
          : (n.respuesta ? '<p class="ch-r">' + esc(n.respondio || '') + ': ' + esc(n.respuesta) + '</p>' : '') + (n.tResp ? '<p class="ch-sub">Respondido ' + hhmm(n.tResp) + '</p>' : '')) + '</li>';
    };
    // Conservar lo que se está escribiendo (mensaje o comentario) y el foco al volver a dibujar.
    var keep = {}, act = document.activeElement, foco = act && act.getAttribute && act.getAttribute('data-keep'), sel = foco && act.selectionStart;
    Array.prototype.forEach.call(el.querySelectorAll('[data-keep]'), function (x) { keep[x.getAttribute('data-keep')] = x.value; });
    var abiertoDet = el.querySelector('.ch-hechos') && el.querySelector('.ch-hechos').open;
    el.innerHTML = (pend.length ? '<ul class="ch-lista">' + pend.map(function (n) { return item(n, true); }).join('') + '</ul>' : '<p class="ch-vacio">No hay visitas no concretadas esperando respuesta.</p>') +
      (resp.length ? '<details class="ch-hechos"' + (abiertoDet ? ' open' : '') + '><summary>Respondidas o resueltas hoy (' + resp.length + ')</summary><ul class="ch-lista">' + resp.map(function (n) { return item(n, false); }).join('') + '</ul></details>' : '');
    Array.prototype.forEach.call(el.querySelectorAll('[data-comp]'), function (b) { b.onclick = function (e) { e.preventDefault(); verComprobante(b.getAttribute('data-comp'), b.getAttribute('data-nom')); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-keep]'), function (x) { var k = x.getAttribute('data-keep'); if (keep[k]) x.value = keep[k]; if (k === foco) { x.focus(); try { x.setSelectionRange(sel, sel); } catch (e) { /* no aplica */ } } });
    Array.prototype.forEach.call(el.querySelectorAll('.ch-chat'), function (c) { c.scrollTop = c.scrollHeight; });
    tickEspera();
    var quien = function () { return st.perfil.nombre || fb.sesion().usuario; };
    Array.prototype.forEach.call(el.querySelectorAll('[data-rv],[data-nr]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-rv') || b.getAttribute('data-nr'), ok = b.hasAttribute('data-rv');
        var txt = (el.querySelector('[data-rn="' + id + '"]') || {}).value || '';
        b.disabled = true;
        fb.patch('dias/' + DIA + '/noconcretadas/' + id, { estado: ok ? 'revisita' : 'norevisitar', respuesta: txt.trim() || null, respondio: quien(), tResp: fb.AHORA, tCambio: Date.now(), uidResp: fb.sesion().uid })
          .then(null, function (e) { alert('No se pudo guardar la respuesta: ' + e.message); b.disabled = false; });
      };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-eg]'), function (b) {
      b.onclick = function () {
        b.disabled = true;
        fb.patch('dias/' + DIA + '/noconcretadas/' + b.getAttribute('data-eg'), { estado: 'gestion', gestiona: quien(), tGestion: fb.AHORA, tCambio: Date.now() })
          .then(null, function (e) { alert('No se pudo guardar: ' + e.message); b.disabled = false; });
      };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-chat]'), function (f) {
      f.onsubmit = function (e) {
        e.preventDefault();
        var id = f.getAttribute('data-chat'), inp = f.querySelector('input'), txt = inp.value.trim();
        if (!txt) return;
        inp.disabled = true;
        fb.post('dias/' + DIA + '/noconcretadas/' + id + '/chat', { de: 'modulador', nombre: quien(), texto: txt, tLocal: Date.now(), t: fb.AHORA, uid: fb.sesion().uid })
          .then(function () { inp.value = ''; delete keep['c:' + id]; }, function (er) { alert('No se pudo enviar: ' + er.message); })
          .then(function () { var i2 = el.querySelector('[data-keep="c:' + id + '"]') || inp; i2.disabled = false; if (i2 === inp) inp.value = ''; i2.value = ''; i2.focus(); });
      };
    });
  }
  function pintar() {
    pintarBadge();
    if (!raiz || raiz.hidden) return;
    if (!fb) {
      raiz.innerHTML = '<div class="ch-card ch-ancho"><h2>Falta conectar la app con Firebase</h2><p>La app de choferes guarda las entregas, la modulación, los descuentos y el GPS en un proyecto de Firebase de la empresa. Todavía no se cargaron sus datos en <code>firebase-config.js</code>. Seguí la guía de instalación (pestaña Guía) para crearlo.</p></div>';
      return;
    }
    if (!fb.sesion() || !st.perfil) {
      raiz.innerHTML = '<div class="ch-card ch-entrar"><h2>Entrar como modulador</h2><p class="ch-sub">Con tu usuario de la app. Desde acá respondés los descuentos, ves los camiones y das de alta choferes.</p>' +
        '<form id="ch-f-entrar"><label>Usuario<input name="u" autocomplete="username" required></label><label>Contraseña<input name="c" type="password" autocomplete="current-password" required></label>' +
        '<p class="ch-error">' + esc(st.error) + '</p><button class="ch-btn" type="submit">Entrar</button></form>' +
        '<details class="ch-primera"><summary>Primera vez: crear la cuenta del modulador</summary><p class="ch-sub">Solo funciona si todavía no hay ningún usuario en la app. La cuenta queda como modulador.</p>' +
        '<form id="ch-f-crear"><label>Tu nombre<input name="n" required></label><label>Usuario<input name="u" required autocapitalize="none"></label><label>Contraseña (6 o más caracteres)<input name="c" type="password" minlength="6" required></label><button class="ch-btn sec" type="submit">Crear cuenta de modulador</button></form></details></div>';
      document.getElementById('ch-f-entrar').onsubmit = function (e) {
        e.preventDefault();
        var f = e.target; f.querySelector('button').disabled = true;
        fb.entrar(f.u.value, f.c.value).then(function () { st.error = ''; conectar(); }, function (er) { st.error = er.message; pintar(); });
      };
      document.getElementById('ch-f-crear').onsubmit = function (e) {
        e.preventDefault();
        var f = e.target, nombre = f.n.value.trim(), u = f.u.value.trim();
        f.querySelector('button').disabled = true;
        fb.crearCuenta(u, f.c.value).then(function () { return fb.entrar(u, f.c.value); })
          .then(function (s) { return fb.put('usuarios/' + s.uid, { nombre: nombre, usuario: s.usuario, rol: 'modulador', alta: fb.AHORA }); })
          .then(function () { st.error = ''; conectar(); }, function (er) { st.error = er.message; if (fb.sesion() && !st.perfil) fb.salir(); pintar(); });
      };
      return;
    }
    var uiPrev = LTUI.leer(raiz);
    raiz.innerHTML =
      '<div class="ch-cab"><div><h2 class="ch-tit">' + (SEG === 'super' ? 'App de choferes · Supermercados' : 'App de choferes') + '</h2><p class="ch-sub">Conectado como <b>' + esc(st.perfil.nombre || fb.sesion().usuario) + '</b> (' + esc(st.perfil.rol) + ')' + (st.error ? ' · <span class="ch-err-txt">' + esc(st.error) + '</span>' : '') + '</p></div>' +
      '<div class="ch-acc"><label class="ch-fuente">Entregas del Tablero: <select id="ch-fuente"><option value="app">App de choferes</option><option value="nextbyn">Nextbyn</option></select></label>' +
      '<button type="button" class="ch-btn sec" id="ch-salir">Salir</button></div></div>' +
      '<p class="ch-link">Enlace de la app para los choferes: <a href="' + APP_URL + '" target="_blank" rel="noopener">' + APP_URL.replace('https://', '') + '</a> <button type="button" class="ch-mini" id="ch-copiar">Copiar</button></p>' +
      '<div class="ch-son-fila"><button type="button" class="ch-son" id="ch-son" aria-pressed="true"></button><button type="button" class="ch-son-prueba" id="ch-son-prueba">Probar</button></div>' +
      '<div class="kpis" id="ch-kpis" aria-label="Indicadores del día"></div>' +
      '<section class="ch-card ch-ancho ch-nc-card" aria-label="Visitas no concretadas"><h3>Visitas no concretadas</h3><p class="ch-sub">El chofer no pudo concretar la visita. Intentá salvar la entrega (por ejemplo, llamando al cliente) y confirmale si vuelve a pasar.</p><div id="ch-nc"></div></section>' +
      '<div class="ch-grid"><div class="ch-col"><section class="ch-card ch-desc-card" aria-label="Pedidos de descuento"><h3>Pedidos de descuento</h3><div id="ch-desc"></div></section>' +
      '<section class="ch-card ch-rech-card" aria-label="Efectuar rechazos"><h3>Efectuar rechazos</h3><p class="ch-sub">Clientes que el chofer marcó como "No se entregó" y facturas rechazadas en una entrega parcial. Es solo para tu control: el chofer no ve esta sección.</p><div id="ch-rech"></div></section>' +
      '<section class="ch-card ch-com-card" aria-label="Efectuar comodatos"><h3>Efectuar comodatos</h3><p class="ch-sub">Comodatos que el chofer pidió para el cliente desde la app (cantidades en bultos).</p><div id="ch-com"></div></section></div>' +
      '<section class="ch-card" aria-label="Camiones"><h3>Camiones hoy</h3><div id="ch-cams"></div></section></div>' +
      (esModulador() ? '<section class="ch-card ch-ancho" aria-label="Usuarios"><h3>Choferes y moduladores</h3><div id="ch-users"></div></section>' : '');
    document.getElementById('ch-fuente').value = cfg.fuente;
    document.getElementById('ch-fuente').onchange = function (e) { cfg.fuente = e.target.value; guardar(CLAVE, cfg); if (api.alCambiar) api.alCambiar(true); };
    document.getElementById('ch-salir').onclick = function () { cerrar(); fb.salir(); st.perfil = null; st.rutas = null; if (api.alCambiar) api.alCambiar(true); pintar(); };
    document.getElementById('ch-copiar').onclick = function () { try { navigator.clipboard.writeText(APP_URL); this.textContent = 'Copiado'; } catch (e) { /* sin portapapeles */ } };
    pintarKpis(); pintarNC(); pintarDescuentos(); pintarRechazos(); pintarComodatos(); pintarCamiones(); pintarChoferes(); pintarSonido();
    LTUI.poner(raiz, uiPrev);
    var bs = document.getElementById('ch-son'), bp = document.getElementById('ch-son-prueba');
    if (bs) bs.onclick = function () { sonidoOn = !sonidoOn; try { localStorage.setItem(CLAVE_SON, sonidoOn ? '1' : '0'); } catch (e) { /* sin almacenamiento */ } pintarSonido(); if (sonidoOn) ding(); };
    if (bp) bp.onclick = function () { var a = sonidoOn; sonidoOn = true; ding(); sonidoOn = a; };
  }
  // ---------- descuentos: monto a descontar (obligatorio) y PDF adjunto ----------
  var adjSel = {}, montoSel = {}, MAX_PDF = 5 * 1024 * 1024;
  function plata(n) { return '$ ' + Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 }); }
  function leerMonto(txt) {
    txt = String(txt == null ? '' : txt).trim().replace(/\$|\s/g, '');
    if (!txt) return null;
    var m = /^(.*)[.,;](\d{1,2})$/.exec(txt); // los centavos son el último separador con 1 o 2 dígitos; el resto, miles
    txt = m ? m[1].replace(/[.,;]/g, '') + '.' + m[2] : txt.replace(/[.,;]/g, '');
    var n = Number(txt);
    return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
  }
  function verAdjunto(id, nombre) {
    var win = window.open('', '_blank');
    fb.get('adjuntos/' + id).then(function (a) {
      if (!a || !a.datos) throw new Error('No se encontró el archivo.');
      var bin = atob(a.datos), u8 = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      var url = URL.createObjectURL(new Blob([u8], { type: 'application/pdf' }));
      if (win) win.location = url; else { var l = document.createElement('a'); l.href = url; l.download = nombre || 'adjunto.pdf'; l.click(); }
    }).catch(function (e) { if (win) win.close(); alert('No se pudo abrir el PDF: ' + e.message); });
  }
  // ---------- efectuar rechazos (control del modulador; el chofer no lo ve) ----------
  // Visitas marcadas "No se entregó" en la app; el modulador las da por completadas o las ignora.
  // Se guarda en la misma visita: dias/{día}/visitas/{PAT}/{cliente}/control = { estado, por, t }.
  function listaRech(seg) {
    var out = [];
    Object.keys(st.visitas || {}).forEach(function (pat) {
      Object.keys(st.visitas[pat] || {}).forEach(function (cod) {
        var v = st.visitas[pat][cod];
        if (!enSeg(pat, cod, '', seg)) return;
        // No se entregó, o entrega parcial con facturas rechazadas (el chofer marcó cuáles entregó).
        if (!v || !(v.estado === 'modulado' || (v.estado === 'parcial' && v.rechazadas && v.rechazadas.length))) return;
        var r = Object.assign({}, v); r.pat = pat; r.cod = cod;
        out.push(r);
      });
    });
    return out;
  }
  function pendientesRech(seg) { return listaRech(seg).filter(function (r) { return !r.control; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); }); }
  function pintarRechazos() {
    var el = document.getElementById('ch-rech');
    if (!el) return;
    var pend = pendientesRech(), hechos = listaRech().filter(function (r) { return r.control; }).sort(function (a, b) { return (b.control.tLocal || 0) - (a.control.tLocal || 0); });
    var item = function (r, abierto) {
      var c = (st.rutas && st.rutas[r.pat] && st.rutas[r.pat].clientes[r.cod]) || {}, fs = c.facturas || [], parc = r.estado === 'parcial';
      if (parc) fs = fs.filter(function (f) { return r.rechazadas.indexOf(f.nro) >= 0; });
      var tot = fs.reduce(function (a, f) { return a + (+f.importe || 0); }, 0);
      var ses = st.sesiones[r.pat];
      return '<li class="ch-d rech' + (r.control ? ' ' + r.control.estado : '') + '"><div class="ch-d-cab">' + chapa(r.pat) + '<div><b>' + esc(r.cod + ' · ' + (c.nombre || '')) + '</b><span>' + esc(r.usuario && ses && ses.uid === r.uid ? ses.nombre || r.usuario : r.usuario || '') + ' · ' + hhmm(r.tLocal) + '</span></div>' +
        // Timer: desde que el chofer marcó el rechazo hasta que se efectuó (objetivo: menos de 7 min).
        '<div class="ch-d-der">' + chipEspera({ tLocal: r.tLocal, tResp: r.control ? r.control.t || r.control.tLocal : 0 }, abierto, [7, 10]) +
        (abierto ? '' : '<span class="ch-pill ' + (r.control.estado === 'completado' ? 'aprobado' : '') + '">' + (r.control.estado === 'completado' ? 'Completado' : 'Ignorado') + '</span>') + '</div></div>' +
        (parc ? '<p class="ch-parcial">Entrega parcial: rechazar solo ' + (r.rechazadas.length === 1 ? 'esta factura' : 'estas ' + r.rechazadas.length + ' facturas') + '</p>' : '') +
        '<dl>' + (parc ? (r.nota ? '<dt>Motivo</dt><dd>' + esc(r.nota) + '</dd>' : '') : '<dt>Motivo</dt><dd><b>' + esc(r.motivo || 'Sin motivo') + '</b>' + (r.nota ? ': ' + esc(r.nota) : '') + '</dd>') +
        (parc && !fs.length ? '<dt>Rechazadas</dt><dd>' + esc(r.rechazadas.join(', ')) + (r.importeRech ? ' <span class="ch-sub">' + plata(r.importeRech) + '</span>' : '') + '</dd>' : '') +
        (parc && r.entregadas && r.entregadas.length ? '<dt>Entregadas</dt><dd class="ch-sub">' + esc(r.entregadas.join(', ')) + '</dd>' : '') +
        (fs.length ? '<dt>' + (parc ? (fs.length > 1 ? 'Rechazadas' : 'Rechazada') : fs.length > 1 ? 'Facturas' : 'Factura') + '</dt><dd>' + fs.map(function (f) { return esc(f.nro) + ' <span class="ch-sub">' + plata(f.importe) + '</span>'; }).join('<br>') + (fs.length > 1 ? '<br><b>Total ' + plata(tot) + '</b>' : '') + '</dd>' : '') +
        (c.domicilio ? '<dt>Domicilio</dt><dd>' + esc(c.domicilio + (c.localidad ? ', ' + c.localidad : '')) + '</dd>' : '') + '</dl>' +
        (abierto ? '<div class="ch-resp"><div><button type="button" class="ch-btn ok" data-rc="' + esc(r.pat + '/' + r.cod) + '">Completado</button><button type="button" class="ch-btn gris" data-ri="' + esc(r.pat + '/' + r.cod) + '">Ignorar</button></div></div>'
          : '<p class="ch-sub">' + (r.control.estado === 'completado' ? 'Completado' : 'Ignorado') + ' por ' + esc(r.control.por || '') + ' a las ' + hhmm(r.control.tLocal) + '</p>') + '</li>';
    };
    el.innerHTML = (pend.length ? '<ul class="ch-lista">' + pend.map(function (r) { return item(r, true); }).join('') + '</ul>' : '<p class="ch-vacio">No hay rechazos por efectuar.</p>') +
      (hechos.length ? '<details class="ch-hechos"><summary>Resueltos hoy (' + hechos.length + ')</summary><ul class="ch-lista">' + hechos.map(function (r) { return item(r, false); }).join('') + '</ul></details>' : '');
    Array.prototype.forEach.call(el.querySelectorAll('[data-rc],[data-ri]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-rc') || b.getAttribute('data-ri'), ok = b.hasAttribute('data-rc');
        b.disabled = true;
        fb.patch('dias/' + DIA + '/visitas/' + id + '/control', { estado: ok ? 'completado' : 'ignorado', por: st.perfil.nombre || fb.sesion().usuario, uid: fb.sesion().uid, t: fb.AHORA, tLocal: Date.now() })
          .then(null, function (e) { alert('No se pudo guardar: ' + e.message); b.disabled = false; });
      };
    });
  }
  // ---------- efectuar comodatos ----------
  // Pedidos del chofer en dias/{día}/comodatos/{PAT}/{id} = { cliente, items:[{art, cantidad}], nota, … }.
  // El modulador los marca completados o los ignora: …/{id}/control = { estado, por, t }.
  function listaCom(seg) {
    var out = [];
    Object.keys(st.com || {}).forEach(function (pat) {
      Object.keys(st.com[pat] || {}).forEach(function (id) {
        var x = Object.assign({}, st.com[pat][id]); x.pat = pat; x.id = id;
        if (x.items && enSeg(pat, x.cliente, x.nombreCliente, seg)) out.push(x);
      });
    });
    return out;
  }
  function pendientesCom(seg) { return listaCom(seg).filter(function (x) { return !x.control; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); }); }
  function pintarComodatos() {
    var el = document.getElementById('ch-com');
    if (!el) return;
    var pend = pendientesCom(), hechos = listaCom().filter(function (x) { return x.control; }).sort(function (a, b) { return (b.control.tLocal || 0) - (a.control.tLocal || 0); });
    var item = function (x, abierto) {
      var c = (st.rutas && st.rutas[x.pat] && st.rutas[x.pat].clientes[x.cliente]) || {};
      return '<li class="ch-d com' + (x.control ? ' ' + x.control.estado : '') + '"><div class="ch-d-cab">' + chapa(x.pat) + '<div><b>' + esc(x.cliente + ' · ' + (x.nombreCliente || c.nombre || '')) + '</b><span>' + esc(x.nombre || x.usuario || '') + ' · ' + hhmm(x.tLocal) + '</span></div>' +
        // Timer: desde que el chofer pidió el comodato hasta que se efectuó (objetivo: menos de 7 min).
        '<div class="ch-d-der">' + chipEspera({ tLocal: x.tLocal, tResp: x.control ? x.control.t || x.control.tLocal : 0 }, abierto, [7, 10]) +
        (abierto ? '' : '<span class="ch-pill ' + (x.control.estado === 'completado' ? 'aprobado' : '') + '">' + (x.control.estado === 'completado' ? 'Completado' : 'Ignorado') + '</span>') + '</div></div>' +
        '<dl><dt>' + (x.items.length > 1 ? 'Artículos' : 'Artículo') + '</dt><dd><ul class="ch-items">' + x.items.map(function (i) { return '<li>' + esc(i.art) + ' — <b>' + esc(i.cantidad) + (+i.cantidad === 1 ? ' bulto' : ' bultos') + '</b></li>'; }).join('') + '</ul></dd>' +
        (x.nota ? '<dt>Comentario</dt><dd>' + esc(x.nota) + '</dd>' : '') +
        (c.domicilio ? '<dt>Domicilio</dt><dd>' + esc(c.domicilio + (c.localidad ? ', ' + c.localidad : '')) + '</dd>' : '') + '</dl>' +
        (abierto ? '<div class="ch-resp"><div><button type="button" class="ch-btn ok" data-cc="' + esc(x.pat + '/' + x.id) + '">Completado</button><button type="button" class="ch-btn gris" data-ci="' + esc(x.pat + '/' + x.id) + '">Ignorar</button></div></div>'
          : '<p class="ch-sub">' + (x.control.estado === 'completado' ? 'Completado' : 'Ignorado') + ' por ' + esc(x.control.por || '') + ' a las ' + hhmm(x.control.tLocal) + '</p>') + '</li>';
    };
    el.innerHTML = (pend.length ? '<ul class="ch-lista">' + pend.map(function (x) { return item(x, true); }).join('') + '</ul>' : '<p class="ch-vacio">No hay comodatos por efectuar.</p>') +
      (hechos.length ? '<details class="ch-hechos"><summary>Resueltos hoy (' + hechos.length + ')</summary><ul class="ch-lista">' + hechos.map(function (x) { return item(x, false); }).join('') + '</ul></details>' : '');
    Array.prototype.forEach.call(el.querySelectorAll('[data-cc],[data-ci]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-cc') || b.getAttribute('data-ci'), ok = b.hasAttribute('data-cc');
        b.disabled = true;
        fb.patch('dias/' + DIA + '/comodatos/' + id + '/control', { estado: ok ? 'completado' : 'ignorado', por: st.perfil.nombre || fb.sesion().usuario, uid: fb.sesion().uid, t: fb.AHORA, tLocal: Date.now() })
          .then(null, function (e) { alert('No se pudo guardar: ' + e.message); b.disabled = false; });
      };
    });
  }
  // Timer de espera de cada pedido de descuento: corre hasta que se responde.
  // Menos de 3 min verde, de 3 a 5 amarillo, más de 5 rojo.
  function inicioDesc(d) { return +d.t || +d.tLocal || 0; }
  // lim = [verde hasta, amarillo hasta] en minutos. Descuentos: 3 y 5. Visitas no concretadas: 5 y 10. Rechazos y comodatos: 7 y 10.
  function chipEspera(d, abierto, lim) {
    lim = lim || [3, 5];
    var t0 = inicioDesc(d); if (!t0) return '';
    var t1 = abierto ? 0 : +d.tResp || 0;
    if (!abierto && !t1) return '';
    return '<span class="ch-espera" data-t0="' + t0 + '" data-lim="' + lim.join(',') + '"' + (t1 ? ' data-t1="' + t1 + '"' : '') + ' title="' + (abierto ? 'Esperando respuesta' : 'Tiempo hasta la respuesta') + '">' + (abierto ? '⏱ ' : 'Resp. en ') + '<b></b></span>';
  }
  function tickEspera() {
    ['ch-desc', 'ch-nc', 'ch-rech', 'ch-com'].forEach(function (id) {
    var el = document.getElementById(id); if (!el) return;
    Array.prototype.forEach.call(el.querySelectorAll('.ch-espera'), function (x) {
      var lim = (x.getAttribute('data-lim') || '3,5').split(',').map(Number);
      var ms = Math.max(0, (+x.getAttribute('data-t1') || Date.now()) - +x.getAttribute('data-t0')), seg = Math.floor(ms / 1000), m = Math.floor(seg / 60);
      x.querySelector('b').textContent = (m >= 60 ? Math.floor(m / 60) + 'h ' + ('0' + m % 60).slice(-2) : m) + ':' + ('0' + seg % 60).slice(-2);
      x.className = 'ch-espera ' + (ms <= lim[0] * 60e3 ? 'verde' : ms <= lim[1] * 60e3 ? 'amarillo' : 'rojo');
    });
    });
  }
  setInterval(tickEspera, 1000);
  // ---------- monto de descuento calculado (prueba; no genera la NC) ----------
  // Unidades por bulto según el nombre del artículo: "4X6"/"6X4" = 24, "X8" = 8, "X24" = 24.
  function unidadesPorBulto(t) {
    t = String(t || '').toUpperCase();
    var m = /(\d+)\s*X\s*(\d+)(?!\s*(?:CC|ML|L|GR|G|KG)\b)/.exec(t);
    if (m && +m[1] <= 12 && +m[2] <= 48) return +m[1] * +m[2];
    m = /X\s*(\d+)(?!\s*(?:CC|ML|L|GR|G|KG|\.\d))/.exec(t);
    return m && +m[1] > 0 && +m[1] <= 60 ? +m[1] : null;
  }
  // Cantidad cargada por el chofer: lo de antes de la coma son bultos y lo de después, unidades ("1,03" = 1 bulto y 3 unidades).
  function leerCantidad(x) {
    if (x.bultos != null || x.unidades != null) return { bultos: +x.bultos || 0, unidades: +x.unidades || 0 }; // app nueva: dos campos
    var t = String(x.cantTxt != null ? x.cantTxt : x.cantidad == null ? '' : x.cantidad).trim().replace(',', '.');
    var m = /^(\d*)(?:\.(\d+))?$/.exec(t);
    return m ? { bultos: +(m[1] || 0), unidades: +(m[2] || 0) } : null;
  }
  function cantTexto(x) {
    if (x.bultos == null && x.unidades == null) return x.cantidad + ' bultos';
    var b = +x.bultos || 0, u = +x.unidades || 0;
    return (b ? b + (b === 1 ? ' bulto' : ' bultos') : '') + (b && u ? ' y ' : '') + (u ? u + (u === 1 ? ' unidad' : ' unidades') : '') || '0';
  }
  function calcDescuento(d) {
    var r = st.rutas && st.rutas[d.pat], c = r && r.clientes && r.clientes[d.cliente];
    var fa = c && (c.facturas || []).filter(function (f) { return f.nro === d.factura; })[0];
    var items = d.items && d.items.length ? d.items : d.sku ? [{ sku: String(d.sku).split(' - ')[0], cantidad: d.cantidad }] : [];
    if (!fa) return { error: d.dia !== DIA ? 'Solo se calcula con la hoja de ruta del día.' : 'No encontré la factura ' + (d.factura || '') + ' en la hoja de ruta.' };
    var codDe = function (s) { return String(s || '').split(' - ')[0].trim(); }, det = [], total = 0, error = '';
    items.forEach(function (x) {
      var lin = (fa.items || []).filter(function (y) { return codDe(y.sku) === codDe(x.sku); })[0], q = leerCantidad(x);
      if (!lin) { error = error || 'El SKU ' + codDe(x.sku) + ' no está en la factura.'; return; }
      if (!q) { error = error || 'No entendí la cantidad "' + (x.cantTxt || x.cantidad) + '".'; return; }
      var ppb = lin.ppb || (lin.bultos > 0 ? lin.importe / lin.bultos : 0), upb = lin.upb || unidadesPorBulto(lin.sku + ' ' + (lin.desc || ''));
      // Línea sin cargo (bonificada al 100 %, importe 0): no hay nada que descontar.
      if (!ppb && lin.bultos > 0 && !(+lin.importe)) { det.push(codDe(x.sku) + ': sin cargo en la factura (bonificado 100 %) = ' + plata(0)); return; }
      if (!ppb) { error = error || 'La factura no trae el precio de ' + codDe(x.sku) + '.'; return; }
      if (q.unidades && !upb) { error = error || 'No sé cuántas unidades trae el bulto de ' + codDe(x.sku) + '.'; return; }
      if (q.unidades && q.unidades >= upb) { error = error || 'En ' + codDe(x.sku) + ' cargó ' + q.unidades + ' unidades y el bulto trae ' + upb + '.'; return; }
      var b = q.bultos + (q.unidades ? q.unidades / upb : 0), m = Math.round(b * ppb * 100) / 100;
      total += m;
      det.push(codDe(x.sku) + ': ' + (q.bultos ? q.bultos + ' bulto' + (q.bultos > 1 ? 's' : '') : '') + (q.bultos && q.unidades ? ' y ' : '') + (q.unidades ? q.unidades + ' de ' + upb + ' unidades' : '') + ' × ' + plata(ppb) + ' el bulto' + (lin.lineas > 1 ? ' (el precio más caro de ' + lin.lineas + ' líneas)' : '') + ' = ' + plata(m));
    });
    if (error) return { error: error };
    return { monto: Math.round(total * 100) / 100, detalle: det };
  }
  // Control del monto aprobado contra el calculado. Si se aprobó antes de esta función (sin cálculo
  // guardado), se calcula en el momento con la hoja de ruta del día.
  function calcGuardadoO(d) {
    if (d.calc) return { k: d.calc, ahora: false };
    var k = calcDescuento(d);
    return { k: k.error ? { monto: null, error: k.error } : { monto: k.monto, coincide: Math.abs(k.monto - (+d.monto || 0)) <= 1 }, ahora: true };
  }
  function chipCalc(d) {
    var c = calcGuardadoO(d), k = c.k, nota = c.ahora ? ' title="Calculado ahora: este descuento se aprobó antes de que existiera el cálculo automático"' : '';
    if (k.monto == null) return ' <span class="ch-cmp nd" title="' + esc(k.error || '') + '">Sin cálculo automático</span>';
    return k.coincide ? ' <span class="ch-cmp ok"' + nota + '>✓ Igual al calculado' + (c.ahora ? '*' : '') + '</span>'
      : ' <span class="ch-cmp mal"' + nota + '>✗ Calculado ' + plata(k.monto) + ' (dif. ' + plata((+d.monto || 0) - k.monto) + ')' + (c.ahora ? '*' : '') + '</span>';
  }
  function pintarDescuentos() {
    var el = document.getElementById('ch-desc');
    if (!el) return;
    var pend = pendientes();
    var resp = Object.keys(st.desc).map(function (k) { var d = st.desc[k]; d.id = k; return d; }).filter(function (d) { return d.estado !== 'pendiente' && enSeg(d.pat, d.cliente, d.nombreCliente); }).sort(function (a, b) { return (b.tResp || 0) - (a.tResp || 0); });
    var item = function (d, abierto) {
      return '<li class="ch-d ' + d.estado + '"><div class="ch-d-cab">' + chapa(d.pat) + '<div><b>' + esc(d.cliente + ' · ' + (d.nombreCliente || '')) + '</b><span>' + esc(d.nombre || d.usuario) + ' · ' + (d.dia !== DIA ? d.dia.split('-').reverse().join('/') + ' ' : '') + hhmm(d.tLocal) + '</span></div>' +
        '<div class="ch-d-der">' + chipEspera(d, abierto) + (abierto ? '' : '<span class="ch-pill ' + d.estado + '">' + (d.estado === 'aprobado' ? 'Aprobado' : 'Rechazado') + '</span>') + '</div></div>' +
        '<dl><dt>Factura</dt><dd>' + esc(d.factura) + '</dd>' + (d.items && d.items.length
          ? '<dt>' + (d.items.length > 1 ? 'SKUs' : 'SKU') + '</dt><dd><ul class="ch-items">' + d.items.map(function (x) { return '<li>' + esc(x.sku + (x.desc ? ' - ' + x.desc : '')) + ' — <b>' + esc(cantTexto(x)) + '</b></li>'; }).join('') + '</ul>' + (d.items.length > 1 ? '<span class="ch-sub">Total: ' + esc(d.totBultos != null ? cantTexto({ bultos: d.totBultos, unidades: d.totUnidades }) : d.cantidad + ' bultos') + '</span>' : '') + '</dd>'
          : '<dt>SKU</dt><dd>' + esc(d.sku) + '</dd><dt>Cantidad</dt><dd>' + esc(d.cantidad) + '</dd>') + '<dt>Motivo</dt><dd>' + esc(d.motivo) + (d.detalle ? ': ' + esc(d.detalle) : '') + '</dd>' +
        (!abierto && d.monto != null ? '<dt>A descontar</dt><dd><b>' + plata(d.monto) + '</b>' + (d.estado === 'aprobado' ? chipCalc(d) : '') + '</dd>' : '') +
        (!abierto && d.adjunto ? '<dt>Adjunto</dt><dd><button type="button" class="ch-adj-ver" data-ver="' + esc(d.id) + '" data-nom="' + esc(d.adjunto.nombre || '') + '">📎 ' + esc(d.adjunto.nombre || 'PDF') + '</button></dd>' : '') + '</dl>' +
        (abierto ? (function () {
          var k = calcDescuento(d);
          return '<div class="ch-calc' + (k.error ? ' err' : '') + '">' + (k.error ? 'Monto calculado automáticamente: <b>no se pudo calcular</b> <span>' + esc(k.error) + '</span>'
            : 'Monto calculado automáticamente: <b>' + plata(k.monto) + '</b> <button type="button" class="ch-mini" data-usar="' + esc(d.id) + '" data-v="' + k.monto + '">Usar este monto</button><span>' + k.detalle.map(esc).join('<br>') + '</span>') + '</div>';
        })() : '') +
        (abierto ? '<div class="ch-resp"><div class="ch-monto"><label><em>Monto a descontar <b>*</b></em><span><i>$</i><input inputmode="decimal" autocomplete="off" placeholder="0" data-m="' + esc(d.id) + '" value="' + esc(montoSel[d.id] || '') + '"></span></label>' +
          '<label class="ch-adj">Adjuntar PDF (opcional)<input type="file" accept="application/pdf,.pdf" data-f="' + esc(d.id) + '"><span class="ch-adj-nom" data-fn="' + esc(d.id) + '">' + (adjSel[d.id] ? '📎 ' + esc(adjSel[d.id].nombre) + ' <button type="button" class="ch-adj-quitar" data-fq="' + esc(d.id) + '">Quitar</button>' : 'Ningún archivo') + '</span></label></div>' +
          '<textarea rows="2" placeholder="Respuesta para el chofer (opcional)" data-r="' + esc(d.id) + '"></textarea>' +
          '<div><button type="button" class="ch-btn ok" data-ok="' + esc(d.id) + '">Aprobar</button><button type="button" class="ch-btn malo" data-no="' + esc(d.id) + '">Rechazar</button></div></div>'
          : (d.respuesta ? '<p class="ch-r">' + esc(d.respondio || '') + ': ' + esc(d.respuesta) + '</p>' : '') + '<p class="ch-sub">Respondido ' + hhmm(d.tResp) + '</p>') + '</li>';
    };
    // Si hay una respuesta a medio escribir, no se redibuja encima.
    var uiD = LTUI.leer(el);
    el.innerHTML = (pend.length ? '<ul class="ch-lista">' + pend.map(function (d) { return item(d, true); }).join('') + '</ul>' : '<p class="ch-vacio">No hay pedidos esperando respuesta.</p>') +
      (resp.length ? '<details class="ch-hechos"><summary>Respondidos hoy (' + resp.length + ')</summary><ul class="ch-lista">' + resp.map(function (d) { return item(d, false); }).join('') + '</ul></details>' : '');
    LTUI.poner(el, uiD);
    tickEspera();
    Array.prototype.forEach.call(el.querySelectorAll('[data-ver]'), function (b) { b.onclick = function () { verAdjunto(b.getAttribute('data-ver'), b.getAttribute('data-nom')); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-m]'), function (i) { i.oninput = function () { montoSel[i.getAttribute('data-m')] = i.value; i.classList.remove('falta'); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-usar]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-usar'), i = el.querySelector('[data-m="' + id + '"]'), v = String(b.getAttribute('data-v')).replace('.', ',');
        if (i) { i.value = v; i.classList.remove('falta'); } montoSel[id] = v;
      };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-fq]'), function (b) { b.onclick = function (ev) { ev.preventDefault(); delete adjSel[b.getAttribute('data-fq')]; pintarDescuentos(); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-f]'), function (inp) {
      inp.onchange = function () {
        var id = inp.getAttribute('data-f'), f = inp.files && inp.files[0];
        if (!f) return;
        if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) { alert('Solo se pueden adjuntar archivos PDF.'); inp.value = ''; return; }
        if (f.size > MAX_PDF) { alert('El PDF pesa ' + (f.size / 1048576).toFixed(1) + ' MB. El máximo es 5 MB.'); inp.value = ''; return; }
        var r = new FileReader();
        r.onload = function () {
          adjSel[id] = { nombre: f.name, tam: f.size, datos: String(r.result).split(',')[1] };
          var nom = el.querySelector('[data-fn="' + id + '"]');
          if (nom) {
            nom.innerHTML = '📎 ' + esc(f.name) + ' <button type="button" class="ch-adj-quitar" data-fq="' + esc(id) + '">Quitar</button>';
            nom.querySelector('[data-fq]').onclick = function (ev) { ev.preventDefault(); delete adjSel[id]; inp.value = ''; nom.textContent = 'Ningún archivo'; };
          }
        };
        r.readAsDataURL(f);
      };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-ok],[data-no]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-ok') || b.getAttribute('data-no'), ok = b.hasAttribute('data-ok');
        var txt = (el.querySelector('[data-r="' + id + '"]') || {}).value || '';
        var im = el.querySelector('[data-m="' + id + '"]'), monto = leerMonto(im && im.value);
        if (monto == null && ok) { if (im) { im.classList.add('falta'); im.focus(); } alert('Completá el monto a descontar (puede ser 0).'); return; }
        if (monto == null) monto = 0; // al rechazar, sin monto es $ 0
        if (!ok && !txt.trim() && !confirm('¿Rechazás el pedido sin escribir el motivo para el chofer?')) return;
        b.disabled = true;
        var adj = adjSel[id];
        var subir = adj ? fb.put('adjuntos/' + id, { nombre: adj.nombre, tam: adj.tam, tipo: 'application/pdf', datos: adj.datos, por: st.perfil.nombre || fb.sesion().usuario, t: fb.AHORA }) : Promise.resolve();
        subir.then(function () {
          var dd = st.desc[id] || {}, k = calcDescuento(dd);
          // Control (prueba): lo calculado por el sistema contra lo que se mandó.
          var calc = ok ? (k.error ? { monto: null, error: k.error } : { monto: k.monto, coincide: Math.abs(k.monto - monto) <= 1 }) : null;
          return fb.patch('descuentos/' + id, { estado: ok ? 'aprobado' : 'rechazado', monto: monto, calc: calc, adjunto: adj ? { nombre: adj.nombre, tam: adj.tam } : null,
            respuesta: txt.trim() || null, respondio: st.perfil.nombre || fb.sesion().usuario, tResp: fb.AHORA, uidResp: fb.sesion().uid });
        }).then(function () { delete adjSel[id]; delete montoSel[id]; delete st.descViejos[id]; leerViejos(); }, function (e) { alert('No se pudo guardar la respuesta: ' + e.message); b.disabled = false; });
      };
    });
  }
  function pintarCamiones() {
    var el = document.getElementById('ch-cams');
    if (!el) return;
    var rutas = st.rutas || {}, pats = Object.keys(rutas).sort().filter(function (p) {
      return Object.keys(rutas[p].clientes || {}).some(function (cod) { return !/^BROMA-/.test(cod) && enSeg(p, cod); });
    });
    var h = '<p class="ch-sub">' + (SEG === 'super' ? 'Camiones con clientes supermercado. ' : '') + (publicando ? 'Publicando la hoja de ruta…' + (st.pubProg ? ' (' + st.pubProg.hechos + ' de ' + st.pubProg.total + ' camiones)' : '') : st.pub.dia === DIA ? 'Hoja de ruta publicada a las ' + hhmm(st.pub.at) + ' (' + st.pub.n + ' camiones). Se vuelve a publicar sola cuando cambia Chess.' : 'La hoja de ruta se publica sola cada vez que el Tablero lee Chess.') + '</p>';
    if (!pats.length) h += '<p class="ch-vacio">Todavía no hay hoja de ruta publicada hoy. Tocá <b>Chess</b> o <b>Actualizar todo</b> arriba.</p>';
    else {
      h += '<div class="ch-scroll"><table class="ch-tabla ch-cams-tabla"><thead><tr><th>Camión</th><th>Chofer en la app</th><th class="n">Visitados</th><th class="n" title="Avisos de próximo cliente enviados por WhatsApp">Avisos WA</th><th class="n" title="Notificación automática al salir la ruta (clientes que activaron AVISAME)">Aviso auto</th><th>Checklist</th></tr></thead><tbody>' + pats.map(function (p) {
        var s = st.sesiones[p], g = st.gps[p], vis = st.visitas[p] || {}, tot = Object.keys(rutas[p].clientes || {}).length;
        var nVis = Object.keys(vis).filter(function (k) { return rutas[p].clientes && rutas[p].clientes[k]; }).length;
        var pars = api.paradasDe(p).map(function (x) { return '<span class="chip-par' + (x.hecha ? ' ok' : '') + '">' + (x.hecha ? '✓ ' : '') + 'Bromatología ' + esc(x.localidad || x.ciudad) + (x.hecha ? ' ' + hhmm(x.tHecha) : '') + '</span>'; }).join('');
        var viejo = g && Date.now() - (g.tLocal || g.t) > 10 * 6e4;
        var vieja = s && !s.fin && verAppActual && s.ver !== verAppActual;
        var gpsTxt = (vieja ? ' · <span class="ch-vieja" title="El celular del chofer tiene una versión vieja de la app: que la cierre y la vuelva a abrir">⚠ App sin actualizar</span>' : '') + (g ? ' · <span class="ch-gps' + (viejo ? ' viejo' : '') + '" title="Última posición GPS recibida">GPS ' + hace(g.tLocal || g.t) + '</span>' : '');
        var pend = esPend(p) ? rutas[p].pendientes || {} : null;
        var pendTxt = pend ? '<span class="ch-sub">De ' + (pend.dias || []).map(function (d) { return d.split('-').reverse().slice(0, 2).join('/'); }).join(', ') + '</span><button type="button" class="ch-btn chico malo" data-descartar-pend="' + esc(p) + '" title="Borra esta planilla de hoy y no se vuelve a traer (por ejemplo, si fue un error por falta de información)">Descartar</button>' : '';
        var rec = esRec(p) ? rutas[p].recarga || {} : null, mod = esModulador();
        var recTxt = rec ? '<span class="ch-sub">Desde las ' + hhmm(rec.t) + (rec.por ? ' · ' + esc(rec.por) : '') + '</span>' : '';
        var recBtn = mod && rec ? '<button type="button" class="ch-btn chico' + (recAbierto === p ? ' ok' : '') + '" data-rec-abrir="' + esc(p) + '" aria-expanded="' + (recAbierto === p) + '">' + 'Clientes de la recarga</button>' : '';
        return '<tr' + (pend ? ' class="ch-fila-pend"' : rec ? ' class="ch-fila-pend rec"' : '') + '><td>' + chapa(p) + pendTxt + recTxt + recBtn + '</td><td>' + (s ? esc(s.nombre || s.usuario) + '<span class="ch-sub">' + (s.fin ? 'Cerró ' + hhmm(s.fin) : 'Desde ' + hhmm(s.inicio)) + gpsTxt + '</span>' : '<span class="ch-sub">Sin iniciar' + gpsTxt + '</span>') + pars + '</td>' +
          '<td class="n">' + nVis + '/' + tot + '</td><td class="n">' + (s && s.avisos ? Object.keys(s.avisos).length : 0) + '</td>' + celdaAuto(p) + celdaCheck(p) + '</tr>' +
          (recAbierto === p && mod ? '<tr class="ch-rec-fila"><td colspan="6">' + panelRecarga(p) + '</td></tr>' : '');
      }).join('') + '</tbody></table></div>';
    }
    var ui = LTUI.leer(el);
    el.innerHTML = h;
    LTUI.poner(el, ui);
    Array.prototype.forEach.call(el.querySelectorAll('[data-descartar-pend]'), function (b) { b.onclick = function () { descartarPend(b.getAttribute('data-descartar-pend'), b); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-rec-abrir]'), function (b) { b.onclick = function () { var p = b.getAttribute('data-rec-abrir'); recAbierto = recAbierto === p ? '' : p; pintarCamiones(); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-rec-pasar]'), function (b) {
      b.onclick = function () {
        var p = b.getAttribute('data-rec-pasar'), cods = Array.prototype.map.call(el.querySelectorAll('[data-keep="rec-' + p + '"]:checked'), function (x) { return x.value; });
        if (!cods.length) { alert('Marcá los clientes que van en la recarga.'); return; }
        pasarARecarga(p, cods, b);
      };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-rec-devolver]'), function (b) { b.onclick = function () { devolverDeRecarga(b.getAttribute('data-rec-devolver'), b.getAttribute('data-cod'), b); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-rec-todos]'), function (b) {
      b.onchange = function () { Array.prototype.forEach.call(el.querySelectorAll('[data-keep="rec-' + b.getAttribute('data-rec-todos') + '"]'), function (x) { x.checked = b.checked; }); };
    });
  }

  // ---------- recarga ----------
  // El modulador elige clientes pendientes de un camión y los pasa a {PAT}-REC: otro reparto del mismo
  // camión para hoy (con el cartel "Recarga"), con su propia jornada, pagos y planilla de caja. Esos
  // clientes salen de la ruta del camión y no vuelven aunque se republique Chess. "Devolver" los regresa.
  var recAbierto = '';
  var visorLimpio = '';
  var descVisorFirma = {};
  function quienSoy() { return (st.perfil && st.perfil.nombre) || fb.sesion().usuario; }
  function panelRecarga(p) {
    var r = st.rutas[p] || {}, cl = r.clientes || {}, vis = st.visitas[p] || {};
    var ord = Object.keys(cl).filter(function (c) { return !/^BROMA-/.test(c); }).sort(function (a, b) { return (cl[a].n || 0) - (cl[b].n || 0); });
    if (esRec(p)) {
      return '<div class="ch-rec"><b>Clientes de la recarga de ' + esc(patBase(p)) + '</b><ul>' + ord.map(function (c) {
        var v = vis[c];
        return '<li><span><b>' + esc(c) + '</b> ' + esc(cl[c].nombre || '') + ' <span class="ch-sub">' + esc(cl[c].domicilio || '') + '</span></span>' +
          (v ? '<span class="ch-sub">Visitado ' + hhmm(v.tLocal || v.t) + '</span>' : '<button type="button" class="ch-btn chico" data-rec-devolver="' + esc(p) + '" data-cod="' + esc(c) + '" title="Vuelve a la ruta de ' + esc(patBase(p)) + '">Devolver al reparto</button>') + '</li>';
      }).join('') + '</ul></div>';
    }
    var pend = ord.filter(function (c) { return !vis[c]; });
    if (!pend.length) return '<div class="ch-rec"><p class="ch-vacio">' + esc(p) + ' no tiene clientes pendientes para pasar a recarga.</p></div>';
    return '<div class="ch-rec"><b>Pasar a recarga · ' + esc(p) + '</b><span class="ch-sub"> Elegí los clientes pendientes que van en la recarga: salen de esta ruta y quedan como otro reparto del mismo camión.</span>' +
      '<label class="ch-rec-todos"><input type="checkbox" data-rec-todos="' + esc(p) + '"> Todos (' + pend.length + ')</label><ul>' + pend.map(function (c) {
        return '<li><label><input type="checkbox" data-keep="rec-' + esc(p) + '" value="' + esc(c) + '"><span><b>' + esc(c) + '</b> ' + esc(cl[c].nombre || '') + ' <span class="ch-sub">' + esc([cl[c].domicilio, cl[c].localidad].filter(Boolean).join(', ')) + (st.nc[p] && st.nc[p][c] ? ' · no concretada' : '') + '</span></span></label></li>';
      }).join('') + '</ul><button type="button" class="ch-btn" data-rec-pasar="' + esc(p) + '">Pasar a recarga</button></div>';
  }
  // "Nueva recarga" (pestaña Tablero): elegir el camión y después los clientes que ya tiene asignados.
  function nuevaRecarga() {
    if (!esModulador() || !st.rutas) return;
    var dlg = document.getElementById('dlg-recarga');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'dlg-recarga'; dlg.className = 'dlg-rec'; document.body.appendChild(dlg); }
    var cams = Object.keys(st.rutas).filter(function (p) { return !tipoDer(p); }).sort();
    function pendDe(p) { var cl = (st.rutas[p] || {}).clientes || {}, v = st.visitas[p] || {}; return Object.keys(cl).filter(function (c) { return !/^BROMA-/.test(c) && !v[c]; }); }
    function hayPendOtros(p) { return cams.some(function (q) { if (q === p) return false; var cq = (st.rutas[q] || {}).clientes || {}, vq = st.visitas[q] || {}; return Object.keys(cq).some(function (c) { return cq[c].pend && !vq[c]; }); }); }
    function paso1() {
      dlg.innerHTML = '<form method="dialog" class="dlg-cab"><h3>Nueva recarga</h3><button class="dlg-x" aria-label="Cerrar">✕</button></form>' +
        '<p class="ch-sub">Elegí el camión. Después elegís los clientes de su ruta que van en la recarga.</p>' +
        '<div class="dlg-cams">' + (cams.length ? cams.map(function (p) {
          var s = st.sesiones[p], n = pendDe(p).length, yaRec = st.rutas[p + SUF_REC];
          return '<button type="button" class="dlg-cam" data-cam="' + esc(p) + '"' + (n || hayPendOtros(p) ? '' : ' disabled') + '>' + chapa(p) + '<span><b>' + esc((s && (s.nombre || s.usuario)) || st.rutas[p].chofer || 'Sin chofer') + '</b><small>' + n + ' pendiente' + (n === 1 ? '' : 's') + (yaRec ? ' · ya tiene recarga (' + Object.keys(yaRec.clientes || {}).length + ')' : '') + '</small></span></button>';
        }).join('') : '<p class="ch-vacio">No hay rutas publicadas hoy.</p>') + '</div>';
      Array.prototype.forEach.call(dlg.querySelectorAll('[data-cam]'), function (b) { b.onclick = function () { paso2(b.getAttribute('data-cam')); }; });
    }
    function paso2(p) {
      var r = st.rutas[p] || {}, cl = r.clientes || {}, v = st.visitas[p] || {};
      var ord = Object.keys(cl).filter(function (c) { return !/^BROMA-/.test(c); }).sort(function (a, b) { return (!!v[a]) - (!!v[b]) || (cl[a].n || 0) - (cl[b].n || 0); });
      var yaRec = st.rutas[p + SUF_REC], nPend = pendDe(p).length;
      dlg.innerHTML = '<form method="dialog" class="dlg-cab"><button type="button" class="dlg-volver">← Camiones</button><h3>Nueva recarga · ' + chapa(p) + '</h3><button class="dlg-x" aria-label="Cerrar">✕</button></form>' +
        '<p class="ch-sub">Clientes asignados a ' + esc(p) + '. Los que marques salen de su ruta y quedan en la recarga del mismo camión.' + (yaRec ? ' Ya tiene una recarga con ' + Object.keys(yaRec.clientes || {}).length + ' clientes: los que marques se suman.' : '') + '</p>' +
        '<label class="ch-rec-todos"><input type="checkbox" id="dlg-todos"> Todos los pendientes (' + nPend + ')</label>' +
        '<ul class="dlg-cli">' + ord.map(function (c) {
          var x = cl[c], vis = v[c];
          return '<li' + (vis ? ' class="hecho"' : '') + '><label><input type="checkbox" value="' + esc(c) + '"' + (vis ? ' disabled' : '') + '><span><b>' + esc(c) + '</b> ' + esc(x.nombre || '') + '<small>' + esc([x.domicilio, x.localidad].filter(Boolean).join(', ')) + (vis ? ' · ' + (vis.estado === 'entregado' ? 'entregado' : vis.estado === 'parcial' ? 'entrega parcial' : 'rechazado') + ' ' + hhmm(vis.tLocal || vis.t) : st.nc[p] && st.nc[p][c] ? ' · no concretada' : '') + '</small></span></label></li>';
        }).join('') + '</ul>' +
        (function () {
          // Pendientes de días anteriores que quedaron en otras patentes (por ejemplo LOG035/LOG039/LOG041):
          // también se pueden sumar a la recarga de este camión.
          var otros = [];
          cams.forEach(function (q) {
            if (q === p) return;
            var cq = (st.rutas[q] || {}).clientes || {}, vq = st.visitas[q] || {};
            Object.keys(cq).forEach(function (c) { if (cq[c].pend && !vq[c] && !cl[c]) otros.push({ q: q, c: c, x: cq[c] }); });
          });
          if (!otros.length) return '';
          otros.sort(function (a, b) { return a.q.localeCompare(b.q) || (a.x.n || 0) - (b.x.n || 0); });
          return '<h4 class="dlg-sub">Pendientes de otras patentes</h4><p class="ch-sub">Clientes que quedaron sin visita en días anteriores y hoy están en otra ruta. Los que marques salen de esa ruta y pasan a la recarga de ' + esc(p) + '.</p>' +
            '<ul class="dlg-cli dlg-otros">' + otros.map(function (o) {
              var f = typeof o.x.pend === 'string' ? ' ' + o.x.pend.split('-').reverse().slice(0, 2).join('/') : '';
              return '<li><label><input type="checkbox" value="' + esc(o.c) + '" data-src="' + esc(o.q) + '"><span><b>' + esc(o.c) + '</b> ' + esc(o.x.nombre || '') + ' <span class="chip-pend">Pendiente' + f + '</span><small>En ' + esc(o.q) + ' · ' + esc([o.x.domicilio, o.x.localidad].filter(Boolean).join(', ')) + '</small></span></label></li>';
            }).join('') + '</ul>';
        })() +
        '<div class="dlg-pie"><span class="ch-sub" id="dlg-cuenta">0 clientes elegidos</span><button type="button" class="ch-btn" id="dlg-crear" disabled>Crear recarga</button></div>';
      var cuenta = function () { var n = dlg.querySelectorAll('.dlg-cli input:checked').length; document.getElementById('dlg-cuenta').textContent = n + (n === 1 ? ' cliente elegido' : ' clientes elegidos'); document.getElementById('dlg-crear').disabled = !n; };
      Array.prototype.forEach.call(dlg.querySelectorAll('.dlg-cli'), function (u) { u.onchange = cuenta; });
      document.getElementById('dlg-todos').onchange = function (e) { Array.prototype.forEach.call(dlg.querySelectorAll('.dlg-cli:not(.dlg-otros) input:not(:disabled)'), function (x) { x.checked = e.target.checked; }); cuenta(); };
      dlg.querySelector('.dlg-volver').onclick = paso1;
      document.getElementById('dlg-crear').onclick = function () {
        var cods = Array.prototype.map.call(dlg.querySelectorAll('.dlg-cli input:checked'), function (x) { return x.getAttribute('data-src') ? { c: x.value, src: x.getAttribute('data-src') } : x.value; });
        pasarARecarga(p, cods, this, function () { dlg.close(); });
      };
    }
    paso1();
    if (!dlg.open) dlg.showModal();
  }
  // cods: códigos de la ruta de p, o { c, src } para un pendiente que está en la ruta de otra patente.
  function pasarARecarga(p, cods, b, listo) {
    var key = patBase(p) + SUF_REC, prev = st.rutas[key] || {}, base = st.rutas[p];
    if (!base) return;
    var sel = cods.map(function (x) { return typeof x === 'string' ? { c: x, src: p } : x; }).filter(function (x) {
      var r = st.rutas[x.src]; return r && r.clientes && r.clientes[x.c] && !(st.visitas[x.src] || {})[x.c];
    });
    if (!sel.length) return;
    if (b) b.disabled = true;
    var cl = Object.assign({}, prev.clientes || {}), maxN = Object.keys(cl).reduce(function (a, c) { return Math.max(a, cl[c].n || 0); }, 0);
    sel.sort(function (a, z) { return (a.src !== p) - (z.src !== p) || (st.rutas[a.src].clientes[a.c].n || 0) - (st.rutas[z.src].clientes[z.c].n || 0); })
      .forEach(function (x, i) { var o = Object.assign({}, st.rutas[x.src].clientes[x.c]); o.desde = x.src; o.n = maxN + i + 1; cl[x.c] = o; });
    var ruta = { pat: patBase(p), chofer: base.chofer || prev.chofer || '', cargas: prev.cargas || base.cargas || [], clientes: cl, paradas: null,
      recarga: prev.recarga || { desde: p, por: quienSoy(), t: fb.AHORA }, v: RUTA_V, at: fb.AHORA };
    var quitar = {}; sel.forEach(function (x) { (quitar[x.src] = quitar[x.src] || {})[x.c] = null; });
    fb.put('dias/' + DIA + '/rutas/' + key, ruta).then(function () {
      return Promise.all(Object.keys(quitar).map(function (src) { return fb.patch('dias/' + DIA + '/rutas/' + src + '/clientes', quitar[src]); }));
    }).then(function () { recAbierto = key; pintarCamiones(); if (listo) listo(); if (api.alCambiar) api.alCambiar(); }, function (e) { alert('No se pudo pasar a recarga: ' + e.message); if (b) b.disabled = false; });
  }
  function devolverDeRecarga(key, c, b) {
    var r = st.rutas[key], cli = r && r.clientes && r.clientes[c];
    if (!cli) return;
    var dest = cli.desde && st.rutas[cli.desde] && !tipoDer(cli.desde) ? cli.desde : patBase(key), destR = st.rutas[dest] || {};
    if (b) b.disabled = true;
    var o = Object.assign({}, cli); delete o.desde;
    o.n = Object.keys(destR.clientes || {}).reduce(function (a, k) { return Math.max(a, destR.clientes[k].n || 0); }, 0) + 1;
    var queda = Object.keys(r.clientes).filter(function (k) { return k !== c; }).length;
    // Primero sale de la recarga (si no, al republicar Chess no volvería a la ruta del camión).
    (queda ? fb.patch('dias/' + DIA + '/rutas/' + key + '/clientes', (function () { var x = {}; x[c] = null; return x; })())
      : fb.patch('dias/' + DIA + '/rutas/' + key, { borrar: true }).then(function () { return fb.del('dias/' + DIA + '/rutas/' + key); }))
      .then(function () { return fb.put('dias/' + DIA + '/rutas/' + dest + '/clientes/' + c, o); })
      .then(function () { if (!queda) recAbierto = ''; pintarCamiones(); }, function (e) { alert('No se pudo devolver: ' + e.message); if (b) b.disabled = false; });
  }

  // Desarma una recarga que al final no sale: todos sus clientes vuelven a la ruta de la que salieron
  // (o a la del camión) y la recarga se borra. Solo si ningún cliente tiene una visita cargada.
  function desarmarRecarga(key) {
    var r = st.rutas && st.rutas[key];
    if (!r || tipoDer(key) !== 'rec' || !esModulador()) return Promise.resolve(false);
    var vis = st.visitas[key] || {}, cods = Object.keys(r.clientes || {}), con = cods.filter(function (c) { return vis[c]; });
    if (con.length) { alert('No se puede desarmar: ' + con.length + ' cliente(s) de la recarga ya tienen una visita cargada (' + con.join(', ') + ').'); return Promise.resolve(false); }
    if (!confirm('¿Desarmás la recarga ' + key + '?\nSus ' + cods.length + ' cliente(s) vuelven a la ruta de la que salieron y la recarga se borra.')) return Promise.resolve(false);
    var porDest = {};
    cods.forEach(function (c) {
      var cli = r.clientes[c], dest = cli.desde && !tipoDer(cli.desde) ? cli.desde : patBase(key);
      (porDest[dest] = porDest[dest] || []).push(c);
    });
    // Primero se borra la recarga (así, si Chess se vuelve a leer en el medio, los clientes ya vuelven a su ruta).
    return borrarRuta(key).then(function () {
      return Object.keys(porDest).reduce(function (cad, dest) {
        return cad.then(function () { return fb.get('dias/' + DIA + '/rutas/' + dest); }).then(function (dr) {
          var cl = (dr && dr.clientes) || {}, n = Object.keys(cl).reduce(function (a, k) { return Math.max(a, cl[k].n || 0); }, 0), nuevos = {};
          porDest[dest].sort(function (a, b) { return (r.clientes[a].n || 0) - (r.clientes[b].n || 0); }).forEach(function (c) {
            if (cl[c]) return; // ya volvió (por ejemplo, con una lectura de Chess)
            var o = Object.assign({}, r.clientes[c]); delete o.desde; o.n = ++n; nuevos[c] = o;
          });
          if (!Object.keys(nuevos).length) return null;
          if (dr) return fb.patch('dias/' + DIA + '/rutas/' + dest + '/clientes', nuevos);
          return fb.put('dias/' + DIA + '/rutas/' + dest, { pat: dest, chofer: r.chofer || '', cargas: r.cargas || [], clientes: nuevos, paradas: paradasRuta(nuevos), v: RUTA_V, at: fb.AHORA });
        });
      }, Promise.resolve());
    }).then(function () { if (recAbierto === key) recAbierto = ''; pintarCamiones(); if (api.alCambiar) api.alCambiar(); return true; },
      function (e) { alert('No se pudo desarmar la recarga: ' + e.message); return false; });
  }

  // ---------- planillas pendientes ----------
  // Los clientes de días anteriores que quedaron sin visita registrada (ni entrega ni rechazo) vuelven hoy
  // dentro de la ruta del mismo camión, cada uno con su cartel "Pendiente dd/mm". Se guardan aparte en
  // dias/HOY/pendientes/{PAT} (para que no se pierdan cuando la ruta se vuelve a publicar desde Chess) y se
  // suman a rutas/{PAT}. Lo arma el Tablero (modulador) una vez por día, cuando ya está publicada la hoja de
  // ruta de hoy. No se traen: los clientes con "no volver" del modulador, ni los que tienen todas sus
  // facturas en una ruta de hoy. La ruta de origen queda marcada (arrastrada) para no traerla dos veces.
  // Cada pendiente se puede descartar desde la pestaña Tablero (queda anotado en pendientes/{PAT}/descartados).
  var DIAS_PEND = 7, pendScan = { dia: '', corriendo: false, t: 0 }, unirT = {};
  function diaMenos(d, n) { var x = d.split('-'), t = new Date(+x[0], +x[1] - 1, +x[2] - n); return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); }
  function clavesCli(r) { return JSON.stringify(Object.keys((r && r.clientes) || {}).sort()); }
  function ddmm(d) { return String(d || '').split('-').reverse().slice(0, 2).join('/'); }
  function chipPend(c) { return c && c.pend ? ' <span class="chip-pend" title="Quedó sin visita en el reparto' + (typeof c.pend === 'string' ? ' del ' + ddmm(c.pend) : '') + '">Pendiente' + (typeof c.pend === 'string' ? ' ' + ddmm(c.pend) : '') + '</span>' : ''; }
  function pendDe(pat) { var P = st.pend && st.pend[pat]; return P && P.clientes ? P : null; }
  // Ruta del camión con sus pendientes: los de Chess primero y después los pendientes, por día de origen.
  // Clientes que hoy vienen en la planilla de Chess de algún camión: un pendiente que Chess ya volvió a
  // asignar (a este camión o a otro) no se suma como pendiente.
  function codsChess(rutas) {
    var o = {};
    Object.keys(rutas || {}).forEach(function (p) {
      if (tipoDer(p) || !rutas[p]) return;
      var cl = rutas[p].clientes || {};
      Object.keys(cl).forEach(function (c) { if (!cl[c].pend) o[c] = p; });
    });
    return o;
  }
  // Clientes que están en alguna recarga (de cualquier camión): un pendiente que pasó a la recarga de otro
  // camión no vuelve a sumarse a su ruta de origen.
  function clientesEnRecarga() {
    var o = {};
    Object.keys(st.rutas || {}).forEach(function (k) { if (tipoDer(k) === 'rec') Object.keys((st.rutas[k] && st.rutas[k].clientes) || {}).forEach(function (c) { o[c] = k; }); });
    return o;
  }
  function conPend(pat, r, enChess) {
    enChess = enChess || codsChess(st.rutas);
    var P = pendDe(pat), base = {};
    Object.keys((r && r.clientes) || {}).forEach(function (c) { if (!r.clientes[c].pend) base[c] = r.clientes[c]; });
    if (!P) return r ? Object.assign({}, r, { clientes: base }) : null;
    var enRec = clientesEnRecarga(), desc = P.descartados || {}, cl = Object.assign({}, base), n = 0;
    Object.keys(base).forEach(function (c) { n = Math.max(n, +base[c].n || 0); });
    var cods = Object.keys(P.clientes).filter(function (c) { return !base[c] && !enRec[c] && !desc[c] && !enChess[c]; }).sort(function (a, b) {
      var x = P.clientes[a], y = P.clientes[b];
      return String(x.origen || '').localeCompare(String(y.origen || '')) || (x.n || 0) - (y.n || 0);
    });
    if (!cods.length && !(r && Object.keys(base).length)) return null;
    cods.forEach(function (c) { var o = Object.assign({}, P.clientes[c]); o.pend = o.origen || true; o.n = ++n; cl[c] = o; });
    var out = Object.assign({ pat: pat, chofer: P.chofer || '', cargas: [] }, r || {}, { clientes: cl, paradas: paradasRuta(cl) });
    var cp = (P.cargas || []).filter(function (x) { return (out.cargas || []).indexOf(x) < 0; });
    if (cods.length && cp.length) out.cargasPend = cp; else delete out.cargasPend;
    return out;
  }
  // Vuelve a armar rutas/{PAT} con los pendientes (al traerlos, al descartar uno, o si otro Tablero con una
  // versión vieja publicó la ruta sin ellos).
  function unirPend(pat) {
    if (!fb || !fb.sesion() || !esModulador() || DIA !== LTFirebase.dia()) return Promise.resolve();
    var dia0 = DIA;
    return Promise.all([fb.get('dias/' + DIA + '/rutas/' + pat), fb.get('dias/' + DIA + '/pendientes/' + pat), fb.get('dias/' + DIA + '/rutas/' + pat + SUF_REC)]).then(function (x) {
      if (DIA !== dia0) return;
      st.rutas = Object.assign({}, st.rutas); st.pend = Object.assign({}, st.pend);
      if (x[0]) st.rutas[pat] = x[0]; else delete st.rutas[pat];
      if (x[1]) st.pend[pat] = x[1]; else delete st.pend[pat];
      if (x[2]) st.rutas[pat + SUF_REC] = x[2]; else delete st.rutas[pat + SUF_REC];
      return unirPend0(pat);
    });
  }
  function unirPend0(pat) {
    var act = st.rutas && st.rutas[pat], r = conPend(pat, act);
    if (!r) return act ? borrarRuta(pat) : Promise.resolve(); // solo tenía pendientes y se descartaron todos
    if (act && clavesCli(act) === clavesCli(r)) return Promise.resolve();
    r.v = RUTA_V; r.at = fb.AHORA;
    if (act && act.arrastrada) r.arrastrada = act.arrastrada;
    return fb.put('dias/' + DIA + '/rutas/' + pat, r);
  }
  function curarPend() {
    if (!fb || !fb.sesion() || !esModulador() || DIA !== LTFirebase.dia() || !st.rutas || publicando) return;
    Object.keys(st.pend || {}).forEach(function (pat) {
      var r = conPend(pat, st.rutas[pat]);
      if (r && st.rutas[pat] && clavesCli(r) === clavesCli(st.rutas[pat])) return;
      if (!r && !st.rutas[pat]) return;
      if (Date.now() - (unirT[pat] || 0) < 6e4) return;
      unirT[pat] = Date.now();
      unirPend(pat).then(null, function (e) { st.error = 'No se pudieron sumar los pendientes de ' + pat + ': ' + e.message; pintar(); });
    });
  }
  // Planillas {PAT}-PEND de versiones anteriores (sin visitas ni pagos cargados): pasan a la ruta del camión.
  function migrarPend(hoy) {
    var ks = Object.keys(st.rutas || {}).filter(function (k) { return esPend(k) && !Object.keys(st.visitas[k] || {}).length && !Object.keys(st.pagos[k] || {}).length; });
    return ks.reduce(function (cad, k) {
      return cad.then(function () {
        var r = st.rutas[k], pat = patBase(k), prev = pendDe(pat) || {}, cl = Object.assign({}, prev.clientes || {});
        Object.keys(r.clientes || {}).forEach(function (c) { if (!/^BROMA-/.test(c)) cl[c] = Object.assign({}, r.clientes[c]); });
        var orig = (r.pendientes && r.pendientes.origenes) || [];
        var P = { pat: pat, chofer: r.chofer || prev.chofer || '', clientes: cl, cargas: (prev.cargas || []).concat((r.cargas || []).filter(function (c) { return (prev.cargas || []).indexOf(c) < 0; })), origenes: (prev.origenes || []).concat(orig), descartados: prev.descartados || null, t: fb.AHORA };
        var Pm = Object.assign({}, P); delete Pm.descartados;
        return fb.patch('dias/' + hoy + '/pendientes/' + pat, Pm).then(function () {
          st.pend = Object.assign({}, st.pend); st.pend[pat] = P;
          return Promise.all(orig.map(function (o) { return fb.patch('dias/' + o.dia + '/rutas/' + o.ruta + '/arrastrada', { a: hoy, ruta: pat, pend: true }).then(null, function () {}); }));
        }).then(function () { return fb.patch('dias/' + hoy + '/rutas/' + k, { borrar: true }); }).then(function () { return fb.del('dias/' + hoy + '/rutas/' + k); })
          .then(function () { return unirPend(pat); });
      });
    }, Promise.resolve());
  }
  function traerPendientes() {
    var hoy = LTFirebase.dia();
    if (!fb || !fb.sesion() || !esModulador() || !st.diaOk || DIA !== hoy || pendScan.corriendo || pendScan.dia === hoy || Date.now() - pendScan.t < 5 * 6e4) return;
    var normales = Object.keys(st.rutas || {}).filter(function (p) { return !tipoDer(p); });
    if (!normales.length) return; // se espera a que esté publicada la hoja de ruta de hoy
    pendScan.corriendo = true; pendScan.t = Date.now();
    var factHoy = {};
    normales.forEach(function (p) { var cl = st.rutas[p].clientes || {}; Object.keys(cl).forEach(function (c) { if (!cl[c].pend) (cl[c].facturas || []).forEach(function (f) { if (f.nro && f.nro !== 'Sin número') factHoy[f.nro] = 1; }); }); });
    var dias = []; for (var i = DIAS_PEND; i >= 1; i--) dias.push(diaMenos(hoy, i));
    migrarPend(hoy).then(function () {
      return Promise.all(dias.map(function (d) { var b = 'dias/' + d + '/'; return Promise.all([fb.get(b + 'rutas'), fb.get(b + 'visitas'), fb.get(b + 'noconcretadas')]); }));
    }).then(function (res) {
      var nuevas = {}, marcas = [], porDia = {};
      res.forEach(function (r, i) { porDia[dias[i]] = r[0] || {}; });
      // Ya se trajo si el destino sigue existiendo (o se descartó). Si alguien lo borró (por ejemplo, un
      // Tablero con una versión vieja que borraba las rutas que no salen de Chess), se trae de nuevo.
      function origenAnotado(d, k, pat) {
        var P = st.pend && st.pend[patBase(pat)];
        return !!(P && (P.origenes || []).some(function (o) { return o && o.dia === d && o.ruta === k; }));
      }
      function yaTraida(a) {
        if (!a) return false;
        if (a.descartada) return true;
        if (a.a === hoy) return a.pend ? !!pendDe(a.ruta) : !!(st.rutas && st.rutas[a.ruta]);
        return porDia[a.a] && !a.pend ? !!porDia[a.a][a.ruta] : true;
      }
      res.forEach(function (r, i) {
        var d = dias[i], rutas = r[0] || {}, vis = r[1] || {}, nc = r[2] || {};
        Object.keys(rutas).sort().forEach(function (k) {
          var ru = rutas[k];
          if (!ru || yaTraida(ru.arrastrada) || origenAnotado(d, k, ru.pat || k)) return;
          var cl = ru.clientes || {}, v = vis[k] || {}, n = nc[k] || {};
          var pend = Object.keys(cl).filter(function (c) {
            if (/^BROMA-/.test(c) || v[c]) return false;
            if (n[c] && n[c].estado === 'norevisitar') return false;
            var fs = (cl[c].facturas || []).map(function (f) { return f.nro; }).filter(function (f) { return f && f !== 'Sin número'; });
            return !(fs.length && fs.every(function (f) { return factHoy[f]; })); // ya volvió a rutearse hoy
          });
          if (!pend.length) return;
          var pat = patBase(ru.pat || k);
          var x = nuevas[pat] || (nuevas[pat] = { chofer: '', clientes: {}, cargas: [], origenes: [] });
          if (ru.chofer) x.chofer = ru.chofer;
          pend.forEach(function (c) {
            var o = Object.assign({}, cl[c]); delete o.pend; o.origen = (x.clientes[c] && x.clientes[c].origen) || cl[c].origen || d; x.clientes[c] = o;
            (ru.cargas || []).forEach(function (cg) { if (x.cargas.indexOf(cg) < 0) x.cargas.push(cg); });
          });
          x.origenes.push({ dia: d, ruta: k, n: pend.length });
          marcas.push({ dia: d, ruta: k, pat: pat });
        });
      });
      return Object.keys(nuevas).reduce(function (cad, pat) {
        return cad.then(function () {
          var x = nuevas[pat], prev = pendDe(pat) || {}, desc = prev.descartados || {}, cl = {};
          Object.keys(x.clientes).forEach(function (c) { if (!desc[c] && !(prev.clientes && prev.clientes[c])) cl[c] = x.clientes[c]; });
          var meta = { pat: pat, chofer: x.chofer || prev.chofer || '', t: fb.AHORA,
            cargas: (prev.cargas || []).concat(x.cargas.filter(function (c) { return (prev.cargas || []).indexOf(c) < 0; })),
            origenes: (prev.origenes || []).concat(x.origenes.filter(function (o) { return !(prev.origenes || []).some(function (q) { return q && q.dia === o.dia && q.ruta === o.ruta; }); })) };
          var b = 'dias/' + hoy + '/pendientes/' + pat;
          return fb.patch(b, meta).then(function () { return Object.keys(cl).length ? fb.patch(b + '/clientes', cl) : null; }).then(function () {
            var P = Object.assign({}, prev, meta, { clientes: Object.assign({}, prev.clientes || {}, cl) });
            st.pend = Object.assign({}, st.pend); st.pend[pat] = P;
            return Promise.all(marcas.filter(function (m) { return m.pat === pat; }).map(function (m) {
              return fb.put('dias/' + m.dia + '/rutas/' + m.ruta + '/arrastrada', { a: hoy, ruta: pat, pend: true, t: fb.AHORA }).then(null, function () { /* el origen ya queda anotado en los pendientes de hoy */ });
            }));
          }).then(function () { return unirPend(pat); });
        });
      }, Promise.resolve()).then(function () { pendScan.dia = hoy; });
    }).then(null, function (e) { st.error = 'No se pudieron traer los pendientes: ' + e.message + '. Se reintenta en unos minutos.'; pintar(); })
      .then(function () { pendScan.corriendo = false; });
  }
  // Descarta un cliente pendiente (por ejemplo, si fue un error por falta de información): sale de la
  // ruta de hoy y no se vuelve a traer.
  function descartarPendCli(pat, cod) {
    var P = pendDe(pat), x = P && P.clientes[cod];
    if (!x || !esModulador()) return Promise.resolve(false);
    var v = st.visitas[pat] && st.visitas[pat][cod];
    if (!confirm('¿Descartás el pendiente ' + cod + ' ' + (x.nombre || '') + ' de ' + pat + (x.origen ? ' (del ' + String(x.origen).split('-').reverse().slice(0, 2).join('/') + ')' : '') + '?\n' +
      (v ? 'Ojo: ya tiene una visita cargada hoy.\n' : '') + 'Sale del reparto de hoy y no se vuelve a traer.')) return Promise.resolve(false);
    var por = (st.perfil && st.perfil.nombre) || fb.sesion().usuario, marca = { por: por, t: fb.AHORA };
    return fb.put('dias/' + DIA + '/pendientes/' + pat + '/descartados/' + cod, marca).then(function () {
      var d = Object.assign({}, P.descartados); d[cod] = marca;
      st.pend = Object.assign({}, st.pend); st.pend[pat] = Object.assign({}, P, { descartados: d });
      return unirPend(pat);
    }).then(function () { return true; }, function (e) { alert('No se pudo descartar: ' + e.message); return false; });
  }
  function descartarPend(key, b) {
    var r = st.rutas && st.rutas[key];
    if (!r || !esModulador()) return;
    var n = Object.keys(r.clientes || {}).length, nVis = Object.keys(st.visitas[key] || {}).length;
    if (!confirm('¿Descartás la planilla de pendientes de ' + patBase(key) + ' (' + n + ' cliente' + (n === 1 ? '' : 's') + ')?\n' +
      (nVis ? 'Ojo: ya tiene ' + nVis + ' visita' + (nVis === 1 ? '' : 's') + ' cargada' + (nVis === 1 ? '' : 's') + ' hoy.\n' : '') + 'Se borra del día de hoy y no se vuelve a traer.')) return;
    if (b) b.disabled = true;
    var por = (st.perfil && st.perfil.nombre) || fb.sesion().usuario;
    var origenes = (r.pendientes && r.pendientes.origenes) || [];
    Promise.all(origenes.map(function (o) {
      return fb.patch('dias/' + o.dia + '/rutas/' + o.ruta + '/arrastrada', { descartada: { por: por, t: fb.AHORA, n: n } }).then(null, function () { /* el origen pudo haberse borrado */ });
    })).then(function () { return fb.patch('dias/' + DIA + '/rutas/' + key, { borrar: true }); }).then(function () { return fb.del('dias/' + DIA + '/rutas/' + key); })
      .then(null, function (e) { alert('No se pudo descartar: ' + e.message); if (b) b.disabled = false; });
  }
  var filtroUs = '';
  function nz(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }
  function pintarChoferes() {
    var el = document.getElementById('ch-users');
    if (!el) return;
    if (!document.getElementById('ch-us-lista')) {
      el.innerHTML = '<div class="ch-us-cab"><input type="search" id="ch-us-buscar" placeholder="Buscar por nombre o usuario" aria-label="Buscar usuario"><span class="ch-sub" id="ch-us-cuenta"></span></div>' +
        '<div id="ch-us-lista"><p class="ch-vacio">Cargando…</p></div>' +
        '<form id="ch-f-nuevo" class="ch-nuevo"><h4>Nuevo usuario</h4><label>Nombre y apellido<input name="n" required></label><label>Usuario<input name="u" required autocapitalize="none" pattern="[A-Za-z0-9._\-]+" title="Letras, números, punto, guion"></label>' +
        '<label>Contraseña<input name="c" required minlength="6"></label><label>Rol<select name="r"><option value="chofer">Chofer</option><option value="vendedor">Vendedor</option><option value="visor">Visor externo</option><option value="modulador">Modulador</option></select></label>' +
        '<label id="ch-nuevo-pats" hidden>Camiones que ve<input name="pats" placeholder="Ej.: LOG039, LOG040" autocapitalize="characters"></label>' +
        '<button class="ch-btn" type="submit">Crear usuario</button><p class="ch-sub" id="ch-nuevo-msg">El chofer entra a la app de choferes, el vendedor a la app de vendedores (jorgevichdarian.github.io/lotodeliver/vendedores/) y el visor externo al seguimiento de reparto (jorgevichdarian.github.io/lotodeliver/visor/), que solo muestra sus camiones y sin importes. Para cambiar una contraseña, por ahora se hace desde la consola de Firebase.</p></form>';
      document.getElementById('ch-us-buscar').oninput = function (e) { filtroUs = e.target.value; pintarListaUsuarios(); };
      document.getElementById('ch-f-nuevo').onsubmit = crearUsuario;
      document.getElementById('ch-f-nuevo').r.onchange = function (e) { document.getElementById('ch-nuevo-pats').hidden = e.target.value !== 'visor'; };
    }
    pintarListaUsuarios();
  }
  // Vendedor de Chess de un usuario Vendedor: con esto la app de vendedores le abre su cartera.
  // Las opciones salen de los clientes de las hojas de ruta publicadas (cada uno trae su vendedor).
  function selVendChess(x) {
    var m = {};
    Object.keys(st.rutas || {}).forEach(function (p) { var cl = st.rutas[p].clientes || {}; Object.keys(cl).forEach(function (c) { var v = cl[c].vend; if (v && v.c != null) m[v.c] = v.n; }); });
    if (x.vend != null && !m[x.vend]) m[x.vend] = x.vendNombre || 'Vendedor ' + x.vend;
    return '<select class="ch-us-vend" data-vendchess="' + esc(x.uid) + '" title="Vendedor de Chess: la app le muestra su cartera"><option value="">Vendedor de Chess…</option>' +
      Object.keys(m).sort(function (a, b) { return String(m[a]).localeCompare(String(m[b])); }).map(function (c) { return '<option value="' + esc(c) + '" data-n="' + esc(m[c]) + '"' + (String(x.vend) === String(c) ? ' selected' : '') + '>' + esc(c + ' · ' + m[c]) + '</option>'; }).join('') + '</select>';
  }
  // Visor externo: patentes que puede ver. Se guardan también como mapa (con sus -REC y -PEND) porque
  // las reglas de Firebase le dejan leer cada camión solo si está en usuarios/{uid}/camiones.
  function leerPatentes(t) {
    var l = [];
    String(t || '').toUpperCase().split(/[\s,;]+/).forEach(function (p) { p = p.replace(/[^A-Z0-9]/g, ''); if (p && l.indexOf(p) < 0) l.push(p); });
    return l;
  }
  function datosVisor(l) {
    var m = {}; l.forEach(function (p) { m[p] = true; m[p + SUF_REC] = true; m[p + SUF_PEND] = true; });
    return { patentes: l.length ? l : null, camiones: l.length ? m : null };
  }
  function recargarUsuarios() { return fb.get('usuarios').then(function (x) { st.usuarios = x || {}; pintarListaUsuarios(); }); }
  function pintarListaUsuarios() {
    var cont = document.getElementById('ch-us-lista');
    if (!cont) return;
    var u = st.usuarios || {}, yo = fb.sesion() && fb.sesion().uid, q = nz(filtroUs);
    var todos = Object.keys(u).map(function (k) { var x = Object.assign({}, u[k]); x.uid = k; return x; });
    var orden = function (a, b) { return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es', { sensitivity: 'base' }); };
    var ver = todos.filter(function (x) { return !q || nz(x.nombre).indexOf(q) >= 0 || nz(x.usuario).indexOf(q) >= 0; });
    var esCho = function (x) { return x.rol !== 'modulador' && x.rol !== 'vendedor' && x.rol !== 'visor'; };
    var deRol = function (r) { return function (x) { return x.rol === r; }; };
    var mod = ver.filter(deRol('modulador')).sort(orden), cho = ver.filter(esCho).sort(orden), ven = ver.filter(deRol('vendedor')).sort(orden), vis = ver.filter(deRol('visor')).sort(orden);
    document.getElementById('ch-us-cuenta').textContent = todos.length + ' usuarios: ' + todos.filter(deRol('modulador')).length + ' moduladores, ' + todos.filter(esCho).length + ' choferes, ' + todos.filter(deRol('vendedor')).length + ' vendedores y ' + todos.filter(deRol('visor')).length + ' visores';
    var fila = function (x) {
      var esYo = x.uid === yo;
      return '<tr><td><b>' + esc(x.nombre) + '</b>' + (esYo ? ' <span class="ch-sub">(vos)</span>' : '') + '</td><td>' + esc(x.usuario) + '</td>' +
        '<td><select data-rol="' + esc(x.uid) + '"' + (esYo ? ' disabled title="No podés cambiar tu propio rol"' : '') + '><option value="chofer"' + (esCho(x) ? ' selected' : '') + '>Chofer</option><option value="vendedor"' + (x.rol === 'vendedor' ? ' selected' : '') + '>Vendedor</option><option value="visor"' + (x.rol === 'visor' ? ' selected' : '') + '>Visor externo</option><option value="modulador"' + (x.rol === 'modulador' ? ' selected' : '') + '>Modulador</option></select>' + (x.rol === 'vendedor' ? selVendChess(x) : '') +
          (x.rol === 'visor' ? '<input class="ch-us-pats" data-pats="' + esc(x.uid) + '" value="' + esc((x.patentes || []).join(', ')) + '" placeholder="Patentes: LOG039, LOG040" title="Camiones que puede ver (separados por coma). Enter para guardar.">' : '') + '</td>' +
        '<td class="ch-sub">' + (x.alta ? new Date(x.alta).toLocaleDateString('es-AR') : '—') + '</td>' +
        '<td>' + (esYo ? '' : '<button type="button" class="ch-us-quitar" data-quitar="' + esc(x.uid) + '" data-nom="' + esc(x.nombre) + '">Quitar acceso</button>') + '</td></tr>';
    };
    var tabla = function (tit, l) {
      return l.length ? '<h4 class="ch-us-tit">' + tit + ' (' + l.length + ')</h4><table class="ch-tabla ch-us-tabla"><thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Alta</th><th></th></tr></thead><tbody>' + l.map(fila).join('') + '</tbody></table>' : '';
    };
    cont.innerHTML = !todos.length ? '<p class="ch-vacio">Cargando…</p>' : !ver.length ? '<p class="ch-vacio">Ningún usuario coincide con "' + esc(filtroUs) + '".</p>' : tabla('Moduladores', mod) + tabla('Choferes', cho) + tabla('Vendedores', ven) + tabla('Visores externos', vis);
    Array.prototype.forEach.call(cont.querySelectorAll('[data-pats]'), function (i) {
      i.onchange = function () {
        i.disabled = true;
        fb.patch('usuarios/' + i.getAttribute('data-pats'), datosVisor(leerPatentes(i.value))).then(recargarUsuarios, function (e) { alert('No se pudieron guardar los camiones: ' + e.message); recargarUsuarios(); });
      };
    });
    Array.prototype.forEach.call(cont.querySelectorAll('[data-vendchess]'), function (s) {
      s.onchange = function () {
        var uid = s.getAttribute('data-vendchess'), c = s.value, n = s.options[s.selectedIndex].getAttribute('data-n') || '';
        s.disabled = true;
        fb.patch('usuarios/' + uid, { vend: c ? +c : null, vendNombre: c ? n : null }).then(recargarUsuarios, function (e) { alert('No se pudo asignar el vendedor: ' + e.message); recargarUsuarios(); });
      };
    });
    Array.prototype.forEach.call(cont.querySelectorAll('[data-rol]'), function (s) {
      s.onchange = function () {
        var uid = s.getAttribute('data-rol'), rol = s.value;
        s.disabled = true;
        fb.patch('usuarios/' + uid, { rol: rol }).then(recargarUsuarios, function (e) { alert('No se pudo cambiar el rol: ' + e.message); recargarUsuarios(); });
      };
    });
    Array.prototype.forEach.call(cont.querySelectorAll('[data-quitar]'), function (b) {
      b.onclick = function () {
        if (!confirm('¿Le quitás el acceso a ' + b.getAttribute('data-nom') + '? Ya no va a poder entrar a la app ni al Tablero.\nSi más adelante lo querés de vuelta, crealo con el mismo usuario y contraseña.')) return;
        b.disabled = true;
        fb.del('usuarios/' + b.getAttribute('data-quitar')).then(recargarUsuarios, function (e) { alert('No se pudo quitar el acceso: ' + e.message); b.disabled = false; });
      };
    });
  }
  function crearUsuario(e) {
    e.preventDefault();
    var f = e.target, msg = document.getElementById('ch-nuevo-msg'), b = f.querySelector('button');
    var nombre = f.n.value.trim(), usuario = f.u.value.trim(), clave = f.c.value, rol = f.r.value;
    b.disabled = true; msg.textContent = 'Creando…';
    fb.crearCuenta(usuario, clave).catch(function (er) {
      // La cuenta ya existe (por ejemplo, se creó pero no se llegó a guardar en la lista, o se le había quitado el acceso):
      // con su contraseña se recupera el uid y se vuelve a dar de alta.
      if (er.codigo !== 'EMAIL_EXISTS') throw er;
      return fb.uidDe(usuario, clave).catch(function () {
        throw new Error('El usuario "' + usuario + '" ya existe, pero la contraseña no coincide. Usá otro nombre de usuario o la contraseña con la que se creó (o borralo en Firebase → Authentication).');
      });
    }).then(function (c) {
      var rec = { nombre: nombre, usuario: LTFirebase.usuarioDe(c.mail), rol: rol, alta: fb.AHORA };
      if (rol === 'visor') Object.assign(rec, datosVisor(leerPatentes(f.pats.value)));
      return fb.put('usuarios/' + c.uid, rec);
    }).then(function () {
      f.reset();
      msg.textContent = 'Listo: ' + nombre + ' ya puede entrar con el usuario ' + usuario + '.';
      return recargarUsuarios();
    }).catch(function (er) { msg.textContent = er.message; }).then(function () { b.disabled = false; });
  }

  // ---------- aviso automático al cliente (notificación web) ----------
  // Los clientes que tocaron "AVISAME" en su página de seguimiento quedan en push/{cod}/{id}. Cuando un camión
  // levanta la ruta, el Tablero del modulador (con la extensión) les manda una notificación con el link para
  // seguir el pedido en vivo, y después mantiene actualizado ese seguimiento. Registro: dias/{día}/avisosAuto/{PAT}.
  var push = { v: null, subs: null, subsAt: 0, enviando: {}, segUlt: {} };
  var LINK_SEG = 'https://jorgevichdarian.github.io/lotodeliver/seguimiento/?t=';
  function tokenSeg() {
    var a = new Uint8Array(18), abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', t = '';
    crypto.getRandomValues(a); for (var i = 0; i < a.length; i++) t += abc[a[i] % abc.length];
    return t;
  }
  function prepararPush() {
    if (push.v || push.prep || !window.LTWebPush || !esModulador()) return push.prep || Promise.resolve(push.v);
    push.prep = fb.get('pushConfig').then(function (c) {
      if (c && c.publica && c.privada) return (push.v = { publica: c.publica, privada: c.privada });
      return LTWebPush.claves().then(function (k) {
        return fb.put('pushConfig', { publica: k.publica, privada: k.privada, creado: fb.AHORA }).then(function () { return (push.v = k); });
      });
    }).then(null, function () { return null; }).then(function (v) { push.prep = null; return v; });
    return push.prep;
  }
  function suscripciones() {
    if (push.subs && Date.now() - push.subsAt < 2 * 6e4) return Promise.resolve(push.subs);
    return fb.get('push').then(function (v) { push.subs = v || {}; push.subsAt = Date.now(); return push.subs; });
  }
  // ---------- avisos al celular del modulador (app /modulador/) ----------
  // Cuando entra un descuento o una visita no concretada nueva, el Tablero (con la extensión, que es el que puede
  // mandar notificaciones) avisa a los celulares suscriptos en pushMod/{uid}/{id}. Para no avisar dos veces si
  // hay varios Tableros abiertos, cada aviso queda anotado en dias/{día}/pushModEnv/{clave}.
  var LINK_MOD = 'https://jorgevichdarian.github.io/lotodeliver/modulador/';
  var avMod = { subs: null, at: 0, visto: {}, corriendo: false };
  function revisarAvisosMod() {
    if (!fb || !fb.sesion() || !esModulador() || !api.enviarPush || !window.LTWebPush || DIA !== LTFirebase.dia() || avMod.corriendo) return;
    var reciente = Date.now() - 3 * 36e5, items = [];
    Object.keys(st.desc || {}).forEach(function (id) {
      var d = st.desc[id];
      if (d && d.estado === 'pendiente' && d.dia === DIA && (+d.tLocal || 0) > reciente)
        items.push({ k: 'd_' + id, title: 'Descuento · ' + patBase(d.pat || ''), body: (d.cliente || '') + ' ' + (d.nombreCliente || '') + ' · ' + (d.motivo || '') + (d.nombre ? ' · ' + d.nombre : ''), url: LINK_MOD + '#desc' });
    });
    Object.keys(st.nc || {}).forEach(function (pat) {
      Object.keys(st.nc[pat] || {}).forEach(function (cod) {
        var n = st.nc[pat][cod];
        if (n && n.estado === 'pendiente' && (+n.tLocal || 0) > reciente && !(st.visitas[pat] && st.visitas[pat][cod]))
          items.push({ k: 'nc_' + pat + '_' + cod + '_' + (n.intento || 1), title: 'Visita no concretada · ' + patBase(pat), body: cod + ' ' + (n.cliente || '') + ' · ' + (n.motivo || '') + (n.nota ? ': ' + n.nota : '') + (n.chofer ? ' · ' + n.chofer : ''), url: LINK_MOD + '#nc' });
      });
    });
    items = items.filter(function (x) { return !avMod.visto[x.k]; });
    if (!items.length) return;
    avMod.corriendo = true;
    var subsP = avMod.subs && Date.now() - avMod.at < 2 * 6e4 ? Promise.resolve(avMod.subs) : fb.get('pushMod').then(function (v) { avMod.subs = v || {}; avMod.at = Date.now(); return avMod.subs; });
    Promise.all([prepararPush(), subsP]).then(function (r) {
      var v = r[0], subs = r[1] || {};
      if (!v) return;
      var lista = [];
      Object.keys(subs).forEach(function (uid) { Object.keys(subs[uid] || {}).forEach(function (id) { var x = subs[uid][id]; if (x && x.endpoint && x.keys) lista.push({ uid: uid, id: id, sub: x }); }); });
      return items.reduce(function (cad, it) {
        return cad.then(function () {
          var marca = 'dias/' + DIA + '/pushModEnv/' + it.k.replace(/[.#$\[\]\/]/g, '_');
          return fb.get(marca).then(function (ya) {
            avMod.visto[it.k] = true;
            if (ya || !lista.length) return;
            return fb.put(marca, { t: fb.AHORA, por: fb.sesion().usuario }).then(function () {
              var payload = { title: it.title, body: it.body, url: it.url, tag: 'mod-' + it.k };
              return Promise.all(lista.map(function (x) {
                return LTWebPush.armar(x.sub, payload, v).then(api.enviarPush).then(function (rr) {
                  if (rr.status === 404 || rr.status === 410) fb.del('pushMod/' + x.uid + '/' + x.id).then(null, function () {});
                }, function () { /* falló este envío */ });
              }));
            });
          });
        });
      }, Promise.resolve());
    }).then(null, function (e) { if (window.console) console.warn('Avisos al modulador:', e && e.message); }).then(function () { avMod.corriendo = false; });
  }
  function revisarAvisosAuto() {
    if (!fb || !fb.sesion() || !esModulador() || !api.enviarPush || DIA !== LTFirebase.dia()) return;
    Object.keys(st.sesiones || {}).forEach(function (pat) {
      var s = st.sesiones[pat];
      if (!s || !+s.inicio || s.fin || Date.now() - +s.inicio > 6 * 36e5) return;
      if ((st.avAuto || {})[pat] || push.enviando[pat] || !(st.rutas && st.rutas[pat])) return;
      push.enviando[pat] = true;
      enviarAvisosRuta(pat).then(null, function () { /* se reintenta en la próxima revisión */ }).then(function () { delete push.enviando[pat]; });
    });
    actualizarSegAuto();
  }
  function enviarAvisosRuta(pat) {
    var quien = st.perfil.nombre || fb.sesion().usuario, base = 'dias/' + DIA + '/avisosAuto/' + pat;
    return prepararPush().then(function (v) {
      if (!v) return;
      return fb.put(base, { estado: 'enviando', por: quien, t: fb.AHORA, tLocal: Date.now() }).then(function () { return suscripciones(); }).then(function (subs) {
        var r = st.rutas[pat], cods = Object.keys(r.clientes || {}).filter(function (cod) { return subs[cod]; }), res = {};
        return cods.reduce(function (cadena, cod) {
          return cadena.then(function () {
            var c = r.clientes[cod], tok = tokenSeg(), e = api.etaDe ? api.etaDe(pat, cod) : null;
            var seg = { v: 1, auto: true, dia: DIA, pat: pat, cod: cod, cliente: c.nombre || '', domicilio: [c.domicilio, c.localidad].filter(Boolean).join(', '), ll: c.ll || null, ventana: c.ventana || '',
              cajones: c.cajones || 0, estado: 'en_camino', eta: e ? e.eta : null, antes: e ? e.antes : null, creado: fb.AHORA, actualizado: Date.now() };
            return fb.put('seguimiento/' + tok, seg).then(function () {
              var payload = { title: 'Logística Total', body: '¡Tu pedido salió en reparto!' + (e && e.eta ? ' Llegada estimada: ' + hhmm(e.eta) + '.' : '') + ' Tocá para seguirlo en vivo.', url: LINK_SEG + tok, tag: 'lt-' + DIA };
              var ids = Object.keys(subs[cod]), ok = 0;
              return Promise.all(ids.map(function (id) {
                var sub = subs[cod][id];
                if (!sub || !sub.endpoint || !sub.keys) return null;
                return LTWebPush.armar(sub, payload, v).then(api.enviarPush).then(function (rr) {
                  if (rr.status >= 200 && rr.status < 300) ok++;
                  else if (rr.status === 404 || rr.status === 410) fb.del('push/' + cod + '/' + id).then(null, function () {}); // el cliente la desactivó
                }, function () { /* falló este envío */ });
              })).then(function () { res[cod] = { ok: ok, n: ids.length, tok: tok, t: Date.now() }; });
            });
          });
        }, Promise.resolve()).then(function () {
          var nOk = Object.keys(res).filter(function (k) { return res[k].ok; }).length;
          return fb.put(base, { estado: 'enviado', por: quien, t: fb.AHORA, tLocal: Date.now(), clientes: Object.keys(res).length ? res : null, nSus: cods.length, nOk: nOk });
        });
      });
    });
  }
  // Mantiene al día los seguimientos creados por el aviso automático (estado, hora estimada, camión cerca).
  function actualizarSegAuto() {
    if (Date.now() - (push.segAt || 0) < 90000) return;
    push.segAt = Date.now();
    Object.keys(st.avAuto || {}).forEach(function (pat) {
      var cl = (st.avAuto[pat] || {}).clientes || {};
      Object.keys(cl).forEach(function (cod) {
        var tok = cl[cod].tok; if (!tok) return;
        var v = st.visitas[pat] && st.visitas[pat][cod], n = st.nc[pat] && st.nc[pat][cod], s = st.sesiones[pat] || {}, g = st.gps[pat], d;
        if (v && v.estado) d = { estado: v.estado === 'modulado' ? 'no_entregado' : v.estado === 'parcial' ? 'parcial' : 'entregado', motivo: v.estado === 'modulado' ? v.motivo || null : null, tFin: v.tLocal || Date.now(), eta: null, camion: null };
        else if (n && n.estado !== 'revisita') d = { estado: 'no_concretada', motivo: n.motivo || null, eta: null, camion: null };
        else if (s.checkin && s.checkin.cod === cod) d = { estado: 'en_el_lugar', tLlego: s.checkin.tIn, eta: null, camion: null };
        else {
          var e = api.etaDe ? api.etaDe(pat, cod) : null;
          d = { estado: 'en_camino', eta: e ? e.eta : null, antes: e ? e.antes : null,
            camion: e && e.antes <= 3 && g && g.lat != null && Date.now() - (g.tLocal || g.t) < 10 * 6e4 ? { lat: g.lat, lng: g.lng, t: g.tLocal || g.t } : null };
        }
        var firma = JSON.stringify(d);
        if (push.segUlt[tok] === firma) return;
        push.segUlt[tok] = firma;
        d.actualizado = Date.now();
        fb.patch('seguimiento/' + tok, d).then(null, function () { delete push.segUlt[tok]; });
      });
    });
  }
  setInterval(revisarAvisosAuto, 60000);
  function avisoAutoDe(pat) { return (st.avAuto || {})[pat] || null; }
  function checkDe(pat) { return (st.check || {})[pat] || null; }
  function textoCheck(c) { return c.ok ? 'Checklist OK ' + hhmm(c.tLocal) : (c.criticos && c.criticos.length ? 'Checklist: ' + c.criticos.length + ' crítico' + (c.criticos.length > 1 ? 's' : '') + ' NO OK' : 'Checklist: ' + c.noOk.length + ' NO OK') + ' · ' + hhmm(c.tLocal); }
  function detalleCheck(c) { return (c.chofer ? c.chofer + '. ' : '') + (c.noOk && c.noOk.length ? 'NO OK: ' + c.noOk.join(', ') + '.' : 'Todo OK.') + (c.obs ? ' Observación: ' + c.obs : ''); }
  function chipCheckHtml(c, cierre, corto) {
    var t = textoCheck(c); if (cierre) t = t.replace(/^Checklist/, 'Cierre'); else if (corto) t = t.replace(/^Checklist/, 'Salida');
    return '<span class="chip-check ' + (c.ok ? 'ok' : c.criticos && c.criticos.length ? 'crit' : 'obs') + '" title="' + esc((cierre ? 'Checklist de cierre. ' : 'Checklist de salida. ') + detalleCheck(c)) + '">' + esc(t) + '</span>';
  }
  function celdaCheck(pat) {
    var c = checkDe(pat) || (tipoDer(pat) ? checkDe(patBase(pat)) : null), cc = (st.checkC || {})[pat];
    if (!c && !cc) return '<td><span class="ch-sub">—</span></td>';
    return '<td>' + (c ? chipCheckHtml(c, false, true) : '') + (cc ? chipCheckHtml(cc, true) : '') + '</td>';
  }
  function celdaAuto(pat) {
    var a = avisoAutoDe(pat);
    if (!a) return '<td class="n"><span class="ch-sub">—</span></td>';
    if (a.estado === 'enviando') return '<td class="n"><span class="ch-sub">Enviando…</span></td>';
    return '<td class="n" title="' + esc('Aviso automático a las ' + hhmm(a.tLocal || a.t) + ': ' + (a.nOk || 0) + ' de ' + (a.nSus || 0) + ' clientes con AVISAME lo recibieron') + '">🔔 ' + (a.nOk || 0) + '</td>';
  }

  // ---------- % de clientes avisados por día (para el Histórico) ----------
  // Avisados = recibieron el aviso de WhatsApp del chofer o la notificación automática (AVISAME).
  // Se excluyen los supermercados (por razón social, igual que la prioridad de la ruta óptima).
  var RE_SUPER = /\b(COTO|INC|S\.?\s?A\.?\s?I\.?\s?E\.?\s?P\.?|SAIEP|S\.?\s?A\.?\s?IMP\.?\s?Y\s?EXP\.?|DORINKA|COOPERATIVA OBRERA|COOP\.? OBRERA|COOP\.?\s?OBR\.?|CARREFOUR|LA AN[OÓ]NIMA|AN[OÓ]NIMA|CHANGOM[AÁ]S|WALMART|JUMBO|VEA|DISCO|MAKRO|VITAL|DIARCO|YAGUAR|MAXICONSUMO|SUPERMERCADOS?|HIPERMERCADOS?|AUTOSERVICIO MAYORISTA)\b/i;
  function calcAvisosDia(rutas, sesiones, auto) {
    var r = { tot: 0, avisados: 0, manual: 0, auto: 0, supers: 0 };
    Object.keys(rutas || {}).forEach(function (pat) {
      var cl = (rutas[pat] || {}).clientes || {}, av = (sesiones && sesiones[pat] && sesiones[pat].avisos) || {}, au = (auto && auto[pat] && auto[pat].clientes) || {};
      Object.keys(cl).forEach(function (cod) {
        if (RE_SUPER.test(String(cl[cod].nombre || ''))) { r.supers++; return; }
        r.tot++;
        var m = !!av[cod], a = !!(au[cod] && au[cod].ok);
        if (m) r.manual++; if (a) r.auto++; if (m || a) r.avisados++;
      });
    });
    return r;
  }
  // ---------- bultos entregados sobre los ruteados ----------
  // Bultos de un cliente: los de sus facturas (sin notas de crédito). Entregado cuenta todo; parcial cuenta las
  // facturas entregadas (si el chofer marcó cuáles; si no, todo); no entregado y rechazado, nada.
  function esNC(f) { return /NOTA\s*(DE\s*)?CR[EÉ]D|N\.?\s*CR[EÉ]D|^N\.?C\.?[\s\-]|CREDITO/i.test(String(f.nro || '')) || +f.importe < 0; }
  function bultosFact(f) { return (f.items || []).reduce(function (a, i) { return a + (+i.bultos || 0); }, 0); }
  function calcBultosDia(rutas, visitas) {
    var r = { tot: 0, ent: 0 };
    Object.keys(rutas || {}).forEach(function (pat) {
      var cl = (rutas[pat] || {}).clientes || {}, vs = (visitas && visitas[pat]) || {};
      Object.keys(cl).forEach(function (cod) {
        if (/^BROMA-/.test(cod)) return;
        var fs = (cl[cod].facturas || []).filter(function (f) { return !esNC(f); }), b = fs.reduce(function (a, f) { return a + bultosFact(f); }, 0), v = vs[cod];
        r.tot += b;
        if (!v) return;
        if (v.estado === 'entregado') r.ent += b;
        else if (v.estado === 'parcial') r.ent += v.entregadas && v.entregadas.length ? fs.filter(function (f) { return v.entregadas.indexOf(f.nro) >= 0; }).reduce(function (a, f) { return a + bultosFact(f); }, 0) : b;
      });
    });
    r.tot = Math.round(r.tot * 100) / 100; r.ent = Math.round(r.ent * 100) / 100;
    return r;
  }
  function avisosDias(fechas) {
    var hoy = LTFirebase.dia(), cache = leer('ldAvisosDia', {}), out = {};
    var pend = fechas.filter(function (d) { if (d < hoy && cache[d] && (cache[d].sinApp || cache[d].bultos)) { out[d] = cache[d]; return false; } return true; });
    var i = 0;
    function uno() {
      var d = pend[i++]; if (!d) return Promise.resolve();
      if (d === DIA && st.rutas) { out[d] = calcAvisosDia(st.rutas, st.sesiones, st.avAuto); out[d].bultos = calcBultosDia(st.rutas, st.visitas); return uno(); }
      return Promise.all([fb.get('dias/' + d + '/sesiones'), fb.get('dias/' + d + '/avisosAuto')]).then(function (r) {
        if (!r[0]) { out[d] = null; if (d < hoy) cache[d] = { sinApp: true }; return; } // día sin app de choferes
        return Promise.all([fb.get('dias/' + d + '/rutas'), fb.get('dias/' + d + '/visitas')]).then(function (x) {
          var rutas = x[0];
          out[d] = rutas ? calcAvisosDia(rutas, r[0], r[1]) : null;
          if (out[d]) out[d].bultos = calcBultosDia(rutas, x[1]);
          if (d < hoy && out[d]) cache[d] = out[d];
        });
      }).then(null, function () { out[d] = null; }).then(uno);
    }
    return uno().then(function () { guardar('ldAvisosDia', cache); Object.keys(out).forEach(function (k) { if (out[k] && out[k].sinApp) out[k] = null; }); return out; });
  }

  // ---------- cierre automático de jornadas a las 23:59 ----------
  // Cada jornada abierta se cierra a las 23:59 del día en que se abrió. Lo hace la app del chofer y, por si el
  // celular quedó apagado, también el Tablero del modulador (el día que mira y los 3 anteriores).
  function finDelDia(t) { var d = new Date(t); d.setHours(23, 59, 0, 0); return d.getTime(); }
  // Límite: 23:59 del día en que se abrió, pero nunca antes de las 23:59 del día de la ruta (una ruta de hoy
  // abierta ayer —antes de que existiera el límite de horario— se cierra hoy a las 23:59).
  function limiteSes(dia, s) {
    var p = dia.split('-'), inicioDia = new Date(+p[0], +p[1] - 1, +p[2]).getTime();
    return finDelDia(Math.max(+(s.abierta || s.inicio) || 0, inicioDia));
  }
  function cerrarVencidas(dia, sesiones) {
    Object.keys(sesiones || {}).forEach(function (pat) {
      var s = sesiones[pat];
      if (!s || !(+(s.abierta || s.inicio))) return;
      var lim = limiteSes(dia, s);
      // Cierre automático hecho antes de tiempo (versión anterior): se reabre.
      if (s.fin && s.cierreAuto && +s.fin < lim && Date.now() < lim) {
        fb.patch('dias/' + dia + '/sesiones/' + pat, { fin: null, cierreAuto: null, cerradoPor: null }).then(null, function () { /* se reintenta */ });
        return;
      }
      if (s.fin || Date.now() < lim) return;
      fb.patch('dias/' + dia + '/sesiones/' + pat, { fin: lim, checkin: null, cierreAuto: true, cerradoPor: 'Cierre automático 23:59' }).then(null, function () { /* se reintenta */ });
    });
  }
  var revisadosDias = {};
  function revisarCierres() {
    if (!fb || !fb.sesion() || !esModulador()) return;
    cerrarVencidas(DIA, st.sesiones);
    for (var i = 1; i <= 3; i++) {
      var d = new Date(); d.setDate(d.getDate() - i);
      var dia = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
      if (dia === DIA || revisadosDias[dia] > Date.now() - 30 * 6e4) continue;
      revisadosDias[dia] = Date.now();
      (function (dd) { fb.get('dias/' + dd + '/sesiones').then(function (ss) { cerrarVencidas(dd, ss); }, function () { /* sin conexión */ }); })(dia);
    }
  }
  setInterval(revisarCierres, 60000);

  // ---------- KPI de modulación ----------
  // Objetivos: descuentos resueltos en menos de 3 min, no concretadas que se terminaron entregando (total o parcial) ≥ 65 % de las visitas
  // no concretadas y rechazo de clientes por debajo del 3,5 % de los clientes visitados.
  var OBJ = { desc: 3 * 60e3, rev: 65, rech: 3.5 };
  function finales(visitas) { var out = []; Object.keys(visitas || {}).forEach(function (pat) { Object.keys(visitas[pat] || {}).forEach(function (cod) { var v = visitas[pat][cod]; if (v && /^(entregado|parcial|modulado)$/.test(v.estado)) out.push(v); }); }); return out; }
  function listaNcDe(nc) { var out = []; Object.keys(nc || {}).forEach(function (pat) { Object.keys(nc[pat] || {}).forEach(function (cod) { var n = Object.assign({}, nc[pat][cod]); n.pat = pat; n.cod = cod; out.push(n); }); }); return out; }
  function tResolucion(d) { var t0 = +d.t || +d.tLocal || 0, t1 = +d.tResp || 0; return d.estado !== 'pendiente' && t0 && t1 >= t0 ? t1 - t0 : null; }
  function calcKpis(descs, ncs, fins) {
    var tiempos = descs.map(tResolucion).filter(function (x) { return x != null; });
    // Visitas no concretadas que al final se entregaron (total o parcial).
    var rev = ncs.filter(function (n) { return n.entrega === 'entregado' || n.entrega === 'parcial'; }).length;
    var rech = fins.filter(function (v) { return v.estado === 'modulado'; }).length;
    return {
      desc: { n: tiempos.length, pend: descs.filter(function (d) { return d.estado === 'pendiente'; }).length, prom: tiempos.length ? tiempos.reduce(function (a, b) { return a + b; }, 0) / tiempos.length : null },
      rev: { n: ncs.length, si: rev, pct: ncs.length ? rev * 100 / ncs.length : null },
      rech: { n: fins.length, si: rech, pct: fins.length ? rech * 100 / fins.length : null },
    };
  }
  function dur(ms) { if (ms == null) return '—'; var s = Math.round(ms / 1000), m = Math.floor(s / 60); return m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min ' + ('0' + s % 60).slice(-2) + ' s'; }
  function pct(x) { return x == null ? '—' : x.toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' %'; }
  function htmlKpis(k) {
    function tarjeta(tit, val, ok, obj, det) {
      return '<div class="kpi ' + (ok == null ? 'sd' : ok ? 'ok' : 'mal') + '"><span class="kpi-tit">' + tit + '</span><b class="kpi-val">' + val + '</b>' +
        '<span class="kpi-obj">' + (ok == null ? 'Sin datos' : ok ? '✓ En objetivo' : '✗ Fuera de objetivo') + ' · ' + obj + '</span><span class="kpi-det">' + det + '</span></div>';
    }
    return tarjeta('Resolución de descuentos', dur(k.desc.prom), k.desc.prom == null ? null : k.desc.prom < OBJ.desc, 'objetivo &lt; 3 min',
        'Promedio de ' + k.desc.n + (k.desc.n === 1 ? ' pedido respondido' : ' pedidos respondidos') + (k.desc.pend ? ' · ' + k.desc.pend + ' sin responder' : '')) +
      tarjeta('No concretadas que se entregaron', pct(k.rev.pct), k.rev.pct == null ? null : k.rev.pct >= OBJ.rev, 'objetivo ≥ 65 %',
        k.rev.si + ' de ' + k.rev.n + (k.rev.n === 1 ? ' visita no concretada' : ' visitas no concretadas') + ' (entrega total o parcial)') +
      tarjeta('Rechazo de clientes', pct(k.rech.pct), k.rech.pct == null ? null : k.rech.pct < OBJ.rech, 'objetivo &lt; 3,5 %',
        k.rech.si + ' de ' + k.rech.n + ' clientes visitados (“No se entregó”)');
  }
  function pintarKpis() {
    var el = document.getElementById('ch-kpis'); if (!el) return;
    var descs = Object.keys(st.desc || {}).map(function (k) { return st.desc[k]; }).filter(function (d) { return d && (!d.dia || d.dia === DIA) && enSeg(d.pat, d.cliente, d.nombreCliente); });
    var ncs = listaNcDe(st.nc).concat(Object.keys(st.ncman || {}).map(function (k) { return st.ncman[k]; })).filter(function (n) { return enSeg(n.pat, n.cod, n.nombre || n.cliente); }).map(function (n) {
      var v = visitaDe(st.visitas || {}, n.pat, n.cod); return Object.assign({}, n, { entrega: v ? v.estado : '' });
    });
    el.innerHTML = htmlKpis(calcKpis(descs, ncs, finales(visitasDeSeg())));
  }

  // ---------- pestaña "Reporte de modulación" (histórico) ----------
  var rm = { el: null, desde: '', hasta: '', conDesc: true, cache: {}, datos: null, cargando: false, error: '' };
  function diaMas(d, n) { var x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2); }
  function fechaCorta(d) { var p = d.split('-'); return ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][new Date(d + 'T12:00:00').getDay()] + ' ' + p[2] + '/' + p[1]; }
  function nombreCli(cod, alt) { return alt || (api.nombreDe && api.nombreDe(cod)) || ''; }
  function cargarDia(d) {
    var hoy = LTFirebase.dia();
    if (rm.cache[d] && d < hoy) return Promise.resolve(rm.cache[d]);
    return Promise.all([fb.get('dias/' + d + '/noconcretadas'), fb.get('dias/' + d + '/visitas'), fb.get('dias/' + d + '/ncmanual'), fb.get('dias/' + d + '/checklist'), fb.get('dias/' + d + '/checklistCierre')]).then(function (r) {
      rm.cache[d] = { nc: r[0] || {}, visitas: r[1] || {}, ncman: r[2] || {}, check: r[3] || {}, checkC: r[4] || {} };
      return rm.cache[d];
    });
  }
  function cargarModulacion() {
    if (!rm.desde || !rm.hasta || rm.desde > rm.hasta) { rm.error = 'Revisá las fechas.'; pintarModulacion(); return; }
    var dias = [], d = rm.desde;
    while (d <= rm.hasta && dias.length < 62) { dias.push(d); d = diaMas(d, 1); }
    rm.cargando = true; rm.error = ''; pintarModulacion();
    var q = '&orderBy=' + encodeURIComponent('"dia"') + '&startAt=' + encodeURIComponent('"' + rm.desde + '"') + '&endAt=' + encodeURIComponent('"' + rm.hasta + '"');
    // De a 4 días por vez, para no ocupar todas las conexiones con Firebase.
    var porDia = {}, i = 0;
    function lote() {
      var tanda = dias.slice(i, i + 4); i += 4;
      if (!tanda.length) return Promise.resolve();
      return Promise.all(tanda.map(function (x) { return cargarDia(x).then(function (v) { porDia[x] = v; }); })).then(lote);
    }
    Promise.all([fb.get('descuentos', q), lote()]).then(function (r) {
      var descs = Object.keys(r[0] || {}).map(function (k) { var x = Object.assign({ id: k }, r[0][k]); return x; }).filter(function (x) { return x.dia >= rm.desde && x.dia <= rm.hasta; });
      rm.datos = { dias: dias, porDia: porDia, descs: descs, recortado: d <= rm.hasta };
    }).catch(function (e) { rm.error = 'No se pudo leer el histórico: ' + e.message; }).then(function () { rm.cargando = false; pintarModulacion(); });
  }
  // Visitas no concretadas del día: las de la app y las cargadas a mano en este reporte
  // (dias/{día}/ncmanual/{id}, origen "manual"), con el estado de entrega del pedido ese día.
  function visitaDe(visitas, pat, cod) {
    if (pat && visitas[pat] && visitas[pat][cod]) return visitas[pat][cod];
    var r = null; Object.keys(visitas || {}).forEach(function (p) { if (!r && visitas[p] && visitas[p][cod]) r = visitas[p][cod]; });
    return r;
  }
  function ncDelDia(x, d) {
    var out = listaNcDe(x.nc).map(function (n) { n.origen = 'app'; return n; });
    Object.keys(x.ncman || {}).forEach(function (id) { var n = Object.assign({}, x.ncman[id]); n.id = id; n.origen = 'manual'; out.push(n); });
    out.forEach(function (n) { n.dia = d; var v = visitaDe(x.visitas || {}, n.pat, n.cod); n.visitado = !!v; n.entrega = v ? v.estado : ''; });
    return out;
  }
  var EST_ENT = { entregado: ['Entregado', 'ok'], parcial: ['Entrega parcial', 'parc'], modulado: ['No se entregó', 'mal'] };
  function minTxt(x) { return x == null || !isFinite(x) ? '—' : (+x).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' min'; }
  // Demora promedio del cliente (historial del check-in; si el modulador la fijó a mano, también esa).
  function demProm(cod) {
    var e = st.demEst && st.demEst[cod], m = st.demMan && st.demMan[cod];
    return { hist: e ? e.prom : null, n: e ? e.n : 0, man: m && +m.min >= 0 ? +m.min : null };
  }
  function demPromHtml(cod) {
    var d = demProm(cod);
    if (d.hist == null && d.man == null) return '—';
    return (d.hist != null ? minTxt(d.hist) + ' <small>(' + d.n + (d.n === 1 ? ' visita' : ' visitas') + ')</small>' : '') + (d.man != null ? (d.hist != null ? '<br>' : '') + '<small>Manual: ' + minTxt(d.man) + '</small>' : '');
  }
  function entregaNC(n) { return EST_ENT[n.entrega] || ['Sin entregar', 'sd']; }
  function filasModulacion() {
    var D = rm.datos, nc = [], dem = [], vis = [];
    D.dias.forEach(function (d) {
      var x = D.porDia[d] || { nc: {}, visitas: {} };
      ncDelDia(x, d).forEach(function (n) { n.chofer = choferNc(n); nc.push(n); });
      Object.keys(x.visitas).forEach(function (pat) {
        Object.keys(x.visitas[pat] || {}).forEach(function (cod) {
          var v = x.visitas[pat][cod]; if (!v) return;
          var ch = choferDe(v, pat);
          if (/^(entregado|parcial|modulado)$/.test(v.estado)) vis.push({ dia: d, pat: pat, cod: cod, estado: v.estado, motivo: v.motivo, nota: v.nota, tLocal: v.tLocal, chofer: ch });
          if (+v.demora > 0 && !/^BROMA-/.test(cod)) dem.push({ dia: d, pat: pat, cod: cod, demora: +v.demora, estado: v.estado, chofer: ch });
        });
      });
      listaNcDe(x.nc).forEach(function (n) { if (+n.demora > 0 && !(x.visitas[n.pat] && x.visitas[n.pat][n.cod])) dem.push({ dia: d, pat: n.pat, cod: n.cod, demora: +n.demora, estado: 'no_concretada', nombre: n.cliente, chofer: choferNc(n) }); });
    });
    var descs = D.descs.map(function (q) { q.chofer = choferDesc(q); return q; });
    // Lista de choferes del período (para el filtro) y filtro aplicado a todo el reporte.
    var ch = {}; vis.concat(nc, descs).forEach(function (x) { if (x.chofer) ch[x.chofer] = 1; });
    var choferes = Object.keys(ch).sort(function (a, b) { return a.localeCompare(b); });
    if (rm.chofer && !ch[rm.chofer]) rm.chofer = '';
    var f = function (x) { return !rm.chofer || x.chofer === rm.chofer; };
    nc = nc.filter(f); vis = vis.filter(f); descs = descs.filter(f); dem = dem.filter(f);
    var porDia = {};
    D.dias.forEach(function (d) { porDia[d] = dem.filter(function (x) { return x.dia === d; }).sort(function (a, b) { return b.demora - a.demora; }).slice(0, 10); });
    var orden = function (a, b) { return a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : (b.tLocal || 0) - (a.tLocal || 0); };
    nc.sort(orden); vis.sort(orden); descs.sort(orden);
    return { nc: nc, descs: descs, dem: porDia, fins: vis, vis: vis, choferes: choferes };
  }
  function ventanaCli(cod) { return (api.ventanaDe && api.ventanaDe(cod)) || '—'; }
  // true si la visita fue fuera de la ventana del cliente (solo si la ventana tiene horarios).
  function fueraVentana(n) {
    if (!n.tLocal) return false;
    var w = ventanaCli(n.cod), t = new Date(n.tLocal), m = t.getHours() * 60 + t.getMinutes(), rangos = [];
    w.replace(/(\d{1,2}):(\d{2}) a (\d{1,2}):(\d{2})/g, function (_, a, b, c, d) { rangos.push([+a * 60 + +b, +c * 60 + +d]); });
    return rangos.length > 0 && !rangos.some(function (r) { return m >= r[0] && m <= r[1]; });
  }
  function nomUid(uid) { var u = st.usuarios && uid && st.usuarios[uid]; return u ? u.nombre || u.usuario : ''; }
  function choferNc(n) { return nomUid(n.uid) && n.origen !== 'manual' ? nomUid(n.uid) : n.chofer || n.usuario || (n.pat ? 'Camión ' + n.pat : ''); }
  function choferDesc(d) { return nomUid(d.uid) || d.nombre || d.usuario || (d.pat ? 'Camión ' + d.pat : ''); }
  // Nombre del chofer que cargó la visita (usuario de la app → nombre del alta de usuarios).
  function choferDe(v, pat) { return nomUid(v.uid) || v.usuario || ('Camión ' + pat); }
  // Rechazos por chofer: [{ chofer, n, rech, pct }] ordenado por % de rechazo.
  function rechPorChofer(vis) {
    var m = {};
    vis.forEach(function (v) { var k = m[v.chofer] || (m[v.chofer] = { chofer: v.chofer, n: 0, rech: 0 }); k.n++; if (v.estado === 'modulado') k.rech++; });
    return Object.keys(m).map(function (k) { var x = m[k]; x.pct = x.n ? x.rech * 100 / x.n : 0; return x; }).sort(function (a, b) { return b.pct - a.pct || b.rech - a.rech || a.chofer.localeCompare(b.chofer); });
  }
  var EST_VIS = { entregado: 'Entregado', parcial: 'Parcial', modulado: 'No se entregó', no_concretada: 'No concretada' };
  function respNC(n) { return n.estado === 'gestion' ? 'En gestión' + (n.visitado ? ' (ya visitado)' : '') : n.estado === 'revisita' ? 'Re-visita confirmada' : n.estado === 'norevisitar' ? 'No re-visitar' : n.visitado ? 'Sin respuesta (ya visitado)' : 'Sin respuesta'; }
  function itemsDesc(d) { return (d.items && d.items.length ? d.items : d.sku ? [{ sku: d.sku, cantidad: d.cantidad }] : []).map(function (i) { return (i.sku || '') + (i.desc ? ' - ' + i.desc : '') + (i.cantidad != null || i.bultos != null ? ' (' + cantTexto(i) + ')' : ''); }).join(' · '); }
  function pintarModulacion() {
    var el = rm.el; if (!el || el.hidden) return;
    if (!fb) { el.innerHTML = '<div class="ch-card"><p>Falta conectar la app con Firebase.</p></div>'; return; }
    if (!fb.sesion() || !st.perfil) { el.innerHTML = '<div class="ch-card"><h2>Reporte de modulación</h2><p>Para ver el reporte, entrá primero con tu usuario en la pestaña <a href="#choferes">App choferes</a>.</p></div>'; return; }
    var h = '<div class="rm-cab"><div><h2>Reporte de modulación</h2><p class="ch-sub">Histórico de visitas no concretadas, descuentos y demoras por cliente.</p></div>' +
      '<form class="rm-filtros" id="rm-f"><label>Desde<input type="date" name="desde" value="' + rm.desde + '" required></label><label>Hasta<input type="date" name="hasta" value="' + rm.hasta + '" required></label>' +
      '<span class="rm-rapidos"><button type="button" class="ch-mini" data-rr="0">Hoy</button><button type="button" class="ch-mini" data-rr="6">7 días</button><button type="button" class="ch-mini" data-rr="29">30 días</button></span>' +
      (rm.datos ? '<label>Chofer<select id="rm-chofer" class="' + (rm.chofer ? 'activo' : '') + '"><option value="">Todos los choferes</option>' + filasModulacion().choferes.map(function (c) { return '<option' + (c === rm.chofer ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' : '') +
      '<label class="chk"><input type="checkbox" name="cd"' + (rm.conDesc ? ' checked' : '') + '> Ver descuentos</label>' +
      '<button class="ch-btn" type="submit"' + (rm.cargando ? ' disabled' : '') + '>' + (rm.cargando ? 'Leyendo…' : 'Ver reporte') + '</button>' +
      (rm.datos ? '<button type="button" class="ch-btn sec" id="rm-csv">Descargar Excel (CSV)</button>' : '') + '</form></div>' +
      (rm.error ? '<p class="ch-error">' + esc(rm.error) + '</p>' : '');
    if (rm.datos && !rm.cargando) {
      var R = filasModulacion(), D = rm.datos;
      h += (D.recortado ? '<p class="ch-sub">Se muestran los primeros 62 días del rango.</p>' : '') +
        '<div class="kpis">' + htmlKpis(calcKpis(R.descs, R.nc, R.vis)) + '</div>';
      // Resumen por día
      h += '<section class="ch-card rm-sec"><h3>Resumen por día</h3><div class="rm-tabla-w"><table class="rm-tabla"><thead><tr><th>Día</th><th class="n">Clientes visitados</th><th class="n">Rechazo</th><th class="n">No concretadas</th><th class="n">Se entregaron</th>' + (rm.conDesc ? '<th class="n">Descuentos</th><th class="n">Resolución prom.</th>' : '') + '</tr></thead><tbody>' +
        D.dias.slice().reverse().map(function (d) {
          var deD = function (q) { return q.dia === d; }, k = calcKpis(R.descs.filter(deD), R.nc.filter(deD), R.vis.filter(deD));
          var cls = function (ok) { return ok == null ? '' : ok ? ' ok' : ' mal'; };
          return '<tr><td>' + fechaCorta(d) + '</td><td class="n">' + k.rech.n + '</td><td class="n' + cls(k.rech.pct == null ? null : k.rech.pct < OBJ.rech) + '">' + pct(k.rech.pct) + '</td><td class="n">' + k.rev.n + '</td><td class="n' + cls(k.rev.pct == null ? null : k.rev.pct >= OBJ.rev) + '">' + pct(k.rev.pct) + '</td>' +
            (rm.conDesc ? '<td class="n">' + (k.desc.n + k.desc.pend) + '</td><td class="n' + cls(k.desc.prom == null ? null : k.desc.prom < OBJ.desc) + '">' + dur(k.desc.prom) + '</td>' : '') + '</tr>';
        }).join('') + '</tbody></table></div></section>';
      // Checklists de liberación
      var cks = [];
      D.dias.forEach(function (d) { var x = D.porDia[d] || {}; [['check', 'Salida'], ['checkC', 'Cierre']].forEach(function (m) { Object.keys(x[m[0]] || {}).forEach(function (pat) { var c = x[m[0]][pat]; if (c) cks.push(Object.assign({ dia: d, pat: pat, quien: nomUid(c.uid) || c.nombre || c.chofer, mom: m[1] }, c)); }); }); });
      cks = cks.filter(function (c) { return !rm.chofer || c.quien === rm.chofer; }).sort(function (a, b) { return a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : (b.tLocal || 0) - (a.tLocal || 0); });
      var ckNo = cks.filter(function (c) { return !c.ok; });
      h += '<section class="ch-card rm-sec rm-check"><h3>Checklist de liberación <small>(' + cks.length + ' · ' + ckNo.length + ' con NO OK)</small></h3>' +
        (ckNo.length ? '<div class="rm-tabla-w"><table class="rm-tabla"><thead><tr><th>Día</th><th>Momento</th><th>Hora</th><th>Camión</th><th>Chofer</th><th>Ítems NO OK</th><th>Observación</th></tr></thead><tbody>' +
          ckNo.map(function (c) { return '<tr><td>' + fechaCorta(c.dia) + '</td><td>' + esc(c.mom) + '</td><td>' + hhmm(c.tLocal) + '</td><td>' + esc(c.pat) + '</td><td>' + esc(c.quien || '') + '</td><td>' + (c.criticos && c.criticos.length ? '<span class="rm-est mal">' + c.criticos.length + ' crítico' + (c.criticos.length > 1 ? 's' : '') + '</span> ' : '') + esc((c.noOk || []).join(', ')) + '</td><td>' + esc(c.obs || '') + '</td></tr>'; }).join('') +
          '</tbody></table></div>' : '<p class="ch-vacio">' + (cks.length ? 'Todos los checklists de estas fechas dieron OK.' : 'No hay checklists cargados en estas fechas.') + '</p>') + '</section>';
      // Rechazos (con filtro por chofer)
      var porCh = rechPorChofer(R.vis);
      var rechs = R.vis.filter(function (v) { return v.estado === 'modulado' && (!rm.chofer || v.chofer === rm.chofer); });
      h += '<section class="ch-card rm-sec rm-rech"><div class="rm-sec-cab"><h3>Rechazos <small>(' + rechs.length + ')</small></h3>' + (rm.chofer ? '' : '<span class="ch-sub">Tocá un chofer para ver solo lo suyo en todo el reporte.</span>') + '</div>' +
        (porCh.length ? '<div class="rm-tabla-w"><table class="rm-tabla rm-tabla-ch"><thead><tr><th>Chofer</th><th class="n">Clientes visitados</th><th class="n">Rechazos</th><th class="n">% rechazo</th></tr></thead><tbody>' +
          porCh.map(function (x) {
            return '<tr data-ch="' + esc(x.chofer) + '" class="' + (x.chofer === rm.chofer ? 'sel' : '') + '"><td>' + esc(x.chofer) + '</td><td class="n">' + x.n + '</td><td class="n">' + x.rech + '</td><td class="n ' + (x.pct < OBJ.rech ? 'ok' : 'mal') + '">' + pct(x.pct) + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '<p class="ch-vacio">No hay visitas cargadas en la app en estas fechas.</p>') +
        (rechs.length ? '<h4 class="rm-sub">Detalle de rechazos' + (rm.chofer ? ' de ' + esc(rm.chofer) : '') + '</h4><div class="rm-tabla-w"><table class="rm-tabla"><thead><tr><th>Día</th><th>Hora</th><th>Camión</th><th>Cliente</th><th>Chofer</th><th>Motivo</th></tr></thead><tbody>' +
          rechs.map(function (v) { return '<tr><td>' + fechaCorta(v.dia) + '</td><td>' + hhmm(v.tLocal) + '</td><td>' + esc(v.pat) + '</td><td><b>' + esc(v.cod) + '</b> ' + esc(nombreCli(v.cod)) + '</td><td>' + esc(v.chofer) + '</td><td>' + esc(v.motivo || '') + (v.nota ? '<br><small>' + esc(v.nota) + '</small>' : '') + '</td></tr>'; }).join('') +
          '</tbody></table></div>' : (porCh.length ? '<p class="ch-vacio">Sin rechazos' + (rm.chofer ? ' de ' + esc(rm.chofer) : '') + ' en estas fechas.</p>' : '')) + '</section>';
      // Visitas no concretadas
      h += '<section class="ch-card rm-sec rm-nc"><div class="rm-sec-cab"><h3>Visitas no concretadas <small>(' + R.nc.length + ')</small></h3><button type="button" class="ch-btn sec" id="rm-nc-nueva" aria-expanded="' + !!rm.formNC + '">' + (rm.formNC ? 'Cerrar carga manual' : '+ Cargar visita no concretada') + '</button></div>' +
        (rm.formNC ? formNcManual() : '') +
        (R.nc.length ? '<div class="rm-tabla-w"><table class="rm-tabla"><thead><tr><th>Origen</th><th>Día</th><th>Hora</th><th>Ventana</th><th>Camión</th><th>Cliente</th><th>Chofer</th><th>Motivo</th><th>Respuesta</th><th>Respondió</th><th class="n">Demora visita</th><th class="n">Demora prom. cliente</th><th>Estado de entrega</th><th></th></tr></thead><tbody>' +
        R.nc.map(function (n) {
          var en = entregaNC(n);
          return '<tr><td><span class="rm-origen ' + n.origen + '">' + (n.origen === 'manual' ? 'Manual' : 'App') + '</span></td><td>' + fechaCorta(n.dia) + '</td><td>' + hhmm(n.tLocal) + '</td><td class="rm-vent' + (fueraVentana(n) ? ' fuera' : '') + '"' + (fueraVentana(n) ? ' title="Visita fuera de la ventana del cliente"' : '') + '>' + esc(ventanaCli(n.cod)).replace(/; /g, '<br>') + '</td><td>' + esc(n.pat || '') + '</td><td><b>' + esc(n.cod) + '</b> ' + esc(nombreCli(n.cod, n.cliente)) + '</td><td>' + esc(n.chofer || n.usuario || '') + '</td>' +
            '<td>' + esc(n.motivo || '') + (n.nota ? '<br><small>' + esc(n.nota) + '</small>' : '') + (n.foto && n.foto.id ? '<br><button type="button" class="ch-mini" data-ncfoto="' + esc(n.foto.id) + '">🖼 Ver foto</button>' : '') + '</td><td><span class="rm-est ' + (n.estado === 'revisita' ? 'ok' : n.estado === 'norevisitar' ? 'mal' : 'sd') + '">' + respNC(n) + '</span>' + (n.respuesta ? '<br><small>' + esc(n.respuesta) + '</small>' : '') + (msjsNC(n).length ? '<br><small title="' + esc(msjsNC(n).map(function (m) { return hhmm(m.tLocal) + ' ' + (m.nombre || m.de) + ': ' + m.texto; }).join('\n')) + '">💬 ' + msjsNC(n).length + (msjsNC(n).length === 1 ? ' mensaje' : ' mensajes') + '</small>' : '') + '</td>' +
            '<td>' + esc(n.respondio || '') + (n.tResp ? ' <small>' + hhmm(n.tResp) + '</small>' : '') + '</td>' +
            '<td class="n' + (+n.demora >= 20 ? ' mal' : '') + '">' + minTxt(+n.demora > 0 ? +n.demora : null) + '</td><td class="n">' + demPromHtml(n.cod) + '</td>' +
            '<td><span class="rm-est ' + en[1] + '">' + en[0] + '</span></td>' +
            '<td>' + (n.origen === 'manual' ? '<button type="button" class="rm-borrar" data-nc-borrar="' + esc(n.dia + '/' + n.id) + '" title="Borrar esta línea manual" aria-label="Borrar la línea manual de ' + esc(n.cod) + '">✕</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="ch-vacio">No hubo visitas no concretadas en estas fechas.</p>') + '</section>';
      // Descuentos
      if (rm.conDesc) h += '<section class="ch-card rm-sec rm-desc"><h3>Descuentos <small>(' + R.descs.length + ')</small></h3>' + (R.descs.length ? '<div class="rm-tabla-w"><table class="rm-tabla"><thead><tr><th>Día</th><th>Hora</th><th>Camión</th><th>Cliente</th><th>Factura</th><th>Motivo</th><th>SKU</th><th>Estado</th><th class="n">Monto</th><th class="n">Calculado</th><th class="n">Resolución</th><th>Respondió</th></tr></thead><tbody>' +
        R.descs.map(function (d) {
          var tr = tResolucion(d);
          return '<tr><td>' + fechaCorta(d.dia) + '</td><td>' + hhmm(d.tLocal) + '</td><td>' + esc(d.pat || '') + '</td><td><b>' + esc(d.cliente || '') + '</b> ' + esc(nombreCli(d.cliente, d.nombreCliente)) + '</td><td>' + esc(d.factura || '') + '</td><td>' + esc(d.motivo || '') + '</td><td><small>' + esc(itemsDesc(d)) + '</small></td>' +
            '<td><span class="rm-est ' + (d.estado === 'aprobado' ? 'ok' : d.estado === 'rechazado' ? 'mal' : 'sd') + '">' + (d.estado === 'aprobado' ? 'Aprobado' : d.estado === 'rechazado' ? 'Rechazado' : 'Pendiente') + '</span></td>' +
            '<td class="n">' + (d.monto != null ? plata(d.monto) : '—') + '</td><td class="n">' + (d.estado === 'aprobado' ? (function (k) { return k.monto != null ? (k.coincide ? '<span class="ch-cmp ok">✓ ' : '<span class="ch-cmp mal">✗ ') + plata(k.monto) + '</span>' : '<span class="ch-cmp nd" title="' + esc(k.error || '') + '">—</span>'; })(calcGuardadoO(d).k) : '') + '</td><td class="n' + (tr == null ? '' : tr < OBJ.desc ? ' ok' : ' mal') + '">' + dur(tr) + '</td><td>' + esc(d.respondio || '') + '</td></tr>';
        }).join('') + '</tbody></table></div><p class="ch-sub">Total aprobado: <b>' + plata(R.descs.filter(function (d) { return d.estado === 'aprobado'; }).reduce(function (a, d) { return a + (+d.monto || 0); }, 0)) + '</b></p>' : '<p class="ch-vacio">No hubo pedidos de descuento en estas fechas.</p>') + '</section>';
      // Clientes con mayor demora por día
      var conDem = D.dias.filter(function (d) { return R.dem[d] && R.dem[d].length; }).reverse();
      h += '<section class="ch-card rm-sec"><h3>Clientes con mayor demora por día</h3><p class="ch-sub">Tiempo entre el check-in y el cierre de la visita en la app. Los 10 más largos de cada día.</p>' +
        (conDem.length ? '<div class="rm-dem">' + conDem.map(function (d) {
          return '<div class="rm-dia"><h4>' + fechaCorta(d) + '</h4><ol>' + R.dem[d].map(function (x) {
            return '<li><span class="rm-cli"><b>' + esc(x.cod) + '</b> ' + esc(nombreCli(x.cod, x.nombre)) + '<small>' + esc(x.pat) + ' · ' + (EST_VIS[x.estado] || '') + '</small></span><b class="rm-min' + (x.demora >= 20 ? ' mal' : '') + '">' + x.demora.toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' min</b></li>';
          }).join('') + '</ol></div>';
        }).join('') + '</div>' : '<p class="ch-vacio">No hay demoras registradas (los choferes tienen que usar el check-in en la app).</p>') + '</section>';
    } else if (rm.cargando) h += '<p class="ch-vacio">Leyendo el histórico…</p>';
    var uiM = LTUI.leer(el);
    el.innerHTML = h;
    LTUI.poner(el, uiM);
    var f = document.getElementById('rm-f');
    f.onsubmit = function (e) { e.preventDefault(); rm.desde = f.desde.value; rm.hasta = f.hasta.value; rm.conDesc = f.cd.checked; cargarModulacion(); };
    f.cd.onchange = function () { rm.conDesc = f.cd.checked; pintarModulacion(); };
    Array.prototype.forEach.call(f.querySelectorAll('[data-rr]'), function (b) {
      b.onclick = function () { var hoy = LTFirebase.dia(); rm.hasta = hoy; rm.desde = diaMas(hoy, -+b.getAttribute('data-rr')); rm.conDesc = f.cd.checked; cargarModulacion(); };
    });
    var bc = document.getElementById('rm-csv'); if (bc) bc.onclick = csvModulacion;
    var sch = document.getElementById('rm-chofer'); if (sch) sch.onchange = function () { rm.chofer = sch.value; pintarModulacion(); var s2 = document.getElementById('rm-chofer'); if (s2) s2.focus(); };
    Array.prototype.forEach.call(el.querySelectorAll('.rm-tabla-ch tr[data-ch]'), function (tr) { tr.onclick = function () { rm.chofer = rm.chofer === tr.getAttribute('data-ch') ? '' : tr.getAttribute('data-ch'); pintarModulacion(); }; });
    var bn = document.getElementById('rm-nc-nueva'); if (bn) bn.onclick = function () { rm.formNC = !rm.formNC; pintarModulacion(); if (rm.formNC) { var c0 = document.querySelector('#rm-fnc [name=cod]'); if (c0) c0.focus(); } };
    var fnc = document.getElementById('rm-fnc'); if (fnc) atarNcManual(fnc);
    Array.prototype.forEach.call(el.querySelectorAll('[data-nc-borrar]'), function (b) {
      b.onclick = function () {
        if (!confirm('¿Borrar esta visita no concretada cargada a mano?')) return;
        var p = b.getAttribute('data-nc-borrar').split('/'); b.disabled = true;
        var n0 = rm.cache[p[0]] && rm.cache[p[0]].ncman && rm.cache[p[0]].ncman[p[1]];
        fb.del('dias/' + p[0] + '/ncmanual/' + p[1]).then(function () { if (n0 && n0.cod) fb.del('ncCli/' + n0.cod + '/' + p[0] + '_m_' + p[1]).then(null, function () {}); delete rm.cache[p[0]]; cargarModulacion(); }, function (e) { alert('No se pudo borrar: ' + e.message); b.disabled = false; });
      };
    });
  }
  function formNcManual() {
    var pats = {};
    Object.keys(st.rutas || {}).forEach(function (p) { pats[p] = 1; });
    if (rm.datos) rm.datos.dias.forEach(function (d) { var x = rm.datos.porDia[d] || {}; Object.keys(x.visitas || {}).concat(Object.keys(x.nc || {})).forEach(function (p) { pats[p] = 1; }); });
    var hoy = LTFirebase.dia(), dia = rm.hasta && rm.hasta < hoy ? rm.hasta : hoy;
    return '<form class="rm-fnc" id="rm-fnc"><p class="ch-sub">Para registrar una visita no concretada que no se cargó en la app (por ejemplo, avisada por teléfono). Queda con origen "Manual".</p><div class="rm-fnc-g">' +
      '<label>Día<input type="date" name="dia" value="' + dia + '" max="' + hoy + '" required></label>' +
      '<label>Hora<input type="time" name="hora"></label>' +
      '<label>Camión<input name="pat" list="rm-pats" autocapitalize="characters" placeholder="AA123BB" required></label>' +
      '<datalist id="rm-pats">' + Object.keys(pats).sort().map(function (p) { return '<option value="' + esc(p) + '">'; }).join('') + '</datalist>' +
      '<label>Código cliente<input name="cod" inputmode="numeric" required></label>' +
      '<label class="rm-ancho">Cliente<input name="nom" placeholder="Se completa con el código"></label>' +
      '<label>Chofer<input name="chofer"></label>' +
      '<label>Demora de la visita (min)<input name="demora" type="number" inputmode="decimal" min="0" step="any" placeholder="Opcional"></label>' +
      '<label>Motivo<select name="motivo"><option>Cerrado</option><option>Camino intransitable</option><option>Sin dinero</option><option>Otro</option></select></label>' +
      '<label class="rm-ancho">Comentario<input name="nota" placeholder="Opcional"></label>' +
      '<label>Respuesta<select name="estado"><option value="revisita">Re-visita confirmada</option><option value="norevisitar">No re-visitar</option><option value="pendiente">Sin respuesta</option></select></label>' +
      '<label class="rm-ancho">Comentario de la respuesta<input name="resp" placeholder="Opcional"></label>' +
      '</div><p class="ch-error" id="rm-fnc-err"></p><div class="rm-fnc-acc"><button class="ch-btn" type="submit">Guardar línea</button><button type="button" class="ch-btn gris" id="rm-fnc-cancelar">Cancelar</button></div></form>';
  }
  function atarNcManual(f) {
    f.cod.oninput = function () { var n = nombreCli(f.cod.value.trim()); if (!n && st.rutas) Object.keys(st.rutas).forEach(function (p) { var c = st.rutas[p].clientes && st.rutas[p].clientes[f.cod.value.trim()]; if (c && !n) { n = c.nombre; if (!f.pat.value) f.pat.value = p; } }); if (n) f.nom.value = n; };
    document.getElementById('rm-fnc-cancelar').onclick = function () { rm.formNC = false; pintarModulacion(); };
    f.onsubmit = function (e) {
      e.preventDefault();
      var err = document.getElementById('rm-fnc-err'), cod = f.cod.value.trim(), pat = f.pat.value.trim().toUpperCase().replace(/\s+/g, ''), dia = f.dia.value;
      if (f.motivo.value === 'Otro' && !f.nota.value.trim()) { err.textContent = 'Con motivo "Otro", contá el motivo en el comentario.'; f.nota.focus(); return; }
      var t = f.hora.value ? new Date(dia + 'T' + f.hora.value + ':00').getTime() : null, quien = st.perfil.nombre || fb.sesion().usuario;
      var rec = { origen: 'manual', pat: pat, cod: cod, cliente: f.nom.value.trim() || nombreCli(cod) || null, chofer: f.chofer.value.trim() || null, demora: +f.demora.value > 0 ? Math.round(+f.demora.value * 10) / 10 : null, motivo: f.motivo.value, nota: f.nota.value.trim() || null,
        estado: f.estado.value, respuesta: f.resp.value.trim() || null, respondio: f.estado.value === 'pendiente' ? null : quien, tResp: null, tLocal: t, cargadoPor: quien, uid: fb.sesion().uid, tCarga: fb.AHORA };
      var b = f.querySelector('[type=submit]'); b.disabled = true; err.textContent = '';
      fb.post('dias/' + dia + '/ncmanual', rec).then(function (res) {
        if (res && res.name && cod) { var o = {}; o[cod + '/' + dia + '_m_' + res.name] = entradaNc(rec, dia); fb.patch('ncCli', o).then(null, function () {}); }
        delete rm.cache[dia]; rm.formNC = false;
        if (dia < rm.desde) rm.desde = dia; if (dia > rm.hasta) rm.hasta = dia;
        cargarModulacion();
      }, function (e2) { err.textContent = 'No se pudo guardar: ' + e2.message + (/permiso|denied/i.test(e2.message) ? ' (¿publicaste las reglas nuevas de Firebase?)' : ''); b.disabled = false; });
    };
  }
  function csvModulacion() {
    var R = filasModulacion(), filas = [], c = function (v) { v = String(v == null ? '' : v); return /[";\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var hc = function (t) { return t ? hhmm(t) : ''; }, fila = function (a) { filas.push(a.map(c).join(';')); };
    var num = function (x, dec) { return x == null ? '' : (+x).toFixed(dec == null ? 1 : dec).replace('.', ','); }, minDe = function (ms) { return ms == null ? '' : num(ms / 6e4); };
    var cumple = function (ok) { return ok == null ? 'Sin datos' : ok ? 'En objetivo' : 'Fuera de objetivo'; };
    fila(['REPORTE DE MODULACIÓN', rm.desde + ' al ' + rm.hasta, rm.chofer ? 'Chofer: ' + rm.chofer : 'Todos los choferes', 'Descuentos: ' + (rm.conDesc ? 'incluidos' : 'ocultos')]); fila([]);
    var K = calcKpis(R.descs, R.nc, R.vis);
    fila(['INDICADORES']); fila(['Indicador', 'Valor', 'Objetivo', 'Resultado', 'Detalle']);
    fila(['Resolución de descuentos (min)', minDe(K.desc.prom), '< 3 min', cumple(K.desc.prom == null ? null : K.desc.prom < OBJ.desc), 'Promedio de ' + K.desc.n + ' pedidos respondidos' + (K.desc.pend ? ' · ' + K.desc.pend + ' sin responder' : '')]);
    fila(['No concretadas que se entregaron (%)', num(K.rev.pct), '>= 65 %', cumple(K.rev.pct == null ? null : K.rev.pct >= OBJ.rev), K.rev.si + ' de ' + K.rev.n + ' visitas no concretadas (entrega total o parcial)']);
    fila(['Rechazo de clientes (%)', num(K.rech.pct), '< 3,5 %', cumple(K.rech.pct == null ? null : K.rech.pct < OBJ.rech), K.rech.si + ' de ' + K.rech.n + ' clientes visitados']);
    fila([]); fila(['RESUMEN POR DÍA']); fila(['Día', 'Clientes visitados', 'Rechazos', 'Rechazo (%)', 'No concretadas', 'Se entregaron', 'Se entregaron (%)'].concat(rm.conDesc ? ['Descuentos', 'Resolución prom. (min)'] : []));
    rm.datos.dias.slice().reverse().forEach(function (d) {
      var deD = function (q) { return q.dia === d; }, k = calcKpis(R.descs.filter(deD), R.nc.filter(deD), R.vis.filter(deD));
      fila([d, k.rech.n, k.rech.si, num(k.rech.pct), k.rev.n, k.rev.si, num(k.rev.pct)].concat(rm.conDesc ? [k.desc.n + k.desc.pend, minDe(k.desc.prom)] : []));
    });
    fila([]);
    fila(['VISITAS NO CONCRETADAS']); fila(['Origen', 'Día', 'Hora', 'Ventana', 'Camión', 'Código', 'Cliente', 'Chofer', 'Motivo', 'Comentario', 'Respuesta', 'Comentario respuesta', 'Respondió', 'Hora respuesta', 'Chat', 'Demora visita (min)', 'Demora prom. cliente (min)', 'Visitas medidas', 'Demora manual cliente (min)', 'Estado de entrega', 'Fuera de ventana']);
    R.nc.forEach(function (n) { fila([n.origen === 'manual' ? 'Manual' : 'App', n.dia, hc(n.tLocal), ventanaCli(n.cod).replace('—', ''), n.pat, n.cod, nombreCli(n.cod, n.cliente), n.chofer || n.usuario || '', n.motivo, n.nota, respNC(n), n.respuesta, n.respondio, n.tResp ? hc(n.tResp) : '', msjsNC(n).map(function (m) { return hc(m.tLocal) + ' ' + (m.nombre || m.de) + ': ' + m.texto; }).join(' | '), +n.demora > 0 ? String(n.demora).replace('.', ',') : '', num(demProm(n.cod).hist), demProm(n.cod).n || '', num(demProm(n.cod).man), entregaNC(n)[0], fueraVentana(n) ? 'Sí' : '']); });
    if (rm.conDesc) {
      fila([]); fila(['DESCUENTOS']); fila(['Día', 'Hora', 'Camión', 'Código', 'Cliente', 'Factura', 'Motivo', 'SKU', 'Estado', 'Monto', 'Calculado por el sistema', 'Coincide', 'Resolución (min)', 'Respondió', 'Respuesta']);
      R.descs.forEach(function (d) { var tr = tResolucion(d); fila([d.dia, hc(d.tLocal), d.pat, d.cliente, nombreCli(d.cliente, d.nombreCliente), d.factura, d.motivo, itemsDesc(d), d.estado === 'aprobado' ? 'Aprobado' : d.estado === 'rechazado' ? 'Rechazado' : 'Pendiente', d.monto != null ? String(d.monto).replace('.', ',') : '', (function () { var k = d.estado === 'aprobado' ? calcGuardadoO(d).k : {}; return k.monto != null ? String(k.monto).replace('.', ',') : ''; })(), (function () { var k = d.estado === 'aprobado' ? calcGuardadoO(d).k : {}; return k.monto != null ? (k.coincide ? 'Sí' : 'No') : ''; })(), tr == null ? '' : (tr / 6e4).toFixed(1).replace('.', ','), d.respondio, d.respuesta]); });
      fila(['', '', '', '', '', '', '', '', 'Total aprobado', String(R.descs.filter(function (d) { return d.estado === 'aprobado'; }).reduce(function (a, d) { return a + (+d.monto || 0); }, 0)).replace('.', ',')]);
    }
    fila([]); fila(['RECHAZOS POR CHOFER' + (rm.chofer ? ' (' + rm.chofer + ')' : '')]); fila(['Chofer', 'Clientes visitados', 'Rechazos', '% rechazo']);
    rechPorChofer(R.vis).filter(function (x) { return !rm.chofer || x.chofer === rm.chofer; }).forEach(function (x) { fila([x.chofer, x.n, x.rech, x.pct.toFixed(1).replace('.', ',')]); });
    fila([]); fila(['DETALLE DE RECHAZOS' + (rm.chofer ? ' (' + rm.chofer + ')' : '')]); fila(['Día', 'Hora', 'Camión', 'Código', 'Cliente', 'Chofer', 'Motivo', 'Detalle']);
    R.vis.filter(function (v) { return v.estado === 'modulado' && (!rm.chofer || v.chofer === rm.chofer); }).forEach(function (v) { fila([v.dia, hc(v.tLocal), v.pat, v.cod, nombreCli(v.cod), v.chofer, v.motivo, v.nota]); });
    fila([]); fila(['CHECKLIST DE LIBERACIÓN']); fila(['Día', 'Momento', 'Hora', 'Camión', 'Chofer', 'Resultado', 'Críticos NO OK', 'Ítems NO OK', 'Observación']);
    rm.datos.dias.forEach(function (d) { var x = rm.datos.porDia[d] || {}; [['check', 'Salida'], ['checkC', 'Cierre']].forEach(function (m) { Object.keys(x[m[0]] || {}).forEach(function (pat) { var c = x[m[0]][pat]; if (!c) return; var q = nomUid(c.uid) || c.nombre || c.chofer; if (rm.chofer && q !== rm.chofer) return; fila([d, m[1], hc(c.tLocal), pat, q, c.ok ? 'OK' : 'NO OK', (c.criticos || []).join(', '), (c.noOk || []).join(', '), c.obs || '']); }); }); });
    fila([]); fila(['CLIENTES CON MAYOR DEMORA POR DÍA']); fila(['Día', 'Camión', 'Código', 'Cliente', 'Estado', 'Demora (min)']);
    rm.datos.dias.slice().reverse().forEach(function (d) { (R.dem[d] || []).forEach(function (x) { fila([d, x.pat, x.cod, nombreCli(x.cod, x.nombre), EST_VIS[x.estado] || '', String(x.demora).replace('.', ',')]); }); });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + filas.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'reporte-modulacion_' + rm.desde + '_' + rm.hasta + (rm.chofer ? '_' + rm.chofer.replace(/[^\w]+/g, '-') : '') + '.csv'; document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- control de pagos (lo que el chofer registró en la app: método, efectivo y comprobante) ----------
  var MET_PAGO = { efectivo: 'Solo efectivo', transferencia: 'Transferencia', mixto: 'Mixto', cc: 'Cuenta corriente', pendiente: 'Pago pendiente' };
  var cp = { el: null, abiertos: {}, filtro: '', dia: '', otro: null, leyendo: false, error: '' };
  // Datos del día elegido en la pestaña: el del Tablero llega en vivo; otro día se lee una vez.
  function datosCP() {
    if (!cp.dia || cp.dia === DIA) return { dia: DIA, rutas: st.rutas, visitas: st.visitas || {}, pagos: st.pagos || {}, sesiones: st.sesiones || {}, desc: st.desc || {} };
    return cp.otro ? Object.assign({ dia: cp.dia }, cp.otro) : { dia: cp.dia, rutas: null, visitas: {}, pagos: {}, sesiones: {}, desc: {} };
  }
  function leerOtroCP() {
    var d = cp.dia; cp.otro = null; cp.error = '';
    if (!d || d === DIA) { pintarPagos(); return; }
    cp.leyendo = true; pintarPagos();
    var g = function (k) { return fb.get('dias/' + d + '/' + k).then(function (v) { return v || {}; }); };
    var desc = fb.get('descuentos', '&orderBy=' + encodeURIComponent('"dia"') + '&equalTo=' + encodeURIComponent('"' + d + '"')).then(function (v) { return v || {}; }, function () { return {}; });
    Promise.all([g('rutas'), g('visitas'), g('pagos'), g('sesiones'), desc]).then(function (r) {
      if (cp.dia === d) cp.otro = { rutas: r[0], visitas: r[1], pagos: r[2], sesiones: r[3], desc: r[4] };
    }, function (e) { cp.error = 'No se pudo leer el ' + d.split('-').reverse().join('/') + ': ' + e.message; })
      .then(function () { cp.leyendo = false; pintarPagos(); });
  }
  function pagosDeCli(D, pat, cod) {
    var p = (D.pagos || {})[pat] || {};
    return Object.keys(p).map(function (k) { return Object.assign({ id: k }, p[k]); }).filter(function (x) { return x && x.cliente === cod; })
      .sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
  }
  function totalCli(D, c, cod) {
    var fs = c.facturas || [], bruto = !fs.length ? Math.max(0, +c.importe || 0) : fs.reduce(function (a, f) {
      var m = Math.abs(+f.importe || 0), nc = /NOTA\s*(DE\s*)?CR[EÉ]D|N\.?\s*CR[EÉ]D|^N\.?C\.?[\s\-]|CREDITO/i.test(String(f.nro || '')) || +f.importe < 0;
      return a + (nc ? -m : m);
    }, 0);
    var desc = Object.keys(D.desc || {}).map(function (k) { return D.desc[k]; }).filter(function (d) { return d && d.cliente === cod && d.estado === 'aprobado' && +d.monto > 0 && (!d.dia || d.dia === D.dia); })
      .reduce(function (a, d) { return a + (+d.monto || 0); }, 0);
    return bruto - desc;
  }
  function compsDe(x) { return x.comprobantes && x.comprobantes.length ? x.comprobantes : x.comprobante ? [x.comprobante] : []; }
  function verComprobante(id, nombre) {
    var win = window.open('', '_blank');
    fb.get('comprobantes/' + id).then(function (a) {
      if (!a || !a.datos) throw new Error(String(id).slice(0, 10) < diaMas(LTFirebase.dia(), -DIAS_COMP) ? 'Se borró: los comprobantes se guardan ' + DIAS_COMP + ' días.' : 'Todavía no llegó el comprobante (el celular lo manda cuando tiene señal).');
      var bin = atob(a.datos), u8 = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      var url = URL.createObjectURL(new Blob([u8], { type: a.tipo || 'application/octet-stream' }));
      if (win) win.location = url; else { var l = document.createElement('a'); l.href = url; l.download = nombre || a.nombre || 'comprobante'; l.click(); }
    }).catch(function (e) { if (win) win.close(); alert('No se pudo abrir el comprobante: ' + e.message); });
  }
  function resumenCam(D, pat) {
    var r = D.rutas[pat] || {}, cl = r.clientes || {}, cods = Object.keys(cl).filter(function (k) { return !/^BROMA-/.test(k); });
    var o = { n: cods.length, entregados: 0, conPago: 0, sinPago: 0, efectivo: 0, comp: 0, cobrar: 0 };
    cods.forEach(function (cod) {
      var v = D.visitas[pat] && D.visitas[pat][cod], ent = v && (v.estado === 'entregado' || v.estado === 'parcial'), ps = pagosDeCli(D, pat, cod);
      if (ent) { o.entregados++; o.cobrar += totalCli(D, cl[cod], cod); }
      var ult = ps[ps.length - 1];
      if (ult) { o.conPago++; o.efectivo += +ult.efectivo || 0; o.comp += compsDe(ult).length; } else if (ent) o.sinPago++;
    });
    return o;
  }
  // Planilla de caja del camión para imprimir (se abre en una pestaña nueva y se manda a imprimir).
  function imprimirCaja(D, pat) {
    var r = D.rutas[pat], s = D.sesiones[pat] || {}, chofer = s.nombre || s.usuario || r.chofer || '', cl = r.clientes || {};
    var cods = Object.keys(cl).filter(function (k) { return !/^BROMA-/.test(k); }).sort(function (a, b) { return (cl[a].n || 0) - (cl[b].n || 0); });
    var p0 = function (n) { return n == null || n === '' ? '' : plata(n); };
    var filas = [], ef = 0, trans = [], cc = [], pend = [], sinPago = [], favor = 0, notas = [];
    cods.forEach(function (cod) {
      var c = cl[cod], v = D.visitas[pat] && D.visitas[pat][cod], ps = pagosDeCli(D, pat, cod), x = ps[ps.length - 1];
      var ent = v && (v.estado === 'entregado' || v.estado === 'parcial');
      if (!ent && !x) { // no entregado: va igual al detalle, con su estado (sin visita = Pendiente)
        filas.push('<tr class="noent"><td>' + esc(cod) + '</td><td>' + esc(c.nombre || '') + (c.pend ? ' <small>(pendiente' + (typeof c.pend === 'string' ? ' del ' + ddmm(c.pend) : '') + ')</small>' : '') + '</td><td>' + esc(v ? EST_VIS[v.estado] || v.estado : 'Pendiente') + '</td><td class="n">' + p0(totalCli(D, c, cod)) + '</td><td>—</td><td></td><td></td><td></td></tr>');
        return;
      }
      var cobrar = totalCli(D, c, cod);
      if (!x) { sinPago.push(cod + ' ' + (c.nombre || '')); }
      else {
        ef += +x.efectivo || 0; favor += +x.aFavor || 0;
        if (x.metodo === 'transferencia' || x.metodo === 'mixto') {
          // Una fila por transferencia con su monto (si el chofer lo cargó); si no, una fila estimada.
          var cs = compsDe(x).filter(function (cc) { return cc.monto != null; });
          if (cs.length) cs.forEach(function (cc, j) { trans.push({ cod: cod, nombre: c.nombre || '', imp: +cc.monto, det: cs.length > 1 ? 'transferencia ' + (j + 1) + ' de ' + cs.length : '' }); });
          else trans.push({ cod: cod, nombre: c.nombre || '', imp: Math.max(0, cobrar - (+x.efectivo || 0) - (+x.aFavor || 0)), est: true, n: compsDe(x).length });
        }
        if (x.metodo === 'cc') cc.push({ cod: cod, nombre: c.nombre || '', imp: cobrar });
        if (x.metodo === 'pendiente') pend.push({ cod: cod, nombre: c.nombre || '', imp: cobrar });
        if (x.nota) notas.push(cod + ': ' + x.nota);
        if (x.cobroPendiente) notas.push(cod + ': quedó como pago pendiente y se cobró a las ' + hhmm(x.tLocal) + ' (' + (MET_PAGO[x.metodo] || x.metodo).toLowerCase() + ').');
        if (x.correccion) notas.push(cod + ': el chofer corrigió el monto de transferencia a las ' + hhmm(x.tLocal) + (x.correccion.antes != null ? ' (antes ' + plata(x.correccion.antes) + ')' : '') + (x.correccion.nota ? ': ' + x.correccion.nota : '') + '.');
      }
      filas.push('<tr' + (!x ? ' class="falta"' : '') + '><td>' + esc(cod) + '</td><td>' + esc(c.nombre || '') + (c.pend ? ' <small>(pendiente' + (typeof c.pend === 'string' ? ' del ' + ddmm(c.pend) : '') + ')</small>' : '') + '</td><td>' + esc(v ? EST_VIS[v.estado] || v.estado : '') + '</td><td class="n">' + p0(cobrar) + '</td>' +
        '<td>' + (x ? esc(MET_PAGO[x.metodo] || x.metodo) : '<b>SIN REGISTRAR</b>') + '</td><td class="n">' + (x && x.efectivo != null ? p0(x.efectivo) : '') + '</td>' +
        // Monto declarado de transferencia (suma de los comprobantes que cargó el chofer).
        '<td class="n">' + (x && x.transferido ? p0(x.transferido) + (compsDe(x).length > 1 ? '<br><small>' + compsDe(x).length + ' transferencias</small>' : '') : x && compsDe(x).length ? '<small>sin monto</small>' : '') + '</td><td class="n">' + (x && x.aFavor ? p0(x.aFavor) : '') + '</td></tr>');
    });
    var fecha = D.dia.split('-').reverse().join('/');
    var lista = function (tit, l, imp) {
      return '<div class="bloque"><h3>' + tit + '</h3>' + (l.length ? '<table class="lis"><colgroup><col class="cod"><col>' + (imp ? '<col class="imp">' : '') + '</colgroup><thead><tr><th>N° cliente</th><th>Cliente</th>' + (imp ? '<th class="n">' + imp + '</th>' : '') + '</tr></thead>' +
        l.map(function (y) { return '<tr><td>' + esc(y.cod) + '</td><td>' + esc(y.nombre) + (y.det ? ' <small>(' + esc(y.det) + ')</small>' : y.n ? ' <small>(' + y.n + (y.n > 1 ? ' comprobantes' : ' comprobante') + ')</small>' : '') + '</td>' + (imp ? '<td class="n">' + p0(y.imp) + (y.est ? ' *' : '') + '</td>' : '') + '</tr>'; }).join('') +
          (imp && l.length > 1 ? '<tr class="tot-lis"><td colspan="2"><b>Total</b></td><td class="n"><b>' + p0(l.reduce(function (a, y) { return a + (+y.imp || 0); }, 0)) + '</b></td></tr>' : '') + '</table>' : '<p class="nada">—</p>') + '</div>';
    };
    var logo = new URL('logo-lt.png', location.href).href;
    var html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Caja ' + esc(pat) + ' ' + fecha + '</title><style>' +
      '@page{size:A4 portrait;margin:12mm 12mm 14mm}*{box-sizing:border-box}html,body{margin:0;padding:0}body{font-family:Arial,Helvetica,sans-serif;font-size:8pt;color:#111;width:186mm;max-width:100%;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.cab{display:flex;align-items:center;gap:14px;border:1.5px solid #111;padding:6px 10px}.cab img{height:40px}.cab .t{flex:1;text-align:center}.cab h1{font-size:13pt;margin:0;text-decoration:underline}.cab h2{font-size:10.5pt;margin:2px 0 0;font-weight:normal}.cab .caja{font-weight:bold;font-size:12pt}' +
      '.datos{display:grid;grid-template-columns:2fr 1fr;border:1.5px solid #111;border-top:0}.datos div{padding:6px 12px;border-top:1px solid #111}.datos div:nth-child(-n+2){border-top:0}.datos div:nth-child(odd){border-right:1px solid #111}' +
      'h3{font-size:8.5pt;margin:9px 0 3px;text-transform:uppercase;text-decoration:underline;break-after:avoid}table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}tr{break-inside:avoid}th,td{border:1px solid #111;padding:3px 5px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eee;font-size:7.5pt}td{font-size:7.5pt}td.n,th.n{text-align:right;white-space:nowrap}td.c,th.c{text-align:center}th.c{white-space:nowrap;padding:3px 2px}tr.falta td{background:#fde8e8}tr.noent td{color:#555}small{color:#444}' +
      '.det col.cod{width:15mm}.det col.ent{width:20mm}.det col.imp{width:25mm}.det col.pag{width:24mm}.det col.ef{width:24mm}.det col.tr{width:25mm}.det col.fav{width:18mm}.lis col.cod{width:15mm}.lis col.imp{width:26mm}' +
      '.cols{display:grid;grid-template-columns:1fr 1fr;gap:10px}.nada{margin:2px 0;color:#666}' +
      '.pie{display:grid;grid-template-columns:1.2fr 1fr;gap:10px;margin-top:12px;break-inside:avoid}.obs{border:1.5px solid #111;min-height:100px;padding:6px 8px}.obs b{display:block;margin-bottom:4px}.obs p{margin:2px 0;font-size:9.5pt}' +
      '.tot{border:1.5px solid #111;display:grid;grid-template-columns:1fr 30mm}.tot div{padding:6px 8px;border-top:1px solid #111}.tot div:nth-child(even){text-align:right;white-space:nowrap;font-weight:bold}.tot div:nth-child(-n+2){border-top:0}.tot div:nth-child(odd){font-weight:bold;border-right:1px solid #111}' +
      '.firma{margin-top:44px;border-top:1px solid #111;text-align:center;font-size:9pt;padding-top:3px}.liq{border:1.5px solid #111;margin-top:12px;padding:7px 10px;font-weight:bold}' +
      '.nota{font-size:7.5pt;color:#555;margin-top:6px}@media screen{html{background:#e5e7eb}body{background:#fff;margin:16px auto;padding:12mm;width:210mm;max-width:none;min-height:297mm;box-shadow:0 2px 12px rgba(0,0,0,.2)}}</style></head><body>' +
      '<div class="cab"><img src="' + logo + '" alt=""><div class="t"><h1>DISTRIBUIDORA LOGÍSTICA TOTAL SRL</h1><h2>Patagonia Argentina</h2></div><div class="caja">CAJA</div></div>' +
      '<div class="datos"><div><b>Chofer:</b> ' + esc(chofer) + '</div><div><b>Fecha:</b> ' + fecha + '</div><div><b>Planillas:</b> ' + esc((r.cargas || []).join(', ')) + (r.cargasPend && r.cargasPend.length ? ' · pendientes: ' + esc(r.cargasPend.join(', ')) : '') + '</div><div><b>Patente:</b> ' + esc(patBase(pat)) + (esPend(pat) ? ' (Pendientes)' : esRec(pat) ? ' (Recarga)' : '') + '</div></div>' +
      '<h3>Detalle de pago por cliente</h3><table class="det"><colgroup><col class="cod"><col><col class="ent"><col class="imp"><col class="pag"><col class="ef"><col class="tr"><col class="fav"></colgroup><thead><tr><th>N° cliente</th><th>Cliente</th><th>Entrega</th><th class="n">A cobrar</th><th>Pago</th><th class="n">Efectivo</th><th class="n">Transf. declarada</th><th class="n">A favor</th></tr></thead><tbody>' +
      (filas.join('') || '<tr><td colspan="8">Sin clientes.</td></tr>') + '</tbody></table>' +
      lista('Transferencias', trans, 'Importe') +
      '<div class="cols">' + lista('Cuenta corriente', cc, 'A cobrar') + lista('Pago pendiente', pend, 'A cobrar') + '</div>' +
      (sinPago.length ? '<div class="bloque"><h3>Entregados sin pago registrado</h3><p>' + sinPago.map(esc).join(' · ') + '</p></div>' : '') +
      '<div class="pie"><div class="obs"><b>Observaciones:</b>' + notas.map(function (n) { return '<p>' + esc(n) + '</p>'; }).join('') + '</div>' +
      '<div><div class="tot"><div>TOTAL EFECTIVO<br><small>declarado en la app</small></div><div>' + plata(ef) + '</div>' +
      (trans.length ? '<div>TOTAL TRANSFERENCIAS</div><div>' + plata(trans.reduce(function (a, y) { return a + (+y.imp || 0); }, 0)) + '</div>' : '') + '<div>EFECTIVO RECIBIDO EN CAJA</div><div>&nbsp;</div><div>DIFERENCIA DE MERCADERÍA</div><div>&nbsp;</div><div>DIFERENCIA DE DINERO</div><div>&nbsp;</div>' + (favor ? '<div>DINERO A FAVOR DE CLIENTES</div><div>' + plata(favor) + '</div>' : '') + '</div>' +
      '<div class="firma">FIRMA Y ACLARACIÓN</div><div class="liq">Liquidación:</div></div></div>' +
      '<p class="nota">Importe de cada transferencia: el que cargó el chofer con su comprobante.' + (trans.some(function (y) { return y.est; }) ? ' * Estimado (pago cargado con una versión anterior de la app): a cobrar menos efectivo y dinero a favor.' : '') + ' Impreso desde el Tablero de ruta el ' + new Date().toLocaleString('es-AR') + '.</p>' +
      '<script>window.onload=function(){setTimeout(function(){window.print();},300);};<\/script></body></html>';
    var w = window.open('', '_blank');
    if (!w) { alert('El navegador bloqueó la ventana para imprimir. Permití las ventanas emergentes para este sitio.'); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }
  function atarDiaCP(el, dia) {
    var ir = function (d) { if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > LTFirebase.dia()) return; cp.dia = d; cp.abiertos = {}; leerOtroCP(); };
    var inp = document.getElementById('cp-dia'); if (inp) inp.onchange = function () { ir(inp.value); };
    Array.prototype.forEach.call(el.querySelectorAll('[data-cpd]'), function (b) { b.onclick = function () { ir(diaMas(dia, +b.getAttribute('data-cpd'))); }; });
    var bh = el.querySelector('[data-cphoy]'); if (bh) bh.onclick = function () { ir(LTFirebase.dia()); };
  }
  function pintarPagos() {
    var el = cp.el;
    if (!el || el.hidden) return;
    if (!fb) { el.innerHTML = '<div class="ch-card"><p>Falta conectar la app con Firebase.</p></div>'; return; }
    if (!fb.sesion() || !st.perfil) { el.innerHTML = '<div class="ch-card"><h2>Control de pagos</h2><p>Para ver los pagos, entrá primero con tu usuario en la pestaña <a href="#choferes">App choferes</a>.</p></div>'; return; }
    var D = datosCP(), pats = Object.keys(D.rutas || {}).sort(), tot = { n: 0, entregados: 0, conPago: 0, sinPago: 0, efectivo: 0, comp: 0, cobrar: 0 }, res = {};
    pats.forEach(function (p) { var o = res[p] = resumenCam(D, p); Object.keys(tot).forEach(function (k) { tot[k] += o[k]; }); });
    var q = cp.filtro.trim().toLowerCase();
    var h = '<div class="nr-cab"><div><h2 class="ch-tit">Control de pagos</h2><p class="ch-sub">Pagos que registran los choferes en la app: método, efectivo entregado y comprobante de transferencia. Los comprobantes se guardan ' + DIAS_COMP + ' días.</p></div>' +
      '<div class="cp-filtros"><div class="nr-dia"><button type="button" class="ch-mini" data-cpd="-1" aria-label="Día anterior">‹</button><input type="date" id="cp-dia" value="' + esc(D.dia) + '" max="' + esc(LTFirebase.dia()) + '"><button type="button" class="ch-mini" data-cpd="1" aria-label="Día siguiente">›</button>' +
      (D.dia !== LTFirebase.dia() ? '<button type="button" class="ch-mini" data-cphoy>Hoy</button>' : '') + '</div>' +
      '<input type="search" id="cp-buscar" class="cp-buscar" placeholder="Buscar camión, carga, chofer o cliente" value="' + esc(cp.filtro) + '"></div></div>';
    if (cp.error) h += '<div class="err">' + esc(cp.error) + '</div>';
    if (cp.leyendo || !D.rutas) { el.innerHTML = h + '<p class="ch-vacio">' + (cp.leyendo ? 'Leyendo los pagos del ' + esc(D.dia.split('-').reverse().join('/')) + '…' : 'Cargando las rutas…') + '</p>'; atarDiaCP(el, D.dia); return; }
    h += '<div class="kpis nr-kpis">' +
      '<div class="kpi ' + (tot.sinPago ? 'mal' : 'ok') + '"><span class="kpi-tit">Entregados con pago registrado</span><b class="kpi-val">' + (tot.entregados - tot.sinPago) + ' de ' + tot.entregados + '</b><span class="kpi-det">' + tot.sinPago + ' entregados sin registrar el pago</span></div>' +
      '<div class="kpi sd"><span class="kpi-tit">Efectivo declarado</span><b class="kpi-val">' + plata(tot.efectivo) + '</b><span class="kpi-det">Total a cobrar de lo entregado: ' + plata(tot.cobrar) + '</span></div>' +
      '<div class="kpi sd"><span class="kpi-tit">Comprobantes de transferencia</span><b class="kpi-val">' + tot.comp + '</b><span class="kpi-det">' + tot.conPago + ' clientes con pago registrado</span></div></div>';
    var hay = 0;
    h += pats.map(function (pat) {
      var r = D.rutas[pat], o = res[pat], s = D.sesiones[pat] || {}, chofer = s.nombre || s.usuario || r.chofer || '';
      var cl = r.clientes || {}, cods = Object.keys(cl).filter(function (k) { return !/^BROMA-/.test(k); }).sort(function (a, b) { return (cl[a].n || 0) - (cl[b].n || 0); });
      var coinciCam = !q || pat.toLowerCase().indexOf(q) >= 0 || chofer.toLowerCase().indexOf(q) >= 0 || (r.cargas || []).join(' ').indexOf(q) >= 0;
      var coinciCli = q && !coinciCam ? cods.filter(function (cod) { return cod.indexOf(q) >= 0 || String(cl[cod].nombre || '').toLowerCase().indexOf(q) >= 0; }) : null;
      if (coinciCli && !coinciCli.length) return '';
      hay++;
      var abierto = cp.abiertos[pat] || (coinciCli && coinciCli.length);
      var filas = (coinciCli || cods).map(function (cod) {
        var c = cl[cod], v = D.visitas[pat] && D.visitas[pat][cod], ps = pagosDeCli(D, pat, cod), ent = v && (v.estado === 'entregado' || v.estado === 'parcial');
        var est = v ? EST_VIS[v.estado] || v.estado : 'Pendiente';
        var pagoTxt = ps.length ? ps.map(function (x, i) {
          return '<div class="cp-pago' + (i < ps.length - 1 ? ' viejo' : '') + '"><b>' + esc(MET_PAGO[x.metodo] || x.metodo) + '</b>' + (x.efectivo != null ? ' · efectivo ' + plata(x.efectivo) : '') + (x.aFavor ? ' · <span class="cp-favor">a favor del cliente ' + plata(x.aFavor) + '</span>' : '') +
            (x.transferido ? ' · transferido ' + plata(x.transferido) : '') +
            compsDe(x).map(function (c, j, l) { return ' <button type="button" class="ch-mini" data-comp="' + esc(c.id) + '" data-nom="' + esc(c.nombre || '') + '">' + (/pdf/.test(c.tipo || '') ? '📄' : '🖼') + ' Ver comprobante' + (l.length > 1 ? ' ' + (j + 1) : '') + (c.monto ? ' · ' + plata(c.monto) : '') + '</button>'; }).join('') +
            '<span class="ch-sub"> ' + hhmm(x.tLocal) + (x.nota ? ' · ' + esc(x.nota) : '') + (i < ps.length - 1 ? (x.metodo === 'pendiente' && ps[i + 1].cobroPendiente ? ' · cobrado después' : ps[i + 1].correccion ? ' · monto corregido después' : ' · reemplazado') : '') + '</span>' +
            (x.cobroPendiente ? ' <span class="cp-cobro">✓ cobro del pago pendiente</span>' : '') +
            (x.correccion ? ' <span class="cp-cobro">✎ monto corregido por el chofer' + (x.correccion.antes != null ? ' (antes ' + plata(x.correccion.antes) + ')' : '') + (x.correccion.nota ? ': ' + esc(x.correccion.nota) : '') + '</span>' : '') + '</div>';
        }).join('') : '<span class="ch-sub">' + (ent ? '⚠ Sin registrar' : 'Sin registrar') + '</span>';
        return '<tr class="' + (ent && !ps.length ? 'cp-falta' : '') + '"><td class="n">' + (c.n || '') + '</td><td><b>' + esc(cod) + '</b> ' + esc(c.nombre || '') + chipPend(c) + '<br><span class="ch-sub">' + esc(c.localidad || '') + '</span></td>' +
          '<td><span class="cp-est ' + esc(v ? v.estado : 'pend') + '">' + esc(est) + '</span></td><td class="n">' + plata(totalCli(D, c, cod)) + '</td><td>' + pagoTxt + '</td></tr>';
      }).join('');
      return '<details class="ch-card cp-cam" data-cam="' + esc(pat) + '"' + (abierto ? ' open' : '') + '><summary>' + chapa(pat) + '<span class="cp-chofer">' + esc(chofer) + (r.cargas && r.cargas.length ? '<small>' + (r.cargas.length > 1 ? 'Cargas ' : 'Carga ') + esc(r.cargas.join(', ')) + '</small>' : '') + '</span>' +
        '<span class="cp-res"><b>' + (o.entregados - o.sinPago) + '/' + o.entregados + '</b> entregados con pago · efectivo <b>' + plata(o.efectivo) + '</b> · ' + o.comp + (o.comp === 1 ? ' comprobante' : ' comprobantes') + (o.sinPago ? ' · <span class="cp-alerta">' + o.sinPago + ' sin registrar</span>' : '') + '</span>' +
        '<button type="button" class="ch-btn sec cp-imp" data-imp="' + esc(pat) + '">🖨 Imprimir planilla</button></summary>' +
        '<div class="ch-scroll"><table class="ch-tabla cp-tabla"><thead><tr><th class="n">#</th><th>Cliente</th><th>Entrega</th><th class="n">A cobrar</th><th>Pago registrado</th></tr></thead><tbody>' + filas + '</tbody></table></div></details>';
    }).join('');
    if (!hay) h += '<div class="ch-card"><p class="ch-vacio">' + (pats.length ? 'Nada coincide con la búsqueda.' : 'No hay rutas publicadas para este día.') + '</p></div>';
    var ui = window.LTUI ? LTUI.leer(el) : null;
    el.innerHTML = h;
    if (ui) LTUI.poner(el, ui);
    Array.prototype.forEach.call(el.querySelectorAll('details[data-cam]'), function (d) { d.ontoggle = function () { cp.abiertos[d.getAttribute('data-cam')] = d.open; }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-comp]'), function (b) { b.onclick = function (e) { e.preventDefault(); verComprobante(b.getAttribute('data-comp'), b.getAttribute('data-nom')); }; });
    atarDiaCP(el, D.dia);
    Array.prototype.forEach.call(el.querySelectorAll('[data-imp]'), function (b) { b.onclick = function (e) { e.preventDefault(); e.stopPropagation(); imprimirCaja(D, b.getAttribute('data-imp')); }; });
    var bq = document.getElementById('cp-buscar'); if (bq) bq.oninput = function () { cp.filtro = bq.value; pintarPagos(); var b2 = document.getElementById('cp-buscar'); if (b2) { b2.focus(); b2.setSelectionRange(b2.value.length, b2.value.length); } };
  }
  // ---------- pedidos no ruteados (foto del día de Chess, motivo, aviso por WhatsApp) ----------
  // dias/D/noruteados/captura: foto de "Ruteo y generación" (se toma una sola vez por día, con la primera
  // actualización del Tablero). dias/D/noruteados/gestion/{pedido}: motivo, comentario, ignorado y aviso.
  var MOTIVOS_NR = ['Límite de crédito excedido', 'Bonificaciones no autorizadas', 'Frecuencia incorrecta', 'Cargado fuera de horario', 'Exceso de capacidad logística'];
  var LUGAR_NR = { pendiente: 'Pendiente de distribuir', errores: 'Errores de facturación', vuelta: '2da vuelta' };
  var nr = { el: null, dia: '', otro: null, leyendo: false, capturando: false, error: '', intento: '' };
  function claveNR(p) { return String(p || '').replace(/[^\w-]/g, '_'); }
  function datosNR(dia) { return dia === DIA ? st.nr || {} : nr.otro || {}; }
  function filasNR(d) {
    var c = d.captura, g = d.gestion || {};
    if (!c || !c.pedidos) return [];
    return Object.keys(c.pedidos).map(function (k) { return Object.assign({ k: k, g: g[k] || {} }, c.pedidos[k]); })
      .sort(function (a, b) { return (a.lugar === b.lugar ? 0 : a.lugar === 'pendiente' ? -1 : b.lugar === 'pendiente' ? 1 : a.lugar < b.lugar ? -1 : 1) || (a.nombre < b.nombre ? -1 : 1); });
  }
  function hoyNR() { return window.LTFirebase ? LTFirebase.dia() : ''; }
  // Pedidos de hoy que no se ignoraron y todavía no tienen aviso al cliente.
  function sinAvisoNR() {
    if (DIA !== hoyNR()) return 0;
    return filasNR(st.nr || {}).filter(function (x) { return x.g.estado !== 'ignorado' && !avisadoNR(x.g); }).length;
  }
  // Primera actualización del día: toma la foto de Chess si todavía no hay una.
  function capturarNR(forzarIntento) {
    var hoy = hoyNR();
    if (!fb || !fb.sesion() || !esModulador() || !st.diaOk || DIA !== hoy || nr.capturando || !api.pedirExt) return;
    if (st.nr && st.nr.captura) return;
    if (nr.intento === hoy && !forzarIntento) return; // ya se intentó en esta sesión: se reintenta con "Actualizar todo"
    nr.intento = hoy; nr.capturando = true; nr.error = ''; pintarNR();
    api.pedirExt('noRuteados', { fecha: hoy }).then(function (r) {
      if (!r || r.fecha !== hoy) throw new Error('Chess devolvió otro día.');
      var ped = {};
      (r.pedidos || []).forEach(function (p) { ped[claveNR(p.pedido)] = p; });
      return fb.put('dias/' + hoy + '/noruteados/captura', { t: fb.AHORA, tLocal: Date.now(), por: quienNR(), n: (r.pedidos || []).length, pedidos: ped })
        .then(null, function (e) {
          if (!/denied|permission/i.test(e.message)) throw e;
          // Puede que otro modulador la haya tomado antes; si no hay foto, faltan las reglas nuevas.
          return fb.get('dias/' + hoy + '/noruteados/captura/t').then(function (t) {
            if (!t) throw new Error('Firebase no dejó guardar los pedidos no ruteados: hay que publicar las reglas nuevas (pestaña Guía instalación extensión).');
          });
        });
    }).catch(function (e) {
      var m = String(e.message || e);
      nr.error = m === 'NOEXT' ? 'Hace falta la extensión del Tablero en este Chrome para leer Chess.' : m;
    }).then(function () { nr.capturando = false; pintarNR(); });
  }
  function avisadoNR(g) { return !!(g.aviso || (g.push && g.push.ok)); }
  // Página de seguimiento del cliente con el estado "no ruteado" (ahí puede activar AVISAME).
  function segNR(dia, x, motivo, tokPrevio) {
    var tok = tokPrevio || tokenSeg();
    var d = { v: 1, dia: dia, cod: x.cod, cliente: x.fantasia || x.nombre || '', domicilio: [x.domicilio, x.localidad].filter(Boolean).join(', '), ll: x.ll || null,
      pedido: x.pedido, estado: 'no_ruteado', motivo: motivo, actualizado: Date.now() };
    if (!tokPrevio) d.creado = fb.AHORA;
    return (tokPrevio ? fb.patch('seguimiento/' + tok, d) : fb.put('seguimiento/' + tok, d)).then(function () { return tok; });
  }
  // AVISAME: si el cliente activó las notificaciones, se le avisa solo apenas se guarda el motivo.
  function pushNR(dia, x, motivo, tok) {
    if (!api.enviarPush || !window.LTWebPush) return Promise.resolve(null);
    return Promise.all([prepararPush(), suscripciones()]).then(function (r) {
      var v = r[0], subs = (r[1] || {})[x.cod];
      if (!v || !subs) return null;
      var payload = { title: 'Logística Total', body: 'Tu pedido de hoy no fue asignado a reparto por ' + minus(motivo) + '. Comunicate con tu promotor de ventas. Tocá para ver el detalle.', url: LINK_SEG + tok, tag: 'lt-nr-' + dia };
      var ids = Object.keys(subs), ok = 0;
      return Promise.all(ids.map(function (id) {
        var sub = subs[id];
        if (!sub || !sub.endpoint || !sub.keys) return null;
        return LTWebPush.armar(sub, payload, v).then(api.enviarPush).then(function (rr) {
          if (rr.status >= 200 && rr.status < 300) ok++;
          else if (rr.status === 404 || rr.status === 410) fb.del('push/' + x.cod + '/' + id).then(null, function () {});
        }, function () { /* falló este envío */ });
      })).then(function () { return { ok: ok, n: ids.length }; });
    });
  }
  function minus(m) { m = String(m || ''); return m.charAt(0).toLowerCase() + m.slice(1); }
  function quienNR() { return (st.perfil && st.perfil.nombre) || (fb.sesion() && fb.sesion().usuario) || ''; }
  function textoNR(motivo, link) {
    return 'Buenos días, me comunico de Logística Total S.R.L., su pedido de hoy no fue asignado a reparto por ' + minus(motivo) +
      '. Por favor comuníquese con su promotor de ventas para mas información.' +
      (link ? '\n\nVer el estado de su pedido: ' + link +
        '\n\n🔔 ¿Querés que te avisemos automáticamente cuando tu pedido salga en reparto o si no pudo asignarse? Abrí el link, tocá *AVISAME* y después *Permitir*. (En iPhone: primero Compartir → Agregar a inicio y abrilo desde ese ícono.)\n' : '') +
      '\nMuchas gracias!';
  }
  function pintarBadgeNR() {
    var t = document.getElementById('tab-noruteados'); if (!t) return;
    var n = sinAvisoNR();
    t.innerHTML = 'Pedidos no ruteados' + (n ? ' <i class="ch-badge nr" title="' + n + ' pedidos no ruteados sin aviso al cliente">' + n + '</i>' : '');
  }
  function leerOtroNR() {
    if (nr.dia === DIA) { nr.otro = null; pintarNR(); return; }
    nr.leyendo = true; pintarNR();
    var d = nr.dia;
    fb.get('dias/' + d + '/noruteados').then(function (v) { if (nr.dia === d) nr.otro = v || {}; }, function (e) { nr.error = e.message; })
      .then(function () { nr.leyendo = false; pintarNR(); });
  }
  function pintarNR() {
    pintarBadgeNR();
    var el = nr.el;
    if (!el || el.hidden) return;
    if (!fb) { el.innerHTML = '<div class="ch-card"><p>Falta conectar la app con Firebase.</p></div>'; return; }
    if (!fb.sesion() || !st.perfil) { el.innerHTML = '<div class="ch-card"><h2>Pedidos no ruteados</h2><p>Para ver los pedidos no ruteados, entrá primero con tu usuario en la pestaña <a href="#choferes">App choferes</a>.</p></div>'; return; }
    var dia = nr.dia || DIA, esHoyNR = dia === hoyNR(), d = datosNR(dia), filas = filasNR(d), c = d.captura;
    var vis = filas.filter(function (x) { return x.g.estado !== 'ignorado'; }), ign = filas.filter(function (x) { return x.g.estado === 'ignorado'; });
    var reg = vis.filter(function (x) { return x.g.estado === 'guardado'; }), avis = vis.filter(function (x) { return avisadoNR(x.g); }), conPush = vis.filter(function (x) { return x.g.push && x.g.push.ok; }).length;
    var porMot = {}; reg.forEach(function (x) { porMot[x.g.motivo] = (porMot[x.g.motivo] || 0) + 1; });
    var h = '<div class="nr-cab"><div><h2 class="ch-tit">Pedidos no ruteados</h2><p class="ch-sub">Pedidos del día que en Chess quedaron pendientes de distribuir, en "Errores de facturación" o en "2da vuelta". La foto se toma una vez por día, con la primera actualización del Tablero.</p></div>' +
      '<div class="nr-dia"><button type="button" class="ch-mini" data-nrd="-1" aria-label="Día anterior">‹</button><input type="date" id="nr-dia" value="' + esc(dia) + '"><button type="button" class="ch-mini" data-nrd="1" aria-label="Día siguiente">›</button>' +
      (dia !== hoyNR() ? '<button type="button" class="ch-mini" data-nrhoy>Hoy</button>' : '') + '</div></div>';
    if (nr.error) h += '<div class="err">' + esc(nr.error) + (esHoyNR && !c ? ' <button type="button" class="ch-mini" id="nr-reintentar">Reintentar</button>' : '') + '</div>';
    if (nr.leyendo) h += '<p class="ch-vacio">Leyendo…</p>';
    else if (!c) {
      h += '<div class="ch-card"><p class="ch-vacio">' + (esHoyNR ? (nr.capturando ? 'Leyendo los pedidos no ruteados de Chess…' : dia === DIA && !st.diaOk ? 'Conectando…' : 'Todavía no se tomó la foto de hoy.') : 'No hay registro de pedidos no ruteados para este día.') + '</p>' +
        (esHoyNR && !nr.capturando && dia === DIA ? '<button type="button" class="ch-btn" id="nr-capturar">Leer ahora de Chess</button>' : '') + '</div>';
    } else {
      h += '<div class="kpis nr-kpis">' +
        '<div class="kpi sd"><span class="kpi-tit">Pedidos no ruteados</span><b class="kpi-val">' + vis.length + '</b><span class="kpi-det">' + nClientesNR(vis) + ' clientes · ' + nf1(vis.reduce(function (a, x) { return a + (+x.bultos || 0); }, 0)) + ' bultos · ' + plata(vis.reduce(function (a, x) { return a + (+x.importe || 0); }, 0)) + '</span></div>' +
        '<div class="kpi ' + (reg.length === vis.length ? 'ok' : 'mal') + '"><span class="kpi-tit">Con motivo registrado</span><b class="kpi-val">' + reg.length + ' de ' + vis.length + '</b><span class="kpi-det">' + (Object.keys(porMot).map(function (m) { return esc(m) + ': ' + porMot[m]; }).join(' · ') || 'Sin motivos cargados') + '</span></div>' +
        '<div class="kpi ' + (avis.length === vis.length ? 'ok' : 'mal') + '"><span class="kpi-tit">Clientes avisados</span><b class="kpi-val">' + avis.length + ' de ' + vis.length + '</b><span class="kpi-det">Por WhatsApp del modulador' + (conPush ? ' o AVISAME (' + conPush + ' automáticos)' : ' o AVISAME') + '</span></div></div>' +
        '<p class="ch-sub nr-foto">Foto de Chess del ' + esc(fechaLarga(dia)) + ' a las ' + hhmm(c.t || c.tLocal) + (c.por ? ' (' + esc(c.por) + ')' : '') + '.</p>';
      if (!vis.length) h += '<div class="ch-card"><p class="ch-vacio">' + (filas.length ? 'Todos los pedidos de este día se ignoraron.' : 'No quedaron pedidos sin rutear este día.') + '</p></div>';
      else {
        h += '<div class="ch-card nr-card"><div class="ch-scroll"><table class="ch-tabla nr-tabla"><thead><tr><th>En Chess</th><th>Cliente</th><th>Pedido</th><th class="n">Bultos</th><th class="n">Importe</th><th>Motivo <b>*</b></th><th>Comentario</th><th></th><th>Aviso al cliente</th></tr></thead><tbody>' +
          vis.map(function (x) {
            var g = x.g, tel = api.telDe ? api.telDe(x.cod) : '';
            return '<tr data-nr="' + esc(x.k) + '" class="' + (g.estado === 'guardado' ? 'nr-ok' : '') + '"><td><span class="nr-lugar ' + esc(x.lugar) + '">' + esc(LUGAR_NR[x.lugar] || x.transporte) + '</span></td>' +
              '<td><b>' + esc(x.cod) + '</b> ' + esc(x.nombre) + (x.fantasia && x.fantasia !== x.nombre ? '<br><span class="ch-sub">' + esc(x.fantasia) + '</span>' : '') + '<br><span class="ch-sub">' + esc([x.localidad, x.ruta].filter(Boolean).join(' · ')) + '</span>' + (push.subs && push.subs[x.cod] ? ' <span class="nr-avisame" title="El cliente activó AVISAME: al guardar el motivo recibe la notificación">🔔 AVISAME</span>' : '') + '</td>' +
              '<td>' + esc(x.pedido) + '</td><td class="n">' + nf1(x.bultos) + '</td><td class="n">' + plata(x.importe) + '</td>' +
              '<td><select data-nrm="' + esc(x.k) + '"><option value="">Elegí un motivo</option>' + MOTIVOS_NR.map(function (m) { return '<option' + (g.motivo === m ? ' selected' : '') + '>' + esc(m) + '</option>'; }).join('') + '</select></td>' +
              '<td><input data-nrc="' + esc(x.k) + '" value="' + esc(g.comentario || '') + '" placeholder="Opcional"></td>' +
              '<td class="nr-acc"><button type="button" class="ch-btn ok" data-nrg="' + esc(x.k) + '">Guardar</button><button type="button" class="ch-btn malo" data-nri="' + esc(x.k) + '">Ignorar</button>' +
              (g.estado === 'guardado' ? '<span class="ch-sub">Registrado por ' + esc(g.por || '') + ' ' + hhmm(g.t) + '</span>' : '') + '</td>' +
              '<td class="nr-wa">' + (g.push && g.push.ok ? '<span class="nr-avisado">🔔 AVISAME ' + hhmm(g.push.t) + '</span>' : g.push && g.push.n ? '<span class="ch-sub">🔔 AVISAME no llegó</span>' : '') +
              (g.aviso ? '<span class="nr-avisado">✓ WhatsApp ' + hhmm(g.aviso.t) + (g.aviso.por ? ' · ' + esc(g.aviso.por) : '') + '</span>' : '') +
              (!esHoyNR ? '' : tel ? '<button type="button" class="ch-btn wa" data-nrw="' + esc(x.k) + '">' + (g.aviso ? 'Avisar de nuevo' : 'Avisar por WhatsApp') + '</button>' : '<span class="ch-sub">Sin celular en la base</span>') + '</td></tr>';
          }).join('') + '</tbody></table></div></div>';
      }
      if (ign.length) h += '<details class="ch-hechos nr-ign"><summary>Ignorados (' + ign.length + ')</summary><ul class="ch-lista">' + ign.map(function (x) {
        return '<li><b>' + esc(x.cod) + '</b> ' + esc(x.nombre) + ' · ' + esc(x.pedido) + ' <span class="ch-sub">ignorado por ' + esc(x.g.por || '') + ' ' + hhmm(x.g.t) + '</span> <button type="button" class="ch-mini" data-nrr="' + esc(x.k) + '">Volver al listado</button></li>';
      }).join('') + '</ul></details>';
    }
    var ui = window.LTUI ? LTUI.leer(el) : null;
    el.innerHTML = h;
    if (ui) LTUI.poner(el, ui);
    atarNR(el, dia, d);
  }
  function nClientesNR(l) { var u = {}; l.forEach(function (x) { u[x.cod] = 1; }); return Object.keys(u).length; }
  function nf1(n) { return (+n || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 }); }
  function fechaLarga(d) { var p = d.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
  function atarNR(el, dia, d) {
    var irDia = function (x) { nr.dia = x; nr.error = ''; leerOtroNR(); };
    var inp = document.getElementById('nr-dia'); if (inp) inp.onchange = function () { if (/^\d{4}-\d{2}-\d{2}$/.test(inp.value)) irDia(inp.value); };
    Array.prototype.forEach.call(el.querySelectorAll('[data-nrd]'), function (b) { b.onclick = function () { irDia(diaMas(dia, +b.getAttribute('data-nrd'))); }; });
    var bh = el.querySelector('[data-nrhoy]'); if (bh) bh.onclick = function () { irDia(hoyNR()); };
    var bc = document.getElementById('nr-capturar') || document.getElementById('nr-reintentar'); if (bc) bc.onclick = function () { capturarNR(true); };
    var base = 'dias/' + dia + '/noruteados/gestion/';
    var refrescar = function () { if (dia !== DIA) leerOtroNR(); };
    var leerFila = function (k) { var s = el.querySelector('[data-nrm="' + k + '"]'), c = el.querySelector('[data-nrc="' + k + '"]'); return { motivo: s ? s.value : '', comentario: c ? c.value.trim() : '' }; };
    var guardar = function (k, extra) {
      var f = leerFila(k), g = (d.gestion || {})[k] || {};
      if (!f.motivo) { var s = el.querySelector('[data-nrm="' + k + '"]'); if (s) { s.classList.add('falta'); s.focus(); } alert('Elegí el motivo antes de guardar.'); return null; }
      return fb.patch(base + k, Object.assign({ estado: 'guardado', motivo: f.motivo, comentario: f.comentario || null, por: quienNR(), t: fb.AHORA, tLocal: Date.now(), uid: fb.sesion().uid, aviso: g.aviso || null, push: g.push || null }, extra || {}));
    };
    Array.prototype.forEach.call(el.querySelectorAll('[data-nrm]'), function (s) { s.onchange = function () { s.classList.remove('falta'); }; });
    // Después de guardar: si el cliente tiene AVISAME, recibe la notificación (una vez por motivo).
    var avisarPush = function (k, motivo) {
      var x = filasNR(d).filter(function (y) { return y.k === k; })[0], g = (d.gestion || {})[k] || {};
      if (!x || dia !== hoyNR() || (g.push && g.push.motivo === motivo && g.push.ok)) return Promise.resolve();
      return suscripciones().then(function (subs) {
        if (!subs || !subs[x.cod]) return;
        var tok = (g.push && g.push.tok) || (g.aviso && g.aviso.tok) || null;
        return segNR(dia, x, motivo, tok).then(function (t) {
          return pushNR(dia, x, motivo, t).then(function (r) {
            if (r) return fb.patch(base + k, { push: { t: fb.AHORA, tLocal: Date.now(), ok: r.ok, n: r.n, tok: t, motivo: motivo, por: quienNR() } });
          });
        });
      }).then(null, function () { /* sin AVISAME: queda el WhatsApp */ });
    };
    Array.prototype.forEach.call(el.querySelectorAll('[data-nrg]'), function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-nrg'), mot = leerFila(k).motivo, p = guardar(k); if (!p) return; b.disabled = true;
        p.then(function () { return avisarPush(k, mot); }).then(refrescar, function (e) { alert('No se pudo guardar: ' + e.message); b.disabled = false; });
      };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-nri]'), function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-nri'), f = leerFila(k); b.disabled = true;
        fb.patch(base + k, { estado: 'ignorado', motivo: f.motivo || null, comentario: f.comentario || null, por: quienNR(), t: fb.AHORA, tLocal: Date.now(), uid: fb.sesion().uid })
          .then(refrescar, function (e) { alert('No se pudo ignorar: ' + e.message); b.disabled = false; });
      };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-nrr]'), function (b) {
      b.onclick = function () { b.disabled = true; fb.patch(base + b.getAttribute('data-nrr'), { estado: 'pendiente', t: fb.AHORA, por: quienNR() }).then(refrescar, function (e) { alert('No se pudo: ' + e.message); b.disabled = false; }); };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-nrw]'), function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-nrw'), x = filasNR(d).filter(function (y) { return y.k === k; })[0], f = leerFila(k);
        if (!x) return;
        if (!f.motivo) { alert('Elegí el motivo: va en el mensaje al cliente.'); var s = el.querySelector('[data-nrm="' + k + '"]'); if (s) { s.classList.add('falta'); s.focus(); } return; }
        var tel = api.telDe ? api.telDe(x.cod) : '';
        if (!tel) return;
        // La ventana se abre ya (si se abre después de esperar a Firebase, el navegador la bloquea) y se le pone la dirección al tener el link.
        var w = window.open('', '_blank'), g = x.g, tok0 = (g.aviso && g.aviso.tok) || (g.push && g.push.tok) || null;
        b.disabled = true;
        segNR(dia, x, f.motivo, tok0).then(function (t) { return t; }, function () { return null; }).then(function (tok) {
          var url = 'https://wa.me/' + tel + '?text=' + encodeURIComponent(textoNR(f.motivo, tok ? LINK_SEG + tok : ''));
          if (w) w.location = url; else window.open(url, '_blank');
          // Al avisar queda registrado con el motivo del mensaje.
          var p = guardar(k, { aviso: { t: fb.AHORA, tLocal: Date.now(), por: quienNR(), tel: tel, motivo: f.motivo, tok: tok } });
          if (p) p.then(refrescar, function (e) { alert('Se abrió WhatsApp, pero no se pudo registrar el aviso: ' + e.message); b.disabled = false; });
        });
      };
    });
  }
  var api = {
    configurado: !!fb,
    chapa: chapa,
    // Visor externo: patentes asignadas a algún usuario visor ({PAT: true}), o null si no hay o no es modulador.
    patentesVisores: function () {
      if (!fb || !fb.sesion() || !esModulador()) return null;
      if (!st.usuarios) { if (!st.usLeyendo) { st.usLeyendo = true; fb.get('usuarios').then(function (x) { st.usuarios = x || {}; }, function () {}).then(function () { st.usLeyendo = false; }); } return null; }
      var m = {}, hay = false;
      Object.keys(st.usuarios).forEach(function (k) { var u = st.usuarios[k]; if (u && u.rol === 'visor') (u.patentes || []).forEach(function (p) { m[String(p).toUpperCase()] = true; hay = true; }); });
      return hay ? m : null;
    },
    publicarVisor: function (dia, pat, d) {
      d.t = fb.AHORA;
      fb.put('tablero/' + dia + '/' + pat, d).then(null, function () { /* se reintenta en el próximo cambio */ });
      // Control de pagos del visor: descuentos aprobados por cliente del camión (el visor no puede leer descuentos).
      var cl = (st.rutas && st.rutas[pat] && st.rutas[pat].clientes) || {}, dv = {};
      Object.keys(st.desc || {}).forEach(function (k) {
        var x = st.desc[k];
        if (x && x.estado === 'aprobado' && +x.monto > 0 && cl[x.cliente] && (!x.dia || x.dia === dia)) dv[x.cliente] = (dv[x.cliente] || 0) + (+x.monto || 0);
      });
      var fd = JSON.stringify(dv);
      if (descVisorFirma[pat] !== fd) { descVisorFirma[pat] = fd; fb.put('descVisor/' + dia + '/' + pat, Object.keys(dv).length ? dv : { ninguno: 0 }).then(null, function () { descVisorFirma[pat] = ''; }); }
      if (visorLimpio !== dia) { visorLimpio = dia; fb.get('tablero', '&shallow=true').then(function (x) { Object.keys(x || {}).forEach(function (k) { if (k < dia) fb.del('tablero/' + k); }); }, function () {}); }
    },
    enRecarga: function (pat) { var r = !tipoDer(pat) && st.rutas && st.rutas[String(pat).toUpperCase() + SUF_REC]; return r && r.clientes ? r.clientes : null; },
    puedeDesarmar: function (key) { return !!(fb && fb.sesion() && esModulador() && DIA === LTFirebase.dia() && tipoDer(key) === 'rec' && st.rutas && st.rutas[key]); },
    desarmarRecarga: desarmarRecarga,
    puedeRecarga: function () { return !!(fb && fb.sesion() && esModulador() && st.rutas && DIA === LTFirebase.dia() && Object.keys(st.rutas).some(function (p) { return !tipoDer(p); })); },
    nuevaRecarga: nuevaRecarga,
    activo: function () { return !!(fb && fb.sesion() && st.perfil && cfg.fuente === 'app'); },
    // Con sesión guardada y la app como fuente: el Tablero no lee Nextbyn (aunque el perfil todavía esté cargando).
    modoApp: function () { return !!(fb && cfg.fuente === 'app'); },
    conSesion: function () { return !!(fb && fb.sesion()); },
    listo: function () { return !!(api.activo() && st.rutas); },
    datosNb: datosNb,
    // Pendientes de días anteriores dentro de la ruta del camión.
    pendCli: function (pat, cod) { var r = st.rutas && st.rutas[pat], c = r && r.clientes && r.clientes[cod]; return c && c.pend ? c.pend : null; },
    pendClientes: function (pat) { var r = st.rutas && st.rutas[pat], out = {}; Object.keys((r && r.clientes) || {}).forEach(function (c) { if (r.clientes[c].pend) out[c] = r.clientes[c]; }); return out; },
    puedeDescartarPend: function () { return !!(fb && fb.sesion() && esModulador() && DIA === LTFirebase.dia()); },
    descartarPendCli: descartarPendCli,
    revisarAvisosMod: function () { revisarAvisosMod(); },
    ordenFijo: function (pat, cod) { var x = ordenFijo(pat, cod); if (!x) return null; var r = st.rutas[pat], vis = st.visitas[pat] || {}; return Math.max(1, x.pos - Object.keys(vis).filter(function (c) { return r && r.clientes && r.clientes[c]; }).length); },
    fijarOrden: fijarOrden,
    puedeMarcar: function (pat) { return !!(fb && fb.sesion() && esModulador() && DIA === LTFirebase.dia() && st.rutas && st.rutas[pat]); },
    visitaDe: function (pat, cod) { return (st.visitas[pat] && st.visitas[pat][cod]) || null; },
    motivosNo: MOTIVOS_NO_TAB,
    marcarVisita: marcarVisita,
    verComprobante: function (id, nom) { verComprobante(id, nom); },
    // Historial de visitas no concretadas del cliente (ncCli/{cod}), con caché de 2 minutos.
    ncHist: function (cod) {
      var c = ncHistCache[cod];
      if (c && Date.now() - c.t < 12e4) return c.p;
      if (!fb || !fb.sesion()) return Promise.resolve({});
      var p = fb.get('ncCli/' + cod).then(function (v) { return v || {}; }, function () { delete ncHistCache[cod]; return {}; });
      ncHistCache[cod] = { t: Date.now(), p: p };
      return p;
    },
    quitarMarca: quitarMarca,
    gps: function () { return st.gps; },
    alLeerChess: alLeerChess,
    // El Tablero eligió el día de entrega: hoja de ruta, visitas y GPS de ese día.
    ponerDia: function (d) {
      if (!window.LTFirebase || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      sigueHoy = d === LTFirebase.dia();
      if (d === DIA) return;
      DIA = d; st.rutas = null; st.visitas = {}; st.sesiones = {}; st.gps = {}; st.desc = {}; st.optimo = {}; st.nc = {}; st.nr = {}; st.pagos = {};
      if (fb && fb.sesion() && st.perfil) escuchar(); else pintar();
      if (api.alCambiar) api.alCambiar();
    },
    dia: function () { return DIA; },
    // Pestaña "Pedidos no ruteados".
    abrirNoRuteados: function (el) {
      nr.el = el; if (!nr.dia) nr.dia = DIA;
      if (fb && fb.sesion() && esModulador()) suscripciones().then(function () { pintarNR(); }, function () {}); if (nr.dia !== DIA && !nr.otro) leerOtroNR(); else pintarNR(); },
    noRuteadosSinAviso: function () { return sinAvisoNR(); },
    // Pestaña "Control de pagos".
    abrirPagos: function (el) { cp.el = el; pintarPagos(); },
    capturarNoRuteados: function () { capturarNR(true); },
    pedirExt: null,
    telDe: null,
    pendientes: function (seg) { return pendientes(seg || 'todos').length; },
    // Pestaña "Reporte de modulación".
    abrirModulacion: function (el) {
      rm.el = el;
      if (!rm.desde) { var hoy = LTFirebase.dia(); rm.hasta = hoy; rm.desde = diaMas(hoy, -6); }
      if (!rm.datos && !rm.cargando && fb && fb.sesion() && st.perfil) cargarModulacion(); else pintarModulacion();
    },
    pendientesNC: function (seg) { return pendientesNC(seg || 'todos').length; },
    // Demora estimada de un cliente: { min, fuente: 'manual' | 'historial', n } o null (usar la general).
    demoraCliente: function (cod) {
      var m = st.demMan && st.demMan[cod];
      if (m && +m.min >= 0) return { min: +m.min, fuente: 'manual', por: m.por || '' , n: st.demEst && st.demEst[cod] ? st.demEst[cod].n : 0, hist: st.demEst && st.demEst[cod] ? st.demEst[cod].prom : null };
      var e = st.demEst && st.demEst[cod];
      if (e) return { min: e.prom, fuente: 'historial', n: e.n, hist: e.prom };
      return /^BROMA-/.test(cod) ? { min: BROMATO_DEMORA, fuente: 'manual', por: 'demora inicial del control', n: 0 } : null;
    },
    // Paradas fijas del camión (control bromatológico) con la ciudad que habilita y si ya pasó.
    avisoAutoDe: function (pat) { return avisoAutoDe(pat); },
    bultosHoy: function () { return st.rutas ? calcBultosDia(st.rutas, st.visitas) : null; },
    avisosDias: function (fechas) { return fb && fb.sesion() ? avisosDias(fechas) : Promise.resolve({}); },
    checklistDe: function (pat) { var c = checkDe(pat); return c ? { ok: c.ok, crit: !!(c.criticos && c.criticos.length), texto: textoCheck(c), detalle: detalleCheck(c) } : null; },
    checklistCierreDe: function (pat) { var c = (st.checkC || {})[pat]; return c ? { ok: c.ok, crit: !!(c.criticos && c.criticos.length), texto: textoCheck(c).replace(/^Checklist/, 'Cierre'), detalle: 'Checklist de cierre. ' + detalleCheck(c) } : null; },
    avisoAutoCliente: function (pat, cod) { var a = avisoAutoDe(pat), c = a && a.clientes && a.clientes[cod]; return c && c.ok ? c : null; },
    paradasDe: function (pat) {
      // Se calculan de los clientes (no dependen de que quien publicó tenga la versión con paradas).
      var r = st.rutas && st.rutas[pat], p = (r && r.clientes && paradasRuta(r.clientes)) || {};
      return Object.keys(p).map(function (cod) {
        var v = st.visitas && st.visitas[pat] && st.visitas[pat][cod];
        return Object.assign({ codigo: cod, hecha: !!(v && v.estado), tHecha: v && v.tLocal, demReal: v && v.demora }, p[cod]);
      });
    },
    ciudadBromato: function (pat, cod) { var r = st.rutas && st.rutas[pat], c = r && r.clientes && r.clientes[cod]; return c ? ciudadBromato(c.localidad) : ''; },
    demVersion: function () { return demVer; },
    // Para "Consultas equipo comercial": facturas con productos, visita no concretada y descuentos del cliente ese día.
    detalleCliente: function (pat, cod) {
      var c = st.rutas && st.rutas[pat] && st.rutas[pat].clientes[cod];
      var nc = st.nc && st.nc[pat] && st.nc[pat][cod] ? Object.assign({}, st.nc[pat][cod]) : null;
      if (nc) { nc.mensajes = msjsNC(nc); nc.visitado = !!(st.visitas && st.visitas[pat] && st.visitas[pat][cod]); }
      var ncm = Object.keys(st.ncman || {}).map(function (k) { return st.ncman[k]; }).filter(function (x) { return x && x.cod === cod; });
      var desc = Object.keys(st.desc || {}).map(function (k) { return Object.assign({ id: k }, st.desc[k]); }).filter(function (d) { return d.cliente === cod && (!d.dia || d.dia === DIA); })
        .sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
      var vis = st.visitas && st.visitas[pat] && st.visitas[pat][cod] || null;
      return { facturas: c ? c.facturas || [] : null, nc: nc, ncManual: ncm, descuentos: desc, visita: vis };
    },
    sesionDe: function (pat) { var s = st.sesiones[pat]; return s ? { inicio: s.inicio || null, fin: s.fin || null, nombre: s.nombre || s.usuario || '' } : null; },
    // Jornada abierta en la app (para que el modulador la cierre si el chofer se olvidó).
    jornadaAbierta: function (pat) { var s = st.sesiones[pat]; return !!(fb && fb.sesion() && esModulador() && s && s.inicio && !s.fin); },
    cerrarJornada: function (pat) {
      return fb.patch('dias/' + DIA + '/sesiones/' + pat, { fin: fb.AHORA, checkin: null, cerradoPor: st.perfil.nombre || fb.sesion().usuario });
    },
    puedeEditarDemora: function () { return !!(fb && fb.sesion() && esModulador()); },
    guardarDemora: function (cod, min) {
      var p = min == null ? fb.del('demoraManual/' + cod) : fb.put('demoraManual/' + cod, { min: min, por: st.perfil.nombre || fb.sesion().usuario, t: fb.AHORA });
      return p.then(function () {
        st.demMan = st.demMan || {};
        if (min == null) delete st.demMan[cod]; else st.demMan[cod] = { min: min };
        demVer++;
        if (api.alCambiar) api.alCambiar();
      });
    },
    abrir: function (el, seg) {
      raiz = el; seg = seg === 'super' ? 'super' : 'dist';
      if (seg !== SEG) { SEG = seg; if (raiz) raiz.__ltHtml = null; }
      try { localStorage.setItem('ldSegSonido', seg); } catch (e) { /* sin almacenamiento */ }
      pintar();
    },
    segmento: function () { return SEG; },
    alCambiar: null,
    alGps: null,
  };
  window.LTChoferes = api;
  conectar();
})();
