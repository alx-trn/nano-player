/* Nano Player (version iPhone) : interface du baladeur (menus, molette, pages album/artiste, En lecture) et appels Spotify. */
'use strict';

const API = 'https://api.spotify.com/v1';
const $ = (id) => document.getElementById(id);
const WEB = !!window.NANO_WEB;

const COLORS = [
  ['argent', 'Argent'], ['noir', 'Noir'], ['bleu', 'Bleu'], ['rose', 'Rose'], ['vert', 'Vert'],
  ['rouge', 'Rouge'], ['violet', 'Violet'], ['orange', 'Orange'], ['or', 'Or'],
];

const ICON = {
  play: '<svg viewBox="0 0 10 10"><path d="M1 0l8 5-8 5z"/></svg>',
  pause: '<svg viewBox="0 0 10 10"><path d="M1 0h3v10H1zM6 0h3v10H6z"/></svg>',
  arrow: '<svg viewBox="0 0 7 10"><path d="M1.5 1l4 4-4 4"/></svg>',
  speaker: '<svg viewBox="0 0 12 10"><path d="M0 3h2.5L6 0v10L2.5 7H0z"/><path d="M7.8 2.5c1.2 1.4 1.2 3.6 0 5M9.6 1c2 2.3 2 5.7 0 8" stroke="currentColor" fill="none"/></svg>',
  volLow: '<svg viewBox="0 0 11 11"><path d="M0 4h3l4-3.5v10L3 7H0z"/></svg>',
  volHigh: '<svg viewBox="0 0 11 11"><path d="M0 4h2.5L6 .5v10L2.5 7H0z"/><path d="M7.5 3c1 1.3 1 3.7 0 5M9 1.5c1.9 2.3 1.9 5.7 0 8" stroke="#333" fill="none"/></svg>',
};

const state = {
  settings: null,
  loggedIn: false,
  visible: true,
  held: false,
  pb: null, pbAt: 0,
  volume: null, scrubMs: null,
  npMode: 'progress', npModeUntil: 0,
  liked: {},
  sleepAt: 0, sleepTimer: null,
  lastTrackId: null,
  quota: {},
  failures: 0,
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
const fmtLong = (ms) => {
  const min = Math.round(ms / 60000);
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`;
};
const artists = (t) => (t?.artists || []).map((a) => a.name).join(', ');
const year = (d) => (d || '').slice(0, 4);
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const cap = (s) => String(s || '').replace(/^./, (c) => c.toUpperCase());
function img(images, size = 64) {
  if (!images || !images.length) return null;
  const sorted = images.filter((i) => i && i.url).slice().sort((a, b) => (a.width || 999) - (b.width || 999));
  return (sorted.find((i) => (i.width || 999) >= size) || sorted[sorted.length - 1] || {}).url || null;
}
const bg = (url) => (url ? `style="background-image:url('${esc(url)}')"` : '');

// ======================================================================
// Spotify : appels API
// ======================================================================
class AuthError extends Error {}

// Cache court pour les pages déjà vues (économise le quota Spotify).
const cache = new Map();
// Spotify regroupe ses limites par familles d'adresses : on ne bloque que la famille concernée.
function quotaKey(path) {
  const p = (path.startsWith('http') ? new URL(path).pathname.replace(/^\/v1/, '') : path.split('?')[0]);
  return p.split('/').slice(0, 3).map((seg) => (/^[0-9A-Za-z]{22}$/.test(seg) ? ':id' : seg)).join('/');
}
const CACHE_MS = 5 * 60 * 1000;
const cacheable = (url) => !/\/me\/player|\/me\/library\/contains|\/search/.test(url);
function clearCache(match) { for (const k of [...cache.keys()]) if (!match || k.includes(match)) cache.delete(k); }

async function api(path, opts = {}, attempt = 0) {
  const method = opts.method || 'GET';
  const qk = quotaKey(path);
  if ((state.quota[qk] || 0) > Date.now()) {
    const e = new Error('Quota Spotify atteint'); e.status = 429; e.reason = 'QUOTA_EXCEEDED'; e.until = state.quota[qk]; throw e;
  }
  if (!navigator.onLine) { const e = new TypeError('Hors ligne'); throw e; }
  let url = path.startsWith('http') ? path : API + path;
  if (opts.query) url += (url.includes('?') ? '&' : '?') + new URLSearchParams(opts.query);
  if (method === 'GET' && cacheable(url) && !opts.fresh) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.t < CACHE_MS) return hit.data;
  }
  const token = await window.nano.getToken(attempt > 0 && opts._authRetry);
  if (!token) throw new AuthError('Déconnecté');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  let res;
  try {
    res = await fetch(url, {
      method, signal: ctrl.signal,
      headers: { Authorization: `Bearer ${token}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch (err) {
    clearTimeout(timer);
    if (attempt < 1 && method === 'GET') { await sleep(800); return api(path, opts, attempt + 1); }
    throw new TypeError(err.name === 'AbortError' ? 'Spotify ne répond pas' : 'Réseau indisponible');
  }
  clearTimeout(timer);
  if (res.status === 401 && !opts._authRetry) return api(path, { ...opts, _authRetry: true }, 1);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (res.status === 429) {
    const retry = Number(res.headers.get('Retry-After'));
    if (data?.error?.reason === 'QUOTA_EXCEEDED') {
      state.quota[qk] = Date.now() + (Number.isFinite(retry) && retry > 0 ? retry : 600) * 1000;
      const e = new Error('Quota Spotify atteint'); e.status = 429; e.reason = 'QUOTA_EXCEEDED'; e.until = state.quota[qk]; throw e;
    } else if (attempt < 3) {
      await sleep(Math.min(15, Number.isFinite(retry) && retry > 0 ? retry : 1) * 1000);
      return api(path, opts, attempt + 1);
    }
  }
  if (res.status >= 500 && attempt < 1 && method === 'GET') { await sleep(1000); return api(path, opts, attempt + 1); }
  if (!res.ok) {
    if (res.status === 401) throw new AuthError('Session expirée');
    const e = new Error(data?.error?.message || `Erreur ${res.status}`);
    e.status = res.status; e.reason = data?.error?.reason;
    throw e;
  }
  if (method === 'GET' && cacheable(url)) {
    cache.set(url, { t: Date.now(), data });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
  } else if (method !== 'GET') {
    if (/\/me\/library/.test(url)) { clearCache('/me/tracks'); clearCache('/me/albums'); }
  }
  return data;
}

function explain(e) {
  if (e instanceof AuthError) return 'Reconnecte-toi à Spotify.';
  if (e.reason === 'PREMIUM_REQUIRED' || (e.status === 403 && /premium/i.test(e.message))) return 'Spotify Premium est nécessaire pour piloter la lecture.';
  if (e.status === 404 && /device/i.test(e.message)) return 'Aucun appareil Spotify actif.';
  if (e.status === 403) return 'Spotify refuse cette action ici.';
  if (e.reason === 'QUOTA_EXCEEDED') {
    const min = Math.max(1, Math.ceil(((e.until || Date.now()) - Date.now()) / 60000));
    return `Spotify limite l’app pour l’instant. Réessaie dans ${min} min.`;
  }
  if (e.status === 429) return 'Trop de demandes, patiente un peu.';
  if (e.status >= 500) return 'Spotify a un souci, réessaie dans un instant.';
  if (e instanceof TypeError) return navigator.onLine ? (e.message || 'Problème de réseau') : 'Pas de connexion Internet.';
  return e.message || 'Erreur inattendue';
}
function handleError(e) {
  console.warn(e);
  window.nano.log && window.nano.log(`api: ${e && (e.status || '')} ${e && e.message}`);
  if (e instanceof AuthError) { state.loggedIn = false; showLogin(); return; }
  toast(explain(e));
}

// ---------- Appareil de lecture (Spotify lancé en arrière-plan si besoin) ----------
async function listDevices() {
  const data = await api('/me/player/devices');
  return (data?.devices || []).filter((d) => !d.is_restricted);
}
function bestDevice(devices) {
  return devices.find((d) => d.is_active) || devices.find((d) => d.type === (WEB ? 'Smartphone' : 'Computer')) || devices[0] || null;
}
let launching = null;
async function ensureDevice() {
  let devices = await listDevices();
  if (devices.length) return bestDevice(devices);
  if (!launching) {
    launching = (async () => {
      const ok = await window.nano.launchSpotify();
      if (!ok) return null;
      toast(WEB ? 'J’ouvre Spotify… lance un titre puis reviens ici.' : 'Je démarre Spotify en arrière-plan…', 6000);
      for (let i = 0; i < (WEB ? 90 : 25); i++) {
        await sleep(1000);
        devices = await listDevices().catch(() => []);
        const pc = devices.find((d) => d.type === (WEB ? 'Smartphone' : 'Computer')) || devices[0];
        if (pc) { $('toast').classList.add('hidden'); return pc; }
      }
      return null;
    })().finally(() => { launching = null; });
  }
  return launching;
}

let playBusy = false;
async function startPlayback(body, opts = {}) {
  if (playBusy) return;
  playBusy = true;
  try { await doStartPlayback(body, opts); } finally { playBusy = false; }
}
async function doStartPlayback(body, { shuffle } = {}) {
  toast('Lecture…', 900);
  const run = async (deviceId) => {
    const q = deviceId ? { device_id: deviceId } : {};
    if (shuffle !== undefined) await api('/me/player/shuffle', { method: 'PUT', query: { state: shuffle, ...q } }).catch(() => {});
    await api('/me/player/play', { method: 'PUT', query: q, body });
  };
  try {
    const active = state.pb?.device?.is_active;
    const dev = active ? null : await ensureDevice();
    if (!active && !dev) return noDevice();
    await run(dev?.id);
  } catch (e) {
    if (e.status !== 404) return handleError(e);
    try {
      const dev = await ensureDevice();
      if (!dev) return noDevice();
      await run(dev.id);
    } catch (e2) { return handleError(e2); }
  }
  openNowPlaying();
  refreshSoon();
}
function noDevice() {
  if (WEB) return showMessage('Aucun appareil', ['<b>Ouvre Spotify</b>', 'Ouvre l’app Spotify sur ton iPhone (lance un titre une seconde), puis reviens ici et réessaie.']);
  showMessage('Aucun appareil', ['<b>Spotify introuvable</b>', 'Je n’ai pas réussi à démarrer Spotify sur ce PC. Installe l’app Spotify (ou ouvre-la une fois), puis réessaie.']);
}

async function control(action) {
  if (!state.loggedIn) return;
  const pb = state.pb;
  try {
    switch (action) {
      case 'playpause':
        if (pb && pb.is_playing) {
          pb.is_playing = false; pb.progress_ms = progressNow(); state.pbAt = Date.now();
          await api('/me/player/pause', { method: 'PUT' });
        } else if (pb && pb.device) {
          state.pbAt = Date.now(); pb.is_playing = true;
          await api('/me/player/play', { method: 'PUT' });
        } else {
          const dev = await ensureDevice();
          if (!dev) return noDevice();
          await api('/me/player', { method: 'PUT', body: { device_ids: [dev.id], play: true } });
        }
        break;
      case 'next': await api('/me/player/next', { method: 'POST' }); break;
      case 'prev':
        if (pb && progressNow() > 3000) await api('/me/player/seek', { method: 'PUT', query: { position_ms: 0 } });
        else await api('/me/player/previous', { method: 'POST' });
        break;
    }
  } catch (e) { handleError(e); }
  renderStatus(); updateNowPlaying(); refreshSoon();
}

// ---------- J'aime / file d'attente ----------
async function isLiked(item) {
  if (!item?.uri) return false;
  if (item.id in state.liked) return state.liked[item.id];
  try {
    const r = await api('/me/library/contains', { query: { uris: item.uri } });
    state.liked[item.id] = Array.isArray(r) ? !!r[0] : false;
  } catch { state.liked[item.id] = false; }
  return state.liked[item.id];
}
async function toggleLike(item) {
  if (!item?.uri) return;
  const now = !(await isLiked(item));
  try {
    await api('/me/library', { method: now ? 'PUT' : 'DELETE', query: { uris: item.uri } });
    state.liked[item.id] = now;
    toast(now ? '♥ Ajouté à tes titres likés' : 'Retiré de tes titres likés', 1600);
  } catch (e) { handleError(e); }
  updateNowPlaying(true);
  rerender();
}
async function addToQueue(item) {
  try { await api('/me/player/queue', { method: 'POST', query: { uri: item.uri } }); toast('Ajouté à la file d’attente', 1500); } catch (e) { handleError(e); }
}

// ---------- Suivi de la lecture ----------
let pollTimer = null;
function progressNow() {
  const pb = state.pb;
  if (!pb || !pb.item) return 0;
  const p = pb.progress_ms + (pb.is_playing ? Date.now() - state.pbAt : 0);
  return Math.min(p, pb.item.duration_ms || p);
}
let polling = false;
async function poll() {
  clearTimeout(pollTimer);
  if (polling) return;
  let delay = 15000;
  const pq = state.quota['/me/player'] || 0;
  const watching = state.visible || state.settings?.notify;
  if (state.loggedIn && watching && navigator.onLine && pq <= Date.now()) {
    polling = true;
    try {
      const pb = await api('/me/player', { query: { additional_types: 'episode' } });
      state.pb = pb && pb.device ? pb : null;
      state.pbAt = Date.now();
      state.failures = 0;
    } catch (e) {
      state.failures++;
      if (e instanceof AuthError) { state.loggedIn = false; polling = false; showLogin(); return; }
    }
    polling = false;
    const id = state.pb?.item?.id || null;
    if (id !== state.lastTrackId) {
      const first = state.lastTrackId === null;
      state.lastTrackId = id;
      if (id && !first && current()?.kind !== 'nowplaying' && state.settings.trackToast && state.visible) toast(`♪ ${state.pb.item.name}`, 2200);
      if (id && !first) notifyTrack(state.pb.item);
      rerenderPlaying();
      renderMiniBar(true);
    }
    renderStatus(); updateNowPlaying(); refreshMainMenu(); renderMiniBar();
    // Rythme adapté : plus souvent quand ça joue et qu'on regarde « En lecture », recalé sur la fin du titre.
    const playing = state.pb?.is_playing;
    delay = playing ? (['nowplaying', 'lyrics'].includes(current()?.kind) || state.settings.mini ? 5000 : 10000) : 20000;
    if (!state.visible) delay = Math.max(delay, 15000);
    if (playing && state.pb.item?.duration_ms) delay = Math.min(delay, Math.max(1200, state.pb.item.duration_ms - progressNow() + 800));
    if (state.failures) delay = Math.min(60000, 5000 * 2 ** Math.min(state.failures, 4));
  } else if (pq > Date.now()) delay = Math.max(5000, pq - Date.now() + 1000);
  pollTimer = setTimeout(poll, delay);
}
window.addEventListener('online', () => { toast('Connexion retrouvée', 1500); if (state.loggedIn) poll(); });
window.addEventListener('offline', () => toast('Pas de connexion Internet.', 3000));
function refreshSoon(ms = 500) { clearTimeout(pollTimer); pollTimer = setTimeout(poll, ms); }
function stopPolling() { clearTimeout(pollTimer); }

// ======================================================================
// Navigation entre écrans
// ======================================================================
const stack = [];
const current = () => stack[stack.length - 1];

function push(screen) {
  screen.sel = screen.sel || 0;
  stack.push(screen);
  renderView('fwd');
  if (screen.fetch && !screen.items) loadMore(screen);
}
function pop() {
  if (stack.length <= 1) return;
  stack.pop();
  renderView('back');
}
function reset(screen) { stack.length = 0; push(screen); }

async function loadMore(screen) {
  if (screen.loading || screen.done) return;
  screen.loading = true;
  if (!screen.items) renderBody(screen);
  try {
    const { items, next } = await screen.fetch(screen.next);
    screen.items = (screen.items || []).concat(items);
    screen.next = next || null;
    screen.done = !next;
  } catch (e) {
    screen.items = screen.items || [];
    screen.done = true;
    if (!screen.items.length) screen.error = explain(e);
    handleError(e);
  }
  screen.loading = false;
  if (current() === screen) { renderBody(screen); renderStatus(); }
}

// ======================================================================
// Rendu
// ======================================================================
let viewEl = null;

function renderView(dir) {
  const el = document.createElement('div');
  el.className = 'view';
  const old = viewEl;
  viewEl = el;
  $('views').appendChild(el);
  renderBody(current());
  if (old) {
    if (dir) {
      el.classList.add(dir === 'fwd' ? 'in-fwd' : 'in-back');
      old.classList.add(dir === 'fwd' ? 'out-fwd' : 'out-back');
      setTimeout(() => old.remove(), 250);
    } else old.remove();
  }
  renderStatus();
}
function rerender() { const s = current(); if (s && s.kind === 'list') renderBody(s); }
function rerenderPlaying() { const s = current(); if (s && s.kind === 'list' && itemsOf(s).some((i) => i.track)) renderBody(s); }

const itemsOf = (s) => (typeof s.items === 'function' ? s.items() : (s.items || []));

function rowHtml(it, i, sel) {
  const val = typeof it.value === 'function' ? it.value() : it.value;
  const playing = typeof it.playing === 'function' ? it.playing() : it.playing;
  const rich = it.thumb !== undefined || it.sub;
  return `<div class="row${rich ? ' rich' : ''}${i === sel ? ' sel' : ''}${it.dim ? ' dim' : ''}" data-i="${i}">`
    + (it.num != null ? `<span class="num">${esc(it.num)}</span>` : '')
    + (it.thumb !== undefined ? `<span class="thumb${it.round ? ' round' : ''}" ${bg(it.thumb)}>${it.thumb ? '' : (it.icon || '♪')}</span>` : '')
    + `<span class="txt"><span class="lbl"><span>${esc(it.label)}</span></span>${it.sub ? `<span class="sub">${esc(it.sub)}</span>` : ''}</span>`
    + (playing ? `<span class="spk">${ICON.speaker}</span>` : '')
    + (val != null && val !== '' ? `<span class="val">${esc(val)}</span>` : '')
    + (it.arrow ? `<span class="arr">${ICON.arrow}</span>` : '')
    + '</div>';
}

function renderBody(screen) {
  if (!viewEl || !screen || current() !== screen) return;
  if (game.running && screen.kind !== 'game') game.stop();
  if (screen.kind === 'lyrics') return renderLyrics(screen);
  if (screen.kind === 'game') return game.mount(screen);
  if (screen.kind === 'nowplaying') return renderNowPlaying();
  if (screen.kind === 'coverflow') return renderCoverFlow(screen);
  if (screen.kind === 'message') {
    viewEl.innerHTML = `<div class="msg">${screen.html}</div>`;
    viewEl.firstElementChild.addEventListener('click', () => select());
    return;
  }
  const items = itemsOf(screen);
  const hero = screen.hero ? screen.hero(screen) : '';
  if (!items.length) {
    const h = hero ? '120px' : '100%';
    const inner = (screen.loading || (!screen.items && screen.fetch))
      ? '<div class="skel">' + '<div class="sk-row"><i></i><b></b></div>'.repeat(5) + '</div>'
      : `<div class="msg" style="height:${h}"><small>${esc(screen.error || screen.empty || 'Rien ici pour l’instant.')}</small></div>`;
    viewEl.innerHTML = `<div class="scroller">${hero}${inner}</div>`;
    bindHero(screen);
    return;
  }
  screen.sel = Math.max(0, Math.min(screen.sel, items.length - 1));
  let html = `<div class="scroller">${hero}`;
  items.forEach((it, i) => { html += rowHtml(it, i, screen.sel); });
  html += '</div><div class="scrollbar hidden"><i></i></div>';
  const footer = screen.footer && state.settings.model !== 'retro' ? screen.footer() : '';
  if (footer) html += footer;
  viewEl.innerHTML = html;
  const sc = viewEl.querySelector('.scroller');
  sc.querySelectorAll('.row').forEach((r) => {
    r.addEventListener('click', () => { if (held()) return; screen.sel = Number(r.dataset.i); updateSel(screen); select(); });
    r.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      const it = items[Number(r.dataset.i)];
      if (it?.track) push(trackOptions(it.track));
    });
  });
  bindHero(screen);
  if (footer) { sc.style.bottom = '46px'; screen.bindFooter && screen.bindFooter(viewEl); }
  if (screen.scrollTop != null) { sc.style.scrollBehavior = 'auto'; sc.scrollTop = screen.scrollTop; sc.style.scrollBehavior = ''; }
  updateSel(screen);
}

