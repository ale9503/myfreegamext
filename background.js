// Orquestador: detecta regalos, decide qué reclamar y maneja la pestaña de trabajo.
import {
  STORES, S, REINTENTABLES, MAX_INTENTOS, DEFAULT_SETTINGS, VERSION_CODIGO,
  getSettings, getItems, saveItems, updateItem, log, getLog, getMeta, setMeta, saveSettings,
} from './src/storage.js';
import { fromEpic, fromGog, fromGamerPower } from './src/sources.js';
import { openTab, closeTab, sleep } from './src/tabs.js';
import { claimEpic } from './src/stores/epic.js';
import { claimGog } from './src/stores/gog.js';
import { claimSteam } from './src/stores/steam.js';
import { claimItch } from './src/stores/itch.js';
import { claimUbisoft } from './src/stores/assisted.js';
import { runSteamCatalog, steamTags } from './src/catalog/steam.js';
import { CASOS, capturar, marcarRevisado } from './src/vivos.js';
import { runGogCatalog, runItchCatalog, runEpicCatalog, gogCatalogo, itchCatalogo } from './src/catalog/others.js';

const ALARM = 'revisar';
const NOMBRE_TIPO = { alarma: 'Revisión automática', manual: 'Revisión que pediste', reclamo: 'Reclamo de un juego', previa: 'Vista previa del asistente' };

// Un service worker recién arrancado no puede tener nada en curso: si quedó una actividad registrada,
// se cortó (Brave reinició el proceso de fondo, se recargó la extensión o la detuviste a la fuerza).
(async () => {
  const { actividad, forzado } = await chrome.storage.local.get(['actividad', 'forzado']);
  if (actividad) {
    const porTi = forzado && Date.now() - forzado < 60000;
    await chrome.storage.local.set({
      actividad: null, forzado: null,
      ultima: { tipo: actividad.tipo, inicio: actividad.inicio, fin: actividad.latido || Date.now(),
        resultado: porTi ? 'detenida a la fuerza por ti' : 'cortada: se reinició el proceso de fondo (lo pendiente se hace en la próxima)' },
    });
    await log(porTi ? 'Detuviste a la fuerza la actividad en curso.' : `Se cortó «${NOMBRE_TIPO[actividad.tipo] || actividad.tipo}» porque se reinició el proceso de fondo.`);
  }
  await setMeta({ corriendo: false });
  // Una vez: regalos «no-gratis» que en realidad son promos terminadas, y demos que entraron al catálogo de GOG
  const { limpieza1 } = await chrome.storage.local.get('limpieza1');
  if (!limpieza1) {
    const items = await getItems();
    let n = 0;
    for (const [k, it] of Object.entries(items)) {
      if (it.source !== 'catalogo' && it.status === S.NO_GRATIS && /Buy Now|descuento "ninguno"/i.test(it.note || '')) {
        it.status = S.TERMINADO; it.note = `La promo terminó: la tienda ya lo vende (${it.note})`; n++;
      } else if (it.source === 'catalogo' && it.store === 'itch' && it.status === S.NO_GRATIS && /Download Now/i.test(it.note || '')) {
        it.status = S.IGNORADO; it.note = 'Se descarga gratis sin reclamar: itch no lo guarda en tu biblioteca'; n++;
      } else if (it.source === 'catalogo' && it.store === 'gog' && it.status === S.MANUAL && /\bdemo\b/i.test(it.title || '')) {
        delete items[k]; n++;
      }
    }
    await saveItems(items);
    await chrome.storage.local.set({ limpieza1: Date.now() });
    if (n) await log(`Limpieza: ${n} regalos terminados o demos ya no figuran como pendientes.`);
  }
})();
const CLAIMERS = { epic: claimEpic, gog: claimGog, steam: claimSteam, itch: claimItch, ubisoft: claimUbisoft };

