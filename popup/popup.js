import { asegurarVersion } from '../src/storage.js';
const $ = s => document.querySelector(s);
const send = msg => chrome.runtime.sendMessage(msg);
// Con tiempo límite: si el proceso de fondo no contesta, el popup lo dice en vez de quedarse esperando
const sendT = (msg, ms = 4000) => Promise.race([
  send(msg).catch(e => ({ __error: e.message })),
  new Promise(r => setTimeout(() => r({ __timeout: true }), ms)),
]);

const ETIQUETA = {
  'nuevo': 'Pendiente', 'reclamado': 'Reclamado', 'ya-tenias': 'Ya lo tenías', 'prueba': 'Prueba OK',
  'manual': 'Hazlo tú', 'sin-sesion': 'Sin sesión', 'captcha': 'Captcha', 'no-gratis': 'Bloqueado: no es 0',
  'region': 'No en tu región', 'terminado': 'Terminó', 'falla': 'Falló', 'ignorado': 'Ignorado',
};
// Regalos que solo se avisan (Rockstar, sitios de terceros) van en su propio grupo al final
const soloAviso = it => (it.store === 'otro' || it.store === 'rockstar' || it.sinUrl) && it.status === 'manual';
const GRUPOS = [
  ['Requieren tu atención', it => ['manual', 'sin-sesion', 'captcha', 'falla', 'no-gratis'].includes(it.status) && !soloAviso(it)],
  ['En curso', it => ['nuevo', 'prueba'].includes(it.status)],
  ['Listos', it => ['reclamado', 'ya-tenias'].includes(it.status)],
  ['Otros regalos (se reclaman en su sitio)', soloAviso],
  ['Cerrados', it => ['terminado', 'region', 'ignorado'].includes(it.status)],
];

let estado;

const fecha = t => t ? new Date(t).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const GRUPOS_CAT = [
  ['Agregados a tu biblioteca', it => it.status === 'reclamado'],
  ['Se agregarían (modo prueba)', it => it.status === 'prueba'],
  ['Pendientes', it => it.status === 'nuevo'],
  ['Hazlo tú', it => it.status === 'manual' && it.categoria !== 'f2p' && it.store !== 'gog'],
  // GOG entrega estos gratis solo pasando por el carrito con total 0; la extensión nunca toca el carrito
  ['GOG · agrégalos tú: «Añadir al carrito» y pagar 0 (opcional)', it => it.status === 'manual' && it.store === 'gog', (a, b) => (b.reviews || 0) - (a.reviews || 0)],
  ['Problemas', it => ['falla', 'sin-sesion', 'captcha', 'no-gratis'].includes(it.status)],
  // Al final y por reseñas: opcionales, Steam solo los agrega al instalarlos
  ['Gratis para jugar · se agregan al instalarlos (opcional)', it => it.categoria === 'f2p' && it.status === 'manual', (a, b) => (b.reviews || 0) - (a.reviews || 0)],
];
const LIMITE_GRUPO = 40;

