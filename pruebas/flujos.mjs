// Pruebas de los flujos de la Mini App con un Telegram simulado.
// El simulador rechaza cualquier pedido de biometría que no nazca de un toque,
// igual que Telegram. Correr con: node pruebas/flujos.mjs

import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
const fuente = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const espera = () => new Promise((r) => setTimeout(r, 20));
let fallas = 0;
const check = (c, n) => { console.log((c ? 'ok   ' : 'FALLA ') + n); if (!c) fallas++; };

function entorno({ query, granted = false, requested = false, tokenGuardado = null, faceOk = true }) {
  const els = { estado: { textContent: '', className: '' }, accion: { textContent: '', hidden: true, disabled: false, onclick: null } };
  let enClic = false;
  const enviados = [];
  const bio = {
    isInited: false, isBiometricAvailable: true, isAccessGranted: granted, isAccessRequested: requested,
    get isBiometricTokenSaved() { return token !== null; },
    init(cb) { this.isInited = true; setTimeout(cb, 1); },
    requestAccess(p, cb) {
      if (!enClic) { setTimeout(() => cb(false), 1); return; }  // Telegram exige un toque
      this.isAccessRequested = true; this.isAccessGranted = true; setTimeout(() => cb(true), 1);
    },
    authenticate(p, cb) {
      if (!enClic || !this.isAccessGranted) { setTimeout(() => cb(false), 1); return; }
      setTimeout(() => cb(faceOk, faceOk ? token : undefined), 1);
    },
    updateBiometricToken(t, cb) { token = t; setTimeout(() => cb(true), 1); },
    openSettings() { abiertosAjustes++; },
  };
  let token = tokenGuardado, abiertosAjustes = 0;
  const tg = { BiometricManager: bio, ready() {}, expand() {}, isVersionAtLeast: () => true, sendData: (d) => enviados.push(JSON.parse(d)) };
  const document = { getElementById: (id) => els[id] };
  const window = { Telegram: { WebApp: tg }, location: { search: query } };
  new Function('window', 'document', 'crypto', 'TextEncoder', 'URLSearchParams', fuente)(window, document, globalThis.crypto, TextEncoder, URLSearchParams);
  return {
    els, enviados, get token() { return token; }, get ajustes() { return abiertosAjustes; },
    async tocar() { enClic = true; els.accion.onclick(); enClic = false; await espera(); },
  };
}

const aHexNode = (bytes) => Buffer.from(bytes).toString('hex');
const C = '0123456789abcdef0123456789abcdef';
const N = 'fedcba9876543210fedcba9876543210';

// 1. Registro desde cero
let e = entorno({ query: `?m=registrar&n=${N}` });
await espera();
check(!e.els.accion.hidden && e.els.accion.textContent === 'Permitir Face ID', 'registro: primero pide permiso con un botón');
await e.tocar();
check(e.els.accion.textContent === 'Crear llave con Face ID', 'registro: con permiso ofrece crear la llave');
await e.tocar();
check(e.els.accion.textContent === 'Confirmar con Face ID' && /^[0-9a-f]{64}$/.test(e.token), 'registro: guarda una llave de 32 bytes y pide confirmar');
await e.tocar();
check(e.enviados.length === 1 && e.enviados[0].t === 'reg' && e.enviados[0].n === N && e.enviados[0].k === e.token, 'registro: envía nonce y llave al guardia');
const llave = e.token;

// 2. Apertura con permiso y llave
e = entorno({ query: `?m=abrir&c=${C}`, granted: true, requested: true, tokenGuardado: llave });
await espera();
check(e.els.accion.textContent === 'Aprobar con Face ID' && e.enviados.length === 0, 'abrir: no hace nada hasta el toque');
await e.tocar(); await espera();
const esperada = createHmac('sha256', Buffer.from(llave, 'hex')).update('umbral-abrir:' + C).digest('hex');
check(e.enviados.length === 1 && e.enviados[0].t === 'firma' && e.enviados[0].a === 'abrir' && e.enviados[0].c === C && e.enviados[0].f === esperada, 'abrir: firma HMAC correcta enviada, con la acción');

