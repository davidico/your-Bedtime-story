# Your Story

Cuenta un cuento en voz alta y se dibuja solo. Dibujos sencillos, a lápiz y coloreados con cera, siempre iguales para que un niño pequeño los reconozca.

- Reconocimiento de voz en español con la Web Speech API del navegador (sin servidor, sin claves).
- Opcional: con un código de familia, la IA dibuja también palabras que no están en la lista (ver abajo).
- Motor de dibujo propio en `<canvas>`: cielo / suelo / mar, trazo animado, noche y día.
- Entiende colocación ("un gato **sobre** la casa"), tamaño ("un dragón **grande**"), artículos ("**el** gato" = el que ya está) y cámara ("miro a la **izquierda**", "caminamos **hacia** el castillo").
- Con código, entiende el cuento: nombres ("un perro que se llamaba **Toby**… Toby saltó"), detalles ("un monstruo **con tres ojos**"), colores raros ("de color **aguacate**") y cosas que se cuelan ("**había dinosaurios**").

## Estructura

```
app/            layout, página y estilos globales (Next.js App Router)
components/     StoryCanvas.jsx  → pantalla: canvas, micrófono, subtítulos, botones
lib/figures.js  → las figuras (cada una en una caja 100×100) y la paleta
lib/vocab.js    → palabras en español → figura, preposiciones, adjetivos, órdenes
lib/scene.js    → motor de escena: colocación, relaciones, cámara, dibujo a lápiz
lib/useSpeech.js→ hook de reconocimiento de voz continuo
lib/ai.js       → cliente de la API de figuras (código de familia, caché local)
lib/director.js → reparte palabras: conocidas a la escena, desconocidas a la IA; aplica la comprensión de cada frase
lib/understand-format.js → contrato de /api/understand (esquema, validación, saneado de ops)
lib/characters.js → personajes con nombre guardados en el dispositivo
lib/figure-format.js → formato de las figuras de la IA (v2: curvas), saneado y expansión
lib/seed-*.js   → lista y recorrido de la siembra (página /semilla)
worker/         → Worker de Cloudflare: /api/figure y /api/understand (Claude, Workers AI o simulación) + web estática
public/         icono y manifest (se puede añadir a la pantalla de inicio)
```

## Desarrollo

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # genera el sitio estático en /out
```

El micrófono solo funciona en `localhost` o en una web con **https**. Un archivo abierto desde el disco no puede escuchar.

## Dibujos nuevos con IA (código de familia)

Las palabras de la lista se dibujan siempre, sin red. Con un **código de familia**, la app también pide a la IA las palabras que no conoce: "una vaca", "un panda"… La figura se guarda y la próxima vez sale al instante. Sin código, o sin red, la app funciona igual que siempre.

- El código se escribe una vez por dispositivo en **Palabras que sabe dibujar y trucos → Código de familia**, o se abre el enlace `https://TU-DOMINIO/?codigo=EL-CODIGO` (la app guarda el código y lo quita de la barra de direcciones). Reparte ese enlace solo a quien quieras.
- Para quitar un código, vuelve a guardar `FAMILY_CODES` sin él (ver abajo).
- Privacidad: el reconocimiento de voz lo hace el navegador (en Chrome y Safari, el servicio de voz del fabricante). A la IA se envía la palabra que hay que dibujar y, al cerrar cada frase, esa frase y la anterior. No se guarda audio ni el cuento; los nombres de los personajes solo se guardan en el dispositivo.

## IA de dibujo

- **Claude Sonnet 5.5** si existe el secreto `ANTHROPIC_API_KEY` (`npx wrangler secret put ANTHROPIC_API_KEY`; así está en producción). Esfuerzo `medium` y sin pensamiento previo (`thinking: between_tools`), hasta 8000 tokens, 25 s como máximo por figura y sin reintentos. Para probar otro modelo de Claude, añade `CLAUDE_MODEL` en `vars` (p. ej. `claude-opus-5-5`). Si Claude rechaza una palabra por seguridad, queda bloqueada (no se prueba con otro modelo).
- **Sin clave, Workers AI** (binding `AI`, modelo `@cf/openai/gpt-oss-120b`, gratis). Para otro modelo, `AI_MODEL` en `vars`. Para volver a Workers AI: `npx wrangler secret delete ANTHROPIC_API_KEY`.
- **Espera:** la primera vez que sale una palabra nueva, el garabato de espera aguanta hasta **20 s**. Si tarda más, el navegador deja de esperar pero el Worker termina la figura y la guarda; la siguiente vez sale al instante.
- `MOCK_AI=1` (solo en local) usa figuras de prueba sin red.

