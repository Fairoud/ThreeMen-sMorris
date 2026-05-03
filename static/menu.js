/**
 * menu.js – Schermata menu + schermata configurazione backend
 *
 * Gestione:
 *  - Al caricamento controlla se backend URL e API key sono presenti
 *    nel localStorage (tramite config.js).
 *  - Se no → mostra la schermata di configurazione.
 *  - Se sì → mostra direttamente il menu di gioco.
 *  - Il pulsante "Cambia backend" riporta alla schermata di configurazione.
 */

import {
  getApiBase,
  getApiKey,
  setApiBase,
  setApiKey,
  registerAndSaveKey,
  isConfigured,
  clearConfig
} from './config.js';

// ── Costanti ────────────────────────────────────────────────────────────────

const STORAGE_KEYS = {
  viewerName: 'morris_viewer_name',
  tokenSkin:  'morris_token_skin',
};

const STALE_GAME_MAX_AGE_MS  = 2 * 60 * 1000;
const UNUSED_LOBBY_MAX_AGE_MS = 5 * 60 * 1000;

const TOKEN_SKIN_IMAGES = [
  { label: 'Cat sticker',       url: 'https://img-16.stickers.cloud/packs/f395d529-5ce3-4122-99fb-b04f321a0d7f/webp/d1f601ce-1e87-4aec-b1c9-3e905940791e.webp' },
  { label: 'Gato',              url: 'https://media.tenor.com/ENZNFf_5HxUAAAAi/gato.gif' },
  { label: 'Happy cat',         url: 'https://media.tenor.com/vnkvXD3l-vgAAAAi/happy-cat.gif' },
  { label: 'IShowSpeed (1)',    url: 'https://media1.tenor.com/m/62CJoG3N4RQAAAAC/ishowspeed.gif' },
  { label: 'White Speed',       url: 'https://media1.tenor.com/m/rn6pHVw-z3EAAAAC/white-speed-ishowspeed.gif' },
  { label: 'IShowSpeed (2)',    url: 'https://media1.tenor.com/m/43le2G4ri_EAAAAC/ishowspeed.gif' },
  { label: 'Flight reacts (circle)', url: 'https://media1.tenor.com/m/GGODQvh-R2YAAAAC/flight-reacts-flight-circle.gif' },
  { label: 'Flight driving Jordan',  url: 'https://media1.tenor.com/m/ZkT9DkwoWO0AAAAC/flightdrivingjordan.gif' },
  { label: 'Flight reacts',    url: 'https://media1.tenor.com/m/naLfAmeZGOgAAAAC/flight-reacts.gif' },
];

const TOKEN_SKIN_IMAGE_URLS = new Set(TOKEN_SKIN_IMAGES.map((e) => e.url));

// ── Stato ────────────────────────────────────────────────────────────────────

const state = {
  viewerName: '',
  tokenSkin:  { type: 'letter', value: '' },
  busy:       false,
  toastTimer: null,
};

// ── Elementi DOM ─────────────────────────────────────────────────────────────

