// Ubisoft: los regalos cambian de formato en cada evento (web, Ubisoft Connect, registro).
// Modo asistido: abre la página al frente, resalta el botón probable y te avisa. No hace clic.
import { S } from '../storage.js';
import { exec, go, sleep, focusTab } from '../tabs.js';

function highlightFreeButton() {
  const re = /(get it free|get for free|claim|add to (my )?library|obtener gratis|consíguelo gratis|reclamar|añadir a (la|mi) biblioteca)/i;
  const cands = [...document.querySelectorAll('button, a')].filter(b => re.test(b.textContent || ''));
  for (const b of cands.slice(0, 3)) {
    b.style.outline = '4px solid #c7ed66';
    b.style.outlineOffset = '3px';
  }
  if (cands[0]) cands[0].scrollIntoView({ block: 'center' });
  return cands.length;
}

export async function claimUbisoft(item, ctx) {
  const { tabId, notify, dry } = ctx;
  if (dry) return { status: S.PRUEBA, note: 'Abriría la página y resaltaría el botón (modo prueba)' };
  await go(tabId, item.url);
  await sleep(2500);
  const n = await exec(tabId, highlightFreeButton);
  if (ctx.diag) ctx.diag.pagina = { url: item.url, urlFinal: (await chrome.tabs.get(tabId).catch(() => null))?.url, botonesResaltados: n };
  if (ctx.interactivo) await focusTab(tabId); // en revisiones automáticas no te saca de lo que estés haciendo
  await notify(`Ubisoft: "${item.title}" gratis`, n ? 'Te resalté el botón en verde; haz clic tú.' : 'Abrí la página; reclámalo tú.');
  return { status: S.MANUAL, note: n ? 'Página abierta con el botón resaltado' : 'Página abierta' };
}
