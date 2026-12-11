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
      $app.innerHTML = marco('<nav class="tabs" role="tablist"><a href="#tablero" id="tab-tablero" role="tab">Tablero</a><a href="#mapa" id="tab-mapa" role="tab">Ver en mapa</a></nav>' +
        '<div id="v-tablero"><p class="vi-estado" id="vi-estado"></p><main id="vi" class="vi"></main></div>' +
        '<section id="v-mapa" class="mapa-vista" hidden></section>');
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
    var v = location.hash === '#mapa' ? 'mapa' : 'tablero';
    ['tablero', 'mapa'].forEach(function (k) {
      var t = document.getElementById('tab-' + k); if (!t) return;
      t.classList.toggle('act', v === k); t.setAttribute('aria-selected', String(v === k));
    });
    var a = document.getElementById('v-tablero'), b = document.getElementById('v-mapa');
    if (!a) return;
    a.hidden = v !== 'tablero'; b.hidden = v !== 'mapa';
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

  iniciar();
})();