**Estilo v2.** Las figuras de la IA usan curvas (`blob`: forma cerrada de curvas suaves; `curve`: trazo curvo), hasta 30 piezas, ojos con brillo, mejillas rosadas, barrigas y manchas en tonos claros. Todos los rellenos (también los 40 dibujos propios) llevan textura de cera. Al estrenar el estilo se subió la versión de la caché (`fig:v2:` en KV, `ys:fig:v3` en el navegador): cada palabra se vuelve a dibujar una vez, en el estilo nuevo, la primera vez que se nombra.

**Sembrar el estilo nuevo (`/semilla`).** Para no esperar a que cada palabra salga en un cuento, abre en el ordenador `https://TU-DOMINIO/semilla/?codigo=EL-CODIGO` (la página no está enlazada en la app) y pulsa **Empezar**: pide una a una ~200 palabras de cuento (`lib/seed-words.js`), enseña cada dibujo y un resumen al final. Se puede parar y seguir otro día (salta lo ya hecho). Si sale un aviso de límite (429), de código (401) o de servicio caído (503), se para: lo hecho queda guardado. Gasta unas 200 de las `DAILY_FIGURE_CAP` (300) figuras nuevas del día (unos 2/3) y comparte el límite de 20 peticiones por minuto con la app: mejor sembrar cuando nadie está contando un cuento. Si se para por el límite, la página dice si hay que esperar un minuto o volver mañana. Con Sonnet, calcula unos 2–4 céntimos por figura (a medir): sembrar todo puede costar 4–8 $, así que revisa el límite mensual de la consola antes (ver abajo).

## Entiende el cuento (fase 1b)

Al terminar cada frase (resultado final de la voz, o frase escrita) de 3 palabras o más, la app envía a `/api/understand` esa frase, la anterior y la lista de lo dibujado (sin nombres de dispositivo ni el cuento entero). La respuesta es una lista corta de operaciones que **solo añaden o enriquecen**, nunca borran:

- **name**: "un perro que se llamaba Toby" → Toby es ese perro. Después, "Toby" funciona como "el perro" (para "sobre", "junto a", "caminamos hacia Toby"). Los personajes con nombre no desaparecen aunque haya muchos dibujos y, si están fuera de la vista, vuelven al nombrarlos.
- **color**: colores que la tabla local no sabe ("de color aguacate").
- **detail**: "un monstruo con tres ojos" → la figura se redibuja en su sitio con tres ojos. Es una variante con IA guardada aparte (`fig:v2:monstruo|ojos tres`, 90 días en KV); también vale para los dibujos propios ("un perro con sombrero"), que viajan como referencia para que se parezca al de siempre.
- **add**: lo que la vía rápida no vio ("y había dinosaurios").

Detalles: Claude **Haiku 5.5** (rápido y barato, `effort: low`, 700 tokens, 4,5 s como mucho en el Worker), una frase en vuelo como mucho (las demás esperan en orden), 4 s de espera en el navegador y silencio ante cualquier error. Límites: 15 frases por minuto por código y red (`UNDERSTAND_LIMITER`; en IPv6 cuenta el prefijo /64 entero, igual que en las figuras) y `UNDERSTAND_DAILY_CAP` (3000) al día en total, con un contador aproximado en KV (`count:und:<fecha>`, que cada isolate actualiza cada 20 frases); al pasarlo la comprensión calla hasta el día siguiente. Las variantes con detalle tienen su propio tope, `VARIANT_DAILY_CAP` (60 al día, `count:var:<fecha>`), aparte de las 300 figuras. El Worker no guarda ni registra frases ni nombres. Sin clave usa Workers AI (`@cf/openai/gpt-oss-120b`); con `MOCK_AI=1`, unas reglas de prueba.

**Nombres y caché global.** Un detalle nunca lleva nombres a KV: "el collar de Toby" se guarda como variante `perro|collar` (se quitan los nombres registrados y las palabras con mayúscula). Una palabra desconocida con mayúscula a mitad de frase ("la Lucía corría") no se pide como figura: se espera a la comprensión, y solo se dibuja si esta dice que es una cosa. La voz del navegador suele escribir en minúscula: entonces no se puede saber y todo funciona como antes. Las palabrotas suaves ("caca", "tonto"…) nunca se aceptan como nombre.