function bindHero(screen) {
  if (!screen.bindHero) return;
  const sc = viewEl.querySelector('.scroller');
  if (sc) screen.bindHero(sc);
}

function updateSel(screen) {
  const sc = viewEl && viewEl.querySelector('.scroller');
  if (!sc) return;
  sc.querySelectorAll('.row.sel').forEach((r) => { r.classList.remove('sel'); r.querySelector('.lbl').classList.remove('marquee'); });
  const row = sc.querySelector(`.row[data-i="${screen.sel}"]`);
  if (row) {
    row.classList.add('sel');
    const top = row.offsetTop; const bottom = top + row.offsetHeight;
    if (screen.sel === 0) sc.scrollTop = 0;
    else if (top < sc.scrollTop) sc.scrollTop = top;
    else if (bottom > sc.scrollTop + sc.clientHeight) sc.scrollTop = bottom - sc.clientHeight;
    screen.scrollTop = sc.scrollTop;
    marquee(row.querySelector('.lbl'));
  }
  const bar = viewEl.querySelector('.scrollbar');
  const over = sc.scrollHeight - sc.clientHeight;
  if (bar && over > 2) {
    sc.classList.add('has-scroll'); bar.classList.remove('hidden');
    const h = Math.max(12, (sc.clientHeight / sc.scrollHeight) * sc.clientHeight);
    bar.firstElementChild.style.cssText = `height:${h}px;top:${(sc.scrollTop / over) * (sc.clientHeight - h)}px`;
  }
  if (!screen.done && screen.fetch && screen.sel > itemsOf(screen).length - 8) loadMore(screen);
}

function marquee(el) {
  if (!el) return;
  requestAnimationFrame(() => {
    const over = el.scrollWidth - el.clientWidth;
    if (over > 2) {
      el.classList.add('marquee');
      el.style.setProperty('--shift', `-${over + 4}px`);
      el.style.setProperty('--dur', `${Math.max(4, over / 18 + 3)}s`);
    }
  });
}

function renderStatus() {
  const s = current();
  $('sbTitle').textContent = s ? s.title : 'Nano';
  const pb = state.pb;
  $('sbPlay').innerHTML = pb && pb.item ? (pb.is_playing ? ICON.play : ICON.pause) : '';
  $('sbLock').classList.toggle('hidden', !state.held);
}

let toastTimer = null;
function toast(text, ms = 2600) {
  const t = $('toast');
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}
function showMessage(title, lines) {
  push({ kind: 'message', title, html: lines.map((l) => `<div>${l}</div>`).join('') });
}

// ======================================================================
// Écran « En lecture »
// ======================================================================
function openNowPlaying() {
  if (current()?.kind === 'nowplaying') return;
  const idx = stack.findIndex((s) => s.kind === 'nowplaying');
  if (idx >= 0) stack.splice(idx, 1);
  state.npMode = 'progress';
  push({ kind: 'nowplaying', title: 'En lecture' });
}

