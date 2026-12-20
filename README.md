# Umbral · Mini App de Face ID

Página estática que usa el guardia de [Umbral](https://github.com/diegoarayapx1) para pedir Face ID desde Telegram. Se publica con GitHub Pages y no guarda ni recibe secretos del servidor.

## Cómo funciona

1. El guardia (un ESP32 en la casa) responde a `/abrir`, `/cerrar` o `/apagar` con un botón que abre esta página con un desafío aleatorio de un solo uso, ligado a esa acción.
2. Al tocar el botón de Face ID, la página le pide a Telegram la llave guardada bajo Face ID (`BiometricManager`). Telegram la guarda en el llavero del iPhone y solo la entrega después de reconocer la cara.
3. La página calcula `HMAC-SHA256(llave, "umbral-<acción>:" + desafío)` con WebCrypto y la devuelve al guardia con `sendData`, junto con la acción.
4. El guardia verifica la firma. Como la acción va dentro de lo firmado, una firma de cerrar no le sirve para abrir.

| Modo | Botones | Lo que hace el guardia |
|---|---|---|
| `abrir` | Aprobar con Face ID | Enciende el PC si hace falta (Wake-on-LAN) y abre el túnel |
| `cerrar` | Cerrar con Face ID | Cierra el túnel |
| `apagar` | Apagar el PC → Sí, apagar con Face ID | Apaga el PC, aunque alguien lo esté usando |

Si Face ID se cancela, no se firma ni se envía nada.

## Registro de la llave

`/registrar` exige apretar el botón físico del guardia. Recién entonces el guardia entrega un botón con un nonce de un solo uso, válido 2 minutos. La página crea 32 bytes aleatorios, los guarda bajo Face ID, confirma con Face ID que se pueden recuperar y se los entrega al guardia. Es la única vez que la llave pasa por Telegram.

## Pruebas

`node pruebas/flujos.mjs` recorre el registro, las tres acciones firmadas, la doble confirmación de apagar, la cancelación de Face ID (P13), el permiso negado y los enlaces inválidos contra un Telegram simulado que, como el real, rechaza los pedidos de biometría que no nacen de un toque del usuario. También comprueba que la firma coincide con HMAC-SHA256 de Node y con un vector fijo que verifican igual el guardia (C) y el agente del PC (Python).

## Seguridad de la página

- Política de seguridad de contenido estricta: solo se cargan este sitio y el script oficial de Telegram, sin scripts en línea ni conexiones de red propias.
- Sin analítica, sin cookies y sin referer.
- El único código de terceros es `telegram-web-app.js`, de telegram.org.
