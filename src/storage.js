// Estado persistente de la extensión (chrome.storage.local).

export const STORES = {
  epic: { name: 'Epic Games', auto: true },
  gog: { name: 'GOG', auto: true },
  steam: { name: 'Steam', auto: true },
  itch: { name: 'itch.io', auto: true },
  ubisoft: { name: 'Ubisoft', auto: false }, // asistido: abre la página y avisa
  rockstar: { name: 'Rockstar', auto: false }, // solo aviso
  otro: { name: 'Otros sitios', auto: false }, // Fanatical, Alienware, IndieGala...: solo aviso
};

// Cooperativos, cooperativos en línea/locales, multijugador local, fiesta, 4 jugadores en local, pantalla dividida, grupo, campañas cooperativas
export const COOP_FIESTA = [1685, 3843, 3841, 7368, 7178, 4840, 10816, 7108, 4508];

// Versión del código. SUBIRLA en cada cambio: las páginas (popup, asistente) cargan el código nuevo del disco
// al abrirse, pero el servicio de fondo sigue con el viejo hasta recargar la extensión. Si no coinciden, se recarga sola.
export const VERSION_CODIGO = '2026-12-14.13';

// Llamar desde una página con la respuesta de {cmd:'estado'}. Devuelve true si todo coincide;
// si no, recarga la extensión (una vez por minuto como máximo) y, si se pide, reabre esa página después.
export async function asegurarVersion(estado, reabrir = null) {
  if (estado?.codigo === VERSION_CODIGO) return true;
  const { recargaVersion } = await chrome.storage.local.get('recargaVersion');
  if (recargaVersion && Date.now() - recargaVersion.t < 60000) return false; // ya se intentó: no entrar en bucle
  await chrome.storage.local.set({ recargaVersion: { t: Date.now(), reabrir } });
  chrome.runtime.reload();
  return false;
}

export const DEFAULT_SETTINGS = {
  modoPrueba: true, // llega hasta antes de reclamar; se apaga a mano tras la primera prueba
  intervaloHoras: 6,
  ventanaVisible: true, // abre los reclamos en una ventana aparte sin robar el foco
  cerrarPestanas: true, // cierra la pestaña si todo salió bien
  gogDesuscribir: false, // GOG te suscribe al boletín al reclamar; si true, lo desmarca
  tiendas: Object.fromEntries(Object.keys(STORES).map(k => [k, true])),
  // Catálogo: juegos gratis permanentes / nuevos / promos sin anunciar, según tus filtros (asistente)
  catalogo: {
    configurado: false, // se vuelve true al guardar el asistente; antes no busca nada
    steam: {
      on: true,
      promos: true, // -100% "gratis para siempre" aunque no se anuncien
      nuevos: true, // recién publicados gratis
      existentes: true, // catálogo ya gratis, de mejor a peor nota, poco a poco
      dlc: true, // DLC gratis solo de juegos que ya tienes
      minPct: 80, minResenas: 500, // filtro para "existentes"
      nuevosMinPct: 0, nuevosMinResenas: 0, // filtro para "nuevos" (casi no tienen reseñas)
      // Puntaje de calidad para juegos nuevos (sin depender de reseñas): cada señal cumplida suma 1
      calidad: {
        on: true,
        minPuntos: 3, // calibrado: Zomboid, RimWorld, Valheim, Forza, Age of Mythology, ESO, Lost Ark entran; indies pequeños no
        aPromos: false, // aplicarlo también a las promos -100%
        sinAccesoAnticipado: false, // descartar acceso anticipado (requisito, no punto)
        jugadores: { on: true, min: 500, minDoble: 2500 }, // conectados ahora; desde minDoble cuenta 2 puntos
        // Estilo favorito: alguna de estas etiquetas entre las 10 principales del juego
        // (ETR, MMORPG, supervivencia, zombis, carreras, conducción, construcción, colonias, mitología, gran estrategia, 4X, sandbox, fabricación
        //  + v2: cooperativos y de fiesta para jugar con amigos)
        generos: { on: true, top: 10, v: 2, tags: [1676, 1754, 1662, 1100689, 1659, 699, 1644, 1100687, 7332, 4328, 220585, 16094, 4364, 1670, 3810, 1702, ...COOP_FIESTA] },
        editoras: { on: true, lista: [
          'Valve', 'Electronic Arts', 'Ubisoft', 'Sony Interactive Entertainment', 'PlayStation Publishing', 'Xbox Game Studios',
          'Microsoft', 'Bethesda', 'Activision', 'Blizzard', 'Bandai Namco', 'Square Enix', 'Capcom', 'SEGA', 'Konami',
          'Warner Bros', '2K', 'Rockstar Games', 'CD PROJEKT', 'Paradox Interactive', 'NetEase', 'Level Infinite', 'Tencent',
          'KRAFTON', 'NEXON', 'Smilegate', 'Pearl Abyss', 'Wargaming', 'Gaijin', 'Riot Games', 'Epic Games', 'HoYoverse', 'Amazon Game',
          'World\'s Edge', 'Playground Games', 'Turn 10', 'ZeniMax', 'Coffee Stain',
          'Kuro Games', 'Grinding Gear Games', 'Hi-Rez', 'Digital Extremes', 'Bungie', 'Amazon Games', 'THQ Nordic', 'PLAION',
          'Deep Silver', 'Focus Entertainment', 'Devolver Digital', 'Annapurna', 'Team17', 'Kakao Games', 'Gearbox', 'NCSOFT',
          'Netmarble', 'Com2uS', 'Perfect World', 'Gameforge', 'Embark Studios', 'Respawn', 'FromSoftware', 'KOEI TECMO',
          'Hooded Horse', 'Raw Fury', 'Arc Games', 'Infold', 'Lilith Games', 'Seasun', 'Hypergryph', 'GRAVITY', 'Bandai Namco Online',
          'Nacon', '505 Games', 'Larian', 'Remedy', 'IO Interactive', 'Funcom', 'Frontier', 'Saber Interactive', 'Kalypso',
          'Microids', 'TiMi', 'Lightspeed', 'Garena', 'Moonton', 'Shift Up', 'Neowiz', 'Studio Wildcard', 'Facepunch', 'Klei',
        ] },
        idiomas: { on: true, min: 12 }, // idiomas de interfaz (un indie pequeño suele tener pocos)
        voces: { on: true, min: 3 }, // idiomas con voces completas
        deck: { on: false }, // Steam Deck verificado (señal débil: muchos indies lo tienen)
        franquicia: { on: true }, // pertenece a una franquicia
        precio: { on: true, minUSD: 15 }, // promos: precio normal en USD
        metacritic: { on: true, min: 70 }, // nota de la crítica según Steam
      },
      tagsIncluir: [], tagsExcluir: [], // ids de etiquetas de Steam
      // Descriptores de contenido permitidos: 1 desnudez/sexual leve, 2 violencia/sangre,
      // 3 solo adultos sexual, 4 desnudez/sexual frecuente, 5 contenido maduro general
      adultos: { 1: true, 2: true, 3: false, 4: false, 5: true },
      max: 15, // licencias por revisión
    },
    gog: { on: true, minNota: 4, minResenas: 50, generos: [], incluir18: false, max: 5 },
    itch: { on: true, tags: [], excluir: [], max: 10 }, // solo juegos al 100% (reclamables)
    epic: { on: false, orden: 'releaseDate', max: 3 }, // va por checkout: tope bajo a propósito
  },
};

