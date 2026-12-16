/* Nano Player pour iPhone : remplace la partie « ordinateur » (Electron) par des fonctions du navigateur.
   Réglages et jetons Spotify gardés sur le téléphone (localStorage), connexion Spotify en PKCE. */
'use strict';

(function () {
  const SCOPES = [
    'user-read-playback-state', 'user-modify-playback-state', 'user-read-currently-playing',
    'user-read-recently-played', 'user-top-read', 'user-library-read', 'user-library-modify',
    'user-follow-read', 'playlist-read-private', 'playlist-read-collaborative',
    'playlist-modify-private', 'playlist-modify-public',
  ].join(' ');
  // L'adresse de la page elle-même (ex. https://pseudo.github.io/nano-player/) sert de Redirect URI.
  const REDIRECT_URI = new URL('.', location.href).href;
  const K = { settings: 'nano.settings', tokens: 'nano.tokens', pkce: 'nano.pkce' };

  const DEFAULTS = {
    clientId: '', color: 'argent', clickSound: true, trackToast: true, backlight: 60,
    notify: false, theme: 'clair', model: 'couleur', mini: false, autoSpotify: false,
  };
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const write = (k, v) => { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); };

  let settings = { ...DEFAULTS, ...(read(K.settings) || {}) };
  settings.mini = false;
  if (!settings.clientId && window.NANO_CLIENT_ID) settings.clientId = String(window.NANO_CLIENT_ID).trim();
  let tokens = read(K.tokens);
  if (tokens && (!tokens.scope || !SCOPES.split(' ').every((s) => tokens.scope.split(' ').includes(s)))) tokens = null;

  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const rand = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

  async function tokenRequest(params) {
    const res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(body.error_description || body.error || `Erreur ${res.status}`); e.code = body.error; throw e; }
    return body;
  }
  function storeTokens(body) {
    tokens = {
      access_token: body.access_token,
      refresh_token: body.refresh_token || (tokens && tokens.refresh_token),
      expires_at: Date.now() + (body.expires_in || 3600) * 1000,
      scope: body.scope || (tokens && tokens.scope) || '',
    };
    write(K.tokens, tokens);
  }

  // Retour de Spotify (?code=...) : on échange le code contre des jetons avant de démarrer.
  let loginError = null;
  const authReady = (async () => {
    const q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return;
    history.replaceState(null, '', location.pathname);
    const pk = read(K.pkce);
    write(K.pkce, null);
    if (q.get('error')) { loginError = q.get('error') === 'access_denied' ? 'Connexion refusée' : 'Connexion échouée'; return; }
    if (!pk || pk.state !== q.get('state')) { loginError = 'Connexion échouée, réessaie depuis l’app.'; return; }
    try {
      storeTokens(await tokenRequest({
        grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT_URI,
        client_id: settings.clientId, code_verifier: pk.verifier,
      }));
    } catch (e) { loginError = e.message; }
  })();

  async function login() {
    if (!settings.clientId) throw new Error('Client ID manquant');
    const verifier = rand(64);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const state = rand(16);
    write(K.pkce, { verifier, state });
    location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
      client_id: settings.clientId, response_type: 'code', redirect_uri: REDIRECT_URI,
      code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES, state,
    });
    return new Promise(() => {}); // la page part chez Spotify
  }

  let refreshing = null;
  async function getToken(force) {
    if (!tokens) return null;
    if (!force && tokens.expires_at - 60000 > Date.now()) return tokens.access_token;
    if (!refreshing) {
      refreshing = tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: settings.clientId })
        .then((b) => { storeTokens(b); return tokens.access_token; })
        .catch((e) => { if (e.code === 'invalid_grant' || e.code === 'invalid_client') { tokens = null; write(K.tokens, null); return null; } throw e; })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  // Petite fenêtre de saisie (Client ID, recherche) qui s'affiche par-dessus le baladeur.
  function prompt(opts = {}) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'web-prompt';
      wrap.innerHTML = `<form class="wp-box"><div class="wp-title"></div><label class="wp-label"></label>
        <input type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go">
        <div class="wp-btns"><button type="button" class="wp-paste">Coller</button><span></span><button type="button" class="wp-cancel">Annuler</button><button type="submit" class="wp-ok">OK</button></div></form>`;
      wrap.querySelector('.wp-title').textContent = opts.title || 'Nano Player';
      wrap.querySelector('.wp-label').textContent = opts.label || '';
      const input = wrap.querySelector('input');
      input.value = opts.value || '';
      if (/recherche/i.test(opts.title || '')) input.type = 'search';
      const done = (v) => { wrap.remove(); resolve(v); };
      wrap.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); input.blur(); done(input.value); });
      wrap.querySelector('.wp-cancel').addEventListener('click', () => done(null));
      wrap.querySelector('.wp-paste').addEventListener('click', async () => {
        try { input.value = (await navigator.clipboard.readText()) || input.value; } catch { /* refusé */ }
        input.focus();
      });
      wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) done(null); });
      document.body.appendChild(wrap);
      input.focus(); input.select();
    });
  }

  // Ouvre l'app Spotify de l'iPhone (iOS ne permet pas de la lancer en arrière-plan).
  function launchSpotify() {
    try { location.href = 'spotify:'; return Promise.resolve(true); } catch { return Promise.resolve(false); }
  }

  const visCbs = [];
  document.addEventListener('visibilitychange', () => visCbs.forEach((cb) => cb(document.visibilityState === 'visible')));

  window.NANO_WEB = true;
  window.nano = {
    getSettings: async () => {
      await authReady;
      return { ...settings, loggedIn: !!tokens, redirectUri: REDIRECT_URI, loginError: loginError };
    },
    setSettings: async (patch) => {
      if (!patch || typeof patch !== 'object') return settings;
      if ('clientId' in patch) {
        const id = String(patch.clientId || '').trim();
        if (id !== settings.clientId) { tokens = null; write(K.tokens, null); }
        settings.clientId = id;
      }
      for (const k of ['color', 'theme', 'model']) if (k in patch) settings[k] = String(patch[k]);
      for (const k of ['clickSound', 'trackToast']) if (k in patch) settings[k] = !!patch[k];
      if ('backlight' in patch) settings.backlight = Number(patch.backlight) || 0;
      write(K.settings, settings);
      return settings;
    },
    login,
    logout: async () => { tokens = null; write(K.tokens, null); return true; },
    getToken,
    hide: async () => {},
    showMenu: async () => {},
    openExternal: async (url) => { if (/^https:\/\//.test(url)) window.open(url, '_blank', 'noopener'); },
    readClipboard: async () => { try { return await navigator.clipboard.readText(); } catch { return ''; } },
    prompt,
    dragStart: () => {},
    dragEnd: () => {},
    launchSpotify,
    onMedia: () => {},
    log: (m) => console.log('[nano]', m),
    lyrics: async (q = {}) => {
      const get = async (url) => {
        const r = await fetch(url);
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`LRCLIB ${r.status}`);
        return r.json();
      };
      try {
        let d = await get('https://lrclib.net/api/get?' + new URLSearchParams({
          artist_name: q.artist || '', track_name: q.track || '', album_name: q.album || '', duration: String(Math.round((q.durationMs || 0) / 1000)),
        }));
        if (!d) {
          const list = await get('https://lrclib.net/api/search?' + new URLSearchParams({ artist_name: q.artist || '', track_name: q.track || '' }));
          d = Array.isArray(list) ? (list.find((x) => x.syncedLyrics) || list[0] || null) : null;
        }
        return d ? { synced: d.syncedLyrics || null, plain: d.plainLyrics || null, instrumental: !!d.instrumental } : { none: true };
      } catch { return { error: true }; }
    },
    notify: async () => {},
    setMini: async () => {},
    isFocused: async () => document.visibilityState === 'visible',
    onMini: () => {},
    quit: async () => {},
    onVisibility: (cb) => visCbs.push(cb),
  };

  // Le baladeur s'adapte à la taille de l'écran du téléphone.
  function fit() {
    const stage = document.getElementById('stage');
    if (!stage) return;
    let probe = document.getElementById('safeProbe');
    if (!probe) {
      probe = document.createElement('div'); probe.id = 'safeProbe';
      probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)';
      document.body.appendChild(probe);
    }
    const cs = getComputedStyle(probe);
    const top = parseFloat(cs.paddingTop) || 0; const bottom = parseFloat(cs.paddingBottom) || 0;
    const vw = window.innerWidth; const vh = window.innerHeight - top - bottom;
    const s = Math.min(vw / 270, vh / 600, 2.2);
    stage.style.top = `${top + vh / 2}px`;
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  }
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', () => setTimeout(fit, 200));
  document.addEventListener('DOMContentLoaded', fit);

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
