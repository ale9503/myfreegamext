// GOG: el regalo de la portada se reclama visitando /giveaway/claim (responde JSON).
import { S } from '../storage.js';
import { exec, go, sleep } from '../tabs.js';

function probeGog() {
  const banner = document.querySelector('#giveaway');
  const header = document.querySelector('.giveaway__content-header')?.textContent?.trim() || '';
  return { banner: !!banner, header };
}

async function userData() {
  try {
    const r = await fetch('/userData.json', { credentials: 'include' });
    const j = await r.json();
    return { logged: !!j.isLoggedIn, user: j.username || null };
  } catch { return { logged: null, user: null }; }
}

async function claimGiveaway() {
  const r = await fetch('/giveaway/claim', { credentials: 'include' });
  return { code: r.status, body: (await r.text()).trim() };
}

async function unsubscribe() {
  // Desmarca boletines en la página de suscripciones (si GOG_DESUSCRIBIR está activo).
  const labels = [...document.querySelectorAll('li')].filter(li => /promotions and hot deals|trusted partners/i.test(li.textContent));
  let n = 0;
  for (const li of labels) {
    const cb = li.querySelector('input[type=checkbox]');
    if (cb?.checked) { li.querySelector('label')?.click(); n++; }
  }
  return n;
}

export async function claimGog(item, ctx) {
  const { tabId, dry, settings } = ctx;
  await go(tabId, 'https://www.gog.com/en');
  await sleep(2500);
  const u = await exec(tabId, userData);
  if (u?.logged === false) return { status: S.SIN_SESION, note: 'Inicia sesión en GOG en Brave' };
  const p = await exec(tabId, probeGog);
  if (ctx.diag) ctx.diag.portada = p;
  if (!p?.banner) return { status: S.TERMINADO, note: 'Ya no hay regalo en la portada' };
  if (/success!/i.test(p.header)) return { status: S.YA_TENIAS, note: '' };
  if (dry) return { status: S.PRUEBA, note: `Regalo visible: "${p.header}" (modo prueba)` };

  const r = await exec(tabId, claimGiveaway);
  if (ctx.diag) ctx.diag.respuestaClaim = r;
  if (!r) return { status: S.FALLA, note: 'Sin respuesta de /giveaway/claim' };
  let status = S.FALLA, note = r.body.slice(0, 120);
  if (r.body === '{}') { status = S.RECLAMADO; note = ''; }
  else {
    let msg = '';
    try { msg = JSON.parse(r.body).message || ''; } catch { /* no JSON */ }
    if (/already claimed/i.test(msg)) { status = S.YA_TENIAS; note = ''; }
    else if (/unauthorized/i.test(msg)) { status = S.SIN_SESION; note = 'Inicia sesión en GOG en Brave'; }
    else if (/ended/i.test(msg)) { status = S.TERMINADO; note = 'El regalo terminó'; }
  }
  if (status === S.RECLAMADO && settings.gogDesuscribir) {
    await go(tabId, 'https://www.gog.com/en/account/settings/subscriptions');
    await sleep(3000);
    const n = await exec(tabId, unsubscribe);
    note = n ? `Boletín desmarcado (${n})` : '';
  }
  return { status, note };
}