function renderCatalogo() {
  const c = estado.settings.catalogo;
  if (!c.configurado) {
    $('#catResumen').innerHTML = `<p class="muted center">Aún no configuras qué juegos gratis buscar.<br><br><button id="abrirAsistente" class="primary">Abrir asistente</button></p>`;
    $('#catLista').innerHTML = '';
    $('#abrirAsistente').onclick = () => chrome.runtime.openOptionsPage();
    return;
  }
  const items = Object.values(estado.items).filter(it => it.source === 'catalogo').sort((a, b) => (b.lastTry || 0) - (a.lastTry || 0));
  const tiendas = ['steam', 'gog', 'itch', 'epic'].filter(s => c[s].on);
  $('#catResumen').innerHTML = `<div class="resumen">${tiendas.map(s => {
    const de = items.filter(i => i.store === s);
    return `<div><b>${esc(estado.stores[s].name)}</b>${de.filter(i => i.status === 'reclamado').length} agregados · ${de.filter(i => i.status === 'prueba').length} en prueba · ${de.filter(i => i.status === 'manual' && i.categoria !== 'f2p').length} para ti${de.some(i => i.categoria === 'f2p') ? ` · ${de.filter(i => i.categoria === 'f2p' && i.status === 'manual').length} gratis para jugar` : ''}</div>`;
  }).join('')}</div>`;
  const lista = $('#catLista');
  lista.innerHTML = '';
  for (const [titulo, pertenece, orden] of GRUPOS_CAT) {
    const g = items.filter(pertenece);
    if (orden) g.sort(orden);
    if (!g.length) continue;
    lista.insertAdjacentHTML('beforeend', `<div class="grupo">${titulo} (${g.length})</div>`);
    for (const it of g.slice(0, LIMITE_GRUPO)) lista.insertAdjacentHTML('beforeend', tarjeta(it, true));
    if (g.length > LIMITE_GRUPO) lista.insertAdjacentHTML('beforeend', `<div class="mas">y ${g.length - LIMITE_GRUPO} más…</div>`);
  }
  if (!items.length) lista.innerHTML = '<p class="muted center">Todavía nada. Pulsa «Revisar ahora» o usa la vista previa del asistente.</p>';
}

function tarjeta(it, catalogo = false) {
  const tienda = estado.stores[it.store]?.name || it.store;
  const fin = it.endDate ? `hasta ${fecha(it.endDate)}` : '';
  const extra = [fin, it.worth && it.worth !== 'N/A' ? `vale ${it.worth}` : '', it.pct != null ? `${it.pct}% positivas` : '',
    it.reviews ? `${it.reviews} reseñas` : '', it.categoria === 'dlc' ? 'DLC' : '', it.lastTry ? `último intento ${fecha(it.lastTry)}` : ''].filter(Boolean).join(' · ');
  const reintentar = catalogo ? ['falla', 'sin-sesion', 'captcha'].includes(it.status)
    : !['reclamado', 'ya-tenias', 'ignorado'].includes(it.status) && (estado.stores[it.store]?.auto || it.store === 'ubisoft');
  return `
    <div class="item">
      <div class="top">
        <span><span class="store">${esc(tienda)}</span><a href="${esc(it.url)}" target="_blank">${esc(it.title)}</a></span>
        <span class="pill ${esc(it.status)}">${esc(it.categoria === 'f2p' ? 'Gratis para jugar' : ETIQUETA[it.status] || it.status)}</span>
      </div>
      <div class="meta">${esc(extra)}</div>
      ${it.note ? `<div class="note">${esc(it.note)}</div>` : ''}
      <div class="btns">
        ${it.instalar && it.status === 'manual' ? `<button data-act="instalar" data-key="${esc(it.key)}">Instalar en Steam</button>` : ''}
        ${reintentar ? `<button data-act="reclamar" data-key="${esc(it.key)}">${it.store === 'ubisoft' ? 'Abrir' : 'Intentar ahora'}</button>` : ''}
        ${!['ignorado', 'reclamado', 'ya-tenias'].includes(it.status) ? `<button data-act="ignorar" data-key="${esc(it.key)}">Ignorar</button>` : ''}
      </div>
    </div>`;
}

function renderJuegos() {
  const items = Object.values(estado.items).filter(it => it.source !== 'catalogo').sort((a, b) => (b.firstSeen || 0) - (a.firstSeen || 0));
  const lista = $('#lista');
  lista.innerHTML = '';
  $('#vacio').hidden = items.length > 0;
  for (const [titulo, pertenece] of GRUPOS) {
    const g = items.filter(pertenece);
    if (!g.length) continue;
    lista.insertAdjacentHTML('beforeend', `<div class="grupo">${titulo} (${g.length})</div>`);
    for (const it of g) lista.insertAdjacentHTML('beforeend', tarjeta(it));
  }
}

