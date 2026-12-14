// Catálogo de Steam: promos -100% sin anunciar, juegos recién gratis, catálogo gratis existente
// (de mejor a peor nota, poco a poco) y DLC gratis de juegos que ya tienes.
// Las búsquedas corren DENTRO de una pestaña de store.steampowered.com: así llevan tu sesión,
// tu región y tus preferencias de contenido (+18).
import { S } from '../storage.js';
import { exec, go, sleep } from '../tabs.js';

const ESPERA_BUSQUEDA = 3500; // Steam devuelve 429 si se le pregunta rápido
const ESPERA_LICENCIA = 4000;
const BACKOFF_MIN = 45;
const PAGINAS_EXISTENTES = 2;
const REINICIO_CATALOGO_DIAS = 7;

// ---------- funciones que se inyectan en la pestaña de Steam ----------

async function steamUserdata() {
  const logged = !!document.querySelector('#account_pulldown');
  try {
    const r = await fetch('/dynamicstore/userdata/?t=' + Date.now(), { credentials: 'include' });
    const j = await r.json();
    return {
      logged,
      apps: j.rgOwnedApps || [],
      packages: j.rgOwnedPackages || [],
      ignored: Object.keys(j.rgIgnoredApps || {}).map(Number),
    };
  } catch (e) {
    return { logged, apps: [], packages: [], ignored: [], error: String(e) };
  }
}

async function steamSearch(qs) {
  const r = await fetch('/search/results/?' + qs, { credentials: 'include' });
  if (!r.ok) return { status: r.status, rows: [] };
  let j;
  try { j = await r.json(); } catch { return { status: 'json', rows: [] }; }
  const doc = new DOMParser().parseFromString(j.results_html || '', 'text/html');
  const arr = s => { try { return JSON.parse(s || '[]'); } catch { return []; } };
  const rows = [];
  for (const a of doc.querySelectorAll('a.search_result_row')) {
    const ids = (a.dataset.dsAppid || '').split(',');
    if (ids.length !== 1 || !ids[0]) continue; // paquetes y bundles: fuera
    const rev = a.querySelector('.search_review_summary')?.getAttribute('data-tooltip-html') || '';
    const m = rev.match(/(\d+)% of the ([\d,.]+) user review/);
    const priceAttr = a.querySelector('[data-price-final]')?.getAttribute('data-price-final');
    const priceText = a.querySelector('.discount_final_price, .search_price')?.textContent || '';
    rows.push({
      appid: Number(ids[0]),
      title: a.querySelector('.title')?.textContent?.trim() || `App ${ids[0]}`,
      free: priceAttr === '0' || /free|gratis/i.test(priceText),
      discount: a.querySelector('.discount_pct')?.textContent?.trim() || '',
      tagids: arr(a.dataset.dsTagids),
      descids: arr(a.dataset.dsDescids),
      pct: m ? Number(m[1]) : null,
      reviews: m ? Number(m[2].replace(/[,.]/g, '')) : 0,
      url: a.href.split('?')[0],
    });
  }
  return { status: 200, total: j.total_count, rows };
}

async function steamFreeSub(appid) {
  const r = await fetch(`/api/appdetails?appids=${appid}&filters=basic,packages,package_groups`, { credentials: 'include' });
  if (r.status === 429) return { status: 429 };
  try {
    const d = (await r.json())[appid]?.data;
    if (!d) return { status: 'sin-datos' };
    for (const g of d.package_groups || []) {
      for (const s of g.subs || []) {
        if (s.is_free_license && Number(s.price_in_cents_with_discount) === 0) return { status: 200, packageid: s.packageid, type: d.type };
      }
    }
    return { status: 200, packageid: null, type: d.type };
  } catch { return { status: 'json' }; }
}

