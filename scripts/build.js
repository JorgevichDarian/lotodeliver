// Arma la carpeta docs/ (lo que publica GitHub Pages) a partir de extension/ y scripts/.
// Uso: node scripts/build.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const raiz = path.join(__dirname, '..');
const ext = path.join(raiz, 'extension');
const docs = path.join(raiz, 'docs');
fs.mkdirSync(docs, { recursive: true });

// El reporte publicado es el mismo que trae la extensión.
fs.copyFileSync(path.join(ext, 'reporte.html'), path.join(docs, 'index.html'));
fs.copyFileSync(path.join(ext, 'reporte.js'), path.join(docs, 'reporte.js'));
fs.copyFileSync(path.join(ext, 'mapa.js'), path.join(docs, 'mapa.js'));
for (const f of ['choferes.js', 'webpush.js', 'lt-firebase.js', 'firebase-config.js']) fs.copyFileSync(path.join(ext, f), path.join(docs, f));
fs.mkdirSync(path.join(docs, 'vendor', 'leaflet'), { recursive: true });
for (const f of ['leaflet.js', 'leaflet.css', 'LICENSE']) fs.copyFileSync(path.join(ext, 'vendor', 'leaflet', f), path.join(docs, 'vendor', 'leaflet', f));
fs.copyFileSync(path.join(ext, 'reporte.css'), path.join(docs, 'reporte.css'));
fs.copyFileSync(path.join(ext, 'icono128.png'), path.join(docs, 'icono.png'));
fs.copyFileSync(path.join(ext, 'logo-lt.png'), path.join(docs, 'logo-lt.png'));
fs.copyFileSync(path.join(__dirname, 'guia.html'), path.join(docs, 'guia.html'));

// Ícono de la pestaña en la versión publicada.
const idx = path.join(docs, 'index.html');
// Cada archivo lleva la versión en la dirección (?v=…), así el navegador no usa una copia vieja
// guardada en caché (GitHub Pages deja guardar los archivos hasta 10 minutos).
const version = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8')).version;
fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8')
  .replace('</title>', '</title>\n<link rel="icon" href="icono.png">')
  .replace(/(src|href)="((?:vendor\/leaflet\/)?[\w-]+\.(?:js|css))"/g, '$1="$2?v=' + version + '"'));

// Seguimiento público del pedido (docs/seguimiento): la página que recibe el cliente por WhatsApp.
fs.mkdirSync(path.join(docs, 'seguimiento'), { recursive: true });
for (const f of fs.readdirSync(path.join(__dirname, '..', 'seguimiento'))) fs.copyFileSync(path.join(__dirname, '..', 'seguimiento', f), path.join(docs, 'seguimiento', f));

// App de choferes (docs/app): mismos archivos compartidos (Firebase, Leaflet) desde la carpeta de arriba.
const appSrc = path.join(__dirname, '..', 'app'), appDst = path.join(docs, 'app');
fs.mkdirSync(appDst, { recursive: true });
for (const f of fs.readdirSync(appSrc)) fs.copyFileSync(path.join(appSrc, f), path.join(appDst, f));
// Versión de la app: la de la extensión + un resumen del contenido, para que cada cambio de la app
// cambie las direcciones de sus archivos y el celular no use una copia vieja.
const appVer = version + '.' + require('crypto').createHash('sha1').update(['app.js', 'optimo.js', 'app.css'].map((f) => fs.readFileSync(path.join(appSrc, f), 'utf8')).join('|')).digest('hex').slice(0, 6);
fs.writeFileSync(path.join(appDst, 'index.html'), fs.readFileSync(path.join(appDst, 'index.html'), 'utf8')
  .replace(/(src|href)="((?:\.\.\/)?(?:vendor\/leaflet\/)?[\w-]+\.(?:js|css))"/g, '$1="$2?v=' + appVer + '"'));
fs.writeFileSync(path.join(appDst, 'version.json'), JSON.stringify({ v: appVer }) + '\n');
fs.writeFileSync(path.join(appDst, 'sw.js'), fs.readFileSync(path.join(appDst, 'sw.js'), 'utf8').replace("'choferes-lt-v1'", "'choferes-lt-" + appVer + "'"));

