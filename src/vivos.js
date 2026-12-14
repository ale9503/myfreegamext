// Casos en vivo por verificar: flujos que todavía no han ocurrido con cuentas reales.
// Cuando ocurren, se guarda lo que se vio (respuestas de la tienda, textos de botones, resultado),
// sin cookies ni datos de cuenta, para revisarlos después. Se ven en el popup → Registro.
import { VERSION_CODIGO } from './storage.js';

export const CASOS = {
  'gog-regalo': 'Regalo de GOG en la portada (reclamo vía /giveaway/claim)',
  'steam-promo': 'Promo -100% de Steam en el catálogo (licencia gratis por tiempo limitado)',
  'steam-regalo': 'Regalo de Steam avisado por GamerPower (página del juego)',
  'gog-catalogo': 'GOG con botón «añadir a la biblioteca» sin carrito',
  'ubisoft': 'Regalo de Ubisoft (asistido: abre la página y resalta el botón)',
};

const MAX_CAPTURAS = 5;
const MAX_TEXTO = 1500;

// Recorta textos largos y quita lo que no sea serializable
function limpiar(v, prof = 0) {
  if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.length > MAX_TEXTO ? `${v.slice(0, MAX_TEXTO)}…` : v;
  if (prof > 4) return '[…]';
  if (Array.isArray(v)) return v.slice(0, 20).map(x => limpiar(x, prof + 1));
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v).slice(0, 40).map(([k, x]) => [k, limpiar(x, prof + 1)]));
  return String(v);
}

export async function capturar(caso, datos) {
  try {
    const { casosVivos = {} } = await chrome.storage.local.get('casosVivos');
    const c = casosVivos[caso] || { capturas: [] };
    c.capturas = [{ t: Date.now(), version: VERSION_CODIGO, ...limpiar(datos) }, ...c.capturas].slice(0, MAX_CAPTURAS);
    // Solo cuenta como «por revisar» si fue de verdad (no en modo prueba)
    if (!datos.prueba) c.porRevisar = true;
    casosVivos[caso] = c;
    await chrome.storage.local.set({ casosVivos });
  } catch { /* capturar nunca debe romper un reclamo */ }
}

export async function marcarRevisado(caso) {
  const { casosVivos = {} } = await chrome.storage.local.get('casosVivos');
  if (casosVivos[caso]) { casosVivos[caso].porRevisar = false; casosVivos[caso].revisado = Date.now(); }
  await chrome.storage.local.set({ casosVivos });
}
