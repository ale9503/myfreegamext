// Ayudas para manejar la pestaña de trabajo e inyectar funciones en ella.

export const sleep = ms => new Promise(r => setTimeout(r, ms));

let workWindowId = null;

async function windowAlive(id) {
  if (id == null) return false;
  try { await chrome.windows.get(id); return true; } catch { return false; }
}

// Abre una pestaña. Con ventanaVisible usa una ventana aparte sin foco: las páginas que
// dependen de estar visibles (Epic) funcionan mejor que en una pestaña de fondo.
export async function openTab(url, { ventanaVisible = true, active = false } = {}) {
  if (ventanaVisible) {
    if (!await windowAlive(workWindowId)) {
      const w = await chrome.windows.create({ url, focused: active, width: 1280, height: 900, type: 'normal' });
      workWindowId = w.id;
      return w.tabs[0].id;
    }
    const t = await chrome.tabs.create({ windowId: workWindowId, url, active: true });
    if (active) await chrome.windows.update(workWindowId, { focused: true });
    return t.id;
  }
  const t = await chrome.tabs.create({ url, active });
  return t.id;
}

export async function focusTab(tabId) {
  try {
    const t = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(t.windowId, { focused: true, state: 'normal' });
  } catch { /* pestaña cerrada */ }
}

export async function closeTab(tabId) {
  try { await chrome.tabs.remove(tabId); } catch { /* ya cerrada */ }
}

export async function waitComplete(tabId, timeout = 45000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const t = await chrome.tabs.get(tabId);
    if (t.status === 'complete') return true;
    await sleep(500);
  }
  return false;
}

export async function go(tabId, url) {
  await chrome.tabs.update(tabId, { url });
  await sleep(800);
  await waitComplete(tabId);
}

export async function reload(tabId) {
  await chrome.tabs.reload(tabId);
  await sleep(800);
  await waitComplete(tabId);
}

// Ejecuta func en la pestaña. Devuelve el resultado del marco principal,
// o con allFrames la lista de resultados no nulos de todos los marcos.
export async function exec(tabId, func, args = [], { allFrames = false } = {}) {
  try {
    const res = await chrome.scripting.executeScript({ target: { tabId, allFrames }, func, args });
    if (allFrames) return res.map(r => r.result).filter(r => r != null);
    return res[0]?.result;
  } catch (e) {
    // Página navegando o marco que desaparece: se trata como "todavía no".
    return allFrames ? [] : undefined;
  }
}

// Repite exec hasta que done(resultado) sea true o se acabe el tiempo.
export async function waitFor(tabId, func, args, done, { timeout = 30000, every = 1000, allFrames = false } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await exec(tabId, func, args, { allFrames });
    if (done(last)) return last;
    await sleep(every);
  }
  return last;
}
