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
  var st = { perfil: null, pats: [], d: {}, at: 0, error: '', cargando: true, cerrados: {} };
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
  function salir() { clearTimeout(timer); fb.salir(); entrar(); }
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
      document.getElementById('vi').addEventListener('click', function (e) {
        var f = e.target.closest('.fila'); if (!f) return;
        var p = f.getAttribute('data-p'); st.cerrados[p] = !st.cerrados[p]; pintar();
      });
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

  function pintar() {
    var el = document.getElementById('vi'), es = document.getElementById('vi-estado'); if (!el) return;
    var keys = Object.keys(st.d).sort(), ult = keys.reduce(function (a, k) { return Math.max(a, +st.d[k].t || 0); }, 0);
    var viejo = ult && Date.now() - ult > 15 * 6e4;
    es.className = 'vi-estado' + (st.error || viejo ? ' malo' : '');
    es.textContent = st.error || (st.cargando ? 'Cargando…' : ult ? (viejo ? 'Los datos no se actualizan desde las ' + hhmm(ult) + '.' : 'Datos de las ' + hhmm(ult) + ' · se actualiza solo cada minuto') + ' · Tocá un camión para abrir o cerrar su detalle.' : '');
    if (st.cargando) { el.innerHTML = ''; return; }
    if (!keys.length) { el.innerHTML = '<p class="vi-vacio">Todavía no hay información de hoy para tus camiones (' + st.pats.map(esc).join(', ') + ').</p>'; return; }
    var y = window.scrollY;
    el.innerHTML = '<section class="rutas vi-rutas" aria-label="Camiones">' + keys.map(function (k, i) {
      var x = st.d[k], h = x.html;
      if (st.cerrados[k]) h = h.replace(/<div class="det">[\s\S]*$/, '').replace('class="fila open"', 'class="fila"');
      return (i === 0 || st.d[keys[i - 1]].eje !== x.eje ? x.eje : '') + h;
    }).join('') + '</section>' +
      (st.pats.filter(function (p) { return !st.d[p]; }).length ? '<p class="vi-vacio chico">Sin información hoy: ' + st.pats.filter(function (p) { return !st.d[p]; }).map(esc).join(', ') + '</p>' : '');
    window.scrollTo(0, y);
  }

  iniciar();
})();
