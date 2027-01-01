# YouTube Video Notetaker

Mira vídeos de YouTube, toma notas y chatea con Gemini sobre ellos. Las notas y
conversaciones se guardan en el navegador (localStorage) y se pueden exportar/importar.

Cada nota guarda el segundo del vídeo en el que empezaste a escribirla; al pulsar esa marca,
el vídeo salta a ese momento.

Los vídeos guardados se pueden organizar en carpetas (botón *Folders* de la página principal, o
`/folders`): cada vídeo está en una como máximo, y los que no están en ninguna se encuentran con el
filtro *No folder*. Al borrar una carpeta, sus vídeos se conservan salvo que marques lo contrario.
Las carpetas se guardan en `localStorage` (clave `yt-folders`) y van siempre en los backups; al
importar uno se añaden a las que ya hay, uniendo las que coinciden en identificador o nombre.

Las colecciones (`/collections`, en la pestaña junto a *Folders*) son etiquetas: un vídeo puede estar
en varias, sea cual sea su carpeta. Se cambian con *Collections…* en cada vídeo de la página principal,
de las carpetas y de las colecciones, y en el vídeo abierto; borrar una colección nunca borra sus
vídeos. Se guardan aparte (clave `yt-collections`) y también van en los backups; al importar uno, las
etiquetas de cada vídeo se suman a las que ya tiene.

Las carpetas y colecciones se ven como tarjetas (*Grid*), tabla (*Table*) o lista con sus vídeos al
lado (*Preview*), y los vídeos de cada una como tarjetas o tabla. Se recuerda la última vista elegida
en cada caso.

## Arquitectura

```
Navegador (Angular)  ──POST /api/chat─────▶  server/index.js (Worker)   ──▶  Gemini API
                     ──GET  /api/comments─▶     ├─ GEMINI_API_KEY      ──▶  YouTube Data API v3
                     ──GET  /api/search───▶     └─ YOUTUBE_API_KEY  (solo aquí)
                     ──GET  /api/video-info▶
```

Las API keys **nunca** llegan al navegador: el frontend llama a `/api/chat`,
`/api/comments`, `/api/search` y `/api/video-info` en el propio servidor, que valida la petición y llama a
Gemini o a YouTube.

El servidor es un Worker de Cloudflare que también entrega la app compilada. Protecciones:

- **Acceso solo con Cloudflare Access**: pide el inicio de sesión antes de llegar a la app, y el Worker
  comprueba además la firma de cada petición (`server/access.js`). Si falta algo por configurar, no entra nadie.
- **Validación de entrada**: ID de vídeo, idioma, tamaño del mensaje e historial.
- **Cabeceras de seguridad** con una CSP estricta (`server/responses.js`).
- Los errores de Gemini no se reenvían al cliente.

## Desarrollo local

Requisitos: Node.js 22.22.3+, 24.15+ o 26+.

```bash
npm install
cp .env.example .env.local   # y pon tus claves
npm run dev                  # API en :8080 + Angular en http://localhost:3000
```

En desarrollo abre siempre http://localhost:3000. Para probar la app compilada, tal como se publica:
`npm start` y http://localhost:8080. En `localhost` no se pide iniciar sesión.

Tests: `npm run test:server` (el servidor) y `npm run test:e2e` (la app, en Google Chrome).

Consigue la API key en <https://aistudio.google.com/apikey>.

### Comentarios, información y búsqueda de YouTube

La pestaña *Comments* muestra los comentarios del vídeo, la pestaña *Info* su descripción (con los
enlaces y los momentos del vídeo pulsables), visitas y fecha, y el buscador del input principal busca
vídeos, todo con la YouTube Data API v3. Los comentarios y la información se piden con un botón y no se
guardan en el navegador. Para activarlos:

1. En [Google Cloud Console](https://console.cloud.google.com/apis/library/youtube.googleapis.com)
   habilita **YouTube Data API v3** en tu proyecto.
2. En *APIs y servicios → Credenciales* crea una API key (recomendado: restríngela a
   la YouTube Data API v3).
3. Añádela a `.env.local` como `YOUTUBE_API_KEY`.

Cada página de comentarios o de respuestas y la información de un vídeo gastan 1 unidad de la cuota diaria
gratuita de 10.000, pero **cada búsqueda gasta 100** (unas 100 búsquedas al día).
Por eso el navegador guarda los resultados en un caché local (`localStorage`, clave
`yt-search-cache`) indexado por los parámetros de búsqueda de la URL: volver atrás o
recargar no repite la petición. El nº máximo de búsquedas cacheadas se configura en
*Settings* (0 lo desactiva); el caché no se incluye en los backups.

En el input principal: pegar un enlace abre el vídeo; escribir texto y pulsar la lupa
(o Enter) hace una búsqueda simple; el icono de deslizadores abre la búsqueda avanzada
con todas las opciones de `search.list` que funcionan con API key (las que requieren
OAuth, como `forMine`, no están disponibles).

### Transcripción

La pestaña *Transcript* tiene un botón que carga la transcripción del vídeo; al pulsar la marca
de tiempo de una línea, el vídeo salta a ese momento. La obtiene el servidor igual que la librería de
Python [youtube-transcript-api](https://github.com/jdepoix/youtube-transcript-api), sin API key ni gasto
de cuota (`server/routes/transcript.js`).

El lápiz abre la transcripción completa en un cuadro de texto, con una línea por frase y su tiempo delante
(`1:23.456 texto`), para corregirla ahí o copiarla y pegarla ya corregida (`src/utils/transcript-text.ts`). Al guardar
en el navegador (IndexedDB), una línea sin tiempo se une a la anterior y, si hay un tiempo mal escrito, avisa y no
guarda nada. Actualizar pide confirmación antes de sustituir un texto editado.

El altavoz la lee en voz alta con una voz de su idioma: desde el principio, desde la palabra en
la que hagas clic o solo el texto seleccionado.

La voz se ajusta en *Settings*: voz, idioma, velocidad, tono y volumen, también para las notas y el chat.
Sin un idioma elegido, cada texto se lee en el suyo.

Con el interruptor *Sync with video*, Play arranca a la vez el vídeo, silenciado, y la lectura en voz alta.
Manda el vídeo: la lectura sigue sus pausas, saltos y velocidad. Si la voz no llega a tiempo, se acelera
hasta 1,5×, y si no basta, el vídeo la espera (`src/services/video-reading.service.ts`).
Mientras tanto no se usan la velocidad ni el idioma de *Settings*, pero sí el tono y el volumen.

Se guarda en el navegador (IndexedDB) y aparece al volver a abrir el vídeo sin pedirla de nuevo;
*Update* la vuelve a pedir. *Settings* muestra cuánto ocupan y permite borrarlas. Van en los
backups solo si marcas la casilla de *Settings*, y se borran al borrar el vídeo.

Sale en el idioma elegido en *Settings* si el vídeo la tiene, y si no, en el idioma hablado.

No es una vía oficial: puede dejar de funcionar si YouTube cambia, y YouTube suele bloquear las IP de
proveedores en la nube, así que en la app publicada puede fallar aunque en local funcione. En ese caso,
se puede cargar en local, exportar el backup con las transcripciones e importarlo en la app publicada.

## Publicación

Al unirse un cambio a una de estas ramas, se publica solo si pasan los tests (`.github/workflows/deploy.yml`):

| Rama | Entorno | Worker |
| --- | --- | --- |
| `dev` | Desarrollo | `youtube-notes-dev` |
| `main` | Producción | `youtube-notes` |

Al publicar `main` también sube la versión de `package.json`: la segunda cifra si llega algún commit `feat: …`
y la tercera si no. No se cambia a mano. El entorno de desarrollo la muestra a partir del siguiente cambio que
se una a `dev`.

Ajustes necesarios; los de Cloudflare son distintos en cada entorno:

| Ajuste | Dónde se guarda |
| --- | --- |
| `CLOUDFLARE_API_TOKEN`, para publicar | Secreto de Actions, en GitHub |
| `CLOUDFLARE_ACCOUNT_ID`; sin ella no se publica | Variable de Actions, en GitHub |
| `GEMINI_API_KEY` y `YOUTUBE_API_KEY` | Secretos del Worker, en Cloudflare |
| `GEMINI_MODEL`, el modelo del chat | `wrangler.jsonc` |
| `ACCESS_TEAM_URL` y `ACCESS_AUD`, para saber quién entra | `wrangler.jsonc`; no son secretos |

Las claves se copian a cada Worker así, con el identificador de la cuenta. Las de desarrollo están en
`.env.local` y las de producción, en `.env.pro` (ninguno se sube al repositorio):

```bash
export CLOUDFLARE_ACCOUNT_ID=...
grep -E '^(GEMINI|YOUTUBE)_API_KEY=' .env.local | npx wrangler secret bulk /dev/stdin --env dev
grep -E '^(GEMINI|YOUTUBE)_API_KEY=' .env.pro | npx wrangler secret bulk /dev/stdin --env ""
```

Las notas, carpetas, colecciones y transcripciones se guardan en el navegador, separadas por dirección: ni la
app local ni los dos entornos las comparten. Se pasan de uno a otro con *Export Backup* e *Import Backup*, en
*Settings*.

### Recomendaciones extra

- En Google AI Studio / Cloud Console, **restringe cada API key** a su API y pon un **límite de presupuesto**
  o cuota.
- Nunca subas `.env.local` al repositorio (ya está en `.gitignore`).