// App de vendedores (docs/vendedores): usa los archivos compartidos y la base de estilos de la app de choferes.
const venSrc = path.join(__dirname, '..', 'vendedores'), venDst = path.join(docs, 'vendedores');
fs.mkdirSync(venDst, { recursive: true });
for (const f of fs.readdirSync(venSrc)) fs.copyFileSync(path.join(venSrc, f), path.join(venDst, f));
const venVer = version + '.' + require('crypto').createHash('sha1').update(['vend.js', 'vend.css'].map((f) => fs.readFileSync(path.join(venSrc, f), 'utf8')).concat([fs.readFileSync(path.join(appSrc, 'app.css'), 'utf8')]).join('|')).digest('hex').slice(0, 6);
fs.writeFileSync(path.join(venDst, 'index.html'), fs.readFileSync(path.join(venDst, 'index.html'), 'utf8')
  .replace(/(src|href)="((?:\.\.\/)?(?:app\/)?[\w-]+\.(?:js|css))"/g, '$1="$2?v=' + venVer + '"'));
fs.writeFileSync(path.join(venDst, 'version.json'), JSON.stringify({ v: venVer }) + '\n');
fs.writeFileSync(path.join(venDst, 'sw.js'), fs.readFileSync(path.join(venDst, 'sw.js'), 'utf8').replace("'vendedores-lt-v1'", "'vendedores-lt-" + venVer + "'"));

// App del modulador (docs/modulador): misma base que la de vendedores.
const modSrc = path.join(__dirname, '..', 'modulador'), modDst = path.join(docs, 'modulador');
fs.mkdirSync(modDst, { recursive: true });
for (const f of fs.readdirSync(modSrc)) fs.copyFileSync(path.join(modSrc, f), path.join(modDst, f));
const modVer = version + '.' + require('crypto').createHash('sha1').update(['mod.js', 'mod.css', 'sw.js'].map((f) => fs.readFileSync(path.join(modSrc, f), 'utf8')).concat([fs.readFileSync(path.join(appSrc, 'app.css'), 'utf8')]).join('|')).digest('hex').slice(0, 6);
fs.writeFileSync(path.join(modDst, 'index.html'), fs.readFileSync(path.join(modDst, 'index.html'), 'utf8')
  .replace(/(src|href)="((?:\.\.\/)?(?:app\/)?[\w-]+\.(?:js|css))"/g, '$1="$2?v=' + modVer + '"'));
fs.writeFileSync(path.join(modDst, 'version.json'), JSON.stringify({ v: modVer }) + '\n');
fs.writeFileSync(path.join(modDst, 'sw.js'), fs.readFileSync(path.join(modDst, 'sw.js'), 'utf8').replace("'modulador-lt-v1'", "'modulador-lt-" + modVer + "'"));

// Visor de reparto para usuarios externos (docs/visor).
const visSrc = path.join(__dirname, '..', 'visor'), visDst = path.join(docs, 'visor');
fs.mkdirSync(visDst, { recursive: true });
for (const f of fs.readdirSync(visSrc)) fs.copyFileSync(path.join(visSrc, f), path.join(visDst, f));
const visVer = version + '.' + require('crypto').createHash('sha1').update(['visor.js', 'visor.css'].map((f) => fs.readFileSync(path.join(visSrc, f), 'utf8')).join('|')).digest('hex').slice(0, 6);
fs.writeFileSync(path.join(visDst, 'index.html'), fs.readFileSync(path.join(visDst, 'index.html'), 'utf8')
  .replace(/(src|href)="((?:\.\.\/)?(?:app\/|vendor\/leaflet\/)?[\w-]+\.(?:js|css))"/g, '$1="$2?v=' + visVer + '"'));

// Zip de la extensión para descargar desde la guía.
const zip = path.join(docs, 'lotodeliver-extension.zip');
if (fs.existsSync(zip)) fs.unlinkSync(zip);
execFileSync('zip', ['-qrX', zip, '.'], { cwd: ext });
console.log('docs/ listo');