const el = {
  // Schermate
  configScreen:  document.querySelector('#configScreen'),
  menuScreen:    document.querySelector('#menuScreen'),

  // Config screen
  cfgBackendUrl:  document.querySelector('#cfgBackendUrl'),
  cfgUsername:    document.querySelector('#cfgUsername'),
  cfgRegisterBtn: document.querySelector('#cfgRegisterBtn'),
  cfgManualKey:   document.querySelector('#cfgManualKey'),
  cfgSaveKeyBtn:  document.querySelector('#cfgSaveKeyBtn'),
  cfgStatusMsg:   document.querySelector('#cfgStatusMsg'),
  cfgProceedBtn:  document.querySelector('#cfgProceedBtn'),

  // Menu – status bar
  backendStatusBadge: document.querySelector('#backendStatusBadge'),
  backendStatusText:  document.querySelector('#backendStatusText'),
  configResetBtn:     document.querySelector('#configResetBtn'),

  // Menu – giocatore
  menuPlayerNameInput: document.querySelector('#menuPlayerNameInput'),
  savePlayerNameBtn:   document.querySelector('#savePlayerNameBtn'),
  menuPlayerHint:      document.querySelector('#menuPlayerHint'),
  playMatchBtn:        document.querySelector('#playMatchBtn'),

  // Menu – skin
  menuTokenSkinTypeSelect:  document.querySelector('#menuTokenSkinTypeSelect'),
  menuTokenSkinValueInput:  document.querySelector('#menuTokenSkinValueInput'),
  menuTokenSkinTextValueCol: document.querySelector('#menuTokenSkinTextValueCol'),
  menuTokenSkinImageCol:    document.querySelector('#menuTokenSkinImageCol'),
  menuTokenSkinImageSelect: document.querySelector('#menuTokenSkinImageSelect'),
  menuTokenSkinImagePreview: document.querySelector('#menuTokenSkinImagePreview'),

  // Menu – partite
  newPublicGameNameInput: document.querySelector('#newPublicGameNameInput'),
  createPublicGameBtn:    document.querySelector('#createPublicGameBtn'),
  refreshPublicGamesBtn:  document.querySelector('#refreshPublicGamesBtn'),
  publicGamesList:        document.querySelector('#publicGamesList'),

  toast: document.querySelector('#toast'),
};

// ── Bootstrap ────────────────────────────────────────────────────────────────

initializeApp();

function initializeApp() {
  if (isConfigured()) {
    showMenuScreen();
  } else {
    showConfigScreen();
  }
}

// ── Schermata configurazione ─────────────────────────────────────────────────

function showConfigScreen() {
  el.configScreen.style.display = 'flex';
  el.menuScreen.style.display   = 'none';

  // Precompila URL se già salvato (cambio codespace → ri-registra)
  if (el.cfgBackendUrl) {
    el.cfgBackendUrl.value = getApiBase();
  }

  bindConfigEvents();
  updateCfgProceedBtn();
}

function bindConfigEvents() {
  if (el.cfgRegisterBtn) {
    el.cfgRegisterBtn.addEventListener('click', onCfgRegister, { once: false });
  }
  if (el.cfgSaveKeyBtn) {
    el.cfgSaveKeyBtn.addEventListener('click', onCfgSaveManualKey, { once: false });
  }
  if (el.cfgProceedBtn) {
    el.cfgProceedBtn.addEventListener('click', onCfgProceed, { once: false });
  }
  if (el.cfgBackendUrl) {
    el.cfgBackendUrl.addEventListener('input', updateCfgProceedBtn);
  }
  if (el.cfgManualKey) {
    el.cfgManualKey.addEventListener('input', updateCfgProceedBtn);
  }
  // Enter su username → registra
  if (el.cfgUsername) {
    el.cfgUsername.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); void onCfgRegister(); }
    });
  }
}

async function onCfgRegister() {
  const url      = String(el.cfgBackendUrl?.value || '').trim();
  const username = String(el.cfgUsername?.value  || '').trim();

  setCfgStatus('', '');
  el.cfgRegisterBtn.disabled = true;

  try {
    const key = await registerAndSaveKey(url, username);
    setCfgStatus(
      `✓ Registrazione ok! API key: <code>${escapeHtml(key.slice(0, 12))}…</code>`,
      'text-success'
    );
    updateCfgProceedBtn();
  } catch (err) {
    setCfgStatus(`✗ ${escapeHtml(err.message)}`, 'text-danger');
  } finally {
    el.cfgRegisterBtn.disabled = false;
  }
}

function onCfgSaveManualKey() {
  const url = String(el.cfgBackendUrl?.value || '').trim();
  const key = String(el.cfgManualKey?.value  || '').trim();

  if (!url) {
    setCfgStatus('✗ Inserisci prima l\'URL backend.', 'text-danger');
    return;
  }
  if (!key) {
    setCfgStatus('✗ Inserisci la API key.', 'text-danger');
    return;
  }

  setApiBase(url);
  setApiKey(key);
  setCfgStatus('✓ Configurazione salvata.', 'text-success');
  updateCfgProceedBtn();
}

