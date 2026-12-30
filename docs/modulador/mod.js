/* App del modulador · Logística Total
   El modulador entra con su usuario (rol "modulador") y desde el celular:
   - responde los descuentos que piden los choferes (con el monto calculado por el sistema),
   - responde las visitas no concretadas (re-visita / no volver / en gestión), con chat y foto del chofer,
   - ve el avance de cada camión y el estado de cada cliente.
   Escribe lo mismo que el Tablero (descuentos/{id} y dias/{día}/noconcretadas). Las notificaciones de descuentos
   y no concretadas nuevas las manda el Tablero abierto con la extensión a las suscripciones de pushMod/{uid}. */
/* global LTFirebase */
(function () {
  'use strict';
  var $app = document.getElementById('app'), $aviso = document.getElementById('aviso');
  var fb = window.LTFirebase && LTFirebase.crear(window.LT_FIREBASE, { prefijo: 'ldMod' });
  var HOY = window.LTFirebase ? LTFirebase.dia() : '';
  var TXT_EST = { entregado: 'Entregado', parcial: 'Parcial', modulado: 'No entregado' };

  var st = { perfil: null, rutas: {}, visitas: {}, sesiones: {}, nc: {}, desc: {}, tab: '', abierto: {}, error: '', av: { estado: null, ocupado: false, error: '' } };
  var sel = { monto: {}, resp: {}, chat: {} }, oyentes = [], timer = null, timerRutas = null, pendiente = false;

  // ---------- utilidades ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hhmm(t) { if (!t) return ''; var d = new Date(+t); return isNaN(d) ? '' : ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function plata(n) { return '$ ' + (Math.round((+n || 0) * 100) / 100).toLocaleString('es-AR'); }
  function avisar(txt, malo) {
    $aviso.textContent = txt; $aviso.className = 'aviso' + (malo ? ' malo' : ''); $aviso.hidden = false;
    clearTimeout(avisar.t); avisar.t = setTimeout(function () { $aviso.hidden = true; }, malo ? 6000 : 3000);
  }
  var SUF_DER = { pend: '-PEND', rec: '-REC' };
  function tipoDer(p) { p = String(p || ''); for (var k in SUF_DER) { var s = SUF_DER[k]; if (p.length > s.length && p.slice(-s.length) === s) return k; } return ''; }
  function patBase(p) { var t = tipoDer(p); return t ? String(p).slice(0, -SUF_DER[t].length) : String(p == null ? '' : p); }
  function chapa(p) {
    var h = '<span class="chapa"><span>' + esc(patBase(p)) + '</span></span>', t = tipoDer(p);
    return t ? '<span class="chapa-pend">' + h + '<b class="cartel-pend' + (t === 'rec' ? ' rec' : '') + '">' + (t === 'rec' ? 'Recarga' : 'Pendientes') + '</b></span>' : h;
  }
  function quien() { return (st.perfil && st.perfil.nombre) || fb.sesion().usuario; }
  function esperaTxt(t) { var m = Math.floor((Date.now() - (+t || Date.now())) / 6e4); return m < 1 ? 'recién' : 'hace ' + (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'); }
  // Montos: el último separador con 1 o 2 dígitos son los centavos; el resto, miles (igual que el Tablero).
  function leerMonto(txt) {
    txt = String(txt == null ? '' : txt).trim().replace(/\$|\s/g, '');
    if (!txt) return null;
    var m = /^(.*)[.,;](\d{1,2})$/.exec(txt);
    txt = m ? m[1].replace(/[.,;]/g, '') + '.' + m[2] : txt.replace(/[.,;]/g, '');
    var n = Number(txt);
    return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
  }

  // ---------- cálculo del descuento (mismo que el Tablero) ----------
  function unidadesPorBulto(t) {
    t = String(t || '').toUpperCase();
    var m = /(\d+)\s*X\s*(\d+)(?!\s*(?:CC|ML|L|GR|G|KG)\b)/.exec(t);
    if (m && +m[1] <= 12 && +m[2] <= 48) return +m[1] * +m[2];
    m = /X\s*(\d+)(?!\s*(?:CC|ML|L|GR|G|KG|\.\d))/.exec(t);
    return m && +m[1] > 0 && +m[1] <= 60 ? +m[1] : null;
  }
  function leerCantidad(x) {
    if (x.bultos != null || x.unidades != null) return { bultos: +x.bultos || 0, unidades: +x.unidades || 0 };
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
    if (!fa) return { error: 'No encontré la factura ' + (d.factura || '') + ' en la hoja de ruta.' };
    var codDe = function (s) { return String(s || '').split(' - ')[0].trim(); }, det = [], total = 0, error = '';
    items.forEach(function (x) {
      var lin = (fa.items || []).filter(function (y) { return codDe(y.sku) === codDe(x.sku); })[0], q = leerCantidad(x);
      if (!lin) { error = error || 'El SKU ' + codDe(x.sku) + ' no está en la factura.'; return; }
      if (!q) { error = error || 'No entendí la cantidad "' + (x.cantTxt || x.cantidad) + '".'; return; }
      var ppb = lin.ppb || (lin.bultos > 0 ? lin.importe / lin.bultos : 0), upb = lin.upb || unidadesPorBulto(lin.sku + ' ' + (lin.desc || ''));
      if (!ppb && lin.bultos > 0 && !(+lin.importe)) { det.push(codDe(x.sku) + ': sin cargo (bonificado 100 %) = ' + plata(0)); return; }
      if (!ppb) { error = error || 'La factura no trae el precio de ' + codDe(x.sku) + '.'; return; }
      if (q.unidades && !upb) { error = error || 'No sé cuántas unidades trae el bulto de ' + codDe(x.sku) + '.'; return; }
      if (q.unidades && q.unidades >= upb) { error = error || 'En ' + codDe(x.sku) + ' cargó ' + q.unidades + ' unidades y el bulto trae ' + upb + '.'; return; }
      var b = q.bultos + (q.unidades ? q.unidades / upb : 0), m = Math.round(b * ppb * 100) / 100;
      total += m;
      det.push(codDe(x.sku) + ': ' + (q.bultos ? q.bultos + ' bulto' + (q.bultos > 1 ? 's' : '') : '') + (q.bultos && q.unidades ? ' y ' : '') + (q.unidades ? q.unidades + ' de ' + upb + ' unid.' : '') + ' × ' + plata(ppb) + ' = ' + plata(m));
    });
    if (error) return { error: error };
    return { monto: Math.round(total * 100) / 100, detalle: det };
  }

  // ---------- actualización automática de la app ----------
  var VER = ((document.currentScript && /[?&]v=([^&]+)/.exec(document.currentScript.src)) || [])[1] || '';
  function revisarVersion() {
    if (!VER || !window.fetch || navigator.onLine === false) return;
    fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.v || j.v === VER || escribiendo()) return;
      var ult = null; try { ult = JSON.parse(sessionStorage.getItem('ldModRecarga')); } catch (e) { /* nada */ }
      if (ult && ult.v === j.v && Date.now() - ult.t < 10 * 6e4) return;
      try { sessionStorage.setItem('ldModRecarga', JSON.stringify({ v: j.v, t: Date.now() })); } catch (e) { /* nada */ }
      location.reload();
    }, function () { /* sin señal */ });
  }
  setTimeout(revisarVersion, 4000);
  setInterval(revisarVersion, 5 * 6e4);

  // ---------- entrada ----------
  function iniciar() {
    if (!fb) return pantallaSimple('Falta configurar la app', 'Todavía no se cargaron los datos del proyecto de Firebase.');
    fb.alVencer = function () { parar(); pantallaEntrar('La sesión venció. Volvé a entrar.'); };
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).then(null, function () { /* sin SW */ });
    if (!fb.sesion()) return pantallaEntrar();
    cargarPerfil();
  }
  function pantallaSimple(tit, txt, boton) {
    $app.innerHTML = '<main class="centro"><img class="logo" src="icono-192.png" alt=""><h1>' + esc(tit) + '</h1><p>' + esc(txt) + '</p>' +
      (boton ? '<button type="button" class="btn prim" id="b-simple">' + esc(boton.txt) + '</button>' : '') + '</main>';
    if (boton) document.getElementById('b-simple').onclick = boton.fn;
  }
  function pantallaEntrar(msg) {
    $app.innerHTML = '<main class="centro entrar"><img class="logo" src="icono-192.png" alt="">' +
      '<p class="marca">Logística Total SRL</p><h1>LoToDeliver</h1><p class="sub-marca">App del modulador</p>' +
      '<form id="f-entrar" autocomplete="on">' +
      '<label>Usuario<input name="u" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>' +
      '<label>Contraseña<input name="c" type="password" autocomplete="current-password" required></label>' +
      '<p class="error" id="e-entrar">' + esc(msg || '') + '</p>' +
      '<button class="btn prim grande" type="submit">Entrar</button></form></main>';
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
  function salir() { parar(); fb.salir(); st.perfil = null; pantallaEntrar(); }
  function cargarPerfil() {
    pantallaSimple('Cargando…', '');
    fb.get('usuarios/' + fb.sesion().uid).then(function (p) {
      if (!p) { fb.salir(); return pantallaEntrar('Tu usuario no está habilitado.'); }
      if (p.rol !== 'modulador') return pantallaSimple('Esta app es para el modulador', 'Tu usuario es de ' + (p.rol || 'chofer') + '.', { txt: 'Salir', fn: salir });
      st.perfil = p;
      st.tab = ({ '#desc': 'desc', '#nc': 'nc', '#cam': 'cam' })[location.hash] || 'desc';
      escuchar(); cargarRutas(); cargarDatos(); revisarAvisos();
      pintar();
    }, function (e) { pantallaSimple('No se pudo entrar', e.message, { txt: 'Reintentar', fn: cargarPerfil }); });
  }
  function parar() { clearTimeout(timer); clearTimeout(timerRutas); oyentes.forEach(function (o) { o.cerrar(); }); oyentes = []; }

  // ---------- datos ----------
  // Descuentos y no concretadas, en vivo. Hoja de ruta cada 3 min; visitas y sesiones, cada minuto.
  function escuchar() {
    oyentes.forEach(function (o) { o.cerrar(); });
    var err = function (e) { st.error = e && e.message; pintar(); };
    oyentes = [
      fb.escuchar('descuentos', function (v) { st.desc = v || {}; pintar(); }, err, '&orderBy=' + encodeURIComponent('"dia"') + '&equalTo=' + encodeURIComponent('"' + HOY + '"')),
      fb.escuchar('dias/' + HOY + '/noconcretadas', function (v) { st.nc = v || {}; pintar(); }, err),
    ];
  }
  function cargarRutas() {
    clearTimeout(timerRutas);
    fb.get('dias/' + HOY + '/rutas').then(function (r) { st.rutas = r || {}; pintar(); }, function () { /* se reintenta */ })
      .then(function () { timerRutas = setTimeout(cargarRutas, 3 * 6e4); });
  }
  function cargarDatos() {
    clearTimeout(timer);
    Promise.all([fb.get('dias/' + HOY + '/visitas'), fb.get('dias/' + HOY + '/sesiones')]).then(function (x) {
      st.visitas = x[0] || {}; st.sesiones = x[1] || {}; st.error = ''; pintar();
    }, function (e) { st.error = navigator.onLine ? e.message : 'Sin señal: se muestran los últimos datos.'; pintar(); })
      .then(function () { timer = setTimeout(cargarDatos, 6e4); });
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && st.perfil) { cargarDatos(); revisarVersion(); } });
  window.addEventListener('hashchange', function () { var t = ({ '#desc': 'desc', '#nc': 'nc', '#cam': 'cam' })[location.hash]; if (t && t !== st.tab) { st.tab = t; pintar(true); } });

  function descPend() { return Object.keys(st.desc).map(function (k) { return Object.assign({ id: k }, st.desc[k]); }).filter(function (d) { return d.estado === 'pendiente'; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); }); }
  function descResp() { return Object.keys(st.desc).map(function (k) { return Object.assign({ id: k }, st.desc[k]); }).filter(function (d) { return d.estado !== 'pendiente'; }).sort(function (a, b) { return (b.tResp || 0) - (a.tResp || 0); }); }
  function listaNC() {
    var o = [];
    Object.keys(st.nc).forEach(function (pat) { Object.keys(st.nc[pat] || {}).forEach(function (cod) { var n = Object.assign({ pat: pat, cod: cod }, st.nc[pat][cod]); n.visitado = !!(st.visitas[pat] && st.visitas[pat][cod]); o.push(n); }); });
    return o;
  }
  function ncPend() { return listaNC().filter(function (n) { return (n.estado === 'pendiente' || n.estado === 'gestion') && !n.visitado; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); }); }
  function ncResp() { return listaNC().filter(function (n) { return !((n.estado === 'pendiente' || n.estado === 'gestion') && !n.visitado); }).sort(function (a, b) { return (b.tResp || b.tLocal || 0) - (a.tResp || a.tLocal || 0); }); }

  // ---------- pantalla ----------
  // No se redibuja mientras se está escribiendo (se pinta al salir del campo).
  function escribiendo() { var a = document.activeElement; return !!(a && $app.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName)); }
  document.addEventListener('focusout', function () { setTimeout(function () { if (pendiente && !escribiendo()) pintar(); }, 50); });
  function pintar(forzar) {
    if (!st.perfil) return;
    if (!forzar && escribiendo()) { pendiente = true; return; }
    pendiente = false;
    var nD = descPend().length, nN = ncPend().length, y = window.scrollY;
    var d = new Date();
    $app.innerHTML = '<header class="barra"><div><p class="hola">Hola, ' + esc(quien()) + '</p><h1>Modulación · ' + d.getDate() + '/' + (d.getMonth() + 1) + '</h1></div>' +
      '<button type="button" class="icono-btn" id="b-salir" aria-label="Salir">Salir</button></header>' +
      htmlAvisos() + (st.error ? '<p class="m-error">' + esc(st.error) + '</p>' : '') +
      '<main class="m-main">' + (st.tab === 'nc' ? htmlNC() : st.tab === 'cam' ? htmlCam() : htmlDesc()) + '</main>' +
      '<nav class="nav">' +
      '<button type="button" data-tab="desc"' + (st.tab === 'desc' ? ' aria-current="true"' : '') + '><span class="m-ico">💲</span>Descuentos' + (nD ? '<b class="m-badge">' + nD + '</b>' : '') + '</button>' +
      '<button type="button" data-tab="nc"' + (st.tab === 'nc' ? ' aria-current="true"' : '') + '><span class="m-ico">🚫</span>No concretadas' + (nN ? '<b class="m-badge">' + nN + '</b>' : '') + '</button>' +
      '<button type="button" data-tab="cam"' + (st.tab === 'cam' ? ' aria-current="true"' : '') + '><span class="m-ico">🚚</span>Camiones</button></nav>';
    if (!forzar) window.scrollTo(0, y);
    document.title = (nD + nN ? '(' + (nD + nN) + ') ' : '') + 'LoToDeliver · Modulador';
    atar();
  }
  function atar() {
    document.getElementById('b-salir').onclick = function () { if (confirm('¿Salir de la app?')) salir(); };
    qa('[data-tab]').forEach(function (b) { b.onclick = function () { st.tab = b.getAttribute('data-tab'); history.replaceState(null, '', '#' + st.tab); pintar(true); window.scrollTo(0, 0); }; });
    var ba = document.getElementById('m-av-on'); if (ba) ba.onclick = activarAvisos;
    var bq = document.getElementById('m-av-off'); if (bq) bq.onclick = desactivarAvisos;
    qa('[data-m]').forEach(function (i) { i.oninput = function () { sel.monto[i.getAttribute('data-m')] = i.value; i.classList.remove('falta'); }; });
    qa('[data-r]').forEach(function (i) { i.oninput = function () { sel.resp[i.getAttribute('data-r')] = i.value; }; });
    qa('[data-ch]').forEach(function (i) { i.oninput = function () { sel.chat[i.getAttribute('data-ch')] = i.value; }; });
    qa('[data-usar]').forEach(function (b) { b.onclick = function () { var id = b.getAttribute('data-usar'); sel.monto[id] = String(b.getAttribute('data-v')).replace('.', ','); pintar(true); }; });
    qa('[data-ok],[data-no]').forEach(function (b) { b.onclick = function () { responderDesc(b.getAttribute('data-ok') || b.getAttribute('data-no'), b.hasAttribute('data-ok'), b); }; });
    qa('[data-rv],[data-nr]').forEach(function (b) { b.onclick = function () { responderNC(b.getAttribute('data-rv') || b.getAttribute('data-nr'), b.hasAttribute('data-rv') ? 'revisita' : 'norevisitar', b); }; });
    qa('[data-eg]').forEach(function (b) { b.onclick = function () { gestionNC(b.getAttribute('data-eg'), b); }; });
    qa('[data-env]').forEach(function (b) { b.onclick = function () { enviarChat(b.getAttribute('data-env'), b); }; });
    qa('[data-foto]').forEach(function (b) { b.onclick = function () { verArchivo('comprobantes/' + b.getAttribute('data-foto'), 'foto.jpg'); }; });
    qa('[data-adj]').forEach(function (b) { b.onclick = function () { verArchivo('adjuntos/' + b.getAttribute('data-adj'), 'adjunto.pdf'); }; });
    qa('[data-cam]').forEach(function (b) { b.onclick = function () { var p = b.getAttribute('data-cam'); st.abierto[p] = !st.abierto[p]; pintar(true); }; });
  }
  function qa(s) { return Array.prototype.slice.call($app.querySelectorAll(s)); }
  function vacio(t) { return '<p class="vacio">' + t + '</p>'; }

  // ---------- descuentos ----------
  function htmlDesc() {
    var p = descPend(), r = descResp();
    return '<h2 class="m-tit">Descuentos pendientes</h2>' + (p.length ? p.map(tarjetaDesc).join('') : vacio('No hay descuentos esperando respuesta.')) +
      (r.length ? '<details class="m-hechos"><summary>Respondidos hoy (' + r.length + ')</summary>' + r.map(tarjetaDescResp).join('') + '</details>' : '');
  }
  function cabCli(pat, cod, nom, sub) { return '<div class="m-cab">' + chapa(pat) + '<div><b>' + esc(cod + ' · ' + (nom || '')) + '</b><span>' + sub + '</span></div></div>'; }
  function itemsDesc(d) {
    return d.items && d.items.length ? d.items.map(function (x) { return '<li>' + esc(x.sku + (x.desc ? ' - ' + x.desc : '')) + ' — <b>' + esc(cantTexto(x)) + '</b></li>'; }).join('')
      : '<li>' + esc(d.sku || '') + ' — <b>' + esc(d.cantidad) + '</b></li>';
  }
  function tarjetaDesc(d) {
    var k = calcDescuento(d);
    return '<article class="m-card">' + cabCli(d.pat, d.cliente, d.nombreCliente, esc(d.nombre || d.usuario || '') + ' · ' + hhmm(d.tLocal) + ' <em class="m-espera">' + esperaTxt(d.tLocal) + '</em>') +
      '<dl><dt>Factura</dt><dd>' + esc(d.factura || '') + '</dd><dt>Productos</dt><dd><ul class="m-items">' + itemsDesc(d) + '</ul></dd><dt>Motivo</dt><dd>' + esc(d.motivo || '') + (d.detalle ? ': ' + esc(d.detalle) : '') + '</dd></dl>' +
      '<div class="m-calc' + (k.error ? ' err' : '') + '">' + (k.error ? 'Monto calculado: <b>no se pudo calcular</b><small>' + esc(k.error) + '</small>'
        : 'Monto calculado: <b>' + plata(k.monto) + '</b> <button type="button" class="btn-mini" data-usar="' + esc(d.id) + '" data-v="' + k.monto + '">Usar este monto</button><small>' + k.detalle.map(esc).join('<br>') + '</small>') + '</div>' +
      '<label class="campo">Monto a descontar<span class="m-monto"><i>$</i><input inputmode="decimal" autocomplete="off" placeholder="0" data-m="' + esc(d.id) + '" value="' + esc(sel.monto[d.id] || '') + '"></span></label>' +
      '<label class="campo">Respuesta para el chofer (opcional)<textarea rows="2" data-r="' + esc(d.id) + '">' + esc(sel.resp[d.id] || '') + '</textarea></label>' +
      '<div class="m-btns"><button type="button" class="btn ok" data-ok="' + esc(d.id) + '">Aprobar</button><button type="button" class="btn malo" data-no="' + esc(d.id) + '">Rechazar</button></div></article>';
  }
  function tarjetaDescResp(d) {
    return '<article class="m-card hecho">' + cabCli(d.pat, d.cliente, d.nombreCliente, esc(d.nombre || d.usuario || '') + ' · ' + hhmm(d.tLocal)) +
      '<p><span class="pill ' + esc(d.estado) + '">' + (d.estado === 'aprobado' ? 'Aprobado' : 'Rechazado') + '</span> ' + (d.monto != null ? '<b>' + plata(d.monto) + '</b>' : '') + ' <small>' + esc(d.motivo || '') + '</small></p>' +
      (d.respuesta ? '<p class="m-r">' + esc(d.respondio || '') + ': ' + esc(d.respuesta) + '</p>' : '') +
      (d.adjunto ? '<button type="button" class="btn-mini" data-adj="' + esc(d.id) + '">📎 ' + esc(d.adjunto.nombre || 'PDF') + '</button>' : '') +
      '<small class="m-sub">Respondido ' + hhmm(d.tResp) + (d.respondio ? ' por ' + esc(d.respondio) : '') + '</small></article>';
  }
  function responderDesc(id, ok, b) {
    var d = st.desc[id]; if (!d) return;
    var monto = leerMonto(sel.monto[id]), txt = (sel.resp[id] || '').trim();
    if (monto == null && ok) { var im = $app.querySelector('[data-m="' + id + '"]'); if (im) { im.classList.add('falta'); im.focus(); } avisar('Completá el monto a descontar (puede ser 0).', true); return; }
    if (monto == null) monto = 0;
    if (!ok && !txt && !confirm('¿Rechazás el pedido sin escribir el motivo para el chofer?')) return;
    b.disabled = true;
    var k = calcDescuento(d), calc = ok ? (k.error ? { monto: null, error: k.error } : { monto: k.monto, coincide: Math.abs(k.monto - monto) <= 1 }) : null;
    fb.patch('descuentos/' + id, { estado: ok ? 'aprobado' : 'rechazado', monto: monto, calc: calc, respuesta: txt || null, respondio: quien(), tResp: fb.AHORA, uidResp: fb.sesion().uid })
      .then(function () { delete sel.monto[id]; delete sel.resp[id]; avisar(ok ? 'Descuento aprobado.' : 'Descuento rechazado.'); }, function (e) { avisar('No se pudo guardar: ' + e.message, true); b.disabled = false; });
  }

  // ---------- visitas no concretadas ----------
  var EST_NC = { revisita: ['Re-visita', 'aprobado'], norevisitar: ['No re-visitar', 'rechazado'], gestion: ['En gestión', 'pendiente'], pendiente: ['Sin respuesta', 'pendiente'] };
  function htmlNC() {
    var p = ncPend(), r = ncResp();
    return '<h2 class="m-tit">Visitas no concretadas</h2>' + (p.length ? p.map(tarjetaNC).join('') : vacio('No hay visitas no concretadas esperando respuesta.')) +
      (r.length ? '<details class="m-hechos"><summary>Respondidas o resueltas hoy (' + r.length + ')</summary>' + r.map(tarjetaNCResp).join('') + '</details>' : '');
  }
  function cliRuta(n) { var r = st.rutas[n.pat]; return (r && r.clientes && r.clientes[n.cod]) || {}; }
  function chat(n) {
    var m = Object.keys(n.chat || {}).map(function (k) { return n.chat[k]; }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); });
    return m.length ? '<ul class="m-chat">' + m.map(function (x) { return '<li class="' + (x.de === 'modulador' ? 'yo' : 'el') + '"><span>' + esc(x.texto) + '</span><small>' + esc(x.nombre || (x.de === 'modulador' ? 'Modulador' : 'Chofer')) + ' · ' + hhmm(x.tLocal) + '</small></li>'; }).join('') + '</ul>' : '';
  }
  function datosNC(n) {
    var c = cliRuta(n), tel = (c.tel || [])[0];
    return '<dl><dt>Motivo</dt><dd><b>' + esc(n.motivo || '') + '</b>' + (n.nota ? ': ' + esc(n.nota) : '') + '</dd>' +
      (c.domicilio ? '<dt>Domicilio</dt><dd>' + esc(c.domicilio + (c.localidad ? ', ' + c.localidad : '')) + '</dd>' : '') +
      (c.ventana ? '<dt>Ventana</dt><dd>' + esc(c.ventana) + '</dd>' : '') +
      (tel ? '<dt>Teléfono</dt><dd><a href="tel:' + esc(String(tel.n || '').replace(/\D/g, '')) + '">' + esc(tel.t || tel.n) + '</a></dd>' : '') + '</dl>' +
      (n.foto && n.foto.id ? '<button type="button" class="btn sec ancho" data-foto="' + esc(n.foto.id) + '">🖼 Ver foto del chofer</button>' : '');
  }
  function tarjetaNC(n) {
    var id = n.pat + '/' + n.cod, enG = n.estado === 'gestion';
    return '<article class="m-card nc">' + cabCli(n.pat, n.cod, n.cliente || cliRuta(n).nombre, esc(n.chofer || n.usuario || '') + ' · ' + hhmm(n.tLocal) + (n.intento > 1 ? ' · ' + n.intento + '.º aviso' : '') + ' <em class="m-espera">' + esperaTxt(n.tLocal) + '</em>') +
      (enG ? '<p><span class="pill pendiente">En gestión' + (n.gestiona ? ' · ' + esc(n.gestiona) : '') + '</span></p>' : '') + datosNC(n) +
      (enG ? chat(n) + '<div class="m-chat-f"><input data-ch="' + esc(id) + '" maxlength="500" placeholder="Mensaje para el chofer" value="' + esc(sel.chat[id] || '') + '"><button type="button" class="btn prim" data-env="' + esc(id) + '">Enviar</button></div>' : '') +
      '<label class="campo">' + (enG ? 'Comentario final (opcional)' : 'Mensaje para el chofer (opcional)') + '<textarea rows="2" data-r="' + esc(id) + '" placeholder="Ej.: el cliente abre a las 15, pasá después">' + esc(sel.resp[id] || '') + '</textarea></label>' +
      '<div class="m-btns">' + (enG ? '' : '<button type="button" class="btn sec" data-eg="' + esc(id) + '">En gestión</button>') +
      '<button type="button" class="btn ok" data-rv="' + esc(id) + '">Re-visitar</button><button type="button" class="btn malo" data-nr="' + esc(id) + '">No re-visitar</button></div></article>';
  }
  function tarjetaNCResp(n) {
    var e = n.visitado ? ['Ya visitado', 'aprobado'] : EST_NC[n.estado] || [n.estado, ''];
    return '<article class="m-card hecho">' + cabCli(n.pat, n.cod, n.cliente || cliRuta(n).nombre, esc(n.chofer || n.usuario || '') + ' · ' + hhmm(n.tLocal)) +
      '<p><span class="pill ' + e[1] + '">' + esc(e[0]) + '</span> <small>' + esc(n.motivo || '') + (n.nota ? ': ' + esc(n.nota) : '') + '</small></p>' +
      (n.respuesta ? '<p class="m-r">' + esc(n.respondio || '') + ': ' + esc(n.respuesta) + '</p>' : '') + chat(n) +
      (n.foto && n.foto.id ? '<button type="button" class="btn-mini" data-foto="' + esc(n.foto.id) + '">🖼 Ver foto</button>' : '') + '</article>';
  }
  function responderNC(id, estado, b) {
    b.disabled = true;
    fb.patch('dias/' + HOY + '/noconcretadas/' + id, { estado: estado, respuesta: (sel.resp[id] || '').trim() || null, respondio: quien(), tResp: fb.AHORA, tCambio: Date.now(), uidResp: fb.sesion().uid })
      .then(function () { delete sel.resp[id]; avisar(estado === 'revisita' ? 'Re-visita confirmada.' : 'Se avisó que no vuelva.'); }, function (e) { avisar('No se pudo guardar: ' + e.message, true); b.disabled = false; });
  }
  function gestionNC(id, b) {
    b.disabled = true;
    fb.patch('dias/' + HOY + '/noconcretadas/' + id, { estado: 'gestion', gestiona: quien(), tGestion: fb.AHORA, tCambio: Date.now() })
      .then(null, function (e) { avisar('No se pudo guardar: ' + e.message, true); b.disabled = false; });
  }
  function enviarChat(id, b) {
    var txt = (sel.chat[id] || '').trim(); if (!txt) return;
    b.disabled = true;
    fb.post('dias/' + HOY + '/noconcretadas/' + id + '/chat', { de: 'modulador', nombre: quien(), texto: txt, tLocal: Date.now(), t: fb.AHORA, uid: fb.sesion().uid })
      .then(function () { delete sel.chat[id]; }, function (e) { avisar('No se pudo enviar: ' + e.message, true); b.disabled = false; });
  }
  // Foto o PDF guardado en Firebase (base64): se abre en otra pestaña.
  function verArchivo(ruta, nombre) {
    var win = window.open('', '_blank');
    fb.get(ruta).then(function (a) {
      if (!a || !a.datos) throw new Error('Todavía no llegó (el celular del chofer la manda cuando tiene señal) o ya se borró.');
      var bin = atob(a.datos), u8 = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      var url = URL.createObjectURL(new Blob([u8], { type: a.tipo || 'application/octet-stream' }));
      if (win) win.location = url; else { var l = document.createElement('a'); l.href = url; l.download = a.nombre || nombre; l.click(); }
    }).catch(function (e) { if (win) win.close(); avisar('No se pudo abrir: ' + e.message, true); });
  }

  // ---------- camiones ----------
  function htmlCam() {
    var pats = Object.keys(st.rutas || {}).filter(function (p) { return Object.keys((st.rutas[p] || {}).clientes || {}).length; }).sort();
    if (!pats.length) return '<h2 class="m-tit">Camiones</h2>' + vacio('Todavía no hay hoja de ruta publicada hoy.');
    var tot = 0, vis = 0;
    var filas = pats.map(function (p) {
      var cl = st.rutas[p].clientes || {}, cods = Object.keys(cl).filter(function (c) { return !/^BROMA-/.test(c); }), v = st.visitas[p] || {}, s = st.sesiones[p] || {};
      var nv = cods.filter(function (c) { return v[c]; }).length, pct = cods.length ? Math.round(nv / cods.length * 100) : 0;
      tot += cods.length; vis += nv;
      var est = s.fin ? 'Cerró ' + hhmm(s.fin) : +s.inicio ? 'En ruta desde ' + hhmm(s.inicio) : 'Sin iniciar';
      var nNc = Object.keys(st.nc[p] || {}).filter(function (c) { var n = st.nc[p][c]; return n && (n.estado === 'pendiente' || n.estado === 'gestion') && !v[c]; }).length;
      var h = '<article class="m-card m-cam"><button type="button" class="m-cam-cab" data-cam="' + esc(p) + '" aria-expanded="' + !!st.abierto[p] + '">' + chapa(p) +
        '<div class="m-cam-dat"><b>' + esc(s.nombre || s.usuario || st.rutas[p].chofer || 'Sin chofer') + '</b><span>' + esc(est) + (nNc ? ' · <em class="m-nc">' + nNc + ' no concretada' + (nNc > 1 ? 's' : '') + '</em>' : '') + '</span>' +
        '<span class="m-barra"><i style="width:' + pct + '%"></i></span></div><div class="m-cam-n"><b>' + nv + '</b>/' + cods.length + '</div></button>';
      if (st.abierto[p]) {
        h += '<ul class="m-clis">' + cods.sort(function (a, b) { return (cl[a].n || 0) - (cl[b].n || 0); }).map(function (c) {
          var x = v[c], n = st.nc[p] && st.nc[p][c], e = x ? [TXT_EST[x.estado] || x.estado, x.estado === 'entregado' ? 'aprobado' : x.estado === 'parcial' ? 'pendiente' : 'rechazado'] : n ? ['No concretada', 'pendiente'] : ['Pendiente', ''];
          return '<li><span class="m-cli-n">' + esc(c) + ' · ' + esc(cl[c].nombre || '') + (cl[c].pend ? ' <span class="chip-pend">Pendiente</span>' : '') + '<small>' + esc(cl[c].ventana || '') + '</small></span><span class="pill ' + e[1] + '">' + esc(e[0]) + (x ? ' ' + hhmm(x.tLocal) : '') + '</span></li>';
        }).join('') + '</ul>';
      }
      return h + '</article>';
    });
    return '<h2 class="m-tit">Camiones <small>' + vis + ' de ' + tot + ' clientes visitados</small></h2>' + filas.join('');
  }

  // ---------- notificaciones (pushMod/{uid}/{id}) ----------
  var esIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var instalada = window.matchMedia && matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  function soporta() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function b64u(buf) { var b = new Uint8Array(buf), s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function deB64u(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var bin = atob(s), o = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; }
  function idSub(endpoint) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)).then(function (h) { return b64u(h).slice(0, 24); }); }
  function revisarAvisos() {
    var av = st.av;
    if (!soporta()) { av.estado = esIOS && !instalada ? 'ios' : 'nosoporta'; pintar(); return; }
    if (Notification.permission === 'denied') { av.estado = 'bloqueado'; pintar(); return; }
    navigator.serviceWorker.getRegistration('./').then(function (reg) { return reg && reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) { av.estado = 'inactivo'; pintar(); return; }
      return idSub(sub.endpoint).then(function (id) { return fb.get('pushMod/' + fb.sesion().uid + '/' + id); }).then(function (x) { av.estado = x ? 'activo' : 'inactivo'; pintar(); });
    }).then(null, function () { av.estado = 'inactivo'; pintar(); });
  }
  function activarAvisos() {
    var av = st.av; if (av.ocupado) return;
    av.ocupado = true; av.error = ''; pintar();
    var reg;
    Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error(p === 'denied' ? 'bloqueado' : 'Tenés que tocar "Permitir" para recibir los avisos.');
      return navigator.serviceWorker.register('sw.js', { scope: './' });
    }).then(function (r) { reg = r; return navigator.serviceWorker.ready; }).then(function () {
      return fb.get('pushConfig/publica');
    }).then(function (clave) {
      if (!clave) throw new Error('Los avisos todavía no están habilitados: abrí una vez el Tablero con la extensión.');
      return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: deB64u(clave) }); });
    }).then(function (sub) {
      var j = sub.toJSON();
      return idSub(j.endpoint).then(function (id) {
        return fb.put('pushMod/' + fb.sesion().uid + '/' + id, { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth }, nombre: quien(), t: fb.AHORA, ua: navigator.userAgent.slice(0, 120) });
      });
    }).then(function () {
      av.estado = 'activo';
      try { navigator.serviceWorker.ready.then(function (r2) { r2.showNotification('LoToDeliver · Modulador', { body: 'Listo: te vamos a avisar cuando entre un descuento o una visita no concretada.', icon: 'icono-192.png', tag: 'mod-ok' }); }); } catch (e) { /* opcional */ }
    }).catch(function (e) {
      if (e.message === 'bloqueado') av.estado = 'bloqueado'; else av.error = e.message || 'No se pudieron activar los avisos.';
    }).then(function () { av.ocupado = false; pintar(true); });
  }
  function desactivarAvisos() {
    navigator.serviceWorker.getRegistration('./').then(function (reg) { return reg && reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return;
      return idSub(sub.endpoint).then(function (id) { return fb.del('pushMod/' + fb.sesion().uid + '/' + id); }).then(function () { return sub.unsubscribe(); });
    }).then(null, function () { /* nada */ }).then(function () { st.av.estado = 'inactivo'; pintar(true); });
  }
  function htmlAvisos() {
    var av = st.av, e = av.estado;
    if (e === 'activo' || e === null) return e === 'activo' ? '<div class="m-av ok">🔔 Avisos activados en este celular <button type="button" class="btn-mini" id="m-av-off">Desactivar</button></div>' : '';
    if (e === 'ios') return '<div class="m-av">🔔 Para recibir avisos en iPhone, primero agregá esta app a la pantalla de inicio (Compartir → Agregar a inicio) y abrila desde ahí.</div>';
    if (e === 'nosoporta') return '<div class="m-av">Este navegador no permite avisos. Abrí la app en Chrome.</div>';
    if (e === 'bloqueado') return '<div class="m-av">🔕 Los avisos están bloqueados para esta app. Habilitalos en los ajustes del navegador (Notificaciones) y volvé a entrar.</div>';
    return '<div class="m-av">🔔 Recibí un aviso cuando entre un descuento o una visita no concretada. <button type="button" class="btn-mini" id="m-av-on"' + (av.ocupado ? ' disabled' : '') + '>' + (av.ocupado ? 'Activando…' : 'Activar avisos') + '</button>' + (av.error ? '<small class="m-av-err">' + esc(av.error) + '</small>' : '') + '</div>';
  }

  iniciar();
})();