function renderAjustes() {
  const s = estado.settings;
  for (const k of ['modoPrueba', 'ventanaVisible', 'cerrarPestanas', 'gogDesuscribir']) $(`#${k}`).checked = !!s[k];
  $('#intervaloHoras').value = s.intervaloHoras;
  $('#tiendas').innerHTML = Object.entries(estado.stores).map(([k, v]) => `
    <label class="row"><input type="checkbox" data-tienda="${k}" ${s.tiendas[k] !== false ? 'checked' : ''}>
    <span>${esc(v.name)} <small class="muted">${v.auto ? 'automático' : k === 'ubisoft' ? 'asistido' : 'solo aviso'}</small></span></label>`).join('');
}

// ---------- casos en vivo ----------
let casos = null;
async function renderCasos() {
  const r = await sendT({ cmd: 'casosVivos' });
  if (!r?.casos) return;
  casos = r;
  const porRevisar = Object.values(r.datos).some(c => c.porRevisar);
  document.querySelector('.tabs [data-tab="registro"]').classList.toggle('aviso', porRevisar);
  $('#casos').innerHTML = Object.entries(r.casos).map(([k, nombre]) => {
    const c = r.datos[k];
    const u = c?.capturas?.[0];
    const estadoCaso = !u ? '<span class="muted">Esperando que ocurra.</span>'
      : `${c.porRevisar ? '<b>Capturado: por revisar.</b>' : c.revisado ? 'Revisado.' : 'Solo en modo prueba.'} Última: ${fecha(u.t)} · ${esc(u.juego || '')} · ${esc(u.resultado || u.resultadoFinal || (u.prueba ? 'prueba' : ''))} (${c.capturas.length} guardada${c.capturas.length > 1 ? 's' : ''})`;
    return `<div class="caso ${c?.porRevisar ? 'nuevo' : ''}"><div><b>${esc(nombre)}</b></div><div>${estadoCaso}</div>
      ${u ? `<div class="btns"><button data-caso-copiar="${k}">Copiar datos</button>${c.porRevisar ? `<button data-caso-ok="${k}">Marcar revisado</button>` : ''}</div>` : ''}</div>`;
  }).join('');
}
$('#casos').addEventListener('click', async e => {
  const cp = e.target.closest('[data-caso-copiar]'), ok = e.target.closest('[data-caso-ok]');
  if (cp) {
    const k = cp.dataset.casoCopiar;
    await navigator.clipboard.writeText(JSON.stringify({ caso: k, descripcion: casos.casos[k], ...casos.datos[k] }, null, 2));
    cp.textContent = 'Copiado';
  }
  if (ok) { await sendT({ cmd: 'casoRevisado', caso: ok.dataset.casoOk }); renderCasos(); }
});

function renderLog() {
  $('#log').innerHTML = estado.log.map(l => `<li><time>${fecha(l.t)}</time>${esc(l.msg)}</li>`).join('') || '<li class="muted">Sin actividad.</li>';
}

// ---------- panel de actividad: qué se está ejecutando, siempre a la vista ----------
const TIPO = { alarma: 'Revisión automática', manual: 'Revisión que pediste', reclamo: 'Reclamo de un juego', previa: 'Vista previa del asistente' };
const SIN_AVANCE_MS = 4 * 60000; // un paso que no cambia en 4 min, sin espera anunciada, se marca como posible atasco
const DETENER_GRACIA_MS = 20000; // si «Detener» no surte efecto en 20 s, se ofrece forzar
let act = null; // última respuesta de {cmd:'actividad'}
let sinRespuesta = null; // texto del error si el proceso de fondo no contestó

const dur = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
};
const hora = t => new Date(t).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });

