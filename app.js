// Umbral · Mini App de Face ID
//
// Dos modos, según los parámetros que pone el guardia (ESP32) en el botón:
//   ?m=abrir&c=<desafío>      firma el desafío con la llave guardada bajo Face ID
//   ?m=registrar&n=<nonce>    crea una llave nueva y se la entrega al guardia
//
// La llave (32 bytes aleatorios) la guarda Telegram en el llavero del iPhone
// mediante BiometricManager, y solo la libera después de pasar Face ID.
// La firma es HMAC-SHA256(llave, "umbral-abrir:" + desafío), calculada con
// WebCrypto. El resultado vuelve al guardia con sendData, por Telegram.
// Esta página no hace ninguna conexión de red propia.
//
// Telegram solo acepta pedidos de biometría que nacen de un toque del usuario
// dentro de la Mini App, así que cada paso de Face ID va detrás de un botón.

'use strict';

const tg = window.Telegram.WebApp;
const bio = tg.BiometricManager;
const parametros = new URLSearchParams(window.location.search);
const HEX_16 = /^[0-9a-f]{32}$/;
const HEX_32 = /^[0-9a-f]{64}$/;
const CONTEXTO = 'umbral-abrir:';

function mostrar(texto, clase = 'neutro') {
  const estado = document.getElementById('estado');
  estado.textContent = texto;
  estado.className = clase;
}

// Muestra el botón de acción. Cada toque ejecuta la acción una sola vez:
// el botón queda deshabilitado hasta que la acción lo vuelva a ofrecer.
function ofrecer(texto, accion) {
  const boton = document.getElementById('accion');
  boton.textContent = texto;
  boton.disabled = false;
  boton.hidden = false;
  boton.onclick = () => {
    boton.disabled = true;
    accion();
  };
}

function ocultarBoton() {
  document.getElementById('accion').hidden = true;
}

function aHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function deHex(texto) {
  const bytes = new Uint8Array(texto.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(texto.substr(2 * i, 2), 16);
  }
  return bytes;
}

async function firmar(llaveHex, desafio) {
  const clave = await crypto.subtle.importKey(
    'raw', deHex(llaveHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const datos = new TextEncoder().encode(CONTEXTO + desafio);
  return aHex(new Uint8Array(await crypto.subtle.sign('HMAC', clave, datos)));
}

// Se asegura de tener permiso para Face ID y después ofrece el botón del paso
// siguiente. Si el permiso ya se negó, Telegram no vuelve a preguntar: solo
// queda abrir los ajustes del bot.
function conPermiso(textoBoton, siguiente) {
  if (bio.isAccessGranted) {
    ofrecer(textoBoton, siguiente);
    return;
  }
  if (bio.isAccessRequested) {
    mostrar('Face ID está desactivado para este bot. Actívalo en los ajustes y vuelve a abrir el botón.', 'error');
    ofrecer('Abrir ajustes de Face ID', () => {
      bio.openSettings();
      ofrecer('Abrir ajustes de Face ID', () => bio.openSettings());
    });
    return;
  }
  ofrecer('Permitir Face ID', () => {
    bio.requestAccess({ reason: 'Umbral usa Face ID para aprobar el acceso remoto a tu casa.' },
      (concedido) => {
        if (concedido) {
          mostrar('Permiso listo.');
        }
        conPermiso(textoBoton, siguiente);
      });
  });
}

function abrir() {
  const desafio = parametros.get('c') || '';
  if (!HEX_16.test(desafio)) {
    mostrar('Enlace inválido: pide otro con /abrir.', 'error');
    return;
  }
  if (!bio.isBiometricTokenSaved) {
    mostrar('Este teléfono no tiene llave. Regístrala en casa con /registrar.', 'error');
    return;
  }
  mostrar('Aprueba el acceso a Umbral con Face ID.');
  conPermiso('Aprobar con Face ID', function aprobar() {
    mostrar('Esperando Face ID…');
    bio.authenticate({ reason: 'Aprobar el acceso a Umbral' }, async (autenticado, llave) => {
      if (!autenticado || !HEX_32.test(llave || '')) {
        // P13: sin Face ID no se firma ni se envía nada. El desafío sigue
        // vigente en el guardia, así que se puede reintentar.
        mostrar('Face ID cancelado: no se envió nada.', 'error');
        ofrecer('Reintentar con Face ID', aprobar);
        return;
      }
      try {
        const firma = await firmar(llave, desafio);
        ocultarBoton();
        mostrar('Firma enviada.', 'ok');
        tg.sendData(JSON.stringify({ t: 'firma', c: desafio, f: firma }));
      } catch (e) {
        mostrar('No se pudo calcular la firma.', 'error');
      }
    });
  });
}

function registrar() {
  const nonce = parametros.get('n') || '';
  if (!HEX_16.test(nonce)) {
    mostrar('Enlace inválido: empieza de nuevo con /registrar.', 'error');
    return;
  }
  mostrar('Vas a crear una llave nueva para Umbral, guardada bajo Face ID.');
  conPermiso('Crear llave con Face ID', () => {
    const llave = aHex(crypto.getRandomValues(new Uint8Array(32)));
    bio.updateBiometricToken(llave, (guardada) => {
      if (!guardada) {
        mostrar('No se pudo guardar la llave en el teléfono.', 'error');
        ocultarBoton();
        return;
      }
      // Antes de entregársela al guardia, se confirma con Face ID que la
      // llave guardada se puede recuperar.
      mostrar('Llave guardada. Confírmala con Face ID.');
      ofrecer('Confirmar con Face ID', function confirmar() {
        bio.authenticate({ reason: 'Confirmar la llave nueva de Umbral' }, (autenticado, recuperada) => {
          if (!autenticado || recuperada !== llave) {
            mostrar('No se confirmó la llave: no se envió nada.', 'error');
            ofrecer('Reintentar con Face ID', confirmar);
            return;
          }
          ocultarBoton();
          mostrar('Llave creada. Enviándola al guardia…', 'ok');
          tg.sendData(JSON.stringify({ t: 'reg', n: nonce, k: llave }));
        });
      });
    });
  });
}

tg.ready();
tg.expand();

if (!tg.isVersionAtLeast('7.2')) {
  mostrar('Actualiza Telegram: esta versión no tiene Face ID para Mini Apps.', 'error');
} else {
  bio.init(() => {
    if (!bio.isBiometricAvailable) {
      mostrar('Face ID no está disponible para Telegram en este teléfono.', 'error');
      return;
    }
    const modo = parametros.get('m');
    if (modo === 'abrir') {
      abrir();
    } else if (modo === 'registrar') {
      registrar();
    } else {
      mostrar('Ábreme desde el botón del guardia en Telegram.', 'error');
    }
  });
}