// ---------- avisos ----------
const notifUrls = {};
async function notify(title, message, url = null) {
  const id = `n${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  if (url) notifUrls[id] = url;
  await chrome.notifications.create(id, { type: 'basic', iconUrl: 'icons/128.png', title, message: message || ' ', priority: 1 });
}
chrome.notifications.onClicked.addListener(id => {
  const url = notifUrls[id];
  if (url) chrome.tabs.create({ url });
  chrome.notifications.clear(id);
});

// ---------- programación ----------
async function schedule() {
  const s = await getSettings();
  await chrome.alarms.clear(ALARM);
  await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: Math.max(1, s.intervaloHoras) * 60 });
}
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  // Al actualizarse (recarga) se conserva la próxima revisión programada: no lanzar una completa al minuto
  if (reason !== 'update' || !(await chrome.alarms.get(ALARM))) await schedule();
  if (reason === 'install') await log('Extensión instalada. Modo prueba activado: revisa el popup antes de apagarlo.');
  // Recarga automática por versión desactualizada: reabrir la página que la pidió
  const { recargaVersion } = await chrome.storage.local.get('recargaVersion');
  if (recargaVersion?.reabrir && Date.now() - recargaVersion.t < 60000) {
    await chrome.storage.local.set({ recargaVersion: { t: recargaVersion.t, reabrir: null } });
    chrome.tabs.create({ url: chrome.runtime.getURL(recargaVersion.reabrir) });
  }
});
chrome.runtime.onStartup.addListener(async () => {
  await setMeta({ corriendo: false }); // por si el navegador se cerró a mitad de una revisión
  await schedule();
});
chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) run('alarma'); });

// ---------- detección ----------
async function detect() {
  const meta = await getMeta();
  const cache = meta.gpCache || {};
  const found = [];
  const errores = [];
  const fuentesOk = new Set(); // fuentes que respondieron bien: lo que ya no traen, terminó
  for (const [nombre, src, fn] of [['Epic', 'epic-api', () => fromEpic()], ['GOG', 'gog', () => fromGog()], ['GamerPower', 'gamerpower', () => fromGamerPower(cache)]]) {
    try { found.push(...await fn()); fuentesOk.add(src); } catch (e) { errores.push(`${nombre}: ${e.message}`); }
  }
  const inicioEscaneo = Date.now();
  await setMeta({ gpCache: cache });
  if (errores.length) await log(`Fuentes con error: ${errores.join(' · ')}`);

  const items = await getItems();
  const primeraVez = !meta.primerEscaneo;
  const nuevos = [];
  for (const g of found) {
    const prev = items[g.key];
    if (prev) {
      // Epic API manda sobre GamerPower (trae precio verificado)
      items[g.key] = { ...prev, endDate: g.endDate || prev.endDate, verifiedFree: prev.verifiedFree || g.verifiedFree, visto: Date.now() };
      continue;
    }
    const auto = STORES[g.store]?.auto;
    const abrir = (auto || g.store === 'ubisoft') && !g.sinUrl; // Ubisoft: se abre asistido; sin URL real: solo aviso
    items[g.key] = {
      ...g, status: abrir ? S.NUEVO : S.MANUAL, tries: 0, firstSeen: Date.now(), visto: Date.now(),
      // En el primer escaneo, los regalos de sitios de terceros se marcan como vistos sin avisar
      avisado: primeraVez && !abrir,
    };
    nuevos.push(items[g.key]);
  }
  // Vencidos: por fecha, o porque su fuente respondió y ya no lo lista como activo
  const abiertos = new Set([...REINTENTABLES, S.NO_GRATIS, S.MANUAL]);
  for (const it of Object.values(items)) {
    if (it.source === 'catalogo' || !abiertos.has(it.status)) continue;
    if (it.endDate && new Date(it.endDate) < new Date()) { it.status = S.TERMINADO; it.note = 'La promo terminó'; }
    else if (fuentesOk.has(it.source) && (it.visto || it.firstSeen || 0) < inicioEscaneo - 12 * 3600e3) { it.status = S.TERMINADO; it.note = 'La promo ya no aparece como activa'; }
  }
  await saveItems(items);
  await setMeta({ primerEscaneo: true });
  return nuevos;
}

// ---------- catálogo (asistente) ----------
const CATALOGOS = { steam: runSteamCatalog, gog: runGogCatalog, itch: runItchCatalog, epic: runEpicCatalog };
const catalogApi = {
  capturar,
  getItems, saveItems, getMeta, setMeta,
  getVistos: async () => (await chrome.storage.local.get('steamVistos')).steamVistos || {},
  saveVistos: v => chrome.storage.local.set({ steamVistos: v }),
};

async function runCatalogos(settings, tabRef, interactivo, { solo = null, dry = settings.modoPrueba, maxPrueba = null } = {}) {
  const resumen = {};
  for (const [store, fn] of Object.entries(CATALOGOS)) {
    if (solo && store !== solo) continue;
    if (cancelar) break;
    const cfg = { ...settings.catalogo[store] };
    if (!cfg.on || settings.tiendas[store] === false) continue;
    if (maxPrueba) cfg.max = Math.max(cfg.max, maxPrueba);
    if (!tabRef.id) tabRef.id = await openTab('about:blank', { ventanaVisible: settings.ventanaVisible });
    const ctx = { tabId: tabRef.id, dry, settings, interactivo, notify: (t, m) => notify(t, m), cancelado: () => cancelar, esperando, progreso: p => progreso(`Catálogo de ${STORES[store].name}: ${p}`) };
    await progreso(`Catálogo de ${STORES[store].name}`, `Catálogo de ${STORES[store].name}`);
    try {
      const r = await fn(cfg, ctx, catalogApi);
      resumen[store] = r;
      const partes = [r.agregados && `${r.agregados} agregados`, r.prueba && `${r.prueba} en prueba`, r.manual && `${r.manual} para hacer tú`, r.f2p && `${r.f2p} gratis para jugar (se agregan al instalarlos)`,
        r.rechazados && `${r.rechazados} descartados por filtros`, r.sinSesion && 'sin sesión', r.limite && 'límite de Steam', r.nota, r.error && `falló: ${r.error}`].filter(Boolean);
      await log(`Catálogo ${STORES[store].name}: ${partes.join(' · ') || 'nada nuevo'}`);
    } catch (e) {
      resumen[store] = { error: e.message };
      await log(`Catálogo ${STORES[store].name}: error ${e.message}`);
    }
  }
  return resumen;
}

// ---------- reclamo ----------
// ---------- actividad: qué se está ejecutando (el popup lo muestra siempre) ----------
// Solo puede haber una a la vez. Se publica en storage 'actividad' en cada paso y cada 15 s (latido),
// para que el popup sepa qué es, en qué va, qué espera y si dejó de dar señales.
let running = false;
let origenActual = null; // 'alarma' | 'manual' | 'reclamo' | 'previa'
let cancelar = false; // alguien pidió detenerla: para al terminar lo que está haciendo
let pasoActual = '';
let act = null;
let latidoTimer = null;
const publicarAct = () => chrome.storage.local.set({ actividad: act ? { ...act, latido: Date.now() } : null });
async function empezar(tipo, etapas) {
  running = true; origenActual = tipo; cancelar = false; pasoActual = '';
  act = { tipo, inicio: Date.now(), etapas, etapa: 0, paso: 'Preparando', pasoDesde: Date.now(), espera: null, deteniendo: null };
  clearInterval(latidoTimer); latidoTimer = setInterval(publicarAct, 15000);
  await setMeta({ corriendo: true, origenEnCurso: tipo });
  await publicarAct();
}
async function progreso(paso, etapa = null) {
  pasoActual = paso;
  if (!act) return;
  if (etapa != null) { const i = act.etapas.indexOf(etapa); if (i >= 0) act.etapa = i; }
  act.paso = paso; act.pasoDesde = Date.now(); act.espera = null;
  await publicarAct();
}
async function esperando(motivo, ms = null) {
  if (!act) return;
  act.espera = { motivo, desde: Date.now(), hasta: ms ? Date.now() + ms : null };
  await publicarAct();
}
async function pedirDetener(motivo) {
  if (!running) return false;
  cancelar = true;
  if (act && !act.deteniendo) { act.deteniendo = { motivo, desde: Date.now() }; await publicarAct(); }
  return true;
}
async function terminar(resultado) {
  clearInterval(latidoTimer); latidoTimer = null;
  const a = act; act = null;
  running = false; origenActual = null; cancelar = false; pasoActual = '';
  await chrome.storage.local.set({ actividad: null, ultima: a ? { tipo: a.tipo, inicio: a.inicio, fin: Date.now(), resultado } : null });
  await setMeta({ corriendo: false, paso: '', ...(a && a.tipo !== 'previa' ? { ultimaRevision: Date.now(), origen: a.tipo } : {}) });
}

async function claimOne(item, settings, tabRef, interactivo) {
  const fn = CLAIMERS[item.store];
  if (!fn) return { status: S.MANUAL, note: 'Sin automatización para esta tienda' };
  if (!tabRef.id) tabRef.id = await openTab('about:blank', { ventanaVisible: settings.ventanaVisible });
  const ctx = {
    tabId: tabRef.id,
    dry: settings.modoPrueba,
    settings,
    interactivo, // true si lo lanzaste tú desde el popup
    notify: (t, m) => notify(t, m, item.url),
    esperando,
    diag: {}, // lo que la tienda anota para «casos en vivo»
  };
  let res;
  try {
    res = await fn(item, ctx);
  } catch (e) {
    res = { status: S.FALLA, note: `Error: ${e.message}`.slice(0, 160) };
  }
  // Casos en vivo aún no verificados con cuentas reales: guardar lo que pasó (sin cookies ni datos de cuenta)
  const caso = item.store === 'gog' ? 'gog-regalo' : item.store === 'steam' ? 'steam-regalo' : item.store === 'ubisoft' ? 'ubisoft' : null;
  if (caso && res.status !== S.SIN_SESION) {
    await capturar(caso, { prueba: ctx.dry, juego: item.title, url: item.url, fuente: item.source, resultado: res.status, nota: res.note, ...ctx.diag });
    if (!ctx.dry) await log(`Caso en vivo capturado: ${CASOS[caso]}. Revísalo en Registro → Casos en vivo.`);
  }
  return res;
}

export async function run(origen = 'manual', soloKey = null) {
  if (running) return { ok: false, msg: 'Ya hay una revisión en curso' };
  const settings = await getSettings();
  const catalogos = settings.catalogo.configurado && !soloKey
    ? Object.keys(CATALOGOS).filter(s => settings.catalogo[s]?.on && settings.tiendas[s] !== false).map(s => `Catálogo de ${STORES[s].name}`) : [];
  await empezar(soloKey ? 'reclamo' : origen, [...(soloKey ? [] : ['Buscar regalos nuevos']), 'Reclamar regalos', ...catalogos]);
  const tabRef = { id: null };
  const resumen = [];
  let resultado = 'completa';
  try {
    if (!soloKey) { await progreso('Consultando Epic, GOG y GamerPower', 'Buscar regalos nuevos'); await detect(); }
    const items = await getItems();
    const pendientes = Object.values(items).filter(it =>
      soloKey ? it.key === soloKey && it.source !== 'catalogo'
        : it.source !== 'catalogo' // los del catálogo los maneja su propio flujo
          && settings.tiendas[it.store] !== false && REINTENTABLES.has(it.status) && (it.tries || 0) < MAX_INTENTOS
          && !(it.status === S.PRUEBA && settings.modoPrueba)); // en modo prueba no repetir pruebas ya hechas

    const sinSesion = new Set(); // tiendas sin sesión en esta revisión: no insistir con sus otros juegos
    for (const it of pendientes) {
      if (cancelar) break;
      if (!STORES[it.store]?.auto && it.store !== 'ubisoft') continue;
      await progreso(`${STORES[it.store].name}: ${it.title}`, 'Reclamar regalos');
      if (sinSesion.has(it.store)) {
        await updateItem(it.key, { status: S.SIN_SESION, note: `Inicia sesión en ${STORES[it.store].name} en Brave`, lastTry: Date.now() });
        continue;
      }
      const res = await claimOne(it, settings, tabRef, origen === 'manual');
      if (res.status === S.SIN_SESION) sinSesion.add(it.store);
      // Un regalo que la tienda ya muestra como de pago (Buy Now / sin descuento) es una promo que terminó:
      // no es algo que puedas arreglar, así que no queda en «Requieren tu atención»
      if (res.status === S.NO_GRATIS && /Buy Now|descuento "ninguno"/i.test(res.note || '')) {
        res.status = S.TERMINADO; res.note = `La promo terminó: la tienda ya lo vende (${res.note})`;
      }
      // Prueba y falta de sesión no gastan intentos: dependen de ti, no de la tienda
      const tries = [S.PRUEBA, S.SIN_SESION].includes(res.status) ? it.tries || 0 : (it.tries || 0) + 1;
      await updateItem(it.key, { status: res.status, note: res.note, lastTry: Date.now(), tries });
      await log(`${STORES[it.store].name} · ${it.title}: ${res.status}${res.note ? ` (${res.note})` : ''}`, it.key);
      resumen.push({ ...it, ...res });
      // Si algo necesita tu atención, deja esa pestaña abierta y sigue en otra
      if ([S.CAPTCHA, S.MANUAL, S.FALLA, S.SIN_SESION].includes(res.status) && !settings.modoPrueba) tabRef.id = null;
      await sleep(1500);
    }

    // Catálogo según el asistente (solo si ya lo configuraste)
    let cat = {};
    if (!cancelar && settings.catalogo.configurado && (!soloKey || (await getItems())[soloKey]?.source === 'catalogo')) {
      cat = await runCatalogos(settings, tabRef, origen === 'manual');
    }

    // Avisos de regalos que no se automatizan (Rockstar, terceros) — una sola vez
    const items2 = await getItems();
    for (const it of Object.values(items2)) {
      if (it.source !== 'catalogo' && it.status === S.MANUAL && !it.avisado && settings.tiendas[it.store] !== false && it.store !== 'ubisoft') {
        await notify(`${STORES[it.store].name}: ${it.title}`, 'Regalo que debes reclamar tú. Clic para abrirlo.', it.url);
        it.avisado = true;
      }
    }
    await saveItems(items2);

    const reclamados = resumen.filter(r => r.status === S.RECLAMADO);
    if (reclamados.length) await notify(`Reclamé ${reclamados.length} juego(s)`, reclamados.map(r => r.title).join(', '));
    const catAgregados = Object.entries(cat).filter(([, r]) => r.agregados).map(([k, r]) => `${STORES[k].name}: ${r.agregados}`);
    if (catAgregados.length) await notify('Agregados a tu biblioteca (catálogo)', catAgregados.join(' · '));
    const sesion = [...new Set([
      ...resumen.filter(r => r.status === S.SIN_SESION).map(r => STORES[r.store].name),
      ...Object.entries(cat).filter(([, r]) => r.sinSesion).map(([k]) => STORES[k].name),
    ])];
    if (sesion.length) await notify('Falta iniciar sesión', `En Brave: ${sesion.join(', ')}`);
  } catch (e) {
    resultado = `error: ${e.message}`;
    await log(`Error general: ${e.message}`);
  } finally {
    if (tabRef.id && settings.cerrarPestanas) await closeTab(tabRef.id).catch(() => {});
    if (cancelar) {
      resultado = `detenida (${act?.deteniendo?.motivo || 'a pedido'})`;
      await log(`${NOMBRE_TIPO[origenActual] || 'Revisión'} detenida: ${act?.deteniendo?.motivo || 'a pedido'}. Lo pendiente se hace en la próxima.`);
    }
    await terminar(resultado);
  }
  return { ok: true, resumen };
}

function huellaFiltros(c) {
  const limpio = JSON.parse(JSON.stringify(c || {}));
  delete limpio.configurado;
  for (const k of ['steam', 'gog', 'itch', 'epic']) if (limpio[k]) delete limpio[k].max;
  return JSON.stringify(limpio);
}

async function reiniciarCatalogo() {
  const items = await getItems();
  for (const [k, it] of Object.entries(items)) {
    if (it.source === 'catalogo' && [S.NUEVO, S.PRUEBA, S.MANUAL, S.NO_GRATIS].includes(it.status)) delete items[k];
  }
  await saveItems(items);
  const v = (await chrome.storage.local.get('steamVistos')).steamVistos || {};
  for (const k of Object.keys(v)) {
    if (v[k] === 'f2p' || v[k] === 'sin-licencia') v[k] = 'sin-licencia'; // ya se sabe que no tiene licencia web: no volver a preguntarle a Steam
    else if (v[k] !== 'agregado') delete v[k];
  }
  await chrome.storage.local.set({ steamVistos: v });
  await setMeta({ steamBacklog: { start: 0, done: null }, gogPagina: 1, epicStart: 0 });
  await log('Filtros del catálogo cambiados: se vuelve a buscar con los nuevos.');
}

// ---------- mensajes del popup ----------
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    switch (msg.cmd) {
      case 'ajustesPorDefecto':
        return reply({ calidad: DEFAULT_SETTINGS.catalogo.steam.calidad });
      case 'estado':
        return reply({ codigo: VERSION_CODIGO, actividad: act ? { ...act, latido: Date.now() } : null,
          ultima: (await chrome.storage.local.get('ultima')).ultima || null,
          proxima: (await chrome.alarms.get(ALARM))?.scheduledTime || null, ahora: Date.now(), items: await getItems(), settings: await getSettings(), meta: await getMeta(), log: (await getLog()).slice(0, 40), stores: STORES });
      case 'revisar': {
        if (running && origenActual !== 'alarma') return reply({ ok: false, msg: `Ya está en curso: ${NOMBRE_TIPO[origenActual]}` });
        (async () => {
          // Una revisión automática cede el paso a la que pides tú: se detiene al terminar lo que está haciendo
          if (running) { await pedirDetener('pediste «Revisar ahora»'); for (let i = 0; i < 600 && running; i++) await sleep(500); }
          if (!running) run('manual');
        })();
        return reply({ ok: true });
      }
      case 'actividad': // consulta liviana para el panel del popup (cada 2 s)
        return reply({ codigo: VERSION_CODIGO, actividad: act ? { ...act, latido: Date.now() } : null,
          ultima: (await chrome.storage.local.get('ultima')).ultima || null,
          proxima: (await chrome.alarms.get(ALARM))?.scheduledTime || null, steamBackoff: (await getMeta()).steamBackoff || null });
      case 'casosVivos': {
        const { casosVivos = {} } = await chrome.storage.local.get('casosVivos');
        return reply({ casos: CASOS, datos: casosVivos });
      }
      case 'casoRevisado':
        await marcarRevisado(msg.caso); return reply({ ok: true });
      case 'detener':
        return reply({ ok: await pedirDetener('lo pediste desde el popup') });
      case 'forzar': // último recurso: reinicia la extensión (corta cualquier espera); el arranque lo anota en el registro
        await chrome.storage.local.set({ forzado: Date.now() });
        chrome.runtime.reload();
        return reply({ ok: true });
      case 'previa': { // vista previa del asistente: catálogo de una tienda en modo prueba
        if (running) {
          // Una revisión automática cede el paso: se detiene en el siguiente juego. Una que lanzaste tú, no.
          if (origenActual === 'alarma') await pedirDetener('pediste una vista previa en el asistente');
          return reply({ ok: false, enCurso: true, deteniendo: cancelar, paso: pasoActual, tipo: NOMBRE_TIPO[origenActual], msg: `Ya está en curso: ${NOMBRE_TIPO[origenActual]}` });
        }
        const settings = await getSettings();
        await empezar('previa', [`Catálogo de ${STORES[msg.store].name}`]);
        const tabRef = { id: null };
        let resultadoPrevia = 'completa';
        try {
          const r = await runCatalogos(settings, tabRef, true, { solo: msg.store, dry: true, maxPrueba: 25 });
          const its = Object.values(await getItems()).filter(i => i.source === 'catalogo' && i.store === msg.store)
            .sort((a, b) => (b.lastTry || 0) - (a.lastTry || 0)).slice(0, 60);
          return reply({ ok: true, resumen: r[msg.store] || {}, items: its });
        } catch (e) {
          resultadoPrevia = `error: ${e.message}`; throw e;
        } finally {
          if (tabRef.id) await closeTab(tabRef.id).catch(() => {});
          await terminar(cancelar ? 'detenida' : resultadoPrevia);
        }
      }
      case 'contar': { // conteo rápido sin sesión para el asistente (GOG e itch)
        const settings = await getSettings();
        const c = { ...settings.catalogo, ...(msg.catalogo || {}) };
        if (msg.store === 'gog') { const r = await gogCatalogo({ ...c.gog }, { gogPagina: 1 }); return reply({ ok: true, n: r.productos.length, muestra: r.productos.slice(0, 8) }); }
        if (msg.store === 'itch') { const r = await itchCatalogo({ ...c.itch }); return reply({ ok: true, n: r.length, muestra: r.slice(0, 8) }); }
        return reply({ ok: false });
      }
      case 'etiquetasSteam': {
        const meta = await getMeta();
        if (meta.steamTags && Date.now() - meta.steamTags.t < 7 * 864e5) return reply({ ok: true, tags: meta.steamTags.list });
        try { const list = await steamTags(); await setMeta({ steamTags: { t: Date.now(), list } }); return reply({ ok: true, tags: list }); }
        catch (e) { return reply({ ok: false, msg: e.message }); }
      }
      case 'reclamar': {
        if (running && origenActual !== 'alarma') return reply({ ok: false, msg: `Primero termina (o detén) lo que está en curso: ${NOMBRE_TIPO[origenActual]}` });
        await updateItem(msg.key, { status: S.NUEVO, tries: 0 });
        (async () => {
          if (running) { await pedirDetener('pediste reclamar un juego'); for (let i = 0; i < 600 && running; i++) await sleep(500); }
          if (!running) run('manual', msg.key);
        })();
        return reply({ ok: true });
      }
      case 'instalar': { // abrir steam://install/<appid> para que la app de Steam lo instale (y lo agregue a la biblioteca)
        const it = (await getItems())[msg.key];
        if (it?.instalar) chrome.tabs.create({ url: it.instalar });
        return reply({ ok: !!it?.instalar });
      }
      case 'ignorar':
        await updateItem(msg.key, { status: S.IGNORADO }); return reply({ ok: true });
      case 'guardarAjustes': {
        const antes = await getSettings();
        await saveSettings(msg.settings);
        if (antes.intervaloHoras !== msg.settings.intervaloHoras) await schedule(); // no relanzar la alarma en cada paso
        // Solo los FILTROS reinician el catálogo (no "configurado" ni los topes por revisión)
        if (huellaFiltros(antes.catalogo) !== huellaFiltros(msg.settings.catalogo)) await reiniciarCatalogo();
        return reply({ ok: true });
      }
      case 'borrarHistorial':
        await chrome.storage.local.remove(['items', 'log', 'steamVistos']);
        await setMeta({ primerEscaneo: false, steamBacklog: { start: 0, done: null }, gogPagina: 1, epicStart: 0 });
        return reply({ ok: true });
      default:
        return reply({ ok: false });
    }
  })();
  return true;
});