function renderActividad() {
  const el = $('#actividad');
  const ahora = Date.now();
  if (sinRespuesta) {
    el.className = 'act bad';
    el.innerHTML = `<div><b>El proceso de fondo de la extensión no responde</b> (${esc(sinRespuesta)}).</div>
      <div>No se está ejecutando nada que puedas ver. Reiniciarla corta cualquier cosa a medias; lo pendiente se hace en la próxima revisión.</div>
      <div class="btns"><button data-ctl="reiniciar">Reiniciar extensión</button></div>`;
    $('#revisar').disabled = true;
    return;
  }
  if (!act) return;
  const a = act.actividad;
  if (!a) {
    const u = act.ultima;
    const pausaSteam = act.steamBackoff > ahora ? `<div class="alerta">Steam pidió ir más despacio: sin búsquedas nuevas en Steam hasta las ${hora(act.steamBackoff)}.</div>` : '';
    el.className = 'act idle';
    el.innerHTML = `<div><b>En reposo:</b> no se está ejecutando nada.</div>
      <div>${act.proxima ? `Próxima revisión automática: ${hora(act.proxima)} (en ${dur(act.proxima - ahora)}).` : 'Sin revisión automática programada.'}</div>
      ${u ? `<div class="muted">Última: ${esc(TIPO[u.tipo] || u.tipo)} · ${hora(u.inicio)} → ${hora(u.fin)} (${dur(u.fin - u.inicio)}) · ${esc(u.resultado)}</div>` : ''}${pausaSteam}`;
    $('#revisar').disabled = false;
    $('#revisar').title = '';
    return;
  }
  const enPaso = ahora - a.pasoDesde;
  const esperaViva = a.espera && (!a.espera.hasta || a.espera.hasta > ahora);
  const atascado = !esperaViva && !a.deteniendo && enPaso > SIN_AVANCE_MS;
  const detenerLento = a.deteniendo && ahora - a.deteniendo.desde > DETENER_GRACIA_MS;
  const lineas = [
    `<div><b>${esc(TIPO[a.tipo] || a.tipo)}</b> en curso desde las ${hora(a.inicio)} · lleva ${dur(ahora - a.inicio)}</div>`,
    a.etapas?.length ? `<div>Etapa ${a.etapa + 1} de ${a.etapas.length}: ${esc(a.etapas[a.etapa] || '')}${a.etapas.length > a.etapa + 1 ? ` <span class="muted">· después: ${esc(a.etapas.slice(a.etapa + 1).join(', '))}</span>` : ''}</div>` : '',
    `<div>Ahora: ${esc(a.paso || '—')} <span class="muted">· hace ${dur(enPaso)}</span></div>`,
    esperaViva ? `<div class="espera">Esperando ${esc(a.espera.motivo)}${a.espera.hasta ? ` · quedan ${dur(a.espera.hasta - ahora)}` : ''}</div>` : '',
    a.deteniendo ? `<div class="alerta">Deteniéndose (${esc(a.deteniendo.motivo)}) hace ${dur(ahora - a.deteniendo.desde)}: termina lo que está haciendo y para.</div>` : '',
    atascado ? `<div class="alerta">Sin avances hace ${dur(enPaso)} en este paso. Suele ser una página que no termina de cargar. Pulsa «Detener»; si no para en 20 s, «Forzar».</div>` : '',
    detenerLento ? `<div class="alerta">No ha parado todavía: está dentro de una espera larga. «Forzar» la corta ya (reinicia la extensión).</div>` : '',
  ];
  const btns = [
    !a.deteniendo ? '<button data-ctl="detener">Detener</button>' : '',
    atascado || detenerLento ? '<button data-ctl="forzar" class="danger">Forzar detención</button>' : '',
  ].join('');
  el.className = `act ${atascado || detenerLento ? 'warn' : 'run'}`;
  el.innerHTML = lineas.join('') + (btns ? `<div class="btns">${btns}</div>` : '');
  // «Revisar ahora» interrumpe una automática; cualquier otra cosa hay que esperarla o detenerla
  $('#revisar').disabled = a.tipo !== 'alarma';
  $('#revisar').title = a.tipo === 'alarma' ? 'Detiene la revisión automática y empieza la tuya' : `Espera a que termine o pulsa «Detener»: ${TIPO[a.tipo] || a.tipo}`;
}

async function sondearActividad() {
  const r = await sendT({ cmd: 'actividad' });
  if (!r || r.__timeout || r.__error) {
    sinRespuesta = r?.__timeout ? 'no contestó en 4 s' : r?.__error || 'sin respuesta';
  } else {
    const antes = act?.actividad;
    sinRespuesta = null; act = r;
    // Al terminar una actividad, recargar listas y registro
    if (antes && !r.actividad) refrescar();
  }
  renderActividad();
}

