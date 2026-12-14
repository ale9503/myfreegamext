// Steam: los juegos "gratis para siempre" muestran un botón AddFreeLicense(subid).
// Ese endpoint solo agrega licencias gratuitas: nunca pasa por el carrito ni cobra.
import { S } from '../storage.js';
import { exec, go, reload, sleep } from '../tabs.js';

function probeSteam() {
  const logged = !!document.querySelector('#account_pulldown');
  const owned = !!document.querySelector('.game_area_already_owned');
  const ageGate = /agecheck/.test(location.pathname) || !!document.querySelector('#app_agegate');
  const offers = [];
  const sel = '[href*="AddFreeLicense"], [onclick*="AddFreeLicense"], [href*="addToCart"], [onclick*="addToCart"]';
  for (const el of document.querySelectorAll(sel)) {
    const src = (el.getAttribute('href') || '') + (el.getAttribute('onclick') || '');
    const m = src.match(/(AddFreeLicense|addToCart)\(\s*(\d+)/);
    if (!m) continue;
    const block = el.closest('.game_area_purchase_game, .game_area_purchase_game_wrapper') || el.parentElement;
    const pct = block?.querySelector('.discount_pct')?.textContent?.trim() || '';
    const price = block?.querySelector('.game_purchase_price, .discount_final_price')?.textContent?.trim() || '';
    const priceZero = /free|gratis|^[^\d]*[0.,]+[^\d]*$/i.test(price);
    // AddFreeLicense ya es una licencia gratis. Un addToCart solo cuenta si el bloque dice -100% Y precio 0:
    // en ese caso el paquete es la promo gratuita y se agrega por addfreelicense (nunca por el carrito).
    const ok = m[1] === 'AddFreeLicense' ? (pct === '-100%' || !price || priceZero) : (pct === '-100%' && priceZero);
    if (!offers.some(o => o.subid === m[2])) offers.push({ subid: m[2], via: m[1], pct, price, ok });
  }
  return { logged, owned, ageGate, offers, title: document.querySelector('#appHubAppName, .apphub_AppName')?.textContent?.trim() || null };
}

async function addFreeLicense(subid) {
  const sessionid = document.cookie.match(/(?:^|;\s*)sessionid=([^;]+)/)?.[1];
  if (!sessionid) return { ok: false, err: 'sin sessionid' };
  const r = await fetch(`/freelicense/addfreelicense/${subid}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    body: new URLSearchParams({ ajax: 'true', sessionid }).toString(),
  });
  return { ok: r.ok, code: r.status, body: (await r.text()).slice(0, 200) };
}

async function setAgeCookies() {
  const exp = Math.floor(Date.now() / 1000) + 3600 * 24 * 365;
  const base = { url: 'https://store.steampowered.com/', path: '/', expirationDate: exp };
  for (const [name, value] of [['birthtime', '568022401'], ['lastagecheckage', '1-0-1988'], ['wants_mature_content', '1']]) {
    await chrome.cookies.set({ ...base, name, value }).catch(() => {});
  }
}

export async function claimSteam(item, ctx) {
  const { tabId, dry } = ctx;
  await setAgeCookies();
  await go(tabId, item.url);
  await sleep(1500);
  let p = await exec(tabId, probeSteam);
  if (!p) return { status: S.FALLA, note: 'La página no cargó' };
  if (p.ageGate) { await reload(tabId); p = await exec(tabId, probeSteam); }
  if (ctx.diag) ctx.diag.pagina = { url: item.url, owned: p.owned, offers: p.offers };
  if (!p.logged) return { status: S.SIN_SESION, note: 'Inicia sesión en Steam en Brave' };
  if (p.owned) return { status: S.YA_TENIAS, note: '' };
  const offer = p.offers.find(o => o.ok);
  if (!offer) {
    if (p.offers.length) return { status: S.NO_GRATIS, note: 'Hay licencia pero no está a -100%' };
    return { status: S.MANUAL, note: 'No hay botón "Agregar a la cuenta" (puede ser fin de semana gratis o terminó)' };
  }
  if (dry) return { status: S.PRUEBA, note: `Licencia gratis ${offer.subid} lista (modo prueba)` };

  const r = await exec(tabId, addFreeLicense, [offer.subid]);
  await sleep(2000);
  await reload(tabId);
  const after = await exec(tabId, probeSteam);
  if (ctx.diag) { ctx.diag.respuestaLicencia = r; ctx.diag.despues = { owned: after?.owned, offers: after?.offers }; }
  if (after?.owned) return { status: S.RECLAMADO, note: '' };
  return { status: S.FALLA, note: `addfreelicense respondió ${r?.code ?? '?'}: ${r?.body ?? r?.err ?? ''}`.slice(0, 160) };
}
