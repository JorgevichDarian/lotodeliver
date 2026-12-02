/* Notificaciones web (Web Push) sin servidor: cifrado del mensaje (RFC 8291, aes128gcm) y firma VAPID
   (RFC 8292) con WebCrypto. El envío en sí lo hace la extensión (bg.js), que puede llamar a los servicios
   de notificaciones del navegador sin las restricciones de una página web.
   Uso: LTWebPush.claves() genera el par VAPID; LTWebPush.armar(sub, payload, vapid) devuelve
   { endpoint, headers, body (base64) } listo para mandar. */
(function (raiz) {
  'use strict';
  var subtle = (raiz.crypto || {}).subtle;
  var te = new TextEncoder();

  function b64u(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function deB64u(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function b64(buf) { var b = new Uint8Array(buf), s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
  function unir() {
    var n = 0, i; for (i = 0; i < arguments.length; i++) n += arguments[i].length;
    var out = new Uint8Array(n), p = 0;
    for (i = 0; i < arguments.length; i++) { out.set(arguments[i], p); p += arguments[i].length; }
    return out;
  }
  function hkdf(salt, ikm, info, largo) {
    return subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']).then(function (k) {
      return subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt, info: info }, k, largo * 8);
    }).then(function (b) { return new Uint8Array(b); });
  }
  function jwkPrivada(d, pubRaw) {
    return { kty: 'EC', crv: 'P-256', d: d, x: b64u(pubRaw.slice(1, 33)), y: b64u(pubRaw.slice(33, 65)), ext: true };
  }

  // Par de claves VAPID: { publica: base64url (65 bytes sin comprimir), privada: JWK }.
  function claves() {
    return subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']).then(function (k) {
      return Promise.all([subtle.exportKey('raw', k.publicKey), subtle.exportKey('jwk', k.privateKey)]);
    }).then(function (r) { return { publica: b64u(r[0]), privada: r[1] }; });
  }

  // Firma VAPID: JWT ES256 para el origen del servicio de notificaciones.
  function vapid(endpoint, v) {
    var aud = new URL(endpoint).origin;
    var cab = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    var cuerpo = b64u(te.encode(JSON.stringify({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: v.sub || 'https://jorgevichdarian.github.io/lotodeliver/' })));
    var jwk = Object.assign({}, v.privada); delete jwk.key_ops; jwk.ext = true;
    return subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']).then(function (k) {
      return subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, te.encode(cab + '.' + cuerpo));
    }).then(function (firma) { return 'vapid t=' + cab + '.' + cuerpo + '.' + b64u(firma) + ', k=' + v.publica; });
  }

  // Cifra el contenido para una suscripción (aes128gcm). opciones de prueba: { asPrivada, asPublica, salt }.
  function cifrar(texto, p256dh, auth, prueba) {
    var uaPub = deB64u(p256dh), secreto = deB64u(auth), salt, asPub, asPriv;
    var claveEf = prueba && prueba.asPrivada
      ? (asPub = deB64u(prueba.asPublica), subtle.importKey('jwk', jwkPrivada(prueba.asPrivada, asPub), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']).then(function (k) { asPriv = k; }))
      : subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']).then(function (k) {
        asPriv = k.privateKey;
        return subtle.exportKey('raw', k.publicKey).then(function (r) { asPub = new Uint8Array(r); });
      });
    salt = prueba && prueba.salt ? deB64u(prueba.salt) : raiz.crypto.getRandomValues(new Uint8Array(16));
    return claveEf.then(function () {
      return subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    }).then(function (uaKey) {
      return subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPriv, 256);
    }).then(function (ecdh) {
      var info = unir(te.encode('WebPush: info'), new Uint8Array([0]), uaPub, asPub);
      return hkdf(secreto, new Uint8Array(ecdh), info, 32);
    }).then(function (ikm) {
      return Promise.all([
        hkdf(salt, ikm, unir(te.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])), 16),
        hkdf(salt, ikm, unir(te.encode('Content-Encoding: nonce'), new Uint8Array([0])), 12),
      ]);
    }).then(function (r) {
      return subtle.importKey('raw', r[0], 'AES-GCM', false, ['encrypt']).then(function (k) {
        return subtle.encrypt({ name: 'AES-GCM', iv: r[1] }, k, unir(te.encode(texto), new Uint8Array([2])));
      });
    }).then(function (cifrado) {
      var rs = new Uint8Array([0, 0, 16, 0]); // 4096
      return unir(salt, rs, new Uint8Array([asPub.length]), asPub, new Uint8Array(cifrado));
    });
  }

  // Todo junto: lo que hay que mandar al servicio de notificaciones.
  function armar(sub, payload, v) {
    var texto = typeof payload === 'string' ? payload : JSON.stringify(payload);
    return Promise.all([cifrar(texto, sub.keys.p256dh, sub.keys.auth), vapid(sub.endpoint, v)]).then(function (r) {
      return {
        endpoint: sub.endpoint,
        headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '43200', Urgency: 'high', Authorization: r[1] },
        body: b64(r[0]),
      };
    });
  }

  raiz.LTWebPush = { claves: claves, armar: armar, cifrar: cifrar, vapid: vapid, b64u: b64u, deB64u: deB64u };
  if (typeof module !== 'undefined') module.exports = raiz.LTWebPush;
})(typeof self !== 'undefined' ? self : globalThis);
