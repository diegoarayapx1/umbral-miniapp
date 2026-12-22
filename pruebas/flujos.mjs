// Pruebas de los flujos de la Mini App con un Telegram simulado.
// El simulador rechaza cualquier pedido de biometría que no nazca de un toque,
// igual que Telegram. Correr con: node pruebas/flujos.mjs

import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
const fuente = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const pagina = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const espera = () => new Promise((r) => setTimeout(r, 20));
let fallas = 0;
const check = (c, n) => { console.log((c ? 'ok   ' : 'FALLA ') + n); if (!c) fallas++; };

// Un elemento con lo justo del DOM que usa la página.
function elemento() {
  return {
    textContent: '', className: '', hidden: false, disabled: false, onclick: null, value: '', checked: false,
    children: [], padre: null, atributos: {},
    append(...hijos) { for (const h of hijos) { h.padre = this; this.children.push(h); } },
    remove() { this.padre.children.splice(this.padre.children.indexOf(this), 1); },
    setAttribute(nombre, valor) { this.atributos[nombre] = valor; },
    scrollIntoView() {},
  };
}

function entorno({ query, granted = false, requested = false, tokenGuardado = null, faceOk = true }) {
  // Los elementos salen de index.html: si falta un id, la prueba falla.
  const els = Object.fromEntries([...pagina.matchAll(/<\w+[^>]*\bid="([^"]+)"[^>]*>/g)].map(([etiqueta, id]) =>
    [id, Object.assign(elemento(), { hidden: /\shidden[\s>]/.test(etiqueta) })]));
  let enClic = false;
  const enviados = [], razones = [];
  const bio = {
    isInited: false, isBiometricAvailable: true, isAccessGranted: granted, isAccessRequested: requested,
    get isBiometricTokenSaved() { return token !== null; },
    init(cb) { this.isInited = true; setTimeout(cb, 1); },
    requestAccess(p, cb) {
      razones.push(p.reason);
      if (!enClic) { setTimeout(() => cb(false), 1); return; }  // Telegram exige un toque
      this.isAccessRequested = true; this.isAccessGranted = true; setTimeout(() => cb(true), 1);
    },
    authenticate(p, cb) {
      razones.push(p.reason);
      if (!enClic || !this.isAccessGranted) { setTimeout(() => cb(false), 1); return; }
      setTimeout(() => cb(faceOk, faceOk ? token : undefined), 1);
    },
    updateBiometricToken(t, cb) { token = t; setTimeout(() => cb(true), 1); },
    openSettings() { abiertosAjustes++; },
  };
  let token = tokenGuardado, abiertosAjustes = 0;
  const tg = { BiometricManager: bio, ready() {}, expand() {}, isVersionAtLeast: () => true, sendData: (d) => enviados.push(JSON.parse(d)) };
  const document = { getElementById: (id) => els[id], createElement: elemento };
  const window = { Telegram: { WebApp: tg }, location: { search: query } };
  new Function('window', 'document', 'crypto', 'TextEncoder', 'URLSearchParams', fuente)(window, document, globalThis.crypto, TextEncoder, URLSearchParams);
  return {
    els, enviados, razones, get token() { return token; }, get ajustes() { return abiertosAjustes; },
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
check(e.els.titulo.textContent === 'Umbral' && e.razones.length === 2 && e.razones.every((r) => /Umbral/.test(r)),
      'registro: sin b, habla del bot de Umbral');

// El mismo registro desde el bot de nvrminds: otra llave y otros textos
e = entorno({ query: `?m=registrar&n=${N}&b=nvrminds` });
await espera();
check(e.els.titulo.textContent === 'nvrminds' && e.els.estado.textContent === 'Vas a crear la llave de nvrminds, guardada bajo Face ID.',
      'registro en nvrminds: dice de qué bot es');
await e.tocar(); await e.tocar(); await e.tocar();
check(e.enviados[0]?.t === 'reg' && e.enviados[0].k === e.token && e.token !== llave && e.razones.every((r) => /nvrminds/.test(r) && !/Umbral/.test(r)),
      'registro en nvrminds: crea su propia llave y Face ID también lo nombra');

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
const VECTOR_PROGRAMAR = 'a8596148c3f1260d0d82bc09fc0eebd6f3e5c67464f5b65d4c4ca5b832fc9ea2';
e = entorno({ query: `?m=apagar&c=${DESAFIO_VECTOR}`, granted: true, requested: true, tokenGuardado: LLAVE_VECTOR });
await espera(); await e.tocar(); await e.tocar(); await espera();
check(e.enviados[0]?.f === '7306e59e40c200c13e91aa94d877a980b6215161dfc2589076b960b42e11e139',
      'vector de firma: JS calza con C y Python');

// 10. Acciones de nvrminds y del PC: cada una firma con su propio contexto
for (const [accion, boton] of [['prender', 'Prender con Face ID'], ['ia', 'Abrir con Face ID'],
  ['desbloquear', 'Desbloquear con Face ID'], ['silenciar', 'Silenciar con Face ID']]) {
  e = entorno({ query: `?m=${accion}&c=${C}`, granted: true, requested: true, tokenGuardado: llave });
  await espera();
  const antes = e.els.accion.textContent;
  await e.tocar(); await espera();
  check(antes === boton && e.enviados.length === 1 && e.enviados[0].a === accion && !('p' in e.enviados[0]) &&
        e.enviados[0].f === hmac(llave, `umbral-${accion}:${C}`) && e.els.programa.hidden,
        `${accion}: un toque, Face ID y su propia firma`);
}
check(e.els.titulo.textContent === 'Umbral', 'título: Umbral');
e = entorno({ query: `?m=prender&c=${C}&b=nvrminds`, granted: true, requested: true, tokenGuardado: llave });
await espera(); await e.tocar(); await espera();
check(e.els.titulo.textContent === 'nvrminds' && e.enviados[0]?.f === hmac(llave, `umbral-prender:${C}`),
      'prender desde nvrminds: cambia el título, no la firma');
e = entorno({ query: `?m=ia&c=${C}&b=otro`, granted: true, requested: true });
await espera();
check(e.els.titulo.textContent === 'Umbral' && /llave para Umbral/.test(e.els.estado.textContent), 'un bot desconocido se trata como Umbral');

e = entorno({ query: `?m=olvidar&c=${C}&b=nvrminds`, granted: true, requested: true, tokenGuardado: llave });
await espera();
check(e.els.titulo.textContent === 'nvrminds' && e.els.accion.textContent === 'Borrar la memoria', 'olvidar: primero un botón que no firma');
await e.tocar();
check(e.enviados.length === 0 && e.els.accion.textContent === 'Sí, borrar con Face ID', 'olvidar: el primer toque no envía nada');
await e.tocar(); await espera();
check(e.enviados.length === 1 && e.enviados[0].f === hmac(llave, `umbral-olvidar:${C}`), 'olvidar: segundo toque y Face ID envían la firma');

// Enviar un archivo: su número va dentro de la firma
e = entorno({ query: `?m=enviar&c=${C}&p=0a1b2c3d&b=nvrminds`, granted: true, requested: true, tokenGuardado: llave });
await espera();
check(e.els.accion.textContent === 'Mandar con Face ID' && e.els.programa.hidden && e.enviados.length === 0, 'enviar: espera el toque');
await e.tocar(); await espera();
check(e.enviados.length === 1 && e.enviados[0].p === '0a1b2c3d' && e.enviados[0].f === hmac(llave, `umbral-enviar:${C}:0a1b2c3d`),
      'enviar: firma ese archivo y no otro');
for (const p of ['', '&p=', '&p=../../x', '&p=0a1b2c3d4']) {
  e = entorno({ query: `?m=enviar&c=${C}${p}`, granted: true, requested: true, tokenGuardado: llave });
  await espera();
  check(e.els.accion.hidden && /pide el archivo de nuevo/.test(e.els.estado.textContent), `enviar con un archivo inválido (${p || 'sin p'}): no ofrece botón`);
}

// 11. Programar: el horario va dentro de la firma
const programar = (p) => entorno({ query: `?m=programar&c=${C}&p=${p}`, granted: true, requested: true, tokenGuardado: llave });
const campos = (x) => x.els.horas.children.map((fila) => fila.children[0].value);
e = programar('1;31;00:54,20:54;45');
await espera();
check(!e.els.programa.hidden && e.els.activa.checked && e.els.tope.value === '45' && campos(e).join() === '00:54,20:54' &&
      e.els.dias.children.map((d) => (d.children[0].checked ? 1 : 0)).join('') === '1111100', 'programar: muestra el horario actual');
e.els.agregar.onclick();
e.els.horas.children[2].children[0].value = '12:30';
e.els.horas.children[0].children[1].onclick();            // quita la primera
e.els.dias.children[6].children[0].checked = true;        // agrega el domingo
e.els.tope.value = '60';
await e.tocar(); await espera();
check(e.enviados.length === 1 && e.enviados[0].p === '1;95;12:30,20:54;60' &&
      e.enviados[0].f === hmac(llave, `umbral-programar:${C}:1;95;12:30,20:54;60`), 'programar: firma lo que está en pantalla, con las horas en orden');

for (const [nombre, cambio, aviso] of [
  ['sin horas', (x) => x.els.horas.children[0].children[1].onclick(), /al menos una hora/],
  ['hora vacía', (x) => { x.els.horas.children[0].children[0].value = ''; }, /al menos una hora/],
  ['sin días', (x) => x.els.dias.children.forEach((d) => { d.children[0].checked = false; }), /al menos un día/],
  ['tope muy alto', (x) => { x.els.tope.value = '500'; }, /de 5 a 180/],
  ['tope vacío', (x) => { x.els.tope.value = ''; }, /de 5 a 180/],
]) {
  e = programar('1;127;08:00;45');
  await espera(); cambio(e); await e.tocar(); await espera();
  check(e.enviados.length === 0 && aviso.test(e.els.estado.textContent) && !e.els.accion.disabled, `programar, ${nombre}: lo dice y no envía nada`);
}
e = programar('0;127;;45');                               // un guardia recién flasheado
await espera();
check(campos(e).join() === '' && e.els.horas.children.length === 1 && !e.els.activa.checked, 'programar: sin horario ofrece una hora vacía');
for (let i = 0; i < 5; i++) e.els.agregar.onclick();
check(e.els.horas.children.length === 6 && e.els.agregar.hidden, 'programar: seis horas como máximo');
['08:00', '08:00', '23:59', '00:00', '7:00', '25:00'].forEach((h, i) => { e.els.horas.children[i].children[0].value = h; });
e.els.activa.checked = true;
await e.tocar(); await espera();
check(e.enviados[0]?.p === '1;127;00:00,08:00,23:59;45', 'programar: descarta repetidas y mal escritas');
e = programar('<script>');
await espera();
check(e.els.horas.children.length === 1 && e.els.tope.value === '45', 'programar: un horario ilegible no rompe nada');

// Vector compartido con el guardia (test/host/prueba_acceso.c)
e = entorno({ query: `?m=programar&c=${DESAFIO_VECTOR}&p=1;127;00:54,20:54;45`, granted: true, requested: true, tokenGuardado: LLAVE_VECTOR });
await espera(); await e.tocar(); await espera();
check(e.enviados[0]?.f === VECTOR_PROGRAMAR, 'vector de programar: JS calza con C');

// 12. Modo desconocido
e = entorno({ query: `?m=borrar&c=${C}`, granted: true, tokenGuardado: llave });
await espera();
check(e.els.accion.hidden && /botón del guardia/.test(e.els.estado.textContent), 'modo desconocido: no ofrece nada');

console.log(fallas ? `\n${fallas} FALLAS` : '\nTODO OK');
process.exit(fallas ? 1 : 0);