function onCfgProceed() {
  if (!isConfigured()) return;
  showMenuScreen();
}

function updateCfgProceedBtn() {
  if (!el.cfgProceedBtn) return;
  el.cfgProceedBtn.disabled = !isConfigured();
}

function setCfgStatus(html, cssClass) {
  if (!el.cfgStatusMsg) return;
  el.cfgStatusMsg.innerHTML  = html;
  el.cfgStatusMsg.className  = `small mb-3 ${cssClass}`;
}

// ── Schermata menu ───────────────────────────────────────────────────────────

function showMenuScreen() {
  el.configScreen.style.display = 'none';
  el.menuScreen.style.display   = 'block';

  state.viewerName = getOrCreateViewerName();
  state.tokenSkin  = getStoredTokenSkin();

  populateTokenSkinImageSelect();

  if (el.menuPlayerNameInput) {
    el.menuPlayerNameInput.value = state.viewerName;
  }

  applyTokenSkinToInputs(state.tokenSkin);
  bindMenuEvents();
  updatePlayerHint();
  updateBackendStatus();
  void refreshPublicGames();
}

function bindMenuEvents() {
  if (el.configResetBtn) {
    el.configResetBtn.addEventListener('click', () => {
      clearConfig();
      showConfigScreen();
    });
  }

  if (el.savePlayerNameBtn) {
    el.savePlayerNameBtn.addEventListener('click', onSavePlayerName);
  }

  if (el.createPublicGameBtn) {
    el.createPublicGameBtn.addEventListener('click', () => { void onCreatePublicGame(); });
  }

  if (el.refreshPublicGamesBtn) {
    el.refreshPublicGamesBtn.addEventListener('click', () => { void refreshPublicGames(); });
  }

  if (el.playMatchBtn) {
    el.playMatchBtn.addEventListener('click', onPlayMatch);
  }

  if (el.publicGamesList) {
    el.publicGamesList.addEventListener('click', onPublicGameClick);
  }

  if (el.menuPlayerNameInput) {
    el.menuPlayerNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); onSavePlayerName(); }
    });
  }

  if (el.menuTokenSkinTypeSelect) {
    el.menuTokenSkinTypeSelect.addEventListener('change', () => {
      updateTokenSkinInputUi();
      persistTokenSkinFromInputs();
    });
  }

  if (el.menuTokenSkinValueInput) {
    el.menuTokenSkinValueInput.addEventListener('input', () => { persistTokenSkinFromInputs(); });
  }

  if (el.menuTokenSkinImageSelect) {
    el.menuTokenSkinImageSelect.addEventListener('change', () => {
      updateTokenSkinImagePreview(el.menuTokenSkinImageSelect.value);
      persistTokenSkinFromInputs();
    });
  }

  if (el.newPublicGameNameInput) {
    el.newPublicGameNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); void onCreatePublicGame(); }
    });
  }
}

// ── Badge stato backend ──────────────────────────────────────────────────────

function updateBackendStatus() {
  if (!el.backendStatusBadge || !el.backendStatusText) return;

  const base = getApiBase();
  const key  = getApiKey();

  if (base && key) {
    el.backendStatusBadge.className = 'config-status-badge ok';
    // Mostra solo l'hostname per chiarezza
    let host = base;
    try { host = new URL(base).hostname; } catch { /* noop */ }
    el.backendStatusText.textContent = host;
  } else {
    el.backendStatusBadge.className = 'config-status-badge warn';
    el.backendStatusText.textContent = 'Non configurato';
  }
}

// ── Azioni menu ──────────────────────────────────────────────────────────────

function onPlayMatch(event) {
  if (!persistViewerNameFromInput()) { event.preventDefault(); }
}

function onPublicGameClick(event) {
  const link = event.target.closest('a[href*="game.html?gameId="]');
  if (!link) return;
  if (!persistViewerNameFromInput()) { event.preventDefault(); }
}