function renderNowPlaying() {
  viewEl.innerHTML = `
    <div class="np" id="np">
      <div class="np-top" id="npTop"></div>
      <div class="np-heart hidden" id="npHeart" title="J’aime">♥</div>
      <div class="np-art" id="npArt" title="Voir l’album"><div class="note">♪</div></div>
      <div class="np-text">
        <div class="np-line np-title" id="npTitle"><span></span></div>
        <div class="np-line np-artist" id="npArtist" title="Voir l’artiste"><span></span></div>
        <div class="np-line np-album" id="npAlbum" title="Voir l’album"><span></span></div>
      </div>
      <div class="np-bar" id="npBar"></div>
    </div>`;
  const np = viewEl.querySelector('#np');
  const item = () => state.pb?.item;
  np.querySelector('#npArt').addEventListener('click', () => item() && goAlbumOf(item()));
  np.querySelector('#npAlbum').addEventListener('click', () => item() && goAlbumOf(item()));
  np.querySelector('#npArtist').addEventListener('click', () => item() && goArtistOf(item()));
  np.querySelector('#npHeart').addEventListener('click', () => item() && toggleLike(item()));
  viewEl._trackId = null;
  updateNowPlaying(true);
}

function updateNowPlaying(force) {
  if (current()?.kind !== 'nowplaying' || !viewEl) return;
  const np = viewEl.querySelector('#np');
  if (!np) return;
  const pb = state.pb;
  const item = pb?.item;
  const setLine = (id, text) => {
    const el = np.querySelector('#' + id); const span = el.firstElementChild;
    if (span.textContent === text) return;
    span.textContent = text; el.classList.remove('marquee'); marquee(el);
  };
  if (!item) {
    np.querySelector('#npTop').textContent = pb?.device ? pb.device.name : '';
    setLine('npTitle', 'Rien en lecture'); setLine('npArtist', 'Choisis un titre dans Musique'); setLine('npAlbum', '');
    const art = np.querySelector('#npArt'); art.style.backgroundImage = ''; art.innerHTML = '<div class="note">♪</div>';
    np.querySelector('#npBar').innerHTML = ''; np.querySelector('#npHeart').classList.add('hidden');
    viewEl._trackId = null;
    return;
  }
  if (viewEl._trackId !== item.id || force) {
    viewEl._trackId = item.id;
    const isEp = item.type === 'episode';
    const ctx = pb.context?.type ? { playlist: 'Liste', album: 'Album', artist: 'Artiste', show: 'Podcast', collection: 'Titres likés' }[pb.context.type] : null;
    np.querySelector('#npTop').textContent = [ctx, pb.device?.name].filter(Boolean).join(' · ');
    setLine('npTitle', item.name);
    setLine('npArtist', isEp ? (item.show?.name || 'Podcast') : artists(item));
    setLine('npAlbum', isEp ? '' : (item.album?.name || ''));
    const url = img(isEp ? (item.images || item.show?.images) : item.album?.images, 300);
    const art = np.querySelector('#npArt');
    art.style.backgroundImage = url ? `url('${url.replace(/'/g, '%27')}')` : '';
    art.innerHTML = url ? '' : '<div class="note">♪</div>';
    tintFrom(url, (col) => {
      if (!viewEl || viewEl._trackId !== item.id) return;
      np.style.setProperty('--tint', col ? `rgb(${col.join(',')})` : '#dfe3e8');
    });
    const heart = np.querySelector('#npHeart');
    heart.classList.remove('hidden');
    isLiked(item).then((v) => { if (viewEl?._trackId === item.id) heart.classList.toggle('on', v); });
  }
  renderNpBar();
}

function renderNpBar() {
  if (current()?.kind !== 'nowplaying' || !viewEl) return;
  const bar = viewEl.querySelector('#npBar'); const np = viewEl.querySelector('#np');
  const pb = state.pb;
  if (!bar || !pb || !pb.item) return;
  if (state.npMode === 'volume' && state.npModeUntil < Date.now()) state.npMode = 'progress';
  np.classList.toggle('scrub', state.npMode === 'scrub');
  if (state.npMode === 'volume') {
    const v = state.volume ?? pb.device?.volume_percent ?? 0;
    bar.innerHTML = `<div class="vol">${ICON.volLow}<div class="bar"><i style="width:${v}%"></i></div>${ICON.volHigh}</div><div class="np-mode">Volume ${Math.round(v)} %</div>`;
    return;
  }
  const dur = pb.item.duration_ms || 1;
  const pos = state.npMode === 'scrub' && state.scrubMs != null ? state.scrubMs : progressNow();
  const pct = Math.min(100, (pos / dur) * 100);
  const extra = [pb.shuffle_state ? '⤮' : '', pb.repeat_state === 'track' ? '↻1' : pb.repeat_state === 'context' ? '↻' : '',
    state.sleepAt ? `☾ ${Math.max(1, Math.ceil((state.sleepAt - Date.now()) / 60000))} min` : ''].filter(Boolean).join('  ');
  bar.innerHTML = `<div class="bar"><i style="width:${pct}%"></i><b style="left:${pct}%"></b></div>
    <div class="times"><span>${fmt(pos)}</span><span class="mid">${esc(extra)}</span><span>-${fmt(dur - pos)}</span></div>
    <div class="np-mode">${state.npMode === 'scrub' ? 'Tourne la molette pour avancer' : ''}</div>`;
}
setInterval(() => { if (state.visible) renderNpBar(); }, 500);

let volTimer = null;
function wheelVolume(steps) {
  const pb = state.pb;
  if (!pb || !pb.device) return;
  if (pb.device.supports_volume === false) { toast('Cet appareil ne permet pas de régler le volume.'); return; }
  state.volume = Math.max(0, Math.min(100, (state.volume ?? pb.device.volume_percent ?? 50) + steps * 3));
  state.npMode = 'volume'; state.npModeUntil = Date.now() + 1800;
  renderNpBar();
  clearTimeout(volTimer);
  volTimer = setTimeout(async () => {
    const v = Math.round(state.volume);
    try { await api('/me/player/volume', { method: 'PUT', query: { volume_percent: v } }); if (state.pb?.device) state.pb.device.volume_percent = v; } catch (e) { handleError(e); }
    state.volume = null;
  }, 180);
}

let seekTimer = null;
function wheelScrub(steps) {
  const pb = state.pb;
  if (!pb || !pb.item) return;
  state.scrubMs = Math.max(0, Math.min(pb.item.duration_ms - 1000, (state.scrubMs ?? progressNow()) + steps * 5000));
  renderNpBar();
  clearTimeout(seekTimer);
  seekTimer = setTimeout(async () => {
    const ms = Math.round(state.scrubMs);
    try { await api('/me/player/seek', { method: 'PUT', query: { position_ms: ms } }); state.pb.progress_ms = ms; state.pbAt = Date.now(); } catch (e) { handleError(e); }
    state.scrubMs = null; renderNpBar();
  }, 450);
}

// Bouton central sur « En lecture » : options du titre en cours.
function nowPlayingOptions() {
  const item = state.pb?.item;
  if (!item) return list('Options', [{ label: 'Rien en lecture', dim: true }]);
  const isEp = item.type === 'episode';
  const items = [];
  if (!isEp) items.push({ label: 'Paroles', arrow: true, action: () => openLyrics() });
  items.push({ label: 'Avancer / reculer', action: () => { pop(); state.npMode = 'scrub'; state.scrubMs = null; renderNpBar(); } });
  if (!isEp) {
    items.push({ label: 'Voir l’album', arrow: true, action: () => goAlbumOf(item) });
    items.push({ label: 'Voir l’artiste', arrow: true, action: () => goArtistOf(item) });
    items.push({ label: 'Lancer un mix', action: () => startMix({ track: item }) });
    items.push({ label: 'Ajouter à une playlist', arrow: true, action: () => push(addToPlaylistScreen(item)) });
  }
  items.push(
    { label: 'J’aime', value: () => (state.liked[item.id] ? '♥' : '♡'), action: () => toggleLike(item) },
    { label: 'File d’attente', arrow: true, action: go(queueScreen) },
    { label: 'Aléatoire', value: () => yesNo(state.pb?.shuffle_state), action: toggleShuffle },
    { label: 'Répéter', value: () => ({ off: 'Non', context: 'Tout', track: 'Un' }[state.pb?.repeat_state] || '–'), action: cycleRepeat },
    { label: 'Minuterie de veille', arrow: true, value: () => (state.sleepAt ? '☾' : ''), action: go(sleepMenu) },
    { label: 'Appareils', arrow: true, action: go(devicesScreen) },
  );
  isLiked(item).then(() => rerender());
  return list('Options', items);
}

// Options d'un titre (clic droit sur une ligne).
function trackOptions(t) {
  const items = [
    { label: 'Lire', action: () => startPlayback(t.album?.uri && t.type !== 'episode' ? { context_uri: t.album.uri, offset: { uri: t.uri } } : { uris: [t.uri] }) },
    { label: 'Ajouter à la file', action: () => { addToQueue(t); pop(); } },
  ];
  if (t.type !== 'episode') {
    items.push({ label: 'Voir l’album', arrow: true, action: () => goAlbumOf(t) });
    items.push({ label: 'Voir l’artiste', arrow: true, action: () => goArtistOf(t) });
    items.push({ label: 'Lancer un mix', action: () => startMix({ track: t }) });
    items.push({ label: 'Ajouter à une playlist', arrow: true, action: () => push(addToPlaylistScreen(t)) });
  }
  items.push({ label: 'J’aime', value: () => (state.liked[t.id] ? '♥' : '♡'), action: () => toggleLike(t) });
  isLiked(t).then(() => rerender());
  return list(t.name, items);
}

// ======================================================================
// Menus
// ======================================================================
function list(title, items, extra = {}) { return { kind: 'list', title, items, ...extra }; }
const go = (fn) => () => push(fn());
const yesNo = (v) => (v ? 'Oui' : 'Non');

function mainMenu() {
  return list('Nano', () => {
    const items = [
      { label: 'Musique', arrow: true, action: go(musicMenu) },
      { label: 'Listes de lecture', arrow: true, action: go(playlistsScreen) },
      { label: 'Cover Flow', arrow: true, action: go(coverFlowScreen) },
      { label: 'Rechercher', arrow: true, action: askSearch },
      { label: 'Mélanger les titres', action: shuffleLiked },
      { label: 'Extras', arrow: true, action: go(extrasMenu) },
      { label: 'Appareils', arrow: true, action: go(devicesScreen) },
      { label: 'Réglages', arrow: true, action: go(settingsMenu) },
    ];
    if (state.pb && state.pb.item) items.push({ label: 'En lecture', arrow: true, action: openNowPlaying });
    return items;
  }, { isMain: true, footer: miniPlayerHtml, bindFooter: bindMiniPlayer });
}
function miniPlayerHtml() {
  const it = state.pb?.item;
  if (!it) return '';
  const isEp = it.type === 'episode';
  const pct = it.duration_ms ? Math.min(100, (progressNow() / it.duration_ms) * 100) : 0;
  return `<div class="mini" id="mini"><div class="mini-art" ${bg(img(isEp ? (it.images || it.show?.images) : it.album?.images, 64))}></div>
    <div class="mini-txt"><div class="mini-t">${esc(it.name)}</div><div class="mini-s">${esc(isEp ? it.show?.name : artists(it))}</div>
    <div class="mini-bar"><i style="width:${pct}%"></i></div></div><div class="mini-st">${state.pb.is_playing ? ICON.play : ICON.pause}</div></div>`;
}
function bindMiniPlayer(el) { const m = el.querySelector('#mini'); if (m) m.addEventListener('click', openNowPlaying); }
setInterval(() => {
  const s = current();
  if (!state.visible || !s?.isMain || !viewEl) return;
  const bar = viewEl.querySelector('#mini .mini-bar i');
  const it = state.pb?.item;
  if (bar && it?.duration_ms) bar.style.width = `${Math.min(100, (progressNow() / it.duration_ms) * 100)}%`;
}, 1000);
let lastMainCount = 0;
function refreshMainMenu() {
  const s = current();
  if (!s || !s.isMain) return;
  const n = itemsOf(s).length;
  const key = n + (state.pb?.item?.id || '') + (state.pb?.is_playing ? 'p' : '');
  if (key !== lastMainCount) { lastMainCount = key; renderBody(s); }
}

