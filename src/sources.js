// Detección: fuentes públicas, sin iniciar sesión en ninguna tienda.

const T = () => AbortSignal.timeout(15000);

// ---- Clasificación por URL ----
export function storeFromUrl(url) {
  let h;
  try { h = new URL(url).hostname; } catch { return 'otro'; }
  if (h.endsWith('epicgames.com')) return 'epic';
  if (h === 'www.gog.com' || h === 'gog.com') return 'gog';
  if (h === 'store.steampowered.com') return 'steam';
  if (h === 'itch.io' || h.endsWith('.itch.io')) return 'itch';
  if (h.endsWith('ubisoft.com')) return 'ubisoft';
  if (h.endsWith('rockstargames.com')) return 'rockstar';
  return 'otro';
}

// Clave estable por juego, para no duplicar entre fuentes.
export function keyFor(store, url, title = '') {
  try {
    const u = new URL(url);
    if (store === 'epic') {
      const m = u.pathname.match(/\/p\/([^/?#]+)/);
      if (m) return `epic:${m[1].toLowerCase()}`;
    }
    if (store === 'steam') {
      const m = u.pathname.match(/\/(app|sub|bundle)\/(\d+)/);
      if (m) return `steam:${m[1]}/${m[2]}`;
    }
    if (store === 'itch') return `itch:${u.hostname}${u.pathname.replace(/\/$/, '')}`.toLowerCase();
    return `${store}:${u.hostname}${u.pathname.replace(/\/$/, '')}`.toLowerCase();
  } catch {
    return `${store}:${title.toLowerCase()}`;
  }
}

// ---- Epic: API oficial de promociones ----
export async function fromEpic() {
  const r = await fetch('https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US', { signal: T() });
  if (!r.ok) throw new Error(`Epic API ${r.status}`);
  const body = await r.json();
  const now = new Date();
  const out = [];
  for (const e of body?.data?.Catalog?.searchStore?.elements ?? []) {
    const offer = e.promotions?.promotionalOffers
      ?.flatMap(p => p.promotionalOffers ?? [])
      .find(o => o.discountSetting?.discountPercentage === 0 && new Date(o.startDate) <= now && now <= new Date(o.endDate));
    if (!offer) continue;
    const slug = e.catalogNs?.mappings?.find(m => m.pageType === 'productHome')?.pageSlug
      ?? e.catalogNs?.mappings?.[0]?.pageSlug
      ?? e.offerMappings?.find(m => m.pageType === 'productHome')?.pageSlug
      ?? e.offerMappings?.[0]?.pageSlug
      ?? e.productSlug?.replace(/\/home$/, '')
      ?? e.urlSlug;
    if (!slug) continue;
    const url = `https://store.epicgames.com/en-US/p/${slug}`;
    out.push({
      key: keyFor('epic', url), store: 'epic', title: e.title, url,
      endDate: offer.endDate, source: 'epic-api',
      verifiedFree: e.price?.totalPrice?.discountPrice === 0, // precio 0 confirmado por Epic
    });
  }
  return out;
}

// ---- GOG: banner de regalo en la portada (HTML renderizado en servidor) ----
export async function fromGog() {
  const r = await fetch('https://www.gog.com/en', { credentials: 'omit', signal: T() });
  if (!r.ok) throw new Error(`GOG ${r.status}`);
  const html = await r.text();
  if (!/id="giveaway"/.test(html)) return [];
  const header = html.match(/giveaway__content-header[^>]*>([\s\S]*?)<\//);
  const text = header ? header[1].replace(/<[^>]+>/g, '').trim() : '';
  const m = text.match(/Claim (.*?) and don't miss|Success! (.*?) was added/);
  const title = (m && (m[1] || m[2])) || text || 'Regalo de GOG';
  return [{
    key: `gog:giveaway:${title.toLowerCase()}`, store: 'gog', title,
    url: 'https://www.gog.com/en', endDate: null, source: 'gog', verifiedFree: true,
  }];
}

// ---- GamerPower: agregador de regalos de PC ----
function storeFromPlatforms(p = '') {
  if (/epic games/i.test(p)) return 'epic';
  if (/\bgog\b/i.test(p)) return 'gog';
  if (/itch\.io/i.test(p)) return 'itch';
  if (/ubisoft/i.test(p)) return 'ubisoft';
  return 'otro'; // "Steam" en GamerPower suele ser una clave en un sitio de terceros
}

// Cada enlace /open/... redirige a la tienda real; se resuelve una sola vez y se guarda.
async function resolveUrl(openUrl) {
  try {
    const r = await fetch(openUrl, { redirect: 'follow', credentials: 'omit', signal: AbortSignal.timeout(10000) });
    return r.url || openUrl;
  } catch {
    // Destino sin permiso de host (Fanatical, Alienware...): el navegador bloquea la lectura.
    return null;
  }
}

export async function fromGamerPower(resolvedCache) {
  const r = await fetch('https://www.gamerpower.com/api/giveaways?platform=pc&type=game', { signal: T() });
  if (!r.ok) throw new Error(`GamerPower ${r.status}`);
  const list = await r.json();
  if (!Array.isArray(list)) return []; // {status:0,...} cuando no hay regalos
  const activos = list.filter(g => !g.status || g.status === 'Active');
  // Resolver en paralelo los enlaces que aún no están en caché (solo se guardan los aciertos)
  await Promise.allSettled(activos.filter(g => !resolvedCache[`gp:${g.id}`]).map(async g => {
    const u = await resolveUrl(g.open_giveaway_url);
    if (u && u !== g.open_giveaway_url) resolvedCache[`gp:${g.id}`] = u;
  }));
  const out = [];
  for (const g of activos) {
    const url = resolvedCache[`gp:${g.id}`] || null;
    let store = url ? storeFromUrl(url) : 'otro';
    // Si el enlace no se pudo resolver, la plataforma dice de qué tienda es (pero sin URL no se automatiza)
    const sinUrl = !url;
    if (sinUrl) store = storeFromPlatforms(g.platforms);
    if (store === 'otro' && /rockstar/i.test(g.title)) store = 'rockstar';
    if (store === 'otro' && /ubisoft/i.test(`${g.title} ${g.platforms}`)) store = 'ubisoft';
    const finalUrl = url || g.gamerpower_url || g.open_giveaway_url;
    out.push({
      key: sinUrl || store === 'otro' || store === 'rockstar' ? `${store}:gp${g.id}` : keyFor(store, finalUrl, g.title),
      store,
      sinUrl,
      title: g.title.replace(/\s*\((Epic Games|Steam|itch\.?io|GOG|Ubisoft)\)\s*/i, ' ').replace(/\s*(Key )?Giveaway$/i, '').replace(/\s+Steam( Key)?$/i, '').trim(),
      url: finalUrl,
      endDate: g.end_date && g.end_date !== 'N/A' ? g.end_date.replace(' ', 'T') : null,
      source: 'gamerpower',
      verifiedFree: false,
      instrucciones: g.instructions,
      worth: g.worth,
    });
  }
  return out;
}
