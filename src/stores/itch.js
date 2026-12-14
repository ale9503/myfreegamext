// itch.io: juegos al 100% muestran "Download or claim". Flujo tomado de Smart123s/ItchClaim:
// POST {juego}/download_url -> página de descarga con formulario "claim_to_download_box".
import { S } from '../storage.js';
import { exec, go, sleep } from '../tabs.js';

function probeGame() {
  const buy = document.querySelector('.buy_row a.buy_btn');
  const sale = document.querySelector('.buy_row .sale_rate, .sale_rate')?.textContent?.trim() || '';
  return {
    logged: !document.querySelector('a.add_to_collection_btn[href*="/login"], a.follow_user_btn[href*="/login"]'),
    owned: !!document.querySelector('.ownership_reason'),
    buyText: buy?.textContent?.replace(/\s+/g, ' ').trim() || '',
    sale,
    csrf: document.querySelector('meta[name="csrf_token"]')?.getAttribute('value') || null,
    gameUrl: location.origin + location.pathname.replace(/\/(purchase|download.*)$/, '').replace(/\/$/, ''),
  };
}

async function getDownloadUrl(gameUrl, csrf) {
  const r = await fetch(`${gameUrl}/download_url`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ csrf_token: csrf }),
  });
  try { return await r.json(); } catch { return { errors: [`HTTP ${r.status}`] }; }
}

function submitClaim() {
  const form = document.querySelector('.claim_to_download_box form');
  if (!form) return false;
  const btn = form.querySelector('button, input[type=submit]');
  if (btn) btn.click(); else form.submit();
  return true;
}

export async function claimItch(item, ctx) {
  const { tabId, dry } = ctx;
  await go(tabId, item.url);
  await sleep(1000);
  const p = await exec(tabId, probeGame);
  if (!p) return { status: S.FALLA, note: 'La página no cargó' };
  if (!p.logged) return { status: S.SIN_SESION, note: 'Inicia sesión en itch.io en Brave' };
  if (p.owned) return { status: S.YA_TENIAS, note: '' };
  // Guardia: solo "Download or claim" con 100% de descuento
  if (!/download or claim/i.test(p.buyText) || !/100\s*%/.test(p.sale)) {
    return { status: S.NO_GRATIS, note: `Botón "${p.buyText || 'ninguno'}", descuento "${p.sale || 'ninguno'}"` };
  }
  if (dry) return { status: S.PRUEBA, note: 'Juego al 100% listo para reclamar (modo prueba)' };

  const d = await exec(tabId, getDownloadUrl, [p.gameUrl, p.csrf]);
  if (!d?.url) return { status: S.FALLA, note: `download_url: ${(d?.errors || ['sin url']).join(', ')}` };
  await go(tabId, d.url);
  await sleep(1000);
  const sent = await exec(tabId, submitClaim);
  if (!sent) return { status: S.MANUAL, note: 'No apareció el formulario de reclamo' };
  await sleep(3000);
  await go(tabId, p.gameUrl);
  const after = await exec(tabId, probeGame);
  if (after?.owned) return { status: S.RECLAMADO, note: '' };
  return { status: S.FALLA, note: 'Tras reclamar no aparece como tuyo' };
}