function musicMenu() {
  return list('Musique', [
    { label: 'Listes de lecture', arrow: true, action: go(playlistsScreen) },
    { label: 'Artistes', arrow: true, action: go(artistsScreen) },
    { label: 'Albums', arrow: true, action: go(albumsScreen) },
    { label: 'Titres likés', arrow: true, action: go(likedScreen) },
    { label: 'Écoutés récemment', arrow: true, action: go(recentScreen) },
    { label: 'Tes titres préférés', arrow: true, action: go(topScreen) },
    { label: 'Tes artistes préférés', arrow: true, action: go(topArtistsScreen) },
    { label: 'Podcasts', arrow: true, action: go(showsScreen) },
  ]);
}

function pageOf(data, map) { return { items: (data?.items || []).map(map).filter(Boolean), next: data?.next || null }; }

function trackItem(t, { compact } = {}) {
  const isEp = t.type === 'episode';
  const base = { label: t.name, track: t, dim: t.is_playable === false, playing: () => state.pb?.item?.id === t.id };
  if (compact) return { ...base, num: t.track_number, value: fmt(t.duration_ms || 0) };
  return { ...base, sub: isEp ? (t.show?.name || fmtLong(t.duration_ms || 0)) : artists(t), thumb: img(isEp ? (t.images || t.show?.images) : t.album?.images, 40) };
}
const albumItem = (al) => al && ({
  label: al.name, sub: [artists(al), year(al.release_date)].filter(Boolean).join(' · '), thumb: img(al.images, 40), arrow: true,
  action: () => push(albumPage(al)),
});
const artistItem = (a) => a && ({ label: a.name, sub: (a.genres || []).slice(0, 2).map(cap).join(', ') || 'Artiste', thumb: img(a.images, 40), round: true, icon: '☺', arrow: true, action: () => push(artistPage(a)) });
const playlistItem = (p) => p && ({
  label: p.name,
  sub: [p.owner?.display_name, (p.items || p.tracks)?.total != null ? plural((p.items || p.tracks).total, 'titre') : null].filter(Boolean).join(' · '),
  thumb: img(p.images, 40), arrow: true, action: () => push(playlistPage(p)),
});

function heroHtml({ cover, round, title, line, lineLink, meta }) {
  return `<div class="hero"><div class="cover${round ? ' round' : ''}" ${bg(cover)}></div><div class="info">
    <div class="t">${esc(title)}</div>${line ? `<div class="s${lineLink ? ' link' : ''}" data-link="1">${esc(line)}</div>` : ''}
    ${meta ? `<div class="m">${meta}</div>` : ''}</div></div>`;
}
function headerItems(playAll, shuffleAll) {
  const h = [];
  if (playAll) h.push({ label: 'Tout lire', action: playAll });
  if (shuffleAll) h.push({ label: 'Mélanger', action: shuffleAll });
  return h;
}

// ---------- Listes de lecture ----------
function playlistsScreen() {
  return list('Listes de lecture', null, {
    empty: 'Aucune liste de lecture.',
    fetch: async (next) => pageOf(await api(next || '/me/playlists?limit=50'), playlistItem),
  });
}

function playlistPage(p) {
  const screen = list(p.name, null, {
    empty: 'Liste vide ou inaccessible.',
    hero: (s) => heroHtml({
      cover: img(p.images, 160), title: p.name, line: p.owner?.display_name,
      meta: esc([s.total != null ? plural(s.total, 'titre') : null, s.durMs ? fmtLong(s.durMs) + (s.done ? '' : '+') : null].filter(Boolean).join(' · '))
        + (p.description ? `<br>${esc(String(p.description).replace(/<[^>]+>/g, '').slice(0, 80))}` : ''),
    }),
    fetch: async (next) => {
      const data = await api(next || `/playlists/${p.id}/items?limit=50&additional_types=episode`);
      if (!next) { screen.total = data?.total; screen.durMs = 0; screen._count = 0; }
      const items = [];
      (data?.items || []).forEach((e) => {
        const t = e && (e.item || e.track);
        const pos = screen._count++;
        if (!t || !t.uri || t.is_local) return;
        screen.durMs += t.duration_ms || 0;
        const it = trackItem(t);
        it.action = () => startPlayback({ context_uri: p.uri, offset: { position: pos } }, { shuffle: false });
        items.push(it);
      });
      if (!next) items.unshift(...headerItems(() => startPlayback({ context_uri: p.uri }, { shuffle: false }), () => startPlayback({ context_uri: p.uri }, { shuffle: true })));
      return { items, next: data?.next };
    },
  });
  return screen;
}

// ---------- Titres likés ----------
function likedScreen() {
  const screen = list('Titres likés', null, {
    empty: 'Aucun titre liké.',
    fetch: async (next) => {
      const res = pageOf(await api(next || '/me/tracks?limit=50'), (e) => e?.track && trackItem(e.track));
      res.items.forEach((it) => { state.liked[it.track.id] = true; it.action = () => playUris(screen, it); });
      if (!next) res.items.unshift(...headerItems(() => playUris(screen, null), () => playUris(screen, null, true)));
      return res;
    },
  });
  return screen;
}

function playUris(screen, fromItem, shuffle = false) {
  const tracks = itemsOf(screen).filter((x) => x.track);
  let uris = tracks.map((x) => x.track.uri);
  if (shuffle) {
    for (let i = uris.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [uris[i], uris[j]] = [uris[j], uris[i]]; }
    uris = uris.slice(0, 100);
  } else {
    const start = Math.max(0, fromItem ? tracks.indexOf(fromItem) : 0);
    uris = uris.slice(start, start + 100);
  }
  if (uris.length) startPlayback({ uris }, { shuffle: false });
}

async function shuffleLiked() {
  toast('Je mélange tes titres likés…', 1200);
  try {
    const first = await api('/me/tracks?limit=50');
    const total = first?.total || 0;
    let tracks = (first?.items || []).map((e) => e.track?.uri).filter(Boolean);
    for (let k = 0; k < 2 && total > 100; k++) {
      const off = 50 + Math.floor(Math.random() * (total - 100));
      const more = await api(`/me/tracks?limit=50&offset=${off}`);
      tracks = tracks.concat((more?.items || []).map((e) => e.track?.uri).filter(Boolean));
    }
    tracks = [...new Set(tracks)];
    if (!tracks.length) return toast('Aucun titre liké à mélanger.');
    for (let i = tracks.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [tracks[i], tracks[j]] = [tracks[j], tracks[i]]; }
    startPlayback({ uris: tracks.slice(0, 100) }, { shuffle: false });
  } catch (e) { handleError(e); }
}

// ---------- Albums ----------
function albumsScreen() {
  return list('Albums', null, {
    empty: 'Aucun album enregistré.',
    fetch: async (next) => pageOf(await api(next || '/me/albums?limit=50'), (e) => albumItem(e?.album)),
  });
}

function goAlbumOf(t) { if (t?.album?.id) push(albumPage(t.album)); }
function goArtistOf(t) {
  const ar = t?.artists || [];
  if (!ar.length) return;
  if (ar.length === 1) return push(artistPage(ar[0]));
  push(list('Artistes', ar.map((a) => ({ label: a.name, arrow: true, action: () => push(artistPage(a)) }))));
}

function albumPage(album) {
  const screen = list(album.name, null, {
    hero: (s) => {
      const a = s.info || album;
      const n = a.total_tracks ?? a.tracks?.total;
      const type = { single: 'Single', compilation: 'Compilation' }[a.album_type] || 'Album';
      return heroHtml({
        cover: img(a.images, 160), title: a.name, line: artists(a), lineLink: true,
        meta: esc([type, year(a.release_date), n != null ? plural(n, 'titre') : null, s.durMs ? fmtLong(s.durMs) : null].filter(Boolean).join(' · '))
          + (a.label ? `<br>${esc(a.label)}` : ''),
      });
    },
    bindHero: (sc) => {
      const l = sc.querySelector('.hero [data-link]');
      if (l) l.addEventListener('click', () => goArtistOf(screen.info || album));
    },
    fetch: async (next) => {
      let data;
      if (!next) {
        const full = await api(`/albums/${album.id}`);
        screen.info = full; screen.title = full.name;
        data = full.tracks; screen.durMs = 0; screen._count = 0;
      } else data = await api(next);
      const items = (data?.items || []).filter(Boolean).map((t) => {
        const pos = screen._count++;
        screen.durMs += t.duration_ms || 0;
        const it = trackItem({ ...t, album: screen.info || album }, { compact: true });
        if (screen.info && artists(t) !== artists(screen.info)) it.sub = artists(t);
        it.action = () => startPlayback({ context_uri: album.uri, offset: { position: pos } }, { shuffle: false });
        return it;
      });
      if (!next) {
        items.unshift(...headerItems(() => startPlayback({ context_uri: album.uri }, { shuffle: false }), () => startPlayback({ context_uri: album.uri }, { shuffle: true })),
          { label: 'Voir l’artiste', arrow: true, action: () => goArtistOf(screen.info || album) });
      }
      return { items, next: data?.next };
    },
  });
  return screen;
}

// ---------- Artistes ----------
function artistsScreen() {
  return list('Artistes', null, {
    empty: 'Tu ne suis aucun artiste.',
    fetch: async (next) => pageOf((await api(next || '/me/following?type=artist&limit=50'))?.artists, artistItem),
  });
}

function artistPage(a) {
  const screen = list(a.name, null, {
    empty: 'Aucun album trouvé.',
    hero: (s) => {
      const x = s.info || a;
      return heroHtml({
        cover: img(x.images, 160), round: true, title: x.name,
        line: (x.genres || []).slice(0, 3).map(cap).join(', ') || 'Artiste',
        meta: s.albumCount != null ? esc(`${plural(s.albumCount, 'sortie')} sur Spotify`) : '',
      });
    },
    fetch: async (next) => {
      if (!next) screen.info = await api(`/artists/${a.id}`).catch(() => a);
      const data = await api(next || `/artists/${a.id}/albums?include_groups=album,single,compilation&limit=10`);
      if (!next) screen.albumCount = data?.total;
      const items = (data?.items || []).filter(Boolean).map((al) => ({
        ...albumItem(al),
        sub: [{ single: 'Single', compilation: 'Compil.' }[al.album_type] || 'Album', year(al.release_date)].filter(Boolean).join(' · '),
      }));
      if (!next) items.unshift(...headerItems(() => startPlayback({ context_uri: a.uri }, { shuffle: false }), () => startPlayback({ context_uri: a.uri }, { shuffle: true })),
        { label: 'Mix inspiré de l’artiste', action: () => startMix({ artist: screen.info || a }) });
      return { items, next: data?.next };
    },
  });
  return screen;
}