$('#actividad').addEventListener('click', async e => {
  const b = e.target.closest('[data-ctl]'); if (!b) return;
  b.disabled = true;
  if (b.dataset.ctl === 'reiniciar') { chrome.runtime.reload(); return; }
  if (b.dataset.ctl === 'forzar') { await sendT({ cmd: 'forzar' }, 1500); setTimeout(() => window.close(), 300); return; }
  await sendT({ cmd: b.dataset.ctl });
  sondearActividad();
});

async function refrescar() {
  const r = await sendT({ cmd: 'estado' });
  if (!r || r.__timeout || r.__error) { sinRespuesta = r?.__timeout ? 'no contestó en 4 s' : r?.__error || 'sin respuesta'; renderActividad(); return; }
  estado = r;
  if (!(await asegurarVersion(estado))) {
    document.body.innerHTML = '<p style="padding:16px;font:14px system-ui">Actualizando la extensión… vuelve a abrir este menú en unos segundos.</p>';
    return;
  }
  const m = estado.meta;
  $('#estado').textContent = `Última revisión: ${fecha(m.ultimaRevision)}`;
  act = { actividad: estado.actividad, ultima: estado.ultima, proxima: estado.proxima, steamBackoff: m.steamBackoff };
  sinRespuesta = null;
  renderActividad();
  $('#banner-prueba').hidden = !estado.settings.modoPrueba;
  renderJuegos();
  renderCatalogo();
  renderLog();
  renderCasos();
}

document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('section').forEach(s => { s.hidden = s.id !== b.dataset.tab; });
  if (b.dataset.tab === 'ajustes') renderAjustes();
}));

$('#revisar').addEventListener('click', async () => {
  await send({ cmd: 'revisar' });
  setTimeout(refrescar, 400);
});

$('#asistente').addEventListener('click', () => chrome.runtime.openOptionsPage());
document.body.addEventListener('click', async e => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  b.disabled = true;
  const r = await sendT({ cmd: b.dataset.act, key: b.dataset.key });
  if (r?.ok === false && r.msg) { b.disabled = false; $('#estado').textContent = r.msg; }
  else if (r?.__timeout || r?.__error) $('#estado').textContent = 'El proceso de fondo no respondió; mira el panel de actividad.';
  setTimeout(refrescar, 400);
  sondearActividad();
});

$('#guardar').addEventListener('click', async () => {
  const s = { ...estado.settings };
  for (const k of ['modoPrueba', 'ventanaVisible', 'cerrarPestanas', 'gogDesuscribir']) s[k] = $(`#${k}`).checked;
  s.intervaloHoras = Math.min(48, Math.max(1, Number($('#intervaloHoras').value) || 6));
  s.tiendas = {};
  document.querySelectorAll('[data-tienda]').forEach(c => { s.tiendas[c.dataset.tienda] = c.checked; });
  await send({ cmd: 'guardarAjustes', settings: s });
  $('#guardado').textContent = 'Guardado.';
  setTimeout(() => { $('#guardado').textContent = ''; }, 2000);
  refrescar();
});

$('#borrar').addEventListener('click', async () => {
  if ($('#borrar').dataset.confirm !== '1') {
    $('#borrar').dataset.confirm = '1';
    $('#borrar').textContent = '¿Seguro? Clic otra vez';
    return;
  }
  await send({ cmd: 'borrarHistorial' });
  $('#borrar').dataset.confirm = '';
  $('#borrar').textContent = 'Borrar historial';
  refrescar();
});

// La actividad se sondea aparte (liviano); las listas solo se recargan cuando cambia algo más que la actividad
chrome.storage.onChanged.addListener(ch => { if (Object.keys(ch).some(k => k !== 'actividad' && k !== 'ultima')) refrescar(); });
refrescar();
setInterval(sondearActividad, 2000);
setInterval(renderActividad, 1000); // contadores al segundo

// Diagnóstico: permite ver cómo se muestra un estado concreto sin provocarlo (consola del popup)
globalThis.__verActividad = (r, error = null) => { act = r; sinRespuesta = error; renderActividad(); };
