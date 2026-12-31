/* App de choferes · Logística Total
   El chofer entra con su usuario, elige su camión y carga cada visita (entregado, entrega parcial
   o no entregado con el motivo: la "modulación"), pide descuentos y manda su ubicación por GPS.
   Los datos van a Firebase y el Tablero de ruta los ve en vivo. La hoja de ruta del día (clientes,
   facturas y SKU) la publica el Tablero desde Chess. */
/* global LTFirebase, L */
(function () {
  'use strict';
  var $app = document.getElementById('app'), $hoja = document.getElementById('hoja'), $aviso = document.getElementById('aviso');
  var fb = window.LTFirebase && LTFirebase.crear(window.LT_FIREBASE, { prefijo: 'ldApp' });
  // Día de entrega: por defecto hoy; el chofer puede elegir otro en la pantalla de camiones.
  var HOY = window.LTFirebase ? LTFirebase.dia() : '', DIA = HOY;
  function fechaCorta(d) { var x = String(d).split('-'); return x[2] + '/' + x[1]; }
  function delDia() { return DIA === HOY ? 'de hoy' : 'del ' + fechaCorta(DIA); }

  var MOTIVOS_NO = ['Cerrado', 'Sin dinero', 'Rechaza la mercadería', 'No hizo pedido', 'No se encontró la dirección', 'Otro'];
  var ARTS_COMODATO = ['Pallet CHEP', 'Chapadur', 'Cajones Azules/Rojos', 'Botellas Andes (por docena)', 'Botellas Quilmes (por docena)', 'Cajones Stella', 'Botellas Stella (por docena)', 'Barril 20 lts', 'Barril 50 lts'];
  var MOTIVOS_DESC = ['No estaba en la carga - Informado', 'No estaba en la carga - NO Informado', 'Producto roto', 'Producto vencido', 'Producto no pedido por el cliente', 'Devolución'];
  var TXT_EST = { entregado: 'Entregado', parcial: 'Entrega parcial', modulado: 'No entregado', control: 'Control hecho' };

  var st = {
    perfil: null, pat: null, rutas: null, sesiones: {}, visitas: {}, local: {}, descuentos: {}, nc: {},
    vista: 'clientes', filtro: 'pend', gps: { estado: 'apagado' }, pantalla: true,
    opt: null, verOpt: true, calculando: false,
  };
  var oyentes = [], oyentesRuta = [];

  // ---------- actualización automática ----------
  // Si el celular quedó con la app abierta desde antes de una actualización, sigue corriendo la versión
  // vieja. Cada 5 minutos (y al volver a la app) se fija si hay una nueva y recarga sola cuando no hay
  // nada a medio cargar; si hay una ficha abierta, muestra un aviso para actualizar.
  var VER_APP = ((document.currentScript && /[?&]v=([^&]+)/.exec(document.currentScript.src)) || [])[1] || '';
  var verAvisada = false, verSesion = '';
  function revisarVersion() {
    if (!VER_APP || !window.fetch || navigator.onLine === false) return;
    fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (j && j.v && j.v !== VER_APP) {
        // Para no recargar en bucle si GitHub todavía sirve archivos viejos: una vez cada 10 min por versión.
        var ult = null; try { ult = JSON.parse(sessionStorage.getItem('ldAppRecarga') || 'null'); } catch (e) { /* nada */ }
        if (ult && ult.v === j.v && Date.now() - ult.t < 10 * 6e4) return;
        if ($hoja.hidden) { try { sessionStorage.setItem('ldAppRecarga', JSON.stringify({ v: j.v, t: Date.now() })); } catch (e) { /* nada */ } location.reload(); return; }
        if (!verAvisada) {
          verAvisada = true;
          var b = document.createElement('button'); b.type = 'button'; b.className = 'aviso-version'; b.textContent = 'Hay una versión nueva de la app. Tocá acá para actualizar.';
          b.onclick = function () { location.reload(); };
          document.body.appendChild(b);
        }
      }
    }, function () { /* sin señal: se prueba después */ });
    // La versión que usa cada camión queda en su sesión (el Tablero avisa si alguno tiene una vieja).
    if (st.pat && fb && fb.sesion() && verSesion !== DIA + st.pat) { verSesion = DIA + st.pat; fb.encolar('patch', 'dias/' + DIA + '/sesiones/' + st.pat, { ver: VER_APP }); }
  }
  setTimeout(revisarVersion, 4000);
  setInterval(revisarVersion, 5 * 6e4);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) revisarVersion(); });
  var mapa = null, capaCli = null, yo = null, encuadrado = false;
  var watchId = null, ultGps = null, ultTraza = null, wake = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hhmm(t) { if (!t) return ''; var d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function leer(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function guardar(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } }
  function avisar(txt, malo) {
    $aviso.textContent = txt; $aviso.className = 'aviso' + (malo ? ' malo' : ''); $aviso.hidden = false;
    clearTimeout(avisar.t); avisar.t = setTimeout(function () { $aviso.hidden = true; }, malo ? 6000 : 3000);
  }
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
  function metros(a, b) {
    var R = 6371000, x = (b[1] - a[1]) * Math.PI / 180 * Math.cos((a[0] + b[0]) / 2 * Math.PI / 180), y = (b[0] - a[0]) * Math.PI / 180;
    return Math.sqrt(x * x + y * y) * R;
  }

  // ---------- arranque ----------
  function iniciar() {
    if (!fb) return pantallaSimple('Falta configurar la app', 'Todavía no se cargaron los datos del proyecto de Firebase. Avisale al modulador.');
    fb.alVencer = function () { cerrarTodo(); pantallaEntrar('La sesión venció. Volvé a entrar.'); };
    fb.alCambiarCola = function () { pintarEstado(); };
    fb.alDescartar = function () { avisar('Un dato no se pudo guardar (sin permiso). Avisale al modulador.', true); };
    if (!fb.sesion()) return pantallaEntrar();
    cargarPerfil();
  }
  function cerrarTodo() {
    clearTimeout(timerDia);
    oyentes.concat(oyentesRuta).forEach(function (o) { o.cerrar(); });
    oyentes = []; oyentesRuta = [];
    pararGps();
    if (mapa) { mapa.remove(); mapa = null; }
  }
  function pantallaSimple(tit, txt, boton) {
    $app.innerHTML = '<main class="centro"><img class="logo" src="icono-192.png" alt=""><h1>' + esc(tit) + '</h1><p>' + esc(txt) + '</p>' +
      (boton ? '<button type="button" class="btn prim" id="b-simple">' + esc(boton.txt) + '</button>' : '') + '</main>';
    if (boton) document.getElementById('b-simple').onclick = boton.fn;
  }

  // ---------- entrar ----------
  function pantallaEntrar(msg) {
    $app.innerHTML = '<main class="centro entrar">' +
      '<img class="logo" src="icono-192.png" alt="">' +
      '<p class="marca">Logística Total SRL</p><h1>LoToDeliver</h1><p class="sub-marca">App de choferes</p>' +
      '<form id="f-entrar" autocomplete="on">' +
      '<label>Usuario<input name="u" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>' +
      '<label>Contraseña<input name="c" type="password" autocomplete="current-password" required></label>' +
      '<p class="error" id="e-entrar">' + esc(msg || '') + '</p>' +
      '<button class="btn prim grande" type="submit">Entrar</button></form>' +
      '<p class="pie">Si no tenés usuario, pedíselo al modulador.</p></main>';
    var f = document.getElementById('f-entrar');
    f.onsubmit = function (ev) {
      ev.preventDefault();
      var b = f.querySelector('button');
      b.disabled = true; b.textContent = 'Entrando…';
      fb.entrar(f.u.value, f.c.value).then(cargarPerfil, function (e) {
        b.disabled = false; b.textContent = 'Entrar';
        document.getElementById('e-entrar').textContent = navigator.onLine ? e.message : 'Sin conexión. Para entrar hace falta señal.';
      });
    };
  }
  function cargarPerfil() {
    pantallaSimple('Cargando…', '');
    fb.get('usuarios/' + fb.sesion().uid).then(function (p) {
      if (!p) { fb.salir(); return pantallaEntrar('Tu usuario todavía no está habilitado. Avisale al modulador.'); }
      if (p.rol === 'vendedor') return pantallaVendedor();
      if (p.rol === 'visor') { $app.innerHTML = '<main class="centro"><img class="logo" src="icono-192.png" alt=""><h1>Esta app es para choferes</h1><p>Tu usuario es para seguir el reparto.</p><a class="btn prim grande" href="../visor/">Abrir el seguimiento de reparto</a></main>'; return; }
      st.perfil = p;
      guardar('ldAppPerfil', p);
      continuar();
    }, function (e) {
      var p = leer('ldAppPerfil', null); // sin señal: se usa el perfil guardado
      if (p && !navigator.onLine) { st.perfil = p; return continuar(); }
      pantallaSimple('No se pudo entrar', e.message, { txt: 'Reintentar', fn: cargarPerfil });
    });
  }
  // Un vendedor no carga entregas: se lo manda a su app.
  function pantallaVendedor() {
    $app.innerHTML = '<main class="centro"><img class="logo" src="icono-192.png" alt=""><h1>Esta app es para choferes</h1><p>Tu usuario es de vendedor. Para consultar pedidos y avisar a los clientes usá la app de vendedores.</p>' +
      '<a class="btn prim grande" href="../vendedores/">Abrir la app de vendedores</a><button type="button" class="btn sec ancho" id="b-salir-v">Salir</button></main>';
    document.getElementById('b-salir-v').onclick = function () { fb.salir(); pantallaEntrar(); };
  }
  function continuar() {
    var g = leer('ldAppCamion', null);
    HOY = LTFirebase.dia();
    if (g && g.uid === fb.sesion().uid && (g.en || g.dia) === HOY && g.dia <= HOY) { st.pat = g.pat; DIA = g.dia; }
    else {
      // Quedó abierta una jornada de otro día en este celular: se cierra a las 23:59 de ese día.
      if (g && g.uid === fb.sesion().uid && g.pat) {
        var ruta0 = 'dias/' + g.dia + '/sesiones/' + g.pat;
        fb.get(ruta0).then(function (s0) {
          var p0 = g.dia.split('-'), lim0 = finDelDia(Math.max(+(s0 && (s0.abierta || s0.inicio)) || 0, new Date(+p0[0], +p0[1] - 1, +p0[2]).getTime()));
          if (s0 && !s0.fin && s0.uid === g.uid && Date.now() >= lim0) fb.encolar('patch', ruta0, { fin: lim0, checkin: null, cierreAuto: true });
        }, function () { /* sin conexión: lo cierra el Tablero */ });
        guardar('ldAppCamion', null);
      }
      DIA = HOY;
    }
    escucharDia();
    if (st.pat) pantallaRuta(); else pantallaCamion();
  }
  // En vivo: los descuentos del día (para ver las respuestas al instante). La hoja de ruta y quién
  // tiene cada camión cambian poco: se consultan cada tanto (así el celular usa pocas conexiones y datos).
  var timerDia = null;
  function escucharDia() {
    oyentes.forEach(function (o) { o.cerrar(); });
    oyentes = [
      fb.escuchar('descuentos', function (v) { st.descuentos = v || {}; if (st.pat) { if (st.vista === 'desc') marcarVistos(); pintarDescuentos(); pintarNav(); pintarClientes(); } }, errorOyente, '&orderBy=' + encodeURIComponent('"dia"') + '&equalTo=' + encodeURIComponent('"' + DIA + '"')),
    ];
    consultarDia();
  }
  function consultarDia() {
    clearTimeout(timerDia);
    var conPat = st.pat;
    Promise.all([fb.get('dias/' + DIA + '/rutas' + (conPat ? '/' + conPat : '')), conPat ? Promise.resolve(st.sesiones) : fb.get('dias/' + DIA + '/sesiones'),
      conPat ? fb.get('dias/' + DIA + '/avisosVend/' + conPat).catch(function () { return null; }) : null]).then(function (x) {
      if (conPat !== st.pat) return;
      if (conPat && x[2]) sumarAvisosVend(x[2]);
      if (conPat) { st.rutas = st.rutas || {}; if (x[0]) st.rutas[conPat] = x[0]; else delete st.rutas[conPat]; } else st.rutas = x[0] || {};
      st.sesiones = x[1] || {};
      if (!st.pat) pantallaCamion(); else { pintarTodo(); revisarBorr(); }
    }, function (e) { if (navigator.onLine) errorOyente(e); }).then(function () {
      timerDia = setTimeout(consultarDia, st.pat ? 120000 : 20000);
    });
  }
  function errorOyente(e) { avisar(e.message, true); }

  // ---------- elegir camión ----------
  function pantallaCamion() {
    if (st.pat) return;
    var rutas = st.rutas, nombre = st.perfil ? st.perfil.nombre : '';
    var h = '<header class="barra"><div><p class="hola">Hola, ' + esc(nombre || fb.sesion().usuario) + '</p><h1>¿Qué camión manejás' + (DIA === HOY ? ' hoy' : '') + '?</h1></div>' +
      '<button type="button" class="icono-btn" id="b-salir" aria-label="Salir">Salir</button></header>' +
      '<div class="elegir-dia"><label for="f-dia">Día de entrega</label><input type="date" id="f-dia" value="' + esc(DIA) + '">' +
      (DIA !== HOY ? '<button type="button" class="btn sec" id="b-hoy">Hoy</button>' : '') + '</div>' +
      (motivoNoLevantar() ? '<p class="aviso-dia bloqueo">' + esc(motivoNoLevantar()) + '</p>' : '') +
      '<main class="lista-camiones">';
    if (rutas === null) h += '<p class="vacio">Buscando la hoja de ruta ' + delDia() + '…</p>';
    else if (!Object.keys(rutas).length) h += '<p class="vacio">' + (DIA === HOY ? 'Todavía no se cargó la hoja de ruta de hoy. Avisale al modulador; esta pantalla se actualiza sola.' : 'No hay hoja de ruta publicada para el ' + fechaCorta(DIA) + '.') + '</p>';
    else {
      Object.keys(rutas).sort().forEach(function (pat) {
        var r = rutas[pat], s = st.sesiones[pat], n = Object.keys(r.clientes || {}).length;
        var otro = s && !s.fin && s.uid !== fb.sesion().uid;
        h += '<button type="button" class="camion' + (motivoNoLevantar() && !(s && !s.fin && s.uid === fb.sesion().uid && DIA === HOY) ? ' bloq' : '') + '" data-pat="' + esc(pat) + '">' + chapa(pat) +
          '<span class="cam-dato">' + (esRec(pat) ? '<span class="cam-rec">' + n + ' cliente' + (n === 1 ? '' : 's') + ' de recarga</span>' : '') + (esPend(pat) ? '<span class="cam-pend">' + n + ' cliente' + (n === 1 ? '' : 's') + ' sin visita' + (r.pendientes && r.pendientes.dias && r.pendientes.dias.length ? ' del ' + r.pendientes.dias.map(fechaCorta).join(', ') : '') + '</span>' : '') + (r.chofer ? '<span>Chess: ' + esc(r.chofer) + '</span>' : '') +
          (otro ? '<span class="en-uso">En uso por ' + esc(s.nombre || s.usuario) + ' desde las ' + hhmm(s.inicio) + '</span>' : s && s.fin ? '<span class="en-uso">Jornada cerrada a las ' + hhmm(s.fin) + '</span>' : '') +
          '</span></button>';
      });
    }
    var ult = leer('ldAppUltimoResumen', null);
    if (ult && ult.dia === DIA) h += '<button type="button" class="btn sec ancho" id="b-resumen">Ver resumen de la jornada de ' + esc(ult.pat) + '</button>';
    $app.innerHTML = h + '</main>';
    document.getElementById('b-salir').onclick = salir;
    if (document.getElementById('b-resumen')) document.getElementById('b-resumen').onclick = function () { verResumen(leer('ldAppUltimoResumen', null)); };
    document.getElementById('f-dia').onchange = function (e) { diaElegido = LTFirebase.dia(); cambiarDia(e.target.value || LTFirebase.dia()); };
    if (document.getElementById('b-hoy')) document.getElementById('b-hoy').onclick = function () { diaElegido = ''; cambiarDia(LTFirebase.dia()); };
    Array.prototype.forEach.call($app.querySelectorAll('.camion'), function (b) {
      b.onclick = function () { elegirCamion(b.getAttribute('data-pat')); };
    });
  }
  // Al elegir camión, el día es siempre hoy: si la app quedó abierta desde ayer, o se cerró la jornada
  // de otro día, vuelve sola a hoy. Si el chofer eligió otro día a mano, se respeta solo durante ese día.
  var diaElegido = '';
  function volverAHoy() {
    var h = LTFirebase.dia();
    if (st.pat || !fb || !fb.sesion() || !st.perfil) return;
    if (diaElegido === h) return;
    diaElegido = '';
    if (DIA !== h) cambiarDia(h); else if (HOY !== h) { HOY = h; pantallaCamion(); }
  }
  setInterval(volverAHoy, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) volverAHoy(); });
  function cambiarDia(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    HOY = LTFirebase.dia();
    if (d === DIA) return pantallaCamion();
    DIA = d; st.rutas = null; st.sesiones = {}; st.descuentos = {};
    pantallaCamion();
    escucharDia();
  }
  // Horario para levantar ruta: las del día de 05:00 a 23:59 (y las de días anteriores); nunca las de días siguientes.
  // Toda jornada abierta se cierra sola a las 23:59 del día en que se abrió.
  function finDelDia(t) { var d = new Date(t); d.setHours(23, 59, 0, 0); return d.getTime(); }
  function limiteSesion(s) {
    var p = DIA.split('-'), inicioDia = new Date(+p[0], +p[1] - 1, +p[2]).getTime();
    return finDelDia(Math.max(+(s && (s.abierta || s.inicio)) || 0, abiertoEn || 0, inicioDia));
  }
  function revisarCierreAuto() {
    if (!st.pat) return;
    var s = st.sesiones[st.pat] || {}, lim = limiteSesion(s);
    if (Date.now() < lim) return;
    var pat = st.pat;
    fb.encolar('patch', 'dias/' + DIA + '/sesiones/' + pat, { fin: lim, checkin: null, cierreAuto: true });
    try { var res = resumenJornada(); res.t = lim; guardar('ldAppUltimoResumen', res); } catch (e) { /* sin resumen */ }
    dejarCamion();
    avisar('La jornada de ' + pat + ' se cerró automáticamente a las 23:59.', true);
  }
  setInterval(revisarCierreAuto, 30000);
  var HORA_APERTURA = 5;
  function motivoNoLevantar() {
    HOY = LTFirebase.dia();
    if (DIA > HOY) return 'Las rutas del ' + fechaCorta(DIA) + ' todavía no se pueden levantar. Se habilitan ese día desde las 0' + HORA_APERTURA + ':00.';
    if (DIA < HOY) return ''; // por ahora se pueden abrir rutas de días anteriores (para completar lo que faltó)
    if (new Date().getHours() < HORA_APERTURA) return 'Las rutas de hoy se pueden levantar desde las 0' + HORA_APERTURA + ':00.';
    return '';
  }
  function elegirCamion(pat, checkOk) {
    var s = st.sesiones[pat], no = motivoNoLevantar();
    // Quien ya tiene este camión abierto hoy puede seguir (por ejemplo, si recargó la app).
    if (no && !(s && !s.fin && s.uid === fb.sesion().uid && DIA === HOY)) { avisar(no, true); pantallaCamion(); return; }
    // Checklist de liberación: cada vez que se levanta la ruta de hoy (al volver a abrir la app con el camión
    // ya abierto no se pide, porque eso no es levantar la ruta).
    // Pendientes y recarga van en un camión que ya hizo el checklist hoy: no se pide de nuevo.
    var checkHoy = !!tipoDer(pat) && leer('ldAppChecklist', []).some(function (x) { return x.dia === DIA && x.uid === fb.sesion().uid; });
    if (!checkOk && DIA === HOY && !checkHoy) { formChecklist(pat); return; }
    if (s && !s.fin && s.uid !== fb.sesion().uid && !confirm('El camión ' + pat + ' figura en uso por ' + (s.nombre || s.usuario) + '. ¿Lo tomás igual?')) return;
    if (s && s.fin && s.uid === fb.sesion().uid && !confirm('Ya cerraste la jornada de ' + pat + '. ¿La abrís de nuevo?')) return;
    var ses = { uid: fb.sesion().uid, usuario: fb.sesion().usuario, nombre: st.perfil.nombre || fb.sesion().usuario, inicio: s && s.uid === fb.sesion().uid && s.inicio ? s.inicio : fb.AHORA, abierta: fb.AHORA, fin: null, cierreAuto: null };
    fb.encolar('patch', 'dias/' + DIA + '/sesiones/' + pat, ses); // patch: conserva check-in y avisos del día
    st.pat = pat;
    guardar('ldAppCamion', { dia: DIA, pat: pat, uid: fb.sesion().uid, en: LTFirebase.dia() });
    pantallaRuta();
    consultarDia();
  }

  // ---------- checklist de liberación diario ----------
  // Mismos ítems que el Google Form "Checklist de Liberación Diario". Se guarda en dias/{día}/checklist/{PAT}
  // y se envía también al formulario, así las respuestas siguen llegando a la misma planilla.
  var CHECK_BLOQUEA = false; // en prueba: con un ítem crítico NO OK igual se puede salir (avisa al modulador)
  var FORM_CHECK = 'https://docs.google.com/forms/d/e/1FAIpQLScrok3gUXQseKbVK4FDJ8IfGMbC7oa8OfbsgMbIIPQP1gF3RQ/formResponse';
  var CHECK_ITEMS = [
    { g: 'Críticos', id: 1798271120, t: 'EPPs (zapatos y lentes de seguridad, guantes anti-corte, ropa reflectiva)', c: 1 },
    { id: 1033992294, t: 'Botiquín precintado y en buen estado (si lo usaste, avisá)', c: 1 },
    { id: 191970386, t: 'Documentación completa y vigente (licencia, cédula verde, seguro, RTO, RUTA)', c: 1 },
    { id: 1432736837, t: 'Estado del cinturón de seguridad', c: 1 },
    { id: 1314220732, t: 'Caja de seguridad', c: 1 },
    { id: 98383103, t: 'Extintor (vencimiento y presión)', c: 1 },
    { id: 1489283749, t: 'Doble cono / doble banderín', c: 1 },
    { g: 'Cabina', id: 480000674, t: 'Sensor en cinturón de seguridad' },
    { id: 92349000, t: 'Cristales: parabrisas' }, { id: 1816407480, t: 'Cristales: limpiaparabrisas' },
    { id: 316384948, t: 'Cristales: depósito de agua cargado' }, { id: 1217676523, t: 'Cristales: espejos retrovisores' },
    { id: 725841719, t: 'Bocina' }, { id: 2075423065, t: 'Sirena de retroceso' },
    { g: 'Luces', id: 700925134, t: 'Posición delanteras y traseras' }, { id: 722784314, t: 'Giro delanteras y traseras' },
    { id: 407910235, t: 'Balizas delanteras y traseras' }, { id: 2009963217, t: 'Bajas y altas' },
    { id: 2069500888, t: 'Frenos' }, { id: 909854073, t: 'Reversa' },
    { g: 'Caja y carga', id: 184933642, t: 'Lonas: estado general' }, { id: 537388762, t: 'Lonas: cierre' },
    { id: 1790021725, t: 'Plataformas laterales en buen estado (1)', na: 1 }, { id: 1772662189, t: 'Plataformas laterales en buen estado (2)', na: 1 },
    { id: 737916796, t: 'Carro para transportar mercadería' },
    { g: 'Cubiertas (calibración y anomalías visibles)', id: 1290406308, t: 'Delanteras' }, { id: 2026921027, t: 'Traseras' },
  ];
  var CHOFERES_FORM = ['ARANGO W', 'AGUIRRE S', 'AGUIRRE F', 'ARCOS N', 'ARANGUEZ C', 'BENAVIDES M', 'MANQUEO C', 'FERNANDEZ H', 'MALDONADO J', 'MAÑANDE G', 'NAHUELCHEO J', 'REBOLLEDO C', 'RIVERA L', 'SEPULVEDA R', 'VALENZUELA ARIEL', 'VALENZUELA ADAN', 'FARIAS C', 'MATUS I', 'PAEZ M', 'PAMICH D', 'PEDRERO P', 'RIVAS J J', 'ROMERO R', 'MARTÍNEZ J', 'FLORES D', 'ROMERO J', 'GUERRERO E', 'NAHUEL E', 'JORGEVICH D (test)'];
  var EQUIPOS_FORM = ['AE410NW', 'AF673MY', 'AF292FE', 'AF653LZ', 'AG886MO', 'AE519IV', 'PJV446', 'OFW709', 'KAS014', 'IXZ328', 'HIA225', 'GZU966', 'AE873YM', 'AE449CM', 'AE053OR', 'AD877XW', 'AD835VW', 'AB060FZ', 'AA972NT', 'AC141IS', 'KZC470', 'LLM881', 'KSS856', 'KRG227', 'LPZ397', 'JTM668', 'LHQ408', 'AAA111', 'LOG039'];
  function sinTildes(x) { return String(x || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim(); }
  // Elige la opción "APELLIDO INICIAL" del formulario que corresponde al nombre del chofer en la app.
  function choferForm(nombre) {
    var guardado = leer('ldAppChoferForm', {})[fb.sesion().uid];
    if (guardado) return guardado;
    var pal = sinTildes(nombre).split(/\s+/), mejor = '', pts = 0;
    CHOFERES_FORM.forEach(function (o) {
      var p = sinTildes(o).split(/\s+/), ap = p[0], resto = p.slice(1);
      if (pal.indexOf(ap) < 0) return;
      var n = 1;
      resto.forEach(function (r) { if (pal.some(function (w) { return w !== ap && (w === r || w.charAt(0) === r.charAt(0) && r.length === 1); })) n++; });
      if (n > pts) { pts = n; mejor = o; }
    });
    return mejor;
  }
  function checklistHecho(pat) { return leer('ldAppChecklist', []).some(function (x) { return x.dia === DIA && x.pat === pat && x.uid === fb.sesion().uid; }); }
  // Al cerrar la jornada: "¿Desea levantar algún NO OK del camión?". Sí → checklist; No → se registra todo OK.
  function preguntaCierre(pat) {
    abrirHoja('<div class="hoja-cab"><div><span class="cod">' + esc(pat) + ' · Cierre de jornada</span><h2>¿Desea levantar algún NO OK del camión?</h2><p>Antes de cerrar, contanos si el camión tiene algo para reparar.</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      '<button type="button" class="btn malo grande ancho" id="pc-si">Sí, hay algo NO OK</button>' +
      '<button type="button" class="btn ok grande ancho" id="pc-no">No, todo está bien</button>');
    document.getElementById('pc-si').onclick = function () { formChecklist(pat, true); };
    document.getElementById('pc-no').onclick = function () {
      var resp = {}; CHECK_ITEMS.forEach(function (it) { resp[it.id] = 'OK'; });
      guardarChecklist(pat, true, choferForm(st.perfil.nombre || fb.sesion().usuario), resp, '');
      cerrarHoja();
      setTimeout(function () { st.terminarJornada && st.terminarJornada(); }, 150);
    };
  }
  // Guarda el checklist (apertura o cierre) en Firebase y lo manda al Google Form.
  function guardarChecklist(pat, cierre, chofer, resp, obs) {
    var noOk = CHECK_ITEMS.filter(function (it) { return resp[it.id] === 'NO OK'; }), crit = noOk.filter(function (it) { return it.c; }), ahora = new Date();
    var reg = { uid: fb.sesion().uid, usuario: fb.sesion().usuario, nombre: st.perfil.nombre || fb.sesion().usuario, chofer: chofer || null, t: fb.AHORA, tLocal: ahora.getTime(),
      resp: resp, obs: obs || null, noOk: noOk.map(function (x) { return x.t; }), criticos: crit.map(function (x) { return x.t; }), ok: !noOk.length, momento: cierre ? 'cierre' : 'apertura' };
    fb.encolar('put', 'dias/' + DIA + '/' + (cierre ? 'checklistCierre' : 'checklist') + '/' + pat, reg);
    enviarFormChecklist(pat, chofer, resp, (cierre ? 'CIERRE DE JORNADA' + (obs ? ': ' + obs : ' - sin novedades') : obs), ahora);
    return { noOk: noOk, crit: crit };
  }
  function formChecklist(pat, cierre) {
    var ch = choferForm(st.perfil.nombre || fb.sesion().usuario), grupo = '';
    var h = '<div class="hoja-cab"><div><span class="cod">' + esc(pat) + ' · ' + fechaCorta(DIA) + (cierre ? ' · Cierre' : '') + '</span><h2>' + (cierre ? 'Checklist de cierre de jornada' : 'Checklist de liberación diario') + '</h2><p>' + (cierre ? 'Marcá lo que quedó NO OK para la orden de reparación.' : '¡La seguridad la hacemos entre todos! Completalo antes de salir.') + '</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      '<form id="f-check" class="form check">' +
      '<label class="campo">Chofer<select name="chofer"><option value="">Elegí tu nombre</option>' + CHOFERES_FORM.map(function (o) { return '<option' + (o === ch ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></label>' +
      CHECK_ITEMS.map(function (it) {
        var cab = it.g ? '<h3 class="check-g">' + esc(it.g) + '</h3>' : '';
        return cab + '<fieldset class="check-it' + (it.c ? ' crit' : '') + '" data-id="' + it.id + '"><legend>' + (it.c ? '<b class="crit-tag">CRÍTICO</b> ' : '') + esc(it.t) + '</legend><div class="check-op">' +
          ['OK', 'NO OK'].concat(it.na ? ['N/A'] : []).map(function (o) { return '<label class="op ' + (o === 'OK' ? 'ok' : o === 'NO OK' ? 'no' : 'na') + '"><input type="radio" name="i' + it.id + '" value="' + o + '"><span>' + o + '</span></label>'; }).join('') + '</div></fieldset>';
      }).join('') +
      '<button type="button" class="btn sec ancho" id="ck-todo">Marcar todo OK</button>' +
      '<label class="campo">Observación para orden de reparación<textarea name="obs" rows="3" placeholder="Opcional (obligatoria si marcaste algo NO OK)"></textarea></label>' +
      '<p class="sub" id="ck-res" aria-live="polite"></p>' +
      '<button class="btn prim grande ancho" type="submit">' + (cierre ? 'Enviar checklist y cerrar jornada' : 'Enviar checklist y levantar ruta') + '</button></form>';
    abrirHoja(h);
    var f = document.getElementById('f-check');
    var res = function () {
      var falt = CHECK_ITEMS.filter(function (it) { return !f.querySelector('[name=i' + it.id + ']:checked'); }).length;
      var no = CHECK_ITEMS.filter(function (it) { var x = f.querySelector('[name=i' + it.id + ']:checked'); return x && x.value === 'NO OK'; });
      document.getElementById('ck-res').innerHTML = falt ? 'Faltan ' + falt + ' ítems.' : no.length ? '<b class="malo">' + no.length + ' ítem' + (no.length > 1 ? 's' : '') + ' NO OK' + (no.some(function (x) { return x.c; }) ? ', con críticos' : '') + '.</b>' : '<b class="bueno">Todo OK.</b>';
    };
    f.onchange = res; res();
    document.getElementById('ck-todo').onclick = function () {
      CHECK_ITEMS.forEach(function (it) { if (!f.querySelector('[name=i' + it.id + ']:checked')) f.querySelector('[name=i' + it.id + '][value="OK"]').checked = true; });
      res();
    };
    f.onsubmit = function (e) {
      e.preventDefault();
      var resp = {}, falta = null;
      CHECK_ITEMS.forEach(function (it) { var x = f.querySelector('[name=i' + it.id + ']:checked'); if (x) resp[it.id] = x.value; else if (!falta) falta = it; });
      if (falta) { avisar('Falta: ' + falta.t, true); var fs = f.querySelector('[data-id="' + falta.id + '"]'); if (fs) fs.scrollIntoView({ block: 'center' }); return; }
      if (!f.chofer.value) { avisar('Elegí tu nombre en "Chofer".', true); f.chofer.focus(); return; }
      var noOk = CHECK_ITEMS.filter(function (it) { return resp[it.id] === 'NO OK'; }), crit = noOk.filter(function (it) { return it.c; });
      var obs = f.obs.value.trim();
      if (noOk.length && !obs) { avisar('Contá en la observación qué está NO OK.', true); f.obs.focus(); return; }
      if (cierre) {
        if (!noOk.length && !confirm('No marcaste nada NO OK. ¿Cerrás la jornada con todo OK?')) return;
        var mapa0 = leer('ldAppChoferForm', {}); mapa0[fb.sesion().uid] = f.chofer.value; guardar('ldAppChoferForm', mapa0);
        guardarChecklist(pat, true, f.chofer.value, resp, obs);
        cerrarHoja();
        avisar(noOk.length ? 'Checklist de cierre enviado con ' + noOk.length + ' ítem' + (noOk.length > 1 ? 's' : '') + ' NO OK.' : 'Checklist de cierre enviado.', !!noOk.length);
        setTimeout(function () { st.terminarJornada && st.terminarJornada(); }, 150);
        return;
      }
      if (crit.length && CHECK_BLOQUEA) { avisar('Hay ítems críticos NO OK: no podés salir a ruta. Avisá al modulador.', true); return; }
      if (crit.length && !confirm('Hay ' + crit.length + ' ítem' + (crit.length > 1 ? 's' : '') + ' CRÍTICO' + (crit.length > 1 ? 'S' : '') + ' NO OK:\n- ' + crit.map(function (x) { return x.t; }).join('\n- ') + '\n\nSe le avisa al modulador. ¿Salís igual?')) return;
      var ahora = new Date(), elegido = f.chofer.value;
      var mapa = leer('ldAppChoferForm', {}); mapa[fb.sesion().uid] = elegido; guardar('ldAppChoferForm', mapa);
      guardarChecklist(pat, false, elegido, resp, obs);
      var l = leer('ldAppChecklist', []).filter(function (x) { return x.dia >= HOY; }); l.push({ dia: DIA, pat: pat, uid: fb.sesion().uid }); guardar('ldAppChecklist', l);
      cerrarHoja();
      avisar(noOk.length ? 'Checklist enviado con ' + noOk.length + ' ítem' + (noOk.length > 1 ? 's' : '') + ' NO OK. ¡Buen viaje!' : 'Checklist enviado. ¡Buen viaje!', !!crit.length);
      setTimeout(function () { elegirCamion(pat, true); }, 150);
    };
  }
  // Envío al Google Form (mismas respuestas que hoy). Si no hay señal, queda pendiente y se reintenta.
  function enviarFormChecklist(pat, chofer, resp, obs, ahora) {
    var p = new URLSearchParams();
    p.append('entry.1681176521_year', ahora.getFullYear()); p.append('entry.1681176521_month', ahora.getMonth() + 1); p.append('entry.1681176521_day', ahora.getDate());
    p.append('entry.1766046049_hour', ('0' + ahora.getHours()).slice(-2)); p.append('entry.1766046049_minute', ('0' + ahora.getMinutes()).slice(-2));
    if (CHOFERES_FORM.indexOf(chofer) >= 0) p.append('entry.1553202180', chofer);
    pat = patBase(pat);
    p.append('entry.827173598', EQUIPOS_FORM.indexOf(pat) >= 0 ? pat : '__other_option__');
    if (EQUIPOS_FORM.indexOf(pat) < 0) p.append('entry.827173598.other_option_response', pat);
    Object.keys(resp).forEach(function (id) { p.append('entry.' + id, resp[id]); });
    if (obs) p.append('entry.824325095', obs);
    var cola = leer('ldAppFormCola', []); cola.push({ body: p.toString(), t: Date.now() }); guardar('ldAppFormCola', cola);
    vaciarColaForm();
  }
  function vaciarColaForm() {
    var cola = leer('ldAppFormCola', []);
    if (!cola.length || !navigator.onLine) return;
    var x = cola[0];
    fetch(FORM_CHECK, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: x.body }).then(function () {
      guardar('ldAppFormCola', leer('ldAppFormCola', []).filter(function (y) { return y.t !== x.t; }));
      vaciarColaForm();
    }, function () { /* sin conexión: se reintenta */ });
  }
  window.addEventListener('online', vaciarColaForm);
  setInterval(vaciarColaForm, 60000);

  // ---------- pantalla principal ----------
  var abiertoEn = 0;
  function pantallaRuta() {
    abiertoEn = Date.now();
    var ci = leer('ldAppCheckin', null);
    st.checkin = ci && ci.dia === DIA && ci.pat === st.pat ? ci : null;
    var g = leer('ldAppOptimo', null);
    st.opt = g && g.dia === DIA && g.pat === st.pat && g.uid === fb.sesion().uid ? g : null;
    // Ruta óptima inicial: si todavía no hay una para este camión y día, se calcula sola desde el CD.
    var patIni = st.pat;
    cargarDemoras().then(function () { esperarRutaInicial(patIni, 0); });
    oyentesRuta.forEach(function (o) { o.cerrar(); });
    st.fijos = undefined; st.fijosFirma = null;
    oyentesRuta = [fb.escuchar('dias/' + DIA + '/visitas/' + st.pat, function (v) {
      st.visitas = v || {};
      Object.keys(st.local).forEach(function (k) { if (st.visitas[k] && st.visitas[k].tLocal === st.local[k].tLocal) delete st.local[k]; });
      pintarTodo();
    }, errorOyente), fb.escuchar('dias/' + DIA + '/sesiones/' + st.pat + '/fin', function (fin) {
      // El modulador cerró la jornada desde el Tablero.
      if (!fin || !st.pat || fin <= abiertoEn) return; // un cierre viejo (antes de abrir el camión) no cuenta
      var pat = st.pat, auto = new Date(fin).getHours() === 23 && new Date(fin).getMinutes() === 59;
      dejarCamion();
      avisar(auto ? 'La jornada de ' + pat + ' se cerró automáticamente a las 23:59.' : 'El modulador cerró la jornada de ' + pat + '. Si seguís repartiendo, elegí el camión de nuevo.', true);
    }, errorOyente), fb.escuchar('dias/' + DIA + '/ordenManual/' + st.pat, function (v) {
      // El modulador movió el orden de algún cliente: se recalcula la ruta óptima respetándolo.
      var antes = st.fijos, firma = JSON.stringify(v || {});
      st.fijos = v || {};
      if (antes === undefined) {
        // Al abrir el camión: si el orden se fijó después de la última ruta óptima guardada, se recalcula.
        st.fijosFirma = firma;
        var tMax = Object.keys(st.fijos).reduce(function (a, c) { return Math.max(a, +st.fijos[c].t || 0); }, 0);
        if (st.opt && tMax > st.opt.at) setTimeout(function () { calcularOptimo(!clientes().some(function (c) { return c.vis; })); }, 1500);
        return;
      }
      if (firma === st.fijosFirma) return;
      st.fijosFirma = firma;
      var r = ruta(), nom = Object.keys(st.fijos).filter(function (c) { return !antes || !antes[c] || antes[c].pos !== st.fijos[c].pos; })
        .map(function (c) { return (r && r.clientes[c] ? r.clientes[c].nombre : c) + ' (' + st.fijos[c].pos + '.ª entrega)'; });
      st.avisoFijo = 'El modulador cambió el orden de la ruta' + (nom.length ? ': ' + nom.join(', ') : '') + '.';
      avisar(st.avisoFijo + ' Se recalcula la ruta óptima.');
      var empezo = clientes().some(function (c) { return c.vis; });
      setTimeout(function () { calcularOptimo(!empezo); }, 300);
    }, errorOyente), fb.escuchar('dias/' + DIA + '/noconcretadas/' + st.pat, function (v) {
      var antes = st.nc || {};
      st.nc = v || {};
      // Aviso cuando el modulador responde una visita no concretada.
      Object.keys(st.nc).forEach(function (cod) {
        var a = antes[cod], b = st.nc[cod], c = ruta() && ruta().clientes[cod], pre = c ? c.nombre + ': ' : '';
        if (!a || !b || b.tLocal !== a.tLocal) return;
        var avisoTxt = '', malo = false;
        if (a.estado !== b.estado) {
          if (b.estado === 'gestion') avisoTxt = pre + 'el modulador está gestionando la visita. Abrí "No concretadas" para chatear.';
          else if (b.estado === 'revisita') avisoTxt = pre + 'el modulador confirmó la re-visita.' + (b.respuesta ? ' ' + b.respuesta : '');
          else if (b.estado === 'norevisitar') { avisoTxt = pre + 'el modulador indicó no volver.' + (b.respuesta ? ' ' + b.respuesta : ''); malo = true; }
        } else if (st.vista !== 'nc') {
          var nuevos = msjsNC(b).filter(function (m) { return m.de === 'modulador' && !(a.chat && a.chat[m.id]); });
          if (nuevos.length) avisoTxt = pre + 'mensaje del modulador: ' + nuevos[nuevos.length - 1].texto;
        }
        if (avisoTxt) {
          avisar(avisoTxt, malo);
          if (navigator.vibrate) try { navigator.vibrate([200, 100, 200]); } catch (e) { /* sin vibración */ }
        }
      });
      if (st.vista === 'nc') marcarNcVistas();
      pintarTodo();
    }, errorOyente)];
    $app.innerHTML =
      '<header class="barra ruta"><div class="b-izq">' + chapa(st.pat) + '<span class="b-nom">' + esc(st.perfil.nombre || fb.sesion().usuario) + '</span>' + (DIA !== HOY ? '<span class="pild medio">' + fechaCorta(DIA) + '</span>' : '') + '</div>' +
      '<div class="b-der"><span id="est-gps" class="pild"></span><span id="est-red" class="pild"></span>' +
      '<button type="button" class="icono-btn" id="b-menu" aria-haspopup="true" aria-label="Más opciones"><svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg></button></div></header>' +
      '<section id="v-clientes" class="vista"></section>' +
      '<section id="v-mapa" class="vista" hidden><div id="mapa"></div><button type="button" class="flot" id="b-centrar">Centrar en mí</button></section>' +
      '<section id="v-desc" class="vista" hidden></section>' +
      '<section id="v-nc" class="vista" hidden></section>' +
      '<nav class="nav" id="nav"></nav>';
    document.getElementById('b-menu').onclick = menu;
    document.getElementById('b-centrar').onclick = function () { if (mapa && st.gps.ll) mapa.setView(st.gps.ll, 16); else if (!st.gps.ll) avisar('Todavía no hay ubicación del GPS.'); };
    if (DIA === HOY) empezarGps(); else st.gps = { estado: 'otro' };
    pintarTodo();
  }
  function ruta() { return (st.rutas && st.rutas[st.pat]) || null; }
  function visita(cod) { return st.local[cod] || st.visitas[cod] || null; }
  // Ciudad con control bromatológico obligatorio (Plottier, Cipolletti, Centenario) según la localidad.
  function ciudadBromato(loc) {
    var c = String(loc || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return ['PLOTTIER', 'CIPOLLETTI', 'CENTENARIO'].filter(function (k) { return c.indexOf(k) >= 0; })[0] || '';
  }
  // Control bromatológico: si la ruta lleva 4 o más clientes de Plottier, Cipolletti o Centenario, hay que pasar
  // por la oficina de esa ciudad antes del primer cliente de ahí. Se calcula acá a partir de los clientes (no
  // depende de que el Tablero que publicó la hoja de ruta tenga la versión nueva).
  var BROMATO = {
    PLOTTIER: { codigo: 'BROMA-PLO', nombre: 'Control bromatológico Plottier', ll: [-38.95463535469641, -68.2373742298305], localidad: 'Plottier' },
    CIPOLLETTI: { codigo: 'BROMA-CIP', nombre: 'Control bromatológico Cipolletti', ll: [-38.95207878906935, -67.9916307670504], localidad: 'Cipolletti' },
    CENTENARIO: { codigo: 'BROMA-CEN', nombre: 'Control bromatológico Centenario', ll: [-38.83227277699123, -68.11656364398223], localidad: 'Centenario' },
  };
  function paradasDeRuta(r) {
    if (!r || !r.clientes) return {};
    if (r._par && r._parK === Object.keys(r.clientes).length) return r._par;
    var cuenta = {}, out = {};
    Object.keys(r.clientes).forEach(function (cod) { var k = ciudadBromato(r.clientes[cod].localidad); if (k) cuenta[k] = (cuenta[k] || 0) + 1; });
    Object.keys(cuenta).forEach(function (k) {
      if (cuenta[k] < 4) return;
      var b = BROMATO[k];
      out[b.codigo] = { tipo: 'bromato', ciudad: k, nombre: b.nombre, ll: b.ll, ventana: '07:30 a 15:30', demora: 15, clientes: cuenta[k], domicilio: 'Oficina de bromatología', localidad: b.localidad };
    });
    r._par = out; r._parK = Object.keys(r.clientes).length;
    return out;
  }
  // Clientes de la ruta más las paradas fijas (control bromatológico), que van antes del primer cliente de su ciudad.
  function clientes() {
    var r = ruta();
    if (!r || !r.clientes) return [];
    var l = Object.keys(r.clientes).map(function (cod) { var c = r.clientes[cod]; c.codigo = cod; c.vis = visita(cod); c.ciudad = ciudadBromato(c.localidad); return c; });
    var pars = paradasDeRuta(r);
    Object.keys(pars).forEach(function (cod) {
      var p = pars[cod]; p.codigo = cod; p.parada = true; p.vis = visita(cod);
      var ns = l.filter(function (c) { return c.ciudad === p.ciudad; }).map(function (c) { return c.n || 9999; });
      p.n = (ns.length ? Math.min.apply(null, ns) : 9999) - 0.5;
      l.push(p);
    });
    return l.sort(function (a, b) { return (a.n || 9999) - (b.n || 9999) || String(a.nombre).localeCompare(b.nombre); });
  }
  function soloClientes() { return clientes().filter(function (c) { return !c.parada; }); }
  function itemRuta(cod) { var r = ruta(); return (r && r.clientes && r.clientes[cod]) || (paradasDeRuta(r)[cod]) || null; }
  function pintarTodo() {
    if (!st.pat || !document.getElementById('v-clientes')) return;
    pintarEstado(); pintarNav(); pintarClientes(); pintarDescuentos(); pintarNcs(); pintarMapa();
  }
  function pintarEstado() {
    var g = document.getElementById('est-gps'), r = document.getElementById('est-red');
    if (!g) return;
    var e = st.gps.estado;
    g.className = 'pild ' + (e === 'ok' ? 'bien' : e === 'buscando' ? 'medio' : 'mal');
    g.textContent = e === 'ok' ? 'GPS' : e === 'buscando' ? 'GPS…' : e === 'otro' ? 'GPS solo hoy' : 'Sin GPS';
    if (e === 'otro') g.className = 'pild';
    g.title = st.gps.error || (st.gps.acc ? 'Precisión ±' + Math.round(st.gps.acc) + ' m' : '');
    var n = fb.pendientes();
    r.className = 'pild ' + (!navigator.onLine ? 'mal' : n ? 'medio' : 'bien');
    r.textContent = !navigator.onLine ? 'Sin señal' + (n ? ' · ' + n : '') : n ? 'Enviando ' + n : 'En línea';
  }
  function pintarNav() {
    var nav = document.getElementById('nav');
    if (!nav) return;
    var nuevas = misDescuentos().filter(function (d) { return d.estado !== 'pendiente' && !d.visto; }).length, ncNuevas = ncSinLeer();
    var it = [['clientes', 'Clientes', '<path d="M4 6h16M4 12h16M4 18h10"/>'], ['mapa', 'Mapa', '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14"/>'], ['desc', 'Descuentos', '<path d="M19 5 5 19M7.5 7.5h.01M16.5 16.5h.01"/><circle cx="7.5" cy="7.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>'], ['nc', 'No concretadas', '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>']];
    nav.innerHTML = it.map(function (x) {
      return '<button type="button" data-v="' + x[0] + '" aria-current="' + (st.vista === x[0]) + '"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + x[2] + '</svg>' + x[1] +
        (x[0] === 'desc' && nuevas ? '<i class="badge">' + nuevas + '</i>' : '') + (x[0] === 'nc' && ncNuevas ? '<i class="badge">' + ncNuevas + '</i>' : '') + '</button>';
    }).join('');
    Array.prototype.forEach.call(nav.querySelectorAll('button'), function (b) { b.onclick = function () { verVista(b.getAttribute('data-v')); }; });
  }
  function verVista(v, desdeAtras) {
    // Botón "atrás" del celular: Mapa y Descuentos vuelven a Clientes.
    if (!desdeAtras && v !== 'clientes' && st.vista === 'clientes') { if (enBase) { enBase = false; history.pushState({ lt: 'app' }, ''); } history.pushState({ lt: 'vista' }, ''); }
    else if (!desdeAtras && v === 'clientes' && st.vista !== 'clientes' && history.state && history.state.lt === 'vista') { history.back(); return; }
    st.vista = v;
    ['clientes', 'mapa', 'desc', 'nc'].forEach(function (k) { document.getElementById('v-' + k).hidden = k !== v; });
    if (v === 'desc') marcarVistos();
    if (v === 'nc') { marcarNcVistas(); pintarNcs(); }
    pintarNav();
    if (v === 'mapa') { pintarMapa(); setTimeout(function () { if (mapa) mapa.invalidateSize(); }, 50); }
    window.scrollTo(0, 0);
  }

  // ---------- clientes ----------
  function pintarClientes() {
    var v = document.getElementById('v-clientes');
    if (!v) return;
    var r = ruta(), lista = clientes();
    if (!r) { v.innerHTML = '<p class="vacio">' + (st.rutas === null ? 'Cargando la hoja de ruta…' : 'La hoja de ruta de ' + esc(st.pat) + ' no está publicada para ' + (DIA === HOY ? 'hoy' : 'el ' + fechaCorta(DIA)) + '. Tocá ⋮ → Cambiar de camión.') + '</p>'; return; }
    var hechos = lista.filter(function (c) { return c.vis; }), pend = lista.filter(function (c) { return !c.vis; });
    var usarOpt = st.filtro === 'pend' && st.opt && st.verOpt;
    if (usarOpt) pend = ordenOptimo(pend);
    var ver = st.filtro === 'pend' ? pend : hechos.slice().sort(function (a, b) { return (b.vis.tLocal || 0) - (a.vis.tLocal || 0); });
    var cliL = lista.filter(function (c) { return !c.parada; }), cliH = cliL.filter(function (c) { return c.vis; });
    var h = '<div class="avance"><div><b>' + cliH.length + '</b> de ' + cliL.length + ' clientes visitados</div><div class="medidor"><i style="width:' + (cliL.length ? cliH.length / cliL.length * 100 : 0) + '%"></i></div></div>' +
      '<div class="seg" role="group"><button type="button" data-f="pend" aria-pressed="' + (st.filtro === 'pend') + '">Pendientes <i>' + pend.length + '</i></button><button type="button" data-f="vis" aria-pressed="' + (st.filtro === 'vis') + '">Visitados <i>' + hechos.length + '</i></button></div>';
    var conPP = lista.filter(function (c) { return conPagoPendiente(c.codigo); });
    if (conPP.length) h += '<div class="pp-aviso"><b>⏳ ' + conPP.length + (conPP.length === 1 ? ' cliente con pago pendiente' : ' clientes con pago pendiente') + '</b><span>Si te pagan en el día, tocá el cliente y registrá el cobro.</span>' +
      conPP.map(function (c) { return '<button type="button" class="pp-cli" data-pp="' + esc(c.codigo) + '">' + esc(c.nombre) + ' <small>' + esc(c.codigo) + '</small></button>'; }).join('') + '</div>';
    if (st.filtro === 'pend' && pend.length) h += panelOptimo(pend);
    if (!ver.length) h += '<p class="vacio">' + (st.filtro === 'pend' ? (lista.length ? '¡No quedan clientes pendientes! Cuando termines, tocá ⋮ → Cerrar jornada.' : 'La hoja de ruta no tiene clientes.') : 'Todavía no cargaste visitas.') + '</p>';
    h += '<ul class="clientes">' + ver.map(function (c, i) {
      var vis = c.vis, ll = usarOpt && st.opt.res.llegadas[c.codigo];
      return '<li><button type="button" class="cli' + (c.parada ? ' parada' : '') + (vis ? ' hecho ' + vis.estado : '') + (usarOpt && i === 0 ? ' prox' : '') + '" data-cod="' + esc(c.codigo) + '">' +
        '<span class="n' + (usarOpt ? ' opt' : '') + '">' + (vis ? (vis.estado === 'modulado' ? '✕' : '✓') : usarOpt ? i + 1 : (c.n || '·')) + '</span>' +
        '<span class="cli-txt"><b>' + esc(c.nombre) + (c.pend ? '<span class="chip-pend">Pendiente' + (typeof c.pend === 'string' ? ' ' + fechaCorta(c.pend) : '') + '</span>' : '') + '</b><span>' + esc(c.domicilio || '') + (c.localidad ? ', ' + esc(c.localidad) : '') + '</span>' +
        (vis ? '<span class="cli-est">' + TXT_EST[vis.estado] + (vis.motivo ? ': ' + esc(vis.motivo) : '') + (vis.rechazadas && vis.rechazadas.length ? ': ' + vis.rechazadas.length + (vis.rechazadas.length === 1 ? ' factura rechazada' : ' facturas rechazadas') : '') + ' · ' + hhmm(vis.tLocal) + (st.local[c.codigo] ? ' · sin enviar' : '') + '</span>' + (conPagoPendiente(c.codigo) ? '<span class="cli-pp">⏳ Pago pendiente</span>' : '')
          : '<span class="cli-ven">' + esc(c.ventana || 'Sin ventana') + '</span>' + (!c.vis && (c.facturas || []).length ? '<span class="cli-cobrar">A cobrar ' + plata(totalCobrar(c)) + '</span>' : '') + (!c.vis && avisoDe(c.codigo) ? '<span class="cli-av">Avisado ' + hhmm(avisoDe(c.codigo).tLocal) + (avisoDe(c.codigo).vend && !avisoDe(c.codigo).veces ? ' por el vendedor' : '') + '</span>' : '') + (st.checkin && st.checkin.cod === c.codigo ? '<span class="cli-ci">En el cliente <b class="reloj-ci" data-t="' + st.checkin.tIn + '">' + reloj(st.checkin.tIn) + '</b></span>' : '') + lineaNC(c.codigo) + (usarOpt ? lineaLlegada(c, ll) : '')) +
        '</span><span class="cod">' + esc(c.codigo) + '</span></button></li>';
    }).join('') + '</ul>';
    v.innerHTML = h;
    Array.prototype.forEach.call(v.querySelectorAll('.seg button'), function (b) { b.onclick = function () { st.filtro = b.getAttribute('data-f'); pintarClientes(); }; });
    Array.prototype.forEach.call(v.querySelectorAll('.cli'), function (b) { b.onclick = function () { fichaCliente(b.getAttribute('data-cod')); }; });
    Array.prototype.forEach.call(v.querySelectorAll('[data-pp]'), function (b) { b.onclick = function () { formPago(b.getAttribute('data-pp'), null, null, null, true); }; });
    var bo = document.getElementById('b-opt'); if (bo) bo.onclick = function () { calcularOptimo(bo.hasAttribute('data-cd')); };
    var bv = document.getElementById('b-opt-ver'); if (bv) bv.onclick = function () { st.verOpt = !st.verOpt; pintarClientes(); pintarMapa(); };
  }

  // ---------- ruta óptima ----------
  function minDe(t) { var d = new Date(t); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; }
  function hm(m) { m = Math.round(m); var h = Math.floor(m / 60) % 24; return ('0' + h).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); }
  function ordenOptimo(pend) {
    var pos = {};
    st.opt.res.orden.forEach(function (cod, i) { pos[cod] = i; });
    return pend.slice().sort(function (a, b) {
      var pa = pos[a.codigo], pb = pos[b.codigo];
      return (pa == null ? 1e4 + (a.n || 0) : pa) - (pb == null ? 1e4 + (b.n || 0) : pb);
    });
  }
  // Minutos por cliente: mediana entre visitas seguidas de hoy (entre 4 y 40 min); si no hay, 10.
  function servicioMin() {
    var t = clientes().filter(function (c) { return c.vis && c.vis.tLocal; }).map(function (c) { return c.vis.tLocal; }).sort();
    var d = [];
    for (var i = 1; i < t.length; i++) { var m = (t[i] - t[i - 1]) / 6e4; if (m >= 2 && m <= 60) d.push(m); }
    if (d.length < 3) return 10;
    d.sort(function (a, b) { return a - b; });
    return Math.max(4, Math.min(40, Math.round(d[Math.floor(d.length / 2)])));
  }
  function horaSalida() {
    if (DIA === HOY) return minDe(Date.now());
    var p = DIA.split('-'), d = new Date(+p[0], +p[1] - 1, +p[2]);
    return d.getDay() === 6 ? 8 * 60 : 7 * 60 + 30; // otro día: desde la apertura de ruta
  }
  function ubicacion() {
    if (st.gps.ll && Date.now() - (st.gps.t || 0) < 5 * 6e4) return Promise.resolve(st.gps.ll);
    return new Promise(function (ok, mal) {
      if (!('geolocation' in navigator)) return mal(new Error('Este celular no tiene GPS disponible.'));
      navigator.geolocation.getCurrentPosition(function (p) { ok([p.coords.latitude, p.coords.longitude]); },
        function (e) { mal(new Error(e.code === 1 ? 'Sin permiso de ubicación: activalo para esta página.' : 'No se pudo obtener tu ubicación.')); },
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    });
  }
  // ---------- datos para la ruta óptima: demora por cliente y prioridad ----------
  var CD_LL = [-38.889468, -68.103915];
  var MUESTRAS_DEM = 10;
  // Demora de cada cliente con el mismo criterio que el Tablero: la fijada a mano por el modulador o el
  // promedio de sus últimos 10 check-in (sin el más alto ni el más bajo cuando hay 5 o más).
  function cargarDemoras() {
    if (st.demCarga && Date.now() - st.demCarga < 30 * 6e4) return Promise.resolve();
    // Hora habitual de entrega exitosa de cada cliente (mediana de sus últimas 10 entregas, con 2 o más).
    fb.get('horasEntrega').then(function (h) {
      var out = {};
      Object.keys(h || {}).forEach(function (cod) {
        var m = Object.keys(h[cod] || {}).map(function (k) { return h[cod][k]; }).filter(function (x) { return x && +x.m >= 300 && +x.m <= 1380; })
          .sort(function (a, b) { return String(a.dia).localeCompare(String(b.dia)); }).slice(-10).map(function (x) { return +x.m; }).sort(function (a, b) { return a - b; });
        if (m.length >= 2) out[cod] = { m: m.length % 2 ? m[(m.length - 1) / 2] : (m[m.length / 2 - 1] + m[m.length / 2]) / 2, n: m.length };
      });
      st.hab = out;
    }, function () { /* sin conexión o sin permiso: no se usa */ });
    return Promise.all([fb.get('demoras'), fb.get('demoraManual')]).then(function (r) {
      var out = {};
      Object.keys(r[0] || {}).forEach(function (cod) {
        var m = Object.keys(r[0][cod] || {}).map(function (k) { return r[0][cod][k]; }).filter(function (x) { return x && +x.d > 0 && +x.d <= 180; });
        m.sort(function (a, b) { return String(a.dia).localeCompare(String(b.dia)) || (a.t || 0) - (b.t || 0); });
        m = m.slice(-MUESTRAS_DEM).map(function (x) { return +x.d; }).sort(function (a, b) { return a - b; });
        if (m.length >= 5) m = m.slice(1, -1);
        if (m.length) out[cod] = { min: m.reduce(function (a, b) { return a + b; }, 0) / m.length, fuente: 'historial' };
      });
      Object.keys(r[1] || {}).forEach(function (cod) { var x = r[1][cod]; if (x && +x.min >= 0) out[cod] = { min: +x.min, fuente: 'manual' }; });
      st.dem = out; st.demCarga = Date.now();
    }, function () { /* sin conexión: se usa la demora general */ });
  }
  function habitualDe(cod) { var h = st.hab && st.hab[cod]; return h ? h.m : null; }
  function demoraDe(cod) { var d = st.dem && st.dem[cod]; return d ? Math.max(1, Math.min(120, d.min)) : null; }
  // Prioridad: supermercados y cadenas (por razón social) y pedidos de 100 bultos o más.
  var RE_SUPER = /\b(COTO|INC|S\.?\s?A\.?\s?I\.?\s?E\.?\s?P\.?|SAIEP|S\.?\s?A\.?\s?IMP\.?\s?Y\s?EXP\.?|DORINKA|COOPERATIVA OBRERA|COOP\.? OBRERA|COOP\.?\s?OBR\.?|CARREFOUR|LA AN[OÓ]NIMA|AN[OÓ]NIMA|CHANGOM[AÁ]S|WALMART|JUMBO|VEA|DISCO|MAKRO|VITAL|DIARCO|YAGUAR|MAXICONSUMO|SUPERMERCADOS?|HIPERMERCADOS?|AUTOSERVICIO MAYORISTA)\b/i;
  var BULTOS_GRANDE = 100;
  function bultosDe(c) {
    if (c.bultos != null) return +c.bultos || 0;
    return (c.facturas || []).filter(function (f) { return !esNotaCredito(f); }).reduce(function (a, f) { return a + (f.items || []).reduce(function (b, i) { return b + (+i.bultos || 0); }, 0); }, 0);
  }
  function esSuper(c) { return RE_SUPER.test(String(c.nombre || '')); }
  function prioridadDe(c) {
    if (c.parada) return { w: 0 };
    var sup = esSuper(c), b = bultosDe(c), grande = b >= BULTOS_GRANDE;
    if (!sup && !grande) return { w: 0 };
    // Peso: costo (en minutos) por cada minuto que se atrasa su llegada. Crece con el tamaño del pedido.
    var w = (sup ? 0.35 : 0) + (grande ? 0.35 : 0) + Math.min(0.5, b / 600);
    return { w: Math.round(w * 100) / 100, sup: sup, grande: grande, bultos: Math.round(b) };
  }
  function esperarRutaInicial(pat, n) {
    if (st.pat !== pat || st.opt || st.calculando) return;
    var r = ruta();
    if (!r || !r.clientes) { if (n < 20) setTimeout(function () { esperarRutaInicial(pat, n + 1); }, 1500); return; }
    if (clientes().some(function (c) { return c.vis; })) return; // ya empezó: recalcula el chofer
    calcularOptimo(true);
  }

  // Orden fijado por el modulador desde el Tablero: { cod: { pos: número de entrega del día (1 = primera) } }.
  // Devuelve el lugar (0-based) entre los pendientes, descontando las visitas ya hechas.
  function lugarFijo(cod, nVis) {
    var x = st.fijos && st.fijos[cod];
    return x && +x.pos > 0 ? Math.max(0, +x.pos - 1 - nVis) : null;
  }
  function calcularOptimo(desdeCD) {
    if (st.calculando || !window.LTOptimo) return;
    desdeCD = desdeCD === true;
    var pend = clientes().filter(function (c) { return !c.vis; }), nVis = clientes().length - pend.length;
    if (!pend.length) return;
    st.calculando = true; pintarClientes();
    var origen = null, servicio = servicioMin(), t0 = horaSalida();
    if (desdeCD && DIA === HOY) { var p0 = HOY.split('-'), ap = new Date(+p0[0], +p0[1] - 1, +p0[2]).getDay() === 6 ? 8 * 60 : 7 * 60 + 30; t0 = Math.max(t0, ap); }
    cargarDemoras().then(function () { return desdeCD ? CD_LL : ubicacion(); }).then(function (ll) {
      origen = ll;
      return LTOptimo.calcular(origen, pend.map(function (c) { return { codigo: c.codigo, ll: c.ll, ventana: c.ventana, n: c.n, dem: c.parada ? (demoraDe(c.codigo) || c.demora || 15) : demoraDe(c.codigo), w: c.parada ? 0 : prioridadDe(c).w, hab: c.parada ? null : habitualDe(c.codigo), ciudad: c.ciudad || '', parada: !!c.parada, fija: lugarFijo(c.codigo, nVis) }; }), t0, servicio);
    }).then(function (res) {
      res.desdeCD = desdeCD;
      st.opt = { dia: DIA, pat: st.pat, uid: fb.sesion().uid, at: Date.now(), origen: origen, res: res, g: null, desdeCD: desdeCD };
      st.verOpt = true;
      guardar('ldAppOptimo', st.opt);
      // El Tablero la usa para ordenar los pendientes y medir el cumplimiento.
      fb.encolar('post', 'dias/' + DIA + '/optimo/' + st.pat, {
        orden: res.orden, km: Math.round(res.km * 10) / 10, fin: Math.round(res.fin), nTarde: res.nTarde, servicio: res.servicio, fuente: res.fuente, desdeCD: desdeCD,
        tLocal: st.opt.at, t: fb.AHORA, uid: fb.sesion().uid, usuario: fb.sesion().usuario,
      });
      var pre = st.avisoFijo ? st.avisoFijo + ' ' : ''; st.avisoFijo = '';
      avisar(pre + (desdeCD ? 'Ruta óptima inicial calculada desde el CD' : 'Ruta óptima recalculada desde tu ubicación') + (res.fuente === 'osrm' ? '.' : ' (sin conexión con el mapa de calles: distancias aproximadas).'));
      trazarOptimo();
    }, function (e) { avisar(e.message, true); }).then(function () { st.calculando = false; pintarClientes(); pintarMapa(); });
  }
  // Trazado por calles de la ruta óptima, para el mapa (si falla, se dibuja en línea recta).
  function trazarOptimo() {
    var o = st.opt, r = ruta();
    if (!o || !r) return;
    var pts = [o.origen].concat(o.res.orden.map(function (cod) { return r.clientes[cod] && r.clientes[cod].ll; }).filter(Boolean));
    if (pts.length < 2 || pts.length > 100) return;
    var url = 'https://router.project-osrm.org/route/v1/driving/' + pts.map(function (p) { return (+p[1]).toFixed(6) + ',' + (+p[0]).toFixed(6); }).join(';') + '?overview=full&geometries=geojson';
    fetch(url).then(function (x) { return x.ok ? x.json() : null; }).then(function (j) {
      if (!j || j.code !== 'Ok' || st.opt !== o) return;
      o.g = j.routes[0].geometry.coordinates.map(function (c) { return [Math.round(c[1] * 1e5) / 1e5, Math.round(c[0] * 1e5) / 1e5]; });
      guardar('ldAppOptimo', o);
      pintarMapa();
    }).catch(function () {});
  }
  function panelOptimo(pend) {
    if (st.calculando) return '<div class="opt"><p class="opt-tit">Calculando la ruta óptima…</p><p class="opt-sub">Buscando las distancias por calle para camión.</p></div>';
    var empezo = clientes().some(function (c) { return c.vis; });
    if (!st.opt) return '<div class="opt"><button type="button" class="btn prim ancho" id="b-opt"' + (empezo ? '' : ' data-cd') + '>' + (empezo ? 'Calcular ruta óptima desde mi ubicación' : 'Calcular ruta óptima desde el CD') + '</button>' +
      '<p class="opt-sub">Ordena los ' + pend.length + ' pendientes respetando las ventanas de entrega, la demora de cada cliente y la prioridad de supermercados y pedidos grandes.</p></div>';
    var o = st.opt, r = o.res, nuevos = pend.filter(function (c) { return !r.llegadas[c.codigo] && r.sinUbicacion.indexOf(c.codigo) < 0; }).length;
    var min = Math.round((Date.now() - o.at) / 6e4);
    var viejo = min > 45 || nuevos;
    var tarde = pend.filter(function (c) { var x = r.llegadas[c.codigo]; return x && x.est === 'tarde'; }).length;
    var venc = pend.filter(function (c) { var x = r.llegadas[c.codigo]; return x && x.est === 'vencida'; }).length;
    var h = '<div class="opt' + (viejo ? ' viejo' : '') + '"><p class="opt-tit">' + (st.verOpt ? 'Orden: ruta óptima' : 'Orden: hoja de ruta') + '</p>' +
      '<p class="opt-sub">' + (o.desdeCD ? 'Calculada desde el CD' : 'Recalculada desde tu ubicación') + ' a las ' + hhmm(o.at) + (min >= 1 ? ' (hace ' + (min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + (min % 60) + ' min') + ')' : '') +
      ' · ~' + r.km.toFixed(1).replace('.', ',') + ' km · termina ~' + hm(r.fin) + ' · con la demora de cada cliente' +
      (tarde ? ' · <b class="mal">' + tarde + ' fuera de ventana</b>' : venc ? '' : ' · todos en ventana') +
      (venc ? ' · ' + venc + (venc === 1 ? ' con la ventana ya vencida' : ' con la ventana ya vencida') : '') + '</p>';
    if (r.hoja && r.hoja.nTarde > r.nTarde) h += '<p class="opt-sub">Con el orden de la hoja de ruta quedaban ' + r.hoja.nTarde + ' fuera de ventana.</p>';
    if (r.sinUbicacion.length) h += '<p class="opt-sub">' + r.sinUbicacion.length + (r.sinUbicacion.length === 1 ? ' cliente no tiene ubicación y va al final.' : ' clientes no tienen ubicación y van al final.') + '</p>';
    if (viejo) h += '<p class="opt-sub mal">' + (nuevos ? 'Hay clientes nuevos en la hoja de ruta. ' : '') + 'Conviene recalcular.</p>';
    return h + '<div class="opt-acc"><button type="button" class="btn sec" id="b-opt">Recalcular desde mi ubicación</button><button type="button" class="btn sec" id="b-opt-ver">' + (st.verOpt ? 'Ver orden de la hoja' : 'Ver ruta óptima') + '</button></div></div>';
  }
  function lineaLlegada(c, x) {
    if (!x) return '<span class="cli-eta">' + (c.ll ? 'Fuera del cálculo: tocá Recalcular' : 'Sin ubicación') + '</span>';
    var pr = prioridadDe(c), t = (pr.w ? '<b class="prio">' + (pr.sup ? 'Súper' : '') + (pr.sup && pr.grande ? ' · ' : '') + (pr.grande ? pr.bultos + ' bultos' : '') + '</b> ' : '') + 'Llega ~' + hm(x.llega);
    if (x.est === 'espera') return '<span class="cli-eta medio">' + t + ' · abre ' + hm(x.inicio) + ', esperar ' + Math.round(x.inicio - x.llega) + ' min</span>';
    if (x.est === 'vencida') return '<span class="cli-eta mal">' + t + ' · ventana vencida' + (x.cierre ? ' (cerró ' + hm(x.cierre) + ')' : '') + '</span>';
    if (x.est === 'tarde') return '<span class="cli-eta mal">' + t + ' · fuera de ventana (+' + x.atraso + ' min)</span>';
    return '<span class="cli-eta bien">' + t + (x.est === 'ok' ? ' · en ventana' : '') + '</span>';
  }
  function importeTxt(n) { return '$ ' + Math.round(+n || 0).toLocaleString('es-AR'); }
  // ---------- total a cobrar: facturas menos notas de crédito ----------
  function esNotaCredito(f) { return /NOTA\s*(DE\s*)?CR[EÉ]D|N\.?\s*CR[EÉ]D|^N\.?C\.?[\s\-]|CREDITO/i.test(String(f.nro || '')) || +f.importe < 0; }
  // Descuentos aprobados hoy por el modulador para este cliente (su monto se resta del total a cobrar:
  // la nota de crédito que se emite después no viene en el reporte de repartos de Chess).
  function descuentosAprobados(cod) {
    return Object.keys(st.descuentos || {}).map(function (k) { var d = Object.assign({ id: k }, st.descuentos[k]); return d; })
      .filter(function (d) { return d.cliente === cod && d.estado === 'aprobado' && +d.monto > 0 && (!d.dia || d.dia === DIA); });
  }
  function totalCobrar(c) {
    var fs = c.facturas || [], desc = c.codigo ? descuentosAprobados(c.codigo).reduce(function (a, d) { return a + (+d.monto || 0); }, 0) : 0;
    var bruto = !fs.length ? Math.max(0, +c.importe || 0) : fs.reduce(function (a, f) { var m = Math.abs(+f.importe || 0); return a + (esNotaCredito(f) ? -m : m); }, 0);
    return bruto - desc;
  }
  function fichaParada(cod) {
    var p = paradasDeRuta(ruta())[cod], vis = visita(cod), ci = st.checkin;
    var h = '<div class="hoja-cab"><div><span class="cod">Parada obligatoria</span><h2>' + esc(p.nombre) + '</h2><p>' + esc(p.domicilio || '') + (p.localidad ? ', ' + esc(p.localidad) : '') + '</p>' +
      '<p class="ven">Horario: <b>' + esc(p.ventana || '') + '</b> · Antes del primer cliente de ' + esc(p.localidad || p.ciudad) + ' (' + (p.clientes || '') + ' clientes hoy)</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>';
    if (vis) h += '<p class="ya entregado">Control hecho a las ' + hhmm(vis.tLocal) + (vis.demora ? ' (' + String(vis.demora).replace('.', ',') + ' min)' : '') + '.</p>';
    else {
      if (ci && ci.cod === cod) h += '<div class="ci-activo"><span>En la oficina desde las ' + hhmm(ci.tIn) + '</span><b class="reloj-ci" data-t="' + ci.tIn + '">' + reloj(ci.tIn) + '</b><button type="button" class="ci-cancelar" data-ci-no>Cancelar check-in</button></div>';
      else h += '<button type="button" class="btn azul ancho ci-btn" data-ci>Check-in: llegué a bromatología</button>';
    }
    h += '<button type="button" class="btn ok grande ancho" data-ok>' + (vis ? 'Volver a marcar control hecho' : 'Control hecho') + '</button>' +
      (p.ll ? '<a class="btn sec ancho" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=' + p.ll[0] + ',' + p.ll[1] + '">Cómo llegar</a>' : '');
    abrirHoja(h);
    var bci = $hoja.querySelector('[data-ci]'); if (bci) bci.onclick = function () { checkIn(cod); fichaParada(cod); };
    var bno = $hoja.querySelector('[data-ci-no]'); if (bno) bno.onclick = function () { cerrarCheckin(); fichaParada(cod); };
    $hoja.querySelector('[data-ok]').onclick = function () { cargarVisita(cod, { estado: 'control' }); };
  }
  // ---------- últimas visitas no concretadas del cliente (ncCli/{cod}) ----------
  var ncHist = {};
  function htmlNcHist(cod) {
    var h = ncHist[cod];
    if (!h) { cargarNcHist(cod); return ''; }
    var l = Object.keys(h.v || {}).map(function (k) { return h.v[k]; }).filter(function (n) { return n && n.dia && !(n.dia === DIA && n.pat === st.pat); })
      .sort(function (a, b) { return String(b.dia).localeCompare(String(a.dia)) || (b.tLocal || 0) - (a.tLocal || 0); }).slice(0, 3);
    if (!l.length) return '';
    var EST = { revisita: 'se re-visitó', norevisitar: 'el modulador indicó no volver', gestion: 'en gestión' };
    return '<p class="nc-tit">Últimas visitas no concretadas</p><ul>' + l.map(function (n) {
      return '<li><b>' + esc(fechaCorta(n.dia)) + '</b> · ' + esc(n.motivo || 'Sin motivo') + (n.nota ? ': <i>' + esc(n.nota) + '</i>' : '') +
        '<small>' + esc([n.chofer, n.pat].filter(Boolean).join(' · ')) + (EST[n.estado] ? ' · ' + esc(EST[n.estado]) : '') + (n.respuesta ? ' · Modulador: ' + esc(n.respuesta) : '') + '</small></li>';
    }).join('') + '</ul>';
  }
  var ncCargando = {};
  function cargarNcHist(cod) {
    if (ncCargando[cod]) return;
    ncCargando[cod] = true;
    fb.get('ncCli/' + cod).then(function (v) { ncHist[cod] = { v: v || {} }; }, function () { ncHist[cod] = { v: {} }; }).then(function () {
      ncCargando[cod] = false;
      var el = document.getElementById('nc-hist');
      if (el && el.getAttribute('data-cod') === cod) el.innerHTML = htmlNcHist(cod);
    });
  }
  function fichaCliente(cod) {
    if (ruta() && paradasDeRuta(ruta())[cod]) return fichaParada(cod);
    var c = ruta().clientes[cod], vis = visita(cod);
    var facts = c.facturas || [];
    var h = '<div class="hoja-cab"><div><span class="cod">' + esc(cod) + '</span><h2>' + esc(c.nombre) + (c.pend ? ' <span class="chip-pend">Pendiente' + (typeof c.pend === 'string' ? ' del ' + fechaCorta(c.pend) : '') + '</span>' : '') + '</h2><p>' + esc(c.domicilio || '') + (c.localidad ? ', ' + esc(c.localidad) : '') + '</p>' +
      '<p class="ven">Ventana: <b>' + esc(c.ventana || 'Sin ventana') + '</b>' + (c.pago ? ' · Pago pendiente: <b>' + esc(c.pago) + '</b>' : '') + '</p>' +
      (st.hab && st.hab[cod] ? '<p class="ven hab">Suele recibir cerca de las <b>' + ('0' + Math.floor(st.hab[cod].m / 60)).slice(-2) + ':' + ('0' + Math.round(st.hab[cod].m % 60)).slice(-2) + '</b> <small>(últimas ' + st.hab[cod].n + ' entregas)</small></p>' : '') + '</div>' +
      '<button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      '<div class="nc-hist" id="nc-hist" data-cod="' + esc(cod) + '">' + htmlNcHist(cod) + '</div>';
    if (vis) h += '<p class="ya ' + vis.estado + '">' + TXT_EST[vis.estado] + (vis.motivo ? ': ' + esc(vis.motivo) : '') + (vis.nota ? ' (' + esc(vis.nota) + ')' : '') + ' a las ' + hhmm(vis.tLocal) + '.' + (vis.rechazadas && vis.rechazadas.length ? ' Facturas rechazadas: <b>' + esc(vis.rechazadas.join(', ')) + '</b>.' : '') + ' Podés corregirlo abajo.</p>';
    if (facts.length) {
      var nNC = facts.filter(esNotaCredito).length, dAp = descuentosAprobados(cod);
      h += '<div class="cobrar"><span>Total a cobrar</span><b>' + plata(totalCobrar(Object.assign({ codigo: cod }, c))) + '</b>' +
        (facts.length > 1 || dAp.length ? '<small>' + (facts.length - nNC) + (facts.length - nNC === 1 ? ' factura' : ' facturas') + (nNC ? ' menos ' + nNC + (nNC === 1 ? ' nota de crédito' : ' notas de crédito') : '') +
          (dAp.length ? ' menos ' + (dAp.length === 1 ? '1 descuento aprobado' : dAp.length + ' descuentos aprobados') : '') + ' · detalle abajo</small>' : '') + '</div>';
    }
    var nc = !vis && st.nc[cod];
    if (nc) h += '<p class="ya nc ' + nc.estado + '">' + textoNC(nc) + '</p>' + (nc.estado === 'gestion' || msjsNC(nc).length ? '<button type="button" class="btn morado-sec ancho" data-ver-nc>Abrir chat con el modulador</button>' : '');
    if (!vis) {
      var ci = st.checkin;
      if (ci && ci.cod === cod) h += '<div class="ci-activo"><span>En el cliente desde las ' + hhmm(ci.tIn) + '</span><b class="reloj-ci" data-t="' + ci.tIn + '">' + reloj(ci.tIn) + '</b>' +
        '<button type="button" class="ci-cancelar" data-ci-no>Cancelar check-in</button></div>';
      else h += '<button type="button" class="btn azul ancho ci-btn" data-ci>Check-in: llegué al cliente' + (ci ? '<small>Cierra el check-in de ' + esc((ruta().clientes[ci.cod] || {}).nombre || ci.cod) + '</small>' : '') + '</button>';
    }
    h += '<div class="acciones"><button type="button" class="btn ok grande" data-est="entregado">Entregado</button>' +
      '<button type="button" class="btn sec" data-est="parcial">Entrega parcial</button>' +
      '<button type="button" class="btn malo" data-est="modulado">No se entregó</button>' +
      '<button type="button" class="btn morado grande" data-nc>' + (nc ? 'Volver a avisar: visita no concretada' : 'Visita no concretada') + '</button></div>' +
      '<button type="button" class="btn amarillo ancho" data-desc>Pedir descuento para este cliente</button>' +
      '<button type="button" class="btn comodato ancho" data-com>Pedir comodato para este cliente</button>' +
      '<button type="button" class="btn pago ancho" data-pago>💵 Registrar pago</button>';
    var coms = comodatosDe(cod);
    h += pagosDe(cod).map(function (x) { return '<p class="ya pago' + (x.metodo === 'pendiente' ? ' pend' : '') + '">' + (x.correccion ? 'Transferencia corregida' : x.cobro ? 'Cobro registrado' : 'Pago registrado') + ' a las ' + hhmm(x.tLocal) + ': ' + esc(textoPago(x)) + (x.nota ? ' (' + esc(x.nota) + ')' : '') + '.</p>'; }).join('');
    if (conPagoPendiente(cod)) h += '<button type="button" class="btn ok ancho" data-cobro>💵 Ya pagó: registrar el cobro</button>';
    var upg = ultimoPago(cod);
    if (upg && (upg.metodo === 'transferencia' || upg.metodo === 'mixto') && upg.comp) h += '<button type="button" class="btn sec ancho" data-corregir>✏ Corregir monto de transferencia</button>';
    if (coms.length) h += coms.map(function (x) { return '<p class="ya comodato">Comodato pedido a las ' + hhmm(x.tLocal) + ': ' + esc(x.items.map(function (i) { return i.cantidad + ' ' + i.art; }).join(', ')) + '.</p>'; }).join('');
    var telWa = telWhatsapp(c), avi = avisoDe(cod);
    if (!vis && avi) h += '<p class="ya avisado">Avisado por WhatsApp a las ' + hhmm(avi.tLocal) + ' (llegada ' + esc(avi.hora) + ')' + (avi.veces > 1 ? ' · ' + avi.veces + ' veces' : '') + '.</p>';
    if (!vis) h += telWa ? '<button type="button" class="btn wa ancho" data-wa><svg class="wa-ico" viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M16 3C8.8 3 3 8.7 3 15.8c0 2.5.7 4.9 2 7L3 29l6.4-2c2 1.1 4.3 1.7 6.6 1.7 7.2 0 13-5.7 13-12.8S23.2 3 16 3zm0 23.4c-2.1 0-4.1-.6-5.9-1.7l-.4-.3-3.8 1.2 1.2-3.7-.3-.4c-1.2-1.8-1.9-3.9-1.9-6 0-5.9 4.9-10.6 11-10.6s11 4.8 11 10.6-4.9 10.9-10.9 10.9zm6-7.9c-.3-.2-1.9-1-2.2-1.1-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.4-.5-2.6-1.6-1-.9-1.6-1.9-1.8-2.2-.2-.3 0-.5.1-.7l.5-.6c.2-.2.2-.4.3-.6.1-.2 0-.4 0-.6l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.7s1.2 3.2 1.4 3.4c.2.2 2.4 3.6 5.8 5 .8.3 1.4.5 1.9.7.8.3 1.5.2 2.1.1.6-.1 1.9-.8 2.2-1.5.3-.7.3-1.4.2-1.5-.1-.2-.3-.3-.6-.4z"/></svg>' + (avi ? 'Avisar de nuevo por WhatsApp' : 'Avisar próximo cliente en ruta') + '</button>'
      : '<button type="button" class="btn wa ancho" disabled><svg class="wa-ico" viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M16 3C8.8 3 3 8.7 3 15.8c0 2.5.7 4.9 2 7L3 29l6.4-2c2 1.1 4.3 1.7 6.6 1.7 7.2 0 13-5.7 13-12.8S23.2 3 16 3zm0 23.4c-2.1 0-4.1-.6-5.9-1.7l-.4-.3-3.8 1.2 1.2-3.7-.3-.4c-1.2-1.8-1.9-3.9-1.9-6 0-5.9 4.9-10.6 11-10.6s11 4.8 11 10.6-4.9 10.9-10.9 10.9zm6-7.9c-.3-.2-1.9-1-2.2-1.1-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.4-.5-2.6-1.6-1-.9-1.6-1.9-1.8-2.2-.2-.3 0-.5.1-.7l.5-.6c.2-.2.2-.4.3-.6.1-.2 0-.4 0-.6l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.7s1.2 3.2 1.4 3.4c.2.2 2.4 3.6 5.8 5 .8.3 1.4.5 1.9.7.8.3 1.5.2 2.1.1.6-.1 1.9-.8 2.2-1.5.3-.7.3-1.4.2-1.5-.1-.2-.3-.3-.6-.4z"/></svg>Avisar por WhatsApp: sin celular en la base</button>';
    var tels = c.tel || [];
    if (tels.length) h += tels.map(function (t) { return '<a class="btn sec ancho llamar" href="tel:' + esc(t.n) + '">Llamar al cliente <small>' + esc(formatoTel(t.t)) + (tels.length > 1 ? (t.movil ? ' · móvil' : ' · fijo') : '') + '</small></a>'; }).join('');
    else h += '<button type="button" class="btn sec ancho" disabled>Sin teléfono cargado en la base</button>';
    if (c.ll) h += '<a class="btn sec ancho" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=' + c.ll[0] + ',' + c.ll[1] + '">Cómo llegar (Google Maps)</a>';
    if (facts.length) {
      var hayNC = facts.some(esNotaCredito);
      var dAp2 = descuentosAprobados(cod);
      h += '<h3>' + (hayNC || dAp2.length ? 'Facturas, notas de crédito y descuentos' : 'Facturas') + '</h3>' + dAp2.map(function (d) {
        return '<div class="fact desc-ap"><b>Descuento aprobado <small>' + esc(d.motivo || '') + '</small></b><span>− ' + plata(+d.monto) + '</span></div>';
      }).join('') + facts.map(function (f) {
        var nc = esNotaCredito(f);
        return '<details class="fact' + (nc ? ' nc' : '') + '"><summary><b>' + esc(f.nro) + (nc ? ' <small>Nota de crédito</small>' : '') + '</b><span>' + (nc ? '− ' + plata(Math.abs(+f.importe || 0)) : importeTxt(f.importe)) + '</span></summary><table><tr><th>SKU</th><th class="r">Bultos</th><th class="r">Importe</th></tr>' +
          (f.items || []).map(function (it) { return '<tr><td>' + esc(it.sku) + (it.desc ? ' <small>' + esc(it.desc) + '</small>' : '') + '</td><td class="r">' + esc(it.bultos) + '</td><td class="r">' + importeTxt(it.importe) + '</td></tr>'; }).join('') + '</table></details>';
      }).join('');
    }
    abrirHoja(h);
    Array.prototype.forEach.call($hoja.querySelectorAll('[data-est]'), function (b) {
      b.onclick = function () {
        var e = b.getAttribute('data-est');
        if (e === 'modulado') return fichaModulacion(cod);
        if ((e === 'entregado' || e === 'parcial') && faltaPago(cod)) return formPago(cod, null, e);
        if (e === 'parcial') return fichaParcial(cod);
        cargarVisita(cod, { estado: e });
      };
    });
    $hoja.querySelector('[data-desc]').onclick = function () { formDescuento({ cliente: cod }); };
    $hoja.querySelector('[data-com]').onclick = function () { formComodato(cod); };
    $hoja.querySelector('[data-pago]').onclick = function () { formPago(cod); };
    var bco = $hoja.querySelector('[data-cobro]'); if (bco) bco.onclick = function () { formPago(cod, null, null, null, true); };
    var bcr = $hoja.querySelector('[data-corregir]'); if (bcr) bcr.onclick = function () { corregirTransf(cod); };
    var bvn = $hoja.querySelector('[data-ver-nc]'); if (bvn) bvn.onclick = function () { cerrarHoja(); setTimeout(function () { verVista('nc'); var x = document.getElementById('nc-' + cod); if (x) x.scrollIntoView({ block: 'start' }); }, 120); };
    $hoja.querySelector('[data-nc]').onclick = function () { fichaNoConcretada(cod); };
    var bwa = $hoja.querySelector('[data-wa]'); if (bwa) bwa.onclick = function () { avisoWhatsapp(cod); };
    var bci = $hoja.querySelector('[data-ci]'); if (bci) bci.onclick = function () { checkIn(cod); fichaCliente(cod); };
    var bno = $hoja.querySelector('[data-ci-no]'); if (bno) bno.onclick = function () { cerrarCheckin(); fichaCliente(cod); };
  }

  // ---------- check-in: mide la demora en cada cliente (de "llegué" a marcar el estado) ----------
  function reloj(t) { var s = Math.max(0, Math.floor((Date.now() - t) / 1000)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
  function checkIn(cod) {
    st.checkin = { dia: DIA, pat: st.pat, cod: cod, tIn: Date.now() };
    guardar('ldAppCheckin', st.checkin);
    fb.encolar('patch', 'dias/' + DIA + '/sesiones/' + st.pat, { checkin: { cod: cod, tIn: st.checkin.tIn } });
    avisar('Check-in hecho. El tiempo corre hasta que marques cómo terminó la visita.');
    actualizarSeguimientos({ cod: cod, estado: 'en_el_lugar' }, true);
    actualizarSeguimientos(null, true);
    pintarTodo();
  }
  function cerrarCheckin() {
    st.checkin = null;
    guardar('ldAppCheckin', null);
    fb.encolar('patch', 'dias/' + DIA + '/sesiones/' + st.pat, { checkin: null });
    pintarTodo();
  }
  // Devuelve { tCheckin, demora (min) } si había check-in en ese cliente, y lo cierra.
  function cerrarDemora(cod) {
    var ci = st.checkin;
    if (!ci || ci.cod !== cod) return {};
    var r = { tCheckin: ci.tIn, demora: Math.round((Date.now() - ci.tIn) / 6000) / 10 };
    cerrarCheckin();
    return r;
  }
  setInterval(function () {
    Array.prototype.forEach.call(document.querySelectorAll('.reloj-ci'), function (el) { el.textContent = reloj(+el.getAttribute('data-t')); });
  }, 1000);

  // ---------- aviso por WhatsApp al próximo cliente ----------
  // Número para WhatsApp: el móvil de la base (+549…) sin el "+". Si no hay móvil, el primero que haya.
  function telWhatsapp(c) {
    var t = (c.tel || []).filter(function (x) { return x.movil; })[0] || (c.tel || [])[0];
    return t ? String(t.n).replace(/\D/g, '') : '';
  }
  // Hora estimada de llegada: desde la ubicación actual (GPS) en línea recta × 1,3 a 25 km/h; si no hay GPS,
  // la de la ruta óptima; si tampoco, en 15 min. Se redondea a los 5 minutos siguientes.
  function etaCliente(c) {
    var t = null, ahora = Date.now();
    if (st.gps.ll && c.ll && Date.now() - (st.gps.t || 0) < 15 * 6e4 && window.LTOptimo) {
      var km = LTOptimo.matrizRecta([st.gps.ll, c.ll]).km[0][1];
      t = ahora + Math.max(3, km / 25 * 60) * 6e4;
    } else if (st.opt && st.opt.res.llegadas[c.codigo]) {
      var m = st.opt.res.llegadas[c.codigo].llega, d = new Date(); d.setHours(0, 0, 0, 0);
      t = Math.max(ahora + 5 * 6e4, d.getTime() + m * 6e4);
    } else t = ahora + 15 * 6e4;
    return Math.ceil(t / 3e5) * 3e5;
  }
  function avisoDe(cod) { return (leer('ldAppAvisos', {})[DIA + '|' + st.pat] || {})[cod] || null; }
  function plata(n) { return '$ ' + Math.round(n || 0).toLocaleString('es-AR'); }
  function montoDe(c) { return totalCobrar(c); }
  function textoAviso(c, hora, link) {
    return 'Hola, nos comunicamos de Logística Total S.R.L., su pedido está en camino, llegará a las ' + hora + '. ' +
      'Recordá tener listo ' + plata(montoDe(c)) + (c.cajones ? ' y ' + c.cajones + (c.cajones === 1 ? ' cajón con sus botellas retornables' : ' cajones con sus botellas retornables') : '') + '.' +
      '\n\nRecordá que el máximo permitido de pago en efectivo, si está habilitado en su zona, es de $500.000.' +
      '\n🔴 Zonas *solo pago electrónico*:\n• Senillosa\n• Cinco Saltos' +
      '\n\nAlias de la empresa: *logisticatotal.macro*' + // entre asteriscos: WhatsApp lo muestra en negrita
      (link ? '\n\nSeguí tu pedido en vivo: ' + link +
        '\n\n🔔 ¿Querés que te avisemos automáticamente cuando tu pedido salga en reparto? Abrí el link, tocá *AVISAME* y después *Permitir*. (En iPhone: primero Compartir → Agregar a inicio y abrilo desde ese ícono.)' : '') + '\n\nGracias';
  }

  // ---------- seguimiento en vivo para el cliente (página pública con el token del link) ----------
  // seguimiento/{token} = { dia, pat, cod, cliente, domicilio, ll, ventana, monto, cajones, estado, eta, antes, camion, actualizado }
  // estado: en_camino | en_el_lugar | entregado | parcial | no_entregado | no_concretada
  function tokenNuevo() {
    var a = new Uint8Array(18), abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', t = '';
    (window.crypto || window.msCrypto).getRandomValues(a);
    for (var i = 0; i < a.length; i++) t += abc[a[i] % abc.length];
    return t;
  }
  function linkSeguimiento(token) { return location.origin + location.pathname.replace(/app\/(index\.html)?$/, '') + 'seguimiento/?t=' + token; }
  function avisosHoy() { return leer('ldAppAvisos', {})[DIA + '|' + st.pat] || {}; }
  // Avisos que mandó un vendedor desde su app (dias/D/avisosVend/PAT/COD): el chofer mantiene al día esos
  // links de seguimiento igual que los suyos. Si el chofer ya tenía su propio link, el del vendedor va como extra.
  function sumarAvisosVend(av) {
    var todo = leer('ldAppAvisos', {}), k = DIA + '|' + st.pat, mio = Object.assign({}, todo[k] || {}), cambio = false;
    Object.keys(av || {}).forEach(function (cod) {
      var v = av[cod]; if (!v || !v.token) return;
      var m = mio[cod];
      if (!m || !m.token) { mio[cod] = Object.assign({}, m || {}, { token: v.token, tLocal: (m && m.tLocal) || v.tLocal, hora: (m && m.hora) || v.hora, veces: (m && m.veces) || 0, vend: true }); cambio = true; }
      else if (m.token !== v.token && (m.extra || []).indexOf(v.token) < 0) { m.extra = (m.extra || []).concat(v.token); cambio = true; }
    });
    if (cambio) { var x = {}; x[k] = mio; guardar('ldAppAvisos', x); }
  }
  // Orden de los pendientes (ruta óptima si la hay; si no, la hoja de ruta) y llegada estimada a cada uno
  // desde la ubicación actual: manejo en línea recta × 1,3 a 25 km/h más la demora por cliente.
  function etasPendientes() {
    var pend = soloClientes().filter(function (c) { return !visita(c.codigo); });
    pend = st.opt ? ordenOptimo(pend) : pend.sort(function (a, b) { return (a.n || 0) - (b.n || 0); });
    if (st.checkin) pend.sort(function (a, b) { return (b.codigo === st.checkin.cod) - (a.codigo === st.checkin.cod); });
    var t = Date.now(), pos = st.gps.ll, dem = servicioMin(), out = {};
    pend.forEach(function (c, i) {
      if (st.checkin && st.checkin.cod === c.codigo) { t = Math.max(t, st.checkin.tIn + dem * 6e4); out[c.codigo] = { antes: i, eta: st.checkin.tIn }; if (c.ll) pos = c.ll; return; }
      if (pos && c.ll) t += metros(pos, c.ll) / 1000 * 1.3 / 25 * 36e5;
      out[c.codigo] = { antes: i, eta: Math.ceil(t / 3e5) * 3e5 };
      t += dem * 6e4;
      if (c.ll) pos = c.ll;
    });
    return out;
  }
  // Actualiza las páginas de seguimiento de los clientes avisados de este camión.
  // fin: { cod, estado, motivo } para el cliente que se acaba de visitar.
  var ultSeg = 0;
  function actualizarSeguimientos(fin, forzar) {
    if (!st.pat) return;
    var av = avisosHoy(), cods = Object.keys(av).filter(function (k) { return av[k].token && !av[k].cerrado; });
    if (!cods.length) return;
    if (!forzar && !fin && Date.now() - ultSeg < 60000) return;
    ultSeg = Date.now();
    var etas = etasPendientes(), cam = st.gps.ll && Date.now() - (st.gps.t || 0) < 5 * 6e4 ? { lat: st.gps.ll[0], lng: st.gps.ll[1], t: st.gps.t } : null;
    var cambio = false;
    cods.forEach(function (cod) {
      [av[cod].token].concat(av[cod].extra || []).forEach(function (tok) { seguir(cod, tok); });
    });
    function seguir(cod, tok) {
      var ruta0 = 'seguimiento/' + tok;
      if (fin && fin.cod === cod) {
        var llego = fin.estado === 'en_el_lugar';
        fb.encolar('patch', ruta0, llego ? { estado: 'en_el_lugar', tLlego: Date.now(), camion: null, eta: null, actualizado: Date.now() }
          : { estado: fin.estado, motivo: fin.motivo || null, tFin: Date.now(), camion: null, eta: null, actualizado: Date.now() });
        if (!llego) { av[cod].cerrado = true; cambio = true; }
        return;
      }
      var e = etas[cod];
      if (!e) return; // ya visitado
      var enLugar = st.checkin && st.checkin.cod === cod;
      fb.encolar('patch', ruta0, { estado: enLugar ? 'en_el_lugar' : 'en_camino', eta: enLugar ? null : e.eta, antes: e.antes, camion: e.antes <= 3 && !enLugar ? cam : null, actualizado: Date.now() });
    }
    if (cambio) { var todo = leer('ldAppAvisos', {}); todo[DIA + '|' + st.pat] = av; guardar('ldAppAvisos', todo); }
  }
  function avisoWhatsapp(cod) {
    var c = Object.assign({ codigo: cod }, ruta().clientes[cod]), tel = telWhatsapp(c);
    var hora = hhmm(etaCliente(c));
    abrirHoja('<div class="hoja-cab"><div><span class="cod">' + esc(cod) + '</span><h2>Avisar que vas en camino</h2><p>' + esc(c.nombre) + ' · ' + esc(formatoTel(tel.replace(/^549?/, ''))) + '</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      '<label class="campo">Hora estimada de llegada<input type="time" id="wa-hora" value="' + hora + '"></label>' +
      '<p class="sub">Mensaje que se va a abrir en WhatsApp (lo enviás vos desde ahí):</p><p class="wa-prev" id="wa-prev"></p>' +
      '<button type="button" class="btn wa grande ancho" id="wa-ir"><svg class="wa-ico" viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M16 3C8.8 3 3 8.7 3 15.8c0 2.5.7 4.9 2 7L3 29l6.4-2c2 1.1 4.3 1.7 6.6 1.7 7.2 0 13-5.7 13-12.8S23.2 3 16 3zm0 23.4c-2.1 0-4.1-.6-5.9-1.7l-.4-.3-3.8 1.2 1.2-3.7-.3-.4c-1.2-1.8-1.9-3.9-1.9-6 0-5.9 4.9-10.6 11-10.6s11 4.8 11 10.6-4.9 10.9-10.9 10.9zm6-7.9c-.3-.2-1.9-1-2.2-1.1-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.4-.5-2.6-1.6-1-.9-1.6-1.9-1.8-2.2-.2-.3 0-.5.1-.7l.5-.6c.2-.2.2-.4.3-.6.1-.2 0-.4 0-.6l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.7s1.2 3.2 1.4 3.4c.2.2 2.4 3.6 5.8 5 .8.3 1.4.5 1.9.7.8.3 1.5.2 2.1.1.6-.1 1.9-.8 2.2-1.5.3-.7.3-1.4.2-1.5-.1-.2-.3-.3-.6-.4z"/></svg>Abrir WhatsApp</button>');
    var inp = document.getElementById('wa-hora'), prev = document.getElementById('wa-prev');
    var anterior = avisosHoy()[cod], token = anterior && anterior.token && !anterior.cerrado ? anterior.token : tokenNuevo(), link = linkSeguimiento(token);
    var pintarPrev = function () { prev.textContent = textoAviso(c, inp.value || hora, link); };
    inp.oninput = pintarPrev; pintarPrev();
    document.getElementById('wa-ir').onclick = function () {
      var url = 'https://wa.me/' + tel + '?text=' + encodeURIComponent(textoAviso(c, inp.value || hora, link));
      window.open(url, '_blank');
      // Página de seguimiento del cliente (lectura pública solo con el token del link).
      var etaIni = (function () { var p = (inp.value || hora).split(':'), d = new Date(); d.setHours(+p[0], +p[1], 0, 0); return d.getTime(); })();
      var e0 = etasPendientes()[cod] || {};
      fb.encolar('put', 'seguimiento/' + token, {
        v: 1, dia: DIA, pat: st.pat, cod: cod, cliente: c.nombre || '', domicilio: [c.domicilio, c.localidad].filter(Boolean).join(', '), ll: c.ll || null, ventana: c.ventana || '',
        monto: Math.round(montoDe(c)), cajones: c.cajones || 0, estado: 'en_camino', eta: etaIni, antes: e0.antes != null ? e0.antes : null,
        camion: st.gps.ll ? { lat: st.gps.ll[0], lng: st.gps.ll[1], t: st.gps.t || Date.now() } : null, creado: fb.AHORA, actualizado: Date.now(), uid: fb.sesion().uid,
      });
      // Registro del aviso (el Tablero cuenta los avisos de cada chofer).
      var av = leer('ldAppAvisos', {}), k = DIA + '|' + st.pat, prev = (av[k] || {})[cod];
      var rec = { tLocal: Date.now(), hora: inp.value || hora, veces: (prev && prev.veces || 0) + 1, token: token };
      av = {}; av[k] = Object.assign({}, (leer('ldAppAvisos', {})[k] || {})); av[k][cod] = rec; // solo se guarda el día y camión actuales
      guardar('ldAppAvisos', av);
      fb.encolar('patch', 'dias/' + DIA + '/sesiones/' + st.pat + '/avisos/' + cod, { tLocal: rec.tLocal, hora: rec.hora, veces: rec.veces, t: fb.AHORA });
      cerrarHoja();
      pintarTodo();
    };
  }

  // ---------- visita no concretada (el modulador decide si se re-visita) ----------
  var MOTIVOS_NC = ['Cerrado', 'Camino intransitable', 'Sin dinero'];
  function formatoTel(d) { return d.length === 10 ? d.slice(0, 3) + ' ' + d.slice(3, 6) + '-' + d.slice(6) : d; }
  function textoNC(n) {
    var base = 'Visita no concretada (' + esc(n.motivo) + (n.nota ? ': ' + esc(n.nota) : '') + ') a las ' + hhmm(n.tLocal);
    if (n.estado === 'revisita') return base + '. <b>Re-visita confirmada</b>' + (n.respuesta ? ': ' + esc(n.respuesta) : '') + '.';
    if (n.estado === 'norevisitar') return base + '. <b>El modulador indicó no volver</b>' + (n.respuesta ? ': ' + esc(n.respuesta) : '') + '. Marcá "No se entregó".';
    if (n.estado === 'gestion') return base + '. <b>El modulador la está gestionando.</b> Respondé por el chat en "No concretadas".';
    return base + '. Esperando la respuesta del modulador.';
  }
  function lineaNC(cod) {
    var n = !visita(cod) && st.nc[cod];
    if (!n) return '';
    var t = n.estado === 'revisita' ? 'Re-visitar: confirmado por el modulador' : n.estado === 'norevisitar' ? 'No re-visitar: marcá No se entregó' : n.estado === 'gestion' ? 'En gestión: mirá el chat en No concretadas' : 'No concretada (' + n.motivo + '): esperando al modulador';
    return '<span class="cli-nc ' + n.estado + '">' + esc(t) + '</span>';
  }
  function fichaNoConcretada(cod) {
    var c = ruta().clientes[cod], prev = st.nc[cod];
    abrirHoja('<div class="hoja-cab"><div><span class="cod">' + esc(cod) + '</span><h2>Visita no concretada</h2><p>' + esc(c.nombre) + '</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      '<p class="sub">Le llega un aviso al modulador para que intente salvar la entrega y te confirme si volvés a pasar.</p>' +
      '<label class="campo">Comentario (opcional)<textarea id="nota" rows="2" placeholder="Por ejemplo: persiana baja, nadie atiende el teléfono"></textarea></label>' +
      '<div class="nc-foto" id="nc-foto"></div>' +
      '<p class="sub">¿Qué pasó?</p><div class="motivos">' + MOTIVOS_NC.map(function (m) { return '<button type="button" class="btn morado motivo" data-m="' + esc(m) + '">' + esc(m) + '</button>'; }).join('') + '</div>');
    // Foto opcional (por ejemplo, del local cerrado): se achica y va a comprobantes/{id}, como los de pago.
    var foto = null, prepFoto = false, $f = document.getElementById('nc-foto');
    var pintarFoto = function () {
      $f.innerHTML = prepFoto ? '<p class="sub">Preparando la foto…</p>'
        : foto ? '<div class="nc-foto-ok"><img alt="Foto cargada" src="data:' + foto.tipo + ';base64,' + foto.datos + '"><span>Foto lista</span><button type="button" class="btn-link" id="nc-foto-q">Quitar</button></div>'
        : '<label class="btn sec ancho">📷 Sacar foto (opcional)<input type="file" accept="image/*" capture="environment" id="nc-foto-in" hidden></label>';
      var q = document.getElementById('nc-foto-q'); if (q) q.onclick = function () { foto = null; pintarFoto(); };
      var inp = document.getElementById('nc-foto-in');
      if (inp) inp.onchange = function () {
        var a0 = inp.files && inp.files[0]; if (!a0) return;
        prepFoto = true; pintarFoto();
        leerComprobante(a0).then(function (x) { foto = x; }, function (e) { avisar(e.message, true); }).then(function () { prepFoto = false; pintarFoto(); });
      };
    };
    pintarFoto();
    Array.prototype.forEach.call($hoja.querySelectorAll('.motivo'), function (b) {
      b.onclick = function () {
        if (prepFoto) { avisar('Esperá a que termine de prepararse la foto.', true); return; }
        var dm = cerrarDemora(cod);
        var rec = {
          motivo: b.getAttribute('data-m'), nota: document.getElementById('nota').value.trim() || null, estado: 'pendiente',
          intento: (prev && prev.intento || 0) + 1, cliente: c.nombre, pat: st.pat, dia: DIA, tCheckin: dm.tCheckin || null, demora: dm.demora != null ? dm.demora : null,
          tLocal: Date.now(), t: fb.AHORA, uid: fb.sesion().uid, usuario: fb.sesion().usuario, chofer: st.perfil.nombre || fb.sesion().usuario,
        };
        if (foto) {
          var idF = idComp();
          rec.foto = { id: idF, tipo: foto.tipo, kb: Math.round(foto.datos.length * 0.75 / 1024) };
          fb.encolar('put', 'comprobantes/' + idF, { tipo: foto.tipo, nombre: foto.nombre, datos: foto.datos, dia: DIA, pat: st.pat, cliente: cod, uso: 'nc', uid: fb.sesion().uid, t: fb.AHORA });
        }
        fb.encolar('put', 'dias/' + DIA + '/noconcretadas/' + st.pat + '/' + cod, rec);
        // Historial del cliente (lo muestra la ficha en "Últimas visitas no concretadas").
        fb.encolar('put', 'ncCli/' + cod + '/' + DIA + '_' + st.pat, { dia: DIA, pat: st.pat, motivo: rec.motivo, nota: rec.nota, chofer: rec.chofer, estado: 'pendiente', tLocal: rec.tLocal });
        actualizarSeguimientos({ cod: cod, estado: 'no_concretada', motivo: rec.motivo }, true);
        st.nc[cod] = rec;
        cerrarHoja();
        avisar('Aviso enviado al modulador. Seguí con el próximo cliente; te avisamos cuando responda.');
        pintarTodo();
      };
    });
  }
  function fichaModulacion(cod) {
    var c = ruta().clientes[cod];
    abrirHoja('<div class="hoja-cab"><div><span class="cod">' + esc(cod) + '</span><h2>No se entregó</h2><p>' + esc(c.nombre) + '</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      '<p class="sub">¿Por qué no se pudo entregar?</p><div class="motivos">' + MOTIVOS_NO.map(function (m) { return '<button type="button" class="btn sec motivo" data-m="' + esc(m) + '">' + esc(m) + '</button>'; }).join('') + '</div>' +
      '<label class="campo">Detalle (opcional)<textarea id="nota" rows="2" placeholder="Por ejemplo: vuelvo a pasar a la tarde"></textarea></label>');
    Array.prototype.forEach.call($hoja.querySelectorAll('.motivo'), function (b) {
      b.onclick = function () {
        var m = b.getAttribute('data-m'), nota = document.getElementById('nota').value.trim();
        if (m === 'Otro' && !nota) { avisar('Contá el motivo en el detalle.', true); document.getElementById('nota').focus(); return; }
        cargarVisita(cod, { estado: 'modulado', motivo: m, nota: nota });
      };
    });
  }
  // Entrega parcial: el cliente rechaza una o más facturas. El chofer marca cuáles SÍ entregó;
  // las que quedan sin marcar van al modulador como rechazo a efectuar.
  function fichaParcial(cod) {
    var c = ruta().clientes[cod], fs = (c.facturas || []).filter(function (f) { return !esNotaCredito(f); });
    var cab = '<div class="hoja-cab"><div><span class="cod">' + esc(cod) + '</span><h2>Entrega parcial</h2><p>' + esc(c.nombre) + '</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>';
    if (fs.length < 2) {
      // Con una sola factura no hay facturas para elegir: se describe qué no se entregó.
      abrirHoja(cab + (fs.length ? '<p class="sub">Este cliente tiene una sola factura. Si rechazó todo, usá "No se entregó".</p>' : '') +
        '<label class="campo">¿Qué no se entregó y por qué?<textarea id="nota" rows="3" placeholder="Por ejemplo: 2 bultos de 7790895000997, sin stock en el camión"></textarea></label>' +
        '<button type="button" class="btn ok grande ancho" id="b-parcial">Guardar entrega parcial</button>');
      document.getElementById('b-parcial').onclick = function () {
        var nota = document.getElementById('nota').value.trim();
        if (!nota) { avisar('Contá qué no se entregó.', true); return; }
        cargarVisita(cod, { estado: 'parcial', nota: nota });
      };
      return;
    }
    abrirHoja(cab + '<fieldset class="campo sel-facts"><legend>Seleccioná las facturas entregadas</legend>' +
      fs.map(function (f, i) { return '<label class="sel-fact"><input type="checkbox" data-fi="' + i + '"><span><b>' + esc(f.nro) + '</b><small>' + plata(Math.abs(+f.importe || 0)) + '</small></span></label>'; }).join('') +
      '</fieldset><p class="sub" id="pp-res" aria-live="polite"></p>' +
      '<label class="campo">Motivo del rechazo (opcional)<textarea id="nota" rows="2" placeholder="Por ejemplo: el cliente no pidió la factura de gaseosas"></textarea></label>' +
      '<button type="button" class="btn ok grande ancho" id="b-parcial">Guardar entrega parcial</button>');
    var marcadas = function () { return Array.prototype.filter.call($hoja.querySelectorAll('[data-fi]'), function (x) { return x.checked; }).map(function (x) { return fs[+x.getAttribute('data-fi')]; }); };
    var res = function () {
      var m = marcadas(), r = fs.length - m.length, el = document.getElementById('pp-res');
      el.textContent = m.length ? m.length + ' entregada' + (m.length === 1 ? '' : 's') + ' (' + plata(m.reduce(function (a, f) { return a + Math.abs(+f.importe || 0); }, 0)) + ') · ' + r + ' rechazada' + (r === 1 ? '' : 's') : 'Marcá las facturas que el cliente recibió.';
    };
    Array.prototype.forEach.call($hoja.querySelectorAll('[data-fi]'), function (x) { x.onchange = res; });
    res();
    document.getElementById('b-parcial').onclick = function () {
      var m = marcadas(), nota = document.getElementById('nota').value.trim();
      if (!m.length) { avisar('Marcá al menos una factura entregada. Si rechazó todo, usá "No se entregó".', true); return; }
      if (m.length === fs.length) { avisar('Marcaste todas las facturas: eso es una entrega completa. Usá "Entregado".', true); return; }
      var rech = fs.filter(function (f) { return m.indexOf(f) < 0; });
      cargarVisita(cod, { estado: 'parcial', nota: nota || null, entregadas: m.map(function (f) { return f.nro; }), rechazadas: rech.map(function (f) { return f.nro; }),
        importeRech: Math.round(rech.reduce(function (a, f) { return a + Math.abs(+f.importe || 0); }, 0) * 100) / 100 });
    };
  }
  function cargarVisita(cod, v) {
    var x = { estado: v.estado, motivo: v.motivo || null, nota: v.nota || null, entregadas: v.entregadas || null, rechazadas: v.rechazadas || null, importeRech: v.importeRech != null ? v.importeRech : null, tLocal: Date.now(), t: fb.AHORA, uid: fb.sesion().uid, usuario: fb.sesion().usuario, ll: st.gps.ll || null, acc: st.gps.acc ? Math.round(st.gps.acc) : null };
    var dm = cerrarDemora(cod);
    if (dm.tCheckin) {
      x.tCheckin = dm.tCheckin; x.demora = dm.demora;
      // Historial de demoras del cliente: el Tablero lo usa para estimar la demora de las próximas visitas.
      if (v.estado !== 'modulado') fb.encolar('post', 'demoras/' + cod, { d: dm.demora, dia: DIA, pat: st.pat, t: fb.AHORA });
    }
    st.local[cod] = x;
    fb.encolar('put', 'dias/' + DIA + '/visitas/' + st.pat + '/' + cod, x);
    // Hora de la entrega exitosa (para la hora habitual del cliente en la ruta óptima); si se corrige a otro estado, se saca.
    if (!/^BROMA-/.test(cod) && v.estado !== 'control') {
      var dEnt = new Date(x.tLocal);
      fb.encolar('put', 'horasEntrega/' + cod + '/' + DIA + '_' + st.pat, v.estado === 'entregado' || v.estado === 'parcial' ? { m: dEnt.getHours() * 60 + dEnt.getMinutes(), dia: DIA } : null);
    }
    actualizarSeguimientos({ cod: cod, estado: v.estado === 'modulado' ? 'no_entregado' : v.estado, motivo: v.estado === 'modulado' ? v.motivo : null }, true);
    cerrarHoja();
    avisar(TXT_EST[v.estado] + ' guardado.');
    pintarTodo();
  }

  // ---------- descuentos ----------
  function misDescuentos() {
    var uid = fb.sesion() && fb.sesion().uid;
    return Object.keys(st.descuentos || {}).map(function (k) { var d = st.descuentos[k]; d.id = k; return d; })
      .filter(function (d) { return d.uid === uid && d.dia === DIA; })
      .sort(function (a, b) { return (b.tLocal || 0) - (a.tLocal || 0); });
  }
  function marcarVistos() {
    var vistos = leer('ldAppDescVistos', {});
    misDescuentos().forEach(function (d) { if (d.estado !== 'pendiente') vistos[d.id] = 1; });
    guardar('ldAppDescVistos', vistos);
  }
  function pintarDescuentos() {
    var v = document.getElementById('v-desc');
    if (!v) return;
    var vistos = leer('ldAppDescVistos', {});
    var lista = misDescuentos();
    lista.forEach(function (d) { d.visto = !!vistos[d.id]; });
    var pend = leer('ldAppDescLocal', []).filter(function (d) { return d.dia === DIA && !lista.some(function (x) { return x.tLocal === d.tLocal; }); });
    var h = '<button type="button" class="btn prim grande ancho" id="b-nuevo-desc">Nuevo pedido de descuento</button>';
    if (!lista.length && !pend.length) h += '<p class="vacio">Todavía no pediste descuentos ' + (DIA === HOY ? 'hoy' : 'el ' + fechaCorta(DIA)) + '. El modulador los responde desde el Tablero y la respuesta aparece acá.</p>';
    h += '<ul class="descs">' + pend.concat(lista).map(function (d) {
      var est = d.id ? d.estado : 'sinenviar';
      return '<li class="desc ' + est + '"><div class="d-cab"><b>' + esc(d.nombreCliente || d.cliente) + '</b><span class="pill ' + est + '">' + { pendiente: 'Esperando respuesta', aprobado: 'Aprobado', rechazado: 'Rechazado', sinenviar: 'Sin enviar' }[est] + '</span></div>' +
        '<p>Factura ' + esc(d.factura) + (d.items && d.items.length ? '</p><ul class="d-items">' + d.items.map(function (x) { return '<li>' + esc(x.sku + (x.desc ? ' · ' + x.desc : '')) + ' — <b>' + esc(cantTexto(x)) + '</b></li>'; }).join('') + '</ul><p>' : ' · SKU ' + esc(d.sku) + ' · ' + esc(d.cantidad) + ' u.') + '</p><p class="mot">' + esc(d.motivo) + (d.detalle ? ': ' + esc(d.detalle) : '') + '</p>' +
        (d.monto != null && d.estado !== 'pendiente' ? '<p class="monto">Monto a descontar: <b>$ ' + Number(d.monto).toLocaleString('es-AR', { maximumFractionDigits: 2 }) + '</b></p>' : '') +
        (verEstimado() && d.estado !== 'rechazado' && d.dia === DIA && d.pat === st.pat && d.items && d.items.length ? (function () {
          var m = estimarDescuento(d.cliente, d.factura, d.items);
          return m == null ? '' : '<div class="d-estim"><p>Monto estimado por el sistema: <b>$ ' + m.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + '</b></p><small>' + TXT_ESTIMADO + '</small></div>';
        })() : '') +
        (d.respuesta ? '<p class="resp"><b>' + esc(d.respondio || 'Modulador') + ':</b> ' + esc(d.respuesta) + '</p>' : '') +
        (d.adjunto && d.id ? '<button type="button" class="btn sec ancho d-pdf" data-pdf="' + esc(d.id) + '">📎 Ver ' + esc(d.adjunto.nombre || 'PDF') + '</button>' : '') +
        '<p class="hora">Pedido a las ' + hhmm(d.tLocal) + (d.tResp ? ' · respondido a las ' + hhmm(d.tResp) : '') + '</p></li>';
    }).join('') + '</ul>';
    v.innerHTML = h;
    document.getElementById('b-nuevo-desc').onclick = function () { formDescuento({}); };
    Array.prototype.forEach.call(v.querySelectorAll('[data-pdf]'), function (b) {
      b.onclick = function () {
        var txt = b.textContent; b.disabled = true; b.textContent = 'Abriendo…';
        fb.get('adjuntos/' + b.getAttribute('data-pdf')).then(function (a) {
          if (!a || !a.datos) throw new Error('No se encontró el archivo.');
          var bin = atob(a.datos), u8 = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          var url = URL.createObjectURL(new Blob([u8], { type: 'application/pdf' })), l = document.createElement('a');
          l.href = url; l.target = '_blank'; l.rel = 'noopener'; l.download = a.nombre || 'descuento.pdf';
          document.body.appendChild(l); l.click(); l.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        }).catch(function (e) { avisar('No se pudo abrir el PDF: ' + e.message, true); }).then(function () { b.disabled = false; b.textContent = txt; });
      };
    });
  }
  // ---------- visitas no concretadas: seguimiento y chat con el modulador ----------
  // El chat vive en dias/{día}/noconcretadas/{PAT}/{cod}/chat/{id} = { de: 'chofer'|'modulador', nombre, texto, tLocal }.
  // Solo se puede escribir mientras el modulador la tiene "En gestión"; al confirmar o descartar la re-visita se cierra.
  var chatPend = []; // mensajes del chofer que todavía no volvieron de Firebase (sin señal)
  function msjsNC(n) {
    var m = Object.keys((n && n.chat) || {}).map(function (k) { var x = Object.assign({ id: k }, n.chat[k]); return x; });
    return m.sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
  }
  function chatAbierto(n, cod) { return n.estado === 'gestion' && !visita(cod); }
  function claveNc(cod, n) { return cod + '_' + (n.tLocal || 0); }
  function ncSinLeer() {
    var vistas = leer('ldAppNcVistas', {}), tot = 0;
    Object.keys(st.nc || {}).forEach(function (cod) {
      var n = st.nc[cod], v = vistas[claveNc(cod, n)] || 0;
      tot += msjsNC(n).filter(function (m) { return m.de === 'modulador' && (m.tLocal || 0) > v; }).length;
      if (n.estado !== 'pendiente' && (n.tCambio || 0) > v) tot++;
    });
    return tot;
  }
  function marcarNcVistas() {
    var vistas = leer('ldAppNcVistas', {}), ahora = Date.now();
    Object.keys(st.nc || {}).forEach(function (cod) { vistas[claveNc(cod, st.nc[cod])] = ahora; });
    guardar('ldAppNcVistas', vistas);
  }
  var EST_NC = { pendiente: 'Esperando al modulador', gestion: 'En gestión', revisita: 'Re-visitar', norevisitar: 'No re-visitar' };
  function pintarNcs() {
    var v = document.getElementById('v-nc');
    if (!v || !st.pat) return;
    // Conservar lo que el chofer está escribiendo si llega un mensaje mientras tanto.
    var escritos = {}, foco = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-chat-in');
    Array.prototype.forEach.call(v.querySelectorAll('[data-chat-in]'), function (i) { escritos[i.getAttribute('data-chat-in')] = i.value; });
    var cods = Object.keys(st.nc || {}).sort(function (a, b) {
      var A = st.nc[a], B = st.nc[b], abA = chatAbierto(A, a) ? 0 : A.estado === 'pendiente' && !visita(a) ? 1 : 2, abB = chatAbierto(B, b) ? 0 : B.estado === 'pendiente' && !visita(b) ? 1 : 2;
      return abA - abB || (B.tLocal || 0) - (A.tLocal || 0);
    });
    var h = '<p class="sub">Las visitas no concretadas que avisaste ' + (DIA === HOY ? 'hoy' : 'el ' + fechaCorta(DIA)) + '. Cuando el modulador la pone "En gestión" se abre un chat para coordinar; se cierra al confirmar o descartar la re-visita.</p>';
    if (!cods.length) h += '<p class="vacio">No avisaste visitas no concretadas. Se avisan desde la ficha del cliente → "Visita no concretada".</p>';
    h += '<ul class="ncs">' + cods.map(function (cod) {
      var n = st.nc[cod], c = (ruta() && ruta().clientes[cod]) || {}, vis = visita(cod), est = vis ? 'visitado' : n.estado, ab = chatAbierto(n, cod);
      var msjs = msjsNC(n), propios = chatPend.filter(function (p) { return p.cod === cod && p.tNc === n.tLocal && !msjs.some(function (m) { return m.tLocal === p.tLocal && m.de === 'chofer'; }); });
      var lista = msjs.concat(propios.map(function (p) { return { de: 'chofer', texto: p.texto, tLocal: p.tLocal, enviando: true }; }));
      return '<li class="ncc ' + est + '" id="nc-' + esc(cod) + '"><div class="d-cab"><b>' + esc(cod + ' · ' + (n.cliente || c.nombre || '')) + '</b><span class="pill nc-' + est + '">' + (vis ? 'Ya visitado' : EST_NC[n.estado] || n.estado) + '</span></div>' +
        '<p class="mot">' + esc(n.motivo) + (n.nota ? ': ' + esc(n.nota) : '') + ' · ' + hhmm(n.tLocal) + '</p>' +
        (n.respuesta && n.estado !== 'gestion' ? '<p class="resp"><b>' + esc(n.respondio || 'Modulador') + ':</b> ' + esc(n.respuesta) + '</p>' : '') +
        (lista.length || ab ? '<div class="chat" role="log" aria-label="Chat con el modulador">' + (lista.length ? lista.map(function (m) {
          return '<div class="msj ' + (m.de === 'chofer' ? 'yo' : 'el') + '"><span>' + esc(m.texto) + '</span><small>' + (m.de === 'chofer' ? '' : esc(m.nombre || 'Modulador') + ' · ') + hhmm(m.tLocal) + (m.enviando ? ' · enviando…' : '') + '</small></div>';
        }).join('') : '<p class="chat-vacio">El modulador está gestionando la visita. Escribile si necesitás coordinar algo.</p>') + '</div>' : '') +
        (ab ? '<form class="chat-f" data-chat="' + esc(cod) + '"><input data-chat-in="' + esc(cod) + '" maxlength="500" placeholder="Escribí un mensaje" aria-label="Mensaje para el modulador" autocomplete="off"><button type="submit" class="btn prim" aria-label="Enviar">Enviar</button></form>'
          : lista.length ? '<p class="chat-cerrado">' + (n.estado === 'pendiente' && !vis ? 'Esperando que el modulador abra la gestión.' : 'Chat cerrado.') + '</p>' : '') + '</li>';
    }).join('') + '</ul>';
    v.innerHTML = h;
    Array.prototype.forEach.call(v.querySelectorAll('[data-chat-in]'), function (i) { var k = i.getAttribute('data-chat-in'); if (escritos[k]) i.value = escritos[k]; if (foco === k) i.focus(); });
    Array.prototype.forEach.call(v.querySelectorAll('.chat'), function (c) { c.scrollTop = c.scrollHeight; });
    Array.prototype.forEach.call(v.querySelectorAll('[data-chat]'), function (f) {
      f.onsubmit = function (e) {
        e.preventDefault();
        var cod = f.getAttribute('data-chat'), inp = f.querySelector('input'), txt = inp.value.trim(), n = st.nc[cod];
        if (!txt || !n || !chatAbierto(n, cod)) return;
        var m = { de: 'chofer', nombre: st.perfil.nombre || fb.sesion().usuario, texto: txt, tLocal: Date.now(), t: fb.AHORA, uid: fb.sesion().uid };
        chatPend.push({ cod: cod, tNc: n.tLocal, texto: txt, tLocal: m.tLocal });
        fb.encolar('post', 'dias/' + DIA + '/noconcretadas/' + st.pat + '/' + cod + '/chat', m);
        inp.value = '';
        pintarNcs();
        var i2 = v.querySelector('[data-chat-in="' + cod + '"]'); if (i2) i2.focus();
      };
    });
  }

  // ---------- comodatos ----------
  // El chofer pide envases/pallets en comodato para el cliente; le llega al modulador en
  // "Efectuar comodatos" del Tablero (dias/{día}/comodatos/{PAT}/{id}). Cantidades en bultos.
  function claveCom() { return 'ldAppCom_' + DIA + '_' + st.pat; }
  function comodatosDe(cod) { return leer(claveCom(), []).filter(function (x) { return x.cliente === cod; }); }
  function formComodato(cod) {
    var c = ruta().clientes[cod] || {};
    var h = '<div class="hoja-cab"><div><span class="cod">' + esc(cod) + '</span><h2>Pedido de comodato</h2><p>' + esc(c.nombre || '') + '. Lo recibe el modulador en el Tablero.</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      '<form id="f-com" class="form"><fieldset class="campo com-arts"><legend>Artículo y cantidad (bultos)</legend>' +
      ARTS_COMODATO.map(function (a, i) { return '<label class="fila-com"><span>' + esc(a) + '</span><input type="number" inputmode="decimal" min="0" step="any" placeholder="0" data-i="' + i + '" aria-label="Bultos de ' + esc(a) + '"></label>'; }).join('') +
      '</fieldset><label class="campo">Comentario<textarea name="nota" rows="2" placeholder="Opcional"></textarea></label>' +
      '<button class="btn prim grande ancho" type="submit">Enviar pedido de comodato</button></form>';
    abrirHoja(h);
    var f = document.getElementById('f-com');
    f.onsubmit = function (ev) {
      ev.preventDefault();
      var items = [], malo = '';
      Array.prototype.forEach.call(f.querySelectorAll('[data-i]'), function (inp) {
        var v = inp.value.trim().replace(',', '.');
        if (v === '' || +v === 0) return;
        if (!(+v > 0)) { malo = 'Revisá la cantidad de ' + ARTS_COMODATO[+inp.getAttribute('data-i')] + '.'; return; }
        items.push({ art: ARTS_COMODATO[+inp.getAttribute('data-i')], cantidad: +v });
      });
      if (!malo && !items.length) malo = 'Poné la cantidad de bultos de al menos un artículo.';
      if (malo) { avisar(malo, true); return; }
      var d = { cliente: cod, nombreCliente: c.nombre || '', items: items, unidad: 'bultos', nota: f.nota.value.trim() || null,
        uid: fb.sesion().uid, usuario: fb.sesion().usuario, nombre: st.perfil.nombre || fb.sesion().usuario, t: fb.AHORA, tLocal: Date.now() };
      var loc = leer(claveCom(), []); loc.push({ cliente: cod, items: items, tLocal: d.tLocal }); guardar(claveCom(), loc.slice(-100));
      fb.encolar('post', 'dias/' + DIA + '/comodatos/' + st.pat, d);
      avisar('Pedido de comodato enviado.');
      fichaCliente(cod);
    };
  }
  // ---------- registrar pago (efectivo, transferencia con comprobante o mixto) ----------
  // El comprobante (foto achicada o PDF) va a comprobantes/{id}; el registro a dias/D/pagos/{patente}.
  var MET_PAGO = { efectivo: 'Solo efectivo', transferencia: 'Transferencia', mixto: 'Mixto', cc: 'Cuenta corriente', pendiente: 'Pago pendiente' }, MAX_COMP = 4 * 1024 * 1024, MAX_ARCH = 6;
  function clavePago() { return 'ldAppPago_' + DIA + '_' + st.pat; }
  function pagosDe(cod) { return leer(clavePago(), []).filter(function (x) { return x.cliente === cod; }); }
  function textoPago(x) {
    return MET_PAGO[x.metodo] + (x.efectivo != null ? ' · efectivo ' + plata(x.efectivo) : '') + (x.transferido ? ' · transferido ' + plata(x.transferido) : '') + (x.comp ? ' · ' + (x.comp > 1 ? x.comp + ' comprobantes adjuntos' : 'comprobante adjunto') : '') + (x.aFavor ? ' · a favor del cliente ' + plata(x.aFavor) : '') + (x.cobro ? ' (cobro del pago pendiente)' : '');
  }
  function idComp() {
    var a = new Uint8Array(10), abc = 'abcdefghijkmnopqrstuvwxyz23456789', t = '';
    crypto.getRandomValues(a); for (var i = 0; i < a.length; i++) t += abc[a[i] % abc.length];
    return DIA + '_' + st.pat + '_' + t;
  }
  // Las fotos se achican (lado mayor 1600 px, JPEG) para que suban rápido aunque la señal sea mala.
  function leerComprobante(f) {
    return new Promise(function (res, rej) {
      if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) {
        if (f.size > MAX_COMP) return rej(new Error('El PDF pesa ' + (f.size / 1048576).toFixed(1) + ' MB. El máximo es 4 MB.'));
        var r = new FileReader();
        r.onload = function () { res({ tipo: 'application/pdf', nombre: f.name || 'comprobante.pdf', datos: String(r.result).split(',')[1] }); };
        r.onerror = function () { rej(new Error('No se pudo leer el archivo.')); };
        return r.readAsDataURL(f);
      }
      if (!/^image\//i.test(f.type)) return rej(new Error('Solo se pueden adjuntar fotos o PDF.'));
      var url = URL.createObjectURL(f), img = new Image();
      img.onload = function () {
        var k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), cv = document.createElement('canvas');
        cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(url);
        var d = cv.toDataURL('image/jpeg', 0.72);
        res({ tipo: 'image/jpeg', nombre: (f.name || 'foto').replace(/\.[^.]+$/, '') + '.jpg', datos: d.split(',')[1], vista: d });
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('No se pudo abrir la foto.')); };
      img.src = url;
    });
  }
  // Sin pago registrado no se puede marcar entregado ni entrega parcial (salvo que no haya nada para cobrar).
  function faltaPago(cod) {
    var c = Object.assign({ codigo: cod }, ruta().clientes[cod] || {});
    return totalCobrar(c) > 0 && !pagosDe(cod).length;
  }
  function leerPesos(txt) {
    var t = String(txt == null ? '' : txt).replace(/\$|\s/g, '');
    if (t === '') return null;
    // El último separador (punto, coma o punto y coma) seguido de 1 o 2 dígitos al final son los centavos;
    // los demás separadores son de miles. Así "31.453,14", "31.453.14" y "31,453.14" dan 31453,14.
    var m = /^(.*)[.,;](\d{1,2})$/.exec(t);
    t = m ? m[1].replace(/[.,;]/g, '') + '.' + m[2] : t.replace(/[.,;]/g, '');
    var n = Number(t);
    return isFinite(n) && n >= 0 ? n : NaN;
  }
  // Último pago registrado del cliente y si quedó como "Pago pendiente" (se puede cobrar más tarde en el día).
  function ultimoPago(cod) { var l = pagosDe(cod); return l[l.length - 1] || null; }
  // ---------- corregir el monto de transferencia de un pago ya registrado ----------
  // No se toca el registro original: se agrega uno nuevo igual, con los montos corregidos y la marca
  // "correccion" (el Tablero usa el último pago de cada cliente y muestra el anterior como reemplazado).
  // Los comprobantes son los mismos (no se vuelven a subir).
  function corregirTransf(cod) {
    var c = ruta().clientes[cod], loc = ultimoPago(cod);
    abrirHoja('<div class="hoja-cab"><div><span class="cod">' + esc(cod) + '</span><h2>Corregir transferencia</h2><p>' + esc(c.nombre || '') + '</p></div><button type="button" class="icono-btn cerrar" data-volver aria-label="Volver">✕</button></div><p class="sub">Buscando el pago registrado…</p>');
    $hoja.querySelector('[data-volver]').onclick = function () { fichaCliente(cod); };
    var desdeLocal = function () { return loc && loc.reg ? loc.reg : null; };
    fb.get('dias/' + DIA + '/pagos/' + st.pat).then(function (v) {
      var l = Object.keys(v || {}).map(function (k) { return v[k]; }).filter(function (x) { return x && x.cliente === cod; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
      var u = l[l.length - 1], d = desdeLocal();
      return d && (!u || (d.tLocal || 0) > (u.tLocal || 0)) ? d : u; // si el último todavía no subió, vale el del celular
    }, desdeLocal).then(function (reg) {
      var cs = reg && (reg.comprobantes || (reg.comprobante ? [reg.comprobante] : []));
      if (!reg || !cs || !cs.length) { avisar(navigator.onLine ? 'No se encontró el pago con comprobantes de este cliente.' : 'Sin señal: hace falta conexión para corregir un pago registrado antes.', true); fichaCliente(cod); return; }
      formCorregir(cod, c, reg, cs);
    });
  }
  function formCorregir(cod, c, reg, cs) {
    var total = totalCobrar(c, cod);
    abrirHoja('<div class="hoja-cab"><div><span class="cod">' + esc(cod) + '</span><h2>Corregir transferencia</h2><p>' + esc(c.nombre || '') + '</p></div><button type="button" class="icono-btn cerrar" data-volver aria-label="Volver">✕</button></div>' +
      '<form id="f-corr" class="form-pago"><p class="sub">Pago de las ' + hhmm(reg.tLocal) + ': ' + esc(MET_PAGO[reg.metodo] || reg.metodo) + (reg.efectivo != null ? ' · efectivo ' + plata(reg.efectivo) : '') + '. A cobrar: <b>' + plata(total) + '</b>.</p>' +
      cs.map(function (x, i) {
        return '<label class="campo">Monto de la transferencia ' + (cs.length > 1 ? (i + 1) + ' ' : '') + '<small>' + esc(x.nombre || 'comprobante') + '</small><input inputmode="decimal" data-m="' + i + '" value="' + (x.monto != null ? esc(String(x.monto).replace('.', ',')) : '') + '" required></label>';
      }).join('') +
      '<p class="sub" id="corr-tot"></p><label class="campo">Motivo de la corrección (opcional)<input name="nota" maxlength="120" placeholder="Ej.: me equivoqué en un cero"></label>' +
      '<button type="submit" class="btn prim grande ancho">Guardar corrección</button></form>');
    $hoja.querySelector('[data-volver]').onclick = function () { fichaCliente(cod); };
    var f = document.getElementById('f-corr'), ins = f.querySelectorAll('[data-m]');
    var suma = function () { var t = 0, ok = true; Array.prototype.forEach.call(ins, function (i) { var n = leerPesos(i.value); if (n == null || isNaN(n)) ok = false; else t += n; }); return ok ? Math.round(t * 100) / 100 : null; };
    var pintarTot = function () { var t = suma(); document.getElementById('corr-tot').textContent = t == null ? '' : 'Total transferido: ' + plata(t) + (reg.transferido != null ? ' (antes ' + plata(reg.transferido) + ')' : '') + ' · con el efectivo: ' + plata(t + (+reg.efectivo || 0)) + ' de ' + plata(total) + ' a cobrar'; };
    f.oninput = pintarTot; pintarTot();
    f.onsubmit = function (ev) {
      ev.preventDefault();
      var montos = Array.prototype.map.call(ins, function (i) { return leerPesos(i.value); });
      var mal = montos.findIndex(function (n) { return n == null || isNaN(n) || n <= 0; });
      if (mal >= 0) { avisar('Revisá el monto de la transferencia ' + (mal + 1) + '.', true); ins[mal].focus(); return; }
      var t = suma();
      if (reg.transferido != null && Math.abs(t - reg.transferido) < 0.01 && cs.every(function (x, i) { return +x.monto === montos[i]; })) { avisar('Los montos son los mismos que estaban.', true); return; }
      var nuevos = cs.map(function (x, i) { return Object.assign({}, x, { monto: montos[i] }); });
      var quien = st.perfil.nombre || fb.sesion().usuario;
      var nuevo = Object.assign({}, reg, { comprobantes: nuevos, comprobante: nuevos[0], transferido: t, cobroPendiente: reg.cobroPendiente || null,
        correccion: { antes: reg.transferido != null ? reg.transferido : null, tPago: reg.tLocal || null, nota: f.nota.value.trim() || null },
        uid: fb.sesion().uid, usuario: fb.sesion().usuario, nombre: quien, t: fb.AHORA, tLocal: Date.now() });
      fb.encolar('post', 'dias/' + DIA + '/pagos/' + st.pat, nuevo);
      var loc = leer(clavePago(), []);
      loc.push({ cliente: cod, metodo: reg.metodo, efectivo: reg.efectivo, transferido: t, aFavor: reg.aFavor || null, comp: nuevos.length, cobro: false, correccion: true, nota: nuevo.correccion.nota, tLocal: nuevo.tLocal, reg: Object.assign({}, nuevo, { t: null }) });
      guardar(clavePago(), loc.slice(-200));
      avisar('Monto de transferencia corregido.');
      fichaCliente(cod);
    };
  }
  function conPagoPendiente(cod) { var u = ultimoPago(cod); return !!(u && u.metodo === 'pendiente'); }
  // ---------- borrador del pago ----------
  // Al abrir la cámara, Android a veces cierra la app (poca memoria) o manda un "atrás": se perdía la
  // foto y el formulario. Se guarda un borrador (método, montos y comprobantes ya adjuntos) y, si la app
  // se reinicia, se vuelve a abrir el pago donde estaba.
  var CLAVE_BORR = 'ldAppBorrPago', borrRevisado = false;
  function guardarBorr(b) {
    if (!b) { guardar(CLAVE_BORR, null); return; }
    b.dia = DIA; b.pat = st.pat; b.t = Date.now();
    try { localStorage.setItem(CLAVE_BORR, JSON.stringify(b)); }
    catch (e) { var sin = Object.assign({}, b, { trs: (b.trs || []).map(function (t) { return { monto: t.monto, comp: null }; }) }); guardar(CLAVE_BORR, sin); } // sin lugar para las fotos
  }
  function revisarBorr() {
    if (borrRevisado || !st.pat || !ruta() || !$hoja.hidden) return;
    borrRevisado = true;
    var b = leer(CLAVE_BORR, null);
    if (!b || b.dia !== DIA || b.pat !== st.pat || Date.now() - b.t > 30 * 6e4 || !ruta().clientes[b.cod]) { guardar(CLAVE_BORR, null); return; }
    formPago(b.cod, b.metodo, b.antes, b.aFavor, b.cobro, b);
    var faltan = (b.trs || []).filter(function (t) { return !t.comp; }).length;
    avisar(faltan ? 'Se volvió a abrir el pago: el celular cerró la app al sacar la foto. Adjuntala de nuevo; si vuelve a pasar, sacala con la cámara y cargala con 📎 Archivo.' : 'Se volvió a abrir el pago que estabas cargando.', !!faltan);
  }
  // Mientras el chofer está en la cámara o eligiendo un archivo, un "atrás" que llegue al volver no cierra el formulario.
  var eligiendoArch = 0;
  document.addEventListener('click', function (e) { if (e.target && e.target.type === 'file') eligiendoArch = Date.now(); }, true);
  document.addEventListener('change', function (e) { if (e.target && e.target.type === 'file') setTimeout(function () { eligiendoArch = 0; }, 1500); }, true);
  window.addEventListener('focus', function () { if (eligiendoArch) setTimeout(function () { eligiendoArch = 0; }, 3000); });

  function formPago(cod, metodo, antes, aFavor, cobro, borr) {
    var c = Object.assign({ codigo: cod }, ruta().clientes[cod] || {}), total = totalCobrar(c);
    if (cobro == null && !antes && conPagoPendiente(cod)) cobro = true;
    var cab = '<div class="hoja-cab"><div><span class="cod">' + esc(cod) + '</span><h2>' + (cobro ? 'Cobro del pago pendiente' : 'Registrar pago') + '</h2><p>' + esc(c.nombre || '') + ' · Total a cobrar <b>' + plata(total) + '</b></p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>';
    if (!metodo) {
      var pp = cobro ? ultimoPago(cod) : null;
      abrirHoja(cab + (antes ? '<p class="pago-aviso">Antes de marcar ' + (antes === 'parcial' ? 'la entrega parcial' : 'el pedido como entregado') + ', registrá cómo pagó el cliente.</p>' : '') +
        (pp ? '<p class="pago-aviso pp">⏳ Quedó como pago pendiente a las ' + hhmm(pp.tLocal) + (pp.nota ? ' (' + esc(pp.nota) + ')' : '') + '. Elegí cómo terminó pagando: reemplaza al pago pendiente.</p>' : '') +
        '<p class="sub">¿Cómo pagó el cliente?</p><div class="pago-ops">' +
        '<button type="button" class="btn pago-op" data-met="efectivo"><b>💵 Solo efectivo</b><small>Cargás cuánto entregó en efectivo</small></button>' +
        '<button type="button" class="btn pago-op" data-met="transferencia"><b>📲 Transferencia</b><small>Foto o archivo del comprobante</small></button>' +
        '<button type="button" class="btn pago-op" data-met="mixto"><b>💵 + 📲 Mixto</b><small>Comprobante y monto en efectivo</small></button>' +
        '<button type="button" class="btn pago-op" data-met="cc"><b>📒 Cuenta corriente</b><small>El cliente tiene cuenta corriente</small></button>' +
        (cobro ? '' : '<button type="button" class="btn pago-op" data-met="pendiente"><b>⏳ Pago pendiente</b><small>El cliente no paga ahora</small></button>') + '</div>' +
        '<label class="campo pago-favor">Dinero a favor del cliente<small>Completalo solo si el cliente tiene saldo a favor</small><input id="pago-favor" inputmode="decimal" autocomplete="off" placeholder="$ 0" value="' + (aFavor != null ? esc(String(aFavor).replace('.', ',')) : '') + '"></label>' +
        '<button type="button" class="btn sec ancho" data-volver>Volver al cliente</button>');
      Array.prototype.forEach.call($hoja.querySelectorAll('[data-met]'), function (b) {
        b.onclick = function () {
          var fav = leerPesos(document.getElementById('pago-favor').value);
          if (fav !== fav) { avisar('Revisá el monto a favor del cliente.', true); document.getElementById('pago-favor').focus(); return; } // NaN
          formPago(cod, b.getAttribute('data-met'), antes, fav || null, cobro);
        };
      });
      $hoja.querySelector('[data-volver]').onclick = function () { guardarBorr(null); fichaCliente(cod); };
      return;
    }
    var conComp = metodo === 'transferencia' || metodo === 'mixto', conEf = metodo === 'efectivo' || metodo === 'mixto';
    // Transferencias: una línea por comprobante (foto o archivo) con su monto; hasta MAX_ARCH.
    var trs = borr && borr.trs && borr.trs.length ? borr.trs.map(function (t) { return { comp: t.comp || null, prep: false, monto: t.monto || '' }; }) : [{ comp: null, prep: false, monto: '' }];
    function borrador() { guardarBorr({ cod: cod, metodo: metodo, antes: antes || null, aFavor: aFavor || null, cobro: cobro || null, trs: trs.map(function (t) { return { monto: t.monto, comp: t.comp }; }), ef: f && f.ef ? f.ef.value : '', nota: f ? f.nota.value : '' }); }
    abrirHoja(cab + '<form id="f-pago" class="form"><p class="pago-met">' + esc(MET_PAGO[metodo]) + ' <button type="button" class="btn-link" data-cambiar>Cambiar</button></p>' +
      (aFavor ? '<p class="pago-favor-info">Dinero a favor del cliente: <b>' + plata(aFavor) + '</b></p>' : '') +
      (conComp ? '<fieldset class="campo"><legend>Transferencias <b>*</b> <small>(una línea por comprobante, hasta ' + MAX_ARCH + ')</small></legend><div id="pago-trs"></div>' +
        '<button type="button" class="btn sec ancho" id="pago-mas-tr">+ Agregar otra transferencia</button><p id="pago-tot-tr" class="pago-tot-tr"></p></fieldset>' : '') +
      (conEf ? '<label class="campo">Monto entregado en efectivo <b>*</b><input name="ef" inputmode="decimal" autocomplete="off" placeholder="$ 0"></label>' : '') +
      '<label class="campo">Comentario<textarea name="nota" rows="2" placeholder="' + (metodo === 'pendiente' ? 'Opcional. Ej.: paga el viernes, autorizó el vendedor' : 'Opcional') + '"></textarea></label>' +
      '<button class="btn prim grande ancho" type="submit">' + (antes ? 'Registrar pago y seguir' : 'Registrar pago') + '</button></form>');
    var f = document.getElementById('f-pago'), cont = document.getElementById('pago-trs');
    if (borr) { if (f.ef && borr.ef) f.ef.value = borr.ef; if (borr.nota) f.nota.value = borr.nota; }
    borrador();
    f.oninput = borrador;
    f.querySelector('[data-cambiar]').onclick = function () { formPago(cod, null, antes, aFavor, cobro); };
    function totalTrs() { return trs.reduce(function (a, t) { var m = leerPesos(t.monto); return a + (m > 0 ? m : 0); }, 0); }
    function pintarTotTr() { var e = document.getElementById('pago-tot-tr'); if (e) e.textContent = trs.length > 1 || totalTrs() ? 'Total transferido: ' + plata(totalTrs()) : ''; }
    function pintarTrs() {
      if (!cont) return;
      cont.innerHTML = trs.map(function (t, i) {
        var x = t.comp;
        return '<div class="pago-tr" data-i="' + i + '"><div class="pago-tr-cab"><b>Transferencia ' + (i + 1) + '</b>' + (trs.length > 1 ? '<button type="button" class="pago-tr-quitar" data-quitar="' + i + '" aria-label="Quitar la transferencia ' + (i + 1) + '">✕ Quitar</button>' : '') + '</div>' +
          '<div class="pago-tr-cuerpo"><div class="pago-tr-comp">' +
          (t.prep ? '<span class="pago-tr-vacio">Preparando…</span>' : x ? (x.vista ? '<img src="' + x.vista + '" alt="Comprobante ' + (i + 1) + '">' : '<span class="pdf">📄 ' + esc(x.nombre) + '</span>') +
            '<label class="btn-link">Cambiar<input type="file" accept="image/*,application/pdf,.pdf" data-arch="' + i + '" hidden></label>'
            : '<label class="btn azul">📷 Foto<input type="file" accept="image/*" capture="environment" data-arch="' + i + '" hidden></label><label class="btn sec">📎 Archivo<input type="file" accept="image/*,application/pdf,.pdf" data-arch="' + i + '" hidden></label>') +
          '</div><label class="pago-tr-monto"><span>Monto <b>*</b></span><input inputmode="decimal" autocomplete="off" placeholder="$ 0" data-monto="' + i + '" value="' + esc(t.monto) + '"></label></div></div>';
      }).join('');
      Array.prototype.forEach.call(cont.querySelectorAll('[data-quitar]'), function (b) { b.onclick = function () { trs.splice(+b.getAttribute('data-quitar'), 1); pintarTrs(); borrador(); }; });
      Array.prototype.forEach.call(cont.querySelectorAll('[data-monto]'), function (inp) { inp.oninput = function () { trs[+inp.getAttribute('data-monto')].monto = inp.value; pintarTotTr(); }; });
      Array.prototype.forEach.call(cont.querySelectorAll('[data-arch]'), function (inp) {
        inp.onchange = function () {
          var a0 = inp.files && inp.files[0], t = trs[+inp.getAttribute('data-arch')]; inp.value = '';
          if (!a0 || !t) return;
          t.prep = true; pintarTrs();
          leerComprobante(a0).then(function (x) { t.comp = x; }, function (e) { avisar(e.message, true); }).then(function () { t.prep = false; pintarTrs(); borrador(); });
        };
      });
      var mas = document.getElementById('pago-mas-tr');
      if (mas) mas.hidden = trs.length >= MAX_ARCH;
      pintarTotTr();
    }
    if (conComp) {
      pintarTrs();
      document.getElementById('pago-mas-tr').onclick = function () {
        if (trs.length >= MAX_ARCH) return;
        trs.push({ comp: null, prep: false, monto: '' }); pintarTrs();
        var u = cont.querySelector('.pago-tr:last-child'); if (u) u.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      };
    }
    f.onsubmit = function (ev) {
      ev.preventDefault();
      var ef = null;
      if (conEf) {
        ef = leerPesos(f.ef.value);
        if (ef == null) ef = NaN;
        if (!(ef >= 0)) { avisar('Poné el monto que entregó en efectivo.', true); f.ef.focus(); return; }
      }
      if (conComp) {
        if (trs.some(function (t) { return t.prep; })) { avisar('Esperá a que terminen de prepararse los comprobantes.', true); return; }
        for (var i = 0; i < trs.length; i++) {
          var mt = leerPesos(trs[i].monto);
          if (!trs[i].comp) { avisar('Falta la foto o el archivo de la transferencia ' + (i + 1) + (trs.length > 1 ? ' (si no la necesitás, tocá Quitar).' : '.'), true); return; }
          if (!(mt > 0)) { avisar('Poné el monto de la transferencia ' + (i + 1) + '.', true); var im = cont.querySelector('[data-monto="' + i + '"]'); if (im) im.focus(); return; }
        }
      }
      var btn = f.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Enviando…';
      var lista = conComp ? trs.map(function (t) { return { id: idComp(), x: t.comp, monto: leerPesos(t.monto) }; }) : [], quien = st.perfil.nombre || fb.sesion().usuario;
      var meta = lista.map(function (y) { return { id: y.id, nombre: y.x.nombre, tipo: y.x.tipo, kb: Math.round(y.x.datos.length * 0.75 / 1024), monto: y.monto }; });
      var transferido = conComp ? Math.round(lista.reduce(function (a, y) { return a + y.monto; }, 0) * 100) / 100 : null;
      var reg = { cliente: cod, nombreCliente: c.nombre || '', metodo: metodo, efectivo: ef, transferido: transferido, aFavor: aFavor || null, cobroPendiente: cobro ? true : null, total: Math.round(total * 100) / 100, nota: f.nota.value.trim() || null,
        comprobante: meta[0] || null, comprobantes: meta.length ? meta : null,
        uid: fb.sesion().uid, usuario: fb.sesion().usuario, nombre: quien, t: fb.AHORA, tLocal: Date.now() };
      // De a uno: si uno no sube (sin señal), ese y los siguientes quedan en la cola en orden.
      var subir = lista.reduce(function (cad, y) {
        return cad.then(function (ok) {
          var v = { tipo: y.x.tipo, nombre: y.x.nombre, datos: y.x.datos, dia: DIA, pat: st.pat, cliente: cod, uid: fb.sesion().uid, t: fb.AHORA };
          if (!ok) { fb.encolar('put', 'comprobantes/' + y.id, v); return false; }
          return fb.put('comprobantes/' + y.id, v).then(function () { return true; }, function () { fb.encolar('put', 'comprobantes/' + y.id, v); return false; });
        });
      }, Promise.resolve(true));
      subir.then(function (enLinea) {
        fb.encolar('post', 'dias/' + DIA + '/pagos/' + st.pat, reg);
        var loc = leer(clavePago(), []); loc.push({ cliente: cod, metodo: metodo, efectivo: ef, transferido: transferido, aFavor: aFavor || null, comp: lista.length, cobro: !!cobro, nota: reg.nota, tLocal: reg.tLocal, reg: Object.assign({}, reg, { t: null }) }); guardar(clavePago(), loc.slice(-200));
        guardarBorr(null);
        avisar(cobro ? 'Cobro registrado.' : enLinea ? 'Pago registrado.' : 'Pago registrado. El comprobante se manda cuando vuelva la señal.');
        // Si venía de "Entregado" o "Entrega parcial", sigue con eso.
        if (antes === 'parcial') fichaParcial(cod); else if (antes === 'entregado') cargarVisita(cod, { estado: 'entregado' }); else fichaCliente(cod);
      });
    };
  }
  // Unidades por bulto según el nombre del artículo (igual que el Tablero): "X8" = 8, "4X6" = 24.
  function unidadesPorBulto(t) {
    t = String(t || '').toUpperCase();
    var m = /(\d+)\s*X\s*(\d+)(?!\s*(?:CC|ML|L|GR|G|KG)\b)/.exec(t);
    if (m && +m[1] <= 12 && +m[2] <= 48) return +m[1] * +m[2];
    m = /X\s*(\d+)(?!\s*(?:CC|ML|L|GR|G|KG|\.\d))/.exec(t);
    return m && +m[1] > 0 && +m[1] <= 60 ? +m[1] : null;
  }
  function upbDe(x) { return x ? x.upb || unidadesPorBulto(x.sku + ' ' + (x.desc || '')) : null; }
  // Cantidad facturada en bultos y unidades ("2 bultos", "12 unidades", "1 bulto y 6 unidades").
  function textoFacturado(b, upb) {
    b = +b || 0;
    if (!upb) return String(Math.round(b * 100) / 100).replace('.', ',') + (b === 1 ? ' bulto' : ' bultos');
    var ent = Math.floor(b + 1e-9), u = Math.round((b - ent) * upb);
    if (u >= upb) { ent++; u = 0; }
    return cantTexto({ bultos: ent, unidades: u });
  }
  function cantTexto(x) {
    if (x.bultos == null && x.unidades == null) return x.cantidad + ' bultos';
    var b = +x.bultos || 0, u = +x.unidades || 0;
    return (b ? b + (b === 1 ? ' bulto' : ' bultos') : '') + (b && u ? ' y ' : '') + (u ? u + (u === 1 ? ' unidad' : ' unidades') : '') || '0';
  }
  // ---------- monto estimado del descuento (referencia para el chofer desde las 17:00) ----------
  // Mismo cálculo que el Tablero: bultos y unidades pedidos × precio por bulto de la línea de la factura.
  // Desde las 17:00 (sábados, desde las 13:00), con la hora del celular.
  function verEstimado() { var d = new Date(); return d.getHours() >= (d.getDay() === 6 ? 13 : 17); }
  function estimarDescuento(cod, factura, items) {
    var c = ruta() && ruta().clientes[cod], fa = c && (c.facturas || []).filter(function (f) { return f.nro === factura; })[0];
    if (!fa || !items.length) return null;
    var codDe = function (x) { return String(x || '').split(' - ')[0].trim(); }, total = 0;
    for (var i = 0; i < items.length; i++) {
      var x = items[i], lin = (fa.items || []).filter(function (y) { return codDe(y.sku) === codDe(x.sku); })[0];
      if (!lin) return null;
      var ppb = lin.ppb || (lin.bultos > 0 ? lin.importe / lin.bultos : 0), upb = upbDe(lin), bu = +x.bultos || 0, un = +x.unidades || 0;
      if (!ppb && lin.bultos > 0 && !(+lin.importe)) continue; // línea sin cargo: no hay nada que descontar
      if (!ppb || (un && (!upb || un >= upb))) return null;
      total += (bu + (un ? un / upb : 0)) * ppb;
    }
    return Math.round(total * 100) / 100;
  }
  var TXT_ESTIMADO = 'Es un monto estimado que calcula el sistema automáticamente con los precios de la factura. Es solo una referencia: el monto final lo define el modulador.';
  function formDescuento(pre) {
    var lista = clientes();
    var h = '<div class="hoja-cab"><div><h2>Pedido de descuento</h2><p>Lo responde el modulador desde el Tablero.</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      '<form id="f-desc" class="form">' +
      '<label class="campo">Cliente<select name="cliente" required><option value="">Elegí el cliente</option>' + lista.map(function (c) { return '<option value="' + esc(c.codigo) + '"' + (pre.cliente === c.codigo ? ' selected' : '') + '>' + esc(c.codigo + ' · ' + c.nombre) + '</option>'; }).join('') + '</select></label>' +
      '<label class="campo">Factura<select name="factura" required></select></label>' +
      '<fieldset class="campo skus"><legend>SKU y cantidad</legend><div id="f-skus"></div>' +
      '<button type="button" class="btn sec ancho" id="b-mas-sku">+ Agregar otro SKU de esta factura</button></fieldset>' +
      (verEstimado() ? '<div class="d-estim" id="d-estim" hidden><p>Monto estimado del descuento: <b id="d-estim-m"></b></p><small>' + TXT_ESTIMADO + '</small></div>' : '') +
      '<label class="campo">Motivo<select name="motivo" required><option value="">Elegí el motivo</option>' + MOTIVOS_DESC.map(function (m) { return '<option>' + esc(m) + '</option>'; }).join('') + '</select></label>' +
      '<label class="campo">Detalle<textarea name="detalle" rows="2" placeholder="Opcional"></textarea></label>' +
      '<button class="btn prim grande ancho" type="submit">Enviar pedido</button></form>';
    abrirHoja(h);
    var f = document.getElementById('f-desc');
    function facturas() {
      var c = ruta().clientes[f.cliente.value];
      var fs = (c && c.facturas) || [];
      f.factura.innerHTML = '<option value="">' + (fs.length ? 'Elegí la factura' : 'Sin facturas cargadas') + '</option>' + fs.map(function (x) { return '<option>' + esc(x.nro) + '</option>'; }).join(''); // solo las facturas de la hoja de ruta
      if (fs.length === 1) f.factura.value = fs[0].nro;
      skus();
    }
    // Varios SKU de la misma factura: una fila por SKU con su cantidad en bultos.
    var $skus = document.getElementById('f-skus');
    function itemsFactura() {
      var c = ruta().clientes[f.cliente.value], fa = c && (c.facturas || []).filter(function (x) { return x.nro === f.factura.value; })[0];
      return (fa && fa.items) || [];
    }
    function opcionesSku(sel, valor) {
      var it = itemsFactura();
      sel.innerHTML = '<option value="">' + (it.length ? 'Elegí el SKU' : f.factura.value ? 'Esta factura no trae el detalle de productos' : 'Elegí primero la factura') + '</option>' + it.map(function (x) { return '<option value="' + esc(x.sku) + '">' + esc(x.sku + (x.desc ? ' · ' + x.desc : '') + ' (' + textoFacturado(x.bultos, upbDe(x)) + ')') + '</option>'; }).join(''); // solo los SKU de la factura
      sel.value = valor && it.some(function (x) { return x.sku === valor; }) ? valor : '';
    }
    function filaSku() {
      var d = document.createElement('div');
      d.className = 'fila-sku';
      d.innerHTML = '<div class="s-top"><select class="s-sku" aria-label="SKU"></select><button type="button" class="icono-btn s-quitar" aria-label="Quitar este SKU">✕</button></div>' +
        '<div class="s-cants"><label>Bultos<input class="s-bul" type="number" inputmode="numeric" min="0" step="1" placeholder="0"></label>' +
        '<label>Unidades<input class="s-uni" type="number" inputmode="numeric" min="0" step="1" placeholder="0"><small class="s-upb"></small></label></div>' +
        '<p class="s-fact"></p>';
      var sel = d.querySelector('.s-sku');
      opcionesSku(sel);
      // Unidades por bulto del SKU elegido (si se sabe), para orientar y controlar lo que carga.
      var upbFila = function () {
        var x = itemsFactura().filter(function (y) { return y.sku === sel.value; })[0], n = upbDe(x), fb0 = x ? +x.bultos || 0 : 0;
        d.querySelector('.s-upb').textContent = n ? '(el bulto trae ' + n + ')' : '';
        d.querySelector('.s-uni').max = n ? Math.min(n - 1, Math.round(fb0 * n)) : '';
        d.querySelector('.s-bul').max = x ? Math.floor(fb0 + 1e-9) : '';
        var fac = d.querySelector('.s-fact');
        fac.textContent = x ? 'En la factura: ' + textoFacturado(fb0, n) : '';
      };
      sel.onchange = function () { otro(sel, 'Código del SKU'); upbFila(); };
      d.querySelector('.s-quitar').onclick = function () { if ($skus.children.length > 1) d.remove(); else { sel.value = ''; d.querySelector('.s-bul').value = ''; d.querySelector('.s-uni').value = ''; upbFila(); } };
      $skus.appendChild(d);
      return d;
    }
    function skus() {
      Array.prototype.forEach.call($skus.querySelectorAll('.s-sku'), function (sel) { opcionesSku(sel, sel.value && sel.value !== '__otro' ? sel.value : ''); });
    }
    function otro(sel, txt) {
      if (sel.value !== '__otra' && sel.value !== '__otro') return;
      var v = prompt(txt);
      if (v && v.trim()) { var o = document.createElement('option'); o.value = o.textContent = v.trim(); sel.insertBefore(o, sel.lastChild); sel.value = v.trim(); } else sel.value = '';
      if (sel === f.factura) skus();
    }
    f.cliente.onchange = facturas;
    f.factura.onchange = function () { otro(f.factura, 'Número de factura'); skus(); };
    document.getElementById('b-mas-sku').onclick = function () { filaSku().querySelector('.s-sku').focus(); };
    filaSku();
    facturas();
    // Desde las 17:00: el monto estimado se actualiza a medida que el chofer elige SKU y cantidades.
    function pintarEstimado() {
      var box = document.getElementById('d-estim'); if (!box) return;
      var items = [];
      Array.prototype.forEach.call($skus.querySelectorAll('.fila-sku'), function (r) {
        var sku = r.querySelector('.s-sku').value, bu = Number(r.querySelector('.s-bul').value || 0), un = Number(r.querySelector('.s-uni').value || 0);
        if (sku && bu + un > 0) items.push({ sku: sku, bultos: bu, unidades: un });
      });
      var m = items.length ? estimarDescuento(f.cliente.value, f.factura.value, items) : null;
      box.hidden = m == null;
      if (m != null) document.getElementById('d-estim-m').textContent = '$ ' + m.toLocaleString('es-AR', { maximumFractionDigits: 2 });
    }
    if (verEstimado()) { f.addEventListener('input', pintarEstimado); f.addEventListener('change', pintarEstimado); }
    f.onsubmit = function (ev) {
      ev.preventDefault();
      if (f.motivo.value === 'Otro' && !f.detalle.value.trim()) { avisar('Contá el motivo en el detalle.', true); return; }
      var c = ruta().clientes[f.cliente.value], it = itemsFactura(), items = [], vistos = {}, malo = '';
      Array.prototype.forEach.call($skus.querySelectorAll('.fila-sku'), function (r) {
        var sku = r.querySelector('.s-sku').value, tb = r.querySelector('.s-bul').value, tu = r.querySelector('.s-uni').value;
        if (!sku && tb === '' && tu === '') return; // fila vacía
        if (!sku || !it.some(function (y) { return y.sku === sku; })) { malo = 'Elegí el SKU en cada fila (solo los de la factura).'; return; }
        var bu = tb === '' ? 0 : Number(tb), un = tu === '' ? 0 : Number(tu);
        if (!(bu >= 0 && un >= 0 && bu % 1 === 0 && un % 1 === 0)) { malo = 'Bultos y unidades van en números enteros.'; return; }
        if (!(bu + un > 0)) { malo = 'Poné los bultos o las unidades de cada SKU.'; return; }
        var it1 = it.filter(function (y) { return y.sku === sku; })[0];
        if (it1) it1 = Object.assign({}, it1, { upb: upbDe(it1) });
        // No se puede pedir más de lo que tiene la factura para ese SKU.
        if (it1 && +it1.bultos > 0) {
          var pedido = it1.upb ? bu + un / it1.upb : bu, fact = +it1.bultos;
          if (!it1.upb && un) { /* sin saber las unidades por bulto solo se controlan los bultos */ }
          if (pedido > fact + 1e-6 || (!it1.upb && bu > Math.ceil(fact - 1e-9))) { malo = 'En la factura hay ' + textoFacturado(fact, it1.upb) + ' del SKU ' + String(sku).split(' - ')[0] + ': no se puede pedir más.'; return; }
        }
        if (it1 && it1.upb && un >= it1.upb) { malo = 'El SKU ' + sku + ' trae ' + it1.upb + ' unidades por bulto: ' + un + ' unidades son ' + Math.floor(un / it1.upb) + ' bulto(s) y ' + (un % it1.upb) + ' unidades.'; return; }
        if (vistos[sku]) { malo = 'El SKU ' + sku + ' está repetido.'; return; }
        vistos[sku] = 1;
        var x = it.filter(function (y) { return y.sku === sku; })[0];
        // bultos y unidades por separado; cantidad/cantTxt quedan con el formato anterior ("1.03" = 1 bulto y 3 unidades).
        items.push({ sku: sku, desc: x && x.desc ? x.desc : null, bultos: bu, unidades: un, cantidad: +(bu + '.' + (un < 10 ? '0' + un : String(un))), cantTxt: bu + '.' + (un < 10 ? '0' + un : String(un)) });
      });
      if (!malo && !items.length) malo = 'Agregá al menos un SKU con su cantidad.';
      if (malo) { avisar(malo, true); return; }
      var total = items.reduce(function (a, x) { return a + x.cantidad; }, 0), totB = items.reduce(function (a, x) { return a + x.bultos; }, 0), totU = items.reduce(function (a, x) { return a + x.unidades; }, 0);
      var d = { dia: DIA, pat: st.pat, cliente: f.cliente.value, nombreCliente: c ? c.nombre : '', factura: f.factura.value,
        items: items, sku: items.length === 1 ? items[0].sku + (items[0].desc ? ' - ' + items[0].desc : '') : items.length + ' SKUs', cantidad: total, unidad: 'bultos', totBultos: totB, totUnidades: totU,
        motivo: f.motivo.value, detalle: f.detalle.value.trim() || null, estado: 'pendiente', uid: fb.sesion().uid, usuario: fb.sesion().usuario, nombre: st.perfil.nombre || fb.sesion().usuario, t: fb.AHORA, tLocal: Date.now() };
      var loc = leer('ldAppDescLocal', []);
      loc.push(d); guardar('ldAppDescLocal', loc.slice(-50));
      fb.encolar('post', 'descuentos', d);
      cerrarHoja();
      avisar('Pedido de descuento enviado.');
      verVista('desc');
      pintarDescuentos();
    };
  }

  // ---------- mapa ----------
  function pintarMapa() {
    if (st.vista !== 'mapa' || !document.getElementById('mapa') || typeof L === 'undefined') return;
    if (!mapa) {
      mapa = L.map('mapa', { zoomControl: true }).setView([-38.95, -68.06], 12);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(mapa);
      capaCli = L.layerGroup().addTo(mapa);
      encuadrado = false;
    }
    capaCli.clearLayers();
    var pts = [], usarOpt = st.opt && st.verOpt, numOpt = {};
    if (usarOpt) {
      ordenOptimo(clientes().filter(function (c) { return !c.vis; })).forEach(function (c, i) { numOpt[c.codigo] = i + 1; });
      var r0 = ruta(), linea = st.opt.g || [st.opt.origen].concat(st.opt.res.orden.map(function (cod) { return r0 && r0.clientes[cod] && r0.clientes[cod].ll; }).filter(Boolean));
      L.polyline(linea, { color: '#fff', weight: 7, opacity: 0.9, interactive: false }).addTo(capaCli);
      L.polyline(linea, { color: '#F07F1D', weight: 4, opacity: 0.95, dashArray: st.opt.g ? null : '6 8', interactive: false }).addTo(capaCli);
    }
    clientes().forEach(function (c) {
      if (!c.ll) return;
      var vis = c.vis, html, tam, anc;
      if (!vis) { html = '<i class="mk mk-pend' + (usarOpt ? ' mk-opt' : '') + '"><b>' + (usarOpt ? numOpt[c.codigo] || '' : c.n || '') + '</b></i>'; tam = [30, 38]; anc = [15, 37]; }
      else { html = '<i class="mk mk-' + (vis.estado === 'modulado' ? 'no' : 'ok') + '">' + (vis.estado === 'modulado' ? '✕' : '✓') + '</i>'; tam = [24, 24]; anc = [12, 12]; }
      var m = L.marker(c.ll, { icon: L.divIcon({ className: 'mk-env', html: html, iconSize: tam, iconAnchor: anc }), zIndexOffset: vis ? 0 : 500, title: c.nombre });
      m.on('click', function () { fichaCliente(c.codigo); });
      m.addTo(capaCli);
      pts.push(c.ll);
    });
    if (st.gps.ll) {
      if (!yo) yo = L.circleMarker(st.gps.ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#1F6FD1', fillOpacity: 1 });
      yo.setLatLng(st.gps.ll).addTo(capaCli);
      pts.push(st.gps.ll);
    }
    if (!encuadrado && pts.length) { mapa.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 }); encuadrado = true; }
  }

  // ---------- GPS ----------
  function empezarGps() {
    if (!('geolocation' in navigator)) { st.gps = { estado: 'error', error: 'Este celular no tiene GPS disponible en el navegador.' }; pintarEstado(); return; }
    if (watchId != null) return;
    st.gps.estado = 'buscando'; pintarEstado();
    watchId = navigator.geolocation.watchPosition(posicion, function (e) {
      st.gps.estado = 'error';
      st.gps.error = e.code === 1 ? 'Sin permiso de ubicación: activalo en los ajustes del navegador para esta página.' : 'No se pudo obtener la ubicación.';
      if (e.code === 1) avisar(st.gps.error, true);
      pintarEstado();
    }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
    pantallaEncendida();
  }
  function posicion(p) {
    var ll = [Math.round(p.coords.latitude * 1e6) / 1e6, Math.round(p.coords.longitude * 1e6) / 1e6], ahora = Date.now();
    st.gps = { estado: 'ok', ll: ll, acc: p.coords.accuracy, vel: p.coords.speed, t: ahora };
    pintarEstado();
    if (yo && mapa) yo.setLatLng(ll);
    else if (st.vista === 'mapa') pintarMapa();
    if (!st.pat || !navigator.onLine) { if (st.pat) traza(ll, ahora); return; }
    if (!ultGps || ahora - ultGps.t > 20000 || metros(ultGps.ll, ll) > 50) {
      ultGps = { t: ahora, ll: ll };
      actualizarSeguimientos();
      fb.put('dias/' + DIA + '/gps/' + st.pat, { lat: ll[0], lng: ll[1], acc: Math.round(p.coords.accuracy), vel: p.coords.speed == null ? null : Math.round(p.coords.speed * 3.6), t: fb.AHORA, tLocal: ahora, uid: fb.sesion().uid, usuario: fb.sesion().usuario })
        .catch(function () { /* se manda en la próxima */ });
    }
    traza(ll, ahora);
  }
  // Recorrido real del camión: un punto cada minuto o cada 150 m (se guarda aunque no haya señal).
  function traza(ll, ahora) {
    if (ultTraza && ahora - ultTraza.t < 60000 && metros(ultTraza.ll, ll) < 150) return;
    ultTraza = { t: ahora, ll: ll };
    fb.encolar('post', 'dias/' + DIA + '/trazas/' + st.pat, { lat: ll[0], lng: ll[1], t: ahora });
  }
  function pararGps() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null; st.gps = { estado: 'apagado' };
    if (wake) { wake.release().catch(function () {}); wake = null; }
  }
  // Mientras la app está abierta, la pantalla no se apaga (el GPS de una página web se corta con la pantalla apagada).
  function pantallaEncendida() {
    if (!st.pantalla || !('wakeLock' in navigator) || wake || document.visibilityState !== 'visible') return;
    navigator.wakeLock.request('screen').then(function (w) { wake = w; w.addEventListener('release', function () { wake = null; }); }, function () {});
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && st.pat) { pantallaEncendida(); fb && fb.vaciarCola(); } });
  window.addEventListener('online', pintarEstado);
  window.addEventListener('offline', pintarEstado);

  // ---------- menú, jornada, salir ----------
  function menu() {
    var lista = clientes(), pend = lista.filter(function (c) { return !c.vis; }).length;
    abrirHoja('<div class="hoja-cab"><div><h2>' + esc(st.pat) + '</h2><p>' + esc(st.perfil.nombre || fb.sesion().usuario) + '</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      '<label class="interruptor"><input type="checkbox" id="sw-pant"' + (st.pantalla ? ' checked' : '') + '><span></span>Mantener la pantalla encendida<small>Así el GPS sigue mandando la ubicación.</small></label>' +
      '<button type="button" class="btn malo grande ancho" id="m-cerrar">Cerrar jornada</button>' +
      (pend ? '<p class="sub centrado">Quedan ' + pend + ' clientes pendientes.</p>' : '') +
      '<button type="button" class="btn sec ancho" id="m-camion">Cambiar de camión</button>' +
      '<button type="button" class="btn sec ancho" id="m-salir">Salir de la cuenta</button>' +
      '<p class="pie">Datos sin enviar: ' + fb.pendientes() + '. Se mandan solos cuando hay señal.</p>');
    document.getElementById('sw-pant').onchange = function (e) {
      st.pantalla = e.target.checked;
      if (st.pantalla) pantallaEncendida(); else if (wake) { wake.release().catch(function () {}); wake = null; }
    };
    document.getElementById('m-cerrar').onclick = function () {
      if (!confirm(pend ? 'Quedan ' + pend + ' clientes pendientes. ¿Cerrás la jornada igual?' : '¿Cerrás la jornada de ' + st.pat + '?')) return;
      preguntaCierre(st.pat);
    };
    function terminarJornada() {
      fb.encolar('patch', 'dias/' + DIA + '/sesiones/' + st.pat, { fin: fb.AHORA });
      var res = resumenJornada();
      guardar('ldAppUltimoResumen', res);
      dejarCamion();
      setTimeout(function () { verResumen(res); }, 400);
    }
    st.terminarJornada = terminarJornada;
    document.getElementById('m-camion').onclick = function () {
      if (!confirm('¿Dejás el camión ' + st.pat + ' sin cerrar la jornada?')) return;
      dejarCamion();
    };
    document.getElementById('m-salir').onclick = function () {
      if (fb.pendientes() && !confirm('Hay ' + fb.pendientes() + ' datos sin enviar. Si salís ahora se pierden. ¿Salís igual?')) return;
      salir();
    };
  }
  // ---------- resumen de jornada (al cerrar) ----------
  function brutoFacturas(fs) { return fs.reduce(function (a, f) { var m = Math.abs(+f.importe || 0); return a + (esNotaCredito(f) ? -m : m); }, 0); }
  function resumenJornada() {
    var ent = [], rech = [], sinVis = 0;
    soloClientes().forEach(function (c) {
      var v = c.vis, fs = c.facturas || [], nom = c.nombre || '';
      if (!v || v.estado === 'no_concretada') { sinVis++; return; }
      var bruto = fs.length ? brutoFacturas(fs) : Math.max(0, +c.importe || 0);
      if (v.estado === 'entregado') ent.push({ cod: c.codigo, nombre: nom, monto: bruto });
      else if (v.estado === 'parcial') {
        if (v.rechazadas && v.rechazadas.length) {
          var r = fs.filter(function (f) { return v.rechazadas.indexOf(f.nro) >= 0; }), mr = r.length ? brutoFacturas(r) : +v.importeRech || 0;
          ent.push({ cod: c.codigo, nombre: nom, monto: bruto - mr, parcial: true });
          rech.push({ cod: c.codigo, nombre: nom, monto: mr, det: 'Parcial: ' + v.rechazadas.join(', ') });
        } else ent.push({ cod: c.codigo, nombre: nom, monto: bruto, parcial: true, det: v.nota });
      } else if (v.estado === 'modulado') rech.push({ cod: c.codigo, nombre: nom, monto: bruto, det: v.motivo || '' });
    });
    var desc = misDescuentos().map(function (d) { return { cod: d.cliente, nombre: d.nombreCliente || '', estado: d.estado, monto: d.monto != null ? +d.monto : null, motivo: d.motivo || '' }; });
    var com = leer(claveCom(), []).map(function (x) { var c = (ruta() && ruta().clientes[x.cliente]) || {}; return { cod: x.cliente, nombre: c.nombre || '', items: x.items }; });
    return { pat: st.pat, dia: DIA, chofer: st.perfil.nombre || fb.sesion().usuario, t: Date.now(), ent: ent, rech: rech, desc: desc, com: com, sinVis: sinVis };
  }
  function verResumen(r) {
    if (!r) return;
    var suma = function (l) { return l.reduce(function (a, x) { return a + (+x.monto || 0); }, 0); };
    var dAp = r.desc.filter(function (d) { return d.estado === 'aprobado'; });
    var porArt = {}; r.com.forEach(function (x) { (x.items || []).forEach(function (i) { porArt[i.art] = (porArt[i.art] || 0) + (+i.cantidad || 0); }); });
    var fila = function (x, extra) { return '<li><span><b>' + esc(x.cod) + '</b> ' + esc(x.nombre) + (extra ? '<small>' + extra + '</small>' : '') + '</span><b class="rj-m">' + (x.monto != null ? plata(x.monto) : '—') + '</b></li>'; };
    var bloque = function (cls, tit, n, tot, cuerpo, vacio) {
      return '<section class="rj-sec ' + cls + '"><h3><span>' + tit + ' <small>(' + n + ')</small></span>' + (tot != null ? '<b>' + plata(tot) + '</b>' : '') + '</h3>' + (n ? cuerpo : '<p class="rj-vacio">' + vacio + '</p>') + '</section>';
    };
    var estD = { pendiente: 'Sin respuesta', aprobado: 'Aprobado', rechazado: 'Rechazado' };
    abrirHoja('<div class="hoja-cab"><div><span class="cod">' + esc(r.pat) + ' · ' + fechaCorta(r.dia) + '</span><h2>Resumen de jornada</h2><p class="rj-prueba">Versión en prueba, aún no confirmada. Cualquier corrección/mejora comunicarse con Darian</p><p>' + esc(r.chofer) + ' · cerrada a las ' + hhmm(r.t) + '</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      '<div class="rj-kpis"><div><small>Entregados</small><b>' + r.ent.length + '</b><span>' + plata(suma(r.ent)) + '</span></div><div class="mal"><small>Rechazos</small><b>' + r.rech.length + '</b><span>' + plata(suma(r.rech)) + '</span></div>' +
      '<div class="desc"><small>Descuentos</small><b>' + r.desc.length + '</b><span>' + plata(suma(dAp)) + '</span></div><div class="com"><small>Comodatos</small><b>' + r.com.length + '</b><span>pedidos</span></div></div>' +
      (r.sinVis ? '<p class="sub">' + r.sinVis + (r.sinVis === 1 ? ' cliente quedó' : ' clientes quedaron') + ' sin visitar o sin concretar.</p>' : '') +
      bloque('ent', 'Pedidos entregados', r.ent.length, suma(r.ent), '<ul class="rj-lista">' + r.ent.map(function (x) { return fila(x, x.parcial ? 'Entrega parcial' + (x.det ? ': ' + esc(x.det) : '') : ''); }).join('') + '</ul>', 'No hubo entregas.') +
      bloque('rech', 'Rechazos', r.rech.length, suma(r.rech), '<ul class="rj-lista">' + r.rech.map(function (x) { return fila(x, esc(x.det || '')); }).join('') + '</ul>', 'No hubo rechazos.') +
      bloque('desc', 'Descuentos', r.desc.length, suma(dAp), '<ul class="rj-lista">' + r.desc.map(function (x) { return fila(x, esc(x.motivo) + ' · ' + (estD[x.estado] || x.estado)); }).join('') + '</ul>' + (dAp.length !== r.desc.length ? '<p class="rj-nota">El total suma solo los aprobados.</p>' : ''), 'No pediste descuentos.') +
      bloque('com', 'Comodatos realizados', r.com.length, null, '<ul class="rj-lista">' + r.com.map(function (x) { return '<li><span><b>' + esc(x.cod) + '</b> ' + esc(x.nombre) + '<small>' + esc((x.items || []).map(function (i) { return i.cantidad + ' ' + i.art; }).join(', ')) + '</small></span></li>'; }).join('') + '</ul>' +
        '<p class="rj-nota">Total en bultos: ' + esc(Object.keys(porArt).map(function (k) { return porArt[k] + ' ' + k; }).join(' · ')) + '</p>', 'No pediste comodatos.') +
      '<button type="button" class="btn prim grande ancho" data-cerrar>Listo</button>');
  }
  function dejarCamion() {
    cerrarHoja();
    oyentesRuta.forEach(function (o) { o.cerrar(); }); oyentesRuta = [];
    pararGps();
    if (mapa) { mapa.remove(); mapa = null; yo = null; }
    st.pat = null; st.visitas = {}; st.local = {}; st.vista = 'clientes'; st.rutas = null;
    guardar('ldAppCamion', null);
    HOY = LTFirebase.dia(); diaElegido = '';
    if (DIA !== HOY) { DIA = HOY; st.sesiones = {}; st.descuentos = {}; pantallaCamion(); escucharDia(); return; }
    pantallaCamion();
    consultarDia();
  }
  function salir() {
    cerrarHoja(); cerrarTodo();
    st.pat = null; guardar('ldAppCamion', null); guardar('ldAppPerfil', null);
    fb.salir();
    pantallaEntrar();
  }

  // ---------- hoja (panel que sube desde abajo) ----------
  // ---------- botón "atrás" del celular ----------
  // Cada hoja (ficha, formularios) y cada vista secundaria agregan un paso al historial: "atrás" la cierra
  // en lugar de salir de la app. En la pantalla principal hay que tocar "atrás" dos veces para salir.
  var hojaEnHistorial = false, ignorarPop = false, enBase = false;
  history.replaceState({ lt: 'base' }, '');
  history.pushState({ lt: 'app' }, '');
  // Después del primer "atrás" en la pantalla principal la app queda en el primer paso del historial:
  // el próximo "atrás" sale. Si en cambio el chofer sigue usando la app, se vuelve a poner el resguardo.
  document.addEventListener('pointerdown', function () {
    if (enBase) { enBase = false; history.pushState({ lt: 'app' }, ''); }
  }, true);
  window.addEventListener('popstate', function (e) {
    var est = e.state && e.state.lt;
    if (ignorarPop) { ignorarPop = false; return; } // lo disparó cerrarHoja() al sacar su paso del historial
    if (!$hoja.hidden && eligiendoArch && Date.now() - eligiendoArch < 10 * 6e4) { history.pushState({ lt: 'hoja' }, ''); hojaEnHistorial = true; return; } // volvió de la cámara
    if (!$hoja.hidden) { hojaEnHistorial = false; guardarBorr(null); cerrarHojaUI(); if (est === 'hoja') history.back(); return; }
    if (st.pat && st.vista !== 'clientes') { verVista('clientes', true); return; }
    if (est === 'base') { enBase = true; avisar('Tocá atrás de nuevo para salir de la app.'); }
  });
  function abrirHoja(html) {
    if ($hoja.hidden && !hojaEnHistorial) {
      if (enBase) { enBase = false; history.pushState({ lt: 'app' }, ''); }
      history.pushState({ lt: 'hoja' }, ''); hojaEnHistorial = true;
    }
    $hoja.innerHTML = '<div class="hoja-fondo" data-cerrar></div><div class="hoja-panel" role="dialog" aria-modal="true">' + html + '</div>';
    $hoja.hidden = false;
    document.body.classList.add('con-hoja');
    Array.prototype.forEach.call($hoja.querySelectorAll('[data-cerrar]'), function (b) { b.onclick = cerrarHoja; });
    var p = $hoja.querySelector('.hoja-panel');
    p.scrollTop = 0;
  }
  function cerrarHojaUI() { $hoja.hidden = true; $hoja.innerHTML = ''; document.body.classList.remove('con-hoja'); }
  function cerrarHoja() {
    guardarBorr(null);
    cerrarHojaUI();
    if (hojaEnHistorial) { hojaEnHistorial = false; if (history.state && history.state.lt === 'hoja') { ignorarPop = true; history.back(); } }
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$hoja.hidden) cerrarHoja(); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
  iniciar();
})();