// ---------- Podcasts ----------
function showsScreen() {
  return list('Podcasts', null, {
    empty: 'Aucun podcast suivi.',
    fetch: async (next) => pageOf(await api(next || '/me/shows?limit=50'), (e) => e?.show && ({
      label: e.show.name, sub: e.show.publisher || 'Podcast', thumb: img(e.show.images, 40), arrow: true, action: go(() => showPage(e.show)),
    })),
  });
}
function showPage(show) {
  return list(show.name, null, {
    hero: () => heroHtml({ cover: img(show.images, 160), title: show.name, line: show.publisher, meta: show.total_episodes ? esc(plural(show.total_episodes, 'épisode')) : '' }),
    fetch: async (next) => {
      const res = pageOf(await api(next || `/shows/${show.id}/episodes?limit=50`), (ep) => ep && ({
        ...trackItem({ ...ep, show }), sub: [ep.release_date, fmtLong(ep.duration_ms || 0)].filter(Boolean).join(' · '),
      }));
      res.items.forEach((it) => { it.action = () => startPlayback({ context_uri: show.uri, offset: { uri: it.track.uri } }); });
      return res;
    },
  });
}

// ---------- Récents / préférés ----------
function recentScreen() {
  const screen = list('Récents', null, {
    empty: 'Rien écouté récemment.',
    fetch: async () => {
      const data = await api('/me/player/recently-played?limit=50');
      const seen = new Set();
      const items = (data?.items || []).map((e) => e.track).filter((t) => t && !seen.has(t.id) && seen.add(t.id)).map((t) => trackItem(t));
      items.forEach((it) => { it.action = () => playUris(screen, it); });
      return { items: headerItems(() => playUris(screen, null)).concat(items), next: null };
    },
  });
  return screen;
}
function topScreen() {
  const screen = list('Titres préférés', null, {
    empty: 'Pas encore assez d’écoutes.',
    fetch: async () => {
      const res = pageOf(await api('/me/top/tracks?limit=50&time_range=short_term'), (t) => t && trackItem(t));
      res.items.forEach((it, i) => { it.num = i + 1; it.action = () => playUris(screen, it); });
      return { items: headerItems(() => playUris(screen, null), () => playUris(screen, null, true)).concat(res.items), next: null };
    },
  });
  return screen;
}
function topArtistsScreen() {
  return list('Artistes préférés', null, {
    empty: 'Pas encore assez d’écoutes.',
    fetch: async () => pageOf(await api('/me/top/artists?limit=50&time_range=medium_term'), artistItem),
  });
}

// ---------- File d'attente ----------
function queueScreen() {
  return list('File d’attente', null, {
    empty: 'La file d’attente est vide.',
    fetch: async () => {
      const d = await api('/me/player/queue');
      const items = [];
      if (d?.currently_playing) items.push({ ...trackItem(d.currently_playing), action: openNowPlaying });
      (d?.queue || []).filter(Boolean).slice(0, 30).forEach((t) => items.push({ ...trackItem(t), action: () => push(trackOptions(t)) }));
      return { items, next: null };
    },
  });
}

// ---------- Recherche ----------
async function askSearch() {
  const q = await window.nano.prompt({ title: 'Rechercher', label: 'Titre, artiste, album ou playlist :', value: askSearch.last || '' });
  if (!q || !q.trim()) return;
  askSearch.last = q.trim();
  push(searchResults(askSearch.last));
}
function searchResults(q) {
  return list(q, null, {
    empty: 'Aucun résultat.',
    fetch: async () => {
      const d = await api('/search', { query: { q, type: 'track,artist,album,playlist', limit: 10, best_match: true } });
      const items = [];
      const best = d?.best_match?.items?.[0];
      if (best) {
        const it = best.type === 'artist' ? artistItem(best) : best.type === 'album' ? albumItem(best) : best.type === 'playlist' ? playlistItem(best) : null;
        if (it) items.push({ ...it, value: '★' });
      }
      (d?.artists?.items || []).filter(Boolean).filter((a) => a.id !== best?.id).slice(0, 3).forEach((a) => items.push(artistItem(a)));
      (d?.tracks?.items || []).filter(Boolean).forEach((t) => items.push({
        ...trackItem(t), action: () => startPlayback(t.album?.uri ? { context_uri: t.album.uri, offset: { uri: t.uri } } : { uris: [t.uri] }),
      }));
      (d?.albums?.items || []).filter(Boolean).filter((a) => a.id !== best?.id).slice(0, 5).forEach((al) => items.push(albumItem(al)));
      (d?.playlists?.items || []).filter(Boolean).filter((p) => p.id !== best?.id).slice(0, 5).forEach((p) => items.push(playlistItem(p)));
      return { items, next: null };
    },
  });
}

// ---------- Cover Flow ----------
function coverFlowScreen() {
  return {
    kind: 'coverflow', title: 'Cover Flow', sel: 0,
    fetch: async (next) => pageOf(await api(next || '/me/albums?limit=50'), (e) => e?.album),
  };
}
function renderCoverFlow(screen) {
  const items = screen.items || [];
  if (!items.length) {
    viewEl.innerHTML = `<div class="cf"><div class="cf-empty">${screen.loading || !screen.items ? 'Chargement…' : 'Aucun album enregistré.'}</div></div>`;
    viewEl._cfCount = 0;
    return;
  }
  if (!viewEl.querySelector('.cf-stage') || viewEl._cfCount !== items.length) {
    viewEl._cfCount = items.length;
    viewEl.innerHTML = `<div class="cf"><div class="cf-stage">${items.map((al, i) => `<div class="cf-item" data-i="${i}" ${bg(img(al.images, 200))}></div>`).join('')}</div><div class="cf-cap"><div class="t"></div><div class="s"></div></div></div>`;
    viewEl.querySelectorAll('.cf-item').forEach((el) => el.addEventListener('click', () => {
      const i = Number(el.dataset.i);
      if (i === screen.sel) select(); else { screen.sel = i; click(); renderCoverFlow(screen); }
    }));
  }
  const sel = screen.sel;
  viewEl.querySelectorAll('.cf-item').forEach((el) => {
    const d = Number(el.dataset.i) - sel;
    el.style.opacity = Math.abs(d) > 6 ? 0 : 1;
    el.style.zIndex = 100 - Math.abs(d);
    el.style.transform = d === 0 ? 'translateZ(40px)'
      : `translateX(${Math.sign(d) * (66 + (Math.abs(d) - 1) * 20)}px) rotateY(${-Math.sign(d) * 58}deg) translateZ(-30px)`;
  });
  const al = items[sel];
  viewEl.querySelector('.cf-cap .t').textContent = al.name;
  viewEl.querySelector('.cf-cap .s').textContent = [artists(al), year(al.release_date)].filter(Boolean).join(' · ');
  if (!screen.done && sel > items.length - 6) loadMore(screen);
}

// ---------- Appareils ----------
function devicesScreen() {
  return list('Appareils', null, {
    empty: 'Aucun appareil.',
    fetch: async () => {
      const data = await api('/me/player/devices');
      const icons = { Computer: '💻', Smartphone: '📱', Speaker: '🔊', TV: '📺', CastAudio: '🔊' };
      const items = (data?.devices || []).map((d) => ({
        label: d.name, sub: d.is_active ? 'En lecture ici' : (d.type === 'Computer' ? 'Ordinateur' : d.type), value: d.is_active ? '✓' : '', dim: d.is_restricted,
        thumb: null, icon: icons[d.type] || '♪',
        action: async () => {
          if (d.is_restricted) return toast('Cet appareil ne peut pas être piloté.');
          try { await api('/me/player', { method: 'PUT', body: { device_ids: [d.id], play: true } }); toast(`Lecture sur ${d.name}`); refreshSoon(); pop(); } catch (e) { handleError(e); }
        },
      }));
      items.push({ label: WEB ? 'Ouvrir l’app Spotify' : 'Démarrer Spotify sur ce PC', action: async () => {
        const ok = await window.nano.launchSpotify();
        toast(ok ? 'Spotify démarre en arrière-plan…' : 'Spotify n’est pas installé sur ce PC.', 3000);
        if (ok) setTimeout(() => { const s = current(); if (s && s.title === 'Appareils') { s.items = null; s.done = false; s.next = null; loadMore(s); } }, 6000);
      } });
      return { items, next: null };
    },
  });
}

// ---------- Minuterie de veille ----------
function sleepMenu() {
  const opts = [['Désactivée', 0], ['15 minutes', 15], ['30 minutes', 30], ['45 minutes', 45], ['1 heure', 60], ['1 h 30', 90]];
  return list('Minuterie', opts.map(([label, min]) => ({
    label, value: () => (min === 0 && !state.sleepAt ? '✓' : ''),
    action: () => {
      clearTimeout(state.sleepTimer); state.sleepAt = 0;
      if (min) {
        state.sleepAt = Date.now() + min * 60000;
        state.sleepTimer = setTimeout(async () => {
          state.sleepAt = 0;
          try { await api('/me/player/pause', { method: 'PUT' }); } catch { /* rien */ }
          toast('☾ Bonne nuit ! Lecture en pause.', 4000); refreshSoon();
        }, min * 60000);
        toast(`☾ Pause dans ${label}`, 1800);
      } else toast('Minuterie désactivée', 1500);
      pop();
    },
  })));
}