async function steamAddLicense(subid) {
  const sessionid = document.cookie.match(/(?:^|;\s*)sessionid=([^;]+)/)?.[1];
  if (!sessionid) return { ok: false, code: 'sin-sessionid' };
  const r = await fetch(`/freelicense/addfreelicense/${subid}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    body: new URLSearchParams({ ajax: 'true', sessionid }).toString(),
  });
  const body = (await r.text()).slice(0, 300);
  let detalle = null; // purchaseresultdetail de Steam: 9 = ya lo tienes, 24 = falta el juego base
  try { detalle = JSON.parse(body).purchaseresultdetail ?? null; } catch { /* no JSON */ }
  return { ok: r.ok, code: r.status, detalle, limite: r.status === 429 || /too many|rate limit|demasiad/i.test(body), body };
}

// ---------- API pública por lotes (desde el service worker) ----------

const pais = () => (navigator.language.split('-')[1] || 'US').toUpperCase();

async function steamGetItems(appids, country = pais()) {
  const out = {};
  for (let i = 0; i < appids.length; i += 50) {
    const ids = appids.slice(i, i + 50).map(appid => ({ appid }));
    const input = {
      ids,
      context: { language: 'english', country_code: country },
      data_request: {
        include_basic_info: true, include_all_purchase_options: true, include_reviews: true,
        include_supported_languages: true, include_platforms: true, include_release: true, include_tag_count: 20,
      },
    };
    try {
      const r = await fetch(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`,
        { signal: AbortSignal.timeout(15000) });
      const j = await r.json();
      for (const it of j?.response?.store_items || []) {
        const ftk = (it.purchase_options || []).find(o => o.is_free_to_keep && Number(o.final_price_in_cents) === 0);
        const b = it.basic_info || {};
        const langs = (it.supported_languages || []).filter(l => l.supported !== false);
        const base = ftk?.free_to_keep_base_package && (it.purchase_options || []).find(o => o.packageid === ftk.free_to_keep_base_package);
        out[it.appid] = {
          nombre: it.name || null,
          url: it.store_url_path ? `https://store.steampowered.com/${it.store_url_path}` : null,
          pct: it.reviews?.summary_filtered?.percent_positive ?? null,
          resenas: it.reviews?.summary_filtered?.review_count ?? null,
          parent: it.related_items?.parent_appid || null,
          type: it.type, // 0 juego, 4 DLC
          ftkPackage: ftk?.packageid || null,
          ftkEnds: ftk?.free_to_keep_ends ? ftk.free_to_keep_ends * 1000 : null,
          basePriceCents: base ? Number(base.final_price_in_cents) || 0 : null,
          descids: it.content_descriptorids || null,
          companias: [...(b.publishers || []), ...(b.developers || [])].map(p => p.name).filter(Boolean),
          franquicias: (b.franchises || []).map(p => p.name).filter(Boolean),
          idiomas: langs.length,
          voces: langs.filter(l => l.full_audio).length,
          deckVerificado: it.platforms?.steam_deck_compat_category === 3,
          accesoAnticipado: !!it.release?.is_early_access,
          tagids: it.tagids || [], // ordenadas por peso
        };
      }
    } catch { /* sin enriquecer este lote */ }
  }
  return out;
}

// ---------- señales de calidad para juegos nuevos ----------

async function jugadoresAhora(appid) {
  try {
    const r = await fetch(`https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${appid}`, { signal: AbortSignal.timeout(10000) });
    const j = await r.json();
    return j?.response?.result === 1 ? j.response.player_count : null;
  } catch { return null; }
}

async function steamMetacritic(appid) {
  try {
    const r = await fetch(`/api/appdetails?appids=${appid}&filters=metacritic`, { credentials: 'include' });
    if (r.status === 429) return { status: 429 };
    const d = (await r.json())[appid]?.data;
    return { status: 200, score: d?.metacritic?.score ?? null };
  } catch { return { status: 'error' }; }
}

const normaliza = s => s.toLowerCase().replace(/[®™©.,]/g, '').replace(/\b(inc|ltd|llc|co|corp|gmbh|sa|ab)\b/g, '').replace(/\s+/g, ' ').trim();

// Puntos que no requieren más consultas
function puntosBase(i, q, nombreTag = id => id) {
  const señales = [];
  if (q.generos?.on && q.generos.tags.length && i.tagids?.length) {
    const hit = i.tagids.slice(0, q.generos.top || 10).find(t => q.generos.tags.includes(t));
    if (hit) señales.push(`estilo: ${nombreTag(hit)}`);
  }
  if (q.editoras.on && i.companias?.length) {
    const lista = q.editoras.lista.map(normaliza).filter(Boolean);
    const hit = i.companias.find(c => lista.some(e => normaliza(c).includes(e)));
    if (hit) señales.push(`editora: ${hit}`);
  }
  if (q.idiomas.on && i.idiomas >= q.idiomas.min) señales.push(`${i.idiomas} idiomas`);
  if (q.voces.on && i.voces >= q.voces.min) señales.push(`voces en ${i.voces} idiomas`);
  if (q.deck.on && i.deckVerificado) señales.push('Steam Deck verificado');
  if (q.franquicia.on && i.franquicias?.length) señales.push(`franquicia: ${i.franquicias[0]}`);
  if (q.precio.on && i.basePriceUSD != null && i.basePriceUSD >= q.precio.minUSD) señales.push(`precio normal US$${i.basePriceUSD}`);
  return señales;
}