function persistViewerNameFromInput() {
  try {
    const nextName = readViewerNameFromInput();
    saveViewerName(nextName);
    persistTokenSkinFromInputs();
    updatePlayerHint();
    return true;
  } catch (error) {
    showToast(error.message, 'error');
    return false;
  }
}

function onSavePlayerName() {
  try {
    const nextName = readViewerNameFromInput();
    saveViewerName(nextName);
    updatePlayerHint();
    showToast('Nome giocatore salvato.', 'success');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function onCreatePublicGame() {
  try {
    setBusy(true);

    const viewerName = readViewerNameFromInput();
    saveViewerName(viewerName);
    persistTokenSkinFromInputs();
    updatePlayerHint();

    const requestedGameName = String(el.newPublicGameNameInput?.value || '').trim();
    const gameName = requestedGameName || `Partita di ${viewerName}`;

    const createPayload = await apiRequest('/games', {
      method: 'POST',
      body: { name: gameName, createdBy: viewerName },
    });

    const createdGameId = createPayload?.game?.id;
    if (!createdGameId) throw new Error('Impossibile creare la lobby.');

    await apiRequest(`/games/${createdGameId}/players`, {
      method: 'POST',
      body: { name: viewerName },
    });

    window.location.href = `./game.html?gameId=${encodeURIComponent(createdGameId)}`;
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    setBusy(false);
  }
}

// ── API ──────────────────────────────────────────────────────────────────────

/**
 * Esegue una richiesta all'API del backend configurato.
 * Usa sempre getApiBase() e getApiKey() per supportare il cambio di Codespace
 * senza ricaricare la pagina.
 */
async function apiRequest(path, options = {}) {
  const base = getApiBase();
  const key  = getApiKey();

  if (!base) {
    throw new Error('Backend non configurato. Clicca "Cambia backend".');
  }

  const headers = {
    'X-API-Key': key,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
  };

  const response = await fetch(`${base}${path}`, {
    method:  options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text    = await response.text();
  const payload = parseJsonSafe(text);

  if (!response.ok) {
    throw new Error(payload.error || payload.message || `Errore API (${response.status})`);
  }

  return payload;
}

// ── Partite pubbliche ────────────────────────────────────────────────────────

async function refreshPublicGames({ skipBusy = false } = {}) {
  try {
    if (!skipBusy) setBusy(true);

    const payload = await apiRequest('/games', { method: 'GET' });
    const games   = Array.isArray(payload?.games) ? payload.games : [];

    const cleanupTasks = games
      .filter((game) => shouldDeleteStaleGameForMenu(game))
      .map(async (game) => {
        try { await apiRequest(`/games/${game.id}`, { method: 'DELETE' }); } catch { /* ignore */ }
      });

    if (cleanupTasks.length > 0) await Promise.all(cleanupTasks);

    const freshPayload = await apiRequest('/games', { method: 'GET' });
    const freshGames   = Array.isArray(freshPayload?.games) ? freshPayload.games : [];
    renderPublicGames(freshGames);
  } catch (error) {
    showToast(error.message, 'error');
    renderPublicGames([]);
  } finally {
    if (!skipBusy) setBusy(false);
  }
}

function renderPublicGames(games) {
  if (!el.publicGamesList) return;

  const availableGames = Array.isArray(games)
    ? games.filter((game) => {
        const status  = normalizeName(game?.status || 'active');
        const players = Array.isArray(game?.players) ? game.players : [];
        return status === 'active' && players.length === 1 && Boolean(game?.id);
      })
    : [];

  if (availableGames.length === 0) {
    el.publicGamesList.innerHTML =
      '<li class="list-group-item bg-transparent text-secondary border-secondary-subtle">Nessuna partita pubblica disponibile.</li>';
    return;
  }

  const ordered = [...availableGames].sort((l, r) =>
    new Date(r.updatedAt || r.createdAt || 0) - new Date(l.updatedAt || l.createdAt || 0)
  );

  el.publicGamesList.innerHTML = ordered
    .map((game) => {
      const players     = Array.isArray(game.players) ? game.players : [];
      const playersLabel = players.length
        ? players.map((p) => escapeHtml(p.name)).join(', ')
        : 'Nessun giocatore';

      return `
        <li class="list-group-item bg-transparent border-secondary-subtle">
          <div class="d-flex justify-content-between align-items-start gap-2 flex-wrap">
            <div>
              <div class="fw-semibold">${escapeHtml(game.name || 'Partita senza nome')}</div>
              <div class="small text-secondary">ID: ${escapeHtml(game.id || '-')}</div>
              <div class="small text-secondary">Giocatori (${players.length}/2): ${playersLabel}</div>
              <div class="small text-secondary">Stato: In attesa</div>
            </div>
            <div><a class="btn btn-accent btn-sm" href="./game.html?gameId=${encodeURIComponent(game.id)}">Entra</a></div>
          </div>
        </li>`;
    })
    .join('');
}

// ── Token skin ───────────────────────────────────────────────────────────────

function getStoredTokenSkin() {
  return normalizeTokenSkin(parseJsonSafe(safeStorageGet(STORAGE_KEYS.tokenSkin)));
}

function applyTokenSkinToInputs(skin) {
  const normalized = normalizeTokenSkin(skin);

  if (el.menuTokenSkinTypeSelect)  el.menuTokenSkinTypeSelect.value = normalized?.type || 'letter';
  if (el.menuTokenSkinValueInput)  el.menuTokenSkinValueInput.value = normalized.type === 'image' ? '' : String(normalized?.value || '');

  if (el.menuTokenSkinImageSelect) {
    if (normalized.type === 'image') {
      const nextUrl = TOKEN_SKIN_IMAGE_URLS.has(normalized.value)
        ? normalized.value
        : TOKEN_SKIN_IMAGES[0]?.url || '';
      el.menuTokenSkinImageSelect.value = nextUrl;
      updateTokenSkinImagePreview(nextUrl);
    } else {
      el.menuTokenSkinImageSelect.value = '';
      updateTokenSkinImagePreview('');
    }
  }

  updateTokenSkinInputUi();
}

function updateTokenSkinInputUi() {
  if (!el.menuTokenSkinTypeSelect) return;

  const type = normalizeName(el.menuTokenSkinTypeSelect.value || 'letter');

  if (type === 'image') {
    el.menuTokenSkinTextValueCol?.classList.add('d-none');
    el.menuTokenSkinImageCol?.classList.remove('d-none');

    if (el.menuTokenSkinImageSelect && !el.menuTokenSkinImageSelect.value) {
      const fallback = TOKEN_SKIN_IMAGES[0]?.url || '';
      if (fallback) el.menuTokenSkinImageSelect.value = fallback;
    }
    if (el.menuTokenSkinImageSelect) updateTokenSkinImagePreview(el.menuTokenSkinImageSelect.value);
    return;
  }

  el.menuTokenSkinTextValueCol?.classList.remove('d-none');
  el.menuTokenSkinImageCol?.classList.add('d-none');

  if (el.menuTokenSkinValueInput) {
    if (type === 'emoji') {
      el.menuTokenSkinValueInput.placeholder = 'Es: 😺';
      el.menuTokenSkinValueInput.maxLength   = 32;
    } else {
      el.menuTokenSkinValueInput.placeholder = 'Es: X';
      el.menuTokenSkinValueInput.maxLength   = 4;
    }
  }
}

function persistTokenSkinFromInputs() {
  if (!el.menuTokenSkinTypeSelect) return;

  const type  = normalizeName(el.menuTokenSkinTypeSelect.value || 'letter');
  const value = type === 'image'
    ? String(el.menuTokenSkinImageSelect?.value || '').trim()
    : String(el.menuTokenSkinValueInput?.value  || '').trim();

  const skin = normalizeTokenSkin({ type, value });
  state.tokenSkin = skin;

  try { safeStorageSet(STORAGE_KEYS.tokenSkin, JSON.stringify(skin)); } catch { /* ignore */ }
}

function normalizeTokenSkin(candidate) {
  const rawType = normalizeName(candidate?.type || 'letter');
  const type    = rawType === 'emoji' || rawType === 'image' || rawType === 'letter' ? rawType : 'letter';
  let   value   = String(candidate?.value || '').trim();

  if      (type === 'letter') value = value ? value.slice(0, 1)   : '';
  else if (type === 'emoji')  value = value ? value.slice(0, 16)  : '';
  else {
    value = value ? value.slice(0, 280) : '';
    if (value && !TOKEN_SKIN_IMAGE_URLS.has(value)) value = '';
  }

  return { type, value };
}

function populateTokenSkinImageSelect() {
  if (!el.menuTokenSkinImageSelect) return;
  el.menuTokenSkinImageSelect.innerHTML = TOKEN_SKIN_IMAGES
    .map((e) => `<option value="${escapeHtml(e.url)}">${escapeHtml(e.label)}</option>`)
    .join('');
}

function updateTokenSkinImagePreview(url) {
  if (!el.menuTokenSkinImagePreview) return;
  const nextUrl = String(url || '').trim();
  if (!nextUrl) {
    el.menuTokenSkinImagePreview.removeAttribute('src');
    el.menuTokenSkinImagePreview.classList.add('d-none');
  } else {
    el.menuTokenSkinImagePreview.src = nextUrl;
    el.menuTokenSkinImagePreview.classList.remove('d-none');
  }
}

// ── Nome giocatore ───────────────────────────────────────────────────────────

function readViewerNameFromInput() {
  const candidate = String(el.menuPlayerNameInput?.value || state.viewerName || '').trim();
  if (candidate.length < 2) throw new Error('Inserisci un nome giocatore di almeno 2 caratteri.');
  return candidate.slice(0, 24);
}

function saveViewerName(name) {
  state.viewerName = String(name || '').trim();
  safeStorageSet(STORAGE_KEYS.viewerName, state.viewerName);
  if (el.menuPlayerNameInput) el.menuPlayerNameInput.value = state.viewerName;
}

function getOrCreateViewerName() {
  const stored = safeStorageGet(STORAGE_KEYS.viewerName);
  if (stored && String(stored).trim().length > 0) return String(stored).trim();

  const suffix    = Math.random().toString(36).slice(2, 7).toUpperCase();
  const generated = `Giocatore-${suffix}`;
  safeStorageSet(STORAGE_KEYS.viewerName, generated);
  return generated;
}

function updatePlayerHint() {
  if (el.menuPlayerHint) el.menuPlayerHint.textContent = `Nome attuale: ${state.viewerName}`;
}

// ── UI helpers ───────────────────────────────────────────────────────────────

function setBusy(value) {
  state.busy = value;
  for (const btn of document.querySelectorAll('button[data-busy-lock="1"]')) {
    btn.disabled = value;
  }
}

function showToast(message, type = 'info') {
  clearTimeout(state.toastTimer);
  if (!el.toast) { window.alert(String(message || 'Errore sconosciuto')); return; }
  el.toast.className = `toast ${type}`;
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');
  state.toastTimer = window.setTimeout(() => { el.toast.classList.add('hidden'); }, 2800);
}

// ── Utils ────────────────────────────────────────────────────────────────────

function parseJsonSafe(raw) {
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

function safeStorageGet(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function safeStorageSet(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* ignore */ }
}

function normalizeName(value) {
  return String(value || '').trim().toLowerCase();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function shouldDeleteStaleGameForMenu(game) {
  if (!game?.id) return false;
  const status  = normalizeName(game.status || 'active');
  const players = Array.isArray(game.players) ? game.players : [];
  const ageMs   = getGameAgeMs(game);

  if (status !== 'active') return true;
  if (players.length === 0) return ageMs >= UNUSED_LOBBY_MAX_AGE_MS;
  return false;
}

function getGameAgeMs(game) {
  const updated = Date.parse(String(game?.updatedAt || ''));
  const created = Date.parse(String(game?.createdAt || ''));
  const ref     = Number.isFinite(updated) ? updated : Number.isFinite(created) ? created : Date.now();
  return Math.max(0, Date.now() - ref);
}
