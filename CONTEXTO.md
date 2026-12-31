# Tablero de ruta - LoToDeliver · contexto del proyecto

Este archivo sirve para retomar el proyecto en un chat nuevo: adjuntalo o pedile a Claude que lo lea del repositorio.

## Qué es
- Tablero paralelo al **Tablero de ruta** original (repo `jorgevichdarian/tablero-ruta`, que sigue igual, con Nextbyn).
- Acá las entregas, la modulación (visitas no entregadas con motivo), los pedidos de descuento y el GPS salen de la **app de choferes LoToDeliver**, no de Nextbyn. Chess sigue siendo la fuente de pedidos, facturas, SKU y liquidaciones.
- Empresa: Logística Total SRL, CD Neuquén. Paleta y logo de los reportes de la empresa (Tablero KPI diario, `jorgevichdarian.github.io/LogisticaCD-LT`).

## Dónde vive
- Repositorio: `jorgevichdarian/lotodeliver` (GitHub Pages desde la carpeta `/docs`, rama main).
- Tablero: https://jorgevichdarian.github.io/lotodeliver/
- App de choferes: https://jorgevichdarian.github.io/lotodeliver/app/
- Extensión de Chrome propia, "Tablero de ruta - LoToDeliver", ID fijo `fdamkbfagocimdchkjimcekiedpjldjm` (campo `key` del manifest). Puede convivir con la del tablero original (ID `npppbmphladglegjkaakkakllgnhmmgn`). `externally_connectable`: `https://jorgevichdarian.github.io/*`. El ícono abre la versión web.
- Lo que guarda en el navegador usa prefijos `ldReporte…`, `ldTab…`, `ldApp…` (el original usa `lt…`) porque las dos webs comparten el dominio.

## Decisiones tomadas
- App: primero web instalable (PWA), después empaquetarla como **APK** (GPS con el celular bloqueado; ahora el GPS solo funciona con la app abierta y la pantalla encendida, por eso usa Wake Lock).
- Datos: **Firebase** (Authentication con usuario y contraseña + Realtime Database), por REST y EventSource, sin librerías.
- La app **reemplaza a Nextbyn** en este tablero. En la pestaña App choferes se puede volver a "Entregas del Tablero: Nextbyn".

## Estado
- Versión 1.0.0. Probada de punta a punta contra un Firebase simulado (app en celular emulado + tablero con la extensión), no contra Firebase real.
- **Pendiente del usuario:** crear el proyecto de Firebase (guía en la pestaña Guía del tablero) y pasar `apiKey` y `databaseURL` para cargarlos en `extension/firebase-config.js` (se copia a `docs/`).
- **Próximos pasos conversados:** pulir el módulo de descuentos; APK; cambiar contraseñas desde el tablero; orden de visita óptimo (hoy: último orden de Nextbyn que tenga el tablero o el orden de Chess).

## Día de entrega (1.1.0 / 1.2.0)
- App: el chofer elige el día de entrega en la pantalla de camiones (por defecto hoy). En otro día no manda GPS.
- Tablero: selector "Día de entrega" en el encabezado (por defecto hoy; la elección vale hasta que cambia el día). Pide a Chess ese día (`leerChess({fecha})`, busca planillas hasta 4 días antes con `fecentrecbt` = ese día), publica la hoja de ruta en `dias/{día}/rutas` y lee visitas/sesiones/GPS de ese día. Nextbyn y el guardado del Histórico solo funcionan con hoy. Día futuro: análisis a la hora de apertura; día pasado: a las 23:59.

## Ruta óptima en la app (1.3.0)
- `app/optimo.js`: ordena los pendientes desde la ubicación actual. Matriz de tiempos/distancias de OSRM (`/table`, ×1,25 por camión; si falla, línea recta ×1,35 a 25 km/h). Costo = hora de fin + 20×min fuera de ventana + 240 por cliente fuera. Partidas: vecino más cercano, urgente, por cierre, inserción, orden de la hoja; mejora con Or-opt (1–3) y 2-opt. Ventanas que ya no se pueden cumplir se ignoran y se marcan "vencida". Tiempo por cliente: mediana entre visitas de hoy (4–40 min) o 10.
- Se guarda en el celular (`ldAppOptimo`) y cada cálculo se sube a `dias/{día}/optimo/{PATENTE}/{id}` (orden, km, fin, tLocal). El mapa de la app dibuja la ruta con OSRM `/route`.
- Tablero (1.4.0): pendientes en el orden de la última ruta óptima ("N.º en ruta óptima", también para la proyección de riesgo); entregados como antes. **Cumplimiento de ruta óptima** por camión y de la flota: visitas hechas al cliente que seguía en el plan vigente (el próximo no visitado después del último visitado con ese plan; saltear cuenta una vez) sobre visitas hechas después de calcularlo. Requiere la regla `dias/$dia/optimo/$pat` en Firebase.

## Llamar y visita no concretada (1.5.0)
- Teléfonos: la extensión lee también las columnas M (Teléfonos) y N (Teléfono Móvil) de la base de clientes (`vt.v = 4`); `tel: [{ n, t, movil }]` se publica en la hoja de ruta. Formato de marcado: 10 dígitos → `+549…` (móvil) o `+54…` (fijo). Botón "Llamar al cliente" (`tel:`) en la ficha de la app.
- Visita no concretada (botón morado): motivos Cerrado / Camino intransitable + comentario. Se guarda en `dias/{día}/noconcretadas/{PAT}/{cod}` (`estado: pendiente`, `intento`). El Tablero muestra aviso morado y la tarjeta "Visitas no concretadas" (App choferes): Confirmar re-visita (`revisita`) o No re-visitar (`norevisitar`) con mensaje. La app avisa al chofer al responder. Si después se carga una visita, deja de estar pendiente. Requiere la regla `noconcretadas` en Firebase.

## Horario proyectado de la ruta (1.6.0)
- En la línea de tiempo de cada camión, barra gris rayada "plan": desde el inicio de ruta (o la apertura si no salió) sumando el viaje CD → clientes en el orden de la hoja (`n`) → CD, en línea recta × 1,3 a 25 km/h, más la demora por cliente. Fin del plan en la barra y en "Fin est." (naranja si pasa el fin objetivo). Ajustes: "Demora por cliente" (10 min) y "Ubicación CD" (lat, lng; sin ella no suma ida y vuelta). Clientes sin ubicación solo suman demora.

## Check-in y demora por cliente (1.7.0)
- App: botón azul "Check-in: llegué al cliente" en la ficha; reloj en vivo (ficha y lista). Al marcar Entregado / Parcial / No se entregó / Visita no concretada se cierra y la visita guarda `tCheckin` y `demora` (min). Check-in activo: `ldAppCheckin` en el celular y `dias/{día}/sesiones/{PAT}/checkin = { cod, tIn }`.
- Tablero: columna "Demora" por cliente (verde ≤ configurada, ámbar ≤ 1,5×, rojo más; "En el cliente N min" en vivo), "Demora por cliente X · actual Y" por camión y en la tarjeta Avance. Ubicación del CD por defecto: -38.889468, -68.103915.

