/* Visor de reparto · Logística Total
   Para usuarios externos (rol "visor"): ven la misma fila y el mismo detalle que la pestaña Tablero, pero
   solo de los camiones que el modulador les asignó (usuarios/{uid}/patentes). El Tablero del modulador les
   publica ese contenido ya armado en tablero/{día}/{PAT}; las reglas de Firebase solo les dejan leer sus
   camiones. Solo lectura: los botones de gestión del Tablero no se muestran. */
/* global LTFirebase */
(function () {
  'use strict';
  var $app = document.getElementById('app');
  var fb = window.LTFirebase && LTFirebase.crear(window.LT_FIREBASE, { prefijo: 'ldVisor' });
  var HOY = window.LTFirebase ? LTFirebase.dia() : '';
  var SUF = ['', '-REC', '-PEND'];
  var st = { perfil: null, pats: [], d: {}, at: 0, error: '', cargando: true, cerrados: {}, prod: {} };
  var timer = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hhmm(t) { if (!t) return ''; var d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function patBase(p) { return String(p).replace(/-(REC|PEND)$/, ''); }
  function chapa(p) {
    var h = '<span class="chapa"><span>' + esc(patBase(p)) + '</span></span>', t = /-REC$/.test(p) ? 'rec' : /-PEND$/.test(p) ? 'pend' : '';
    return t ? '<span class="chapa-pend">' + h + '<b class="cartel-pend' + (t === 'rec' ? ' rec' : '') + '">' + (t === 'rec' ? 'Recarga' : 'Pendientes') + '</b></span>' : h;
  }

  // ---------- entrada ----------
  function iniciar() {
    if (!fb) return simple('Falta configurar la app', '');
    fb.alVencer = function () { clearTimeout(timer); entrar('La sesión venció. Volvé a entrar.'); };
    if (!fb.sesion()) return entrar();
    perfil();
  }
  function marco(cont) {
    return '<header class="vi-cab"><div class="vi-marca"><span>Logística Total SRL</span><h1>Seguimiento de reparto</h1></div>' + (st.perfil ? '<div class="vi-yo"><span>' + esc(st.perfil.nombre || '') + '</span><button type="button" id="b-salir">Salir</button></div>' : '') + '</header>' + cont;
  }
  function simple(tit, txt, boton) {
    $app.innerHTML = marco('<main class="vi-centro"><h2>' + esc(tit) + '</h2><p>' + esc(txt) + '</p>' + (boton ? '<button type="button" class="vi-btn" id="b-s">' + esc(boton.txt) + '</button>' : '') + '</main>');
    if (boton) document.getElementById('b-s').onclick = boton.fn;
    atarSalir();
  }
  function atarSalir() { var b = document.getElementById('b-salir'); if (b) b.onclick = function () { if (confirm('¿Salís?')) salir(); }; }
  function entrar(msg) {
    st.perfil = null;
    $app.innerHTML = marco('<main class="vi-centro"><form id="f-e" class="vi-form" autocomplete="on"><h2>Entrar</h2><label>Usuario<input name="u" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>' +
      '<label>Contraseña<input name="c" type="password" autocomplete="current-password" required></label><p class="vi-error" id="e-e">' + esc(msg || '') + '</p>' +
      '<button class="vi-btn" type="submit">Entrar</button></form></main>');
    var f = document.getElementById('f-e');
    f.onsubmit = function (ev) {
      ev.preventDefault(); var b = f.querySelector('button'); b.disabled = true; b.textContent = 'Entrando…';
      fb.entrar(f.u.value, f.c.value).then(perfil, function (e) { b.disabled = false; b.textContent = 'Entrar'; document.getElementById('e-e').textContent = e.message; });
    };
  }
  function salir() { clearTimeout(timer); if (mp.mapa) { mp.mapa.remove(); mp.mapa = null; } fb.salir(); entrar(); }
  function perfil() {
    simple('Cargando…', '');
    fb.get('usuarios/' + fb.sesion().uid).then(function (p) {
      if (!p) { fb.salir(); return entrar('Tu usuario no está habilitado.'); }
      st.perfil = p;
      st.pats = (p.patentes || []).map(String).sort();
      if (p.rol !== 'visor' && p.rol !== 'modulador') return simple('Este acceso es para visores', 'Tu usuario es de ' + (p.rol || 'chofer') + '.', { txt: 'Salir', fn: salir });
      if (!st.pats.length) return simple('Sin camiones asignados', 'Todavía no tenés camiones asignados. Avisale a Logística Total.', { txt: 'Salir', fn: salir });
      $app.innerHTML = marco('<nav class="tabs" role="tablist"><a href="#tablero" id="tab-tablero" role="tab">Tablero</a><a href="#mapa" id="tab-mapa" role="tab">Ver en mapa</a><a href="#pagos" id="tab-pagos" role="tab">Control de pagos</a></nav>' +
        '<div id="v-tablero"><p class="vi-estado" id="vi-estado"></p><main id="vi" class="vi"></main></div>' +
        '<section id="v-mapa" class="mapa-vista" hidden></section><section id="v-pagos" class="vi vi-pagos" hidden></section>');
      atarSalir();
      document.getElementById('vi').addEventListener('click', abrirCerrar);
      armarMapa();
      window.addEventListener('hashchange', verPestana);
      verPestana();
      cargar();
    }, function (e) { simple('No se pudo entrar', e.message, { txt: 'Reintentar', fn: perfil }); });
  }

  // ---------- datos: lo que publicó el Tablero para cada camión asignado (cada minuto) ----------
  function cargar() {
    clearTimeout(timer);
    var keys = []; st.pats.forEach(function (p) { SUF.forEach(function (s) { keys.push(p + s); }); });
    Promise.all(keys.map(function (k) { return fb.get('tablero/' + HOY + '/' + k).then(function (x) { return [k, x]; }, function () { return [k, null]; }); })).then(function (l) {
      var d = {}; l.forEach(function (x) { if (x[1] && x[1].html) d[x[0]] = x[1]; });
      st.d = d; st.at = Date.now(); st.error = ''; st.cargando = false; pintar();
    }, function (e) { st.error = navigator.onLine ? e.message : 'Sin conexión: se muestran los últimos datos.'; st.cargando = false; pintar(); })
      .then(function () { timer = setTimeout(cargar, 6e4); });
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && st.perfil && st.pats.length) cargar(); });

  // ---------- pestañas ----------
  function verPestana() {
    var v = location.hash === '#mapa' ? 'mapa' : location.hash === '#pagos' ? 'pagos' : 'tablero';
    ['tablero', 'mapa', 'pagos'].forEach(function (k) {
      var t = document.getElementById('tab-' + k); if (!t) return;
      t.classList.toggle('act', v === k); t.setAttribute('aria-selected', String(v === k));
    });
    var a = document.getElementById('v-tablero'), b = document.getElementById('v-mapa');
    if (!a) return;
    a.hidden = v !== 'tablero'; b.hidden = v !== 'mapa'; document.getElementById('v-pagos').hidden = v !== 'pagos';
    if (v === 'pagos') { if (!cp.dia) cp.dia = HOY; if (!cp.D || cp.D.dia !== cp.dia) cargarCP(); else pintarCP(); }
    if (v === 'mapa') { crearMapa(); dibujarMapa(); setTimeout(function () { if (mp.mapa) mp.mapa.invalidateSize(); }, 0); }
  }

  // ---------- pestaña Tablero: fila y detalle de cada camión (se actualiza el contenido, no se rearma) ----------
  function pintar() {
    pintarTablero();
    if (!document.getElementById('v-mapa').hidden) dibujarMapa();
  }
  function pintarTablero() {
    var el = document.getElementById('vi'), es = document.getElementById('vi-estado'); if (!el) return;
    var keys = Object.keys(st.d).sort(), ult = keys.reduce(function (a, k) { return Math.max(a, +st.d[k].t || 0); }, 0);
    var viejo = ult && Date.now() - ult > 15 * 6e4;
    es.className = 'vi-estado' + (st.error || viejo ? ' malo' : '');
    es.textContent = st.error || (st.cargando ? 'Cargando…' : ult ? (viejo ? 'Los datos no se actualizan desde las ' + hhmm(ult) + '.' : 'Datos de las ' + hhmm(ult) + ' · se actualiza solo cada minuto') + ' · Tocá un camión para abrir o cerrar su detalle, y un cliente para ver su pedido.' : '');
    if (st.cargando) return;
    if (!keys.length) { el.innerHTML = '<p class="vi-vacio">Todavía no hay información de hoy para tus camiones (' + st.pats.map(esc).join(', ') + ').</p>'; return; }
    var sec = el.querySelector('.vi-rutas');
    if (!sec) { el.innerHTML = '<section class="rutas vi-rutas" aria-label="Camiones"><div class="vi-eje"></div></section><p class="vi-vacio chico" id="vi-sin"></p>'; sec = el.querySelector('.vi-rutas'); }
    sec.querySelector('.vi-eje').innerHTML = st.d[keys[0]].eje || '';
    Array.prototype.forEach.call(sec.querySelectorAll('.vi-cam'), function (c) { if (!st.d[c.getAttribute('data-k')]) c.remove(); });
    keys.forEach(function (k) {
      var x = st.d[k], box = sec.querySelector('.vi-cam[data-k="' + k + '"]');
      if (!box) { box = document.createElement('div'); box.className = 'vi-cam'; box.setAttribute('data-k', k); box.innerHTML = '<div class="vi-f"></div><div class="vi-d"></div>'; sec.appendChild(box); }
      var i = x.html.indexOf('<div class="det">'), fila = i >= 0 ? x.html.slice(0, i) : x.html, det = i >= 0 ? x.html.slice(i) : '';
      var cerrado = !!st.cerrados[k];
      box.querySelector('.vi-f').innerHTML = cerrado ? fila.replace('class="fila open"', 'class="fila"') : fila;
      var d = box.querySelector('.vi-d');
      d.hidden = cerrado;
      d.innerHTML = det;
      Array.prototype.forEach.call(d.querySelectorAll('tr.cl'), function (tr) {
        var abierto = !!st.prod[tr.getAttribute('data-cl')], pr = tr.nextElementSibling;
        if (pr && pr.classList.contains('prod')) pr.hidden = !abierto;
        var car = tr.querySelector('.car'); if (car) car.classList.toggle('rot', abierto);
      });
    });
    var sin = st.pats.filter(function (p) { return !st.d[p]; });
    document.getElementById('vi-sin').textContent = sin.length ? 'Sin información hoy: ' + sin.join(', ') : '';
  }
  function abrirCerrar(e) {
    var tr = e.target.closest('tr.cl');
    if (tr) {
      var k = tr.getAttribute('data-cl'), pr = tr.nextElementSibling;
      st.prod[k] = !st.prod[k];
      if (pr && pr.classList.contains('prod')) pr.hidden = !st.prod[k];
      var car = tr.querySelector('.car'); if (car) car.classList.toggle('rot', st.prod[k]);
      return;
    }
    var f = e.target.closest('.fila'); if (!f) return;
    var k2 = f.closest('.vi-cam').getAttribute('data-k');
    st.cerrados[k2] = !st.cerrados[k2];
    pintarTablero();
  }

  // ---------- pestaña Ver en mapa (como la del Tablero, con los camiones asignados) ----------
  var PALETA = ['#1F6FD1', '#2E9E44', '#8E44AD', '#F07F1D', '#0FA3B1', '#8D5524', '#D63384', '#7A8B12', '#3F3D99', '#C49000'];
  var CLAVE_MP = 'ldVisorMapa';
  var mp = { mapa: null, grupo: null, capas: {}, encuadrado: false, abierto: null, cfg: leerCfg() };
  function leerCfg() { try { return Object.assign({ ocultas: {}, filtro: 'todos', recorrido: true }, JSON.parse(localStorage.getItem(CLAVE_MP)) || {}); } catch (e) { return { ocultas: {}, filtro: 'todos', recorrido: true }; } }
  function guardarCfg() { try { localStorage.setItem(CLAVE_MP, JSON.stringify(mp.cfg)); } catch (e) { /* sin almacenamiento */ } }
  function svgCheck() { return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.4l2.9 2.9 6.1-6.6" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'; }
  function svgCruz() { return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>'; }
  function svgCamion() { return '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M2 6h11v9H2zM13 9h4l3 3v3h-7zM6 18.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm11 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"/></svg>'; }
  function armarMapa() {
    document.getElementById('v-mapa').innerHTML =
      '<aside class="mp-lado" aria-label="Camiones en el mapa"><div class="mp-cab"><h2>Ver en mapa</h2><p class="mp-sub" id="mp-sub">Cargando…</p></div>' +
      '<div class="mp-filtro" role="group" aria-label="Qué clientes mostrar"><button type="button" data-f="todos">Todos</button><button type="button" data-f="pend">Pendientes</button><button type="button" data-f="vis">Visitados</button></div>' +
      '<div class="mp-acc"><button type="button" id="mp-todas">Mostrar todas</button><button type="button" id="mp-ninguna">Ocultar todas</button><button type="button" id="mp-encuadrar">Encuadrar</button></div>' +
      '<label class="mp-switch"><input type="checkbox" role="switch" id="mp-rec"><span class="mp-sw2" aria-hidden="true"></span><span>Mostrar recorrido hecho<small>De cliente a cliente, en el orden de la hora de entrega</small></span></label>' +
      '<ul class="mp-rutas" id="mp-rutas"></ul></aside>' +
      '<div class="mp-mapa"><div id="mp-lienzo" role="region" aria-label="Mapa de clientes"></div>' +
      '<details class="mp-ley"' + (window.matchMedia('(max-width: 820px)').matches ? '' : ' open') + '><summary>Referencias</summary>' +
      '<span><i class="mk mk-pend" style="--r:#5B6573"><b>3</b></i>Pendiente (orden de visita)</span>' +
      '<span><i class="mk mk-pend riesgo" style="--r:#5B6573"><b></b></i>En riesgo de llegar fuera de ventana</span>' +
      '<span><i class="mk mk-ok" style="--r:#5B6573">' + svgCheck() + '</i>Entregado</span>' +
      '<span><i class="mk mk-rech" style="--r:#5B6573">' + svgCruz() + '</i>Rechazado</span>' +
      '<span class="mp-ley-rec"><i class="mp-ley-linea"></i>Recorrido hecho</span>' +
      '<span><i class="mp-ley-cam">' + svgCamion() + '</i>Camión en vivo</span>' +
      '<span class="mp-ley-n">El color del marcador es el de la ruta.</span></details></div>';
    var raiz = document.getElementById('v-mapa');
    raiz.querySelector('.mp-filtro').onclick = function (e) { var b = e.target.closest('[data-f]'); if (!b) return; mp.cfg.filtro = b.getAttribute('data-f'); guardarCfg(); dibujarMapa(); };
    document.getElementById('mp-todas').onclick = function () { mp.cfg.ocultas = {}; guardarCfg(); dibujarMapa(); };
    document.getElementById('mp-ninguna').onclick = function () { Object.keys(st.d).forEach(function (k) { mp.cfg.ocultas[k] = 1; }); guardarCfg(); dibujarMapa(); };
    document.getElementById('mp-encuadrar').onclick = function () { encuadrar(); };
    document.getElementById('mp-rec').onchange = function (e) { mp.cfg.recorrido = e.target.checked; guardarCfg(); dibujarMapa(); };
    document.getElementById('mp-rutas').onclick = function (e) {
      var chk = e.target.closest('input[data-pat]');
      if (chk) { var p = chk.getAttribute('data-pat'); if (chk.checked) delete mp.cfg.ocultas[p]; else mp.cfg.ocultas[p] = 1; guardarCfg(); dibujarMapa(); return; }
      var b = e.target.closest('[data-ir]'); if (!b) return;
      var p2 = b.getAttribute('data-ir'); delete mp.cfg.ocultas[p2]; guardarCfg(); dibujarMapa(); encuadrar(p2);
    };
  }
  function crearMapa() {
    if (mp.mapa || !window.L) return;
    mp.mapa = L.map('mp-lienzo', { zoomControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(mp.mapa);
    mp.grupo = L.layerGroup().addTo(mp.mapa);
    mp.mapa.setView([-38.95, -68.06], 11);
  }
  function colores() { var c = {}; Object.keys(st.d).sort().forEach(function (k, i) { c[k] = PALETA[i % PALETA.length]; }); return c; }
  function pasa(c) { return mp.cfg.filtro === 'pend' ? !c.est : mp.cfg.filtro === 'vis' ? !!c.est : true; }
  function icono(c, col) {
    var cls, html, tam, anc;
    if (!c.est) { cls = 'mk mk-pend' + (c.riesgo === 'riesgo' ? ' riesgo' : '') + (c.st === 'vencido' ? ' vencido' : ''); html = '<b>' + (c.pos || '') + '</b>'; tam = [26, 34]; anc = [13, 33]; }
    else if (c.est === 'rechazado') { cls = 'mk mk-rech'; html = svgCruz(); tam = [20, 20]; anc = [10, 10]; }
    else { cls = 'mk mk-ok' + (c.est === 'parcial' ? ' parcial' : ''); html = svgCheck(); tam = [20, 20]; anc = [10, 10]; }
    return L.divIcon({ className: 'mk-envoltura', html: '<i class="' + cls + '" style="--r:' + col + '">' + html + '</i>', iconSize: tam, iconAnchor: anc, popupAnchor: [0, -anc[1] + 2] });
  }
  var TXT = { '': 'Pendiente', entregado: 'Entregado', parcial: 'Entrega parcial', rechazado: 'Rechazado' };
  function globo(k, c, col) {
    var est = c.dev ? (c.est === 'parcial' ? 'Devolución parcial' : 'Devolución') : TXT[c.est] || 'Pendiente';
    var det = c.est ? (c.hora ? (c.est === 'rechazado' ? 'Visitado' : 'Entregado') + ' a las ' + c.hora : '')
      : (c.eta ? 'Llegada estimada ~' + c.eta + (c.pos ? ' (' + c.pos + '.º en la secuencia)' : '') : '') + (c.riesgo === 'riesgo' ? ' · en riesgo de llegar fuera de ventana' : c.st === 'vencido' ? ' · ventana vencida' : '');
    return '<div class="mp-globo"><p class="mp-g-ruta"><i style="background:' + col + '"></i>' + esc(k) + '</p><p class="mp-g-cli">' + (c.cod ? esc(c.cod) + ' · ' : '') + esc(c.nombre) + '</p><p class="mp-g-dom">' + esc(c.dom || '') + '</p>' +
      '<p class="mp-g-est est-' + (c.est || 'pend') + '"><b>' + est + '</b>' + (det ? ' ' + esc(det) : '') + '</p><p class="mp-g-ven">Ventana: ' + esc(c.ventana) + '</p></div>';
  }
  function dibujarMapa() {
    if (!mp.mapa) return;
    var col = colores(), keys = Object.keys(st.d).sort(), cfg = mp.cfg, total = 0, ubic = 0, reabrir = null;
    Array.prototype.forEach.call(document.querySelectorAll('#v-mapa .mp-filtro button'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-f') === cfg.filtro)); });
    document.getElementById('mp-rec').checked = !!cfg.recorrido;
    mp.grupo.clearLayers(); mp.capas = {};
    document.getElementById('mp-rutas').innerHTML = keys.map(function (k) {
      var m = st.d[k].mapa || { clientes: [] }, c0 = col[k], oculta = !!cfg.ocultas[k], g = L.featureGroup();
      var cl = m.clientes || [], hechos = cl.filter(function (c) { return !!c.est; }).length;
      total += cl.length;
      if (cfg.recorrido) {
        var vis = cl.filter(function (c) { return c.est && c.t && c.ll; }).sort(function (a, b) { return a.t - b.t; });
        if (vis.length > 1) g.addLayer(L.polyline(vis.map(function (c) { return c.ll; }), { color: c0, weight: 3.5, opacity: .6 }));
      }
      cl.forEach(function (c) {
        if (!c.ll) return; ubic++;
        if (!pasa(c)) return;
        var clave = k + '|' + (c.cod || c.nombre), mk = L.marker(c.ll, { icon: icono(c, c0), title: c.nombre, riseOnHover: true, zIndexOffset: c.est ? 0 : 500 });
        mk.bindPopup(globo(k, c, c0), { maxWidth: 280 }); mk.on('popupopen', function () { mp.abierto = clave; });
        g.addLayer(mk);
        if (mp.abierto === clave && !oculta) reabrir = mk;
      });
      if (m.camion) {
        var min = Math.round((Date.now() - (m.camion.t || 0)) / 6e4);
        g.addLayer(L.marker([m.camion.lat, m.camion.lng], { zIndexOffset: 1000, keyboard: false,
          icon: L.divIcon({ className: 'mp-cam-env', iconSize: [86, 30], iconAnchor: [43, 30], html: '<span class="mp-cam' + (min > 10 ? ' viejo' : '') + '" style="--r:' + c0 + '">' + svgCamion() + esc(k.replace(/-(REC|PEND)$/, '')) + '</span>' }) })
          .bindTooltip(esc(k) + ' · ubicación ' + (min < 1 ? 'recién' : 'hace ' + min + ' min')));
      }
      mp.capas[k] = g;
      if (!oculta) mp.grupo.addLayer(g);
      var pct = cl.length ? Math.round(hechos / cl.length * 100) : 0;
      return '<li class="' + (oculta ? 'oculta' : '') + '" style="--r:' + c0 + '"><label class="mp-chk"><input type="checkbox" data-pat="' + esc(k) + '"' + (oculta ? '' : ' checked') + '><span class="mp-sw" aria-hidden="true"></span><span class="sr">Mostrar ' + esc(k) + '</span></label>' +
        '<button type="button" class="mp-ruta" data-ir="' + esc(k) + '" title="Acercar el mapa a este camión"><span class="mp-pat">' + esc(k) + '</span><span class="mp-cho"></span>' +
        '<span class="mp-av"><i style="width:' + pct + '%"></i></span><span class="mp-n">' + (cl.length ? hechos + '/' + cl.length : 'sin clientes') + '</span></button></li>';
    }).join('');
    var ult = keys.reduce(function (a, k) { return Math.max(a, +st.d[k].t || 0); }, 0);
    document.getElementById('mp-sub').textContent = keys.length ? ubic + ' de ' + total + ' clientes ubicados' + (ult ? ' · datos de las ' + hhmm(ult) : '') : 'Todavía no hay información de hoy.';
    if (!mp.encuadrado && keys.length) { if (encuadrar()) mp.encuadrado = true; }
    if (reabrir) reabrir.openPopup();
  }
  function encuadrar(solo) {
    var pts = [];
    Object.keys(mp.capas).forEach(function (k) {
      if (solo ? k !== solo : mp.cfg.ocultas[k]) return;
      mp.capas[k].eachLayer(function (l) { if (l.getLatLng) pts.push(l.getLatLng()); });
    });
    if (!pts.length) return false;
    mp.mapa.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 });
    return true;
  }

  // ---------- pestaña Control de pagos (como la del Tablero, solo con sus camiones y sin cambiar nada) ----------
  var MET_PAGO = { efectivo: 'Solo efectivo', transferencia: 'Transferencia', mixto: 'Mixto', cc: 'Cuenta corriente', pendiente: 'Pago pendiente' };
  var EST_VIS = { entregado: 'Entregado', parcial: 'Parcial', modulado: 'No se entregó', no_concretada: 'No concretada' };
  var cp = { dia: '', D: null, leyendo: false, error: '', filtro: '', abiertos: {}, timer: null };
  function plata(n) { return '$ ' + Math.round(+n || 0).toLocaleString('es-AR'); }
  function diaMas(d, n) { var x = d.split('-'), t = new Date(+x[0], +x[1] - 1, +x[2] + n); return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); }
  function cargarCP() {
    clearTimeout(cp.timer);
    var d = cp.dia, keys = []; st.pats.forEach(function (p) { SUF.forEach(function (s2) { keys.push(p + s2); }); });
    cp.leyendo = !cp.D || cp.D.dia !== d; cp.error = ''; if (cp.leyendo) pintarCP();
    var g = function (r) { return fb.get(r).catch(function () { return null; }); };
    Promise.all(keys.map(function (k) {
      var b = 'dias/' + d + '/';
      return Promise.all([g(b + 'rutas/' + k), g(b + 'visitas/' + k), g(b + 'pagos/' + k), g(b + 'sesiones/' + k), g('descVisor/' + d + '/' + k)]).then(function (x) { return { k: k, x: x }; });
    })).then(function (l) {
      if (cp.dia !== d) return;
      var D = { dia: d, rutas: {}, visitas: {}, pagos: {}, sesiones: {}, desc: {} };
      l.forEach(function (y) { if (!y.x[0]) return; D.rutas[y.k] = y.x[0]; D.visitas[y.k] = y.x[1] || {}; D.pagos[y.k] = y.x[2] || {}; D.sesiones[y.k] = y.x[3] || {}; D.desc[y.k] = y.x[4] || {}; });
      cp.D = D;
    }, function (e) { cp.error = e.message; }).then(function () {
      cp.leyendo = false; pintarCP();
      if (cp.dia === HOY) cp.timer = setTimeout(function () { if (!document.getElementById('v-pagos').hidden) cargarCP(); }, 6e4);
    });
  }
  function pagosDeCli(D, pat, cod) {
    var p = D.pagos[pat] || {};
    return Object.keys(p).map(function (k) { return Object.assign({ id: k }, p[k]); }).filter(function (x) { return x && x.cliente === cod; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
  }
  function totalCli(D, pat, c, cod) {
    var fs = c.facturas || [], bruto = !fs.length ? Math.max(0, +c.importe || 0) : fs.reduce(function (a, f) {
      var m = Math.abs(+f.importe || 0), nc = /NOTA\s*(DE\s*)?CR[EÉ]D|N\.?\s*CR[EÉ]D|^N\.?C\.?[\s\-]|CREDITO/i.test(String(f.nro || '')) || +f.importe < 0;
      return a + (nc ? -m : m);
    }, 0);
    return bruto - (+((D.desc[pat] || {})[cod]) || 0);
  }
  function compsDe(x) { return x.comprobantes && x.comprobantes.length ? x.comprobantes : x.comprobante ? [x.comprobante] : []; }
  function verComprobante(id, nombre) {
    var win = window.open('', '_blank');
    fb.get('comprobantes/' + id).then(function (a) {
      if (!a || !a.datos) throw new Error('El comprobante no está (se guardan 14 días, o todavía no llegó del celular).');
      var bin = atob(a.datos), u8 = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      var url = URL.createObjectURL(new Blob([u8], { type: a.tipo || 'application/octet-stream' }));
      if (win) win.location = url; else { var l = document.createElement('a'); l.href = url; l.download = nombre || a.nombre || 'comprobante'; l.click(); }
    }).catch(function (e) { if (win) win.close(); alert('No se pudo abrir el comprobante: ' + e.message); });
  }
  function resumenCam(D, pat) {
    var cl = (D.rutas[pat] || {}).clientes || {}, o = { n: 0, entregados: 0, conPago: 0, sinPago: 0, efectivo: 0, comp: 0, cobrar: 0 };
    Object.keys(cl).filter(function (k) { return !/^BROMA-/.test(k); }).forEach(function (cod) {
      o.n++;
      var v = D.visitas[pat][cod], ent = v && (v.estado === 'entregado' || v.estado === 'parcial'), ps = pagosDeCli(D, pat, cod), ult = ps[ps.length - 1];
      if (ent) { o.entregados++; o.cobrar += totalCli(D, pat, cl[cod], cod); }
      if (ult) { o.conPago++; o.efectivo += +ult.efectivo || 0; o.comp += compsDe(ult).length; } else if (ent) o.sinPago++;
    });
    return o;
  }
  function pintarCP() {
    var el = document.getElementById('v-pagos'); if (!el || el.hidden) return;
    var D = cp.D && cp.D.dia === cp.dia ? cp.D : null, q = cp.filtro.trim().toLowerCase();
    var h = '<div class="nr-cab"><div><h2 class="ch-tit">Control de pagos</h2><p class="ch-sub">Pagos que registran los choferes en la app: método, efectivo entregado y comprobantes de transferencia (se guardan 14 días).</p></div>' +
      '<div class="cp-filtros"><div class="nr-dia"><button type="button" class="ch-mini" data-cpd="-1" aria-label="Día anterior">‹</button><input type="date" id="cp-dia" value="' + esc(cp.dia) + '" max="' + esc(HOY) + '"><button type="button" class="ch-mini" data-cpd="1" aria-label="Día siguiente">›</button>' +
      (cp.dia !== HOY ? '<button type="button" class="ch-mini" data-cphoy>Hoy</button>' : '') + '</div>' +
      '<input type="search" id="cp-buscar" class="cp-buscar" placeholder="Buscar camión, carga, chofer o cliente" value="' + esc(cp.filtro) + '"></div></div>';
    if (cp.error) h += '<div class="err">' + esc(cp.error) + '</div>';
    if (cp.leyendo || !D) { el.innerHTML = h + '<p class="ch-vacio">Leyendo los pagos del ' + esc(cp.dia.split('-').reverse().join('/')) + '…</p>'; atarCP(el); return; }
    var pats = Object.keys(D.rutas).sort(), tot = { entregados: 0, sinPago: 0, efectivo: 0, comp: 0, cobrar: 0, conPago: 0 }, res = {};
    pats.forEach(function (p) { var o = res[p] = resumenCam(D, p); Object.keys(tot).forEach(function (k) { tot[k] += o[k]; }); });
    h += '<div class="kpis nr-kpis"><div class="kpi ' + (tot.sinPago ? 'mal' : 'ok') + '"><span class="kpi-tit">Entregados con pago registrado</span><b class="kpi-val">' + (tot.entregados - tot.sinPago) + ' de ' + tot.entregados + '</b><span class="kpi-det">' + tot.sinPago + ' entregados sin registrar el pago</span></div>' +
      '<div class="kpi sd"><span class="kpi-tit">Efectivo declarado</span><b class="kpi-val">' + plata(tot.efectivo) + '</b><span class="kpi-det">Total a cobrar de lo entregado: ' + plata(tot.cobrar) + '</span></div>' +
      '<div class="kpi sd"><span class="kpi-tit">Comprobantes de transferencia</span><b class="kpi-val">' + tot.comp + '</b><span class="kpi-det">' + tot.conPago + ' clientes con pago registrado</span></div></div>';
    var hay = 0;
    h += pats.map(function (pat) {
      var r = D.rutas[pat], o = res[pat], s = D.sesiones[pat] || {}, chofer = s.nombre || s.usuario || r.chofer || '', cl = r.clientes || {};
      var cods = Object.keys(cl).filter(function (k) { return !/^BROMA-/.test(k); }).sort(function (a, b) { return (cl[a].n || 0) - (cl[b].n || 0); });
      var coinciCam = !q || pat.toLowerCase().indexOf(q) >= 0 || chofer.toLowerCase().indexOf(q) >= 0 || (r.cargas || []).join(' ').indexOf(q) >= 0;
      var coinciCli = q && !coinciCam ? cods.filter(function (cod) { return cod.indexOf(q) >= 0 || String(cl[cod].nombre || '').toLowerCase().indexOf(q) >= 0; }) : null;
      if (coinciCli && !coinciCli.length) return '';
      hay++;
      var filas = (coinciCli || cods).map(function (cod) {
        var c = cl[cod], v = D.visitas[pat] && D.visitas[pat][cod], ps = pagosDeCli(D, pat, cod), ent = v && (v.estado === 'entregado' || v.estado === 'parcial');
        var pagoTxt = ps.length ? ps.map(function (x, i) {
          return '<div class="cp-pago' + (i < ps.length - 1 ? ' viejo' : '') + '"><b>' + esc(MET_PAGO[x.metodo] || x.metodo) + '</b>' + (x.efectivo != null ? ' · efectivo ' + plata(x.efectivo) : '') + (x.aFavor ? ' · <span class="cp-favor">a favor del cliente ' + plata(x.aFavor) + '</span>' : '') +
            (x.transferido ? ' · transferido ' + plata(x.transferido) : '') +
            compsDe(x).map(function (c2, j, l) { return ' <button type="button" class="ch-mini" data-comp="' + esc(c2.id) + '" data-nom="' + esc(c2.nombre || '') + '">' + (/pdf/.test(c2.tipo || '') ? '📄' : '🖼') + ' Ver comprobante' + (l.length > 1 ? ' ' + (j + 1) : '') + (c2.monto ? ' · ' + plata(c2.monto) : '') + '</button>'; }).join('') +
            '<span class="ch-sub"> ' + hhmm(x.tLocal) + (x.nota ? ' · ' + esc(x.nota) : '') + (i < ps.length - 1 ? (x.metodo === 'pendiente' && ps[i + 1].cobroPendiente ? ' · cobrado después' : ps[i + 1].correccion ? ' · monto corregido después' : ' · reemplazado') : '') + '</span>' +
            (x.cobroPendiente ? ' <span class="cp-cobro">✓ cobro del pago pendiente</span>' : '') +
            (x.correccion ? ' <span class="cp-cobro">✎ monto corregido por el chofer' + (x.correccion.antes != null ? ' (antes ' + plata(x.correccion.antes) + ')' : '') + (x.correccion.nota ? ': ' + esc(x.correccion.nota) : '') + '</span>' : '') + '</div>';
        }).join('') : '<span class="ch-sub">' + (ent ? '⚠ Sin registrar' : 'Sin registrar') + '</span>';
        return '<tr class="' + (ent && !ps.length ? 'cp-falta' : '') + '"><td class="n">' + (c.n || '') + '</td><td><b>' + esc(cod) + '</b> ' + esc(c.nombre || '') + (c.pend ? ' <span class="chip-pend">Pendiente' + (typeof c.pend === 'string' ? ' ' + c.pend.split('-').reverse().slice(0, 2).join('/') : '') + '</span>' : '') + '<br><span class="ch-sub">' + esc(c.localidad || '') + '</span></td>' +
          '<td><span class="cp-est ' + esc(v ? v.estado : 'pend') + '">' + esc(v ? EST_VIS[v.estado] || v.estado : 'Pendiente') + '</span></td><td class="n">' + plata(totalCli(D, pat, c, cod)) + '</td><td>' + pagoTxt + '</td></tr>';
      }).join('');
      return '<details class="ch-card cp-cam" data-cam="' + esc(pat) + '"' + (cp.abiertos[pat] || (coinciCli && coinciCli.length) ? ' open' : '') + '><summary>' + chapa(pat) + '<span class="cp-chofer">' + esc(chofer) + (r.cargas && r.cargas.length ? '<small>' + (r.cargas.length > 1 ? 'Cargas ' : 'Carga ') + esc(r.cargas.join(', ')) + '</small>' : '') + '</span>' +
        '<span class="cp-res"><b>' + (o.entregados - o.sinPago) + '/' + o.entregados + '</b> entregados con pago · efectivo <b>' + plata(o.efectivo) + '</b> · ' + o.comp + (o.comp === 1 ? ' comprobante' : ' comprobantes') + (o.sinPago ? ' · <span class="cp-alerta">' + o.sinPago + ' sin registrar</span>' : '') + '</span>' +
        '<button type="button" class="ch-btn sec cp-imp" data-imp="' + esc(pat) + '">🖨 Imprimir planilla</button></summary>' +
        '<div class="ch-scroll"><table class="ch-tabla cp-tabla"><thead><tr><th class="n">#</th><th>Cliente</th><th>Entrega</th><th class="n">A cobrar</th><th>Pago registrado</th></tr></thead><tbody>' + filas + '</tbody></table></div></details>';
    }).join('');
    if (!hay) h += '<div class="ch-card"><p class="ch-vacio">' + (pats.length ? 'Nada coincide con la búsqueda.' : 'Tus camiones no tienen ruta este día.') + '</p></div>';
    var foco = document.activeElement && document.activeElement.id === 'cp-buscar';
    el.innerHTML = h;
    atarCP(el);
    if (foco) { var b2 = document.getElementById('cp-buscar'); b2.focus(); b2.setSelectionRange(b2.value.length, b2.value.length); }
  }
  function atarCP(el) {
    var ir = function (d) { if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > HOY) return; cp.dia = d; cp.abiertos = {}; cargarCP(); };
    var inp = document.getElementById('cp-dia'); if (inp) inp.onchange = function () { ir(inp.value); };
    Array.prototype.forEach.call(el.querySelectorAll('[data-cpd]'), function (b) { b.onclick = function () { ir(diaMas(cp.dia, +b.getAttribute('data-cpd'))); }; });
    var bh = el.querySelector('[data-cphoy]'); if (bh) bh.onclick = function () { ir(HOY); };
    var bq = document.getElementById('cp-buscar'); if (bq) bq.oninput = function () { cp.filtro = bq.value; pintarCP(); };
    Array.prototype.forEach.call(el.querySelectorAll('details[data-cam]'), function (d) { d.ontoggle = function () { cp.abiertos[d.getAttribute('data-cam')] = d.open; }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-comp]'), function (b) { b.onclick = function (e) { e.preventDefault(); verComprobante(b.getAttribute('data-comp'), b.getAttribute('data-nom')); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-imp]'), function (b) { b.onclick = function (e) { e.preventDefault(); e.stopPropagation(); imprimirCaja(cp.D, b.getAttribute('data-imp')); }; });
  }
  // Planilla de caja: la misma que imprime el Tablero.
  function imprimirCaja(D, pat) {
    var r = D.rutas[pat], s = D.sesiones[pat] || {}, chofer = s.nombre || s.usuario || r.chofer || '', cl = r.clientes || {};
    var cods = Object.keys(cl).filter(function (k) { return !/^BROMA-/.test(k); }).sort(function (a, b) { return (cl[a].n || 0) - (cl[b].n || 0); });
    var p0 = function (n) { return n == null || n === '' ? '' : plata(n); };
    var filas = [], ef = 0, trans = [], cc = [], pend = [], sinPago = [], favor = 0, notas = [];
    cods.forEach(function (cod) {
      var c = cl[cod], v = D.visitas[pat] && D.visitas[pat][cod], ps = pagosDeCli(D, pat, cod), x = ps[ps.length - 1];
      var ent = v && (v.estado === 'entregado' || v.estado === 'parcial');
      if (!ent && !x) { // no entregado: va igual al detalle, con su estado (sin visita = Pendiente)
        filas.push('<tr class="noent"><td>' + esc(cod) + '</td><td>' + esc(c.nombre || '') + (c.pend ? ' <small>(pendiente' + (typeof c.pend === 'string' ? ' del ' + c.pend.split('-').reverse().slice(0, 2).join('/') : '') + ')</small>' : '') + '</td><td>' + esc(v ? EST_VIS[v.estado] || v.estado : 'Pendiente') + '</td><td class="n">' + p0(totalCli(D, pat, c, cod)) + '</td><td>—</td><td></td><td></td><td></td></tr>');
        return;
      }
      var cobrar = totalCli(D, pat, c, cod);
      if (!x) sinPago.push(cod + ' ' + (c.nombre || ''));
      else {
        ef += +x.efectivo || 0; favor += +x.aFavor || 0;
        if (x.metodo === 'transferencia' || x.metodo === 'mixto') {
          var cs = compsDe(x).filter(function (c2) { return c2.monto != null; });
          if (cs.length) cs.forEach(function (c2, j) { trans.push({ cod: cod, nombre: c.nombre || '', imp: +c2.monto, det: cs.length > 1 ? 'transferencia ' + (j + 1) + ' de ' + cs.length : '' }); });
          else trans.push({ cod: cod, nombre: c.nombre || '', imp: Math.max(0, cobrar - (+x.efectivo || 0) - (+x.aFavor || 0)), est: true, n: compsDe(x).length });
        }
        if (x.metodo === 'cc') cc.push({ cod: cod, nombre: c.nombre || '', imp: cobrar });
        if (x.metodo === 'pendiente') pend.push({ cod: cod, nombre: c.nombre || '', imp: cobrar });
        if (x.nota) notas.push(cod + ': ' + x.nota);
        if (x.cobroPendiente) notas.push(cod + ': quedó como pago pendiente y se cobró a las ' + hhmm(x.tLocal) + ' (' + (MET_PAGO[x.metodo] || x.metodo).toLowerCase() + ').');
        if (x.correccion) notas.push(cod + ': el chofer corrigió el monto de transferencia a las ' + hhmm(x.tLocal) + (x.correccion.antes != null ? ' (antes ' + plata(x.correccion.antes) + ')' : '') + (x.correccion.nota ? ': ' + x.correccion.nota : '') + '.');
      }
      filas.push('<tr' + (!x ? ' class="falta"' : '') + '><td>' + esc(cod) + '</td><td>' + esc(c.nombre || '') + (c.pend ? ' <small>(pendiente' + (typeof c.pend === 'string' ? ' del ' + c.pend.split('-').reverse().slice(0, 2).join('/') : '') + ')</small>' : '') + '</td><td>' + esc(v ? EST_VIS[v.estado] || v.estado : '') + '</td><td class="n">' + p0(cobrar) + '</td>' +
        '<td>' + (x ? esc(MET_PAGO[x.metodo] || x.metodo) : '<b>SIN REGISTRAR</b>') + '</td><td class="n">' + (x && x.efectivo != null ? p0(x.efectivo) : '') + '</td>' +
        '<td class="n">' + (x && x.transferido ? p0(x.transferido) + (compsDe(x).length > 1 ? '<br><small>' + compsDe(x).length + ' transferencias</small>' : '') : x && compsDe(x).length ? '<small>sin monto</small>' : '') + '</td><td class="n">' + (x && x.aFavor ? p0(x.aFavor) : '') + '</td></tr>');
    });
    var fecha = D.dia.split('-').reverse().join('/');
    var lista = function (tit, l, imp) {
      return '<div class="bloque"><h3>' + tit + '</h3>' + (l.length ? '<table class="lis"><colgroup><col class="cod"><col>' + (imp ? '<col class="imp">' : '') + '</colgroup><thead><tr><th>N° cliente</th><th>Cliente</th>' + (imp ? '<th class="n">' + imp + '</th>' : '') + '</tr></thead>' +
        l.map(function (y) { return '<tr><td>' + esc(y.cod) + '</td><td>' + esc(y.nombre) + (y.det ? ' <small>(' + esc(y.det) + ')</small>' : y.n ? ' <small>(' + y.n + (y.n > 1 ? ' comprobantes' : ' comprobante') + ')</small>' : '') + '</td>' + (imp ? '<td class="n">' + p0(y.imp) + (y.est ? ' *' : '') + '</td>' : '') + '</tr>'; }).join('') +
        (imp && l.length > 1 ? '<tr class="tot-lis"><td colspan="2"><b>Total</b></td><td class="n"><b>' + p0(l.reduce(function (a, y) { return a + (+y.imp || 0); }, 0)) + '</b></td></tr>' : '') + '</table>' : '<p class="nada">—</p>') + '</div>';
    };
    var logo = new URL('../logo-lt.png', location.href).href;
    var html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Caja ' + esc(pat) + ' ' + fecha + '</title><style>' +
      '@page{size:A4 portrait;margin:12mm 12mm 14mm}*{box-sizing:border-box}html,body{margin:0;padding:0}body{font-family:Arial,Helvetica,sans-serif;font-size:8pt;color:#111;width:186mm;max-width:100%;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.cab{display:flex;align-items:center;gap:14px;border:1.5px solid #111;padding:6px 10px}.cab img{height:40px}.cab .t{flex:1;text-align:center}.cab h1{font-size:13pt;margin:0;text-decoration:underline}.cab h2{font-size:10.5pt;margin:2px 0 0;font-weight:normal}.cab .caja{font-weight:bold;font-size:12pt}' +
      '.datos{display:grid;grid-template-columns:2fr 1fr;border:1.5px solid #111;border-top:0}.datos div{padding:6px 12px;border-top:1px solid #111}.datos div:nth-child(-n+2){border-top:0}.datos div:nth-child(odd){border-right:1px solid #111}' +
      'h3{font-size:8.5pt;margin:9px 0 3px;text-transform:uppercase;text-decoration:underline;break-after:avoid}table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}tr{break-inside:avoid}th,td{border:1px solid #111;padding:3px 5px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eee;font-size:7.5pt}td{font-size:7.5pt}td.n,th.n{text-align:right;white-space:nowrap}tr.falta td{background:#fde8e8}tr.noent td{color:#555}small{color:#444}' +
      '.det col.cod{width:15mm}.det col.ent{width:20mm}.det col.imp{width:25mm}.det col.pag{width:24mm}.det col.ef{width:24mm}.det col.tr{width:25mm}.det col.fav{width:18mm}.lis col.cod{width:15mm}.lis col.imp{width:26mm}' +
      '.cols{display:grid;grid-template-columns:1fr 1fr;gap:10px}.nada{margin:2px 0;color:#666}' +
      '.pie{display:grid;grid-template-columns:1.2fr 1fr;gap:10px;margin-top:12px;break-inside:avoid}.obs{border:1.5px solid #111;min-height:100px;padding:6px 8px}.obs b{display:block;margin-bottom:4px}.obs p{margin:2px 0;font-size:9.5pt}' +
      '.tot{border:1.5px solid #111;display:grid;grid-template-columns:1fr 30mm}.tot div{padding:6px 8px;border-top:1px solid #111}.tot div:nth-child(even){text-align:right;white-space:nowrap;font-weight:bold}.tot div:nth-child(-n+2){border-top:0}.tot div:nth-child(odd){font-weight:bold;border-right:1px solid #111}' +
      '.firma{margin-top:44px;border-top:1px solid #111;text-align:center;font-size:9pt;padding-top:3px}.liq{border:1.5px solid #111;margin-top:12px;padding:7px 10px;font-weight:bold}' +
      '.nota{font-size:7.5pt;color:#555;margin-top:6px}@media screen{html{background:#e5e7eb}body{background:#fff;margin:16px auto;padding:12mm;width:210mm;max-width:none;min-height:297mm;box-shadow:0 2px 12px rgba(0,0,0,.2)}}</style></head><body>' +
      '<div class="cab"><img src="' + logo + '" alt=""><div class="t"><h1>DISTRIBUIDORA LOGÍSTICA TOTAL SRL</h1><h2>Patagonia Argentina</h2></div><div class="caja">CAJA</div></div>' +
      '<div class="datos"><div><b>Chofer:</b> ' + esc(chofer) + '</div><div><b>Fecha:</b> ' + fecha + '</div><div><b>Planillas:</b> ' + esc((r.cargas || []).join(', ')) + (r.cargasPend && r.cargasPend.length ? ' · pendientes: ' + esc(r.cargasPend.join(', ')) : '') + '</div><div><b>Patente:</b> ' + esc(patBase(pat)) + (/-PEND$/.test(pat) ? ' (Pendientes)' : /-REC$/.test(pat) ? ' (Recarga)' : '') + '</div></div>' +
      '<h3>Detalle de pago por cliente</h3><table class="det"><colgroup><col class="cod"><col><col class="ent"><col class="imp"><col class="pag"><col class="ef"><col class="tr"><col class="fav"></colgroup><thead><tr><th>N° cliente</th><th>Cliente</th><th>Entrega</th><th class="n">A cobrar</th><th>Pago</th><th class="n">Efectivo</th><th class="n">Transf. declarada</th><th class="n">A favor</th></tr></thead><tbody>' +
      (filas.join('') || '<tr><td colspan="8">Sin clientes.</td></tr>') + '</tbody></table>' +
      lista('Transferencias', trans, 'Importe') + '<div class="cols">' + lista('Cuenta corriente', cc, 'A cobrar') + lista('Pago pendiente', pend, 'A cobrar') + '</div>' +
      (sinPago.length ? '<div class="bloque"><h3>Entregados sin pago registrado</h3><p>' + sinPago.map(esc).join(' · ') + '</p></div>' : '') +
      '<div class="pie"><div class="obs"><b>Observaciones:</b>' + notas.map(function (n) { return '<p>' + esc(n) + '</p>'; }).join('') + '</div>' +
      '<div><div class="tot"><div>TOTAL EFECTIVO<br><small>declarado en la app</small></div><div>' + plata(ef) + '</div>' +
      (trans.length ? '<div>TOTAL TRANSFERENCIAS</div><div>' + plata(trans.reduce(function (a, y) { return a + (+y.imp || 0); }, 0)) + '</div>' : '') + '<div>EFECTIVO RECIBIDO EN CAJA</div><div>&nbsp;</div><div>DIFERENCIA DE MERCADERÍA</div><div>&nbsp;</div><div>DIFERENCIA DE DINERO</div><div>&nbsp;</div>' + (favor ? '<div>DINERO A FAVOR DE CLIENTES</div><div>' + plata(favor) + '</div>' : '') + '</div>' +
      '<div class="firma">FIRMA Y ACLARACIÓN</div><div class="liq">Liquidación:</div></div></div>' +
      '<p class="nota">Importe de cada transferencia: el que cargó el chofer con su comprobante.' + (trans.some(function (y) { return y.est; }) ? ' * Estimado (pago cargado con una versión anterior de la app): a cobrar menos efectivo y dinero a favor.' : '') + ' Impreso desde el seguimiento de reparto el ' + new Date().toLocaleString('es-AR') + '.</p>' +
      '<script>window.onload=function(){setTimeout(function(){window.print();},300);};<\/script></body></html>';
    var w = window.open('', '_blank');
    if (!w) { alert('El navegador bloqueó la ventana para imprimir. Permití las ventanas emergentes para este sitio.'); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }

  iniciar();
})();
