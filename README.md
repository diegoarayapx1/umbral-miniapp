# Umbral · Mini App de Face ID

Página estática con la que [Umbral](https://github.com/diegoarayapx1) y nvrminds (mi IA local) piden Face ID desde Telegram. Son dos bots con el mismo guardia, un ESP32 en la casa. Se publica con GitHub Pages y no guarda ni recibe secretos del servidor.

## Cómo funciona

1. El guardia responde a una orden sensible, por ejemplo `/abrir`, con un botón que abre esta página con un desafío aleatorio de un solo uso, ligado a esa acción.
2. Al tocar el botón de Face ID, la página le pide a Telegram la llave guardada bajo Face ID (`BiometricManager`). Telegram la guarda en el llavero del iPhone y solo la entrega después de reconocer la cara.
3. La página calcula `HMAC-SHA256(llave, "umbral-<acción>:" + desafío)` con WebCrypto y la devuelve al guardia con `sendData`, junto con la acción.
4. El guardia verifica la firma. Como la acción va dentro de lo firmado, una firma de cerrar no le sirve para abrir.

| Modo | Botones | Lo que hace el guardia |
|---|---|---|
| `abrir` | Aprobar con Face ID | Enciende el PC si hace falta (Wake-on-LAN) y abre el túnel |
| `cerrar` | Cerrar con Face ID | Cierra el túnel |
| `apagar` | Apagar el PC → Sí, apagar con Face ID | Apaga el PC, aunque alguien lo esté usando |
| `prender` | Prender con Face ID | Prende el PC sin abrir el túnel |
| `desbloquear` | Desbloquear con Face ID | Desbloquea la pantalla del PC por una hora |
| `silenciar` | Silenciar con Face ID | Deja el PC desbloqueado, sin más avisos |
| `programar` | Formulario → Guardar con Face ID | Cambia el horario de la tarea programada |
| `ia` | Abrir con Face ID | Abre una sesión con nvrminds |
| `enviar` | Mandar con Face ID | Manda un archivo del PC al chat |
| `olvidar` | Borrar la memoria → Sí, borrar con Face ID | Borra todo lo que nvrminds recuerda |

Si Face ID se cancela, no se firma ni se envía nada.

El botón del bot de nvrminds agrega `&b=nvrminds` a la dirección. Solo cambia los textos, para que se vea de qué bot es cada pedido: la firma es la misma y la llave es otra, porque Telegram guarda una por bot.

## El horario va dentro de la firma

`programar` abre un formulario con el horario actual: activo o no, hasta seis horas, los días y un tope en minutos. Al guardar, la página firma `"umbral-programar:" + desafío + ":" + horario`, con el horario escrito así:

```
1;127;00:54,05:54;45
│  │        │      └── tope en minutos (5 a 180)
│  │        └───────── horas, ordenadas y sin repetir
│  └────────────────── días: bit 0 = lunes … bit 6 = domingo
└───────────────────── 1 activo, 0 en pausa
```

Un horario cambiado en el camino ya no calza con la firma, y el guardia lo rechaza. Además vuelve a revisar los límites por su cuenta: la página solo ayuda a escribirlo bien.

`enviar` hace lo mismo con el número del archivo: `"umbral-enviar:" + desafío + ":" + número`. Una firma para un archivo no sirve para otro.

## Registro de la llave

`/registrar` exige apretar el botón físico del guardia. Recién entonces el guardia entrega un botón con un nonce de un solo uso, válido 2 minutos. La página crea 32 bytes aleatorios, los guarda bajo Face ID, confirma con Face ID que se pueden recuperar y se los entrega al guardia. Es la única vez que la llave pasa por Telegram.

## Pruebas

`node pruebas/flujos.mjs` recorre el registro en los dos bots, las diez acciones firmadas, la doble confirmación de apagar y olvidar, el formulario del horario, la cancelación de Face ID (P13), el permiso negado y los enlaces inválidos contra un Telegram simulado que, como el real, rechaza los pedidos de biometría que no nacen de un toque del usuario. También comprueba que las firmas coinciden con HMAC-SHA256 de Node y con vectores fijos que el guardia (C) verifica igual.

## Seguridad de la página

- Política de seguridad de contenido estricta: solo se cargan este sitio y el script oficial de Telegram, sin scripts en línea ni conexiones de red propias.
- Sin analítica, sin cookies y sin referer.
- El único código de terceros es `telegram-web-app.js`, de telegram.org.
