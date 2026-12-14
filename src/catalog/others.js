// Catálogo de GOG, itch.io y Epic según los filtros del asistente.
import { S } from '../storage.js';
import { exec, go, sleep } from '../tabs.js';
import { claimItch } from '../stores/itch.js';
import { claimEpic } from '../stores/epic.js';

// ======================= GOG =======================
// La API de catálogo es pública. Agregar a la biblioteca: solo si la página muestra un botón
// "agregar a la biblioteca / obtener gratis". Nunca se toca el carrito ni "comprar".

function gogOwned() {
  return fetch('/user/data/games', { credentials: 'include' })
    .then(r => r.json()).then(j => ({ logged: Array.isArray(j.owned), owned: j.owned || [] }))
    .catch(() => ({ logged: false, owned: [] }));
}

function gogFreeButton(clic) {
  const visible = el => !!(el.offsetParent || el.getClientRects().length);
  const price = (document.querySelector('.product-actions-price, [selenium-id=ProductFinalPrice]')?.textContent || '').trim();
  const gratis = /free|gratis|^\D*0([.,]00)?\D*$/i.test(price);
  const btn = [...document.querySelectorAll('button, a')].filter(visible).find(b => {
    const t = b.textContent.replace(/\s+/g, ' ').trim();
    return /^(add to library|get (it )?(for )?free|claim|añadir a (la|mi) biblioteca|agregar a (la|mi) biblioteca|obtener gratis)$/i.test(t);
  });
  const owned = [...document.querySelectorAll('button')].some(b => visible(b) && /go to my library|ir a mi biblioteca/i.test(b.textContent));
  if (btn && gratis && clic) btn.click();
  return { price, gratis, hayBoton: !!btn, owned };
}

export async function gogCatalogo(cfg, meta) {
  const params = new URLSearchParams({
    limit: '48', price: 'between:0,0', productType: 'in:game,pack', order: 'desc:reviewsRating',
    page: String(meta.gogPagina || 1), countryCode: 'US', locale: 'en-US', currencyCode: 'USD',
  });
  if (cfg.generos.length) params.set('genres', `in:${cfg.generos.join(',')}`);
  const r = await fetch(`https://catalog.gog.com/v1/catalog?${params}`, { signal: AbortSignal.timeout(15000) });
  const j = await r.json();
  const lista = (j.products || []).filter(p => {
    if (/\bdemo\b/i.test(p.title || '')) return false; // las demos no son juegos completos
    if ((p.reviewsRating || 0) < cfg.minNota * 10) return false;
    if ((p.reviewsCount || 0) < cfg.minResenas) return false;
    const mayor = (p.ratings || []).some(x => Number(x.ageRating) >= 18);
    if (mayor && !cfg.incluir18) return false;
    return true;
  });
  const sig = (meta.gogPagina || 1) >= (j.pages || 1) ? 1 : (meta.gogPagina || 1) + 1;
  return {
    sigPagina: sig,
    productos: lista.map(p => ({
      key: `gog:cat/${p.id}`, store: 'gog', source: 'catalogo', categoria: 'existente', gogId: Number(p.id),
      title: p.title, url: p.storeLink || `https://www.gog.com/en/game/${p.slug}`,
      pct: p.reviewsRating ? p.reviewsRating * 2 : null, reviews: p.reviewsCount || 0,
    })),
  };
}

