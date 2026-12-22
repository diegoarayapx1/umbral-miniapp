// Umbral · Mini App de Face ID
//
// Modos, según los parámetros que pone el guardia (ESP32) en el botón:
//   ?m=<acción>&c=<desafío>             firma el desafío para esa acción: abrir,
//                                       cerrar, apagar, prender, ia, desbloquear,
//                                       silenciar u olvidar
//   ?m=programar&c=<desafío>&p=<horario>  muestra el horario de la tarea
//                                       programada, deja cambiarlo y lo firma
//   ?m=enviar&c=<desafío>&p=<archivo>   firma el envío de ese archivo del PC a Telegram
//   ?m=registrar&n=<nonce>              crea una llave nueva y se la entrega al guardia
//   ...&b=nvrminds                      el botón es del bot de nvrminds; si falta, es
//                                       del bot de Umbral. Solo cambia los textos:
//                                       Telegram guarda una llave por bot
//
// Apagar y olvidar piden confirmar dos veces, la segunda con Face ID.
//
// La llave (32 bytes aleatorios) la guarda Telegram en el llavero del iPhone
// mediante BiometricManager, y solo la libera después de pasar Face ID.
// La firma es HMAC-SHA256(llave, "umbral-<acción>:" + desafío), calculada con
// WebCrypto: una firma de cerrar no le sirve al guardia para abrir. Al programar,
// el horario también va dentro de lo firmado: "umbral-programar:" + desafío + ":" +
// horario. Al enviar un archivo, va su número. El resultado vuelve al guardia con
// sendData, por Telegram.
// Esta página no hace ninguna conexión de red propia.
//
// Telegram solo acepta pedidos de biometría que nacen de un toque del usuario
// dentro de la Mini App, así que cada paso de Face ID va detrás de un botón.

'use strict';

const tg = window.Telegram.WebApp;
const bio = tg.BiometricManager;
const parametros = new URLSearchParams(window.location.search);
const BOT = parametros.get('b') === 'nvrminds' ? 'nvrminds' : 'Umbral';
const HEX_4 = /^[0-9a-f]{8}$/;
const HEX_16 = /^[0-9a-f]{32}$/;
const HEX_32 = /^[0-9a-f]{64}$/;
const HORAS_MAX = 6;
const TOPE_MIN = 5;
const TOPE_MAX = 180;

// Lo que Telegram muestra al pedir permiso para Face ID, una vez por bot.
const RAZON_PERMISO = {
  Umbral: 'Umbral usa Face ID para aprobar el acceso remoto a tu casa.',
  nvrminds: 'nvrminds usa Face ID para que solo tú abras la IA de tu PC.',
};

// Textos de cada acción firmada. `confirmar` agrega un paso antes de Face ID.
const ACCIONES = {
  abrir: {
    intro: 'Aprueba el acceso a Umbral con Face ID.',
    boton: 'Aprobar con Face ID',
    razon: 'Aprobar el acceso a Umbral',
  },
  cerrar: {
    intro: 'Cierra el túnel de Umbral con Face ID.',
    boton: 'Cerrar con Face ID',
    razon: 'Cerrar el túnel de Umbral',
  },
  apagar: {
    intro: 'Vas a apagar el PC. Se apaga aunque alguien lo esté usando.',
    confirmar: 'Apagar el PC',
    segunda: 'Segunda confirmación: aprueba con Face ID.',
    boton: 'Sí, apagar con Face ID',
    razon: 'Apagar el PC',
  },
  prender: {
    intro: 'Prende el PC con Face ID. Si no lo usas en 30 minutos, se apaga solo.',
    boton: 'Prender con Face ID',
    razon: 'Prender el PC',
  },
  desbloquear: {
    intro: 'El PC queda abierto para cualquiera que esté frente a él. Se bloquea solo en 1 hora.',
    boton: 'Desbloquear con Face ID',
    razon: 'Desbloquear el PC',
  },
  silenciar: {
    intro: 'Hazlo solo si ya estás en el PC: no habrá más avisos ni bloqueo automático.',
    boton: 'Silenciar con Face ID',
    razon: 'Dejar el PC desbloqueado',
  },
  programar: {
    intro: 'El guardia prende el PC 5 minutos antes de cada hora y lo apaga cuando la tarea termina.',
    boton: 'Guardar con Face ID',
    razon: 'Cambiar el horario de la tarea',
  },
  ia: {
    intro: 'Abre una sesión con la IA de tu PC.',
    boton: 'Abrir con Face ID',
    razon: 'Abrir una sesión con nvrminds',
  },
  enviar: {
    intro: 'El archivo va a salir de tu PC hacia el chat de Telegram.',
    boton: 'Mandar con Face ID',
    razon: 'Mandar el archivo a Telegram',
  },
  olvidar: {
    intro: 'Vas a borrar lo que nvrminds sabe de ti, los chats, las tareas y los proyectos. No se puede deshacer.',
    confirmar: 'Borrar la memoria',
    segunda: 'Segunda confirmación: aprueba con Face ID.',
    boton: 'Sí, borrar con Face ID',
    razon: 'Borrar la memoria de nvrminds',
  },
};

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