## Demora por cliente individual (1.8.0)
- Cada visita con check-in (entregada o parcial) suma una muestra en `demoras/{cliente}/{id} = { d, dia, pat }`. Estimación del cliente = promedio de las últimas 10 (sin la más alta y la más baja si hay ≥5). `demoraManual/{cliente} = { min, por }` la fija el modulador y manda sobre el historial. El horario proyectado usa manual > historial > general. En la columna Demora: "estimada / fijada / general" con ✎ para fijarla o volver a automática. Requiere reglas `demoras` y `demoraManual`.

## Descuentos con monto y PDF; aviso sonoro (1.9.0)
- Responder un descuento pide "Monto a descontar" (obligatorio para aprobar, puede ser 0; al rechazar sin monto queda 0) y permite adjuntar un PDF (≤ 5 MB) que se guarda en base64 en `adjuntos/{id}`; el descuento guarda `monto` y `adjunto: { nombre, tam }`. El chofer ve el monto y abre el PDF desde la app. Requiere regla `adjuntos`.
- Aviso sonoro en el Tablero (Web Audio, dos notas suaves, ~0,7 s) cuando entra un descuento o una visita no concretada nueva; botón para activar/desactivar y Probar en App choferes (`ldReporteSonido`).

## Descuento con varios SKU (1.9.1)
- El pedido de descuento admite varias filas SKU + cantidad en **bultos** de la misma factura. Se guarda `items: [{ sku, desc, cantidad }]`, `unidad: 'bultos'`, y por compatibilidad `sku` (el único o "N SKUs") y `cantidad` (total). Un solo monto a descontar por pedido.

## Aviso por WhatsApp (1.10.0)
- Ficha del cliente: "Pedir descuento" en amarillo debajo de "Visita no concretada", y debajo "Avisar próximo cliente en ruta" (verde WhatsApp). Abre una hoja con hora estimada editable (GPS → cliente en línea recta × 1,3 a 25 km/h, si no la de la ruta óptima, si no +15 min; redondeada a 5 min) y la vista previa; "Abrir WhatsApp" abre wa.me/{549…}?text=… y el chofer lo envía. Mensaje: "Hola, nos comunicamos de Logística Total S.R.L., su pedido está en camino, llegará a las HH:MM. Recordá tener listo $ X y N cajones con sus botellas retornables. Gracias" (sin la parte de cajones si son 0). La hoja de ruta publica ahora `importe` y `cajones` por cliente (de Chess).
- 1.10.1: cada "Abrir WhatsApp" se registra en `dias/{día}/sesiones/{PAT}/avisos/{cliente} = { tLocal, hora, veces }` (la sesión ahora se escribe con patch para no borrarlos). Tablero: chip "Avisado HH:MM" por cliente, "Avisos WhatsApp N · X de Y visitados fueron avisados" por camión, total en Avance y columna "Avisos WA" en Camiones hoy.

## Estado solo desde la app (1.11.1)
- Con "Entregas del Tablero: App de choferes", el estado de cada cliente (entregado / parcial / rechazado / pendiente) y la hora de entrega salen solo de lo que marcó el chofer en la app; los estados y horas de Chess (liquidación, rechazos) y de Nextbyn no cuentan como visita. Con Nextbyn como fuente sigue la lógica anterior.

## Seguimiento en vivo para el cliente (1.12.0)
- El aviso por WhatsApp suma "Seguí tu pedido en vivo: …/lotodeliver/seguimiento/?t=TOKEN" (token aleatorio de 18 caracteres por cliente y día, guardado en `ldAppAvisos`).
- `seguimiento/{token}` (lectura pública solo conociendo el token; escritura de usuarios): dia, pat, cod, cliente, domicilio, ll, ventana, monto, cajones, estado (en_camino | en_el_lugar | entregado | parcial | no_entregado | no_concretada), eta, antes (entregas antes que la suya), camion {lat,lng,t} (solo si faltan ≤ 3 entregas antes), actualizado.
- La app lo actualiza con el GPS (cada 60 s), al hacer check-in y al marcar la visita o una visita no concretada. ETA: desde el GPS por el orden de la ruta (óptima o hoja), línea recta × 1,3 a 25 km/h + demora por cliente.
- Página `seguimiento/index.html` (docs/seguimiento): estado, hora estimada, pasos, mapa con domicilio y camión, recordatorio de monto y cajones; lee cada 20 s. Requiere la regla `seguimiento`.

## Efectuar rechazos (1.12.1)
- App choferes del Tablero, debajo de Pedidos de descuento: sección "Efectuar rechazos" con las visitas marcadas "No se entregó" (`estado: modulado`) del día: camión, cliente, chofer, hora, motivo y nota, facturas e importes. Botones Completado / Ignorar → `dias/{día}/visitas/{PAT}/{cliente}/control = { estado: completado | ignorado, por, t }`. El chofer no lo ve. Cuenta en el badge rojo de la pestaña y suena el aviso al entrar uno nuevo.

## Total a cobrar (app)
- Ficha del cliente: recuadro "Total a cobrar" arriba (facturas menos notas de crédito) y en la lista de pendientes "A cobrar $ X". Nota de crédito = comprobante cuyo número contiene "NOTA DE CREDITO", "N.CRED", empieza con "NC" o tiene importe negativo; se resta en valor absoluto. El mismo total se usa en el WhatsApp y en la página de seguimiento.

