// Epic Games Store. Selectores basados en vogler/free-games-claimer (rama dev, nov-2026),
// reescritos para correr dentro de tu propio navegador.
import { S } from '../storage.js';
import { exec, waitFor, go, reload, sleep, focusTab } from '../tabs.js';

const BUY_SEL = 'button[data-testid="purchase-cta-button"], button[class*="_sidebarBuyButton"]';

// ---------- funciones que se inyectan en la página (autocontenidas) ----------

function probeProduct(BUY_SEL) {
  const nav = document.querySelector('egs-navigation');
  const btn = document.querySelector(BUY_SEL);
  const text = (btn?.textContent || '').trim();
  const loading = !text || /^(loading|cargando)/i.test(text);
  const ageBtn = [...document.querySelectorAll('button')].find(b => /^(continue|continuar)$/i.test(b.textContent.trim()));
  return {
    logged: nav ? nav.getAttribute('isloggedin') : null,
    user: nav ? nav.getAttribute('displayname') : null,
    text,
    ready: !!btn && !loading,
    age: !!ageBtn,
    title: document.querySelector('h1')?.textContent?.trim() || null,
  };
}

function clickContinue() {
  const b = [...document.querySelectorAll('button')].find(b => /^(continue|continuar)$/i.test(b.textContent.trim()));
  if (b) b.click();
  return !!b;
}

function clickBuy(BUY_SEL) {
  const b = document.querySelector(BUY_SEL);
  if (!b) return false;
  b.click();
  return true;
}

// Corre en todos los marcos. Solo el marco del checkout responde algo.
// aceptarEula es false por defecto: así ninguna llamada olvidada acepta nada en tu cuenta.
function probeCheckout(aceptarEula = false) {
  const isTop = window === window.top;
  const txt = s => (s?.textContent || '').replace(/\s+/g, ' ').trim();
  const body = document.body;
  if (!body) return null;

  // Diálogos en la página principal tras pulsar "Get"
  if (isTop) {
    const eula = document.querySelector('input#agree');
    if (eula && aceptarEula) {
      if (!eula.checked) eula.click();
      const acc = [...document.querySelectorAll('button')].find(b => /^(accept|aceptar)$/i.test(txt(b)));
      if (acc) acc.click();
    }
    const done = /it's all yours|thank you for buying|is epic games launcher installed|download the epic games launcher|gracias por tu compra|todo tuyo/i.test(body.innerText || '');
    return { frame: 'top', done, eula: !!eula };
  }

  const looksCheckout = /purchase|checkout/i.test(location.href) || document.querySelector('[class*="payment"]');
  if (!looksCheckout) return null;

  const text = body.innerText || '';
  const captcha = !!document.querySelector('#h_captcha_challenge_checkout_free_prod iframe, iframe[src*="hcaptcha"], .h_captcha_challenge iframe');
  const region = /unavailable in your region|no disponible en tu región/i.test(text);
  const captchaFail = /failed to challenge captcha/i.test(text);

  // Guardia de precio: busca la etiqueta "Total" y el importe que la acompaña.
  let total = null; // 'zero' | 'nonzero' | null (no encontrado)
  const labels = [...document.querySelectorAll('span, div, p, dt, th, td, strong')]
    .filter(el => /^(total|precio total|total a pagar|order total)\s*:?$/i.test(txt(el)));
  for (const el of labels) {
    let box = el.parentElement;
    for (let i = 0; i < 3 && box; i++, box = box.parentElement) {
      // Solo el texto que viene DESPUÉS de la etiqueta (orden del documento), y su PRIMER importe:
      // así ni un "Subtotal" previo ni un "IVA 0.00" posterior cambian el resultado.
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      const parts = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (el.contains(n)) continue;
        if (el.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) parts.push(n.textContent);
      }
      const after = parts.join(' ');
      const first = after.match(/free|gratis|\d[\d.,]*/i);
      if (first) {
        total = /free|gratis/i.test(first[0]) || /^[0.,]+$/.test(first[0]) ? 'zero' : 'nonzero';
        break;
      }
    }
    if (total) break;
  }

  const btn = [...document.querySelectorAll('button')].find(b =>
    /^(place order|add to library|realizar pedido|añadir a la biblioteca|agregar a la biblioteca|hacer pedido)$/i.test(txt(b)));
  const btnReady = !!btn && !btn.disabled && !btn.querySelector('.payment-loading--loading');
  const accept = [...document.querySelectorAll('button')].find(b => /^(i accept|acepto)$/i.test(txt(b)));
  const pin = !!document.querySelector('.payment-pin-code');
  return { frame: 'checkout', captcha, captchaFail, region, total, btnReady, accept: !!accept, pin };
}

function clickPlaceOrder() {
  if (window === window.top) return null;
  const txt = s => (s?.textContent || '').replace(/\s+/g, ' ').trim();
  const accept = [...document.querySelectorAll('button')].find(b => /^(i accept|acepto)$/i.test(txt(b)));
  const btn = [...document.querySelectorAll('button')].find(b =>
    /^(place order|add to library|realizar pedido|añadir a la biblioteca|agregar a la biblioteca|hacer pedido)$/i.test(txt(b)));
  if (!btn) return null;
  btn.click();
  if (accept) setTimeout(() => accept.click(), 1500);
  return true;
}

// ---------- flujo ----------

async function setAgeCookies() {
  const exp = Math.floor(Date.now() / 1000) + 3600 * 24 * 365;
  await chrome.cookies.set({ url: 'https://store.epicgames.com/', domain: 'store.epicgames.com', name: 'HasAcceptedAgeGates', value: 'USK:9007199254740991,general:18,EPIC SUGGESTED RATING:18', path: '/', expirationDate: exp }).catch(() => {});
}

