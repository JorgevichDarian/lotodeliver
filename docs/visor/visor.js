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
  function salir() { clearTimeout(timer); Object.keys(mapas).forEach(quitarMapa); fb.salir(); entrar(); }
  function perfil() {
    simple('Cargando…', '');
    fb.get('usuarios/' + fb.sesion().uid).then(function (p) {
      if (!p) { fb.salir(); return entrar('Tu usuario no está habilitado.'); }
      st.perfil = p;
      st.pats = (p.patentes || []).map(String).sort();
      if (p.rol !== 'visor' && p.rol !== 'modulador') return simple('Este acceso es para visores', 'Tu usuario es de ' + (p.rol || 'chofer') + '.', { txt: 'Salir', fn: salir });
      if (!st.pats.length) return simple('Sin camiones asignados', 'Todavía no tenés camiones asignados. Avisale a Logística Total.', { txt: 'Salir', fn: salir });
      $app.innerHTML = marco('<p class="vi-estado" id="vi-estado"></p><main id="vi" class="vi"></main>');
      atarSalir();
      document.getElementById('vi').addEventListener('click', abrirCerrar);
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

  // Cada camión se arma una vez (fila, mapa y detalle) y después solo se actualiza su contenido, así el mapa
  // no pierde el zoom ni se cierran los detalles de pedido que el visor abrió.
  var mapas = {};
  function pintar() {
    var el = document.getElementById('vi'), es = document.getElementById('vi-estado'); if (!el) return;
    var keys = Object.keys(st.d).sort(), ult = keys.reduce(function (a, k) { return Math.max(a, +st.d[k].t || 0); }, 0);
    var viejo = ult && Date.now() - ult > 15 * 6e4;
    es.className = 'vi-estado' + (st.error || viejo ? ' malo' : '');
    es.textContent = st.error || (st.cargando ? 'Cargando…' : ult ? (viejo ? 'Los datos no se actualizan desde las ' + hhmm(ult) + '.' : 'Datos de las ' + hhmm(ult) + ' · se actualiza solo cada minuto') + ' · Tocá un camión para abrir o cerrar su detalle, y un cliente para ver su pedido.' : '');
    if (st.cargando) return;
    if (!keys.length) { Object.keys(mapas).forEach(quitarMapa); el.innerHTML = '<p class="vi-vacio">Todavía no hay información de hoy para tus camiones (' + st.pats.map(esc).join(', ') + ').</p>'; return; }
    var sec = el.querySelector('.vi-rutas');
    if (!sec) { el.innerHTML = '<section class="rutas vi-rutas" aria-label="Camiones"><div class="vi-eje"></div></section><p class="vi-vacio chico" id="vi-sin"></p>'; sec = el.querySelector('.vi-rutas'); }
    sec.querySelector('.vi-eje').innerHTML = st.d[keys[0]].eje || '';
    Array.prototype.forEach.call(sec.querySelectorAll('.vi-cam'), function (c) { if (!st.d[c.getAttribute('data-k')]) { quitarMapa(c.getAttribute('data-k')); c.remove(); } });
    keys.forEach(function (k) {
      var x = st.d[k], box = sec.querySelector('.vi-cam[data-k="' + k + '"]');
      if (!box) { box = document.createElement('div'); box.className = 'vi-cam'; box.setAttribute('data-k', k); box.innerHTML = '<div class="vi-f"></div><div class="vi-cuerpo"><div class="vi-mapa"></div><div class="vi-d"></div></div>'; sec.appendChild(box); }
      var i = x.html.indexOf('<div class="det">'), fila = i >= 0 ? x.html.slice(0, i) : x.html, det = i >= 0 ? x.html.slice(i) : '';
      var cerrado = !!st.cerrados[k];
      box.querySelector('.vi-f').innerHTML = cerrado ? fila.replace('class="fila open"', 'class="fila"') : fila;
      box.querySelector('.vi-cuerpo').hidden = cerrado;
      var d = box.querySelector('.vi-d');
      d.innerHTML = det;
      // Detalle de pedido: se respeta lo que el visor dejó abierto.
      Array.prototype.forEach.call(d.querySelectorAll('tr.cl'), function (tr) {
        var abierto = !!st.prod[tr.getAttribute('data-cl')], pr = tr.nextElementSibling;
        if (pr && pr.classList.contains('prod')) pr.hidden = !abierto;
        var car = tr.querySelector('.car'); if (car) car.classList.toggle('rot', abierto);
      });
      if (!cerrado) dibujarMapa(k, box.querySelector('.vi-mapa'), x.mapa);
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
    var box = f.closest('.vi-cam'), k2 = box.getAttribute('data-k');
    st.cerrados[k2] = !st.cerrados[k2];
    pintar();
  }

  // ---------- mapa del camión: clientes como en "Ver en mapa" y el camión en vivo ----------
  var COL = '#1F6FD1';
  function svgCheck() { return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.4l2.9 2.9 6.1-6.6" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'; }
  function svgCruz() { return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>'; }
  function icono(c) {
    var cls, html, tam, anc;
    if (!c.est) { cls = 'mk mk-pend' + (c.riesgo === 'riesgo' ? ' riesgo' : '') + (c.st === 'vencido' ? ' vencido' : ''); html = '<b>' + (c.pos || '') + '</b>'; tam = [26, 34]; anc = [13, 33]; }
    else if (c.est === 'rechazado') { cls = 'mk mk-rech'; html = svgCruz(); tam = [20, 20]; anc = [10, 10]; }
    else { cls = 'mk mk-ok' + (c.est === 'parcial' ? ' parcial' : ''); html = svgCheck(); tam = [20, 20]; anc = [10, 10]; }
    return L.divIcon({ className: 'mk-envoltura', html: '<i class="' + cls + '" style="--r:' + COL + '">' + html + '</i>', iconSize: tam, iconAnchor: anc, popupAnchor: [0, -anc[1] + 2] });
  }
  var TXT = { '': 'Pendiente', entregado: 'Entregado', parcial: 'Entrega parcial', rechazado: 'Rechazado' };
  function globo(c) {
    var est = c.dev ? (c.est === 'parcial' ? 'Devolución parcial' : 'Devolución') : TXT[c.est] || 'Pendiente';
    var det = c.est ? (c.hora ? (c.est === 'rechazado' ? 'Visitado' : 'Entregado') + ' a las ' + c.hora : '')
      : (c.eta ? 'Llegada estimada ~' + c.eta + (c.pos ? ' (' + c.pos + '.º en la secuencia)' : '') : '') + (c.riesgo === 'riesgo' ? ' · en riesgo de llegar fuera de ventana' : c.st === 'vencido' ? ' · ventana vencida' : '');
    return '<div class="mp-globo"><p class="mp-g-cli">' + (c.cod ? esc(c.cod) + ' · ' : '') + esc(c.nombre) + '</p><p class="mp-g-dom">' + esc(c.dom || '') + '</p>' +
      '<p class="mp-g-est est-' + (c.est || 'pend') + '"><b>' + est + '</b>' + (det ? ' ' + esc(det) : '') + '</p><p class="mp-g-ven">Ventana: ' + esc(c.ventana) + '</p></div>';
  }
  function quitarMapa(k) { if (mapas[k]) { mapas[k].mapa.remove(); delete mapas[k]; } }
  function dibujarMapa(k, el, m) {
    if (!window.L) return;
    if (!m || (!m.clientes.length && !m.camion)) { el.hidden = true; return; }
    el.hidden = false;
    var x = mapas[k];
    if (x && x.el !== el) { quitarMapa(k); x = null; }
    if (!x) {
      var mapa = L.map(el, { scrollWheelZoom: false });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(mapa);
      x = mapas[k] = { mapa: mapa, el: el, capa: L.layerGroup().addTo(mapa), encuadrado: false };
    }
    x.capa.clearLayers();
    var pts = [];
    // Recorrido hecho: de cliente visitado a cliente visitado, en el orden de la hora de visita.
    var vis = m.clientes.filter(function (c) { return c.est && c.t; }).sort(function (a, b) { return a.t - b.t; });
    if (vis.length > 1) L.polyline(vis.map(function (c) { return c.ll; }), { color: COL, weight: 3, opacity: .55 }).addTo(x.capa);
    m.clientes.forEach(function (c) {
      L.marker(c.ll, { icon: icono(c), title: c.nombre, zIndexOffset: c.est ? 0 : 500 }).bindPopup(globo(c), { maxWidth: 280 }).addTo(x.capa);
      pts.push(c.ll);
    });
    if (m.camion) {
      L.marker([m.camion.lat, m.camion.lng], { icon: L.divIcon({ className: 'vi-camion', html: '🚚', iconSize: [30, 30], iconAnchor: [15, 15] }), zIndexOffset: 1000 })
        .bindTooltip('Camión' + (m.camion.t ? ' · ' + hhmm(m.camion.t) : '')).addTo(x.capa);
      pts.push([m.camion.lat, m.camion.lng]);
    }
    if (!x.encuadrado && pts.length) { x.mapa.fitBounds(pts, { padding: [28, 28], maxZoom: 15 }); x.encuadrado = true; }
    setTimeout(function () { x.mapa.invalidateSize(); }, 0);
  }

  iniciar();
})();
