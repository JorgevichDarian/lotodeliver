/* App de vendedores · Logística Total
   El vendedor entra con su usuario (rol "vendedor"), busca un cliente y ve cómo está su pedido de hoy:
   camión, estado de la ruta, llegada estimada, estado de la entrega, visita no concretada, descuentos y
   detalle del pedido (lo mismo que la pestaña "Consultas equipo comercial" del Tablero). También puede
   mandarle al cliente el aviso de "pedido en camino" por WhatsApp, con el link de seguimiento en vivo.
   Solo lee los datos del día (Firebase) y escribe el seguimiento y el registro de su aviso. */
/* global LTFirebase */
(function () {
  'use strict';
  var $app = document.getElementById('app'), $hoja = document.getElementById('hoja'), $aviso = document.getElementById('aviso');
  var fb = window.LTFirebase && LTFirebase.crear(window.LT_FIREBASE, { prefijo: 'ldVend' });
  var HOY = window.LTFirebase ? LTFirebase.dia() : '';
  var ROLES_OK = { vendedor: 1, modulador: 1 };
  var TXT_EST = { entregado: 'Entregado', parcial: 'Entrega parcial', modulado: 'No entregado' };
  var EST_NC = { pendiente: 'Esperando respuesta del modulador', gestion: 'En gestión', revisita: 'Re-visita confirmada', norevisitar: 'No se vuelve a visitar' };
  var LUGAR_NR = { pendiente: 'Pendiente de distribuir', errores: 'Errores de facturación', vuelta: '2da vuelta' };

  var st = { perfil: null, rutas: null, visitas: {}, sesiones: {}, gps: {}, optimo: {}, nc: {}, nr: {}, desc: {}, avV: {}, at: 0, error: '', q: '', sel: '', vend: '', autoSel: false };
  var timerRutas = null, timerDatos = null, oyenteDesc = null;

  // ---------- utilidades ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hhmm(t) { if (!t) return ''; var d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function nz(t) { return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); }
  function plata(n) { return '$ ' + Math.round(n || 0).toLocaleString('es-AR'); }
  function nf(n) { return (Math.round(+n * 100) / 100).toLocaleString('es-AR'); }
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
  function metros(a, b) {
    var R = 6371000, x = (b[1] - a[1]) * Math.PI / 180 * Math.cos((a[0] + b[0]) / 2 * Math.PI / 180), y = (b[0] - a[0]) * Math.PI / 180;
    return Math.sqrt(x * x + y * y) * R;
  }
  function esNotaCredito(f) { return /NOTA\s*(DE\s*)?CR[EÉ]D|N\.?\s*CR[EÉ]D|^N\.?C\.?[\s\-]|CREDITO/i.test(String(f.nro || '')) || +f.importe < 0; }
  function descCli(cod) { return Object.keys(st.desc || {}).map(function (k) { return st.desc[k]; }).filter(function (d) { return d && String(d.cliente) === String(cod); }).sort(function (a, b) { return (a.tLocal || 0) - (b.tLocal || 0); }); }
  function totalCobrar(c, cod) {
    var fs = c.facturas || [], desc = descCli(cod).filter(function (d) { return d.estado === 'aprobado'; }).reduce(function (a, d) { return a + (+d.monto || 0); }, 0);
    var bruto = !fs.length ? Math.max(0, +c.importe || 0) : fs.reduce(function (a, f) { var m = Math.abs(+f.importe || 0); return a + (esNotaCredito(f) ? -m : m); }, 0);
    return bruto - desc;
  }
  function telWhatsapp(c) {
    var t = (c.tel || []).filter(function (x) { return x.movil; })[0] || (c.tel || [])[0];
    return t ? String(t.n).replace(/\D/g, '') : ''; // igual que la app de choferes
  }
  function formatoTel(d) { return d.length === 10 ? d.slice(0, 3) + ' ' + d.slice(3, 6) + '-' + d.slice(6) : d; }

  // ---------- actualización automática de la app ----------
  var VER = ((document.currentScript && /[?&]v=([^&]+)/.exec(document.currentScript.src)) || [])[1] || '';
  function revisarVersion() {
    if (!VER || !window.fetch || navigator.onLine === false) return;
    fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.v || j.v === VER) return;
      var ult = null; try { ult = JSON.parse(sessionStorage.getItem('ldVendRecarga')); } catch (e) { /* nada */ }
      if (ult && ult.v === j.v && Date.now() - ult.t < 10 * 6e4) return;
      if ($hoja.hidden) { try { sessionStorage.setItem('ldVendRecarga', JSON.stringify({ v: j.v, t: Date.now() })); } catch (e) { /* nada */ } location.reload(); }
    }, function () { /* sin señal */ });
  }
  setTimeout(revisarVersion, 4000);
  setInterval(revisarVersion, 5 * 6e4);

  // ---------- arranque y entrada ----------
  function iniciar() {
    if (!fb) return pantallaSimple('Falta configurar la app', 'Todavía no se cargaron los datos del proyecto de Firebase.');
    fb.alVencer = function () { parar(); pantallaEntrar('La sesión venció. Volvé a entrar.'); };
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
      '<p class="marca">Logística Total SRL</p><h1>LoToDeliver</h1><p class="sub-marca">App de vendedores</p>' +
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
  function salir() { parar(); fb.salir(); st.perfil = null; pantallaEntrar(); }
  function cargarPerfil() {
    pantallaSimple('Cargando…', '');
    fb.get('usuarios/' + fb.sesion().uid).then(function (p) {
      if (!p) { fb.salir(); return pantallaEntrar('Tu usuario todavía no está habilitado. Avisale al modulador.'); }
      if (!ROLES_OK[p.rol]) {
        return pantallaSimple('Esta app es para vendedores', 'Tu usuario es de ' + (p.rol || 'chofer') + '. Para cargar entregas usá la app de choferes.', { txt: 'Salir', fn: salir });
      }
      st.perfil = p;
      // Si el usuario tiene asignado su vendedor de Chess, entra viendo su cartera.
      st.vend = p.vend != null && p.vend !== '' ? String(p.vend) : '';
      pantallaConsulta();
      cargarRutas(); cargarDatos(); escucharDesc();
    }, function (e) { pantallaSimple('No se pudo entrar', e.message, { txt: 'Reintentar', fn: cargarPerfil }); });
  }
  function parar() { clearTimeout(timerRutas); clearTimeout(timerDatos); if (oyenteDesc) { oyenteDesc.cerrar(); oyenteDesc = null; } }

  // ---------- datos del día ----------
  // La hoja de ruta cambia poco (cada 3 min); visitas, sesiones y GPS, cada minuto; descuentos, en vivo.
  function cargarRutas() {
    clearTimeout(timerRutas);
    fb.get('dias/' + HOY + '/rutas').then(function (r) { st.rutas = r || {}; st.error = ''; repintar(); }, errorDatos)
      .then(function () { timerRutas = setTimeout(cargarRutas, 3 * 6e4); });
  }
  function cargarDatos() {
    clearTimeout(timerDatos);
    var b = 'dias/' + HOY + '/';
    Promise.all(['visitas', 'sesiones', 'gps', 'optimo', 'noconcretadas', 'noruteados', 'avisosVend'].map(function (k) { return fb.get(b + k); })).then(function (x) {
      st.visitas = x[0] || {}; st.sesiones = x[1] || {}; st.gps = x[2] || {}; st.optimo = x[3] || {}; st.nc = x[4] || {}; st.nr = x[5] || {}; st.avV = x[6] || {};
      st.at = Date.now(); st.error = ''; repintar();
    }, errorDatos).then(function () { timerDatos = setTimeout(cargarDatos, 6e4); });
  }
  function escucharDesc() {
    if (oyenteDesc) oyenteDesc.cerrar();
    oyenteDesc = fb.escuchar('descuentos', function (v) { st.desc = v || {}; repintar(); }, function () { /* se reintenta solo */ },
      '&orderBy=' + encodeURIComponent('"dia"') + '&equalTo=' + encodeURIComponent('"' + HOY + '"'));
  }
  function errorDatos(e) { st.error = navigator.onLine ? e.message : 'Sin señal: se muestran los últimos datos.'; repintar(); }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && st.perfil) { cargarDatos(); revisarVersion(); } });

  // Índice de clientes: los de las hojas de ruta de hoy y los pedidos que no se rutearon.
  function indice() {
    var idx = {};
    Object.keys(st.rutas || {}).sort().forEach(function (pat) {
      var cl = (st.rutas[pat] && st.rutas[pat].clientes) || {};
      Object.keys(cl).forEach(function (cod) {
        if (/^BROMA-/.test(cod)) return;
        var x = idx[cod] || (idx[cod] = { cod: cod, nombre: '', rutas: [], nr: [] });
        if (!x.nombre) x.nombre = cl[cod].nombre || '';
        if (!x.vend && cl[cod].vend) x.vend = cl[cod].vend;
        if (cl[cod].pend) x.pend = cl[cod].pend;
        x.rutas.push({ pat: pat, c: cl[cod] });
      });
    });
    var cap = st.nr && st.nr.captura, g = (st.nr && st.nr.gestion) || {};
    if (cap && cap.pedidos) Object.keys(cap.pedidos).forEach(function (k) {
      var p = cap.pedidos[k], x = idx[p.cod] || (idx[p.cod] = { cod: String(p.cod), nombre: p.nombre || '', rutas: [], nr: [] });
      if (!x.nombre) x.nombre = p.nombre || '';
      if ((g[k] || {}).estado !== 'ignorado') x.nr.push(Object.assign({ g: g[k] || {} }, p));
    });
    return idx;
  }
  // Orden de los pendientes del camión (la última ruta óptima si la hay; si no, la hoja de ruta) y la llegada
  // estimada a cada uno desde la última ubicación del camión: línea recta × 1,3 a 25 km/h + 10 min por cliente.
  function ultimoOptimo(pat) {
    var o = st.optimo && st.optimo[pat];
    if (!o) return null;
    return Object.keys(o).map(function (k) { return o[k]; }).sort(function (a, b) { return (b.tLocal || 0) - (a.tLocal || 0); })[0] || null;
  }
  function etas(pat) {
    var r = st.rutas[pat] || {}, cl = r.clientes || {}, vis = st.visitas[pat] || {}, s = st.sesiones[pat] || {};
    var pend = Object.keys(cl).filter(function (c) { return !/^BROMA-/.test(c) && !vis[c]; });
    var opt = ultimoOptimo(pat), pos = {};
    if (opt && opt.orden) opt.orden.forEach(function (c, i) { pos[c] = i; });
    pend.sort(function (a, b) { var pa = pos[a], pb = pos[b]; return (pa == null ? 1e4 + (cl[a].n || 0) : pa) - (pb == null ? 1e4 + (cl[b].n || 0) : pb); });
    if (s.checkin) pend.sort(function (a, b) { return (b === s.checkin.cod) - (a === s.checkin.cod); });
    var g = st.gps[pat], t = Date.now(), p = g && g.lat != null && Date.now() - (g.tLocal || g.t || 0) < 15 * 6e4 ? [g.lat, g.lng] : null, out = {}, dem = 10;
    pend.forEach(function (cod, i) {
      var c = cl[cod];
      if (s.checkin && s.checkin.cod === cod) { t = Math.max(t, s.checkin.tIn + dem * 6e4); out[cod] = { antes: i, eta: s.checkin.tIn, enCliente: true }; if (c.ll) p = c.ll; return; }
      if (p && c.ll) t += metros(p, c.ll) / 1000 * 1.3 / 25 * 36e5;
      out[cod] = { antes: i, eta: Math.ceil(t / 3e5) * 3e5, conGps: !!p };
      t += dem * 6e4;
      if (c.ll) p = c.ll;
    });
    return out;
  }
  function estadoRuta(pat) {
    var s = st.sesiones[pat];
    if (s && s.inicio && !s.fin) return { k: 'abierta', txt: 'Ruta abierta', sub: 'Salió a las ' + hhmm(s.inicio) };
    if (s && s.fin) return { k: 'cerrada', txt: 'Ruta cerrada', sub: 'Cerró a las ' + hhmm(s.fin) };
    return { k: 'espera', txt: 'La ruta todavía no salió', sub: '' };
  }

  // ---------- pantalla ----------
  function pantallaConsulta() {
    var d = new Date();
    $app.innerHTML = '<header class="barra"><div><p class="hola">Hola, ' + esc(st.perfil.nombre || fb.sesion().usuario) + '</p><h1>Consultas · hoy ' + d.getDate() + '/' + (d.getMonth() + 1) + '</h1></div>' +
      '<button type="button" class="icono-btn" id="b-salir" aria-label="Salir">Salir</button></header>' +
      '<div class="v-buscar"><label class="v-vend"><span>Vendedor</span><select id="v-vend" aria-label="Filtrar por vendedor"></select></label>' +
      '<input type="search" id="v-q" placeholder="Código o nombre del cliente" autocomplete="off" aria-label="Buscar cliente" value="' + esc(st.q) + '"><p class="v-estado" id="v-estado"></p></div>' +
      '<main id="v-res" class="v-res"></main>';
    document.getElementById('b-salir').onclick = function () { if (confirm('¿Salís de la app?')) salir(); };
    var q = document.getElementById('v-q');
    q.oninput = function () { st.q = q.value; st.sel = ''; st.autoSel = true; repintar(); };
    document.getElementById('v-vend').onchange = function (e) { st.vend = e.target.value; st.sel = ''; repintar(); };
    document.getElementById('v-res').onclick = function (e) {
      var b = e.target.closest('[data-cli]'); if (b) { st.sel = b.getAttribute('data-cli'); repintar(); window.scrollTo(0, 0); return; }
      if (e.target.closest('[data-volver]')) { st.sel = ''; st.autoSel = false; repintar(); return; }
      var w = e.target.closest('[data-wa]'); if (w) avisoWhatsapp(w.getAttribute('data-pat'), w.getAttribute('data-wa'));
    };
    repintar();
  }
  function repintar() {
    var res = document.getElementById('v-res');
    if (!res || !st.perfil) return;
    var est = document.getElementById('v-estado');
    est.className = 'v-estado' + (st.error ? ' malo' : '');
    est.textContent = st.error || (st.rutas === null ? 'Cargando las hojas de ruta de hoy…' : st.at ? 'Actualizado a las ' + hhmm(st.at) + ' · ' + Object.keys(st.rutas).length + ' camiones' : '');
    if (st.rutas === null) { res.innerHTML = ''; return; }
    var idx = indice();
    pintarVendedores(idx);
    if (st.sel) { res.innerHTML = ficha(idx[st.sel], st.sel); return; }
    var q = (st.q || '').trim(), etaCache = {};
    var todos = Object.keys(idx).map(function (k) { return idx[k]; }).filter(function (x) { return !st.vend || (x.vend && String(x.vend.c) === st.vend); });
    if (!q && !st.vend) { res.innerHTML = '<p class="vacio">Elegí un vendedor para ver su cartera, o escribí el código o el nombre del cliente.</p>'; return; }
    var hits;
    if (q) {
      var pal = q.split(/\s+/).map(nz).filter(Boolean);
      hits = todos.filter(function (x) {
        var n = nz(x.nombre);
        return x.cod === q || pal.every(function (p) { return n.indexOf(p) >= 0 || x.cod.indexOf(p) === 0; });
      }).sort(function (a, b) { return (b.cod === q) - (a.cod === q) || (b.rutas.length > 0) - (a.rutas.length > 0) || a.nombre.localeCompare(b.nombre); });
      if (st.autoSel && hits.length && hits[0].cod === q) { st.sel = q; res.innerHTML = ficha(hits[0], q); return; }
    } else {
      // Cartera del vendedor: primero lo pendiente (por hora estimada), después lo resuelto.
      hits = todos.map(function (x) { x._o = ordenCartera(x, etaCache); return x; }).sort(function (a, b) { return a._o[0] - b._o[0] || a._o[1] - b._o[1] || a.nombre.localeCompare(b.nombre); });
    }
    var tope = q ? 30 : 400;
    res.innerHTML = (!q ? resumenCartera(hits) : '') + (!hits.length
      ? (q && /^\d+$/.test(q) ? '<div class="v-alerta"><b>El cliente ' + esc(q) + ' no tiene pedido para hoy' + (st.vend ? ' en esta cartera' : '') + '.</b> No figura en ninguna hoja de ruta ni en los pedidos sin rutear.</div>'
        : '<p class="vacio">' + (q ? 'Ningún cliente con pedido hoy coincide con "' + esc(q) + '"' + (st.vend ? ' en esta cartera' : '') + '.' : 'Este vendedor no tiene clientes en las hojas de ruta de hoy.') + '</p>')
      : '<ul class="v-lista">' + hits.slice(0, tope).map(function (x) { return filaCli(x, etaCache); }).join('') + '</ul>' +
        (hits.length > tope ? '<p class="vacio">Hay ' + hits.length + ' coincidencias: escribí más para acotar.</p>' : ''));
  }
  function etasDe(pat, cache) { return cache[pat] || (cache[pat] = etas(pat)); }
  // Burbujas de la línea: estado del pedido y, si todavía no se entregó, la hora estimada de llegada.
  function filaCli(x, cache) {
    var r = x.rutas[0], s = r ? estadoPedido(r.pat, x.cod) : null, eta = '';
    if (s && !s.v && s.k !== 'lugar') {
      var er = estadoRuta(r.pat), e = etasDe(r.pat, cache)[x.cod];
      eta = er.k === 'cerrada' ? '' : er.k === 'espera' ? '<span class="v-pill eta sin">ETA: sin salir</span>' : e ? '<span class="v-pill eta">ETA: ' + hhmm(e.eta) + '</span>' : '';
    }
    return '<li><button type="button" class="v-op" data-cli="' + esc(x.cod) + '"><span class="v-op-txt"><b>' + esc(x.cod) + '</b> ' + esc(x.nombre) + (x.pend ? ' <span class="chip-pend">Pendiente</span>' : '') + (r && !st.vend && x.vend ? '<small>' + esc(x.vend.n) + '</small>' : '') + '</span>' +
      '<span class="v-pills">' + (s ? '<span class="v-pill ' + s.k + '">' + esc(s.txt) + '</span>' : x.nr.length ? '<span class="v-pill nr">No ruteado</span>' : '') + eta + '</span></button></li>';
  }
  function ordenCartera(x, cache) {
    var r = x.rutas[0];
    if (!r) return [3, 0];
    var s = estadoPedido(r.pat, x.cod);
    if (s.v) return [2, s.v.tLocal || 0];
    var e = etasDe(r.pat, cache)[x.cod];
    return [s.k === 'lugar' ? 0 : 1, e ? e.eta : 9e15];
  }
  function resumenCartera(l) {
    var n = { ent: 0, pend: 0, no: 0, nc: 0 };
    l.forEach(function (x) {
      var r = x.rutas[0]; if (!r) return;
      var s = estadoPedido(r.pat, x.cod);
      if (s.k === 'entregado' || s.k === 'parcial') n.ent++; else if (s.k === 'modulado') n.no++; else { n.pend++; if (s.k === 'nc') n.nc++; }
    });
    var nr = l.filter(function (x) { return !x.rutas.length && x.nr.length; }).length;
    return '<div class="v-resumen"><div><b>' + l.length + '</b><span>clientes</span></div><div class="ok"><b>' + n.ent + '</b><span>entregados</span></div><div class="pend"><b>' + n.pend + '</b><span>pendientes' + (n.nc ? ' (' + n.nc + ' no concr.)' : '') + '</span></div><div class="mal"><b>' + n.no + '</b><span>no entregados</span></div>' + (nr ? '<div><b>' + nr + '</b><span>sin rutear</span></div>' : '') + '</div>';
  }
  // Vendedores con clientes en las hojas de ruta de hoy (más el del usuario, aunque hoy no tenga).
  function pintarVendedores(idx) {
    var sel = document.getElementById('v-vend'); if (!sel) return;
    var m = {};
    Object.keys(idx).forEach(function (k) { var v = idx[k].vend; if (v && v.c != null) { var o = m[v.c] || (m[v.c] = { n: v.n, k: 0 }); o.k++; } });
    if (st.vend && !m[st.vend]) m[st.vend] = { n: (st.perfil.vendNombre || 'Vendedor ' + st.vend), k: 0 };
    var ops = '<option value="">Todos (buscar cliente)</option>' + Object.keys(m).sort(function (a, b) { return String(m[a].n).localeCompare(String(m[b].n)); }).map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === st.vend ? ' selected' : '') + '>' + esc(m[c].n || 'Vendedor ' + c) + ' (' + m[c].k + ')</option>';
    }).join('');
    if (sel.getAttribute('data-ops') !== ops) { sel.innerHTML = ops; sel.setAttribute('data-ops', ops); }
    sel.value = st.vend;
  }
  function estadoPedido(pat, cod) {
    var v = (st.visitas[pat] || {})[cod], n = (st.nc[pat] || {})[cod], s = st.sesiones[pat] || {};
    if (v && TXT_EST[v.estado]) return { k: v.estado, txt: TXT_EST[v.estado] + ' ' + hhmm(v.tLocal || v.t), v: v };
    if (s.checkin && s.checkin.cod === cod) return { k: 'lugar', txt: 'El camión está en el cliente' };
    if (n) return { k: 'nc', txt: 'Visita no concretada', n: n };
    return { k: 'pend', txt: 'Pendiente de entrega' };
  }
  // Últimas visitas no concretadas del cliente (ncCli/{cod}), de días anteriores.
  var nch = {}, nchCarga = {};
  var NCH_EST = { revisita: 'se re-visitó', norevisitar: 'el modulador indicó no volver', gestion: 'en gestión' };
  function htmlNch(cod) {
    if (!nch[cod]) { cargarNch(cod); return ''; }
    var v = nch[cod], l = Object.keys(v).map(function (k) { return v[k]; }).filter(function (n) { return n && n.dia && n.dia < HOY; })
      .sort(function (a, b) { return String(b.dia).localeCompare(String(a.dia)) || (b.tLocal || 0) - (a.tLocal || 0); }).slice(0, 3);
    if (!l.length) return '';
    return '<h4>Últimas visitas no concretadas</h4><ul class="v-nch-l">' + l.map(function (n) {
      return '<li><b>' + esc(n.dia.split('-').reverse().slice(0, 2).join('/')) + '</b> · ' + esc(n.motivo || 'Sin motivo') + (n.nota ? ': <i>' + esc(n.nota) + '</i>' : '') +
        '<span class="v-sub">' + esc([n.chofer, n.pat].filter(Boolean).join(' · ')) + (NCH_EST[n.estado] ? ' · ' + esc(NCH_EST[n.estado]) : '') + (n.respuesta ? ' · Modulador: ' + esc(n.respuesta) : '') + '</span></li>';
    }).join('') + '</ul>';
  }
  function cargarNch(cod) {
    if (nchCarga[cod]) return;
    nchCarga[cod] = true;
    fb.get('ncCli/' + cod).then(function (v) { nch[cod] = v || {}; }, function () { nch[cod] = {}; }).then(function () {
      var el = document.getElementById('v-nch'), h = htmlNch(cod);
      if (el && el.getAttribute('data-cod') === cod) { el.innerHTML = h; el.hidden = !h; }
    });
  }
  function ficha(x, cod) {
    var h = '<button type="button" class="btn-link v-volver" data-volver>← Buscar otro cliente</button>';
    if (!x) return h + '<div class="v-alerta"><b>El cliente ' + esc(cod) + ' no tiene pedido para hoy.</b></div>';
    h += '<div class="v-cab"><span class="cod">' + esc(x.cod) + '</span><h2>' + esc(x.nombre || 'Cliente ' + x.cod) + '</h2>' +
      (x.rutas[0] && x.rutas[0].c.domicilio ? '<p>' + esc([x.rutas[0].c.domicilio, x.rutas[0].c.localidad].filter(Boolean).join(', ')) + '</p>' : '') + '</div>';
    if (!x.rutas.length && !x.nr.length) h += '<div class="v-alerta"><b>No tiene pedido para hoy.</b> No figura en ninguna hoja de ruta.</div>';
    x.nr.forEach(function (p) {
      h += '<section class="v-card v-nr"><h3>Pedido sin rutear</h3><p><b>' + esc(LUGAR_NR[p.lugar] || p.transporte || '') + '</b>' + (p.pedido ? ' · ' + esc(p.pedido) : '') + '</p>' +
        (p.g.motivo ? '<p>Motivo: <b>' + esc(p.g.motivo) + '</b>' + (p.g.comentario ? ' · ' + esc(p.g.comentario) : '') + '</p>' : '<p class="v-sub">Logística todavía no cargó el motivo.</p>') + '</section>';
    });
    x.rutas.forEach(function (r) { h += tarjetaRuta(r.pat, x.cod, r.c); });
    return h;
  }
  function tarjetaRuta(pat, cod, c) {
    var s = st.sesiones[pat] || {}, er = estadoRuta(pat), ep = estadoPedido(pat, cod), e = ep.k === 'pend' || ep.k === 'nc' || ep.k === 'lugar' ? etas(pat)[cod] : null;
    var chofer = s.nombre || s.usuario || (st.rutas[pat] && st.rutas[pat].chofer) || '';
    var llegada = ep.v ? (ep.v.estado === 'modulado' ? '—' : 'Entregado a las ' + hhmm(ep.v.tLocal || ep.v.t))
      : ep.k === 'lugar' ? 'El camión está en el cliente'
        : er.k === 'cerrada' ? 'La ruta ya cerró' : e ? '~' + hhmm(e.eta) : '—';
    var avC = s.avisos && s.avisos[cod], avV = (st.avV[pat] || {})[cod];
    var h = '<section class="v-card"><div class="v-ruta-cab">' + chapa(pat) + '<div><b>' + esc(chofer || 'Sin chofer') + '</b><span class="v-sub">' + esc(er.txt) + (er.sub ? ' · ' + esc(er.sub) : '') + '</span></div></div>' +
      '<dl class="v-dl"><dt>Estado del pedido</dt><dd><span class="v-pill ' + ep.k + '">' + esc(ep.txt) + '</span>' + (ep.v && ep.v.estado === 'modulado' && ep.v.motivo ? '<span class="v-sub">Motivo: ' + esc(ep.v.motivo) + (ep.v.nota ? ' · ' + esc(ep.v.nota) : '') + '</span>' : '') + '</dd>' +
      '<dt>' + (ep.v ? 'Entrega' : 'Llegada estimada') + '</dt><dd><b class="v-eta">' + esc(llegada) + '</b>' +
        (e && !ep.v && er.k !== 'cerrada' ? '<span class="v-sub">' + (e.antes === 0 ? 'Es la próxima entrega del camión' : e.antes + ' entrega' + (e.antes === 1 ? '' : 's') + ' antes que la suya') + (er.k === 'espera' ? ' · el camión todavía no salió' : !e.conGps && !e.enCliente ? ' · sin ubicación reciente del camión' : '') + '</span>' : '') + '</dd>' +
      '<dt>Horario del cliente</dt><dd>' + esc(c.ventana || 'Sin horario') + '</dd>' +
      '<dt>Importe a cobrar</dt><dd>' + plata(totalCobrar(c, cod)) + (c.cajones ? ' <span class="v-sub">+ ' + c.cajones + (c.cajones === 1 ? ' cajón retornable' : ' cajones retornables') + '</span>' : '') + '</dd>' +
      (avC || avV ? '<dt>Aviso al cliente</dt><dd>' + (avC ? 'Chofer: WhatsApp a las ' + hhmm(avC.tLocal) + (avC.hora ? ' (llegada ' + esc(avC.hora) + ')' : '') : '') + (avC && avV ? '<br>' : '') + (avV ? 'Vendedor' + (avV.nombre ? ' ' + esc(avV.nombre) : '') + ': WhatsApp a las ' + hhmm(avV.tLocal) + (avV.hora ? ' (llegada ' + esc(avV.hora) + ')' : '') : '') + '</dd>' : '') +
      '</dl>';
    if (ep.n) {
      var n = ep.n;
      h += '<div class="v-blq v-nc"><h4>Visita no concretada</h4><p><b>' + esc(n.motivo || '') + '</b>' + (n.nota ? ': ' + esc(n.nota) : '') + ' <span class="v-sub">' + hhmm(n.tLocal) + '</span></p>' +
        '<p><span class="v-pill nc">' + esc(EST_NC[n.estado] || n.estado || '') + '</span>' + (n.respuesta ? ' ' + esc(n.respuesta) : '') + '</p></div>';
    }
    h += '<div class="v-blq v-nc v-nch" id="v-nch" data-cod="' + esc(cod) + '"' + (htmlNch(cod) ? '' : ' hidden') + '>' + htmlNch(cod) + '</div>';
    var ds = descCli(cod).filter(function (d) { return !d.pat || d.pat === pat; });
    if (ds.length) {
      h += '<div class="v-blq"><h4>Descuentos</h4><ul class="v-desc">' + ds.map(function (d) {
        var its = d.items && d.items.length ? d.items : d.sku ? [{ sku: d.sku, cantidad: d.cantidad }] : [];
        return '<li><div><b>' + esc(d.motivo || '') + '</b><span class="v-sub">' + esc(d.factura || '') + ' · ' + hhmm(d.tLocal) + (its.length ? ' · ' + its.map(function (i) { return esc((i.sku || '') + (i.desc ? ' ' + i.desc : '')); }).join(', ') : '') + '</span></div>' +
          '<div class="v-der"><span class="v-pill d-' + esc(d.estado) + '">' + ({ pendiente: 'Pendiente', aprobado: 'Aprobado', rechazado: 'Rechazado' }[d.estado] || esc(d.estado)) + '</span>' + (d.monto != null ? '<b>' + plata(d.monto) + '</b>' : '') + '</div></li>';
      }).join('') + '</ul></div>';
    }
    var fs = c.facturas || [];
    if (fs.length) {
      var rech = (ep.v && ep.v.rechazadas) || [];
      h += '<div class="v-blq"><h4>Detalle del pedido</h4>' + fs.map(function (f) {
        var its = f.items || [], bul = its.reduce(function (a, i) { return a + (+i.bultos || 0); }, 0);
        return '<details class="v-fact"' + (fs.length <= 2 ? ' open' : '') + '><summary><span><b>' + esc(f.nro) + '</b>' + (esNotaCredito(f) ? ' <span class="v-pill">Nota de crédito</span>' : '') + (rech.indexOf(f.nro) >= 0 ? ' <span class="v-pill modulado">Rechazada</span>' : '') + '</span><span>' + plata(Math.abs(+f.importe || 0)) + (bul ? ' · ' + nf(bul) + ' bultos' : '') + '</span></summary>' +
          (its.length ? '<table class="v-tabla"><thead><tr><th>SKU</th><th>Producto</th><th class="n">Bultos</th><th class="n">Importe</th></tr></thead><tbody>' + its.map(function (i) {
            return '<tr><td>' + esc(i.sku) + '</td><td>' + esc(i.desc || '') + '</td><td class="n">' + nf(i.bultos) + '</td><td class="n">' + plata(i.importe) + '</td></tr>';
          }).join('') + '</tbody></table>' : '<p class="v-sub">Sin detalle de productos.</p>') + '</details>';
      }).join('') + '</div>';
    }
    // Aviso por WhatsApp: solo si el pedido sigue pendiente y la ruta no cerró.
    if (!ep.v && er.k !== 'cerrada') {
      var tel = telWhatsapp(c);
      h += tel ? '<button type="button" class="btn wa grande ancho" data-wa="' + esc(cod) + '" data-pat="' + esc(pat) + '">' + ICO_WA + 'Avisar por WhatsApp que va en camino</button>'
        : '<button type="button" class="btn wa grande ancho" disabled>' + ICO_WA + 'El cliente no tiene celular cargado</button>';
    }
    return h + '</section>';
  }
  var ICO_WA = '<svg class="wa-ico" viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M16 3C8.8 3 3 8.7 3 15.8c0 2.5.7 4.9 2 7L3 29l6.4-2c2 1.1 4.3 1.7 6.6 1.7 7.2 0 13-5.7 13-12.8S23.2 3 16 3zm0 23.4c-2.1 0-4.1-.6-5.8-1.6l-.4-.2-3.8 1.2 1.2-3.7-.3-.4c-1.2-1.8-1.8-3.8-1.8-5.9C5.1 9.9 10 5.2 16 5.2s10.9 4.7 10.9 10.6S22 26.4 16 26.4zm6-7.9c-.3-.2-1.9-.9-2.2-1s-.5-.2-.7.2-.8 1-1 1.2-.4.2-.7.1c-.3-.2-1.4-.5-2.6-1.6-1-.9-1.6-1.9-1.8-2.2-.2-.3 0-.5.1-.7l.5-.6c.2-.2.2-.4.3-.6.1-.2 0-.4 0-.6l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.7s1.2 3.2 1.4 3.4c.2.2 2.4 3.6 5.8 5 .8.3 1.4.5 1.9.7.8.3 1.5.2 2.1.1.6-.1 1.9-.8 2.2-1.5.3-.7.3-1.4.2-1.5-.1-.2-.3-.3-.6-.4z"/></svg>';

  // ---------- aviso por WhatsApp (el mismo texto que manda el chofer) ----------
  function textoAviso(c, cod, hora, link) {
    return 'Hola, nos comunicamos de Logística Total S.R.L., su pedido está en camino, llegará a las ' + hora + '. ' +
      'Recordá tener listo ' + plata(totalCobrar(c, cod)) + (c.cajones ? ' y ' + c.cajones + (c.cajones === 1 ? ' cajón con sus botellas retornables' : ' cajones con sus botellas retornables') : '') + '.' +
      '\n\nRecordá que el máximo permitido de pago en efectivo, si está habilitado en su zona, es de $500.000.' +
      '\n🔴 Zonas *solo pago electrónico*:\n• Senillosa\n• Cinco Saltos' +
      '\n\nAlias de la empresa: *logisticatotal.macro*' +
      (link ? '\n\nSeguí tu pedido en vivo: ' + link +
        '\n\n🔔 ¿Querés que te avisemos automáticamente cuando tu pedido salga en reparto? Abrí el link, tocá *AVISAME* y después *Permitir*. (En iPhone: primero Compartir → Agregar a inicio y abrilo desde ese ícono.)' : '') + '\n\nGracias';
  }
  function tokenNuevo() {
    var a = new Uint8Array(18), abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', t = '';
    (window.crypto || window.msCrypto).getRandomValues(a);
    for (var i = 0; i < a.length; i++) t += abc[a[i] % abc.length];
    return t;
  }
  function linkSeguimiento(token) { return location.origin + location.pathname.replace(/vendedores\/(index\.html)?$/, '') + 'seguimiento/?t=' + token; }
  function abrirHoja(html) {
    $hoja.innerHTML = '<div class="hoja-fondo" data-cerrar></div><div class="hoja-panel" role="dialog" aria-modal="true">' + html + '</div>';
    $hoja.hidden = false; document.body.classList.add('con-hoja');
    Array.prototype.forEach.call($hoja.querySelectorAll('[data-cerrar]'), function (b) { b.onclick = cerrarHoja; });
  }
  function cerrarHoja() { $hoja.hidden = true; $hoja.innerHTML = ''; document.body.classList.remove('con-hoja'); }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$hoja.hidden) cerrarHoja(); });
  function avisoWhatsapp(pat, cod) {
    var c = ((st.rutas[pat] || {}).clientes || {})[cod];
    if (!c) return;
    var tel = telWhatsapp(c), e = etas(pat)[cod], er = estadoRuta(pat);
    var hora = e ? hhmm(e.eta) : '';
    abrirHoja('<div class="hoja-cab"><div><span class="cod">' + esc(cod) + '</span><h2>Avisar que va en camino</h2><p>' + esc(c.nombre || '') + ' · ' + esc(formatoTel(tel.replace(/^549?/, ''))) + '</p></div><button type="button" class="icono-btn cerrar" data-cerrar aria-label="Cerrar">✕</button></div>' +
      (er.k === 'espera' ? '<p class="v-alerta chico">El camión todavía no salió: revisá la hora antes de mandar el aviso.</p>' : '') +
      '<label class="campo">Hora estimada de llegada<input type="time" id="wa-hora" value="' + hora + '" required></label>' +
      '<p class="sub">Mensaje que se va a abrir en WhatsApp (lo enviás vos desde ahí):</p><p class="wa-prev" id="wa-prev"></p>' +
      '<button type="button" class="btn wa grande ancho" id="wa-ir">' + ICO_WA + 'Abrir WhatsApp</button>');
    var inp = document.getElementById('wa-hora'), prev = document.getElementById('wa-prev');
    var ant = (st.avV[pat] || {})[cod], token = ant && ant.token ? ant.token : tokenNuevo(), link = linkSeguimiento(token);
    var pintar = function () { prev.textContent = textoAviso(c, cod, inp.value || '--:--', link); };
    inp.oninput = pintar; pintar();
    document.getElementById('wa-ir').onclick = function () {
      if (!inp.value) { avisar('Poné la hora estimada de llegada.', true); inp.focus(); return; }
      window.open('https://wa.me/' + tel + '?text=' + encodeURIComponent(textoAviso(c, cod, inp.value, link)), '_blank');
      var p = inp.value.split(':'), d = new Date(); d.setHours(+p[0], +p[1], 0, 0);
      var g = st.gps[pat], cam = g && g.lat != null && Date.now() - (g.tLocal || g.t || 0) < 5 * 6e4 ? { lat: g.lat, lng: g.lng, t: g.tLocal || g.t } : null;
      var yo = st.perfil.nombre || fb.sesion().usuario, ahora = Date.now();
      var seg = ant && ant.token ? fb.patch('seguimiento/' + token, { eta: d.getTime(), actualizado: ahora })
        : fb.put('seguimiento/' + token, {
          v: 1, dia: HOY, pat: pat, cod: cod, cliente: c.nombre || '', domicilio: [c.domicilio, c.localidad].filter(Boolean).join(', '), ll: c.ll || null, ventana: c.ventana || '',
          monto: Math.round(totalCobrar(c, cod)), cajones: c.cajones || 0, estado: 'en_camino', eta: d.getTime(), antes: e ? e.antes : null,
          camion: cam, creado: fb.AHORA, actualizado: ahora, uid: fb.sesion().uid, origen: 'vendedor',
        });
      // Registro del aviso: el chofer toma el link para mantener actualizado el seguimiento.
      var rec = { token: token, hora: inp.value, tLocal: ahora, t: fb.AHORA, uid: fb.sesion().uid, nombre: yo, veces: (ant && ant.veces || 0) + 1 };
      Promise.all([seg, fb.put('dias/' + HOY + '/avisosVend/' + pat + '/' + cod, rec)]).then(function () {
        st.avV[pat] = st.avV[pat] || {}; st.avV[pat][cod] = rec; repintar();
      }, function (er2) { avisar('El mensaje se abrió, pero no se pudo guardar el seguimiento: ' + er2.message, true); });
      cerrarHoja();
    };
  }

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
  iniciar();
})();