// ---------- filtros ----------

function pasaFiltros(row, cat, cfg) {
  const descids = row.descids || [];
  if (descids.some(d => cfg.adultos[d] === false)) return 'contenido';
  const tags = row.tagids || [];
  if (cfg.tagsExcluir.length && tags.some(t => cfg.tagsExcluir.includes(t))) return 'etiqueta excluida';
  if (cfg.tagsIncluir.length && cat !== 'dlc' && !tags.some(t => cfg.tagsIncluir.includes(t))) return 'sin etiqueta elegida';
  if (cat === 'existente' && ((row.pct ?? 0) < cfg.minPct || row.reviews < cfg.minResenas)) return 'calidad';
  if (cat === 'nuevo' && (cfg.nuevosMinResenas > 0 || cfg.nuevosMinPct > 0)) {
    if (row.reviews < cfg.nuevosMinResenas || (row.pct ?? 0) < cfg.nuevosMinPct) return 'calidad';
  }
  return null;
}

// ---------- flujo ----------
// api: { getItems, saveItems, getMeta, setMeta, getVistos, saveVistos, log }
export async function runSteamCatalog(cfg, ctx, api) {
  const { tabId, dry } = ctx;
  const res = { agregados: 0, prueba: 0, manual: 0, f2p: 0, rechazados: 0, sinSesion: false, limite: false, nota: '' };
  await ctx.progreso?.('leyendo tu cuenta de Steam');
  await go(tabId, 'https://store.steampowered.com/about/');
  await sleep(1000);
  const ud = await exec(tabId, steamUserdata);
  if (!ud) { res.error = 'no pude leer la página de Steam'; return res; }
  if (!ud.logged) { res.sinSesion = true; return res; }
  const owned = new Set(ud.apps), ownedPkgs = new Set(ud.packages), ignored = new Set(ud.ignored);
  const meta = await api.getMeta();
  const vistos = await api.getVistos();
  const items = await api.getItems();

  // 0) Juegos que ya se sabe que no tienen licencia web (versión anterior o reinicio de filtros): pasarlos
  //    directo a «gratis para jugar» con nombre y reseñas, sin volver a buscarlos ni consultar uno por uno.
  const conocidos = Object.keys(vistos).filter(id => vistos[id] === 'sin-licencia' && !owned.has(Number(id)));
  if (conocidos.length) {
    const info0 = await steamGetItems(conocidos.map(Number));
    for (const id of conocidos) {
      const i = info0[id]; const key = `steam:app/${id}`;
      if (!i?.nombre || (items[key] && items[key].source !== 'catalogo')) continue;
      // Respetar tus filtros de reseñas del catálogo existente
      if ((i.pct ?? 0) < cfg.minPct || (i.resenas ?? 0) < cfg.minResenas) { delete vistos[id]; continue; }
      if (i.descids && i.descids.some(d => cfg.adultos[d] === false)) { vistos[id] = 'rechazado'; continue; }
      vistos[id] = 'f2p';
      items[key] = {
        ...(items[key] || {}), key, store: 'steam', source: 'catalogo', categoria: 'f2p', title: i.nombre,
        url: i.url || `https://store.steampowered.com/app/${id}/`, instalar: `steam://install/${id}`, appid: Number(id),
        pct: i.pct, reviews: i.resenas, firstSeen: items[key]?.firstSeen || Date.now(), lastTry: Date.now(), status: S.MANUAL,
        note: 'Gratis para jugar: Steam solo lo agrega a tu biblioteca cuando lo instalas desde su app',
      };
      res.f2p++;
    }
  }

  // 1) Primero, candidatos de revisiones anteriores (p. ej. los de modo prueba) que siguen pendientes
  const pendientes = Object.values(items).filter(it => it.store === 'steam' && it.source === 'catalogo'
    && [S.NUEVO, S.PRUEBA, S.FALLA].includes(it.status) && it.packageid && !owned.has(it.appid) && (it.tries || 0) < 3
    && !(it.status === S.PRUEBA && dry));

  // 2) Búsquedas nuevas (si Steam no nos tiene en pausa)
  if (meta.steamBackoff > Date.now()) await ctx.progreso?.(`Steam pidió ir más despacio: sin búsquedas nuevas hasta las ${new Date(meta.steamBackoff).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}`);
  const nuevos = [];
  const ahora = Date.now();
  if (!(meta.steamBackoff > ahora)) {
    const base = 'maxprice=free&infinite=1&count=100&l=english&ignore_preferences=1';
    const consultas = [];
    if (cfg.promos) {
      consultas.push({ cat: 'promo', qs: `${base}&specials=1&category1=998&sort_by=Released_DESC` });
      if (cfg.dlc) consultas.push({ cat: 'dlc', qs: `${base}&specials=1&category1=21&sort_by=Released_DESC` });
    }
    if (cfg.nuevos) consultas.push({ cat: 'nuevo', qs: `${base}&category1=998&sort_by=Released_DESC` });
    if (cfg.dlc) consultas.push({ cat: 'dlc', qs: `${base}&category1=21&sort_by=Released_DESC` });
    let backlog = meta.steamBacklog || { start: 0, done: null };
    if (backlog.done && ahora - backlog.done > REINICIO_CATALOGO_DIAS * 864e5) backlog = { start: 0, done: null };
    if (cfg.existentes && !backlog.done) {
      for (let p = 0; p < PAGINAS_EXISTENTES; p++) {
        consultas.push({ cat: 'existente', pagina: true, qs: `${base}&category1=998&sort_by=Reviews_DESC&start=${backlog.start + p * 100}` });
      }
    }

    const vistosEnEsta = new Set();
    for (const q of consultas) {
      if (ctx.cancelado?.()) break;
      await ctx.progreso?.(`buscando ${{ promo: 'promos -100%', dlc: 'DLC gratis', nuevo: 'juegos nuevos', existente: 'catálogo existente' }[q.cat] || q.cat}${q.pagina ? ` (desde el puesto ${Number(q.qs.match(/start=(\d+)/)?.[1] || 0) + 1})` : ''}`);
      const r = await exec(tabId, steamSearch, [q.qs]);
      await sleep(ESPERA_BUSQUEDA);
      if (!r || r.status === 429) {
        await api.setMeta({ steamBackoff: Date.now() + BACKOFF_MIN * 60000 });
        res.nota = `Steam pidió esperar; sigo en ${BACKOFF_MIN} min`;
        break;
      }
      if (q.pagina) {
        // Orden por nota: si ninguna fila de la página llega al mínimo, el catálogo útil se acabó
        if (!r.rows.length || r.rows.every(x => (x.pct ?? 0) < cfg.minPct)) backlog = { start: 0, done: Date.now() };
        else backlog = { ...backlog, start: backlog.start + 100 };
      }
      for (const row of r.rows) {
        if (vistosEnEsta.has(row.appid) || owned.has(row.appid) || ignored.has(row.appid)) continue;
        vistosEnEsta.add(row.appid);
        const previo = vistos[row.appid];
        const calidadVencida = typeof previo === 'string' && previo.startsWith('calidad:') && Date.now() - Number(previo.slice(8)) > 3 * 864e5;
        const sinLicencia = previo === 'sin-licencia'; // versión anterior: ya se sabe que no tiene licencia web; se convierte en «gratis para jugar»
        if (previo && !calidadVencida && !sinLicencia && !(q.cat === 'promo' && previo === 'rechazado')) continue;
        if (!row.free && row.discount !== '-100%') continue;
        if (/\bdemo\b/i.test(row.title || '')) { vistos[row.appid] = 'rechazado'; res.rechazados++; continue; } // las demos no son juegos completos
        const motivo = pasaFiltros(row, q.cat, cfg);
        if (motivo) { vistos[row.appid] = 'rechazado'; res.rechazados++; continue; }
        nuevos.push({ ...row, cat: q.cat, sinLicencia });
      }
    }
    await api.setMeta({ steamBacklog: backlog });
  }

  if (nuevos.length) await ctx.progreso?.(`evaluando ${nuevos.length} juegos encontrados (calidad, +18, DLC)`);
  // 3) Enriquecer en lote: juego base de los DLC, paquete "gratis para siempre", descriptores completos
  const info = await steamGetItems(nuevos.map(n => n.appid));
  const qc = cfg.calidad;
  const nombresTags = Object.fromEntries(((await api.getMeta()).steamTags?.list || []).map(t => [t.tagid, t.name]));
  const evaluar = n => qc?.on && (n.cat === 'nuevo' || (n.cat === 'promo' && qc.aPromos));
  // Precio normal en USD (solo promos, para la señal de precio)
  if (qc?.on && qc.precio.on) {
    const promos = nuevos.filter(n => evaluar(n) && n.cat === 'promo').map(n => n.appid);
    if (promos.length) {
      const us = await steamGetItems(promos, 'US');
      for (const id of promos) if (info[id] && us[id]?.basePriceCents != null) info[id].basePriceUSD = Math.round(us[id].basePriceCents / 100);
    }
  }
  const orden = { promo: 0, dlc: 1, nuevo: 2, existente: 3 };
  const candidatos = [];
  let consultasJugadores = 0, consultasMeta = 0;
  for (const n of nuevos.sort((a, b) => orden[a.cat] - orden[b.cat])) {
    if (ctx.cancelado?.()) break; 
    const i = info[n.appid] || {};
    if (i.descids && i.descids.some(d => cfg.adultos[d] === false)) { vistos[n.appid] = 'rechazado'; res.rechazados++; continue; }
    const esDlc = n.cat === 'dlc' || i.type === 4;
    if (esDlc && !(cfg.dlc && i.parent && owned.has(i.parent))) { vistos[n.appid] = 'rechazado'; continue; }
    let calidad = null;
    if (!esDlc && evaluar(n)) {
      if (qc.sinAccesoAnticipado && i.accesoAnticipado) { vistos[n.appid] = 'rechazado'; res.rechazados++; continue; }
      const señales = puntosBase(i, qc, id => nombresTags[id] || `etiqueta ${id}`);
      let extra = 0; // muchos jugadores cuenta doble
      const puntos = () => señales.length + extra;
      // Jugadores conectados: una consulta por juego, solo si aún le faltan puntos
      if (puntos() < qc.minPuntos && qc.jugadores.on && consultasJugadores < 40) {
        consultasJugadores++;
        const jp = await jugadoresAhora(n.appid);
        await sleep(250);
        if (jp != null && jp >= qc.jugadores.min) {
          const doble = qc.jugadores.minDoble && jp >= qc.jugadores.minDoble;
          if (doble) extra++;
          señales.push(`${jp.toLocaleString('es-CO')} jugadores conectados${doble ? ' (x2)' : ''}`);
        }
      }
      // Metacritic (vía Steam): solo si le falta exactamente un punto, para no gastar consultas
      if (puntos() === qc.minPuntos - 1 && qc.metacritic.on && consultasMeta < 10) {
        consultasMeta++;
        const mc = await exec(tabId, steamMetacritic, [n.appid]);
        await sleep(1500);
        if (mc?.score != null && mc.score >= qc.metacritic.min) señales.push(`Metacritic ${mc.score}`);
      }
      if (puntos() < qc.minPuntos) {
        // Los juegos nuevos ganan jugadores y notas con el tiempo: se re-evalúan en 3 días
        vistos[n.appid] = `calidad:${Date.now()}`;
        res.rechazados++;
        continue;
      }
      calidad = `Calidad ${puntos()}/${qc.minPuntos}: ${señales.join(' · ')}`;
    }
    candidatos.push({ ...n, cat: esDlc ? 'dlc' : n.cat, parent: i.parent, packageid: i.ftkPackage, ftkEnds: i.ftkEnds, calidad });
  }

  // 4) Agregar licencias, con tope por revisión
  const cola = [...pendientes.map(p => ({ ...p, desdeItem: true })), ...candidatos];
  let usados = 0;
  const agregadosAhora = [];
  const respuestasPromo = {}; // casos en vivo: promos -100% agregadas de verdad
  for (const c of cola) {
    if (ctx.cancelado?.()) break; if (usados >= cfg.max || res.limite) break;
    const key = `steam:app/${c.appid}`;
    if (items[key] && items[key].source !== 'catalogo') continue; // ya lo maneja el flujo de regalos
    await ctx.progreso?.(`${dry ? 'revisando' : 'agregando'} «${c.title}»`);
    let packageid = c.packageid;
    if (!packageid && !c.sinLicencia) {
      const fs = await exec(tabId, steamFreeSub, [c.appid]);
      await sleep(1500);
      if (fs?.status === 429) { res.limite = true; res.nota = 'Steam limitó las consultas de detalles'; break; }
      packageid = fs?.packageid || null;
    }
    if (!packageid) {
      // Gratis para jugar sin licencia web: Steam solo lo pone en tu biblioteca al instalarlo desde su app.
      // Se lista aparte para que instales los que quieras; no cuenta para el tope.
      vistos[c.appid] = 'f2p';
      items[key] = {
        ...(items[key] || {}), key, store: 'steam', source: 'catalogo', categoria: 'f2p', title: c.title,
        url: c.url || `https://store.steampowered.com/app/${c.appid}/`, instalar: `steam://install/${c.appid}`,
        appid: c.appid, pct: c.pct ?? null, reviews: c.reviews ?? null, calidad: c.calidad || null,
        firstSeen: items[key]?.firstSeen || Date.now(), lastTry: Date.now(), status: S.MANUAL,
        note: 'Gratis para jugar: Steam solo lo agrega a tu biblioteca cuando lo instalas desde su app' + (c.calidad ? `. ${c.calidad}` : ''),
      };
      res.f2p++;
      continue;
    }
    const base = {
      key, store: 'steam', source: 'catalogo', categoria: c.cat, title: c.title, url: c.url || `https://store.steampowered.com/app/${c.appid}/`,
      appid: c.appid, packageid, pct: c.pct ?? null, reviews: c.reviews ?? null, calidad: c.calidad || null,
      endDate: c.ftkEnds ? new Date(c.ftkEnds).toISOString() : (c.endDate || null),
      firstSeen: c.firstSeen || Date.now(), tries: c.tries || 0, verifiedFree: true,
    };
    vistos[c.appid] = 'candidato';
    usados++;
    if (dry) {
      if (c.cat === 'promo') await api.capturar?.('steam-promo', { prueba: true, juego: c.title, appid: c.appid, packageid, descuento: c.discount, termina: base.endDate });
      items[key] = { ...items[key], ...base, status: S.PRUEBA, note: `Se agregaría la licencia gratis ${packageid} (modo prueba)${c.calidad ? `. ${c.calidad}` : ''}`, lastTry: Date.now() };
      res.prueba++;
      continue;
    }
    if (ownedPkgs.has(packageid)) { items[key] = { ...base, status: S.YA_TENIAS, note: '' }; continue; }
    const r = await exec(tabId, steamAddLicense, [packageid]);
    if (c.cat === 'promo') respuestasPromo[key] = { juego: c.title, appid: c.appid, packageid, descuento: c.discount, termina: base.endDate, respuesta: r };
    await sleep(ESPERA_LICENCIA);
    if (r?.limite) {
      res.limite = true;
      items[key] = { ...base, status: S.NUEVO, note: 'Steam limitó las activaciones; se reintenta en la próxima revisión' };
      await api.setMeta({ steamBackoff: Date.now() + BACKOFF_MIN * 60000 });
      break;
    }
    if (r?.detalle === 9) { items[key] = { ...base, status: S.YA_TENIAS, note: '' }; vistos[c.appid] = 'agregado'; continue; }
    if (r?.detalle === 24) { items[key] = { ...base, status: S.MANUAL, note: 'Steam dice que falta el juego base' }; continue; }
    items[key] = { ...base, status: S.FALLA, tries: base.tries + 1, lastTry: Date.now(), note: `Respuesta ${r?.code ?? '?'}${r?.detalle != null ? ` (detalle ${r.detalle})` : ''}` };
    agregadosAhora.push(key);
  }

  // 5) Verificación real contra tu cuenta
  if (agregadosAhora.length) await ctx.progreso?.('verificando en tu cuenta lo agregado');
  if (agregadosAhora.length) {
    const ud2 = await exec(tabId, steamUserdata);
    const pk2 = new Set(ud2?.packages || []), ap2 = new Set(ud2?.apps || []);
    for (const key of agregadosAhora) {
      const it = items[key];
      if (pk2.has(it.packageid) || ap2.has(it.appid)) {
        items[key] = { ...it, status: S.RECLAMADO, note: it.categoria === 'dlc' ? 'DLC agregado' : (it.calidad || '') };
        vistos[it.appid] = 'agregado';
        res.agregados++;
      }
    }
  }
  for (const [key, d] of Object.entries(respuestasPromo)) {
    await api.capturar?.('steam-promo', { prueba: false, ...d, resultadoFinal: items[key]?.status, nota: items[key]?.note });
  }
  await api.saveItems(items);
  await api.saveVistos(vistos);
  return res;
}

// Etiquetas populares para el asistente
export async function steamTags() {
  const r = await fetch('https://store.steampowered.com/tagdata/populartags/spanish', { signal: AbortSignal.timeout(15000) });
  return r.json();
}

// Para pruebas
export { steamGetItems, puntosBase, jugadoresAhora };