const owned = t => /in library|en la biblioteca|owned|en biblioteca/i.test(t);
const getBtn = t => /^(get|obtener|free|gratis|claim|reclamar)\b/i.test(t);

export async function claimEpic(item, ctx) {
  const { tabId, dry, notify } = ctx;
  const slug = item.url.match(/\/p\/([^/?#]+)/)?.[1];
  const url = slug ? `https://store.epicgames.com/en-US/p/${slug}` : item.url;
  await setAgeCookies();
  await go(tabId, url);

  let p = await waitFor(tabId, probeProduct, [BUY_SEL], r => r && (r.ready || r.logged === 'false'), { timeout: 45000 });
  if (p?.age) { await exec(tabId, clickContinue); await sleep(2000); p = await exec(tabId, probeProduct, [BUY_SEL]); }
  if (!p) return { status: S.FALLA, note: 'La página no cargó' };
  if (p.logged === 'false') return { status: S.SIN_SESION, note: 'Inicia sesión en Epic en Brave' };
  if (!p.ready) return { status: S.FALLA, note: 'No apareció el botón de compra' };
  if (owned(p.text)) return { status: S.YA_TENIAS, note: p.user ? `Cuenta: ${p.user}` : '' };
  if (/requires base game|requiere el juego base/i.test(p.text)) return { status: S.MANUAL, note: 'Requiere el juego base' };
  if (!getBtn(p.text)) return { status: S.NO_GRATIS, note: `El botón dice "${p.text}", no "Get"` };

  await exec(tabId, clickBuy, [BUY_SEL]);
  await sleep(1500);
  await exec(tabId, clickContinue); // "dispositivo no compatible", etc.

  // Esperar el checkout
  const findCk = r => r.find(x => x.frame === 'checkout');
  let ck;
  let captchaAvisado = false;
  const end = Date.now() + 60000;
  while (Date.now() < end) {
    const frames = await exec(tabId, probeCheckout, [!dry], { allFrames: true });
    ck = findCk(frames);
    if (dry && frames.some(f => f.frame === 'top' && f.eula)) {
      return { status: S.PRUEBA, note: 'Epic pide aceptar su EULA; se aceptará al reclamar de verdad (modo prueba)' };
    }
    if (frames.some(f => f.frame === 'top' && f.done)) break; // algunos juegos se agregan directo
    if (ck?.region) return { status: S.REGION, note: 'No disponible en tu región' };
    if (ck?.pin) return { status: S.MANUAL, note: 'Pide el PIN de control parental' };
    if (ck?.captcha && dry) {
      return { status: S.CAPTCHA, note: 'Epic pidió captcha (modo prueba): al reclamarlo tendrás que resolverlo tú' };
    }
    if (ck?.captcha && !ctx.interactivo) {
      // Revisión automática: no bloquear la revisión esperando a alguien que quizá no está
      await notify(`Epic: "${item.title}" pide captcha`, 'Abre el popup y pulsa «Reclamar» en ese juego para resolverlo tú.');
      return { status: S.CAPTCHA, note: 'Pide captcha: pulsa «Reclamar» en el popup para resolverlo' };
    }
    if (ck?.captcha && !captchaAvisado) {
      captchaAvisado = true;
      await focusTab(tabId);
      await notify(`Epic: resuelve el captcha de "${item.title}"`, 'Te dejé la ventana al frente. Tienes 3 minutos.');
      await ctx.esperando?.(`que resuelvas el captcha de Epic de «${item.title}» en la ventana de Brave`, 180000);
    }
    if (ck?.btnReady && !ck.captcha) break;
    await sleep(1000);
  }

  if (ck && !ck.captcha) {
    // Guardia de precio 0
    const libre = ck.total === 'zero' || (ck.total === null && item.verifiedFree);
    if (!libre) return { status: S.NO_GRATIS, note: ck.total === 'nonzero' ? 'El total del checkout no es 0' : 'No pude confirmar total 0 en el checkout' };
    if (dry) return { status: S.PRUEBA, note: 'Checkout listo con total 0; no se hizo clic (modo prueba)' };
    await exec(tabId, clickPlaceOrder, [], { allFrames: true });
  } else if (ck?.captcha) {
    // Dar tiempo a resolver el captcha a mano y luego verificar
    await waitFor(tabId, probeCheckout, [!dry], r => !findCk(r)?.captcha, { timeout: 180000, every: 2000, allFrames: true });
    const again = findCk(await exec(tabId, probeCheckout, [!dry], { allFrames: true }));
    if (again?.btnReady && (again.total === 'zero' || (again.total === null && item.verifiedFree)) && !dry) {
      await exec(tabId, clickPlaceOrder, [], { allFrames: true });
    }
  } else if (dry) {
    return { status: S.PRUEBA, note: 'No apareció checkout (modo prueba)' };
  }

  // Verificación real: recargar y leer el botón
  await waitFor(tabId, probeCheckout, [!dry], r => r.some(f => f.frame === 'top' && f.done), { timeout: 25000, allFrames: true });
  await reload(tabId);
  const after = await waitFor(tabId, probeProduct, [BUY_SEL], r => r && r.ready, { timeout: 30000 });
  if (after && owned(after.text)) return { status: S.RECLAMADO, note: '' };
  if (ck?.captcha || ck?.captchaFail) return { status: S.CAPTCHA, note: 'El captcha no se resolvió' };
  return { status: S.FALLA, note: `Tras el clic el botón dice "${after?.text ?? '?'}"` };
}
