# Juegos Gratis — extensión para Brave

Detecta juegos gratis y los reclama **con las sesiones que ya tienes abiertas en Brave**.
No guarda contraseñas ni claves de doble factor.

| Tienda | Modo | Cómo |
|---|---|---|
| Epic Games | Automático | Botón "Get" → checkout → **verifica total 0** → "Place Order" → recarga y confirma "In Library" |
| GOG | Automático | Banner de regalo en la portada → `/giveaway/claim` (respuesta JSON) |
| Steam | Automático | Solo `AddFreeLicense` con -100% o precio Free. Ese endpoint agrega licencias gratis; nunca pasa por el carrito |
| itch.io | Automático | Solo "Download or claim" con 100% de descuento → `download_url` → formulario de reclamo |
| Ubisoft | Asistido | Abre la página al frente, resalta el botón en verde y te avisa. No hace clic |
| Rockstar y otros sitios | Solo aviso | Fanatical, Alienware, IndieGala y similares piden registrarse en su sitio: te llega el enlace |

## Catálogo: juegos gratis que no son "regalo" (asistente)

Además de los regalos anunciados, la extensión busca juegos gratis según **tus filtros**
(popup → **Asistente**, o `brave://extensions` → Juegos Gratis → Opciones). Siete pasos:
tiendas · qué buscar · calidad · géneros · contenido +18 · ritmo · **vista previa** (en modo prueba).

| Tienda | Qué busca | Cómo agrega |
|---|---|---|
| Steam | Promos -100% sin anunciar, recién publicados gratis, catálogo gratis existente (de mejor a peor nota; se repasa cada semana para pescar los que pasaron a gratis) y DLC gratis **solo de juegos que ya tienes** | Licencia gratis (`addfreelicense`), con tope por revisión y verificación contra tu cuenta |
| GOG | Catálogo gratis (API pública) con nota, reseñas, géneros y +18 | Solo si la página muestra "añadir a la biblioteca"; si solo hay carrito, queda como "Hazlo tú". **Nunca toca el carrito** |
| itch.io | Juegos al 100% (feeds RSS), por etiqueta, excluyendo géneros | Flujo de reclamo normal |
| Epic | Free-to-play permanentes (página "browse") | Checkout con guardia de precio 0; tope bajo (captcha) |

**Juegos nuevos de Steam sin reseñas: puntaje de calidad.** Cada señal cumplida suma 1 punto y el juego
entra si llega al mínimo (por defecto 3): jugadores conectados ahora (≥500; desde 2.500 cuenta doble), **estilo favorito** (alguna de tus
etiquetas entre las 10 principales del juego: ETR, MMORPG, supervivencia, zombis, carreras, conducción,
construcción de bases y ciudades, colonias, mitología, gran estrategia, 4X, sandbox, fabricación, y cooperativos /
de fiesta / multijugador local / pantalla dividida; editable),
editora o estudio de una lista de grandes (editable), interfaz en ≥12 idiomas, voces en ≥3 idiomas, franquicia,
Metacritic ≥70 (dato de la propia Steam), Steam Deck verificado (apagado) y, solo en promos, precio normal ≥ US$15.
Calibrado con datos reales: Project Zomboid, RimWorld, Valheim, 7 Days to Die, Palworld, Forza Horizon 5 y
Motorsport, Age of Mythology Retold, Age of Empires II, Elder Scrolls Online, Lost Ark, Manor Lords y Dune
Awakening entran (3–6 puntos), y de cooperativos y fiesta: It Takes Two, Overcooked 2, Deep Rock Galactic,
Phasmophobia, Lethal Company, Pummel Party, Party Animals, Ultimate Chicken Horse y Stumble Guys; indies pequeños con 13–18 jugadores quedan en 0–1. Los que no llegan se re-evalúan
a los 3 días.

Notas:
- Steam: las búsquedas corren en una pestaña de Steam con tu sesión, así respetan tu región y tu
  configuración de contenido. Para ver juegos +18 actívalo tú en Steam → Preferencias de la tienda.
- Steam limita las búsquedas (responde 429): la extensión va despacio y, si Steam pide esperar, pausa 45 min.
- Algunos free-to-play de Steam no tienen licencia gratuita en la tienda (se agregan solo al jugarlos
  desde el cliente): esos se saltan.
- itch.io: los juegos gratis normales no se pueden "agregar a la biblioteca"; solo los de pago al 100%.
- Si cambias los filtros, lo pendiente se vuelve a evaluar con los nuevos (lo ya agregado no se toca).
- Con el catálogo activo, cada revisión (cada 6 h) usa la ventana de trabajo varios minutos: búsquedas
  lentas en Steam, páginas de GOG, checkouts de Epic. No toma el foco, pero la ventana aparece.
- Primera vez de verdad: deja Steam en ~5 licencias por revisión y revisa
  `store.steampowered.com/account/licenses/` para ver lo que agregó.

## Instalar en Brave

1. Abre `brave://extensions`.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. **Cargar descomprimida** → elige la carpeta de este proyecto (la que tiene `manifest.json`).
4. Fija el ícono (el regalo verde) en la barra.
5. En Windows: Configuración → Sistema → Notificaciones → permite las de **Brave**.

Para actualizar tras un cambio en el código: botón ↻ de la extensión en `brave://extensions`.

## Primera vez (modo prueba)