export async function runGogCatalog(cfg, ctx, api) {
  const { tabId, dry } = ctx;
  const res = { agregados: 0, prueba: 0, manual: 0, sinSesion: false };
  const meta = await api.getMeta();
  let cat;
  try { cat = await gogCatalogo(cfg, meta); } catch (e) { res.nota = `GOG catálogo: ${e.message}`; return res; }
  await api.setMeta({ gogPagina: cat.sigPagina });
  await ctx.progreso?.('revisando tu cuenta y el catálogo gratis');
  await go(tabId, 'https://www.gog.com/en');
  const o = await exec(tabId, gogOwned);
  if (!o) { res.error = 'no pude leer la página de GOG'; return res; }
  if (!o.logged) { res.sinSesion = true; return res; }
  const owned = new Set(o.owned.map(Number));
  const items = await api.getItems();
  let usados = 0;
  for (const p of cat.productos) {
    if (ctx.cancelado?.()) break; if (usados >= cfg.max) break;
    if (owned.has(p.gogId)) continue;
    const prev = items[p.key];
    if (prev && ![S.NUEVO, S.PRUEBA, S.FALLA].includes(prev.status)) continue;
    if (prev?.status === S.PRUEBA && dry) continue;
    usados++;
    await ctx.progreso?.(`${dry ? 'revisando' : 'agregando'} «${p.title}»`);
    await go(tabId, p.url);
    await sleep(3500);
    const b = await exec(tabId, gogFreeButton, [!dry]);
    let status, note;
    if (b?.hayBoton && b.gratis) await api.capturar?.('gog-catalogo', { prueba: dry, juego: p.title, url: p.url, boton: b, fase: 'antes' });
    if (b?.owned) { status = S.YA_TENIAS; note = ''; }
    else if (!b?.hayBoton || !b.gratis) { status = S.MANUAL; note = 'GOG solo ofrece carrito para este juego: agrégalo tú (precio 0)'; res.manual++; }
    else if (dry) { status = S.PRUEBA; note = 'Botón "agregar a la biblioteca" encontrado (modo prueba)'; res.prueba++; }
    else {
      await sleep(3000);
      const o2 = await exec(tabId, gogOwned);
      const ok = (o2?.owned || []).map(Number).includes(p.gogId);
      status = ok ? S.RECLAMADO : S.FALLA; note = ok ? '' : 'Tras el clic no aparece en tu biblioteca';
      await api.capturar?.('gog-catalogo', { prueba: false, juego: p.title, url: p.url, boton: b, fase: 'después', resultado: status, enBiblioteca: ok });
      if (ok) res.agregados++;
    }
    items[p.key] = { ...prev, ...p, status, note, lastTry: Date.now(), firstSeen: prev?.firstSeen || Date.now(), tries: (prev?.tries || 0) + (dry ? 0 : 1) };
  }
  await api.saveItems(items);
  return res;
}

// ======================= itch.io =======================
// Solo juegos de pago al 100% (los únicos que itch deja "reclamar" a la biblioteca).

const unent = s => s.replace(/&#0*39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function parseItchFeed(xml) {
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const tag = t => (b.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1]?.replace(/<!\[CDATA\[|\]\]>/g, '').trim() || '';
    out.push({
      title: unent(tag('plainTitle') || tag('title')),
      fullTitle: unent(tag('title')),
      url: tag('link'),
      discount: Number(tag('discountpercent') || 0),
      ends: tag('saleends'),
    });
  }
  return out;
}

export async function itchCatalogo(cfg) {
  const feeds = cfg.tags.length
    ? cfg.tags.slice(0, 5).map(t => `https://itch.io/games/on-sale/tag-${encodeURIComponent(t)}.xml`)
    : ['https://itch.io/games/on-sale.xml', 'https://itch.io/games/newest/on-sale.xml'];
  const vistos = new Set();
  const out = [];
  for (const f of feeds) {
    try {
      const xml = await (await fetch(f, { signal: AbortSignal.timeout(15000) })).text();
      for (const g of parseItchFeed(xml)) {
        if (g.discount !== 100 || !g.url || vistos.has(g.url)) continue;
        vistos.add(g.url);
        const generos = (g.fullTitle.match(/\[([^\]]+)\]/g) || []).join(' ').toLowerCase();
        if (cfg.excluir.some(x => generos.includes(x.toLowerCase()))) continue;
        const u = new URL(g.url);
        out.push({
          key: `itch:${u.hostname}${u.pathname.replace(/\/$/, '')}`.toLowerCase(),
          store: 'itch', source: 'catalogo', categoria: 'promo', title: g.title, url: g.url,
          endDate: g.ends ? new Date(g.ends).toISOString() : null,
        });
      }
    } catch { /* feed caído: se sigue con los demás */ }
  }
  return out;
}