// Estados de un juego
export const S = {
  NUEVO: 'nuevo',
  RECLAMADO: 'reclamado',
  YA_TENIAS: 'ya-tenias',
  PRUEBA: 'prueba', // modo prueba: todo listo, no se hizo clic
  MANUAL: 'manual', // necesita que lo hagas tú
  SIN_SESION: 'sin-sesion',
  CAPTCHA: 'captcha',
  NO_GRATIS: 'no-gratis', // la guardia de precio 0 lo bloqueó
  REGION: 'region',
  TERMINADO: 'terminado',
  FALLA: 'falla',
  IGNORADO: 'ignorado',
};

// Estados que se vuelven a intentar en la siguiente revisión
export const REINTENTABLES = new Set([S.NUEVO, S.PRUEBA, S.SIN_SESION, S.CAPTCHA, S.FALLA]);
export const MAX_INTENTOS = 4;

const get = async (k, def) => (await chrome.storage.local.get(k))[k] ?? def;
const set = (k, v) => chrome.storage.local.set({ [k]: v });

export async function getSettings() {
  const s = await get('settings', {});
  const dc = DEFAULT_SETTINGS.catalogo, sc = s.catalogo || {};
  const catalogo = { ...dc, ...sc };
  for (const k of ['steam', 'gog', 'itch', 'epic']) catalogo[k] = { ...dc[k], ...(sc[k] || {}) };
  catalogo.steam.adultos = { ...dc.steam.adultos, ...(sc.steam?.adultos || {}) };
  let sq = sc.steam?.calidad || {};
  const dq = dc.steam.calidad;
  // Sección guardada vacía (asistente nuevo con servicio de fondo viejo): mínimo 0 es imposible desde el asistente → valores recomendados
  if (sc.steam?.calidad && !(Number(sq.minPuntos) >= 1)) sq = {};
  catalogo.steam.calidad = { ...dq, ...sq };
  // Ajustes guardados antes de existir «estilo favorito»: se adoptan los nuevos valores recomendados
  if (sc.steam?.calidad && !sq.generos) { delete sq.minPuntos; catalogo.steam.calidad.minPuntos = dq.minPuntos; }
  // Lista de estilo guardada antes de la v2: se le suman los cooperativos y de fiesta sin quitar nada
  if (sq.generos && (sq.generos.v || 1) < 2) sq.generos = { ...sq.generos, v: 2, tags: [...new Set([...(sq.generos.tags || []), ...COOP_FIESTA])] };
  for (const k of ['jugadores', 'generos', 'editoras', 'idiomas', 'voces', 'deck', 'franquicia', 'precio', 'metacritic']) catalogo.steam.calidad[k] = { ...dq[k], ...(sq[k] || {}) };
  return { ...DEFAULT_SETTINGS, ...s, tiendas: { ...DEFAULT_SETTINGS.tiendas, ...(s.tiendas || {}) }, catalogo };
}
export const saveSettings = s => set('settings', s);

export const getItems = () => get('items', {});
export const saveItems = items => set('items', items);

export async function updateItem(key, patch) {
  const items = await getItems();
  if (!items[key]) return null;
  items[key] = { ...items[key], ...patch };
  await saveItems(items);
  return items[key];
}

export async function log(msg, key = null) {
  const l = await get('log', []);
  l.unshift({ t: Date.now(), key, msg });
  await set('log', l.slice(0, 300));
  console.log('[juegos-gratis]', msg);
}
export const getLog = () => get('log', []);

export const getMeta = () => get('meta', {});
export async function setMeta(patch) {
  await set('meta', { ...(await getMeta()), ...patch });
}