La extensión arranca en **modo prueba**, que no reclama nada:
- **Epic**: pulsa "Get" para abrir el checkout, verifica que el total sea 0 y **no** confirma el pedido.
  Si Epic pide aceptar su EULA, no lo acepta (eso queda para el reclamo real).
- **GOG, Steam, itch.io**: comprueban sesión, propiedad y precio, y se detienen antes de reclamar.
- **Ubisoft**: no abre nada.

1. Inicia sesión en Brave en Epic, GOG, Steam e itch.io **antes** de cargar la extensión
   (al minuto de instalarla lanza sola una primera revisión).
2. Abre el popup → **Revisar ahora**. Se abre una ventana aparte y recorre los juegos.
3. Revisa los estados: lo esperado es **Prueba OK** en los automáticos.
   - *Sin sesión*: falta iniciar sesión en esa tienda.
   - *Bloqueado: no es 0*: la guardia de precio detuvo el clic (bien hecho si no era gratis).
   - *Falló*: mira la nota y el Registro.
4. Si todo sale bien: Ajustes → desmarca **Modo prueba** → Guardar → **Revisar ahora**.

Después revisa sola cada 6 horas (ajustable) mientras Brave esté abierto, y al abrir Brave.

## Fuentes de detección (sin iniciar sesión)

- **Epic**: API oficial `freeGamesPromotions` (trae el precio confirmado).
- **GOG**: HTML de la portada (`id="giveaway"`).
- **GamerPower**: `gamerpower.com/api/giveaways?platform=pc&type=game`. Cada enlace se resuelve a la tienda real.
  Los regalos de "Steam" en GamerPower suelen ser claves en sitios de terceros, por eso quedan como "solo aviso".

## Seguridad

- **Guardia de precio 0** en cada tienda antes de cualquier clic. En Epic lee el "Total" del checkout
  y toma el primer importe después de esa etiqueta (probado con HTML de prueba en USD, COP, EUR y "Free",
  no con el checkout real de Epic). Si no encuentra el total, solo sigue si la API de Epic confirmó precio 0.
- Permisos de host limitados a: gamerpower.com, epicgames.com, gog.com, store.steampowered.com, itch.io,
  ubisoft.com. No lee otras páginas.
- No envía datos a ningún servidor propio. Todo queda en `chrome.storage.local` del navegador.

## Panel de actividad (popup)

Arriba del popup siempre dice qué se está ejecutando: revisión automática, revisión que pediste, reclamo de un
juego o vista previa del asistente; etapa, paso actual y desde cuándo; qué espera (p. ej. captcha de Epic con
cuenta regresiva) y si lleva más de 4 min sin avanzar. Botones: **Detener** (para al terminar el paso), **Forzar
detención** (reinicia la extensión) y, si el proceso de fondo no contesta en 4 s, **Reiniciar extensión**.
«Revisar ahora», «Intentar ahora» y la vista previa detienen una revisión automática en curso.

Mantenimiento: subir `VERSION_CODIGO` en `src/storage.js` en cada cambio; el popup y el asistente comparan
versión con el proceso de fondo y recargan la extensión solos si no coincide.

## Estados que no requieren acción

- **Terminó**: la promo acabó (la tienda ya lo vende o la fuente dejó de listarla más de 12 h).
- **Gratis para jugar** (Steam): free-to-play sin licencia web; solo se agregan instalándolos (botón «Instalar en Steam»).
- **GOG · agrégalos tú**: gratis solo vía carrito con total 0; la extensión nunca toca el carrito.
- Demos: no entran al catálogo.

## Limitaciones conocidas

- Solo trabaja con **Brave abierto**. Los regalos duran días, así que basta abrirlo de vez en cuando.
- **Captcha de Epic**: casi siempre aparece. En las revisiones automáticas no espera: te avisa y lo deja en
  «Requieren tu atención»; al pulsar «Intentar ahora» la ventana pasa al frente y tienes 3 minutos.
- Los clics son sintéticos (desde la extensión). Si Epic llegara a ignorarlos, el siguiente paso es usar
  clics "reales" con `chrome.debugger` (muestra una barra de aviso de depuración).
- Los selectores dependen del HTML de cada tienda: si cambian, hay que ajustarlos en `src/stores/`.
- Steam: no reclama "fines de semana gratis" ni free-to-play (no son para siempre). Alternativa
  más completa para Steam: ArchiSteamFarm + plugin FreePackages.

## Estructura

```
manifest.json          MV3, permisos
background.js          orquestador: alarmas, detección, cola de reclamos, avisos
src/storage.js         ajustes, estados, registro
src/sources.js         Epic API, GOG, GamerPower
src/tabs.js            ventana de trabajo, inyección de funciones, esperas
src/stores/epic.js     Epic (con guardia de total 0 en el checkout)
src/stores/gog.js      GOG
src/stores/steam.js    Steam (AddFreeLicense)
src/stores/itch.js     itch.io (flujo de ItchClaim)
src/stores/assisted.js Ubisoft (asistido)
src/catalog/steam.js   catálogo de Steam (búsqueda, filtros, GetItems, licencias, DLC)
src/catalog/others.js  catálogo de GOG, itch.io y Epic
wizard/                asistente de filtros (página de opciones)
popup/                 interfaz
```

Créditos de ideas (no de código): vogler/free-games-claimer (API de Epic, `/giveaway/claim` de GOG,
selectores de Epic) y Smart123s/ItchClaim (flujo de itch.io).