export async function runItchCatalog(cfg, ctx, api) {
  const res = { agregados: 0, prueba: 0, manual: 0, sinSesion: false };
  const lista = await itchCatalogo(cfg);
  const items = await api.getItems();
  let usados = 0;
  for (const g of lista) {
    if (ctx.cancelado?.()) break; if (usados >= cfg.max) break;
    const prev = items[g.key];
    if (prev && prev.source !== 'catalogo') continue; // es un regalo: lo maneja ese flujo
    if (prev && ![S.NUEVO, S.PRUEBA, S.FALLA].includes(prev.status)) continue;
    if (prev?.status === S.PRUEBA && ctx.dry) continue;
    usados++;
    await ctx.progreso?.(`${ctx.dry ? 'revisando' : 'reclamando'} «${g.title}»`);
    const r = await claimItch(g, ctx);
    // «Download Now» con 100%: se descarga gratis sin reclamar; itch no lo registra en tu biblioteca, no es un problema
    if (r.status === S.NO_GRATIS && /Download Now/i.test(r.note || '')) { r.status = S.IGNORADO; r.note = 'Se descarga gratis sin reclamar: itch no lo guarda en tu biblioteca'; }
    items[g.key] = { ...prev, ...g, status: r.status, note: r.note, lastTry: Date.now(), firstSeen: prev?.firstSeen || Date.now(), tries: (prev?.tries || 0) + (ctx.dry ? 0 : 1) };
    if (r.status === S.SIN_SESION) { res.sinSesion = true; break; }
    if (r.status === S.RECLAMADO) res.agregados++;
    if (r.status === S.PRUEBA) res.prueba++;
    await api.saveItems(items);
  }
  await api.saveItems(items);
  return res;
}

// ======================= Epic =======================
// Juegos gratis permanentes (free-to-play): se leen de la página "browse" en una pestaña
// (Epic bloquea consultas automáticas) y cada uno pasa por el flujo normal con guardia de precio 0.

function epicBrowseLinks() {
  return [...document.querySelectorAll('a[href*="/p/"]')].map(a => ({
    slug: a.getAttribute('href').match(/\/p\/([^/?#]+)/)?.[1],
    title: (a.innerText || '').split('\n').map(s => s.trim()).filter(Boolean).find(s => !/^(free|gratis|base game|juego base|\d+%)$/i.test(s)) || '',
  })).filter(x => x.slug);
}

export async function runEpicCatalog(cfg, ctx, api) {
  const { tabId } = ctx;
  const res = { agregados: 0, prueba: 0, manual: 0, sinSesion: false };
  const meta = await api.getMeta();
  const start = meta.epicStart || 0;
  await ctx.progreso?.('cargando la tienda de juegos gratis');
  await go(tabId, `https://store.epicgames.com/en-US/browse?sortBy=${cfg.orden}&sortDir=DESC&priceTier=tierFree&category=Game&count=40&start=${start}`);
  await sleep(6000);
  const links = (await exec(tabId, epicBrowseLinks)) || [];
  await api.setMeta({ epicStart: links.length < 30 ? 0 : start + 40 });
  const items = await api.getItems();
  let usados = 0;
  const vistos = new Set();
  for (const l of links) {
    if (ctx.cancelado?.()) break; if (usados >= cfg.max) break;
    if (vistos.has(l.slug)) continue;
    vistos.add(l.slug);
    const key = `epic:${l.slug.toLowerCase()}`;
    const prev = items[key];
    if (prev && prev.source !== 'catalogo') continue; // es un regalo: lo maneja ese flujo
    if (prev && ![S.NUEVO, S.PRUEBA, S.FALLA].includes(prev.status)) continue;
    if (prev?.status === S.PRUEBA && ctx.dry) continue;
    await ctx.progreso?.(`${ctx.dry ? 'revisando' : 'reclamando'} «${l.title || l.slug}»`);
    usados++;
    const it = { key, store: 'epic', source: 'catalogo', categoria: 'existente', title: l.title || l.slug, url: `https://store.epicgames.com/en-US/p/${l.slug}`, verifiedFree: false };
    const r = await claimEpic(it, ctx);
    items[key] = { ...prev, ...it, status: r.status, note: r.note, lastTry: Date.now(), firstSeen: prev?.firstSeen || Date.now(), tries: (prev?.tries || 0) + (ctx.dry ? 0 : 1) };
    await api.saveItems(items);
    if (r.status === S.SIN_SESION) { res.sinSesion = true; break; }
    if (r.status === S.CAPTCHA) break; // no insistir si Epic ya pidió captcha
    if (r.status === S.RECLAMADO) res.agregados++;
    if (r.status === S.PRUEBA) res.prueba++;
  }
  return res;
}