// ---------- Réglages ----------
async function setSetting(patch) {
  state.settings = { ...state.settings, ...patch };
  await window.nano.setSettings(patch);
  applyLook();
  rerender();
}
function settingsMenu() {
  return list('Réglages', [
    { label: 'Couleur', arrow: true, value: () => (COLORS.find((c) => c[0] === state.settings.color) || COLORS[0])[1], action: go(colorMenu) },
    { label: 'Taille', arrow: true, value: () => cap(state.settings.size), action: go(sizeMenu) },
    { label: 'Modèle', arrow: true, value: () => (state.settings.model === 'retro' ? 'Rétro' : 'Couleur'), action: go(modelMenu) },
    { label: 'Écran', value: () => (state.settings.theme === 'sombre' ? 'Sombre' : 'Clair'), action: () => setSetting({ theme: state.settings.theme === 'sombre' ? 'clair' : 'sombre' }) },
    { label: 'Rétroéclairage', arrow: true, value: () => backlightLabel(state.settings.backlight), action: go(backlightMenu) },
    { label: 'Raccourcis clavier', arrow: true, action: go(shortcutsMenu) },
    { label: 'Notifications', value: () => yesNo(state.settings.notify), action: () => setSetting({ notify: !state.settings.notify }) },
    { label: 'Fenêtre', arrow: true, action: go(windowMenu) },
    { label: 'Spotify auto', value: () => yesNo(state.settings.autoSpotify), action: () => setSetting({ autoSpotify: !state.settings.autoSpotify }) },
    { label: 'Touches média', value: () => yesNo(state.settings.mediaKeys), action: () => setSetting({ mediaKeys: !state.settings.mediaKeys }) },
    { label: 'Annoncer les titres', value: () => yesNo(state.settings.trackToast), action: () => setSetting({ trackToast: !state.settings.trackToast }) },
    { label: 'Son du clic', value: () => yesNo(state.settings.clickSound), action: () => setSetting({ clickSound: !state.settings.clickSound }) },
    { label: 'Aide', arrow: true, action: showHelp },
    { label: 'Se déconnecter', action: logout },
    { label: 'Quitter', action: () => window.nano.quit() },
  ].filter((it) => !WEB || !DESKTOP_ONLY.includes(it.label)));
}
const DESKTOP_ONLY = ['Taille', 'Raccourcis clavier', 'Notifications', 'Fenêtre', 'Spotify auto', 'Touches média', 'Quitter', 'Mode mini'];
function windowMenu() {
  return list('Fenêtre', [
    { label: 'Premier plan', value: () => yesNo(state.settings.alwaysOnTop), action: () => setSetting({ alwaysOnTop: !state.settings.alwaysOnTop }) },
    { label: 'Barre des tâches', value: () => yesNo(state.settings.showInTaskbar), action: () => setSetting({ showInTaskbar: !state.settings.showInTaskbar }) },
    { label: 'Lancer avec Windows', value: () => yesNo(state.settings.openAtLogin), action: () => setSetting({ openAtLogin: !state.settings.openAtLogin }) },
    { label: 'Mode mini', value: () => yesNo(state.settings.mini), action: () => setMini(true) },
    { label: 'Masquer le baladeur', action: () => window.nano.hide() },
  ]);
}
const backlightLabel = (v) => (!v ? 'Toujours' : v < 60 ? `${v} s` : `${v / 60} min`);
function backlightMenu() {
  return list('Rétroéclairage', [10, 30, 60, 300, 0].map((v) => ({
    label: backlightLabel(v), value: () => (Number(state.settings.backlight) === v ? '✓' : ''), action: () => { setSetting({ backlight: v }); pop(); },
  })));
}
function colorMenu() {
  const s = list('Couleur', COLORS.map(([id, name]) => ({
    label: name, value: () => (state.settings.color === id ? '✓' : ''), color: id, action: () => setSetting({ color: id }),
  })));
  s.sel = Math.max(0, COLORS.findIndex((c) => c[0] === state.settings.color));
  s.preview = true;
  return s;
}
function sizeMenu() {
  const sizes = state.settings.sizes || ['petit', 'normal', 'grand', 'très grand'];
  const s = list('Taille', sizes.map((id) => ({ label: cap(id), value: () => (state.settings.size === id ? '✓' : ''), action: () => setSetting({ size: id }) })));
  s.sel = Math.max(0, sizes.indexOf(state.settings.size));
  return s;
}
async function toggleShuffle() {
  if (!state.pb) return toast('Lance d’abord une musique.');
  const v = !state.pb.shuffle_state;
  try { await api('/me/player/shuffle', { method: 'PUT', query: { state: v } }); state.pb.shuffle_state = v; } catch (e) { handleError(e); }
  rerender();
}
async function cycleRepeat() {
  if (!state.pb) return toast('Lance d’abord une musique.');
  const order = ['off', 'context', 'track'];
  const v = order[(order.indexOf(state.pb.repeat_state) + 1) % 3];
  try { await api('/me/player/repeat', { method: 'PUT', query: { state: v } }); state.pb.repeat_state = v; } catch (e) { handleError(e); }
  rerender();
}
function showHelp() {
  if (WEB) return showMessage('Aide', [
    '<b>Touche</b> une ligne pour l’ouvrir. Tourne la molette avec le doigt, ou glisse sur l’écran pour défiler.',
    'En lecture : molette = volume, bouton central = options. Pochette = album, artiste = sa page.',
    '<small>Appui long sur un titre : options · Spotify doit être ouvert sur l’iPhone</small>',
  ]);
  const sc = esc(state.settings.shortcut || 'Ctrl+Alt+I');
  showMessage('Raccourcis', [
    '<b>Clique</b> sur une ligne pour l’ouvrir. Molette (ou molette de la souris) pour défiler.',
    'En lecture : molette = volume, bouton central = options. Clic sur la pochette = album, sur l’artiste = sa page.',
    `<small>Clic droit sur un titre : options · ${sc} : afficher / masquer · Clic droit sur le boîtier : réglages de la fenêtre</small>`,
  ]);
}
async function logout() {
  await window.nano.logout();
  state.loggedIn = false; state.pb = null;
  showLogin();
}

// ---------- Premier lancement / connexion ----------
async function saveClientId(raw) {
  const m = String(raw || '').match(/[0-9a-f]{32}/i);
  if (!m) { toast('Pas de Client ID trouvé (32 caractères, chiffres et lettres a-f).', 3500); return false; }
  await setSetting({ clientId: m[0].toLowerCase() });
  toast('Client ID enregistré !', 1500);
  showLogin();
  return true;
}
function showSetup() {
  reset(list('Bienvenue', [
    { label: 'Coller le Client ID', action: async () => saveClientId(await window.nano.readClipboard()) },
    { label: 'Taper le Client ID', arrow: true, action: async () => {
      const v = await window.nano.prompt({ title: 'Client ID Spotify', label: WEB ? 'Colle ou tape ton Client ID :' : 'Colle (Ctrl+V) ou tape ton Client ID :', value: state.settings.clientId || '' });
      if (v != null) saveClientId(v);
    } },
    { label: 'Tableau de bord Spotify', action: () => window.nano.openExternal('https://developer.spotify.com/dashboard') },
    { label: 'Aide', arrow: true, action: () => showMessage('Aide', [
      `<b>Copie ton Client ID</b> sur le tableau de bord Spotify${WEB ? '' : ' (Ctrl+C)'}.`,
      'Puis choisis « Coller le Client ID ».',
      `<small>Redirect URI à déclarer :<br>${esc(state.settings.redirectUri)}</small>`,
    ]) },
    { label: 'Quitter', action: () => window.nano.quit() },
  ].filter((it) => !WEB || it.label !== 'Quitter')));
}
function showLogin() {
  stopPolling();
  reset(list('Spotify', [
    { label: 'Se connecter', arrow: true, action: doLogin },
    { label: 'Changer le Client ID', arrow: true, action: showSetup },
    { label: 'Quitter', action: () => window.nano.quit() },
  ].filter((it) => !WEB || it.label !== 'Quitter')));
  toast('Connecte ton compte Spotify pour commencer.', 3000);
}
async function doLogin() {
  push({ kind: 'message', title: 'Connexion', html: (WEB ? '<div class="loading" style="height:auto"><div class="spinner"></div></div><b>Direction Spotify…</b><div>Accepte la connexion, tu reviendras ici tout seul.</div>' : '<div class="loading" style="height:auto"><div class="spinner"></div></div><b>Regarde ton navigateur</b><div>Accepte la connexion Spotify, puis reviens ici.</div>') });
  try {
    await window.nano.login();
    state.loggedIn = true;
    startApp();
  } catch (e) {
    pop();
    toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 4000);
  }
}
async function startApp() {
  reset(mainMenu());
  poll();
  if (state.settings.autoSpotify) {
    try { const devs = await listDevices(); if (!devs.length) window.nano.launchSpotify(); } catch { /* rien */ }
  }
}

// ======================================================================
// Entrées : molette, boutons, clavier, souris
// ======================================================================
let audio = null;
function click() {
  if (!state.settings?.clickSound) return;
  try {
    audio = audio || new AudioContext();
    const len = Math.floor(audio.sampleRate * 0.006);
    const buf = audio.createBuffer(1, len, audio.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const src = audio.createBufferSource(); const g = audio.createGain();
    g.gain.value = 0.25; src.buffer = buf; src.connect(g).connect(audio.destination); src.start();
  } catch { /* pas de son */ }
}
function held() {
  if (!state.held) return false;
  toast('Verrouillé (hold)', 900);
  return true;
}

function scroll(steps) {
  if (held()) return;
  const s = current();
  if (!s) return;
  if (s.kind === 'nowplaying') { if (state.npMode === 'scrub') wheelScrub(steps); else wheelVolume(steps); click(); return; }
  if (s.kind === 'lyrics') { wheelVolume(steps); click(); return; }
  if (s.kind === 'game') { game.move(steps); return; }
  if (s.kind === 'coverflow') {
    const next = Math.max(0, Math.min((s.items || []).length - 1, s.sel + steps));
    if (next !== s.sel) { s.sel = next; click(); renderCoverFlow(s); }
    return;
  }
  if (s.kind !== 'list') return;
  const next = Math.max(0, Math.min(itemsOf(s).length - 1, s.sel + steps));
  if (next !== s.sel) {
    s.sel = next; click(); updateSel(s);
    if (s.preview) { const it = itemsOf(s)[s.sel]; if (it?.color) $('ipod').dataset.color = it.color; }
  }
}

let lastSelect = 0;
function select() {
  if (held()) return;
  const s = current();
  if (!s) return;
  if (Date.now() - lastSelect < 300) return;
  lastSelect = Date.now();
  click();
  if (s.kind === 'nowplaying') {
    if (state.npMode === 'scrub') { state.npMode = 'progress'; renderNpBar(); return; }
    return push(nowPlayingOptions());
  }
  if (s.kind === 'coverflow') { const al = s.items?.[s.sel]; if (al) push(albumPage(al)); return; }
  if (s.kind === 'lyrics') return pop();
  if (s.kind === 'game') return game.action();
  if (s.kind === 'message') return pop();
  const it = itemsOf(s)[s.sel];
  if (it && it.action) it.action();
}

function menu() {
  if (held()) return;
  click();
  const s = current();
  if (s?.kind === 'nowplaying' && state.npMode === 'scrub') { state.npMode = 'progress'; renderNpBar(); return; }
  if (s?.preview) applyLook();
  if (s?.kind === 'game') game.stop();
  pop();
}

function button(which) {
  if (which === 'menu') return menu();
  if (held()) return;
  click();
  control(which);
}

(function setupWheel() {
  const wheel = $('wheel'); const center = $('center'); const press = $('press');
  const STEP = (2 * Math.PI) / 20;
  let drag = null;
  const zoneOf = (ang) => {
    const deg = (ang * 180) / Math.PI;
    if (deg >= -135 && deg < -45) return 'menu';
    if (deg >= -45 && deg < 45) return 'next';
    if (deg >= 45 && deg < 135) return 'playpause';
    return 'prev';
  };
  const angleAt = (e) => {
    const r = wheel.getBoundingClientRect();
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  };
  wheel.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target === center) return;
    wheel.setPointerCapture(e.pointerId);
    const a = angleAt(e); const zone = zoneOf(a);
    drag = { last: a, acc: 0, total: 0, zone, long: null, longDone: false };
    press.className = `press on ${zone === 'playpause' ? 'play' : zone}`;
    if (zone === 'playpause') drag.long = setTimeout(() => { drag.longDone = true; press.className = 'press'; window.nano.hide(); }, 1400);
  });
  wheel.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const a = angleAt(e);
    let d = a - drag.last;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    drag.last = a; drag.acc += d; drag.total += Math.abs(d);
    if (drag.total > 0.18) { clearTimeout(drag.long); press.className = 'press'; }
    while (Math.abs(drag.acc) >= STEP) { const dir = Math.sign(drag.acc); drag.acc -= dir * STEP; scroll(dir); }
  });
  const end = () => {
    if (!drag) return;
    clearTimeout(drag.long); press.className = 'press';
    if (drag.total < 0.18 && !drag.longDone) button(drag.zone);
    drag = null;
  };
  wheel.addEventListener('pointerup', end);
  wheel.addEventListener('pointercancel', end);
  center.addEventListener('pointerdown', (e) => { if (e.button === 0) center.classList.add('down'); });
  center.addEventListener('pointerup', (e) => { if (e.button === 0 && center.classList.contains('down')) { center.classList.remove('down'); select(); } });
  center.addEventListener('pointerleave', () => center.classList.remove('down'));
})();

let wheelAcc = 0;
window.addEventListener('wheel', (e) => {
  wheelAcc += e.deltaY;
  const unit = e.deltaMode === 1 ? 1 : 50;
  while (Math.abs(wheelAcc) >= unit) { const dir = Math.sign(wheelAcc); wheelAcc -= dir * unit; scroll(dir); }
}, { passive: true });

window.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  const cf = ['coverflow', 'game'].includes(current()?.kind);
  const map = {
    ArrowDown: () => scroll(1), ArrowUp: () => scroll(-1),
    ArrowRight: () => (e.ctrlKey ? button('next') : (cf ? scroll(1) : select())), Enter: select,
    ArrowLeft: () => (e.ctrlKey ? button('prev') : (cf ? scroll(-1) : menu())), Escape: menu, Backspace: menu,
    ' ': () => button('playpause'),
    MediaTrackNext: () => button('next'), MediaTrackPrevious: () => button('prev'), MediaPlayPause: () => button('playpause'),
  };
  if (map[e.key]) { e.preventDefault(); map[e.key](); }
});

window.addEventListener('contextmenu', (e) => { e.preventDefault(); window.nano.showMenu(); });

