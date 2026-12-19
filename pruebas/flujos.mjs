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
check(e.enviados.length === 1 && e.enviados[0].t === 'firma' && e.enviados[0].c === C && e.enviados[0].f === esperada, 'abrir: firma HMAC correcta enviada');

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

console.log(fallas ? `\n${fallas} FALLAS` : '\nTODO OK');
process.exit(fallas ? 1 : 0);
