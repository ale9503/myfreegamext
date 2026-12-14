import { DEFAULT_SETTINGS, asegurarVersion } from '../src/storage.js';
const $ = s => document.querySelector(s);
const send = msg => chrome.runtime.sendMessage(msg);

const PASOS = ['Tiendas', 'Qué buscar', 'Calidad', 'Géneros', '+18', 'Ritmo', 'Vista previa'];
const GOG_GENEROS = [['action', 'Acción'], ['adventure', 'Aventura'], ['racing', 'Carreras'], ['rpg', 'Rol'],
  ['shooter', 'Disparos'], ['simulation', 'Simulación'], ['sports', 'Deportes'], ['strategy', 'Estrategia']];
const LOGIN = { steam: 'https://store.steampowered.com/login/', gog: 'https://www.gog.com/', itch: 'https://itch.io/login', epic: 'https://www.epicgames.com/id/login' };
const NOMBRE = { steam: 'Steam', gog: 'GOG', itch: 'itch.io', epic: 'Epic Games' };
const ETIQUETA = { 'reclamado': 'Agregado', 'ya-tenias': 'Ya lo tenías', 'prueba': 'Se agregaría', 'manual': 'Hazlo tú',
  'sin-sesion': 'Sin sesión', 'captcha': 'Captcha', 'no-gratis': 'Bloqueado: no es 0', 'falla': 'Falló', 'nuevo': 'Pendiente' };

let settings, paso = 1, tags = [];
const cat = () => settings.catalogo;

// ---------- enlazar campos data-k con settings.catalogo ----------
const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
function setPath(o, p, v) {
  const ks = p.split('.'); const last = ks.pop();
  ks.reduce((a, k) => (a[k] ??= {}), o)[last] = v;
}
function cargarCampos() {
  document.querySelectorAll('[data-k]').forEach(el => {
    const v = getPath(cat(), el.dataset.k);
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
  });
  $('#itchTags').value = cat().itch.tags.join(', ');
  $('#itchExcluir').value = cat().itch.excluir.join(', ');
  $('#horas').textContent = settings.intervaloHoras;
  $('#editorasLista').value = cat().steam.calidad.editoras.lista.join('\n');
  reglaCalidad();
}
function leerCampos() {
  document.querySelectorAll('[data-k]').forEach(el => {
    const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) || 0 : el.value;
    setPath(cat(), el.dataset.k, v);
  });
  const lista = s => s.split(',').map(x => x.trim()).filter(Boolean);
  cat().itch.tags = lista($('#itchTags').value).map(t => t.toLowerCase().replace(/\s+/g, '-'));
  cat().itch.excluir = lista($('#itchExcluir').value);
  cat().steam.calidad.editoras.lista = $('#editorasLista').value.split('\n').map(x => x.trim()).filter(Boolean);
  const gm = [...document.querySelectorAll('[data-gog]:checked')].map(c => c.dataset.gog);
  cat().gog.generos = gm.length === GOG_GENEROS.length ? [] : gm; // todos marcados = sin filtro
  const r = reglaSteam();
  if (r) { cat().steam.tagsIncluir = r.incluir; cat().steam.tagsExcluir = r.excluir; }
}
async function guardar(configurado = cat().configurado) {
  leerCampos();
  cat().configurado = configurado;
  await send({ cmd: 'guardarAjustes', settings });
}

// ---------- puntaje de calidad (juegos nuevos de Steam) ----------
function reglaCalidad() {
  const on = $('[data-k="steam.calidad.on"]').checked;
  $('#calidadCampos').classList.toggle('hidden', !on);
  $('#calidadApagada').classList.toggle('hidden', on);
  // El precio solo existe en promos: para juegos nuevos no cuenta salvo que el puntaje se aplique a promos
  const aPromos = $('[data-k="steam.calidad.aPromos"]').checked;
  const activas = [...document.querySelectorAll('[data-senal]:checked')]
    .filter(c => aPromos || c.dataset.k !== 'steam.calidad.precio.on').length;
  const min = Number($('[data-k="steam.calidad.minPuntos"]').value) || 0;
  const maxPts = activas + ($('[data-k="steam.calidad.jugadores.on"]').checked && Number($('[data-k="steam.calidad.jugadores.minDoble"]').value) > 0 ? 1 : 0);
  const r = $('#calidadRegla');
  r.classList.toggle('aviso', min > maxPts);
  r.innerHTML = min > maxPts
    ? `Pides <b>${min} puntos</b> pero con las señales activas el máximo es <b>${maxPts}</b>: ningún juego nuevo podría entrar.`
    : `Un juego nuevo entra si suma <b>${min} de ${maxPts}</b> puntos posibles (${activas} señales activas; muchos jugadores vale 2).`;
}
document.querySelectorAll('[data-k^="steam.calidad"]').forEach(el => el.addEventListener('input', reglaCalidad));
$('#calidadRecomendados').addEventListener('click', async () => {
  const d = await send({ cmd: 'ajustesPorDefecto' });
  if (!d?.calidad) return;
  cat().steam.calidad = structuredClone(d.calidad);
  cargarCampos();
  renderEstilo();
});
$('#verEditoras').addEventListener('click', e => { e.preventDefault(); $('#editorasBox').classList.toggle('hidden'); });