// 3. P13: Face ID cancelado
e = entorno({ query: `?m=abrir&c=${C}`, granted: true, requested: true, tokenGuardado: llave, faceOk: false });
await espera(); await e.tocar(); await espera();
check(e.enviados.length === 0 && e.els.accion.textContent === 'Reintentar con Face ID', 'P13: cancelar Face ID no envía nada y permite reintentar');

// 4. Permiso negado antes
e = entorno({ query: `?m=abrir&c=${C}`, granted: false, requested: true, tokenGuardado: llave });
await espera();
check(e.els.accion.textContent === 'Abrir ajustes de Face ID', 'permiso negado: ofrece abrir los ajustes');
await e.tocar();
check(e.ajustes === 1 && e.enviados.length === 0, 'permiso negado: abre ajustes y no envía nada');

// 5. Enlaces inválidos
e = entorno({ query: '?m=abrir&c=XYZ', granted: true, tokenGuardado: llave });
await espera();
check(e.els.accion.hidden && /inválido/.test(e.els.estado.textContent), 'desafío inválido: no ofrece botón');
e = entorno({ query: `?m=abrir&c=${C}`, granted: true });
await espera();
check(e.els.accion.hidden && /no tiene llave/.test(e.els.estado.textContent), 'sin llave guardada: avisa y no ofrece botón');

// 6. Bloque 4: cerrar firma con su propio contexto
const hmac = (k, m) => createHmac('sha256', Buffer.from(k, 'hex')).update(m).digest('hex');
e = entorno({ query: `?m=cerrar&c=${C}`, granted: true, requested: true, tokenGuardado: llave });
await espera();
check(e.els.accion.textContent === 'Cerrar con Face ID' && e.enviados.length === 0, 'cerrar: espera el toque');
await e.tocar(); await espera();
check(e.enviados.length === 1 && e.enviados[0].a === 'cerrar' && e.enviados[0].f === hmac(llave, 'umbral-cerrar:' + C) &&
      e.enviados[0].f !== esperada, 'cerrar: firma distinta de la de abrir para el mismo desafío');

// 7. Apagar: doble confirmación, la segunda con Face ID
e = entorno({ query: `?m=apagar&c=${C}`, granted: true, requested: true, tokenGuardado: llave });
await espera();
check(e.els.accion.textContent === 'Apagar el PC' && /apagar el PC/.test(e.els.estado.textContent), 'apagar: primero un botón que no firma');
await e.tocar();
check(e.els.accion.textContent === 'Sí, apagar con Face ID' && e.enviados.length === 0, 'apagar: el primer toque no envía nada');
await e.tocar(); await espera();
check(e.enviados.length === 1 && e.enviados[0].a === 'apagar' && e.enviados[0].f === hmac(llave, 'umbral-apagar:' + C), 'apagar: segundo toque y Face ID envían la firma');

// 8. Apagar sin permiso previo: confirmar, permitir y aprobar
e = entorno({ query: `?m=apagar&c=${C}`, tokenGuardado: llave });
await espera(); await e.tocar();
check(e.els.accion.textContent === 'Permitir Face ID', 'apagar sin permiso: pide permiso tras la primera confirmación');
await e.tocar();
check(e.els.accion.textContent === 'Sí, apagar con Face ID' && e.enviados.length === 0, 'apagar sin permiso: con permiso vuelve a pedir la confirmación');

// 9. Vector compartido con el guardia (C) y el agente (Python)
const LLAVE_VECTOR = aHexNode(Array.from({ length: 32 }, (_, i) => i));
const DESAFIO_VECTOR = '00112233445566778899aabbccddeeff';
e = entorno({ query: `?m=apagar&c=${DESAFIO_VECTOR}`, granted: true, requested: true, tokenGuardado: LLAVE_VECTOR });
await espera(); await e.tocar(); await e.tocar(); await espera();
check(e.enviados[0]?.f === '7306e59e40c200c13e91aa94d877a980b6215161dfc2589076b960b42e11e139',
      'vector de firma: JS calza con C y Python');

// 10. Modo desconocido
e = entorno({ query: `?m=borrar&c=${C}`, granted: true, tokenGuardado: llave });
await espera();
check(e.els.accion.hidden && /botón del guardia/.test(e.els.estado.textContent), 'modo desconocido: no ofrece nada');

console.log(fallas ? `\n${fallas} FALLAS` : '\nTODO OK');
process.exit(fallas ? 1 : 0);
