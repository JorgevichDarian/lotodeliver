/* Tablero de ruta — conexión con la app de choferes (Firebase).
   - Publica la hoja de ruta del día (clientes, ubicación, ventana, facturas y SKU de Chess) para la app.
   - Escucha en vivo las visitas, las jornadas, el GPS y los pedidos de descuento.
   - Arma con eso los mismos datos que antes salían de Nextbyn, así el Tablero funciona igual.
   - Pestaña "App choferes": entrar como modulador, responder descuentos, ver camiones y dar de alta choferes. */
/* global LTFirebase */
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
  function chapa(p) { return '<span class="chapa"><span>' + esc(p) + '</span></span>'; }
  function avisarCambio() { st.at = Date.now(); if (api.alCambiar) api.alCambiar(); pintar(); }
  function esModulador() { return !!(st.perfil && st.perfil.rol === 'modulador'); }

  // ---------- sesión ----------
  function conectar() {
    if (!fb || !fb.sesion()) { pintar(); return; }
    fb.get('usuarios/' + fb.sesion().uid).then(function (p) {
      if (!p) { st.error = 'Tu usuario no está habilitado en la app.'; fb.salir(); pintar(); return; }
      st.perfil = p; st.error = '';
      escuchar();
      pintar();
    }, function (e) { st.error = e.message; pintar(); });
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
        var cv = cambio('visitas', v.visitas), cs = cambio('sesiones', v.sesiones), co = cambio('optimo', v.optimo), cn = cambio('nc', v.noconcretadas), cc = cambio('com', v.comodatos), cg = cambio('gps', v.gps);
        st.diaOk = true;
        st.visitas = v.visitas || {}; st.sesiones = v.sesiones || {}; st.optimo = v.optimo || {}; st.nc = v.noconcretadas || {}; st.com = v.comodatos || {}; st.gps = v.gps || {};
        if (cn) { pintarBadge(); pintarNC(); }
        if (cv) { pintarBadge(); pintarRechazos(); }
        if (cc) { pintarBadge(); pintarComodatos(); }
        if (cg) { if (api.alGps) api.alGps(); pintarCamiones(); }
        if (cv || cs || co || cn) avisarCambio();
      }, err),
      fb.escuchar('descuentos', function (v) { st.desc = v || {}; st.descOk = true; pintarBadge(); pintarDescuentos(); }, err, '&orderBy=' + encodeURIComponent('"dia"') + '&equalTo=' + encodeURIComponent('"' + DIA + '"')),
    ];
    leerRutas();
    leerViejos();
    leerDemoras();
    clearInterval(timer);
    timer = setInterval(function () {
      if (sigueHoy && LTFirebase.dia() !== DIA) { DIA = LTFirebase.dia(); st.rutas = null; escuchar(); return; } // cambió el día
      leerRutas(); leerViejos(); leerDemoras();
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
      var P = planes(pat), ult = P.length ? P[P.length - 1] : null, posOpt = {};
      if (ult) {
        var pendOrd = Object.keys(r.clientes || {}).filter(function (cod) { return !vis[cod]; }).sort(function (a, b) {
          var pa = ult.orden.indexOf(a), pb = ult.orden.indexOf(b);
          return (pa < 0 ? 1e4 + (r.clientes[a].n || 0) : pa) - (pb < 0 ? 1e4 + (r.clientes[b].n || 0) : pb);
        });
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
          aviso: s && s.avisos && s.avisos[cod] ? { t: s.avisos[cod].tLocal, hora: s.avisos[cod].hora, veces: s.avisos[cod].veces || 1 } : null,
          nc: !v && st.nc[pat] && st.nc[pat][cod] ? { estado: st.nc[pat][cod].estado, motivo: st.nc[pat][cod].motivo, nota: st.nc[pat][cod].nota || '', t: st.nc[pat][cod].tLocal } : null,
          motivo: v ? [v.motivo, v.nota].filter(Boolean).join(': ') : '', fuente: 'app',
        };
        n++;
      });
      p[pat] = cli;
      cams.push({
        patente: pat, estado: !s ? 'SIN INICIAR' : s.fin ? 'CERRADA' : 'ABIERTA',
        vehiculo: s ? 'App: ' + (s.nombre || s.usuario) : 'Sin chofer en la app', inicio: s && s.inicio ? s.inicio : null,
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
      var clientes = {};
      lista.forEach(function (x, i) {
        var c = x.c, v = vt && vt.mapa ? vt.mapa[x.cod] : null, facts = {};
        (c.items || []).forEach(function (it) {
          var nro = it.comp || (c.comprobantes && c.comprobantes[0]) || 'Sin número';
          var f = facts[nro] || (facts[nro] = { nro: nro, importe: 0, items: [] });
          f.importe += +it.importe || 0;
          var ya = f.items.filter(function (y) { return y.sku === String(it.articulo); })[0];
          if (ya) { ya.bultos += +it.bultos || 0; ya.importe += +it.importe || 0; }
          else f.items.push({ sku: String(it.articulo), desc: it.desc || '', bultos: +it.bultos || 0, importe: Math.round(+it.importe || 0) });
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
        };
      });
      out[pat] = { pat: pat, chofer: String(dc.chofer || '').replace(/^\d+\s*-\s*/, ''), clientes: clientes };
    });
    return out;
  }
  function alLeerChess(ch, vt, nbReal) {
    if (!fb || !fb.sesion() || !esModulador() || publicando || !ch || !ch.data) return;
    if (ch.dia && ch.dia !== DIA) return; // lectura de Chess de otro día
    var rutas = armarRutas(ch, vt, nbReal), firma = JSON.stringify(rutas);
    if (!Object.keys(rutas).length) return;
    if (st.pub.dia === DIA && st.pub.firma === firma && st.rutas && Object.keys(st.rutas).length) return;
    publicando = true; pintarCamiones();
    Object.keys(rutas).forEach(function (p) { rutas[p].at = fb.AHORA; });
    fb.put('dias/' + DIA + '/rutas', rutas).then(function () {
      st.pub = { dia: DIA, firma: firma, at: Date.now(), n: Object.keys(rutas).length };
      guardar('ldTabPublicado', st.pub);
      return leerRutas();
    }, function (e) { st.error = 'No se pudo publicar la hoja de ruta: ' + e.message; }).then(function () { publicando = false; pintar(); });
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
  // Suena solo por pedidos nuevos (no al abrir el Tablero ni por los que ya estaban).
  function revisarNuevos() {
    if (!esModulador() || !st.descOk || !st.diaOk) return;
    var ids = pendientesRech().map(function (r) { return 'r:' + r.pat + '/' + r.cod + '/' + (r.tLocal || ''); }).concat(Object.keys(st.desc || {}).filter(function (k) { return st.desc[k] && st.desc[k].estado === 'pendiente'; }).map(function (k) { return 'd:' + k; }).concat(pendientesNC().map(function (n) { return 'n:' + n.pat + '/' + n.cod + '/' + (n.tLocal || ''); }))).concat(pendientesCom().map(function (x) { return 'c:' + x.pat + '/' + x.id; }));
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
    var t = document.getElementById('tab-choferes');
    if (!t) return;
    var n = pendientes().length, m = pendientesNC().length, rq = pendientesRech().length, cq = pendientesCom().length;
    t.innerHTML = 'App choferes' + (m ? ' <i class="ch-badge nc" title="' + m + ' visitas no concretadas esperando respuesta">' + m + '</i>' : '') +
      (n ? ' <i class="ch-badge" title="' + n + ' pedidos de descuento esperando respuesta">' + n + '</i>' : '') +
      (rq ? ' <i class="ch-badge rech" title="' + rq + ' rechazos por efectuar">' + rq + '</i>' : '') +
      (cq ? ' <i class="ch-badge com" title="' + cq + ' comodatos por efectuar">' + cq + '</i>' : '');
  }
  function pendientes() {
    var todos = Object.assign({}, st.descViejos, st.desc);
    return Object.keys(todos).map(function (k) { var d = todos[k]; d.id = k; return d; }).filter(function (d) { return d.estado === 'pendiente'; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
  }
  // Visitas no concretadas: [{ pat, cod, … }]. Pendientes = sin respuesta y sin visita cargada después.
  function listaNC() {
    var out = [];
    Object.keys(st.nc || {}).forEach(function (pat) {
      Object.keys(st.nc[pat] || {}).forEach(function (cod) {
        var n = Object.assign({}, st.nc[pat][cod]); n.pat = pat; n.cod = cod;
        n.visitado = !!(st.visitas[pat] && st.visitas[pat][cod]);
        out.push(n);
      });
    });
    return out;
  }
  function pendientesNC() {
    return listaNC().filter(function (n) { return n.estado === 'pendiente' && !n.visitado; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
  }
  function pintarNC() {
    var el = document.getElementById('ch-nc');
    if (!el) return;
    var pend = pendientesNC();
    var resp = listaNC().filter(function (n) { return n.estado !== 'pendiente' || n.visitado; }).sort(function (a, b) { return (b.tResp || b.tLocal || 0) - (a.tResp || a.tLocal || 0); });
    var cli = function (n) { var r = st.rutas && st.rutas[n.pat] && st.rutas[n.pat].clientes[n.cod]; return r || {}; };
    var item = function (n, abierto) {
      var c = cli(n), id = n.pat + '/' + n.cod;
      var pill = n.visitado ? '<span class="ch-pill">Ya visitado</span>' : n.estado === 'revisita' ? '<span class="ch-pill aprobado">Re-visita</span>' : '<span class="ch-pill rechazado">No re-visitar</span>';
      return '<li class="ch-d nc ' + n.estado + '"><div class="ch-d-cab">' + chapa(n.pat) + '<div><b>' + esc(n.cod + ' · ' + (n.cliente || c.nombre || '')) + '</b><span>' + esc(n.chofer || n.usuario) + ' · ' + hhmm(n.tLocal) + (n.intento > 1 ? ' · ' + n.intento + '.º aviso' : '') + '</span></div>' + (abierto ? '' : pill) + '</div>' +
        '<dl><dt>Motivo</dt><dd><b>' + esc(n.motivo) + '</b>' + (n.nota ? ': ' + esc(n.nota) : '') + '</dd>' +
        (c.domicilio ? '<dt>Domicilio</dt><dd>' + esc(c.domicilio + (c.localidad ? ', ' + c.localidad : '')) + '</dd>' : '') +
        (c.ventana ? '<dt>Ventana</dt><dd>' + esc(c.ventana) + '</dd>' : '') +
        (c.tel && c.tel.length ? '<dt>Teléfono</dt><dd>' + c.tel.map(function (t) { return esc(t.t); }).join(' / ') + '</dd>' : '') + '</dl>' +
        (abierto ? '<div class="ch-resp"><textarea rows="2" placeholder="Mensaje para el chofer (opcional). Ej.: el cliente abre a las 15, pasá después" data-rn="' + esc(id) + '"></textarea>' +
          '<div><button type="button" class="ch-btn ok" data-rv="' + esc(id) + '">Confirmar re-visita</button><button type="button" class="ch-btn malo" data-nr="' + esc(id) + '">No re-visitar</button></div></div>'
          : (n.respuesta ? '<p class="ch-r">' + esc(n.respondio || '') + ': ' + esc(n.respuesta) + '</p>' : '') + (n.tResp ? '<p class="ch-sub">Respondido ' + hhmm(n.tResp) + '</p>' : '')) + '</li>';
    };
    var activo = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-rn');
    if (activo && pend.some(function (n) { return n.pat + '/' + n.cod === activo; })) return;
    el.innerHTML = (pend.length ? '<ul class="ch-lista">' + pend.map(function (n) { return item(n, true); }).join('') + '</ul>' : '<p class="ch-vacio">No hay visitas no concretadas esperando respuesta.</p>') +
      (resp.length ? '<details class="ch-hechos"><summary>Respondidas o resueltas hoy (' + resp.length + ')</summary><ul class="ch-lista">' + resp.map(function (n) { return item(n, false); }).join('') + '</ul></details>' : '');
    Array.prototype.forEach.call(el.querySelectorAll('[data-rv],[data-nr]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-rv') || b.getAttribute('data-nr'), ok = b.hasAttribute('data-rv');
        var txt = (el.querySelector('[data-rn="' + id + '"]') || {}).value || '';
        b.disabled = true;
        fb.patch('dias/' + DIA + '/noconcretadas/' + id, { estado: ok ? 'revisita' : 'norevisitar', respuesta: txt.trim() || null, respondio: st.perfil.nombre || fb.sesion().usuario, tResp: fb.AHORA, uidResp: fb.sesion().uid })
          .then(null, function (e) { alert('No se pudo guardar la respuesta: ' + e.message); b.disabled = false; });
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
    raiz.innerHTML =
      '<div class="ch-cab"><div><h2 class="ch-tit">App de choferes</h2><p class="ch-sub">Conectado como <b>' + esc(st.perfil.nombre || fb.sesion().usuario) + '</b> (' + esc(st.perfil.rol) + ')' + (st.error ? ' · <span class="ch-err-txt">' + esc(st.error) + '</span>' : '') + '</p></div>' +
      '<div class="ch-acc"><label class="ch-fuente">Entregas del Tablero: <select id="ch-fuente"><option value="app">App de choferes</option><option value="nextbyn">Nextbyn</option></select></label>' +
      '<button type="button" class="ch-btn sec" id="ch-salir">Salir</button></div></div>' +
      '<p class="ch-link">Enlace de la app para los choferes: <a href="' + APP_URL + '" target="_blank" rel="noopener">' + APP_URL.replace('https://', '') + '</a> <button type="button" class="ch-mini" id="ch-copiar">Copiar</button></p>' +
      '<div class="ch-son-fila"><button type="button" class="ch-son" id="ch-son" aria-pressed="true"></button><button type="button" class="ch-son-prueba" id="ch-son-prueba">Probar</button></div>' +
      '<section class="ch-card ch-ancho ch-nc-card" aria-label="Visitas no concretadas"><h3>Visitas no concretadas</h3><p class="ch-sub">El chofer no pudo concretar la visita. Intentá salvar la entrega (por ejemplo, llamando al cliente) y confirmale si vuelve a pasar.</p><div id="ch-nc"></div></section>' +
      '<div class="ch-grid"><div class="ch-col"><section class="ch-card ch-desc-card" aria-label="Pedidos de descuento"><h3>Pedidos de descuento</h3><div id="ch-desc"></div></section>' +
      '<section class="ch-card ch-rech-card" aria-label="Efectuar rechazos"><h3>Efectuar rechazos</h3><p class="ch-sub">Clientes que el chofer marcó como "No se entregó" en la app. Es solo para tu control: el chofer no ve esta sección.</p><div id="ch-rech"></div></section>' +
      '<section class="ch-card ch-com-card" aria-label="Efectuar comodatos"><h3>Efectuar comodatos</h3><p class="ch-sub">Comodatos que el chofer pidió para el cliente desde la app (cantidades en bultos).</p><div id="ch-com"></div></section></div>' +
      '<section class="ch-card" aria-label="Camiones"><h3>Camiones hoy</h3><div id="ch-cams"></div></section></div>' +
      (esModulador() ? '<section class="ch-card ch-ancho" aria-label="Usuarios"><h3>Choferes y moduladores</h3><div id="ch-users"></div></section>' : '');
    document.getElementById('ch-fuente').value = cfg.fuente;
    document.getElementById('ch-fuente').onchange = function (e) { cfg.fuente = e.target.value; guardar(CLAVE, cfg); if (api.alCambiar) api.alCambiar(true); };
    document.getElementById('ch-salir').onclick = function () { cerrar(); fb.salir(); st.perfil = null; st.rutas = null; if (api.alCambiar) api.alCambiar(true); pintar(); };
    document.getElementById('ch-copiar').onclick = function () { try { navigator.clipboard.writeText(APP_URL); this.textContent = 'Copiado'; } catch (e) { /* sin portapapeles */ } };
    pintarNC(); pintarDescuentos(); pintarRechazos(); pintarComodatos(); pintarCamiones(); pintarChoferes(); pintarSonido();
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
    if (/,\d{1,2}$/.test(txt)) txt = txt.replace(/\./g, '').replace(',', '.'); else txt = txt.replace(/,/g, '');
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
  function listaRech() {
    var out = [];
    Object.keys(st.visitas || {}).forEach(function (pat) {
      Object.keys(st.visitas[pat] || {}).forEach(function (cod) {
        var v = st.visitas[pat][cod];
        if (!v || v.estado !== 'modulado') return;
        var r = Object.assign({}, v); r.pat = pat; r.cod = cod;
        out.push(r);
      });
    });
    return out;
  }
  function pendientesRech() { return listaRech().filter(function (r) { return !r.control; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); }); }
  function pintarRechazos() {
    var el = document.getElementById('ch-rech');
    if (!el) return;
    var pend = pendientesRech(), hechos = listaRech().filter(function (r) { return r.control; }).sort(function (a, b) { return (b.control.tLocal || 0) - (a.control.tLocal || 0); });
    var item = function (r, abierto) {
      var c = (st.rutas && st.rutas[r.pat] && st.rutas[r.pat].clientes[r.cod]) || {}, fs = c.facturas || [];
      var tot = fs.reduce(function (a, f) { return a + (+f.importe || 0); }, 0);
      var ses = st.sesiones[r.pat];
      return '<li class="ch-d rech' + (r.control ? ' ' + r.control.estado : '') + '"><div class="ch-d-cab">' + chapa(r.pat) + '<div><b>' + esc(r.cod + ' · ' + (c.nombre || '')) + '</b><span>' + esc(r.usuario && ses && ses.uid === r.uid ? ses.nombre || r.usuario : r.usuario || '') + ' · ' + hhmm(r.tLocal) + '</span></div>' +
        (abierto ? '' : '<span class="ch-pill ' + (r.control.estado === 'completado' ? 'aprobado' : '') + '">' + (r.control.estado === 'completado' ? 'Completado' : 'Ignorado') + '</span>') + '</div>' +
        '<dl><dt>Motivo</dt><dd><b>' + esc(r.motivo || 'Sin motivo') + '</b>' + (r.nota ? ': ' + esc(r.nota) : '') + '</dd>' +
        (fs.length ? '<dt>' + (fs.length > 1 ? 'Facturas' : 'Factura') + '</dt><dd>' + fs.map(function (f) { return esc(f.nro) + ' <span class="ch-sub">' + plata(f.importe) + '</span>'; }).join('<br>') + (fs.length > 1 ? '<br><b>Total ' + plata(tot) + '</b>' : '') + '</dd>' : '') +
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
  function listaCom() {
    var out = [];
    Object.keys(st.com || {}).forEach(function (pat) {
      Object.keys(st.com[pat] || {}).forEach(function (id) {
        var x = Object.assign({}, st.com[pat][id]); x.pat = pat; x.id = id;
        if (x.items) out.push(x);
      });
    });
    return out;
  }
  function pendientesCom() { return listaCom().filter(function (x) { return !x.control; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); }); }
  function pintarComodatos() {
    var el = document.getElementById('ch-com');
    if (!el) return;
    var pend = pendientesCom(), hechos = listaCom().filter(function (x) { return x.control; }).sort(function (a, b) { return (b.control.tLocal || 0) - (a.control.tLocal || 0); });
    var item = function (x, abierto) {
      var c = (st.rutas && st.rutas[x.pat] && st.rutas[x.pat].clientes[x.cliente]) || {};
      return '<li class="ch-d com' + (x.control ? ' ' + x.control.estado : '') + '"><div class="ch-d-cab">' + chapa(x.pat) + '<div><b>' + esc(x.cliente + ' · ' + (x.nombreCliente || c.nombre || '')) + '</b><span>' + esc(x.nombre || x.usuario || '') + ' · ' + hhmm(x.tLocal) + '</span></div>' +
        (abierto ? '' : '<span class="ch-pill ' + (x.control.estado === 'completado' ? 'aprobado' : '') + '">' + (x.control.estado === 'completado' ? 'Completado' : 'Ignorado') + '</span>') + '</div>' +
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
  function chipEspera(d, abierto) {
    var t0 = inicioDesc(d); if (!t0) return '';
    var t1 = abierto ? 0 : +d.tResp || 0;
    if (!abierto && !t1) return '';
    return '<span class="ch-espera" data-t0="' + t0 + '"' + (t1 ? ' data-t1="' + t1 + '"' : '') + ' title="' + (abierto ? 'Esperando respuesta' : 'Tiempo hasta la respuesta') + '">' + (abierto ? '⏱ ' : 'Resp. en ') + '<b></b></span>';
  }
  function tickEspera() {
    var el = document.getElementById('ch-desc'); if (!el) return;
    Array.prototype.forEach.call(el.querySelectorAll('.ch-espera'), function (x) {
      var ms = Math.max(0, (+x.getAttribute('data-t1') || Date.now()) - +x.getAttribute('data-t0')), seg = Math.floor(ms / 1000), m = Math.floor(seg / 60);
      x.querySelector('b').textContent = (m >= 60 ? Math.floor(m / 60) + 'h ' + ('0' + m % 60).slice(-2) : m) + ':' + ('0' + seg % 60).slice(-2);
      x.className = 'ch-espera ' + (ms < 3 * 60e3 ? 'verde' : ms <= 5 * 60e3 ? 'amarillo' : 'rojo');
    });
  }
  setInterval(tickEspera, 1000);
  function pintarDescuentos() {
    var el = document.getElementById('ch-desc');
    if (!el) return;
    var pend = pendientes();
    var resp = Object.keys(st.desc).map(function (k) { var d = st.desc[k]; d.id = k; return d; }).filter(function (d) { return d.estado !== 'pendiente'; }).sort(function (a, b) { return (b.tResp || 0) - (a.tResp || 0); });
    var item = function (d, abierto) {
      return '<li class="ch-d ' + d.estado + '"><div class="ch-d-cab">' + chapa(d.pat) + '<div><b>' + esc(d.cliente + ' · ' + (d.nombreCliente || '')) + '</b><span>' + esc(d.nombre || d.usuario) + ' · ' + (d.dia !== DIA ? d.dia.split('-').reverse().join('/') + ' ' : '') + hhmm(d.tLocal) + '</span></div>' +
        '<div class="ch-d-der">' + chipEspera(d, abierto) + (abierto ? '' : '<span class="ch-pill ' + d.estado + '">' + (d.estado === 'aprobado' ? 'Aprobado' : 'Rechazado') + '</span>') + '</div></div>' +
        '<dl><dt>Factura</dt><dd>' + esc(d.factura) + '</dd>' + (d.items && d.items.length
          ? '<dt>' + (d.items.length > 1 ? 'SKUs' : 'SKU') + '</dt><dd><ul class="ch-items">' + d.items.map(function (x) { return '<li>' + esc(x.sku + (x.desc ? ' - ' + x.desc : '')) + ' — <b>' + esc(x.cantidad) + ' bultos</b></li>'; }).join('') + '</ul>' + (d.items.length > 1 ? '<span class="ch-sub">Total: ' + esc(d.cantidad) + ' bultos</span>' : '') + '</dd>'
          : '<dt>SKU</dt><dd>' + esc(d.sku) + '</dd><dt>Cantidad</dt><dd>' + esc(d.cantidad) + '</dd>') + '<dt>Motivo</dt><dd>' + esc(d.motivo) + (d.detalle ? ': ' + esc(d.detalle) : '') + '</dd>' +
        (!abierto && d.monto != null ? '<dt>A descontar</dt><dd><b>' + plata(d.monto) + '</b></dd>' : '') +
        (!abierto && d.adjunto ? '<dt>Adjunto</dt><dd><button type="button" class="ch-adj-ver" data-ver="' + esc(d.id) + '" data-nom="' + esc(d.adjunto.nombre || '') + '">📎 ' + esc(d.adjunto.nombre || 'PDF') + '</button></dd>' : '') + '</dl>' +
        (abierto ? '<div class="ch-resp"><div class="ch-monto"><label><em>Monto a descontar <b>*</b></em><span><i>$</i><input inputmode="decimal" autocomplete="off" placeholder="0" data-m="' + esc(d.id) + '" value="' + esc(montoSel[d.id] || '') + '"></span></label>' +
          '<label class="ch-adj">Adjuntar PDF (opcional)<input type="file" accept="application/pdf,.pdf" data-f="' + esc(d.id) + '"><span class="ch-adj-nom" data-fn="' + esc(d.id) + '">' + (adjSel[d.id] ? '📎 ' + esc(adjSel[d.id].nombre) + ' <button type="button" class="ch-adj-quitar" data-fq="' + esc(d.id) + '">Quitar</button>' : 'Ningún archivo') + '</span></label></div>' +
          '<textarea rows="2" placeholder="Respuesta para el chofer (opcional)" data-r="' + esc(d.id) + '"></textarea>' +
          '<div><button type="button" class="ch-btn ok" data-ok="' + esc(d.id) + '">Aprobar</button><button type="button" class="ch-btn malo" data-no="' + esc(d.id) + '">Rechazar</button></div></div>'
          : (d.respuesta ? '<p class="ch-r">' + esc(d.respondio || '') + ': ' + esc(d.respuesta) + '</p>' : '') + '<p class="ch-sub">Respondido ' + hhmm(d.tResp) + '</p>') + '</li>';
    };
    // Si hay una respuesta a medio escribir, no se redibuja encima.
    var activo = document.activeElement && document.activeElement.getAttribute && (document.activeElement.getAttribute('data-r') || document.activeElement.getAttribute('data-m'));
    if (activo && pend.some(function (d) { return d.id === activo; })) return;
    el.innerHTML = (pend.length ? '<ul class="ch-lista">' + pend.map(function (d) { return item(d, true); }).join('') + '</ul>' : '<p class="ch-vacio">No hay pedidos esperando respuesta.</p>') +
      (resp.length ? '<details class="ch-hechos"><summary>Respondidos hoy (' + resp.length + ')</summary><ul class="ch-lista">' + resp.map(function (d) { return item(d, false); }).join('') + '</ul></details>' : '');
    tickEspera();
    Array.prototype.forEach.call(el.querySelectorAll('[data-ver]'), function (b) { b.onclick = function () { verAdjunto(b.getAttribute('data-ver'), b.getAttribute('data-nom')); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-m]'), function (i) { i.oninput = function () { montoSel[i.getAttribute('data-m')] = i.value; i.classList.remove('falta'); }; });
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
          return fb.patch('descuentos/' + id, { estado: ok ? 'aprobado' : 'rechazado', monto: monto, adjunto: adj ? { nombre: adj.nombre, tam: adj.tam } : null,
            respuesta: txt.trim() || null, respondio: st.perfil.nombre || fb.sesion().usuario, tResp: fb.AHORA, uidResp: fb.sesion().uid });
        }).then(function () { delete adjSel[id]; delete montoSel[id]; delete st.descViejos[id]; leerViejos(); }, function (e) { alert('No se pudo guardar la respuesta: ' + e.message); b.disabled = false; });
      };
    });
  }
  function pintarCamiones() {
    var el = document.getElementById('ch-cams');
    if (!el) return;
    var rutas = st.rutas || {}, pats = Object.keys(rutas).sort();
    var h = '<p class="ch-sub">' + (publicando ? 'Publicando la hoja de ruta…' : st.pub.dia === DIA ? 'Hoja de ruta publicada a las ' + hhmm(st.pub.at) + ' (' + st.pub.n + ' camiones). Se vuelve a publicar sola cuando cambia Chess.' : 'La hoja de ruta se publica sola cada vez que el Tablero lee Chess.') + '</p>';
    if (!pats.length) h += '<p class="ch-vacio">Todavía no hay hoja de ruta publicada hoy. Tocá <b>Chess</b> o <b>Actualizar todo</b> arriba.</p>';
    else {
      h += '<table class="ch-tabla"><thead><tr><th>Camión</th><th>Chofer en la app</th><th class="n">Visitados</th><th class="n" title="Avisos de próximo cliente enviados por WhatsApp">Avisos WA</th><th>GPS</th></tr></thead><tbody>' + pats.map(function (p) {
        var s = st.sesiones[p], g = st.gps[p], vis = st.visitas[p] || {}, tot = Object.keys(rutas[p].clientes || {}).length;
        var viejo = g && Date.now() - (g.tLocal || g.t) > 10 * 6e4;
        return '<tr><td>' + chapa(p) + '</td><td>' + (s ? esc(s.nombre || s.usuario) + '<span class="ch-sub">' + (s.fin ? 'Cerró ' + hhmm(s.fin) : 'Desde ' + hhmm(s.inicio)) + '</span>' : '<span class="ch-sub">Sin iniciar</span>') + '</td>' +
          '<td class="n">' + Object.keys(vis).length + '/' + tot + '</td><td class="n">' + (s && s.avisos ? Object.keys(s.avisos).length : 0) + '</td><td>' + (g ? '<span class="ch-gps' + (viejo ? ' viejo' : '') + '">' + hace(g.tLocal || g.t) + '</span>' : '<span class="ch-sub">—</span>') + '</td></tr>';
      }).join('') + '</tbody></table>';
    }
    el.innerHTML = h;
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
        '<label>Contraseña<input name="c" required minlength="6"></label><label>Rol<select name="r"><option value="chofer">Chofer</option><option value="modulador">Modulador</option></select></label>' +
        '<button class="ch-btn" type="submit">Crear usuario</button><p class="ch-sub" id="ch-nuevo-msg">El chofer entra a la app con este usuario y contraseña. Para cambiar una contraseña, por ahora se hace desde la consola de Firebase.</p></form>';
      document.getElementById('ch-us-buscar').oninput = function (e) { filtroUs = e.target.value; pintarListaUsuarios(); };
      document.getElementById('ch-f-nuevo').onsubmit = crearUsuario;
    }
    pintarListaUsuarios();
  }
  function recargarUsuarios() { return fb.get('usuarios').then(function (x) { st.usuarios = x || {}; pintarListaUsuarios(); }); }
  function pintarListaUsuarios() {
    var cont = document.getElementById('ch-us-lista');
    if (!cont) return;
    var u = st.usuarios || {}, yo = fb.sesion() && fb.sesion().uid, q = nz(filtroUs);
    var todos = Object.keys(u).map(function (k) { var x = Object.assign({}, u[k]); x.uid = k; return x; });
    var orden = function (a, b) { return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es', { sensitivity: 'base' }); };
    var ver = todos.filter(function (x) { return !q || nz(x.nombre).indexOf(q) >= 0 || nz(x.usuario).indexOf(q) >= 0; });
    var mod = ver.filter(function (x) { return x.rol === 'modulador'; }).sort(orden), cho = ver.filter(function (x) { return x.rol !== 'modulador'; }).sort(orden);
    document.getElementById('ch-us-cuenta').textContent = todos.length + ' usuarios: ' + todos.filter(function (x) { return x.rol === 'modulador'; }).length + ' moduladores y ' + todos.filter(function (x) { return x.rol !== 'modulador'; }).length + ' choferes';
    var fila = function (x) {
      var esYo = x.uid === yo;
      return '<tr><td><b>' + esc(x.nombre) + '</b>' + (esYo ? ' <span class="ch-sub">(vos)</span>' : '') + '</td><td>' + esc(x.usuario) + '</td>' +
        '<td><select data-rol="' + esc(x.uid) + '"' + (esYo ? ' disabled title="No podés cambiar tu propio rol"' : '') + '><option value="chofer"' + (x.rol !== 'modulador' ? ' selected' : '') + '>Chofer</option><option value="modulador"' + (x.rol === 'modulador' ? ' selected' : '') + '>Modulador</option></select></td>' +
        '<td class="ch-sub">' + (x.alta ? new Date(x.alta).toLocaleDateString('es-AR') : '—') + '</td>' +
        '<td>' + (esYo ? '' : '<button type="button" class="ch-us-quitar" data-quitar="' + esc(x.uid) + '" data-nom="' + esc(x.nombre) + '">Quitar acceso</button>') + '</td></tr>';
    };
    var tabla = function (tit, l) {
      return l.length ? '<h4 class="ch-us-tit">' + tit + ' (' + l.length + ')</h4><table class="ch-tabla ch-us-tabla"><thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Alta</th><th></th></tr></thead><tbody>' + l.map(fila).join('') + '</tbody></table>' : '';
    };
    cont.innerHTML = !todos.length ? '<p class="ch-vacio">Cargando…</p>' : !ver.length ? '<p class="ch-vacio">Ningún usuario coincide con "' + esc(filtroUs) + '".</p>' : tabla('Moduladores', mod) + tabla('Choferes', cho);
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
      return fb.put('usuarios/' + c.uid, { nombre: nombre, usuario: LTFirebase.usuarioDe(c.mail), rol: rol, alta: fb.AHORA });
    }).then(function () {
      f.reset();
      msg.textContent = 'Listo: ' + nombre + ' ya puede entrar con el usuario ' + usuario + '.';
      return recargarUsuarios();
    }).catch(function (er) { msg.textContent = er.message; }).then(function () { b.disabled = false; });
  }

  var api = {
    configurado: !!fb,
    activo: function () { return !!(fb && fb.sesion() && st.perfil && cfg.fuente === 'app'); },
    // Con sesión guardada y la app como fuente: el Tablero no lee Nextbyn (aunque el perfil todavía esté cargando).
    modoApp: function () { return !!(fb && cfg.fuente === 'app'); },
    conSesion: function () { return !!(fb && fb.sesion()); },
    listo: function () { return !!(api.activo() && st.rutas); },
    datosNb: datosNb,
    gps: function () { return st.gps; },
    alLeerChess: alLeerChess,
    // El Tablero eligió el día de entrega: hoja de ruta, visitas y GPS de ese día.
    ponerDia: function (d) {
      if (!window.LTFirebase || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      sigueHoy = d === LTFirebase.dia();
      if (d === DIA) return;
      DIA = d; st.rutas = null; st.visitas = {}; st.sesiones = {}; st.gps = {}; st.desc = {}; st.optimo = {}; st.nc = {};
      if (fb && fb.sesion() && st.perfil) escuchar(); else pintar();
      if (api.alCambiar) api.alCambiar();
    },
    dia: function () { return DIA; },
    pendientes: function () { return pendientes().length; },
    pendientesNC: function () { return pendientesNC().length; },
    // Demora estimada de un cliente: { min, fuente: 'manual' | 'historial', n } o null (usar la general).
    demoraCliente: function (cod) {
      var m = st.demMan && st.demMan[cod];
      if (m && +m.min >= 0) return { min: +m.min, fuente: 'manual', por: m.por || '' , n: st.demEst && st.demEst[cod] ? st.demEst[cod].n : 0, hist: st.demEst && st.demEst[cod] ? st.demEst[cod].prom : null };
      var e = st.demEst && st.demEst[cod];
      return e ? { min: e.prom, fuente: 'historial', n: e.n, hist: e.prom } : null;
    },
    demVersion: function () { return demVer; },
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
    abrir: function (el) { raiz = el; pintar(); },
    alCambiar: null,
    alGps: null,
  };
  window.LTChoferes = api;
  conectar();
})();