// ---------- estilo favorito (etiquetas que suman un punto) ----------
const nombreTag = id => tags.find(t => t.tagid === id)?.name || `#${id}`;
function renderEstilo() {
  const g = cat().steam.calidad.generos;
  if (!tags.length) return;
  $('#estiloSel').innerHTML = g.tags.map(id => `<span class="chip est" data-quitar="${id}" title="Quitar">${nombreTag(id)}</span>`).join('')
    || '<span class="muted">Ninguna: esta señal no sumará puntos.</span>';
  $('#estiloOpciones').innerHTML = tags.filter(t => !g.tags.includes(t.tagid)).map(t => `<option value="${t.name}">`).join('');
}
$('#estiloSel').addEventListener('click', e => {
  const c = e.target.closest('[data-quitar]'); if (!c) return;
  const g = cat().steam.calidad.generos; g.tags = g.tags.filter(id => id !== Number(c.dataset.quitar)); renderEstilo();
});
function agregarEstilo() {
  const v = $('#estiloBuscar').value.trim().toLowerCase();
  const t = tags.find(x => x.name.toLowerCase() === v) || tags.find(x => x.name.toLowerCase().includes(v));
  const g = cat().steam.calidad.generos;
  if (v && t && !g.tags.includes(t.tagid)) g.tags.push(t.tagid);
  $('#estiloBuscar').value = ''; renderEstilo();
}
$('#estiloAgregar').addEventListener('click', agregarEstilo);
$('#estiloBuscar').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); agregarEstilo(); } });
$('#estiloRecomendadas').addEventListener('click', async () => {
  const d = await send({ cmd: 'ajustesPorDefecto' });
  if (d?.calidad) { cat().steam.calidad.generos.tags = d.calidad.generos.tags; renderEstilo(); }
});

// ---------- visibilidad por tienda ----------
function aplicarTiendas() {
  document.querySelectorAll('[data-store]').forEach(el => {
    const on = el.dataset.store.split(' ').some(s => cat()[s]?.on);
    el.classList.toggle('hidden', !on);
  });
}

// ---------- etiquetas de Steam: lista con casillas, todas marcadas por defecto ----------
// marcados = etiquetas permitidas. Regla que se guarda:
//  - todas marcadas            → sin filtro
//  - desmarcaste menos de la mitad → se DESCARTAN juegos con alguna etiqueta desmarcada
//  - dejaste marcadas la mitad o menos → SOLO juegos con al menos una etiqueta marcada
let marcados = null; // Set de tagids; null hasta que cargan las etiquetas