$('ipod').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (e.target.closest('.glass, .wheel, .hold')) return;
  e.preventDefault();
  window.nano.dragStart();
  const stop = () => { window.nano.dragEnd(); window.removeEventListener('pointerup', stop); window.removeEventListener('blur', stop); };
  window.addEventListener('pointerup', stop);
  window.addEventListener('blur', stop);
});

$('hold').addEventListener('click', () => {
  state.held = !state.held;
  $('ipod').classList.toggle('held', state.held);
  renderStatus();
  toast(state.held ? 'Verrouillé' : 'Déverrouillé', 900);
});

window.nano.onVisibility((v) => { state.visible = v; if (v && state.loggedIn) poll(); });
if (window.nano.onMedia) window.nano.onMedia((k) => globalAction(k));
if (window.nano.onMini) window.nano.onMini((v) => { state.settings.mini = v; applyLook(); renderMiniBar(true); });

(async () => {
  try {
    const b = await navigator.getBattery();
    const upd = () => {
      const el = $('sbBattery');
      el.firstElementChild.style.width = `${Math.round((b.charging ? 1 : b.level) * 100)}%`;
      el.classList.toggle('low', !b.charging && b.level < 0.2);
    };
    upd();
    b.addEventListener('levelchange', upd);
    b.addEventListener('chargingchange', upd);
  } catch { /* pas de batterie */ }
})();

// ======================================================================
// Paroles synchronisées (LRCLIB)
// ======================================================================
function parseLrc(text) {
  const lines = [];
  String(text || '').split(/\r?\n/).forEach((raw) => {
    const tags = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const words = raw.replace(/\[[^\]]*\]/g, '').trim();
    tags.forEach((m) => lines.push({ t: (Number(m[1]) * 60 + Number(m[2])) * 1000, text: words }));
  });
  return lines.sort((a, b) => a.t - b.t);
}
function openLyrics() {
  const idx = stack.findIndex((s) => s.kind === 'lyrics');
  if (idx >= 0) stack.splice(idx, 1);
  push({ kind: 'lyrics', title: 'Paroles', trackId: null });
}
async function loadLyrics(screen) {
  const it = state.pb?.item;
  if (!it || it.type === 'episode') { screen.trackId = null; screen.data = { none: true }; return; }
  if (screen.trackId === it.id && screen.data) return;
  screen.trackId = it.id; screen.data = null;
  const data = await window.nano.lyrics({ artist: it.artists?.[0]?.name, track: it.name, album: it.album?.name, durationMs: it.duration_ms });
  if (screen.trackId !== it.id) return;
  screen.data = data;
  screen.lines = data?.synced ? parseLrc(data.synced) : null;
  if (current() === screen) renderLyrics(screen);
}
function renderLyrics(screen) {
  const it = state.pb?.item;
  if (!it) { viewEl.innerHTML = '<div class="msg"><small>Rien en lecture.</small></div>'; return; }
  if (screen.trackId !== it.id || !screen.data) {
    viewEl.innerHTML = `<div class="lyr"><div class="lyr-head">${esc(it.name)}<span>${esc(artists(it))}</span></div><div class="skel">${'<div class="sk-row"><b></b></div>'.repeat(4)}</div></div>`;
    loadLyrics(screen);
    return;
  }
  const d = screen.data;
  let body;
  if (d.error) body = '<div class="lyr-empty">Impossible de charger les paroles pour l’instant.</div>';
  else if (d.instrumental) body = '<div class="lyr-empty">♪ Morceau instrumental ♪</div>';
  else if (screen.lines?.length) body = screen.lines.map((l, i) => `<div class="lyr-l" data-i="${i}">${esc(l.text) || '♪'}</div>`).join('');
  else if (d.plain) body = d.plain.split(/\r?\n/).map((l) => `<div class="lyr-l plain">${esc(l) || '&nbsp;'}</div>`).join('');
  else body = '<div class="lyr-empty">Pas de paroles trouvées pour ce titre.</div>';
  viewEl.innerHTML = `<div class="lyr"><div class="lyr-head">${esc(it.name)}<span>${esc(artists(it))}</span></div><div class="lyr-body" id="lyrBody">${body}<div style="height:90px"></div></div></div>`;
  screen.cur = -1;
  tickLyrics();
}
function tickLyrics() {
  const s = current();
  if (!s || s.kind !== 'lyrics' || !viewEl) return;
  if (state.pb?.item && s.trackId !== state.pb.item.id) return renderLyrics(s);
  if (!s.lines?.length) return;
  const pos = progressNow() + 300;
  let i = -1;
  for (let k = 0; k < s.lines.length; k++) { if (s.lines[k].t <= pos) i = k; else break; }
  if (i === s.cur) return;
  s.cur = i;
  const body = viewEl.querySelector('#lyrBody');
  if (!body) return;
  body.querySelectorAll('.lyr-l.on').forEach((e) => e.classList.remove('on'));
  const el = body.querySelector(`.lyr-l[data-i="${i}"]`);
  if (el) { el.classList.add('on'); body.scrollTop = el.offsetTop - body.clientHeight / 2 + el.offsetHeight / 2; }
}
setInterval(() => { if (state.visible) tickLyrics(); }, 300);

// ======================================================================
// Mix « radio » : la discographie de l'artiste + des titres du même genre
// ======================================================================
let mixBusy = false;
async function startMix({ track, artist }) {
  if (mixBusy) return;
  mixBusy = true;
  const seedArtist = artist || track?.artists?.[0];
  if (!seedArtist?.id) { mixBusy = false; return; }
  toast(`Je prépare un mix autour de ${seedArtist.name}…`, 4000);
  try {
    const full = await api(`/artists/${seedArtist.id}`).catch(() => seedArtist);
    const own = [];
    const albums = await api(`/artists/${seedArtist.id}/albums`, { query: { include_groups: 'album,single', limit: 10 } }).catch(() => null);
    const picks = (albums?.items || []).filter(Boolean).sort(() => Math.random() - 0.5).slice(0, 3);
    for (const al of picks) {
      const d = await api(`/albums/${al.id}/tracks`, { query: { limit: 50 } }).catch(() => null);
      (d?.items || []).filter(Boolean).sort(() => Math.random() - 0.5).slice(0, 4).forEach((t) => own.push(t.uri));
    }
    const others = [];
    const genres = (full.genres || []).slice(0, 3);
    const queries = genres.length ? genres.map((g) => `genre:"${g}"`) : [seedArtist.name];
    for (const q of queries) {
      for (const offset of [0, 10 + Math.floor(Math.random() * 40)]) {
        const r = await api('/search', { query: { q, type: 'track', limit: 10, offset } }).catch(() => null);
        (r?.tracks?.items || []).filter((t) => t && !(t.artists || []).some((a) => a.id === seedArtist.id)).forEach((t) => others.push(t.uri));
      }
    }
    const pool = [...new Set(own)].sort(() => Math.random() - 0.5);
    const rest = [...new Set(others)].sort(() => Math.random() - 0.5);
    const uris = track?.uri ? [track.uri] : [];
    while ((pool.length || rest.length) && uris.length < 50) {
      if (rest.length) uris.push(rest.shift());
      if (rest.length) uris.push(rest.shift());
      if (pool.length) uris.push(pool.shift());
    }
    const unique = [...new Set(uris)];
    if (unique.length < 3) { toast('Pas assez de titres pour un mix.'); return; }
    await startPlayback({ uris: unique }, { shuffle: false });
    toast(`Mix « ${seedArtist.name} » · ${unique.length} titres`, 2500);
  } catch (e) { handleError(e); } finally { mixBusy = false; }
}

// ======================================================================
// Ajouter à une playlist
// ======================================================================
let meCache = null;
async function me() { if (!meCache) meCache = await api('/me'); return meCache; }
function addToPlaylistScreen(t) {
  return list('Ajouter à…', null, {
    empty: 'Aucune playlist modifiable.',
    fetch: async (next) => {
      const [user, data] = await Promise.all([me(), api(next || '/me/playlists?limit=50')]);
      const items = (data?.items || []).filter((p) => p && (p.owner?.id === user?.id || p.collaborative)).map((p) => ({
        ...playlistItem(p), arrow: false,
        action: async () => {
          try {
            await api(`/playlists/${p.id}/items`, { method: 'POST', body: { uris: [t.uri] } });
            clearCache(`/playlists/${p.id}`); clearCache('/me/playlists');
            toast(`Ajouté à « ${p.name} »`, 1800);
            pop();
          } catch (e) { handleError(e); }
        },
      }));
      return { items, next: data?.next };
    },
  });
}

// ======================================================================
// Notifications, raccourcis globaux, mode mini
// ======================================================================
async function notifyTrack(item) {
  if (!state.settings.notify || !item) return;
  if (state.visible && await window.nano.isFocused()) return;
  const isEp = item.type === 'episode';
  window.nano.notify({
    title: item.name,
    body: isEp ? (item.show?.name || 'Podcast') : [artists(item), item.album?.name].filter(Boolean).join(' — '),
    image: img(isEp ? (item.images || item.show?.images) : item.album?.images, 200),
  });
}

async function globalAction(k) {
  if (!state.loggedIn) return;
  if (['playpause', 'next', 'prev'].includes(k)) return control(k);
  if (!state.pb) {
    try { const pb = await api('/me/player'); state.pb = pb && pb.device ? pb : null; state.pbAt = Date.now(); } catch (e) { return handleError(e); }
  }
  if (k === 'volup' || k === 'voldown') {
    const dev = state.pb?.device;
    if (!dev) return;
    const v = Math.max(0, Math.min(100, (dev.volume_percent ?? 50) + (k === 'volup' ? 10 : -10)));
    try { await api('/me/player/volume', { method: 'PUT', query: { volume_percent: v } }); dev.volume_percent = v; } catch (e) { return handleError(e); }
    if (state.visible) toast(`Volume ${v} %`, 900);
    else window.nano.notify({ title: `Volume ${v} %`, body: dev.name });
    if (current()?.kind === 'nowplaying') { state.npMode = 'volume'; state.npModeUntil = Date.now() + 1500; renderNpBar(); }
  }
  if (k === 'like') {
    const it = state.pb?.item;
    if (!it) return;
    await toggleLike(it);
    if (!state.visible) window.nano.notify({ title: state.liked[it.id] ? '♥ Ajouté à tes titres likés' : 'Retiré de tes titres likés', body: it.name });
    renderMiniBar(true);
  }
}

const SHORTCUT_LABELS = {
  toggle: 'Afficher / masquer', playpause: 'Lecture / pause', next: 'Titre suivant', prev: 'Titre précédent',
  volup: 'Volume +', voldown: 'Volume −', like: 'J’aime',
};
function shortcutsMenu() {
  const items = Object.keys(SHORTCUT_LABELS).map((k) => ({
    label: SHORTCUT_LABELS[k], value: () => state.settings.shortcuts?.[k] || '—',
    action: async () => {
      const v = await window.nano.prompt({ title: SHORTCUT_LABELS[k], label: `Nouveau raccourci pour « ${SHORTCUT_LABELS[k]} » (Effacer pour aucun) :`, value: state.settings.shortcuts?.[k] || '', mode: 'shortcut' });
      if (v == null) return;
      await setSetting({ shortcuts: { ...state.settings.shortcuts, [k]: v } });
      state.settings = await window.nano.getSettings();
      if ((state.settings.shortcutErrors || []).includes(k)) toast('Ce raccourci est déjà pris par une autre app.', 3000);
      rerender();
    },
  }));
  items.push({ label: 'Rétablir par défaut', action: async () => {
    await setSetting({ shortcuts: { ...state.settings.defaultShortcuts } });
    state.settings = await window.nano.getSettings();
    toast('Raccourcis par défaut rétablis', 1500); rerender();
  } });
  return list('Raccourcis', items);
}