**Personajes.** La ficha de cada personaje con nombre (figura, tinte, detalle, semilla y escala) se guarda **solo en este dispositivo** (`localStorage`, `ys:personajes:v1`). "Hoja nueva" borra la escena, no los personajes: al decir "Toby" en otro cuento vuelve el mismo Toby, idéntico. Para olvidarlos: **Palabras que sabe dibujar y trucos → Olvidar personajes**.

## Probar en local con el Worker (`npm run preview`)

```bash
cp .dev.vars.example .dev.vars   # MOCK_AI=1, FAMILY_CODES=dev: figuras de prueba sin clave ni red
npm run preview                  # next build && wrangler dev → http://localhost:8787/?codigo=dev
```

`.dev.vars` guarda secretos locales y **nunca** se sube a git. Para probar con IA de verdad, quita `MOCK_AI=1`: sin clave usa Workers AI (necesita `npx wrangler login`), con `ANTHROPIC_API_KEY` usa Claude.

`npm run dev` sigue sirviendo solo la interfaz, sin `/api`: la app funciona en modo local (solo las palabras de la lista).

## Publicar en Cloudflare Workers (gratis)

Un solo Worker sirve la web estática (`/out`) y la API (`/api/*`). Toda la configuración está en `wrangler.jsonc`.

1. Inicia sesión: `npx wrangler login`.
2. Crea el almacén de figuras y pega el `id` que te devuelve en `kv_namespaces` de `wrangler.jsonc` (donde pone `<pendiente>`):
   ```bash
   npx wrangler kv namespace create FIGURES
   ```
3. Guarda los secretos (se piden por teclado, no se escriben en ningún archivo):
   ```bash
   npx wrangler secret put FAMILY_CODES        # códigos separados por comas, p. ej. abuela-luna,casa-sol
   npx wrangler secret put ANTHROPIC_API_KEY   # opcional: solo si quieres Claude en vez de Workers AI
   ```
4. Publica: `npm run build && npx wrangler deploy`. Abre la URL `*.workers.dev` en el móvil, permite el micrófono y a contar.
5. En `vars` de `wrangler.jsonc`: `DAILY_FIGURE_CAP` (figuras nuevas al día, 300) y `ALLOWED_ORIGINS` (orígenes permitidos separados por comas; vacío = no se comprueba). **Al publicar, pon en `ALLOWED_ORIGINS` el dominio real de la app** (p. ej. `https://your-story.TU-CUENTA.workers.dev` o `https://tu-dominio.com`, sin barra final) y vuelve a publicar: vacío solo vale para desarrollo local. Ya viene puesto `https://your-bedtime-story.davidcueva-dico.workers.dev` (en local, `.dev.vars` lo deja vacío).

**Entorno de pruebas** (`preview`): tiene su propio KV y sus propios secretos. Crea el KV con `npx wrangler kv namespace create FIGURES --env preview`, pega el id en `env.preview`, repite el paso 3 con `--env preview` (con un código de familia distinto) y publica con `npx wrangler deploy --env preview`.

**Límite de gasto** (solo con Claude): usa una clave de un workspace propio y pon en la consola de Anthropic (**Settings → Limits**) un límite de gasto mensual de **10 $**. Es el último cortafuegos: además, el Worker limita a 20 figuras y 15 frases por minuto por código y dirección IP (en IPv6, por prefijo /64), a 3000 frases y 60 variantes al día, y a `DAILY_FIGURE_CAP` figuras nuevas al día en total. Cada palabra nueva se paga una sola vez (luego sale de la caché); un cuento típico cuesta céntimos.

## Subir a GitHub por primera vez

```bash
cd your-story
git init
git add .
git commit -m "Your Story: app que dibuja mientras cuentas un cuento"
git branch -M main
git remote add origin https://github.com/USUARIO/your-story.git
git push -u origin main
```

## Añadir palabras nuevas

1. Dibuja la figura en `lib/figures.js` dentro de una caja de 100×100 (el suelo es y=100) con `S()` (forma con relleno; la textura de cera se pone sola) y `L()` (línea). Indica `band` (`sky`, `ground`, `water`) y `size` (alto en píxeles).
2. Añade la palabra y sus variantes (diminutivos, sinónimos) en `WORDS` de `lib/vocab.js`, sin tildes.

## Navegadores

Chrome y Edge (Android, Windows, Mac), Safari (iPhone, iPad, Mac). Firefox no trae reconocimiento de voz.