function iniciarMarcados() {
  const s = cat().steam;
  if (s.tagsIncluir.length) marcados = new Set(s.tagsIncluir);
  else marcados = new Set(tags.map(t => t.tagid).filter(id => !s.tagsExcluir.includes(id)));
}
function reglaSteam() {
  if (!marcados) return null;
  const sin = tags.filter(t => !marcados.has(t.tagid));
  if (!sin.length) return { incluir: [], excluir: [], texto: `<b>Todas las etiquetas</b> (${tags.length}): no se filtra por género.` };
  if (marcados.size === 0) return { incluir: [], excluir: [], texto: '<b>Ninguna marcada</b>: así no se filtra por género. Marca al menos una.' };
  const nombres = l => l.slice(0, 8).map(t => t.name).join(', ') + (l.length > 8 ? ` y ${l.length - 8} más` : '');
  if (marcados.size > tags.length / 2) {
    return { incluir: [], excluir: sin.map(t => t.tagid), texto: `Se <b>descartan</b> los juegos con: ${nombres(sin)}.` };
  }
  const si = tags.filter(t => marcados.has(t.tagid));
  return { incluir: si.map(t => t.tagid), excluir: [], texto: `<b>Solo</b> juegos que tengan al menos una de: ${nombres(si)}.` };
}
function renderRegla() { const r = reglaSteam(); if (r) $('#tagRegla').innerHTML = r.texto; }
const visibles = () => { const q = $('#tagBuscar').value.trim().toLowerCase(); return tags.filter(t => !q || t.name.toLowerCase().includes(q)); };
function renderTags() {
  if (!marcados) return;
  const q = $('#tagBuscar').value.trim();
  const lista = visibles();
  $('#tagList').innerHTML = lista.map(t => `<label class="${marcados.has(t.tagid) ? '' : 'off'}"><input type="checkbox" data-tag="${t.tagid}" ${marcados.has(t.tagid) ? 'checked' : ''}><span>${t.name}</span></label>`).join('')
    || '<p class="muted" style="padding:6px">Sin resultados</p>';
  $('#tagFiltroBtns').classList.toggle('hidden', !q);
  $('#tagFiltroInfo').textContent = q ? `${lista.length} coinciden con «${q}»` : '';
  renderRegla();
}
$('#tagList').addEventListener('change', e => {
  const c = e.target.closest('[data-tag]'); if (!c) return;
  const id = Number(c.dataset.tag);
  if (c.checked) marcados.add(id); else marcados.delete(id);
  c.parentElement.classList.toggle('off', !c.checked);
  renderRegla();
});
$('#tagBuscar').addEventListener('input', renderTags);
$('#tagTodos').addEventListener('click', () => { marcados = new Set(tags.map(t => t.tagid)); renderTags(); });
$('#tagNinguno').addEventListener('click', () => { marcados = new Set(); renderTags(); });
$('#tagMarcarVis').addEventListener('click', () => { visibles().forEach(t => marcados.add(t.tagid)); renderTags(); });
$('#tagDesmarcarVis').addEventListener('click', () => { visibles().forEach(t => marcados.delete(t.tagid)); renderTags(); });

// ---------- géneros de GOG: todos marcados por defecto ----------
function renderGog() {
  const todos = !cat().gog.generos.length;
  $('#gogGeneros').innerHTML = GOG_GENEROS.map(([s, n]) => `<label class="row"><input type="checkbox" data-gog="${s}" ${todos || cat().gog.generos.includes(s) ? 'checked' : ''}> ${n}</label>`).join('');
  reglaGog();
}
function reglaGog() {
  const m = [...document.querySelectorAll('[data-gog]:checked')];
  $('#gogRegla').textContent = m.length === GOG_GENEROS.length || !m.length ? 'Todos los géneros.' : `Solo: ${m.map(c => c.parentElement.textContent.trim()).join(', ')}.`;
}
$('#gogGeneros').addEventListener('change', reglaGog);
$('#gogTodos').addEventListener('click', () => { document.querySelectorAll('[data-gog]').forEach(c => { c.checked = true; }); reglaGog(); });

// ---------- vista previa ----------
function renderPreview(store, r) {
  const res = r.resumen || {};
  const partes = [res.prueba && `${res.prueba} se agregarían`, res.manual && `${res.manual} para hacer tú`,
    res.f2p && `${res.f2p} gratis para jugar: Steam no deja agregarlos desde la web, solo instalándolos; quedan en el popup → Catálogo para que elijas`,
    res.rechazados && `${res.rechazados} descartados por filtros`, res.sinSesion && `<b>sin sesión:</b> <a href="${LOGIN[store]}" target="_blank">inicia sesión en ${NOMBRE[store]}</a> en esta misma ventana de Brave y vuelve a probar`,
    res.limite && 'Steam pidió ir más despacio', res.nota, res.error && `<b>Falló: ${res.error}</b>`].filter(Boolean).join(' · ');
  const lis = (r.items || []).filter(i => i.categoria !== 'f2p').slice(0, 40).map(i => `<li>${i.title} <span>— ${ETIQUETA[i.status] || i.status}${i.pct != null ? ` · ${i.pct}%` : ''}${i.reviews ? ` · ${i.reviews} reseñas` : ''}${i.categoria ? ` · ${i.categoria}` : ''}</span></li>`).join('');
  return `<div class="res"><h3>${NOMBRE[store]}</h3><div class="muted">${partes || 'Nada encontrado con estos filtros en esta pasada.'}</div>${lis ? `<ul>${lis}</ul>` : ''}</div>`;
}
function renderPreviewBtns() {
  $('#previewBtns').innerHTML = Object.keys(NOMBRE).filter(s => cat()[s].on)
    .map(s => `<button data-previa="${s}">Probar ${NOMBRE[s]}</button>`).join('');
}
$('#previewBtns').addEventListener('click', async e => {
  const b = e.target.closest('[data-previa]'); if (!b) return;
  const store = b.dataset.previa;
  document.querySelectorAll('[data-previa]').forEach(x => { x.disabled = true; });
  $('#estado').textContent = `Probando ${NOMBRE[store]}… (puede tardar un par de minutos)`;
  await guardar();
  // Si hay otra revisión en curso: la automática se detiene en el siguiente juego; una manual, se espera (hasta 10 min)
  let r;
  for (let i = 0; i < 300; i++) {
    r = await send({ cmd: 'previa', store });
    if (r?.ok || !r?.enCurso) break;
    const en = r.paso ? ` (va en: ${r.paso})` : '';
    $('#estado').textContent = r.deteniendo
      ? `Deteniendo «${r.tipo || 'la revisión automática'}» para hacer la vista previa${en}…`
      : `Está en curso «${r.tipo || 'otra tarea'}»${en}; la vista previa empieza cuando termine (o detenla desde el popup)…`;
    await new Promise(res => setTimeout(res, 2000));
  }
  $('#previewOut').insertAdjacentHTML('afterbegin', r?.ok ? renderPreview(store, r) : `<div class="res">${r?.msg || 'Falló la vista previa'}</div>`);
  $('#estado').textContent = '';
  document.querySelectorAll('[data-previa]').forEach(x => { x.disabled = false; });
});