function setMini(on) { window.nano.setMini(on); }
function renderMiniBar(force) {
  const bar = $('minibar');
  if (!bar || !state.settings?.mini) return;
  const it = state.pb?.item;
  const isEp = it?.type === 'episode';
  if (force || bar._id !== (it?.id || null)) {
    bar._id = it?.id || null;
    const url = it ? img(isEp ? (it.images || it.show?.images) : it.album?.images, 64) : null;
    $('mbArt').style.backgroundImage = url ? `url('${url.replace(/'/g, '%27')}')` : '';
    $('mbTitle').firstElementChild.textContent = it ? it.name : 'Rien en lecture';
    $('mbArtist').textContent = it ? (isEp ? it.show?.name : artists(it)) : 'Choisis de la musique';
    $('mbTitle').classList.remove('marquee'); marquee($('mbTitle'));
    $('mbLike').classList.toggle('on', !!(it && state.liked[it.id]));
    if (it) isLiked(it).then((v) => $('mbLike').classList.toggle('on', v));
  }
  $('mbPlay').innerHTML = state.pb?.is_playing ? ICON.pause : ICON.play;
  const pct = it?.duration_ms ? Math.min(100, (progressNow() / it.duration_ms) * 100) : 0;
  $('mbProg').style.width = `${pct}%`;
}
setInterval(() => { if (state.visible && state.settings?.mini) renderMiniBar(); }, 1000);
(function setupMiniBar() {
  const on = (id, fn) => $(id).addEventListener('click', (e) => { e.stopPropagation(); click(); fn(); });
  on('mbPrev', () => control('prev'));
  on('mbPlay', () => control('playpause').then(() => renderMiniBar()));
  on('mbNext', () => control('next'));
  on('mbLike', () => state.pb?.item && toggleLike(state.pb.item).then(() => renderMiniBar(true)));
  on('mbExpand', () => setMini(false));
  $('mbArt').addEventListener('click', (e) => { e.stopPropagation(); setMini(false); setTimeout(openNowPlaying, 150); });
  $('minibar').addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, .mb-art')) return;
    e.preventDefault();
    window.nano.dragStart();
    const stop = () => { window.nano.dragEnd(); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointerup', stop);
  });
  $('minibar').addEventListener('wheel', (e) => { e.stopPropagation(); }, { passive: true });
})();

// ======================================================================
// Extras : casse-briques à la molette
// ======================================================================
function extrasMenu() {
  return list('Extras', [
    { label: 'Casse-briques', arrow: true, action: () => push({ kind: 'game', title: 'Casse-briques' }) },
    { label: 'Minuterie de veille', arrow: true, value: () => (state.sleepAt ? '☾' : ''), action: go(sleepMenu) },
    { label: 'Paroles du titre en cours', arrow: true, action: () => (state.pb?.item ? openLyrics() : toast('Lance d’abord une musique.')) },
    { label: 'Mode mini', action: () => setMini(true) },
  ].filter((it) => !WEB || it.label !== 'Mode mini'));
}

const game = (() => {
  let cv, ctx, raf = 0, W = 192, H = 248;
  let paddle, ball, bricks, score, lives, level, phase, best = Number(localStorage.getItem('nano.best') || 0);
  const COLORS_B = ['#ff5b5b', '#ffa94d', '#ffd43b', '#69db7c', '#4dabf7', '#9775fa'];
  function reset(full) {
    if (full) { score = 0; lives = 3; level = 1; }
    paddle = { w: Math.max(30, 44 - level * 2), x: W / 2 - 22, y: H - 16 };
    ball = { x: W / 2, y: H - 24, vx: 0, vy: 0, r: 3.2 };
    const rows = Math.min(6, 3 + level); const cols = 8; const bw = (W - 8) / cols;
    bricks = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) bricks.push({ x: 4 + c * bw, y: 26 + r * 10, w: bw - 2, h: 8, col: COLORS_B[r % COLORS_B.length], hp: r < level - 2 ? 2 : 1 });
    phase = 'ready';
  }
  function launch() { const sp = 2.1 + level * 0.25; ball.vx = (Math.random() > 0.5 ? 1 : -1) * sp * 0.6; ball.vy = -sp; phase = 'play'; }
  function step() {
    if (phase === 'play') {
      ball.x += ball.vx; ball.y += ball.vy;
      if (ball.x < ball.r || ball.x > W - ball.r) { ball.vx *= -1; ball.x = Math.max(ball.r, Math.min(W - ball.r, ball.x)); }
      if (ball.y < 20 + ball.r) { ball.vy = Math.abs(ball.vy); }
      if (ball.vy > 0 && ball.y + ball.r >= paddle.y && ball.y < paddle.y + 5 && ball.x > paddle.x - 2 && ball.x < paddle.x + paddle.w + 2) {
        const hit = (ball.x - (paddle.x + paddle.w / 2)) / (paddle.w / 2);
        const sp = Math.hypot(ball.vx, ball.vy) * 1.01;
        ball.vx = sp * hit * 0.85; ball.vy = -Math.sqrt(Math.max(0.5, sp * sp - ball.vx * ball.vx));
      }
      for (const b of bricks) {
        if (b.hp > 0 && ball.x > b.x && ball.x < b.x + b.w && ball.y - ball.r < b.y + b.h && ball.y + ball.r > b.y) {
          b.hp--; ball.vy *= -1; score += 10 * level; if (b.hp === 0) click(); break;
        }
      }
      if (ball.y > H + 6) { lives--; if (lives <= 0) { phase = 'over'; if (score > best) { best = score; localStorage.setItem('nano.best', best); } } else { ball.x = paddle.x + paddle.w / 2; ball.y = H - 24; ball.vx = ball.vy = 0; phase = 'ready'; } }
      if (bricks.every((b) => b.hp <= 0)) { level++; reset(false); phase = 'level'; }
    } else if (phase === 'ready') { ball.x = paddle.x + paddle.w / 2; ball.y = paddle.y - ball.r - 1; }
    draw();
    raf = requestAnimationFrame(step);
  }
  function draw() {
    const dark = state.settings?.theme === 'sombre';
    ctx.fillStyle = dark ? '#111' : '#0b1020'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px Segoe UI, Helvetica, sans-serif';
    ctx.fillText(`Score ${score}`, 6, 13); ctx.textAlign = 'right'; ctx.fillText(`${'♥'.repeat(lives)}  Niv. ${level}`, W - 6, 13); ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,.15)'; ctx.fillRect(0, 19, W, 1);
    for (const b of bricks) if (b.hp > 0) { ctx.fillStyle = b.col; ctx.globalAlpha = b.hp > 1 ? 1 : 0.85; ctx.fillRect(b.x, b.y, b.w, b.h); ctx.globalAlpha = 1; ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(b.x, b.y, b.w, 2); }
    const g = ctx.createLinearGradient(0, paddle.y, 0, paddle.y + 5); g.addColorStop(0, '#e9f2ff'); g.addColorStop(1, '#5c9ded');
    ctx.fillStyle = g; ctx.fillRect(paddle.x, paddle.y, paddle.w, 5);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2); ctx.fill();
    const msg = { ready: 'Bouton central : lancer', over: 'Perdu ! Bouton central : rejouer', level: `Niveau ${level} ! Bouton central`, pause: 'Pause' }[phase];
    if (msg) {
      ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, H / 2 - 22, W, 40);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = 'bold 11px Segoe UI, Helvetica, sans-serif';
      ctx.fillText(msg, W / 2, H / 2 - 4); ctx.font = '9.5px Segoe UI, Helvetica, sans-serif'; ctx.fillText(`Record : ${best} · molette = raquette`, W / 2, H / 2 + 10); ctx.textAlign = 'left';
    }
  }
  return {
    running: false,
    mount(screen) {
      const lcd = $('lcd');
      W = lcd.clientWidth; H = lcd.clientHeight - 20;
      viewEl.innerHTML = `<canvas class="game" width="${W * 2}" height="${H * 2}" style="width:${W}px;height:${H}px"></canvas>`;
      cv = viewEl.querySelector('canvas'); ctx = cv.getContext('2d'); ctx.scale(2, 2);
      if (!screen.started) { reset(true); screen.started = true; }
      cv.addEventListener('pointermove', (e) => { const r = cv.getBoundingClientRect(); paddle.x = Math.max(0, Math.min(W - paddle.w, (e.clientX - r.left) / (r.width / W) - paddle.w / 2)); });
      cv.addEventListener('click', () => this.action());
      cancelAnimationFrame(raf); this.running = true; raf = requestAnimationFrame(step);
    },
    move(steps) { if (!paddle) return; paddle.x = Math.max(0, Math.min(W - paddle.w, paddle.x + steps * 9)); },
    action() {
      if (phase === 'ready' || phase === 'level') launch();
      else if (phase === 'over') { reset(true); }
      else if (phase === 'play') phase = 'pause';
      else if (phase === 'pause') phase = 'play';
    },
    stop() { cancelAnimationFrame(raf); this.running = false; if (phase === 'play') phase = 'pause'; },
  };
})();

// ---------- Rétroéclairage : l'écran s'assombrit après un moment sans toucher ----------
let lightTimer = null;
function wake() {
  $('lcd').classList.remove('dim');
  clearTimeout(lightTimer);
  const sec = Number(state.settings?.backlight) || 0;
  if (sec) lightTimer = setTimeout(() => $('lcd').classList.add('dim'), sec * 1000);
}
['pointerdown', 'wheel', 'keydown', 'pointermove'].forEach((ev) => window.addEventListener(ev, wake, { passive: true, capture: true }));

// Couleur dominante de la pochette pour teinter l'écran En lecture.
const tintCache = new Map();
function tintFrom(url, cb) {
  if (!url) return cb(null);
  if (tintCache.has(url)) return cb(tintCache.get(url));
  const im = new Image();
  im.crossOrigin = 'anonymous';
  im.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 12;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0, 12, 12);
      const d = x.getImageData(0, 0, 12, 12).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { const sat = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); const w = 1 + sat / 40; r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w; }
      const col = [r / n, g / n, b / n].map(Math.round);
      tintCache.set(url, col); cb(col);
    } catch { cb(null); }
  };
  im.onerror = () => cb(null);
  im.src = url;
}

// Filets de sécurité : une erreur imprévue ne doit jamais bloquer le baladeur.
window.addEventListener('error', (e) => { window.nano.log && window.nano.log(`error: ${e.message} @${e.lineno}`); });
window.addEventListener('unhandledrejection', (e) => {
  e.preventDefault();
  const r = e.reason;
  window.nano.log && window.nano.log(`rejection: ${r && (r.stack || r.message || r)}`);
  if (r instanceof AuthError) { state.loggedIn = false; showLogin(); }
});

// ======================================================================
// Démarrage
// ======================================================================
function applyLook() {
  $('ipod').dataset.color = state.settings.color || 'argent';
  $('minibar').dataset.color = state.settings.color || 'argent';
  document.body.dataset.model = state.settings.model || 'couleur';
  $('lcd').classList.toggle('dark', state.settings.theme === 'sombre');
  document.body.classList.toggle('minimode', !!state.settings.mini);
}
function modelMenu() {
  return list('Modèle', [['couleur', 'Nano couleur (grand écran)'], ['retro', 'Nano rétro (écran large)']].map(([id, label]) => ({
    label, value: () => (state.settings.model === id ? '✓' : ''), action: async () => { await setSetting({ model: id }); pop(); },
  })));
}

(async function boot() {
  state.settings = await window.nano.getSettings();
  applyLook();
  if (!state.settings.clientId) return showSetup();
  if (!state.settings.loggedIn) { showLogin(); if (state.settings.loginError) toast(state.settings.loginError, 4000); return; }
  state.loggedIn = true;
  startApp();
})().finally(() => wake());