async function firmar(llaveHex, accion, desafio, valores) {
  const clave = await crypto.subtle.importKey(
    'raw', deHex(llaveHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mensaje = `umbral-${accion}:${desafio}${valores === undefined ? '' : `:${valores}`}`;
  return aHex(new Uint8Array(await crypto.subtle.sign('HMAC', clave, new TextEncoder().encode(mensaje))));
}

// --- Horario de la tarea programada

// "<activa>;<días>;<horas>;<tope>", por ejemplo "1;127;00:54,05:54;45". El bit 0 de
// los días es el lunes. Si no se entiende, devuelve un horario vacío.
function leerPrograma(texto) {
  const m = /^([01]);(\d{1,3});((?:\d\d:\d\d(?:,|(?=;)))*);(\d{1,3})$/.exec(texto || '');
  if (!m) {
    return { activa: true, dias: 127, horas: [], tope: 45 };
  }
  return { activa: m[1] === '1', dias: Number(m[2]) & 127, horas: m[3] ? m[3].split(',') : [], tope: Number(m[4]) };
}

// Devuelve [horario, null] listo para firmar, o [null, qué falta].
function escribirPrograma(p) {
  const horas = [...new Set(p.horas.filter((h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h)))].sort();
  if (horas.length === 0) {
    return [null, 'Agrega al menos una hora.'];
  }
  if (horas.length > HORAS_MAX) {
    return [null, `Son ${HORAS_MAX} horas como máximo.`];
  }
  if (p.dias === 0) {
    return [null, 'Elige al menos un día.'];
  }
  if (!Number.isInteger(p.tope) || p.tope < TOPE_MIN || p.tope > TOPE_MAX) {
    return [null, `El tope va de ${TOPE_MIN} a ${TOPE_MAX} minutos.`];
  }
  return [`${p.activa ? 1 : 0};${p.dias};${horas.join(',')};${p.tope}`, null];
}

// Llena el formulario y devuelve una función que lee lo que el dueño eligió.
function formularioPrograma(inicial) {
  const el = (id) => document.getElementById(id);
  const horas = el('horas');
  const agregar = el('agregar');
  const casillas = [];

  function contar() {
    agregar.hidden = horas.children.length >= HORAS_MAX;
  }

  function agregarHora(valor) {
    const fila = document.createElement('div');
    fila.className = 'hora';
    const campo = document.createElement('input');
    campo.type = 'time';
    campo.value = valor;
    campo.setAttribute('aria-label', 'Hora de la tarea');
    const quitar = document.createElement('button');
    quitar.type = 'button';
    quitar.className = 'secundario';
    quitar.textContent = 'Quitar';
    quitar.onclick = () => {
      fila.remove();
      contar();
    };
    fila.append(campo, quitar);
    horas.append(fila);
    contar();
  }

  ['L', 'M', 'X', 'J', 'V', 'S', 'D'].forEach((letra, i) => {
    const etiqueta = document.createElement('label');
    const casilla = document.createElement('input');
    casilla.type = 'checkbox';
    casilla.checked = (inicial.dias & (1 << i)) !== 0;
    casilla.setAttribute('aria-label',
      ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'][i]);
    const nombre = document.createElement('span');
    nombre.textContent = letra;
    etiqueta.append(casilla, nombre);
    el('dias').append(etiqueta);
    casillas.push(casilla);
  });
  el('activa').checked = inicial.activa;
  el('tope').value = String(inicial.tope);
  (inicial.horas.length ? inicial.horas : ['']).forEach(agregarHora);
  agregar.onclick = () => agregarHora('');
  el('programa').hidden = false;

  return () => escribirPrograma({
    activa: el('activa').checked,
    dias: casillas.reduce((suma, c, i) => suma + (c.checked ? 1 << i : 0), 0),
    horas: Array.from(horas.children, (fila) => fila.children[0].value),
    tope: Number(el('tope').value),
  });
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
    bio.requestAccess({ reason: RAZON_PERMISO[BOT] }, (concedido) => {
      if (concedido) {
        mostrar('Permiso listo.');
      }
      conPermiso(textoBoton, siguiente);
    });
  });
}

function firmarAccion(accion) {
  const textos = ACCIONES[accion];
  const desafio = parametros.get('c') || '';
  if (!HEX_16.test(desafio)) {
    mostrar(`Enlace inválido: pide otro con /${accion}.`, 'error');
    return;
  }
  if (accion === 'enviar' && !HEX_4.test(parametros.get('p') || '')) {
    mostrar('Enlace inválido: pide el archivo de nuevo.', 'error');
    return;
  }
  if (!bio.isBiometricTokenSaved) {
    mostrar(`Este teléfono no tiene llave para ${BOT}. Regístrala en casa con /registrar.`, 'error');
    return;
  }

  // Al programar se firma lo que está en pantalla en el momento de aprobar.
  const leerValores = accion === 'programar' ? formularioPrograma(leerPrograma(parametros.get('p'))) : null;

  function aprobar() {
    let valores = accion === 'enviar' ? parametros.get('p') : undefined;
    if (leerValores) {
      const [horario, falta] = leerValores();
      if (falta) {
        mostrar(falta, 'error');
        document.getElementById('estado').scrollIntoView({ block: 'center' });
        ofrecer(textos.boton, aprobar);
        return;
      }
      valores = horario;
    }
    mostrar('Esperando Face ID…');
    bio.authenticate({ reason: textos.razon }, async (autenticado, llave) => {
      if (!autenticado || !HEX_32.test(llave || '')) {
        // P13: sin Face ID no se firma ni se envía nada. El desafío sigue
        // vigente en el guardia, así que se puede reintentar.
        mostrar('Face ID cancelado: no se envió nada.', 'error');
        ofrecer('Reintentar con Face ID', aprobar);
        return;
      }
      try {
        const firma = await firmar(llave, accion, desafio, valores);
        ocultarBoton();
        mostrar('Firma enviada.', 'ok');
        tg.sendData(JSON.stringify({ t: 'firma', a: accion, c: desafio, p: valores, f: firma }));
      } catch (e) {
        mostrar('No se pudo calcular la firma.', 'error');
      }
    });
  }

  mostrar(textos.intro);
  if (textos.confirmar) {
    // Primera confirmación: un toque que no firma nada.
    ofrecer(textos.confirmar, () => {
      mostrar(textos.segunda);
      conPermiso(textos.boton, aprobar);
    });
  } else {
    conPermiso(textos.boton, aprobar);
  }
}

function registrar() {
  const nonce = parametros.get('n') || '';
  if (!HEX_16.test(nonce)) {
    mostrar('Enlace inválido: empieza de nuevo con /registrar.', 'error');
    return;
  }
  mostrar(`Vas a crear la llave de ${BOT}, guardada bajo Face ID.`);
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
        bio.authenticate({ reason: `Confirmar la llave nueva de ${BOT}` }, (autenticado, recuperada) => {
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

document.getElementById('titulo').textContent = BOT;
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
    if (Object.prototype.hasOwnProperty.call(ACCIONES, modo)) {
      firmarAccion(modo);
    } else if (modo === 'registrar') {
      registrar();
    } else {
      mostrar('Ábreme desde el botón del guardia en Telegram.', 'error');
    }
  });
}