## Consultas equipo comercial (1.13.0)
- Pestaña nueva del Tablero (#consultas): busca por código o nombre en la base de clientes (la base ahora guarda `nombre` = columna F; caché `vt.v = 7`) y en las rutas del día elegido. Sin pedido ese día → alerta. Con pedido: camión, estado (pill), llegada estimada (misma proyección que "En riesgo") o hora de visita, entregas antes que la suya, ruta abierta / cerrada / sin salir (sesión de la app o estado de Nextbyn), horario, importe, aviso por WhatsApp y visita no concretada. Se refresca con cada cambio de datos y cada minuto. El selector de día queda visible en esa pestaña.

## Estructura
- `extension/`: extensión MV3 y el tablero (se publica igual en `docs/`).
  - `bg.js` (service worker: lee Chess y hojas de Google con la sesión del usuario), `lectores.js` (lectores inyectados en Chess/Nextbyn), `base-clientes.js` (base de clientes diaria desde Chess).
  - `reporte.html/.js/.css` (tablero), `mapa.js` (pestaña Ver en mapa, Leaflet local en `vendor/leaflet`, OSM, recorrido por OSRM, camiones en vivo).
  - `lt-firebase.js` (auth + base en tiempo real + cola sin señal), `firebase-config.js`, `choferes.js` (pestaña App choferes, publica la hoja de ruta, arma los datos "tipo Nextbyn" desde la app).
- `app/`: app de choferes (index, app.js, app.css, manifest, sw.js, íconos). Se publica en `docs/app/`.
- `firebase/reglas.json`: reglas de seguridad de la Realtime Database (roles chofer y modulador).
- `apps-script/Codigo.gs`: script de la hoja Histórico OT (histórico y reemplazo diario de la base de clientes).
- `scripts/build.js`: arma `docs/` (con `?v=versión` en cada archivo para evitar caché) y el zip de la extensión.

## Modelo de datos (Realtime Database)
- `usuarios/{uid}`: nombre, usuario, rol (`chofer` | `modulador`). Usuario "jperez" → mail `jperez@choferes.logisticatotal.app`.
- `dias/{aaaa-mm-dd}/rutas/{PATENTE}`: hoja de ruta publicada por el tablero al leer Chess (clientes con orden `n`, ubicación, ventana, pago pendiente, facturas con SKU).
- `dias/{dia}/visitas/{PATENTE}/{cliente}`: estado (`entregado` | `parcial` | `modulado`), motivo, nota, tLocal, ubicación.
- `dias/{dia}/sesiones/{PATENTE}`, `gps/{PATENTE}` (última posición), `trazas/{PATENTE}/{id}` (recorrido real).
- `descuentos/{id}`: dia, pat, cliente, factura, sku, cantidad, motivo, detalle, estado (`pendiente` | `aprobado` | `rechazado`), respuesta, respondio, tResp.

## Fuentes de datos externas
- Chess ERP `logisticatotal.chesserp.com/AR1176`: repartos (`/web/api/reporteRepartos/obtenerReporte`), liquidación (`planillasPendientes`, `estadoLiquidacion`), exportación de clientes (`/web/api/clientes/exportarClientes`). Solo lectura.
- Hoja de clientes (ventanas, pago pendiente, coordenadas): `1o6Y0is6NK0BTW0z4Gj5coFKQ_3SFc9ZYArQYoaERDio`, columnas D, F, BO, W, CA, T, U.
- Prioridades: `1Qw1O7IAliJQEj-3-ItGP_kYfWcFosSrr90vQHrKuRsg` (PL4.2 Carga ruteo). Histórico OT: `1kqOCYxMQEhT1TWf43lYzvaN4Oc0m-2GKAhoh2IaPC7k`.

## Timer de espera en pedidos de descuento (v1.14.0)
- Cada tarjeta de "Pedidos de descuento" del tablero muestra un timer desde que el chofer envió el pedido (`t` del servidor, o `tLocal`) hasta que se responde (`tResp`).
- Colores: menos de 3 min verde, de 3 a 5 amarillo, más de 5 rojo. En "Respondidos hoy" queda fijo como "Resp. en m:ss".
- Código: `chipEspera`, `tickEspera` (setInterval 1 s) en extension/choferes.js; estilos `.ch-espera` en reporte.css.

## Pedidos de comodato (v1.15.0)
- App: botón celeste "Pedir comodato para este cliente" debajo de "Pedir descuento". Formulario con 7 artículos fijos (ARTS_COMODATO: Pallet CHEP, Chapadur, Cajones Azules/Rojos, Botellas Andes/Quilmes/Stella por docena, Cajones Stella), cantidad en bultos y comentario opcional. Sin código Chess.
- Se guarda en `dias/{día}/comodatos/{PAT}/{id}` (encolar post). La ficha muestra "Comodato pedido a las HH:MM" (copia local ldAppCom_{día}_{PAT}).
- Tablero: sección "Efectuar comodatos" debajo de "Efectuar rechazos" (franja celeste), Completado / Ignorar -> `.../{id}/control`. Cuenta en el badge de la pestaña y suena el aviso.
- Reglas: nuevo nodo `comodatos/$pat` bajo `dias/$dia` (escriben usuarios).

## KPI de modulación y pestaña "Reporte de modulación" (v1.16.0)
- App choferes (tablero): 3 KPI arriba para el día elegido: resolución promedio de descuentos (tResp - t; objetivo < 3 min), re-visitas confirmadas / visitas no concretadas (objetivo >= 65%), rechazo de clientes = visitas "modulado" / visitas con estado final entregado|parcial|modulado (objetivo < 3,5%). `calcKpis`, `htmlKpis`, `pintarKpis` en choferes.js.
- Pestaña nueva "Reporte de modulación" (#modulacion): rango Desde/Hasta (atajos Hoy, 7 y 30 días, máx. 62 días), casilla "Ver descuentos". Muestra KPI del rango, resumen por día, visitas no concretadas con respuesta, descuentos (estado, monto, tiempo de resolución) y top 10 de clientes con mayor demora por día (campo demora de visitas/noconcretadas). Exporta CSV para Excel. Lee `dias/{d}/noconcretadas`, `dias/{d}/visitas` (de a 4 días, con caché de días pasados) y `descuentos` por rango de dia. Nombres de cliente por `LTChoferes.nombreDe` (base de clientes del tablero). No requiere cambios de reglas.
- Reporte de modulación, visitas no concretadas: columna Origen (App / Manual) y Estado de entrega (visita de ese cliente ese día: Entregado / Entrega parcial / No se entregó / Sin entregar). Botón "+ Cargar visita no concretada" para líneas manuales en `dias/{día}/ncmanual/{id}` (solo modulador; se pueden borrar). Cuentan en el KPI de re-visitas (también en App choferes) pero no generan alerta.
- Visitas no concretadas del reporte: columnas "Demora visita" (campo demora del registro; en las manuales se carga opcional) y "Demora prom. cliente" (historial de demoras/ y demoraManual/). También en el CSV.
- Motivo nuevo de visita no concretada: "Sin dinero" (MOTIVOS_NC en la app y en la carga manual del reporte). v1.16.1.
- Reporte de modulación: sección "Rechazos" con filtro por chofer (rm.chofer): tabla por chofer (visitados, rechazos, % vs objetivo 3,5%) y detalle de rechazos. Chofer = usuarios/{uid}.nombre de la visita. También en el CSV. v1.16.2.
- El filtro por chofer del reporte ahora es global (junto a las fechas): filtra KPI, resumen por día, rechazos, no concretadas, descuentos, demoras y el CSV. Chofer: usuarios/{uid}.nombre (visitas, NC de app, descuentos); en NC manuales el texto cargado. v1.16.3.
- Visitas no concretadas del reporte: columna "Ventana" (base de clientes, `LTChoferes.ventanaDe`), en rojo si la visita fue fuera de la ventana. También en el CSV. v1.16.4.

## Visitas no concretadas: "En gestión" + chat (v1.17.0)
- Estado nuevo `gestion` (temporal) además de pendiente / revisita / norevisitar. El modulador lo pone con el botón "En gestión" (guarda gestiona, tGestion, tCambio). Sigue en la lista de abiertas del tablero.
- Chat en `dias/{día}/noconcretadas/{PAT}/{cod}/chat/{id}` = { de: chofer|modulador, nombre, texto, tLocal, t, uid }. Solo se escribe en estado gestion (y sin visita cargada); al confirmar o descartar la re-visita queda en solo lectura ("Chat cerrado"). Las reglas existentes de noconcretadas/$pat ya lo permiten.
- App: pestaña nueva "No concretadas" en la barra inferior (pintarNcs, msjsNC, chatAbierto, ncSinLeer, marcarNcVistas, chatPend para mensajes sin señal). Badge con mensajes del modulador y cambios de estado no vistos. Aviso + vibración al pasar a gestión, al responder y con cada mensaje nuevo. En la ficha del cliente, botón "Abrir chat con el modulador".
- Tablero: chat en la tarjeta (htmlChat), conserva lo escrito al redibujar (data-keep), suena con mensajes nuevos del chofer. Reporte de modulación: "En gestión" como respuesta, cantidad de mensajes y transcripción en el CSV (columna Chat).

## Entrega parcial por facturas (v1.17.1)
- App: "Entrega parcial" muestra "Seleccioná las facturas entregadas" (checkboxes, sin notas de crédito). Hay que marcar al menos una y no todas; motivo opcional. La visita guarda estado parcial + entregadas[], rechazadas[] (nros) e importeRech. Con una sola factura sigue el texto libre de antes.
- Tablero: "Efectuar rechazos" incluye las parciales con facturas rechazadas, mostrando solo esas facturas (franja "Entrega parcial: rechazar solo...") y las entregadas aparte.

## Resumen de jornada en la app
- Al cerrar jornada (menú ⋮) se arma `resumenJornada()` antes de soltar el camión y se muestra `verResumen()`: tarjetas Entregados / Rechazos / Descuentos / Comodatos y listas por cliente con montos. Montos = facturas menos notas de crédito; en parciales, lo rechazado son las facturas rechazadas. Descuentos: total de los aprobados. Comodatos: copia local del día y total en bultos por artículo.
- Se guarda en localStorage `ldAppUltimoResumen`; en la pantalla de camiones aparece "Ver resumen de la jornada de PAT" para ese día.

## Ajustes al cálculo de ruta (v1.18.0)
- App (optimo.js): cada parada usa su demora (`dem`: demoraManual o promedio de los últimos 10 check-in sin extremos, leído de demoras/ y demoraManual/ por `cargarDemoras`); si no tiene, la general (mediana del día o 10 min).
- Prioridad (`prioridadDe`): supermercados por razón social (RE_SUPER: COTO, INC, SAIEP, DORINKA, COOPERATIVA OBRERA, Carrefour, La Anónima, Changomás, Vea, Jumbo, Disco, Makro, Vital, Diarco, Yaguar, Maxiconsumo, "supermercado"...) y pedidos >= 100 bultos (suma de bultos de las facturas). Peso w = 0,35 súper + 0,35 grande + min(0,5; bultos/600); el costo suma w × minutos hasta su llegada. Partida extra "prioritarios primero". En la lista se ve la etiqueta azul "Súper" / "N bultos".
- Ruta inicial: al abrir el camión sin ruta calculada y sin visitas, se calcula sola desde el CD (CD_LL) desde la apertura (07:30, sáb 08:00) o la hora actual si es más tarde. El chofer la recalcula con "Recalcular desde mi ubicación". optimo/{PAT} lleva desdeCD.
- Tablero (reporte.js): manejo con OSRM table (× 1,25 camión) entre CD y clientes de cada camión, una consulta por camión en cola (1/s), cache en memoria (`osrm`, `minManejo`, `kmManejo`). Fallback línea recta × 1,3 a 25 km/h mientras carga.
- Consultas equipo comercial (v1.18.1): por cada ruta del cliente muestra la visita no concretada (motivo, estado, respuesta, chat; también las cargadas a mano), los descuentos del día (motivo, SKU, estado, monto) y el detalle del pedido por factura (SKU, producto, bultos, importe; marca NC y facturas rechazadas). Datos de `LTChoferes.detalleCliente(pat, cod)`; render `csDetalle` en reporte.js.
- Tablero en modo app (v1.18.2): si Chess marca líneas RECHAZADO pero la app dice entregado, no se muestra "Rechazo total/parcial" ni el motivo de Chess bajo el estado; se ve una nota explicando la diferencia (`motivosVisibles`, `detalleProductos`). Al desplegar el cliente se muestran los descuentos pedidos en la app y las facturas rechazadas de una entrega parcial (`detalleApp`).
- Publicación de la hoja de ruta (v1.18.3): por camión (`put dias/{día}/rutas/{PAT}`), solo los que cambiaron (firmas por PAT en ldTabPublicado.firmas), de a 3 en paralelo, 2 reintentos; borra los PAT que ya no están. Antes era un único put de todo el día, que con 20+ camiones y el detalle de productos superaba los 30 s ("Firebase no respondió a tiempo"). Las rutas llegan por la conexión en vivo del día (ya no hay GET de rutas cada 5 min).
- Reglas de Firebase compartidas con LoToWarehouse (mismo proyecto): firebase/reglas.json y la Guía incluyen el nodo `deposito` (y cada usuario del depósito puede leer su propio registro). Siempre publicar el archivo completo, si no se pierden las reglas de la otra app.
- Tablero (v1.18.5): con la jornada cerrada en la app (sesiones.fin → cams.cierre), la barra real termina en el cierre con una marca y su hora; ritmo calculado hasta el cierre; columna Fin muestra la hora real y la diferencia con el plan ("real · +12 min vs plan"), en naranja si supera el plan por más de 15 min.
- Visitas no concretadas del tablero (v1.18.6): timer de espera como en descuentos (`chipEspera(n, abierto, [5, 10])`): hasta 5 min verde, 5 a 10 amarillo, más de 10 rojo. Corre hasta confirmar re-visita o no re-visitar ("En gestión" no lo frena); en respondidas queda "Resp. en m:ss".
- App: horario para levantar ruta (`motivoNoLevantar`, HORA_APERTURA = 5): solo rutas del día, de 05:00 a 23:59. Las de otro día (mañana o pasadas) se ven en la lista pero no se pueden levantar; quien ya tiene abierto su camión hoy puede seguir. No se restaura un camión guardado de un día futuro.
- Rutas de días anteriores se pueden abrir (por ahora). Cierre automático a las 23:59 del día en que se abrió la jornada (`sesiones.abierta`, o inicio): la app lo hace sola (revisarCierreAuto cada 30 s; al abrir la app cierra la jornada de otro día que quedó abierta) y el Tablero del modulador también (cerrarVencidas para el día visto y los 3 anteriores, cada minuto). fin = 23:59 de ese día, cierreAuto: true, cerradoPor "Cierre automático 23:59". v1.18.7.

## Control bromatológico (v1.19.0)
- Plottier, Cipolletti y Centenario: si un camión lleva 4 o más clientes de esa ciudad (por localidad), el Tablero publica `rutas/{PAT}/paradas/BROMA-PLO|BROMA-CIP|BROMA-CEN` (BROMATO en choferes.js: coordenadas de cada oficina, horario 07:30 a 15:30, demora inicial 15 min).
- App: la parada aparece en la lista (estilo azul "Parada obligatoria") antes del primer cliente de su ciudad; ficha propia (`fichaParada`) con check-in y "Control hecho" (visita estado control; el check-in postea demoras/BROMA-xxx, así la demora real reemplaza los 15 min). No cuenta como cliente en el avance ni en el resumen de jornada.
- Ruta óptima: P.parada / P.ciudad; penalidad 1e6 si un cliente de la ciudad va antes de su parada; las partidas se corrigen moviendo la parada antes del primer cliente de su ciudad. Con clientes en dos ciudades, cada oficina va antes del primer cliente de su ciudad.
- Tablero: plan y proyección incluyen las paradas (`conParadas`), OSRM las incluye, detalle del camión muestra el estado de cada control (`htmlParadas`). El ranking de demoras del reporte las excluye.
- Fix cierre automático (v1.19.1): el límite es 23:59 del día en que se abrió pero nunca antes de las 23:59 del día de la ruta (una ruta de hoy abierta ayer se cierra hoy). El Tablero reabre los cierres automáticos hechos antes de tiempo (fin < límite correcto y todavía no llegó).
- v1.19.2: chip "Bromatología [ciudad]" (azul pendiente / verde con hora si se hizo) en la fila de cada camión del Tablero y en "Camiones hoy" de App choferes. "Visitados" en Camiones hoy ya no cuenta la parada.
- v1.19.3: las paradas de bromatología se calculan en la app (`paradasDeRuta`) y en el Tablero (`paradasDe` → `paradasRuta(r.clientes)`) a partir de las localidades de los clientes; ya no dependen del campo `paradas` publicado (un Tablero con versión vieja que republica la hoja de ruta lo borraba).

## Aviso automático AVISAME (v1.20.0)
- Página de seguimiento: tarjeta "AVISAME" (sw.js + manifest.json en seguimiento/). Pide permiso de notificaciones, suscribe con la clave VAPID pública (`pushConfig/publica`, lectura pública) y guarda `push/{cod}/{sha256(endpoint)}` = {endpoint, keys, tok}. La regla solo deja escribir si tok es un seguimiento de ese mismo cliente. Estados: activo / iPhone (agregar a inicio) / bloqueado / navegador sin soporte. Mensaje de WhatsApp de la app explica AVISAME.
- Envío sin servidor: el Tablero del modulador (con la extensión) genera las claves VAPID la primera vez (`pushConfig`), y cuando un camión levanta la ruta (sesión con inicio de hoy, sin `avisosAuto/{PAT}`) crea un seguimiento por cliente suscripto (auto: true), cifra la notificación (extension/webpush.js, RFC 8291 aes128gcm + VAPID ES256, verificado con el vector de la RFC) y la manda por la extensión (bg.js tipo push, host_permissions de FCM/Mozilla/Windows/Apple). Registro en `dias/{día}/avisosAuto/{PAT}` (clientes, nSus, nOk). Suscripciones vencidas (404/410) se borran. El Tablero mantiene al día esos seguimientos (estado, ETA de la proyección, camión cerca) cada 90 s.
- Tablero: columna "Aviso auto" en Camiones hoy, chip "🔔 Aviso automático a N clientes" en la fila del camión y chip por cliente.
- Reglas nuevas: pushConfig, push, dias/$dia/avisosAuto.

## Checklist de liberación diario (v1.21.0)
- App: al levantar la ruta de hoy (primera vez del día por camión y usuario) aparece el checklist con los ítems del Google Form "Checklist de Liberación Diario" (CHECK_ITEMS con los entry id del form; 7 críticos). Chofer preseleccionado (opción "APELLIDO INICIAL" del form, se recuerda por usuario). Observación obligatoria si hay NO OK. CHECK_BLOQUEA = false (en prueba: con crítico NO OK pide confirmación y deja salir).
- Se guarda en `dias/{día}/checklist/{PAT}` = {resp, noOk, criticos, ok, obs, chofer} y se envía al Google Form (formResponse, no-cors, con cola `ldAppFormCola` si no hay señal) para que las respuestas sigan llegando a la misma planilla. Patente fuera de la lista del form: se manda como "otro".
- Tablero: chip "Checklist OK / N NO OK / críticos" en la fila del camión y columna Checklist en Camiones hoy; suena con críticos NO OK. Reporte de modulación: sección Checklist de liberación (los NO OK) y en el CSV.
- Regla nueva: dias/$dia/checklist/$pat (usuarios).
- Checklist de cierre (v1.21.1): al cerrar jornada, "¿Desea levantar algún NO OK del camión?" (Sí rojo → mismo checklist en modo cierre; No verde → se registra todo OK). Se guarda en `dias/{día}/checklistCierre/{PAT}` (momento: cierre) y va al mismo Google Form con la observación "CIERRE DE JORNADA: ..." o "CIERRE DE JORNADA - sin novedades". Tablero: chip "Cierre OK / N NO OK"; Reporte: columna Momento (Salida/Cierre). Regla nueva checklistCierre.
- Checklist de salida: ahora se pide cada vez que se levanta la ruta de hoy (también al reabrir la jornada o al volver a tomar el camión), no una vez por día. El de cierre se pide en cada cierre. En Firebase queda el último de cada uno por camión y día; el historial completo está en la planilla del Google Form.

- v1.22.0 — Histórico: KPI y gráfico diario de " 0e clientes avisados" de que su pedido iba en camino (WhatsApp del chofer en dias/D/sesiones/PAT/avisos o aviso automático en dias/D/avisosAuto/PAT/clientes con ok), sin supermercados (RE_SUPER). Lo calcula LTChoferes.avisosDias con caché local ldAvisosDia para días pasados; necesita sesión de la app de choferes; días sin datos de la app muestran "–".

- Reporte de modulación, Excel (CSV): ahora incluye Indicadores, Resumen por día, columnas de demora del cliente (promedio, visitas medidas, manual) y "Fuera de ventana", total aprobado de descuentos, estado legible, columna Momento en checklist y horas vacías en blanco.

- LTUI (choferes.js): al redibujar App choferes, Reporte de modulación y Consultas se conserva lo escrito en cuadros de texto, el foco/cursor, los desplegables abiertos (chat, respondidos) y el scroll. Consultas no redibuja si no cambió nada.

- KPI "Re-visitas confirmadas" reemplazado por "No concretadas que se entregaron": % de visitas no concretadas cuyo pedido terminó entregado o con entrega parcial (objetivo ≥ 65 %), en App choferes, Reporte de modulación y CSV.

- v1.23.0 — Pestaña "Pedidos no ruteados" (#noruteados): foto diaria de Chess Ruteo y generación (PUT web/api/ruteo/actualizarDistribucion, solo lectura; lector leerNoRuteados en lectores.js, mensaje noRuteados en bg.js). Pedidos del día (PED) en "0 - Pendiente de distribuir", "Errores de facturación" o "2da vuelta". Se guarda una vez en dias/D/noruteados/captura (regla: solo si no existe) con la primera actualización; gestión en dias/D/noruteados/gestion/{pedido}: estado guardado|ignorado|pendiente, motivo (obligatorio), comentario, aviso {t,por,tel,motivo}. WhatsApp del modulador con teléfono de la base de clientes. Alerta en Tablero y badge: pedidos de hoy no ignorados sin aviso.

- v1.24.0 — No ruteados + AVISAME: el WhatsApp del modulador lleva link a seguimiento/{tok} con estado "no_ruteado" (la página muestra "Tu pedido de hoy no fue asignado a reparto", motivo y AVISAME). Al Guardar el motivo, si el cliente tiene AVISAME (push/{cod}) recibe la notificación sola; queda en gestion.push {ok,n,tok,motivo}. Cuenta como avisado para la alerta.

- v1.25.0 — Registrar pago (app): botón en la ficha del cliente → Solo efectivo (monto) / Transferencia (foto o archivo del comprobante) / Mixto (comprobante + efectivo). Foto achicada a 1600 px JPEG; PDF hasta 4 MB. Comprobante en comprobantes/{id} (escritura única, lectura modulador); registro en dias/D/pagos/{pat}/{push} {cliente, metodo, efectivo, total, comprobante{id,nombre,tipo,kb}, nota}. Tablero: pestaña "Control de pagos" (#pagos) con camiones desplegables, estado de entrega, a cobrar, pago y "Ver comprobante"; entregados sin pago resaltados.

- Comprobantes: se guardan 14 días (DIAS_COMP). Una vez por día el Tablero de un modulador lista comprobantes con shallow=true y borra los de fecha (prefijo del id) anterior a hoy-14, de a 50. Regla comprobantes/$id: escritura única de usuarios o borrado por modulador.

- v1.26.0 — App: sin pago registrado no deja marcar Entregado ni Entrega parcial (si hay monto a cobrar); abre Registrar pago y al guardar sigue con la entrega. Nuevo método "Cuenta corriente / pago pendiente" (cc, solo comentario). Rutas publicadas llevan cargas (idplanilla de Chess) y Control de pagos las muestra y busca por número de carga.

- v1.27.0 — Registrar pago: campo opcional "Dinero a favor del cliente" en el menú de métodos (aFavor en el registro, se ve en ficha y Control de pagos). Hasta 4 comprobantes por pago (comprobantes[] + comprobante = el primero, compatibilidad); tablero muestra "Ver comprobante N".

- v1.28.0 — Control de pagos: botón "Imprimir planilla" por camión (imprimirCaja): planilla de CAJA A4 con chofer, fecha, planillas (cargas), patente, detalle de pago por cliente (entregados o con pago), transferencias (importe estimado = a cobrar − efectivo − a favor), cuenta corriente, entregados sin pago, observaciones (comentarios de los pagos), total efectivo declarado, efectivo recibido en caja (a mano), firma y liquidación.

- v1.29.0 — Métodos de pago separados: cc = "Cuenta corriente" y pendiente = "Pago pendiente" (antes uno solo). Planilla de caja: Transferencias a lo ancho y debajo Cuenta corriente | Pago pendiente.

- v1.30.0 — Cobro de pago pendiente: en la app, aviso arriba de la lista con los clientes cuyo último pago es "pendiente", etiqueta en Visitados y botón "Ya pagó: registrar el cobro" en la ficha. El cobro es un pago nuevo con cobroPendiente:true (sin la opción pendiente) que reemplaza al anterior. Tablero: el pendiente se muestra tachado "cobrado después" y el nuevo con "✓ cobro del pago pendiente"; la planilla lo anota en Observaciones.

- v1.31.0 — Ruta óptima: hora habitual de entrega exitosa por cliente (mediana de las últimas 10, con 2+). App guarda horasEntrega/{cod}/{dia_pat} = {m (minutos del día), dia} al marcar entregado/parcial (null si se corrige). optimo.js: costo 0,35 por minuto fuera de ±30 min de la hora habitual (mucho menor que ventana 20/min + 240 fijo y que manejar de más). La ficha muestra "Suele recibir cerca de las HH:MM". El Tablero de un modulador carga una vez los últimos 45 días (flag horasEntregaInit).

- v1.32.0 — Actualización automática de la app: build escribe docs/app/version.json; la app lo consulta al abrir, cada 5 min y al volver a primer plano; si cambió, recarga sola (sin ficha abierta; una vez cada 10 min por versión) o muestra un aviso para actualizar. La sesión guarda ver; el Tablero (Camiones hoy) marca "App sin actualizar". Causa del 04/12: AC141IS (faguirre) marcó 911816 entregado con una versión previa a la del pago obligatorio.

- v1.32.1 — App: el día de entrega vuelve solo a hoy (al cambiar de día con la app abierta, al volver a primer plano y al dejar el camión/cerrar jornada). Un día elegido a mano se respeta solo durante ese mismo día.

- v1.33.0 — Descuentos (prueba): "Monto calculado automáticamente" en cada pedido pendiente. Precio por bulto de la factura (dImporte/dBultos de Chess; si el SKU está en 2 líneas, el más caro → ppb publicado en rutas…facturas.items), unidades por bulto del nombre (X8, 4X6=24; upb). Cantidad: antes de la coma bultos, después unidades (cantTxt guardado por la app). Botón "Usar este monto". Al aprobar se guarda calc {monto, coincide (±$1)} o {monto:null, error}; se ve como ✓/✗ en Respondidos, Reporte de modulación y CSV. No genera NC.

- Descuento calculado: una línea sin cargo (importe 0, bonificada 100 %) cuenta $0 para ese SKU en vez de dar error.

- v1.34.0 — Pedido de descuento (app): por SKU, casilleros Bultos y Unidades (enteros) → items {bultos, unidades, cantidad/cantTxt formato viejo}; muestra "En la factura: …" y no deja pedir más que lo facturado (unidades por bulto del dato upb o del nombre). Solo facturas y SKU de la hoja de ruta (se sacaron "Otra"/"Otro"). Tablero muestra "1 bulto y 3 unidades" y el cálculo usa los dos campos.

- v1.35.0 — Pestaña "App supermercados" (#supermercados): misma vista que App choferes (sección #choferes) filtrada por cliente supermercado (RE_SUPER sobre el nombre de la hoja de ruta o del pedido). SEG dist|super; KPIs, no concretadas, descuentos, rechazos, comodatos y Camiones hoy (camiones con clientes del equipo) se filtran; badges por pestaña; avisos del Tablero separados con su enlace; el sonido suena para el equipo de la última pestaña abierta en ese navegador (ldSegSonido).

- v1.35.1 — Efectuar rechazos: timer en cada tarjeta (desde que el chofer marcó el rechazo hasta que se efectuó/ignoró; verde < 7 min, amarillo 7–10, rojo > 10), en App choferes y App supermercados.

- v1.35.2 — Efectuar comodatos: timer igual que rechazos (verde < 7 min, amarillo 7–10, rojo > 10), en ambas pestañas.

- v1.36.0 — Registrar pago: transferencias en líneas (hasta 6), cada una con su comprobante (foto o archivo) y monto; registro guarda comprobantes[].monto y transferido. Tablero: "Ver comprobante N · $monto" y total transferido. Planilla de caja: Transferencias con una fila por transferencia y su total, "transf. $X" bajo el método y TOTAL TRANSFERENCIAS; los pagos viejos sin monto siguen estimados con *.

- 1.36.1: Planilla de caja: en el detalle por cliente la columna "Comp." pasa a "Transf. declarada" (suma de los montos de los comprobantes que cargó el chofer; "N transferencias" si hay más de uno, "sin monto" en pagos de versiones viejas). La tabla Transferencias sigue con una línea por comprobante.

- 1.37.0: Planillas pendientes. El Tablero (modulador), una vez por día y con la hoja de hoy ya publicada, revisa los últimos 7 días y junta en dias/HOY/rutas/{PAT}-PEND los clientes sin visita (excluye "no volver" de no concretadas y los que tienen todas sus facturas en una ruta de hoy). El origen queda marcado en dias/D/rutas/K/arrastrada {a, ruta, t}; si la planilla de hoy vuelve a quedar con pendientes, se arrastra al día siguiente. Las -PEND no se borran al publicar desde Chess. chapa() muestra la patente base + cartel PENDIENTES (app y Tablero). Descartar (Camiones hoy) borra la ruta de hoy y anota arrastrada.descartada {por,t,n} en el origen. En la app no se repite el checklist si el chofer ya lo hizo hoy; el Google Form recibe la patente base. Sin cambios de reglas (rutas ya es escribible por modulador).

- 1.38.0: Recarga. Botón "+ Nueva recarga" en la pestaña Tablero (modulador, día de hoy): diálogo #dlg-recarga, paso 1 elegir camión (rutas normales), paso 2 elegir clientes asignados (solo pendientes; visitados en gris). Crea/suma dias/HOY/rutas/{PAT}-REC {pat, chofer, cargas, clientes (con desde), recarga {desde, por, t}} y quita esos clientes de la ruta base; armarRutas los excluye al republicar Chess. En Camiones hoy (App choferes), la fila -REC tiene "Clientes de la recarga" con "Devolver al reparto" (si queda vacía se borra). chapa() con cartel violeta RECARGA (app y Tablero; reporte.js usa LTChoferes.chapa). Helpers tipoDer/patBase/SUF_DER {pend, rec}. App: no repite checklist en rutas derivadas. Sin cambios de reglas.

- 1.38.1: Planilla de caja: filas en blanco "Diferencia de mercadería" y "Diferencia de dinero" debajo de "Efectivo recibido en caja".

- 1.38.2: App, registrar pago: al volver de la cámara un "atrás" ya no cierra el formulario (eligiendoArch). Borrador del pago en localStorage ldAppBorrPago (método, montos, efectivo, nota y comprobantes ya adjuntos, 30 min): si Android cierra la app al sacar la foto, al volver se reabre el pago con lo cargado (revisarBorr tras consultarDia). Se borra al registrar o cerrar.

- 1.39.0: App de vendedores (vendedores/, publicada en /lotodeliver/vendedores/). Rol "vendedor" en usuarios (alta en App choferes → Usuarios; campo vend = c_perso de Chess y vendNombre). Consulta de hoy: buscador por cliente, selector de vendedor con cartera y resumen, burbujas de estado y ETA (GPS del camión + orden óptimo/hoja, 25 km/h ×1,3 + 10 min/cliente), ficha como Consultas equipo comercial (estado, llegada, NC, descuentos, facturas, pedidos no ruteados con motivo). WhatsApp con el mismo texto del chofer: crea seguimiento/{token} y dias/D/avisosVend/PAT/COD; la app del chofer suma esos tokens (sumarAvisosVend) y los actualiza (extra). Vendedor por cliente: lectores.js lee rutasDeVenta/obtener (ruta → c_perso, d_perso) y la ruta de venta del reporte (crutaventa); armarRutas publica clientes[cod].vend {c,n}. Reglas: el vendedor lee solo rutas, visitas, sesiones, gps, optimo, noconcretadas, ncmanual, noruteados y avisosVend; no escribe nada de choferes (escrituras "exists" pasan a exists && rol !== vendedor), sí seguimiento y avisosVend. La app de choferes manda al vendedor a su app.

- 1.39.1: Planillas pendientes que desaparecían: un Tablero con versión vieja (<1.37) borraba las rutas -PEND/-REC al publicar Chess ("sobran"). traerPendientes ahora vuelve a traer un origen marcado (arrastrada) si su planilla destino ya no existe y no se descartó. Reglas: rutas/$pat solo deja borrar una -PEND/-REC si antes se marcó borrar:true (descartar y devolver lo hacen).

- 1.39.2: Tablero: los clientes pasados a recarga ya no se duplican en la fila del camión original (reporte.js listaClientes filtra con LTChoferes.enRecarga(pat), porque esa lista sale de Chess y no de la ruta publicada).

- 1.39.3: El detalle del camión (detalle0) y pendientesDe usaban cruzar() directo: ahora pasan por sinRecarga(); importe, bultos y cajones del detalle se suman sin los clientes en recarga.

- 1.39.4: Supermercados: esSuperCli también cuenta el vendedor de Chess 90 "SUPERMERCADO"; RE_SUPER suma "S.A.IMP. Y EXP. (PATAGONIA)" (La Anónima) y "COOP. OBR." (app y Tablero).

- 1.40.0: Visor externo (visor/, publicado en /lotodeliver/visor/). Rol "visor" con usuarios/{uid}/patentes y camiones {PAT, PAT-REC, PAT-PEND: true} (alta en App choferes → Usuarios). El Tablero del modulador (reporte.js publicarVisor, cada 60 s si cambió) publica en tablero/{día}/{PAT} {eje, html, sem, t} la fila (filaH) y el detalle del Tablero de los camiones asignados a algún visor; borra días anteriores. El visor muestra ese HTML con reporte.css, sin botones de gestión. Reglas: tablero lectura/escritura modulador y $dia/$pat lectura del visor con camiones[$pat]; todas las lecturas/escrituras que pedían solo "usuario existe" ahora excluyen al visor; descuentos no los puede crear un visor.

- 1.40.1: Visor externo con mapa y detalle de pedido. publicarVisor suma mapa {clientes [cod, nombre, dom, ll, est, dev, riesgo, st, pos, hora, t, eta, ventana], camion {lat,lng,t}} (mapaVisor, desde datosMapa y LTChoferes.gps) y el detalle del camión se arma con conTodoElDetalle (filas tr.prod de todos los clientes, ocultas). El visor arma cada camión una vez (fila, mapa Leaflet con marcas de Ver en mapa, recorrido y camión; detalle) y solo actualiza el contenido; abre/cierra pedidos tocando el cliente.

- 1.40.2: tablero/{día}/{PAT} se publica con v: 2 y las reglas validan hasChild(mapa) || v >= 2: un Tablero anterior a 1.40.1 ya no puede pisar lo del visor.

- 1.40.3: Visor externo con pestañas Tablero y Ver en mapa (#tablero / #mapa). El mapa es uno solo con todos sus camiones y el panel de la pestaña del Tablero (filtro, mostrar/ocultar, encuadrar, recorrido en línea recta, camión en vivo, referencias); preferencias en localStorage ldVisorMapa.

- 1.41.0: Visor externo con pestaña Control de pagos (#pagos): selector de día, buscador, KPIs, detalle por camión, ver comprobante e imprimir planilla de caja (mismo código que el Tablero, solo lectura). Lee directo dias/D/{rutas,visitas,sesiones,pagos}/PAT y comprobantes/ID de sus camiones (reglas por camiones[$pat] y data.pat del comprobante). Descuentos aprobados por cliente: el Tablero los publica en descVisor/{día}/{PAT} junto con tablero/.

- 1.41.1: App: "Corregir monto de transferencia" en la ficha (último pago transferencia/mixto). Lee el último registro de dias/D/pagos/PAT (o el guardado en el celular, loc.reg) y agrega uno nuevo igual con los montos corregidos, transferido recalculado y correccion {antes, tPago, nota} (mismos comprobantes). Tablero y visor: el anterior figura "monto corregido después" y el nuevo "✎ monto corregido por el chofer"; la planilla de caja lo anota en Observaciones.

- 1.41.2: Ruta óptima: hora habitual con más peso (PEN_MIN_HABITUAL 1 por minuto, TOL_HABITUAL 25 min; antes 0,35 y 30).

- 1.41.3: Consultas equipo comercial: debajo de la patente va el chofer (el de la sesión de la app; si no abrió, el de Chess).

- 1.41.4: App: monto estimado del descuento (estimarDescuento, mismo cálculo que el Tablero) en el formulario y en la lista de pedidos, solo desde las 17:00 (sábados desde las 13:00, hora del celular), con aviso de que es una referencia y el monto final lo define el modulador.

- 1.42.0: Bultos entregados sobre ruteados. choferes.js calcBultosDia (facturas sin NC; entregado todo, parcial las facturas entregadas o todo si no las marcó). Tablero, bloque Avance: "Bultos entregados X% n de m" (LTChoferes.bultosHoy). Histórico: bloque con gráfico por día y KPIs; viaja en avisosDias (out[d].bultos, también lee dias/D/visitas; la caché ldAvisosDia se recalcula si no tiene bultos).

- 1.42.1: Bloque Avance: los bultos entregados van como segundo dato grande con su barra (dato-bu / medidor-bu), debajo del avance de clientes.
- v1.42.2: planilla de caja (imprimir) lista todos los clientes; los no entregados figuran con estado "Pendiente" (o su estado de visita) y sin pago.
- v1.43.0: pendientes de días anteriores unificados en la ruta del camión (store dias/HOY/pendientes/{PAT}, cliente con pend=día origen, cartel por cliente). Descartar por cliente desde la pestaña Tablero (pendientes/{PAT}/descartados). Migra las -PEND de hoy sin visitas. Regla nueva: dias/$dia/pendientes/$pat write modulador.
- v1.43.1: rutas con marca v:2 (RUTA_V). Regla rutas/$pat: escribir exige v>=2 (salvo rutas sin v de días <= 2026-12-15) y borrar exige borrar:true antes (borrarRuta). Versiones viejas no pueden pisar ni borrar rutas.
- v1.43.2: traída de pendientes ya no reescribe el nodo (patch de clientes/orígenes, nunca toca descartados); no vuelve a traer orígenes ya anotados en pendientes/{PAT}/origenes; republicar una ruta conserva arrastrada.
- v1.43.3: antes de publicar rutas (alLeerChess→frescos) y en unirPend se releen rutas/pendientes de Firebase. lt-firebase escuchar: vigía de keep-alive (75 s sin eventos → reabre el stream).
- v1.43.4: botón 'Desarmar recarga' en el detalle de la ruta -REC (pestaña Tablero): devuelve los clientes a su ruta de origen (desde) y borra la recarga; no deja si hay visitas cargadas.
- v1.43.5: conPend no suma pendientes cuyo cliente hoy viene en la planilla de Chess de cualquier camión (codsChess).
- v1.43.6: montos (app leerPesos y Tablero leerMonto): último separador . , ; con 1-2 dígitos = centavos; el resto miles (31.453.14 → 31453,14).
- v1.44.0: orden fijado por el modulador (dias/$dia/ordenManual/{PAT}/{cod}={pos: n.º de entrega del día}). Tablero: botón Mover/Cambiar orden junto a 'N.º en ruta óptima' (prompt; vacío = quitar), se aplica al instante (conOrdenFijo). App: escucha ordenManual, recalcula la óptima con P.f (optimo.js fijar + penalidad 1e6) y avisa al chofer. Regla nueva ordenManual.
- v1.44.1: lectura de Chess filtra por fecentrepla (fecha de entrega de la planilla) en vez de fecentrecbt: los pendientes reasignados a una planilla de hoy ahora entran.
- v1.44.2: se revierte el filtro por fecentrepla de la 1.44.1 (dejaba afuera planillas armadas días antes con entrega hoy). Vuelve a filtrar por fecentrecbt.
- v1.44.3: Chess entra si fecentrecbt O fecentrepla es hoy. Recarga: sección 'Pendientes de otras patentes' (pasa pendientes de LOG035/039/041 u otras a la recarga de otro camión; desde = patente de origen); conPend excluye clientes en cualquier recarga (clientesEnRecarga).
- v1.44.4: filtro Chess: entra si fecentrecbt = hoy, o si fecentrepla (día de armado de la planilla) = hoy y fecentrecbt < hoy (pendiente reasignado). Facturas futuras nunca. Verificado con el reporte real del 24/12: solo suma 332898 en OHD015.
- v1.45.0: clic derecho sobre un cliente (detalle de ruta, pestaña Tablero, modulador, hoy): Entregado / No se entregó (motivos de la app) / Quitar marca. Escribe visitas/{PAT}/{cod} con porTablero = nombre del modulador.
- v1.46.0: historial ncCli/{cod}/{dia}_{pat} (o {dia}_m_{id} manual). App: lo escribe al cargar una no concretada y lo muestra en la ficha ('Últimas visitas no concretadas', 3 últimas). Tablero: syncNcCli (respuestas/manuales del día) y backfillNcCli (60 días, una vez por PC). Regla nueva ncCli.
- v1.46.1: 'Últimas visitas no concretadas' (ncCli, días anteriores, 3 últimas) también en Consultas equipo comercial (Tablero, LTChoferes.ncHist con caché) y en la app de vendedores.
- v1.47.0: foto opcional en Visita no concretada (app): comprobantes/{id} con uso:'nc', rec.foto={id,tipo,kb}. Tablero: Ver foto en No concretadas, Consultas y Reporte de modulación (LTChoferes.verComprobante). Se borra a los 14 días como los comprobantes.
- v1.48.0: app del modulador (/modulador/, mod.js): Descuentos (con monto calculado), No concretadas (re-visita/no volver/gestión, chat, foto), Camiones (avance y clientes). Avisos: el celular se suscribe en pushMod/{uid}/{id}; el Tablero con extensión (revisarAvisosMod) avisa descuentos y NC nuevas (marca en dias/{día}/pushModEnv/{clave}). Tablero: pestaña 'Links apps complementarias' (#links). Reglas nuevas: pushMod, dias/$dia/pushModEnv.
- v1.48.1: comodatos: se suman 'Barril 20 lts' y 'Barril 50 lts' (ARTS_COMODATO en app.js).