// ---------- navegación ----------
function mostrar(n) {
  paso = Math.min(Math.max(1, n), PASOS.length);
  document.querySelectorAll('section[data-step]').forEach(s => s.classList.toggle('hidden', Number(s.dataset.step) !== paso));
  $('#steps').innerHTML = PASOS.map((t, i) => `<li data-ir="${i + 1}" class="${i + 1 === paso ? 'on' : i + 1 < paso ? 'done' : ''}">${i + 1}. ${t}</li>`).join('');
  $('#atras').disabled = paso === 1;
  $('#siguiente').textContent = paso === PASOS.length ? 'Guardar y activar' : 'Siguiente';
  if (paso === PASOS.length) renderPreviewBtns();
}
$('#steps').addEventListener('click', async e => { const li = e.target.closest('[data-ir]'); if (li) { leerCampos(); aplicarTiendas(); await guardar(); mostrar(Number(li.dataset.ir)); } });
$('#atras').addEventListener('click', async () => { await guardar(); mostrar(paso - 1); });
$('#siguiente').addEventListener('click', async () => {
  leerCampos(); aplicarTiendas();
  if (paso === PASOS.length) {
    await guardar(true);
    $('#estado').textContent = settings.modoPrueba
      ? 'Guardado y activo. Sigue en modo prueba: apágalo en el popup cuando la vista previa te convenza.'
      : 'Guardado y activo. Se aplica desde la próxima revisión.';
    return;
  }
  await guardar();
  mostrar(paso + 1);
});
document.querySelectorAll('[data-k$=".on"]').forEach(c => c.addEventListener('change', () => { leerCampos(); aplicarTiendas(); }));

// ---------- inicio ----------
(async () => {
  const est = await send({ cmd: 'estado' });
  if (!(await asegurarVersion(est, 'wizard/wizard.html'))) {
    // Servicio de fondo con código viejo: se está recargando (y reabrirá esta página). No guardar nada mientras.
    document.body.innerHTML = '<main style="max-width:640px;margin:60px auto;font:15px system-ui;color:#ddd"><h2>Actualizando la extensión…</h2>' +
      '<p>El asistente se volverá a abrir solo. Si no pasa en unos segundos, abre <b>brave://extensions</b>, pulsa ↻ en <b>Juegos Gratis</b> y ábrelo de nuevo.</p></main>';
    return;
  }
  settings = est.settings;
  // Sección de calidad guardada vacía: valores recomendados
  if (!(Number(cat().steam.calidad?.minPuntos) >= 1)) cat().steam.calidad = structuredClone(DEFAULT_SETTINGS.catalogo.steam.calidad);
  renderGog();
  cargarCampos();
  aplicarTiendas();
  mostrar(1);
  const t = await send({ cmd: 'etiquetasSteam' });
  if (t?.ok) {
    tags = [...t.tags].sort((a, b) => a.name.localeCompare(b.name, 'es'));
    iniciarMarcados();
    renderEstilo();
    renderTags();
  } else $('#tagRegla').textContent = `No pude cargar las etiquetas de Steam (${t?.msg || 'error'}); se mantiene lo que tenías guardado.`;
})();
