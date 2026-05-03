// ── Config: backend URL e API key gestite da config.js ──────────────────────
// Importa getApiBase() e getApiKey() per leggere URL e chiave a runtime,
// così il cambio di Codespace non richiede di editare il codice.
import { getApiBase, getApiKey } from './config.js';

const STORAGE_KEYS = {
  viewerName: 'morris_viewer_name',
  tokenSkin:  'morris_token_skin',
  // 'morris_api_base' e 'morris_api_key' sono gestiti da config.js
};
const TURN_TIMEOUT_SECONDS = 45;
const TURN_TIMEOUT_MS = TURN_TIMEOUT_SECONDS * 1000;
const STALE_GAME_MAX_AGE_MS = 2 * 60 * 1000;
const UNUSED_LOBBY_MAX_AGE_MS = 5 * 60 * 1000;

const TOKENS = ['A', 'B'];

const POSITIONS = [
  { x: 10, y: 10 },
  { x: 50, y: 10 },
  { x: 90, y: 10 },
  { x: 10, y: 50 },
  { x: 50, y: 50 },
  { x: 90, y: 50 },
  { x: 10, y: 90 },
  { x: 50, y: 90 },
  { x: 90, y: 90 }
];

const ADJACENCY = {
  0: [1, 3, 4],
  1: [0, 2, 4],
  2: [1, 4, 5],
  3: [0, 4, 6],
  4: [0, 1, 2, 3, 5, 6, 7, 8],
  5: [2, 4, 8],
  6: [3, 4, 7],
  7: [4, 6, 8],
  8: [4, 5, 7]
};

const WINNING_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6]
];

const state = {
  viewerName: '',
  viewerTokenSkin: { type: 'letter', value: '' },
  lastAnnouncedSkinKey: '',
  tokenSvgIdCounter: 0,
  currentGameId: null,
  currentPlayerId: null,
  currentGame: null,
  selectedFrom: null,
  pollingTimer: null,
  clockTimer: null,
  toastTimer: null,
  victoryTimer: null,
  warningSoundPlayer: null,
  warningSoundLoadPromise: null,
  lastPollingError: 0,
  lastCelebratedWinKey: '',
  lastWarningSoundKey: '',
  timeoutResolveKey: '',
  lineResolveKey: '',
  rematchFlowActive: false,
  lastRematchPromptKey: '',
  lastRematchToastKey: '',
  lastRematchResetKey: '',
  lastOpponentLeftPromptKey: '',
  lastRoundToken: '',
  lastFirstPlayerAssignRoundKey: '',
  lastSnapshotMeta: null,
  leavingMatch: false,
  finishingGame: false,
  busy: false
};

// last rendered board snapshot for detecting moves
state.lastRenderedBoard = null;

// prevent mid-animation rerenders/input that can cause duplicate tokens
state.boardAnimating = false;

// track last chat move key to avoid unnecessary re-renders
state.chatLastMoveKey = '';
state.pendingChats = [];

const el = {
  menuScreen: document.querySelector('#menuScreen'),
  gameScreen: document.querySelector('#gameScreen'),
  playMatchBtn: document.querySelector('#playMatchBtn'),
  menuPlayerHint: document.querySelector('#menuPlayerHint'),

  selectedGameTitle: document.querySelector('#selectedGameTitle'),
  selectedGameMeta: document.querySelector('#selectedGameMeta'),
  phaseBadge: document.querySelector('#phaseBadge'),
  turnBadge: document.querySelector('#turnBadge'),
  timerBadge: document.querySelector('#timerBadge'),
  scoreBadge: document.querySelector('#scoreBadge'),
  boardHint: document.querySelector('#boardHint'),
  boardStage: document.querySelector('.board-stage'),
  nodesLayer: document.querySelector('#nodesLayer'),

  currentPlayerHint: document.querySelector('#currentPlayerHint'),
  rematchBtn: document.querySelector('#rematchBtn'),
  leaveMatchBtn: document.querySelector('#leaveMatchBtn'),
  playersList: document.querySelector('#playersList'),
  movesList: document.querySelector('#movesList'),
  chatContainer: document.querySelector('#chatContainer'),
  chatList: document.querySelector('#chatList'),
  chatForm: document.querySelector('#chatForm'),
  chatInput: document.querySelector('#chatInput'),

  victoryFx: document.querySelector('#victoryFx'),
  victoryBanner: document.querySelector('#victoryBanner'),
  confettiLayer: document.querySelector('#confettiLayer'),

  toast: document.querySelector('#toast')
};

boot();

function boot() {
  try {
    initialize();
  } catch (error) {
    console.error('Failed to initialize frontend', error);
    showToast(`Errore iniziale: ${error?.message || 'impossibile avviare il frontend'}`, 'error');
  }
}

function initialize() {
  state.viewerName = getOrCreateViewerName();
  state.viewerTokenSkin = getStoredTokenSkin();
  if (el.menuPlayerHint) {
    el.menuPlayerHint.textContent = `Nickname automatico: ${state.viewerName}`;
  }

  bindEvents();

  if (isGameOnlyPage()) {
    showGameScreen();
    renderArena(emptySnapshot(Date.now()));
    void startGameEntryFlow();
  } else {
    showMenuScreen();
    if (el.gameScreen) {
      renderArena(emptySnapshot(Date.now()));
    }
  }

  window.addEventListener('beforeunload', () => {
    stopPolling();
    stopTurnClock();
  });
}

async function startGameEntryFlow() {
  const requestedGameId = getRequestedGameId();

  if (requestedGameId) {
    const joinedRequestedGame = await tryJoinRequestedGame(requestedGameId);
    if (joinedRequestedGame) {
      return;
    }

    showToast('Partita richiesta non disponibile. Avvio matchmaking automatico...', 'error');
  }

  await startQuickMatch();
}

function bindEvents() {
  if (el.playMatchBtn && el.playMatchBtn.tagName === 'BUTTON') {
    el.playMatchBtn.addEventListener('click', startQuickMatch);
  }

  if (el.leaveMatchBtn) {
    el.leaveMatchBtn.addEventListener('click', leaveCurrentMatch);
  }

  if (el.rematchBtn) {
    el.rematchBtn.addEventListener('click', onRematchClick);
  }

  if (el.nodesLayer) {
    el.nodesLayer.addEventListener('click', onBoardClick);
  }

  if (el.chatForm) {
    el.chatForm.addEventListener('submit', onChatSubmit);
    if (el.chatInput) {
      el.chatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          el.chatForm.requestSubmit();
        }
      });
      // update counter
      const counter = document.querySelector('#chatCounter');
      el.chatInput.addEventListener('input', () => {
        if (counter) {
          const len = String(el.chatInput.value || '').length;
          counter.textContent = `${len}/300`;
        }
      });
    }
  }

  // delegate retry click inside chatList
  if (el.chatList) {
    el.chatList.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.chat-retry');
      if (!btn) return;
      const tempId = btn.getAttribute('data-tempid');
      if (tempId) retrySendChat(tempId);
    });
  }
}

async function onChatSubmit(evt) {
  try {
    evt.preventDefault();
    if (!el.chatInput) return;
    const raw = String(el.chatInput.value || '');
    const message = raw.trim();
    if (!message) return;
    // optimistic UI: create pending message
    const tempId = `temp:${Date.now().toString(36)}:${Math.random().toString(36).slice(2,7)}`;
    const snapshot = buildSnapshot(Date.now());
    let viewer = getViewerPlayer(snapshot.players) || { id: state.currentPlayerId, name: state.viewerName };
    const pending = {
      tempId,
      playerId: viewer?.id || null,
      data: { action: 'chat', message, byPlayerName: viewer?.name || state.viewerName, sentAt: new Date().toISOString() },
      status: 'pending'
    };

    state.pendingChats.push(pending);
    renderChat(buildSnapshot(Date.now()));

    // clear input immediately for responsiveness
    el.chatInput.value = '';
    const counter = document.querySelector('#chatCounter');
    if (counter) counter.textContent = `0/300`;
    el.chatInput.focus();

    // send to server (async)
    try {
      await sendChatMessage(message, tempId);
      // on success, pending entry removed inside sendChatMessage
    } catch (err) {
      // mark as failed
      const idx = state.pendingChats.findIndex((c) => c.tempId === tempId);
      if (idx !== -1) {
        state.pendingChats[idx].status = 'failed';
        renderChat(buildSnapshot(Date.now()));
      }
    }
  } catch (error) {
    showToast(error?.message || 'Errore invio messaggio', 'error');
  }
}

async function sendChatMessage(message, tempId = null) {
  if (!state.currentGameId) {
    showToast('Nessuna partita attiva.', 'error');
    throw new Error('Nessuna partita attiva.');
  }

  try {
    setBusy(true);
    const snapshot = buildSnapshot(Date.now());
    let viewer = getViewerPlayer(snapshot.players);
    if (!viewer) {
      viewer = await resolveCurrentPlayer(state.currentGameId, snapshot.players);
    }

    if (!viewer) {
      throw new Error('Impossibile identificare il giocatore corrente.');
    }

    await postControlMove(viewer.id, {
      action: 'chat',
      message,
      byPlayerName: viewer.name,
      sentAt: new Date().toISOString()
    });

    // Remove pending by tempId if present
    if (tempId) {
      const idx = state.pendingChats.findIndex((c) => c.tempId === tempId);
      if (idx !== -1) {
        state.pendingChats.splice(idx, 1);
      }
    }

    // Load silently to pick up server move
    await loadCurrentGame({ silent: true });
  } catch (error) {
    throw error;
  } finally {
    setBusy(false);
  }
}

async function retrySendChat(tempId) {
  const pending = state.pendingChats.find((c) => c.tempId === tempId);
  if (!pending) return;
  pending.status = 'pending';
  renderChat(buildSnapshot(Date.now()));

  try {
    await sendChatMessage(pending.data.message, tempId);
  } catch (err) {
    const idx = state.pendingChats.findIndex((c) => c.tempId === tempId);
    if (idx !== -1) state.pendingChats[idx].status = 'failed';
    renderChat(buildSnapshot(Date.now()));
  }
}

function getOrCreateViewerName() {
  const stored = safeStorageGet(STORAGE_KEYS.viewerName);
  if (stored && String(stored).trim().length > 0) {
    return String(stored).trim();
  }

  const suffix = Math.random().toString(36).slice(2, 7).toUpperCase();
  const generated = `Giocatore-${suffix}`;
  safeStorageSet(STORAGE_KEYS.viewerName, generated);
  return generated;
}

function getStoredTokenSkin() {
  const raw = safeStorageGet(STORAGE_KEYS.tokenSkin);
  const parsed = parseJsonSafe(raw);
  return normalizeTokenSkin(parsed);
}

function normalizeTokenSkin(candidate) {
  const rawType = normalizeName(candidate?.skinType || candidate?.type || candidate?.kind || 'letter');
  const type = rawType === 'emoji' || rawType === 'image' || rawType === 'letter' ? rawType : 'letter';
  let value = String(candidate?.skinValue || candidate?.value || '').trim();

  if (type === 'letter') {
    value = value ? value.slice(0, 1) : '';
  } else if (type === 'emoji') {
    value = value ? value.slice(0, 16) : '';
  } else {
    value = sanitizeImageHref(value);
  }

  return { type, value };
}

function sanitizeImageHref(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) {
    return '';
  }

  const lower = trimmed.toLowerCase();
  const isHttp = lower.startsWith('http://') || lower.startsWith('https://');

  if (isHttp) {
    return trimmed.slice(0, 280);
  }

  // Allow site-relative or path-relative URLs, but block other schemes.
  if (trimmed.startsWith('//')) {
    return '';
  }

  const isPathRelative = trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../');
  if (isPathRelative) {
    return trimmed.slice(0, 280);
  }

  // Plain relative paths like "img/skin.png" (no scheme).
  if (trimmed.includes(':')) {
    return '';
  }

  return trimmed.slice(0, 280);
}

function isMeaningfulTokenSkin(skin) {
  if (!skin) {
    return false;
  }

  const normalized = normalizeTokenSkin(skin);
  return Boolean(normalized.value);
}

function nextTokenSvgUid() {
  state.tokenSvgIdCounter = Number(state.tokenSvgIdCounter || 0) + 1;
  return state.tokenSvgIdCounter;
}

function renderTokenSvgMarkup(playerIndex, skin) {
  const fallback = TOKENS[playerIndex] || '';
  const normalized = skin ? normalizeTokenSkin(skin) : { type: 'letter', value: '' };

  if (normalized.type === 'image' && normalized.value) {
    const uid = nextTokenSvgUid();
    const clipId = `token-clip-${uid}`;
    const href = escapeHtml(normalized.value);

    return `
      <svg class="moving-token-svg" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <defs>
          <clipPath id="${clipId}">
            <polygon points="50,0 100,36 82,100 18,100 0,36"></polygon>
          </clipPath>
        </defs>
        <polygon class="moving-token-shape moving-token-base" points="50,0 100,36 82,100 18,100 0,36"></polygon>
        <image class="moving-token-image" href="${href}" x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"></image>
        <polygon class="moving-token-shape is-image" points="50,0 100,36 82,100 18,100 0,36"></polygon>
      </svg>
    `;
  }

  const label =
    (normalized.type === 'emoji' || normalized.type === 'letter') && normalized.value
      ? normalized.value
      : fallback;

  return `
    <svg class="moving-token-svg" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <polygon class="moving-token-shape" points="50,0 100,36 82,100 18,100 0,36"></polygon>
      <text class="moving-token-letter" x="50" y="58" text-anchor="middle" dominant-baseline="middle">${escapeHtml(
        label
      )}</text>
    </svg>
  `;
}

function getLatestTokenSkinsByPlayerId(moves) {
  const result = new Map();
  if (!Array.isArray(moves)) {
    return result;
  }

  for (const move of moves) {
    const action = normalizeName(move?.data?.action || move?.data?.type || '');
    if (action !== 'skin') {
      continue;
    }

    const playerId = String(move?.playerId || '').trim();
    if (!playerId) {
      continue;
    }

    const skin = normalizeTokenSkin(move?.data);
    if (isMeaningfulTokenSkin(skin)) {
      result.set(playerId, skin);
    }
  }

  return result;
}

function resolveTokenSkinForOwnerIndex(snapshot, ownerIndex, skinByPlayerId) {
  const players = Array.isArray(snapshot?.players) ? snapshot.players : [];
  const ownerPlayerId = players[ownerIndex]?.id;
  const fromMoves = ownerPlayerId ? skinByPlayerId.get(String(ownerPlayerId)) : null;
  if (fromMoves) {
    return fromMoves;
  }

  const viewerIndex = getViewerPlayerIndex(players);
  if (viewerIndex === ownerIndex) {
    return state.viewerTokenSkin;
  }

  return null;
}

async function maybeAnnounceViewerSkin() {
  try {
    if (!state.currentGameId || !state.currentPlayerId || !state.currentGame) {
      return;
    }

    const skin = normalizeTokenSkin(state.viewerTokenSkin);
    if (!isMeaningfulTokenSkin(skin)) {
      return;
    }

    const announceKey = `${state.currentGameId}:${state.currentPlayerId}:${skin.type}:${skin.value}`;
    if (state.lastAnnouncedSkinKey === announceKey) {
      return;
    }

    const moves = Array.isArray(state.currentGame?.moves) ? state.currentGame.moves : [];
    const alreadyPosted = moves.some((move) => {
      if (String(move?.playerId || '') !== String(state.currentPlayerId || '')) {
        return false;
      }

      const action = normalizeName(move?.data?.action || move?.data?.type || '');
      if (action !== 'skin') {
        return false;
      }

      const existing = normalizeTokenSkin(move?.data);
      return existing.type === skin.type && existing.value === skin.value;
    });

    if (alreadyPosted) {
      state.lastAnnouncedSkinKey = announceKey;
      return;
    }

    await postControlMove(state.currentPlayerId, {
      action: 'skin',
      skinType: skin.type,
      skinValue: skin.value,
      updatedAt: new Date().toISOString()
    });

    state.lastAnnouncedSkinKey = announceKey;
  } catch {
    // Skin is cosmetic: ignore errors.
  }
}

function showMenuScreen() {
  if (el.menuScreen) {
    el.menuScreen.classList.remove('d-none');
  }

  if (el.gameScreen) {
    el.gameScreen.classList.add('d-none');
  }
}

function showGameScreen() {
  if (el.menuScreen) {
    el.menuScreen.classList.add('d-none');
  }

  if (el.gameScreen) {
    el.gameScreen.classList.remove('d-none');
  }
}

async function startQuickMatch() {
  try {
    setBusy(true);
    showToast('Matchmaking... searching for a lobby...', 'info');

    // Step 1: Load public games
    const gamesResponse = await apiRequest('/games', { method: 'GET' });
    const allGames = Array.isArray(gamesResponse.games) ? gamesResponse.games : [];

    // Step 2: Best-effort cleanup for stale matches so they do not pollute auto-join.
    const cleanupTasks = allGames
      .filter((game) => shouldDeleteStaleGameForMatchmaking(game))
      .map(async (game) => {
        try {
          await apiRequest(`/games/${game.id}`, { method: 'DELETE' });
        } catch {
          // Ignore cleanup errors: matchmaking should continue.
        }
      });

    if (cleanupTasks.length > 0) {
      await Promise.all(cleanupTasks);
    }

    const freshGamesResponse = await apiRequest('/games', { method: 'GET' });
    const gamesAfterCleanup = Array.isArray(freshGamesResponse.games) ? freshGamesResponse.games : [];

    // Step 3: Consider only not-yet-played lobbies where one opponent is waiting.
    const waitingLobbies = gamesAfterCleanup.filter((game) => {
      const status = normalizeName(game?.status || 'active');
      const players = Array.isArray(game?.players) ? game.players : [];

      return status === 'active' && players.length === 1 && Boolean(game?.id);
    });

    waitingLobbies.sort((left, right) => {
      return new Date(right.updatedAt || right.createdAt || 0) - new Date(left.updatedAt || left.createdAt || 0);
    });

    let game = null;
    let player = null;
    let waitingForOpponent = false;

    // Step 4: Try to join the first available waiting lobby.
    for (const lobby of waitingLobbies) {
      const lobbyPlayers = Array.isArray(lobby?.players) ? lobby.players : [];
      const existingViewerPlayer = lobbyPlayers.find(
        (player) => normalizeName(player?.name) === normalizeName(state.viewerName)
      );

      if (existingViewerPlayer) {
        player = existingViewerPlayer;
        const getGameResponse = await apiRequest(`/games/${lobby.id}`, { method: 'GET' });
        game = getGameResponse?.game || lobby;
        waitingForOpponent = true;
        break;
      }

      // If this lobby has leftover match history, reset it before joining so the next game starts clean.
      if (lobbyPlayers.length === 1 && lobbyNeedsResetForNewOpponent(lobby)) {
        try {
          await prepareLobbyForNewOpponent(lobby.id, lobbyPlayers[0], lobby);
        } catch {
          // Best effort: still try to join.
        }
      }

      try {
        const addPlayerResponse = await apiRequest(`/games/${lobby.id}/players`, {
          method: 'POST',
          body: { name: state.viewerName }
        });

        player = addPlayerResponse?.player || null;
        const getGameResponse = await apiRequest(`/games/${lobby.id}`, { method: 'GET' });
        game = getGameResponse?.game || null;

        if (player && game) {
          break;
        }
      } catch {
        // Lobby may have filled up in the meantime; continue with the next one.
      }
    }

    if (!player || !game) {
      const createResponse = await apiRequest('/games', {
        method: 'POST',
        body: {
          name: `Game ${Date.now().toString().slice(-6)}`
        }
      });

      const createdGame = createResponse?.game || null;
      if (!createdGame?.id) {
        throw new Error('Impossibile creare la lobby di matchmaking.');
      }

      const addPlayerResponse = await apiRequest(`/games/${createdGame.id}/players`, {
        method: 'POST',
        body: { name: state.viewerName }
      });

      player = addPlayerResponse?.player || null;
      const getCreatedGameResponse = await apiRequest(`/games/${createdGame.id}`, { method: 'GET' });
      game = getCreatedGameResponse?.game || null;
      waitingForOpponent = true;
    }

    state.currentGameId = game.id;
    state.currentPlayerId = player.id;
    state.currentGame = game;
    state.selectedFrom = null;
    state.timeoutResolveKey = '';
    state.lineResolveKey = '';
    state.lastCelebratedWinKey = '';
    state.lastRematchPromptKey = '';
    state.lastRematchToastKey = '';
    state.lastRematchResetKey = '';
    state.lastOpponentLeftPromptKey = '';
    state.lastRoundToken = '';
    state.lastFirstPlayerAssignRoundKey = '';
    state.lastSnapshotMeta = null;

    showGameScreen();
    await loadCurrentGame({ silent: false });
    await maybeAnnounceViewerSkin();
    startPolling();
    startTurnClock();

    if (waitingForOpponent) {
      showToast('Matchmaking... waiting for an opponent...', 'success');
    } else {
      showToast('Joined an existing lobby. Match is ready!', 'success');
    }
  } catch (error) {
    showToast(error.message, 'error');
    if (!isGameOnlyPage()) {
      showMenuScreen();
    }
  } finally {
    setBusy(false);
  }
}

async function onRematchClick() {
  if (state.rematchFlowActive || !state.currentGameId) {
    return;
  }

  const snapshot = buildSnapshot(Date.now());
  const viewerIndex = getViewerPlayerIndex(snapshot.players);

  if (!snapshot.isFinished || snapshot.players.length !== 2 || viewerIndex === -1) {
    showToast('La rivincita e disponibile solo a partita conclusa.', 'error');
    return;
  }

  if (snapshot.finishedReason === 'disconnect') {
    showToast('Rivincita non disponibile: partita chiusa per disconnessione.', 'error');
    return;
  }

  try {
    setBusy(true);
    await handleFinishedGameRematchFlow(state.currentGameId, state.currentGame, {
      exitOnError: false
    });
  } finally {
    setBusy(false);
  }
}

function createRematchRequestId() {
  const nonce = Math.random().toString(36).slice(2, 9);
  return `${Date.now()}-${nonce}`;
}

function extractRematchState(snapshot) {
  const players = Array.isArray(snapshot?.players) ? snapshot.players : [];
  const moves = Array.isArray(state.currentGame?.moves) ? state.currentGame.moves : [];
  const startIndex = Math.max(0, Number(snapshot?.roundStartMoveIndex || 0));
  const roundMoves = moves.slice(startIndex);

  let request = null;
  let response = null;
  let reset = null;
  let lobby = null;

  for (const move of roundMoves) {
    const normalized = normalizeMoveData(move.data);
    if (!normalized) {
      continue;
    }

    if (normalized.kind === 'rematch-request') {
      request = {
        ...normalized,
        timestamp: move.timestamp || normalized.requestedAt || ''
      };
      response = null;
      reset = null;
      continue;
    }

    if (!request || normalized.requestId !== request.requestId) {
      continue;
    }

    if (normalized.kind === 'rematch-response') {
      response = {
        ...normalized,
        timestamp: move.timestamp || normalized.respondedAt || ''
      };
      continue;
    }

    if (normalized.kind === 'rematch-lobby') {
      lobby = {
        ...normalized,
        timestamp: move.timestamp || normalized.createdAt || ''
      };
      continue;
    }

    if (normalized.kind === 'rematch-reset') {
      reset = {
        ...normalized,
        timestamp: move.timestamp || normalized.startedAt || ''
      };
    }
  }

  const viewerPlayer = getViewerPlayer(players);
  if (!request) {
    return {
      status: 'none',
      role: 'viewer',
      request: null,
      response: null,
      reset: null,
      lobby: null,
      newGameId: '',
      requestId: '',
      requiresResponse: false,
      waitingForResponse: false,
      hasReset: false,
      hasLobby: false,
      viewerPlayer
    };
  }

  const viewerIsRequester = Boolean(
    viewerPlayer &&
      (
        request.byPlayerId === viewerPlayer.id ||
        normalizeName(request.byPlayerName || '') === normalizeName(viewerPlayer.name)
      )
  );

  const role = viewerPlayer ? (viewerIsRequester ? 'requester' : 'responder') : 'viewer';
  const status = lobby ? 'lobby' : response ? (response.accepted ? 'accepted' : 'declined') : 'pending';

  return {
    status,
    role,
    request,
    response,
    reset,
    lobby,
    newGameId: lobby?.newGameId || '',
    requestId: request.requestId,
    requiresResponse: status === 'pending' && role === 'responder',
    waitingForResponse: status === 'pending' && role === 'requester',
    hasReset: Boolean(reset),
    hasLobby: Boolean(lobby),
    viewerPlayer
  };
}

async function postControlMove(playerId, data) {
  await postControlMoveToGame(state.currentGameId, playerId, data);
}

async function postControlMoveToGame(gameId, playerId, data) {
  await apiRequest(`/games/${gameId}/moves`, {
    method: 'POST',
    body: {
      playerId,
      data
    }
  });
}

async function ensureRoundFirstPlayerAssignment(snapshot) {
  if (!state.currentGameId || !state.currentGame) {
    return false;
  }

  if (!snapshot || snapshot.players.length !== 2 || snapshot.isFinished) {
    return false;
  }

  if (snapshot.validMoves.length > 0) {
    return false;
  }

  const roundKey = `${state.currentGameId}:${snapshot.roundStartMoveIndex || 0}`;

  if (snapshot.roundFirstPlayerAssigned) {
    state.lastFirstPlayerAssignRoundKey = roundKey;
    return false;
  }

  if (state.lastFirstPlayerAssignRoundKey === roundKey) {
    return false;
  }

  const viewerPlayer = getViewerPlayer(snapshot.players);
  if (!viewerPlayer) {
    return false;
  }

  // Use deterministic selection based on roundKey to ensure both clients agree
  const seed = String(roundKey || 'round-seed');
  let hash = 0;

  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }

  const randomIndex = hash % snapshot.players.length;
  const firstPlayer = snapshot.players[randomIndex] || snapshot.players[0] || null;

  if (!firstPlayer) {
    return false;
  }

  await postControlMove(viewerPlayer.id, {
    action: 'first-turn',
    roundToken: roundKey,
    firstPlayerId: firstPlayer.id,
    assignedAt: new Date().toISOString()
  });

  state.lastFirstPlayerAssignRoundKey = roundKey;
  return true;
}


async function createRematchRequest(viewerPlayer) {
  const requestId = createRematchRequestId();

  await postControlMove(viewerPlayer.id, {
    action: 'rematch-request',
    requestId,
    byPlayerId: viewerPlayer.id,
    byPlayerName: viewerPlayer.name,
    requestedAt: new Date().toISOString()
  });

  await loadCurrentGame({ silent: false });

  state.lastRematchToastKey = `pending:${requestId}`;
  showToast('Richiesta di rivincita inviata. Attendo risposta...', 'info');
  return requestId;
}

async function createRematchReset(snapshot, requestId, actorPlayerId) {
  const resetKey = `${state.currentGameId}:${requestId}`;
  if (state.lastRematchResetKey === resetKey) {
    return false;
  }

  if (hasRoundResetForRequest(snapshot, requestId)) {
    state.lastRematchResetKey = resetKey;
    return false;
  }

  const players = Array.isArray(snapshot?.players) ? snapshot.players : [];
  const firstPlayer = pickDeterministicRematchFirstPlayer(players, requestId);

  if (!firstPlayer) {
    throw new Error('Impossibile avviare la rivincita: giocatori non trovati.');
  }

  state.lastRematchResetKey = resetKey;

  try {
    await postControlMove(actorPlayerId, {
      action: 'rematch-reset',
      requestId,
      firstPlayerId: firstPlayer.id,
      startedAt: new Date().toISOString()
    });
    return true;
  } catch (error) {
    state.lastRematchResetKey = '';
    throw error;
  }
}

async function createRematchLobby(snapshot, requestId, actorPlayer) {
  const sourceGameId = state.currentGameId;
  const sourcePlayers = Array.isArray(snapshot?.players) ? snapshot.players : [];
  if (!sourceGameId || sourcePlayers.length !== 2 || !actorPlayer) {
    throw new Error('Impossibile avviare la nuova rivincita.');
  }

  const winner = snapshot.winnerIndex !== null ? sourcePlayers[snapshot.winnerIndex] || null : null;
  if (!winner) {
    throw new Error('Impossibile calcolare il punteggio della rivincita.');
  }

  const nextScoreEntries = incrementMatchScoreEntries(snapshot.matchScore, winner.name, sourcePlayers);
  const scoreLabel = nextScoreEntries.map((entry) => String(entry.wins || 0)).join('-');

  const rematchName = String(state.currentGame?.name || snapshot?.name || '').trim();

  const createResponse = await apiRequest('/games', {
    method: 'POST',
    body: {
      name: rematchName || `Rivincita ${scoreLabel}`
    }
  });

  const rematchGameId = createResponse?.game?.id;
  if (!rematchGameId) {
    throw new Error('Impossibile creare la nuova lobby di rivincita.');
  }

  for (const player of sourcePlayers) {
    await apiRequest(`/games/${rematchGameId}/players`, {
      method: 'POST',
      body: {
        name: player.name
      }
    });
  }

  const rematchGameResponse = await apiRequest(`/games/${rematchGameId}`, { method: 'GET' });
  const rematchGame = rematchGameResponse?.game || null;
  const rematchCreator = Array.isArray(rematchGame?.players)
    ? rematchGame.players.find((player) => normalizeName(player.name) === normalizeName(actorPlayer.name)) || null
    : null;

  if (!rematchCreator) {
    throw new Error('Impossibile trovare il giocatore nella nuova lobby.');
  }

  await postControlMoveToGame(rematchGameId, rematchCreator.id, {
    action: 'match-score',
    requestId,
    previousGameId: sourceGameId,
    scores: nextScoreEntries,
    createdAt: new Date().toISOString()
  });

  await postControlMoveToGame(sourceGameId, actorPlayer.id, {
    action: 'rematch-lobby',
    requestId,
    previousGameId: sourceGameId,
    newGameId: rematchGameId,
    scores: nextScoreEntries,
    createdAt: new Date().toISOString()
  });

  return {
    rematchGameId,
    scoreLabel
  };
}

function pickDeterministicRematchFirstPlayer(players, requestId) {
  if (!Array.isArray(players) || players.length === 0) {
    return null;
  }

  // Always return the first player to avoid issues with deterministic hashing
  return players[0] || null;
}

function hasRoundResetForRequest(snapshot, requestId) {
  if (!requestId) {
    return false;
  }

  const moves = Array.isArray(state.currentGame?.moves) ? state.currentGame.moves : [];
  const startIndex = Math.max(0, Number(snapshot?.roundStartMoveIndex || 0));

  for (let index = startIndex; index < moves.length; index += 1) {
    const normalized = normalizeMoveData(moves[index].data);
    if (!normalized || normalized.kind !== 'rematch-reset') {
      continue;
    }

    if (normalized.requestId === requestId) {
      return true;
    }
  }

  return false;
}

async function respondToRematch(snapshot, rematchState, viewerPlayer, accepted) {
  await postControlMove(viewerPlayer.id, {
    action: 'rematch-response',
    requestId: rematchState.requestId,
    accepted,
    byPlayerId: viewerPlayer.id,
    byPlayerName: viewerPlayer.name,
    respondedAt: new Date().toISOString()
  });

  if (!accepted) {
    showToast('Rivincita rifiutata. Torno al menu.', 'info');
    await exitToMenuAfterRematch();
    return;
  }

  const { rematchGameId, scoreLabel } = await createRematchLobby(snapshot, rematchState.requestId, viewerPlayer);
  await tryJoinRequestedGame(rematchGameId, {
    successMessage: `Nuova rivincita pronta. Serie ${scoreLabel.replace('-', ' - ')}.`
  });
}

async function tryJoinRequestedGame(gameId, options = {}) {
  const successMessage = String(options.successMessage || '').trim();

  try {
    setBusy(true);

    const payload = await apiRequest(`/games/${gameId}`, { method: 'GET' });
    const game = payload?.game;
    if (!game) {
      throw new Error('Partita non trovata.');
    }

    const status = normalizeName(game.status || 'active');
    if (status !== 'active') {
      if (status === 'finished') {
        return await handleFinishedGameRematchFlow(gameId, game, { exitOnError: true });
      }

      throw new Error('La partita selezionata non e attiva.');
    }

    const players = Array.isArray(game.players) ? game.players : [];
    const moves = Array.isArray(game.moves) ? game.moves : [];
    const viewerPlayer = players.find(
      (player) => normalizeName(player.name) === normalizeName(state.viewerName)
    );
    if (viewerPlayer) {
      const alreadyInsideMessage =
        players.length < 2
          ? 'Sei gia in questa lobby. In attesa di un avversario...'
          : 'Sei gia in questa partita.';

      await attachToRequestedGame(
        gameId,
        game,
        viewerPlayer.id,
        successMessage || alreadyInsideMessage
      );
      return true;
    }

    if (players.length >= 2) {
      throw new Error('La partita selezionata e piena.');
    }

    // A 1-player lobby can be reused even if it contains old moves.
    // If it still has leftover history, reset it before joining.
    if (players.length === 1) {
      if (lobbyNeedsResetForNewOpponent(game)) {
        try {
          await prepareLobbyForNewOpponent(gameId, players[0], game);
        } catch {
          // Best effort.
        }
      }
    } else if (moves.length > 0) {
      throw new Error('La partita selezionata e gia iniziata.');
    }

    const joinPayload = await apiRequest(`/games/${gameId}/players`, {
      method: 'POST',
      body: { name: state.viewerName }
    });

    await attachToRequestedGame(
      gameId,
      game,
      joinPayload?.player?.id || null,
      successMessage || 'Sei entrato nella partita selezionata.'
    );
    return true;
  } catch (error) {
    showToast(error.message, 'error');
    return false;
  } finally {
    setBusy(false);
  }
}

async function attachToRequestedGame(gameId, game, playerId, successMessage) {
  state.currentGameId = gameId;
  state.currentPlayerId = playerId || null;
  state.currentGame = game;
  state.selectedFrom = null;
  state.timeoutResolveKey = '';
  state.lineResolveKey = '';
  state.lastCelebratedWinKey = '';
  state.lastRematchPromptKey = '';
  state.lastRematchToastKey = '';
  state.lastRematchResetKey = '';
  state.lastOpponentLeftPromptKey = '';
  state.lastRoundToken = '';
  state.lastFirstPlayerAssignRoundKey = '';

  showGameScreen();
  await loadCurrentGame({ silent: false });
  await maybeAnnounceViewerSkin();
  startPolling();
  startTurnClock();

  if (successMessage) {
    showToast(successMessage, 'success');
  }
}

async function handleFinishedGameRematchFlow(gameId, game, options = {}) {
  const { exitOnError = false } = options;

  if (state.rematchFlowActive) {
    return true;
  }

  state.rematchFlowActive = true;

  try {
    if (!state.currentGame || state.currentGame.id !== gameId) {
      state.currentGameId = gameId;
      state.currentGame = game || null;
    }

    const snapshot = buildSnapshot(Date.now());
    const viewer = getViewerPlayer(snapshot.players);

    if (!snapshot.isFinished || snapshot.players.length !== 2 || !viewer) {
      throw new Error('Non fai parte della partita terminata selezionata.');
    }

    if (snapshot.finishedReason === 'disconnect') {
      throw new Error('Rivincita non consentita dopo una disconnessione.');
    }

    const rematchState = extractRematchState(snapshot);

    if (rematchState.status === 'none' || rematchState.status === 'declined') {
      await createRematchRequest(viewer);
      return true;
    }

    return await processRematchState(snapshot, { passive: false });
  } catch (error) {
    showToast(error.message, 'error');

    if (exitOnError) {
      await exitToMenuAfterRematch();
      return true;
    }

    return false;
  } finally {
    state.rematchFlowActive = false;
  }
}

async function processRematchState(snapshot, options = {}) {
  const { passive = false } = options;
  const rematchState = extractRematchState(snapshot);

  if (rematchState.status === 'none') {
    if (!passive) {
      showToast('Rivincita non disponibile.', 'error');
    }
    return false;
  }

  if (rematchState.status === 'accepted') {
    // The responder has accepted and is responsible for creating the lobby.
    if (rematchState.role === 'responder' && !rematchState.hasLobby) {
      await createRematchLobby(snapshot, rematchState.requestId, rematchState.viewerPlayer);
      // After creation, the next poll will pick up the 'lobby' state.
      return true;
    }

    // The requester is waiting for the lobby to be created.
    if (rematchState.role === 'requester') {
      const key = `accepted:${rematchState.requestId}`;
      if (state.lastRematchToastKey !== key) {
        state.lastRematchToastKey = key;
        const responderName = rematchState.response?.byPlayerName || 'L avversario';
        showToast(`${responderName} ha accettato. Creo la nuova lobby...`, 'info');
      }
    }
    return true;
  }

  if (rematchState.status === 'lobby' && rematchState.newGameId) {
    if (state.rematchFlowActive) {
      return true;
    }

    state.rematchFlowActive = true;
    try {
      const scoreLabel = formatMatchScoreLabel(rematchState.lobby?.scores || []);
      const joined = await tryJoinRequestedGame(rematchState.newGameId, {
        successMessage: `Nuova rivincita pronta. ${scoreLabel.replace(/^Serie:\s*/i, 'Serie ')}.`
      });

      if (!joined) {
        return true;
      }
    } finally {
      state.rematchFlowActive = false;
    }

    return true;
  }

  if (rematchState.status === 'declined') {
    const declineKey = `declined:${rematchState.requestId}`;
    if (state.lastRematchToastKey === declineKey) {
      return true;
    }

    state.lastRematchToastKey = declineKey;
    const responderName = rematchState.response?.byPlayerName || 'L avversario';
    showToast(`${responderName} ha rifiutato la rivincita. Torno al menu.`, 'error');
    await exitToMenuAfterRematch();
    return true;
  }

  if (rematchState.requiresResponse && rematchState.viewerPlayer) {
    const promptKey = `${state.currentGameId}:${rematchState.requestId}`;
    if (state.lastRematchPromptKey === promptKey) {
      return true;
    }

    state.lastRematchPromptKey = promptKey;
    const requesterName = rematchState.request?.byPlayerName || 'L avversario';
    
    // Show modal dialog instead of alert
    return new Promise((resolve) => {
      showRematchPromptModal(requesterName, async (accepted) => {
        if (state.rematchFlowActive) {
          resolve(true);
          return;
        }

        state.rematchFlowActive = true;
        try {
          await respondToRematch(snapshot, rematchState, rematchState.viewerPlayer, accepted);
        } catch (error) {
          showToast(error.message, 'error');
        } finally {
          state.rematchFlowActive = false;
          resolve(true);
        }
      });
    });
    // Note: this is called inside async function so it waits for the modal response
  }

  if (rematchState.waitingForResponse) {
    const pendingKey = `pending:${rematchState.requestId}`;
    if (state.lastRematchToastKey !== pendingKey) {
      state.lastRematchToastKey = pendingKey;
      showToast('Richiesta di rivincita inviata. Attendo risposta...', 'info');
    }
    return true;
  }

  return false;
}

async function exitToMenuAfterRematch() {
  stopPolling();
  stopTurnClock();
  clearVictoryFx();
  state.currentGameId = null;
  state.currentPlayerId = null;
  state.currentGame = null;
  state.selectedFrom = null;
  state.timeoutResolveKey = '';
  state.lineResolveKey = '';
  state.lastCelebratedWinKey = '';
  state.lastRematchPromptKey = '';
  state.lastRematchToastKey = '';
  state.lastRematchResetKey = '';
  state.lastOpponentLeftPromptKey = '';
  state.lastRoundToken = '';
  state.lastFirstPlayerAssignRoundKey = '';
  state.lastSnapshotMeta = null;

  await pause(1200);

  if (isGameOnlyPage()) {
    window.location.href = './index.html';
    return;
  }

  showMenuScreen();
  renderArena(emptySnapshot(Date.now()));
}

async function leaveCurrentMatch() {
  if (state.leavingMatch) {
    return;
  }

  state.leavingMatch = true;

  try {
    setBusy(true);

    const snapshot = buildSnapshot(Date.now());
    const viewerPlayer = await resolveCurrentPlayer(state.currentGameId, snapshot.players);
    let leaveMessage = 'Sei uscito dalla partita.';

    if (!state.currentGameId || !viewerPlayer) {
      throw new Error('Giocatore corrente non trovato nella partita.');
    }

    try {
      const response = await apiRequest(`/games/${state.currentGameId}/players/${viewerPlayer.id}?reason=abandon`, {
        method: 'DELETE'
      });

      if (response?.message) {
        leaveMessage = response.message;
      }

      await ensureDeleteLobbyIfEmpty(state.currentGameId);
    } catch (deleteError) {
      // Ignore 403 errors (Access denied) - still exit the match UI anyway
      console.log('Leave error (continuing anyway):', deleteError.message);
    }

    showToast(leaveMessage, 'success');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    stopPolling();
    stopTurnClock();
    clearVictoryFx();
    state.currentGameId = null;
    state.currentPlayerId = null;
    state.currentGame = null;
    state.selectedFrom = null;
    state.timeoutResolveKey = '';
    state.lineResolveKey = '';
    state.lastCelebratedWinKey = '';
    state.lastRematchPromptKey = '';
    state.lastRematchToastKey = '';
    state.lastRematchResetKey = '';
    state.lastOpponentLeftPromptKey = '';
    state.lastRoundToken = '';
    state.lastFirstPlayerAssignRoundKey = '';
    state.lastSnapshotMeta = null;
    state.leavingMatch = false;

    setBusy(false);

    if (isGameOnlyPage()) {
      window.location.href = './index.html';
      return;
    }

    showMenuScreen();
    renderArena(emptySnapshot(Date.now()));
  }
}

async function loadCurrentGame({ silent }) {
  const previousSnapshotMeta = state.lastSnapshotMeta;

  if (!state.currentGameId) {
    state.currentGame = null;
    state.lastRoundToken = '';
    state.lastFirstPlayerAssignRoundKey = '';
    state.lastRematchResetKey = '';
    state.lastOpponentLeftPromptKey = '';
    state.lastSnapshotMeta = null;
    renderArena(emptySnapshot(Date.now()));
    return;
  }

  try {
    const payload = await apiRequest(`/games/${state.currentGameId}`, { method: 'GET' });
    state.currentGame = payload.game || null;

    if (!state.currentPlayerId && Array.isArray(state.currentGame?.players)) {
      const viewerPlayer = getViewerPlayer(state.currentGame.players);
      if (viewerPlayer) {
        state.currentPlayerId = viewerPlayer.id;
      }
    }

    if (!state.currentGame) {
      throw new Error('Partita non trovata');
    }

    // If I'm still inside a 1-player lobby that has leftover history, reset it now
    // so the lobby stays joinable and the next match starts with a clean board/score.
    const lobbyPlayers = Array.isArray(state.currentGame.players) ? state.currentGame.players : [];
    if (lobbyPlayers.length === 1) {
      const viewerPlayer = getViewerPlayer(lobbyPlayers);
      if (viewerPlayer && lobbyNeedsResetForNewOpponent(state.currentGame)) {
        try {
          await prepareLobbyForNewOpponent(state.currentGameId, viewerPlayer, state.currentGame);
          await loadCurrentGame({ silent: true });
          return;
        } catch {
          // Best effort: lobby still works, it may just keep old history.
        }
      }
    }

    const snapshot = buildSnapshot(Date.now());
    syncRoundTransition(snapshot);

    if (await ensureRoundFirstPlayerAssignment(snapshot)) {
      await loadCurrentGame({ silent: false });
      return;
    }

    const stableSnapshot = buildSnapshot(Date.now());

    if (
      state.selectedFrom !== null &&
      stableSnapshot.board[state.selectedFrom] !== stableSnapshot.currentPlayerIndex
    ) {
      state.selectedFrom = null;
    }

    renderArena(stableSnapshot);
    await maybeResolveLineWinner(stableSnapshot);
    await maybeResolveTimeout(stableSnapshot);
    await maybeResolveAbandonedMatch(stableSnapshot, previousSnapshotMeta);
    await maybeCheckIncomingRematch(stableSnapshot);

    if (state.currentGameId && state.currentGame) {
      state.lastSnapshotMeta = buildSnapshotMeta(stableSnapshot);
    }
  } catch (error) {
    if (isGameNotFoundError(error)) {
      if (showSurvivorMessageFromPreviousSnapshot(previousSnapshotMeta)) {
        return;
      }

      exitClosedMatch('Partita conclusa: avversario uscito o tempo scaduto.', 'info');
      return;
    }

    if (silent) {
      const now = Date.now();
      if (now - state.lastPollingError > 6000) {
        showToast(error.message, 'error');
        state.lastPollingError = now;
      }
      return;
    }

    throw error;
  }
}

function showSurvivorMessageFromPreviousSnapshot(previousSnapshotMeta) {
  if (!previousSnapshotMeta || !Array.isArray(previousSnapshotMeta.players) || previousSnapshotMeta.players.length !== 2) {
    return false;
  }

  const players = previousSnapshotMeta.players;
  const viewerById = state.currentPlayerId
    ? players.find((player) => String(player.id || '') === String(state.currentPlayerId || ''))
    : null;
  const viewerByName = players.find(
    (player) => normalizeName(player.name) === normalizeName(state.viewerName)
  );
  const viewer = viewerById || viewerByName;

  if (!viewer) {
    return false;
  }

  const opponent = players.find((player) => String(player.id || '') !== String(viewer.id || ''));
  if (!opponent) {
    return false;
  }

  const timeoutExpired = Number(previousSnapshotMeta.secondsLeft) <= 0;
  const opponentTimedOut =
    timeoutExpired &&
    String(previousSnapshotMeta.currentTurnPlayerId || '') === String(opponent.id || '');
  const viewerTimedOut =
    timeoutExpired &&
    String(previousSnapshotMeta.currentTurnPlayerId || '') === String(viewer.id || '');

  if (viewerTimedOut) {
    exitClosedMatch('Time is over.', 'error');
    return true;
  }

  const timedOut =
    Number(previousSnapshotMeta.secondsLeft) <= 0 &&
    String(previousSnapshotMeta.currentTurnPlayerId || '') === String(opponent.id || '');

  const opponentName = String(opponent.name || 'Opponent').trim();
  const message = timedOut
    ? `${opponentName}'s time is over.`
    : `Player "${opponentName}" left the match.`;

  exitClosedMatch(message, timedOut ? 'error' : 'info', { showOverlay: false });
  return true;
}

function syncRoundTransition(snapshot) {
  if (!state.currentGame) {
    state.lastRoundToken = '';
    state.lastFirstPlayerAssignRoundKey = '';
    state.lastRematchResetKey = '';
    return;
  }

  const token = `${state.currentGame.id}:${snapshot.roundStartMoveIndex || 0}`;

  if (!state.lastRoundToken) {
    state.lastRoundToken = token;
    return;
  }

  if (state.lastRoundToken === token) {
    return;
  }

  state.lastRoundToken = token;
  state.lastFirstPlayerAssignRoundKey = '';
  state.selectedFrom = null;
  state.timeoutResolveKey = '';
  state.lineResolveKey = '';
  state.lastCelebratedWinKey = '';
  state.lastRematchPromptKey = '';
  state.lastRematchToastKey = '';
  state.lastRematchResetKey = '';
  clearVictoryFx();

  if ((snapshot.roundStartMoveIndex || 0) > 0 && !snapshot.isFinished) {
    const moves = Array.isArray(state.currentGame?.moves) ? state.currentGame.moves : [];
    const resetMove = moves[(snapshot.roundStartMoveIndex || 0) - 1] || null;
    const requestId = String(resetMove?.data?.requestId || '').trim();
    const isLobbyReset = requestId.startsWith('lobby-reset-');
    if (!isLobbyReset) {
      showToast('Rivincita accettata. La stessa partita riparte adesso.', 'success');
    }
  }
}

function startPolling() {
  stopPolling();

  if (!state.currentGameId) {
    return;
  }

  state.pollingTimer = window.setInterval(async () => {
    await loadCurrentGame({ silent: true });
  }, 800);
}

function stopPolling() {
  if (!state.pollingTimer) {
    return;
  }

  window.clearInterval(state.pollingTimer);
  state.pollingTimer = null;
}

function startTurnClock() {
  stopTurnClock();

  state.clockTimer = window.setInterval(async () => {
    if (!state.currentGame) {
      return;
    }

    const snapshot = buildSnapshot(Date.now());
    updateTimerBadge(snapshot);
    await maybeResolveTimeout(snapshot);
    await maybeResolveAbandonedMatch(snapshot);
  }, 500);
}

function stopTurnClock() {
  if (!state.clockTimer) {
    return;
  }

  window.clearInterval(state.clockTimer);
  state.clockTimer = null;
}

async function onBoardClick(event) {
  if (state.busy || state.boardAnimating) {
    return;
  }

  const node = event.target.closest('.node');
  if (!node) {
    return;
  }

  if (!state.currentGame || !state.currentGameId) {
    showToast('Nessuna partita attiva.', 'error');
    return;
  }

  const snapshot = buildSnapshot(Date.now());

  if (snapshot.players.length < 2) {
    showToast('In attesa di un secondo giocatore.', 'error');
    return;
  }

  if (snapshot.isFinished) {
    showToast('Partita terminata. Esci per cercarne un altra.', 'error');
    return;
  }

  const viewerIndex = getViewerPlayerIndex(snapshot.players);
  if (viewerIndex === -1) {
    showToast('Non fai parte di questa partita.', 'error');
    return;
  }

  if (viewerIndex !== snapshot.currentPlayerIndex) {
    showToast('Attendi il tuo turno.', 'error');
    return;
  }

  const position = Number(node.dataset.position);
  const currentPlayer = snapshot.players[snapshot.currentPlayerIndex];

  if (!currentPlayer) {
    showToast('Turno non valido.', 'error');
    return;
  }

  if (snapshot.phase === 'placement') {
    if (snapshot.board[position] !== null) {
      showToast('Nodo occupato.', 'error');
      return;
    }

    await submitMove(currentPlayer.id, {
      action: 'place',
      to: position,
      phase: 'placement'
    });
    return;
  }

  const owner = snapshot.board[position];

  if (state.selectedFrom === null) {
    if (owner !== snapshot.currentPlayerIndex) {
      showToast(`Seleziona una pedina ${TOKENS[snapshot.currentPlayerIndex]}.`, 'error');
      return;
    }

    state.selectedFrom = position;
    renderArena(snapshot);
    return;
  }

  if (position === state.selectedFrom) {
    state.selectedFrom = null;
    renderArena(snapshot);
    return;
  }

  if (owner === snapshot.currentPlayerIndex) {
    state.selectedFrom = position;
    renderArena(snapshot);
    return;
  }

  if (owner !== null) {
    showToast('Destinazione occupata.', 'error');
    return;
  }

  if (!ADJACENCY[state.selectedFrom].includes(position)) {
    showToast('Mossa non valida: segui le linee del tabellone.', 'error');
    return;
  }

  await submitMove(currentPlayer.id, {
    action: 'move',
    from: state.selectedFrom,
    to: position,
    phase: 'movement'
  });

  state.selectedFrom = null;
}

async function submitMove(playerId, data) {
  try {
    setBusy(true);

    await apiRequest(`/games/${state.currentGameId}/moves`, {
      method: 'POST',
      body: { playerId, data }
    });

    await loadCurrentGame({ silent: false });
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    setBusy(false);
  }
}

async function maybeResolveLineWinner(snapshot) {
  if (!state.currentGameId || !state.currentGame || state.finishingGame) {
    return;
  }

  if (snapshot.lineWinnerIndex === null || snapshot.finishPersisted) {
    return;
  }

  const winner = snapshot.players[snapshot.lineWinnerIndex];
  if (!winner) {
    return;
  }

  const lockKey = `${state.currentGameId}:line:${winner.id}:${snapshot.validMoves.length}`;
  if (state.lineResolveKey === lockKey) {
    return;
  }

  state.lineResolveKey = lockKey;
  await finalizeGame(winner.id, 'line');
}

async function maybeResolveTimeout(snapshot) {
  if (!state.currentGameId || !state.currentGame || state.finishingGame) {
    return;
  }

  if (snapshot.players.length < 2 || snapshot.isFinished || snapshot.secondsLeft > 0) {
    return;
  }

  const timedOutPlayer = snapshot.players[snapshot.currentPlayerIndex];
  const nextPlayerIndex = snapshot.currentPlayerIndex === 0 ? 1 : 0;
  const nextPlayer = snapshot.players[nextPlayerIndex];

  if (!timedOutPlayer || !nextPlayer) {
    return;
  }

  const lockKey = `${state.currentGameId}:timeout-loss:${timedOutPlayer.id}:${snapshot.turnStartAt || 0}`;
  if (state.timeoutResolveKey === lockKey) {
    return;
  }

  state.timeoutResolveKey = lockKey;
  await resolveTimeoutLoss(timedOutPlayer, nextPlayer, snapshot.turnStartAt || 0);
}

function buildSnapshotMeta(snapshot) {
  return {
    gameId: state.currentGameId,
    players: Array.isArray(snapshot?.players)
      ? snapshot.players.map((player) => ({ id: String(player.id || ''), name: String(player.name || '') }))
      : [],
    currentTurnPlayerId:
      Array.isArray(snapshot?.players) && snapshot.players[snapshot.currentPlayerIndex]
        ? String(snapshot.players[snapshot.currentPlayerIndex].id || '')
        : '',
    secondsLeft: Number(snapshot?.secondsLeft || 0),
    isFinished: Boolean(snapshot?.isFinished),
    finishedReason: String(snapshot?.finishedReason || '').toLowerCase()
  };
}

async function maybeResolveAbandonedMatch(snapshot, previousSnapshotMeta = null) {
  if (!state.currentGameId || !state.currentGame || state.finishingGame) {
    return;
  }

  const currentPlayers = Array.isArray(snapshot.players) ? snapshot.players : [];
  if (currentPlayers.length !== 1) {
    return;
  }

  const survivor = currentPlayers[0];
  if (!survivor) {
    return;
  }

  const finishedReason = String(snapshot.finishedReason || '').toLowerCase();
  const hasBackendReason = finishedReason === 'abandon' || finishedReason === 'timeout';
  const hadTwoPlayersBefore =
    previousSnapshotMeta &&
    previousSnapshotMeta.gameId === state.currentGameId &&
    Array.isArray(previousSnapshotMeta.players) &&
    previousSnapshotMeta.players.length === 2;

  // Trigger either when backend marks abandon/timeout OR when player count drops 2 -> 1.
  if (!hasBackendReason && !hadTwoPlayersBefore) {
    return;
  }

  const previousPlayers = hadTwoPlayersBefore ? previousSnapshotMeta.players : [];
  const missingPlayer = previousPlayers.find((player) => String(player.id) !== String(survivor.id)) || null;

  const moves = Array.isArray(state.currentGame?.moves) ? state.currentGame.moves : [];
  const hasTimeoutMarkerForMissingPlayer = (() => {
    const missingId = String(missingPlayer?.id || '').trim();
    if (!missingId) {
      return false;
    }

    for (let index = moves.length - 1; index >= 0 && index >= moves.length - 12; index -= 1) {
      const normalized = normalizeMoveData(moves[index]?.data);
      if (!normalized || normalized.kind !== 'timeout-marker') {
        continue;
      }

      if (String(normalized.timedOutPlayerId || '').trim() === missingId) {
        return true;
      }
    }

    return false;
  })();

  let resolvedReason = hasBackendReason ? finishedReason : 'abandon';
  const turnTimedOutBeforeDrop =
    previousSnapshotMeta &&
    Number(previousSnapshotMeta.secondsLeft) <= 0 &&
    missingPlayer &&
    String(previousSnapshotMeta.currentTurnPlayerId || '') === String(missingPlayer.id || '');

  if (!hasBackendReason && turnTimedOutBeforeDrop) {
    resolvedReason = 'timeout';
  }

  if (!hasBackendReason && hasTimeoutMarkerForMissingPlayer) {
    resolvedReason = 'timeout';
  }

  const lockKey = `${state.currentGameId}:player-drop:${survivor.id}:${missingPlayer?.id || 'unknown'}:${resolvedReason}:${state.currentGame.updatedAt || ''}`;
  if (state.timeoutResolveKey === lockKey) {
    return;
  }

  state.timeoutResolveKey = lockKey;

  const isViewerSurvivorById = Boolean(state.currentPlayerId) && String(state.currentPlayerId) === String(survivor.id);
  const viewerName = normalizeName(state.viewerName);
  const survivorName = normalizeName(survivor.name);
  const isViewerSurvivor = isViewerSurvivorById || viewerName === survivorName;

  const isViewerMissingById = Boolean(state.currentPlayerId) && String(missingPlayer?.id || '') === String(state.currentPlayerId || '');
  const isViewerMissingByName = normalizeName(missingPlayer?.name || '') === viewerName;
  const isViewerMissingPlayer = isViewerMissingById || isViewerMissingByName;

  if (!isViewerSurvivor && isViewerMissingPlayer) {
    if (resolvedReason === 'timeout') {
      exitClosedMatch('Time is over.', 'error');
    } else {
      exitClosedMatch('You left the match.', 'info');
    }
    return;
  }

  if (!isViewerSurvivor) {
    return;
  }

  const missingPlayerName = String(
    missingPlayer?.name || state.currentGame.abandonedByPlayerName || 'Opponent'
  ).trim();

  let messageText = `Player "${missingPlayerName}" left the match.`;
  if (resolvedReason === 'timeout') {
    messageText = `${missingPlayerName}'s time is over.`;
  }

  const promptKey = `${state.currentGameId}:left-choice:${survivor.id}:${missingPlayer?.id || 'unknown'}:${resolvedReason}:${state.currentGame.updatedAt || ''}`;
  if (state.lastOpponentLeftPromptKey !== promptKey) {
    state.lastOpponentLeftPromptKey = promptKey;
    showToast(messageText, 'info');
  } else {
    return true;
  }

  await new Promise((resolve) => {
    showOpponentLeftChoiceModal(messageText, resolvedReason === 'timeout', async (stay) => {
      try {
        if (stay) {
          state.selectedFrom = null;
          await prepareLobbyForNewOpponent(state.currentGameId, survivor, state.currentGame);
          await loadCurrentGame({ silent: true });
        } else {
          exitClosedMatch('', 'info', { showOverlay: false });
        }
      } catch (choiceError) {
        showToast(choiceError.message, 'error');
      } finally {
        resolve(true);
      }
    });
  });
}


async function maybeCheckIncomingRematch(snapshot) {
  if (!state.currentGameId || state.rematchFlowActive) {
    return;
  }

  if (!snapshot.isFinished || snapshot.players.length !== 2) {
    return;
  }

  if (snapshot.finishedReason === 'disconnect') {
    return;
  }

  const viewerIndex = getViewerPlayerIndex(snapshot.players);
  if (viewerIndex === -1) {
    return;
  }

  try {
    await processRematchState(snapshot, { passive: true });
  } catch (error) {
    const now = Date.now();
    if (now - state.lastPollingError > 6000) {
      showToast(error.message, 'error');
      state.lastPollingError = now;
    }
  }
}

async function resolveCurrentPlayer(gameId, snapshotPlayers) {
  if (!gameId) {
    return null;
  }

  if (state.currentPlayerId) {
    const byId = snapshotPlayers.find((player) => player.id === state.currentPlayerId);
    if (byId) {
      return byId;
    }
  }

  const byName = getViewerPlayer(snapshotPlayers);
  if (byName) {
    state.currentPlayerId = byName.id;
    return byName;
  }

  try {
    const payload = await apiRequest(`/games/${gameId}/players`, { method: 'GET' });
    const players = Array.isArray(payload?.players) ? payload.players : [];

    if (state.currentPlayerId) {
      const playerById = players.find((player) => player.id === state.currentPlayerId);
      if (playerById) {
        return playerById;
      }
    }

    const playerByName = players.find(
      (player) => normalizeName(player.name) === normalizeName(state.viewerName)
    );

    if (playerByName) {
      state.currentPlayerId = playerByName.id;
      return playerByName;
    }
  } catch {
    return null;
  }

  return null;
}

async function ensureDeleteLobbyIfEmpty(gameId) {
  if (!gameId) {
    return;
  }

  try {
    const payload = await apiRequest(`/games/${gameId}`, { method: 'GET' });
    const game = payload?.game || null;
    if (!game) {
      return;
    }

    const players = Array.isArray(game.players) ? game.players : [];
    if (players.length !== 0) {
      return;
    }

    await apiRequest(`/games/${gameId}`, { method: 'DELETE' });
  } catch (error) {
    if (!isGameNotFoundError(error)) {
      console.log('Lobby cleanup skipped:', error.message);
    }
  }
}

async function cleanupLobbyOnUiExit(gameId, playerId, viewerNameFallback) {
  if (!gameId) {
    return;
  }

  try {
    let resolvedPlayerId = playerId || null;

    if (!resolvedPlayerId && viewerNameFallback) {
      try {
        const playersPayload = await apiRequest(`/games/${gameId}/players`, { method: 'GET' });
        const players = Array.isArray(playersPayload?.players) ? playersPayload.players : [];
        const byName = players.find(
          (player) => normalizeName(player.name) === normalizeName(viewerNameFallback)
        );
        resolvedPlayerId = byName?.id || null;
      } catch {
        resolvedPlayerId = null;
      }
    }

    if (resolvedPlayerId) {
      try {
        await apiRequest(`/games/${gameId}/players/${resolvedPlayerId}?reason=abandon`, {
          method: 'DELETE'
        });
      } catch (error) {
        if (!isGameNotFoundError(error)) {
          console.log('Player cleanup skipped:', error.message);
        }
      }
    }

    await ensureDeleteLobbyIfEmpty(gameId);
  } catch {
    // Ignore cleanup errors during UI transitions.
  }
}

async function resolveTimeoutLoss(timedOutPlayer, nextPlayer, turnStartAt = 0) {
  try {
    // Write a control move before the removal so both clients can reliably
    // classify this as a timeout even if they miss the exact 0s poll tick.
    try {
      const actorPlayerId = String(nextPlayer?.id || '').trim();
      const timedOutPlayerId = String(timedOutPlayer?.id || '').trim();
      if (actorPlayerId && timedOutPlayerId) {
        await postControlMove(actorPlayerId, {
          action: 'timeout-marker',
          timedOutPlayerId,
          timedOutPlayerName: String(timedOutPlayer?.name || '').trim(),
          turnStartAt: Number(turnStartAt || 0),
          at: new Date().toISOString()
        });
      }
    } catch {
      // Best effort.
    }

    await apiRequest(`/games/${state.currentGameId}/players/${timedOutPlayer.id}?reason=timeout`, {
      method: 'DELETE'
    });

    const viewerTimedOutById = Boolean(state.currentPlayerId) && String(state.currentPlayerId) === String(timedOutPlayer.id);
    const viewerTimedOutByName = normalizeName(state.viewerName) === normalizeName(timedOutPlayer.name);

    if (viewerTimedOutById || viewerTimedOutByName) {
      exitClosedMatch('Time is over.', 'error');
      return;
    }

    const promptKey = `${state.currentGameId}:timeout-choice:${timedOutPlayer.id}:${nextPlayer.id}:${state.currentGame?.updatedAt || ''}`;
    if (state.lastOpponentLeftPromptKey !== promptKey) {
      state.lastOpponentLeftPromptKey = promptKey;
      showToast(`${timedOutPlayer.name}'s time is over.`, 'info');
    } else {
      return;
    }

    await new Promise((resolve) => {
      showOpponentLeftChoiceModal(`${timedOutPlayer.name}'s time is over.`, true, async (stay) => {
        try {
          if (stay) {
            state.selectedFrom = null;
            await prepareLobbyForNewOpponent(state.currentGameId, nextPlayer, state.currentGame);
            await loadCurrentGame({ silent: true });
          } else {
            exitClosedMatch('', 'info', { showOverlay: false });
          }
        } catch (choiceError) {
          showToast(choiceError.message, 'error');
        } finally {
          resolve(true);
        }
      });
    });
  } catch (error) {
    if (isGameNotFoundError(error)) {
      const viewerTimedOutById = Boolean(state.currentPlayerId) && String(state.currentPlayerId) === String(timedOutPlayer.id);
      const viewerTimedOutByName = normalizeName(state.viewerName) === normalizeName(timedOutPlayer.name);

      if (viewerTimedOutById || viewerTimedOutByName) {
        exitClosedMatch('Time is over.', 'error');
      } else {
        exitClosedMatch(`${timedOutPlayer.name}'s time is over.`, 'error', { showOverlay: false });
      }
      return;
    }

    const message = normalizeName(error?.message || '');
    const timeoutRaceError =
      message.includes('player not found') ||
      message.includes('access denied') ||
      message.includes('invalid player');

    if (timeoutRaceError) {
      const viewerTimedOutById = Boolean(state.currentPlayerId) && String(state.currentPlayerId) === String(timedOutPlayer.id);
      const viewerTimedOutByName = normalizeName(state.viewerName) === normalizeName(timedOutPlayer.name);

      if (viewerTimedOutById || viewerTimedOutByName) {
        exitClosedMatch('Time is over.', 'error');
      } else {
        exitClosedMatch(`${timedOutPlayer.name}'s time is over.`, 'error', { showOverlay: false });
      }
      return;
    }

    state.timeoutResolveKey = '';
    showToast(error.message, 'error');
  }
}

function exitClosedMatch(message, type = 'info', options = {}) {
  const showOverlay = options?.showOverlay !== false;
  const closingGameId = state.currentGameId;
  const closingPlayerId = state.currentPlayerId;
  const closingViewerName = state.viewerName;

  stopPolling();
  stopTurnClock();
  clearVictoryFx();

  void cleanupLobbyOnUiExit(closingGameId, closingPlayerId, closingViewerName);

  state.currentGameId = null;
  state.currentPlayerId = null;
  state.currentGame = null;
  state.selectedFrom = null;
  state.timeoutResolveKey = '';
  state.lineResolveKey = '';
  state.lastCelebratedWinKey = '';
  state.lastRematchPromptKey = '';
  state.lastRematchToastKey = '';
  state.lastRematchResetKey = '';
  state.lastOpponentLeftPromptKey = '';
  state.lastRoundToken = '';
  state.lastFirstPlayerAssignRoundKey = '';
  state.lastSnapshotMeta = null;

  if (isGameOnlyPage()) {
    if (message) {
      if (showOverlay) {
        showMatchResultPage(message, type);
        return;
      }

      showToast(message, type);
      window.setTimeout(() => {
        window.location.href = './index.html';
      }, 1100);
      return;
    }

    window.location.href = './index.html';
    return;
  }

  if (message) {
    showToast(message, type);
  }

  showMenuScreen();
  renderArena(emptySnapshot(Date.now()));
}

async function finalizeGame(winnerPlayerId, reason) {
  if (!state.currentGameId || state.finishingGame) {
    return;
  }

  try {
    state.finishingGame = true;

    let payload = null;

    try {
      payload = await apiRequest(`/games/${state.currentGameId}/end`, {
        method: 'POST',
        body: {
          winnerPlayerId,
          reason
        }
      });
    } catch (error) {
      if (!isRouteNotFoundError(error)) {
        throw error;
      }

      const players = Array.isArray(state.currentGame?.players) ? state.currentGame.players : [];
      const actorPlayer =
        players.find((player) => player.id === winnerPlayerId) ||
        getViewerPlayer(players) ||
        players[0] ||
        null;

      if (!actorPlayer) {
        throw error;
      }

      await postControlMove(actorPlayer.id, {
        action: 'finish',
        winnerPlayerId,
        reason,
        finishedAt: new Date().toISOString()
      });

      payload = await apiRequest(`/games/${state.currentGameId}`, { method: 'GET' });
    }

    state.currentGame = payload.game || state.currentGame;
    const snapshot = buildSnapshot(Date.now());
    renderArena(snapshot);
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    state.finishingGame = false;
  }
}

function renderArena(snapshot) {
  // detect board diff (prev vs current) for animation
  const prevBoard = Array.isArray(state.lastRenderedBoard) ? state.lastRenderedBoard : Array(9).fill(null);
  const currBoard = Array.isArray(snapshot.board) ? snapshot.board : Array(9).fill(null);
  const diff = detectBoardDiff(prevBoard, currBoard);
  if (!state.currentGame) {
    el.selectedGameTitle.textContent = 'Nessuna partita attiva';
    el.selectedGameMeta.textContent = 'Premi Gioca una partita dal menu iniziale.';
    el.phaseBadge.textContent = 'Fase: -';
    el.turnBadge.textContent = 'Turno: -';
    if (el.scoreBadge) {
      el.scoreBadge.textContent = 'Serie: 0 - 0';
    }
    el.boardHint.textContent = 'Avvia una partita per iniziare.';
    el.currentPlayerHint.textContent = `Giocatore: ${state.viewerName}`;

    renderPlayers([], []);
    renderMoves([], []);
    renderNodes(snapshot);
    updateTimerBadge(snapshot);
    updateRematchButton(snapshot);
    clearVictoryFx();
    return;
  }

  // If an animation is running, keep current board DOM stable.
  // Still update the side panels/badges to reflect latest snapshot.
  if (state.boardAnimating) {
    renderPlayers(snapshot.players, snapshot.matchScore);
    renderMoves(snapshot.validMoves, snapshot.players);
    renderChat(snapshot);
    state.lastRenderedBoard = currBoard.slice();
    updateTimerBadge(snapshot);
    updateRematchButton(snapshot);
    maybeCelebrateWinner(snapshot);
    return;
  }

  const creator = state.currentGame.createdBy || 'Sconosciuto';
  el.selectedGameTitle.textContent = state.currentGame.name;
  el.selectedGameMeta.textContent = `Creata da ${creator} · ID: ${state.currentGame.id}`;
  el.phaseBadge.textContent = `Fase: ${snapshot.phase === 'placement' ? 'Piazzamento' : 'Movimento'}`;
  el.currentPlayerHint.textContent = `Giocatore: ${state.viewerName}`;
  if (el.scoreBadge) {
    el.scoreBadge.textContent = formatMatchScoreLabel(snapshot.matchScore);
  }

  if (snapshot.isFinished && snapshot.winnerIndex !== null) {
    const winner = snapshot.players[snapshot.winnerIndex];
    el.turnBadge.textContent = `Vincitore: ${winner.name} (${TOKENS[snapshot.winnerIndex]})`;

    if (snapshot.finishedReason === 'timeout') {
      el.boardHint.textContent = 'Tempo scaduto: partita terminata per timeout.';
    } else if (snapshot.finishedReason === 'disconnect') {
        el.boardHint.textContent = 'Partita chiusa per disconnessione avversario.';
    } else if (snapshot.finishedReason === 'abandon') {
      const abandonedBy = state.currentGame.abandonedByPlayerName || 'A player';
      el.boardHint.textContent = `${abandonedBy} left the match. ${winner.name} wins automatically.`;
    } else {
      el.boardHint.textContent = 'Partita terminata.';
    }
  } else if (snapshot.isFinished) {
    el.turnBadge.textContent = 'Partita conclusa';
    el.boardHint.textContent = 'Partita terminata.';
  } else if (snapshot.players.length < 2) {
    el.turnBadge.textContent = 'Turno: -';
    el.boardHint.textContent = 'In attesa del secondo giocatore...';
  } else {
    const currentPlayer = snapshot.players[snapshot.currentPlayerIndex];
    const viewerIndex = getViewerPlayerIndex(snapshot.players);
    const isViewerTurn = viewerIndex === snapshot.currentPlayerIndex;

    el.turnBadge.textContent = `Turno: ${currentPlayer.name} (${TOKENS[snapshot.currentPlayerIndex]})`;
    if (el.scoreBadge) {
      el.scoreBadge.textContent = formatMatchScoreLabel(snapshot.matchScore);
    }

    if (viewerIndex === -1) {
      el.boardHint.textContent = 'Non fai parte di questa partita.';
    } else if (!isViewerTurn) {
      el.boardHint.textContent = `Attendi il turno di ${currentPlayer.name}.`;
    } else if (snapshot.phase === 'placement') {
      el.boardHint.textContent = 'E il tuo turno: piazza una pedina su un nodo libero.';
    } else if (state.selectedFrom === null) {
      el.boardHint.textContent = 'E il tuo turno: seleziona una tua pedina da spostare.';
    } else {
      el.boardHint.textContent = 'Seleziona una destinazione adiacente libera.';
    }
  }

  // If a single move was detected and it's a true move (has source), render previous board
  // so the token visibly moves from source -> dest. For placements (from === null) or no diff,
  // render final board immediately.
  if (diff && diff.from !== null) {
    // render header parts and chat/moves immediately
    renderPlayers(snapshot.players, snapshot.matchScore);
    renderMoves(snapshot.validMoves, snapshot.players);
    renderChat(snapshot);

    // render previous board so the source token is visible
    const preSnapshot = Object.assign({}, snapshot, { board: prevBoard });
    renderNodes(preSnapshot);

    // animate REAL token (detach from source so it's not duplicated)
    state.boardAnimating = true;
    animateBoardMoveReal(diff.from, diff.to, diff.playerIndex)
      .then((movedSvg) => {
        renderNodes(snapshot);
        // If we managed to move the actual SVG element, re-attach it into the destination
        // so the token that arrived is the same one that moved.
        if (movedSvg && el.nodesLayer) {
          const dest = el.nodesLayer.querySelector(`[data-position="${diff.to}"]`);
          const destPoint = dest ? dest.querySelector('.node-point') : null;
          if (destPoint) {
            destPoint.innerHTML = '';
            destPoint.appendChild(movedSvg);
          }
        }
      })
      .catch(() => {
        renderNodes(snapshot);
      })
      .finally(() => {
        state.boardAnimating = false;
      });
  } else {
    // No animatable move detected: render final state
    renderPlayers(snapshot.players, snapshot.matchScore);
    renderMoves(snapshot.validMoves, snapshot.players);
    renderChat(snapshot);
    renderNodes(snapshot);
  }

  // remember last rendered board for next diff
  state.lastRenderedBoard = currBoard.slice();
  updateTimerBadge(snapshot);
  updateRematchButton(snapshot);
  maybeCelebrateWinner(snapshot);
}

function updateTimerBadge(snapshot) {
  el.timerBadge.classList.remove('time-warning');

  if (!state.currentGame || snapshot.players.length < 2) {
    el.timerBadge.textContent = 'Tempo: -';
    return;
  }

  if (snapshot.isFinished) {
    el.timerBadge.textContent = 'Tempo: stop';
    return;
  }

  el.timerBadge.textContent = `Tempo: ${snapshot.secondsLeft}s`;
  if (snapshot.secondsLeft <= 14) {
    void maybePlayTimerWarningSound(snapshot);
  }

  if (snapshot.secondsLeft <= 10) {
    el.timerBadge.classList.add('time-warning');
  }
}

async function maybePlayTimerWarningSound(snapshot) {
  if (!state.currentGameId || !snapshot || snapshot.isFinished || snapshot.secondsLeft > 14) {
    return;
  }

  const viewerIndex = getViewerPlayerIndex(snapshot.players);
  if (viewerIndex !== snapshot.currentPlayerIndex) {
    return;
  }

  const warningKey = `${state.currentGameId}:${snapshot.turnStartAt || 0}:${snapshot.currentPlayerIndex}:fourteen-second-warning`;
  if (state.lastWarningSoundKey === warningKey) {
    return;
  }

  state.lastWarningSoundKey = warningKey;

  try {
    const player = await ensureTimerWarningSoundPlayer();
    if (!player) {
      return;
    }

    try {
      player.seekTo(0, true);
    } catch {
      // Best effort.
    }

    try {
      player.setVolume(100);
    } catch {
      // Best effort.
    }

    player.playVideo();
  } catch {
    // Best effort.
  }
}

function ensureTimerWarningSoundPlayer() {
  if (state.warningSoundPlayer && typeof state.warningSoundPlayer.playVideo === 'function') {
    return Promise.resolve(state.warningSoundPlayer);
  }

  if (state.warningSoundLoadPromise) {
    return state.warningSoundLoadPromise;
  }

  state.warningSoundLoadPromise = new Promise((resolve) => {
    const mountId = 'timerWarningSoundMount';

    const createPlayer = () => {
      if (!window.YT || typeof window.YT.Player !== 'function') {
        resolve(null);
        state.warningSoundLoadPromise = null;
        return;
      }

      let mount = document.getElementById(mountId);
      if (!mount) {
        mount = document.createElement('div');
        mount.id = mountId;
        mount.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;overflow:hidden;';
        document.body.appendChild(mount);
      }

      try {
        state.warningSoundPlayer = new window.YT.Player(mountId, {
          videoId: 'OzY1oFWGQuQ',
          width: '1',
          height: '1',
          playerVars: {
            autoplay: 0,
            controls: 0,
            rel: 0,
            playsinline: 1,
            modestbranding: 1,
            origin: window.location.origin
          },
          events: {
            onReady: (event) => {
              try {
                event.target.setVolume(100);
              } catch {
                // Best effort.
              }

              resolve(event.target);
              state.warningSoundLoadPromise = null;
            },
            onError: () => {
              resolve(null);
              state.warningSoundLoadPromise = null;
            }
          }
        });
      } catch {
        resolve(null);
        state.warningSoundLoadPromise = null;
      }
    };

    if (window.YT && typeof window.YT.Player === 'function') {
      createPlayer();
      return;
    }

    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previousReady === 'function') {
        previousReady();
      }

      createPlayer();
    };

    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
  });

  return state.warningSoundLoadPromise;
}

function updateRematchButton(snapshot) {
  if (!el.rematchBtn) {
    return;
  }

  const rematchBlockedByDisconnect = snapshot.finishedReason === 'disconnect';
  const viewerIndex = getViewerPlayerIndex(snapshot.players);
  const canShow =
    Boolean(state.currentGame) &&
    snapshot.isFinished &&
    snapshot.players.length === 2 &&
    viewerIndex !== -1 &&
    !rematchBlockedByDisconnect;

  if (!canShow) {
    el.rematchBtn.classList.add('d-none');
    el.rematchBtn.disabled = true;
    el.rematchBtn.textContent = 'Rivincita';
    return;
  }

  const rematchState = extractRematchState(snapshot);

  let label = 'Rivincita';
  let disabled = state.busy || state.rematchFlowActive;

  if (rematchState.status === 'pending' && rematchState.role === 'requester') {
    label = 'In attesa risposta...';
    disabled = true;
  } else if (rematchState.status === 'pending' && rematchState.role === 'responder') {
    label = 'Rispondi alla richiesta';
  } else if (rematchState.status === 'lobby') {
    label = 'Nuova lobby pronta...';
    disabled = true;
  } else if (rematchState.status === 'accepted' && !rematchState.hasLobby) {
    label = 'Rivincita in avvio...';
    disabled = true;
  } else if (rematchState.status === 'declined') {
    label = 'Richiedi rivincita';
  }

  el.rematchBtn.textContent = label;
  el.rematchBtn.disabled = disabled;
  el.rematchBtn.classList.remove('d-none');
}

function maybeCelebrateWinner(snapshot) {
  if (!state.currentGame || snapshot.winnerIndex === null) {
    state.lastCelebratedWinKey = '';
    clearVictoryFx();
    return;
  }

  const winner = snapshot.players[snapshot.winnerIndex];
  if (!winner) {
    return;
  }

  const key = `${state.currentGame.id}:${winner.id}:${snapshot.finishedReason || 'line'}:${snapshot.validMoves.length}`;
  if (state.lastCelebratedWinKey === key) {
    return;
  }

  state.lastCelebratedWinKey = key;
  const viewerWon = winner.name === state.viewerName;
  showVictoryFx(winner.name, viewerWon, snapshot.finishedReason || 'line');
}

function showVictoryFx(winnerName, viewerWon, reason) {
  clearVictoryFx();

  const prefix =
    reason === 'timeout'
      ? 'Vittoria per timeout'
      : reason === 'disconnect'
        ? 'Vittoria per disconnessione'
      : reason === 'abandon'
        ? 'Vittoria per abbandono'
        : 'Vittoria';
  const message = viewerWon
    ? `${prefix}: hai vinto, ${winnerName}!`
    : `${prefix}: ${winnerName}!`;

  el.victoryBanner.textContent = message;
  el.victoryFx.classList.remove('hidden');

  if (el.boardStage) {
    el.boardStage.classList.remove('winner-glow');
    void el.boardStage.offsetWidth;
    el.boardStage.classList.add('winner-glow');
  }

  spawnConfetti(viewerWon ? 110 : 80);

  state.victoryTimer = window.setTimeout(() => {
    clearVictoryFx();
  }, 3200);
}

function clearVictoryFx() {
  window.clearTimeout(state.victoryTimer);
  state.victoryTimer = null;

  if (el.victoryFx) {
    el.victoryFx.classList.add('hidden');
  }

  if (el.boardStage) {
    el.boardStage.classList.remove('winner-glow');
  }

  if (el.confettiLayer) {
    el.confettiLayer.innerHTML = '';
  }
}

function spawnConfetti(count) {
  if (!el.confettiLayer) {
    return;
  }

  const palette = ['#f9b233', '#8be9fd', '#ff9e80', '#89f0c4', '#ffffff'];

  for (let index = 0; index < count; index += 1) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';

    const width = 5 + Math.random() * 6;
    const height = 8 + Math.random() * 14;
    const startX = Math.random() * 100;
    const travelX = -130 + Math.random() * 260;
    const duration = 1700 + Math.random() * 1800;
    const rotation = Math.random() * 320;
    const color = palette[Math.floor(Math.random() * palette.length)];

    piece.style.setProperty('--w', `${width.toFixed(2)}px`);
    piece.style.setProperty('--h', `${height.toFixed(2)}px`);
    piece.style.setProperty('--x', `${startX.toFixed(2)}%`);
    piece.style.setProperty('--tx', `${travelX.toFixed(2)}px`);
    piece.style.setProperty('--dur', `${duration.toFixed(0)}ms`);
    piece.style.setProperty('--rot', `${rotation.toFixed(0)}deg`);
    piece.style.setProperty('--color', color);

    el.confettiLayer.appendChild(piece);
  }
}

function renderPlayers(players, matchScore = []) {
  if (!players.length) {
    el.playersList.innerHTML =
      '<li class="list-group-item bg-transparent text-secondary border-secondary-subtle">Nessun giocatore.</li>';
    return;
  }

  const moves = Array.isArray(state.currentGame?.moves) ? state.currentGame.moves : [];
  const skinByPlayerId = getLatestTokenSkinsByPlayerId(moves);
  const viewerIndex = getViewerPlayerIndex(players);

  const scoreEntries = getAlignedMatchScoreEntries(players, matchScore);
  const scoreByName = new Map(
    scoreEntries.map((entry) => [normalizeName(entry.name), Number(entry.wins || 0)])
  );

  const markup = players
    .map((player, index) => {
      const tokenClass = index === 0 ? 'token-a' : 'token-b';
      const storedSkin = player?.id ? skinByPlayerId.get(String(player.id)) : null;
      const skin = storedSkin || (viewerIndex === index ? state.viewerTokenSkin : null);
      const normalizedSkin = skin ? normalizeTokenSkin(skin) : null;
      const token =
        normalizedSkin && normalizedSkin.value && (normalizedSkin.type === 'emoji' || normalizedSkin.type === 'letter')
          ? normalizedSkin.value
          : TOKENS[index] || '?';
      const imageStyle = normalizedSkin && normalizedSkin.type === 'image' && normalizedSkin.value
        ? `style="background-image: url('${escapeHtml(normalizedSkin.value)}'); background-size: cover; background-position: center;"`
        : '';
      const tokenContent = normalizedSkin && normalizedSkin.type === 'image' ? '' : escapeHtml(token);
      const me = normalizeName(player.name) === normalizeName(state.viewerName) ? ' (tu)' : '';
      const wins = scoreByName.get(normalizeName(player.name)) || 0;

      return `
        <li class="list-group-item bg-transparent border-secondary-subtle">
          <div class="d-flex align-items-center justify-content-between gap-3">
            <div class="d-flex align-items-center gap-2">
              <span class="token-preview ${tokenClass}" ${imageStyle}>${tokenContent}</span>
              <span>${escapeHtml(player.name)}${me}</span>
            </div>
            <span class="badge text-bg-secondary">Vittorie: ${wins}</span>
          </div>
        </li>
      `;
    })
    .join('');

  el.playersList.innerHTML = markup;
}

function renderMoves(validMoves, players) {
  if (!validMoves.length) {
    el.movesList.innerHTML = '<li class="text-secondary">Nessuna mossa registrata.</li>';
    return;
  }

  const markup = validMoves
    .map((move) => {
      const playerIndex = players.findIndex((player) => player.id === move.playerId);
      const token = TOKENS[playerIndex] || '?';
      const normalized = normalizeMoveData(move.data);

      if (!normalized) {
        return `<li>${token} - mossa non valida</li>`;
      }

      if (normalized.kind === 'timeout-pass') {
        return `<li>${token} - turno passato (timeout)</li>`;
      }

      if (normalized.kind === 'pass') {
        return `<li>${token} - turno passato (timeout prima mossa)</li>`;
      }

      if (normalized.kind === 'place') {
        return `<li>${token} - piazza su ${formatPosition(normalized.to)}</li>`;
      }

      return `<li>${token} - sposta ${formatPosition(normalized.from)} -> ${formatPosition(normalized.to)}</li>`;
    })
    .join('');

  el.movesList.innerHTML = markup;
}

function renderChat(snapshot) {
  if (!el.chatList) return;
  const moves = Array.isArray(state.currentGame?.moves) ? state.currentGame.moves : [];

  // Avoid DOM update when no new chat moves arrived
  const lastMove = moves.length ? moves[moves.length - 1] : null;
  const lastKey = lastMove ? String(lastMove.id || lastMove.timestamp || lastMove._id || '') : '';
  if (lastKey && state.chatLastMoveKey === lastKey) {
    return;
  }
  state.chatLastMoveKey = lastKey;

  const chatMoves = moves.filter((m) => {
    const action = normalizeName(m?.data?.action || m?.data?.type || '');
    return action === 'chat' || (m?.data && typeof m.data.message === 'string');
  });

  if (!chatMoves.length) {
    el.chatList.innerHTML = '<div class="text-secondary">Nessun messaggio nella chat.</div>';
    return;
  }

  // Show only the last 200 chat messages to keep DOM light
  const max = 200;
  const sliceStart = Math.max(0, chatMoves.length - max);
  const visible = chatMoves.slice(sliceStart);

  // preserve scroll if user is reading older messages; autoscroll only when near bottom
  const wasNearBottom = el.chatList.scrollHeight - el.chatList.scrollTop - el.chatList.clientHeight < 80;

  const markup = visible
    .map((move) => {
      const name = String(move.data?.byPlayerName || move.data?.playerName || move.playerId || 'Anonimo');
      const text = escapeHtml(String(move.data?.message || ''));
      const ts = move.timestamp || move.data?.sentAt || '';
      const time = ts ? new Date(ts) : null;
      const timeLabel = time && !isNaN(time.getTime()) ? `<span class="chat-time">${time.toLocaleTimeString()}</span>` : '';

      const isMe = Boolean(state.currentPlayerId) && String(move.playerId || '') === String(state.currentPlayerId || '');
      const nameNormalized = normalizeName(name || '');
      const viewerNameNormalized = normalizeName(state.viewerName || '');
      const meByName = nameNormalized && nameNormalized === viewerNameNormalized;
      const meClass = isMe || meByName ? 'me' : 'other';

      return `
        <div class="chat-msg ${meClass}">
          <div class="chat-bubble">
            <div class="chat-meta"><strong>${escapeHtml(name)}</strong> ${timeLabel}</div>
            <div class="chat-text">${text}</div>
          </div>
        </div>
      `;
    })
    .join('');

  el.chatList.innerHTML = markup;

  // append pending messages after server messages
  if (state.pendingChats && state.pendingChats.length) {
    const pendingMarkup = state.pendingChats
      .map((c) => {
        const name = escapeHtml(String(c.data?.byPlayerName || state.viewerName || 'You'));
        const text = escapeHtml(String(c.data?.message || ''));
        const pendingClass = c.status === 'failed' ? 'pending failed' : 'pending';
        const retryBtn = c.status === 'failed' ? ` <button class="chat-retry btn btn-sm btn-outline-light" data-tempid="${c.tempId}">Riprova</button>` : '';
        return `
          <div class="chat-msg me ${pendingClass}">
            <div class="chat-bubble">
              <div class="chat-meta"><strong>${name}</strong> <span class="chat-time">ora</span></div>
              <div class="chat-text">${text}</div>
              <div class="chat-actions">${retryBtn}</div>
            </div>
          </div>
        `;
      })
      .join('');

    el.chatList.insertAdjacentHTML('beforeend', pendingMarkup);
  }

  if (wasNearBottom) {
    try {
      el.chatList.scrollTop = el.chatList.scrollHeight;
    } catch {}
  }
}

function renderNodes(snapshot) {
  const board = snapshot.board;
  const viewerIndex = getViewerPlayerIndex(snapshot.players);
  const viewerCanPlay =
    snapshot.players.length === 2 &&
    !snapshot.isFinished &&
    viewerIndex === snapshot.currentPlayerIndex;

  const moves = Array.isArray(state.currentGame?.moves) ? state.currentGame.moves : [];
  const skinByPlayerId = getLatestTokenSkinsByPlayerId(moves);

  const movablePositions =
    viewerCanPlay && snapshot.phase === 'movement'
      ? getMovablePositions(board, snapshot.currentPlayerIndex)
      : null;

  const markup = POSITIONS.map((position, index) => {
    const owner = board[index];
    const classes = ['node'];

    if (owner !== null) {
      classes.push('occupied', owner === 0 ? 'token-a' : 'token-b');
    }

    if (viewerCanPlay) {
      if (snapshot.phase === 'placement' && owner === null) {
        classes.push('target');
      }

      if (snapshot.phase === 'movement') {
        if (state.selectedFrom === null) {
          if (owner === snapshot.currentPlayerIndex) {
            if (!movablePositions || movablePositions.has(index)) {
              classes.push('can-select');
            }
          }
        } else if (index === state.selectedFrom) {
          classes.push('selected');
        } else if (owner === null && ADJACENCY[state.selectedFrom].includes(index)) {
          classes.push('target');
        }
      }
    }

    const content =
      owner === null
        ? ''
        : renderTokenSvgMarkup(owner, resolveTokenSkinForOwnerIndex(snapshot, owner, skinByPlayerId));
    const disabled = viewerCanPlay ? '' : 'disabled';

    return `
      <button
        class="${classes.join(' ')}"
        style="--x:${position.x};--y:${position.y};"
        data-position="${index}"
        type="button"
        aria-label="Posizione ${formatPosition(index)}"
        ${disabled}
      >
        <span class="node-point">${content}</span>
      </button>
    `;
  }).join('');

  el.nodesLayer.innerHTML = markup;
}

function getMovablePositions(board, playerIndex) {
  const result = new Set();
  if (!Array.isArray(board) || !Number.isInteger(playerIndex)) {
    return result;
  }

  for (let index = 0; index < board.length; index += 1) {
    if (board[index] !== playerIndex) {
      continue;
    }

    const neighbors = ADJACENCY[index] || [];
    const hasEmptyNeighbor = neighbors.some((to) => board[to] === null);
    if (hasEmptyNeighbor) {
      result.add(index);
    }
  }

  return result;
}

function detectBoardDiff(prevBoard, currBoard) {
  if (!Array.isArray(prevBoard) || !Array.isArray(currBoard)) return null;

  // find indices where values changed
  const changes = [];
  for (let i = 0; i < 9; i += 1) {
    const before = prevBoard[i];
    const after = currBoard[i];
    if (String(before) !== String(after)) {
      changes.push({ index: i, before, after });
    }
  }

  if (!changes.length) return null;

  // try to detect a single move: one source (before==player && after==null) and one dest (before==null && after==player)
  for (const change of changes) {
    if (change.before !== null && change.after === null) {
      const playerIndex = change.before;
      const from = change.index;
      const destChange = changes.find((c) => c.before === null && c.after === playerIndex);
      if (destChange) {
        return { from, to: destChange.index, playerIndex };
      }
    }
  }

  // detect placement: dest where before==null and after==player, and no removal
  const placeChange = changes.find((c) => c.before === null && c.after !== null);
  if (placeChange && changes.length === 1) {
    return { from: null, to: placeChange.index, playerIndex: placeChange.after };
  }

  return null;
}

function animateBoardMove(fromIndex, toIndex, playerIndex) {
  return new Promise((resolve) => {
    if ((fromIndex === null && toIndex === null) || playerIndex === null) {
      resolve();
      return;
    }

    const stage = el.boardStage || document.querySelector('.board-stage');
    const layer = el.nodesLayer || document.querySelector('#nodesLayer');
    if (!stage) {
      resolve();
      return;
    }

    const stageRect = stage.getBoundingClientRect();

    // try to find actual DOM nodes for precise pixel positions
    const fromEl = (fromIndex !== null && layer) ? layer.querySelector(`[data-position="${fromIndex}"]`) : null;
    const toEl = (toIndex !== null && layer) ? layer.querySelector(`[data-position="${toIndex}"]`) : null;

    const startCenter = (() => {
      if (fromEl) {
        const r = fromEl.getBoundingClientRect();
        return { x: r.left - stageRect.left + r.width / 2, y: r.top - stageRect.top + r.height / 2, w: r.width, h: r.height };
      }
      const p = POSITIONS[fromIndex] || { x: 50, y: 60 };
      return { x: (p.x / 100) * stageRect.width, y: (p.y / 100) * stageRect.height, w: stageRect.width * 0.13, h: stageRect.width * 0.13 };
    })();

    const endCenter = (() => {
      if (toEl) {
        const r = toEl.getBoundingClientRect();
        return { x: r.left - stageRect.left + r.width / 2, y: r.top - stageRect.top + r.height / 2, w: r.width, h: r.height };
      }
      const p = POSITIONS[toIndex] || { x: startCenter.x / stageRect.width * 100, y: startCenter.y / stageRect.height * 100 };
      return { x: (p.x / 100) * stageRect.width, y: (p.y / 100) * stageRect.height, w: stageRect.width * 0.13, h: stageRect.width * 0.13 };
    })();

    // Create moving token element
    const mover = document.createElement('div');
    mover.className = `moving-token ${playerIndex === 0 ? 'token-a' : 'token-b'}`;
    mover.setAttribute('aria-hidden', 'true');
    mover.style.position = 'absolute';
    mover.style.left = `${startCenter.x}px`;
    mover.style.top = `${startCenter.y}px`;
    mover.style.width = `${startCenter.w}px`;
    mover.style.height = `${startCenter.h}px`;
    mover.style.transform = 'translate(-50%, -50%)';
    mover.style.zIndex = 2200;
    mover.style.willChange = 'left, top, opacity';
    const snapshot = buildSnapshot(Date.now());
    const moves = Array.isArray(state.currentGame?.moves) ? state.currentGame.moves : [];
    const skinByPlayerId = getLatestTokenSkinsByPlayerId(moves);
    mover.innerHTML = renderTokenSvgMarkup(
      playerIndex,
      resolveTokenSkinForOwnerIndex(snapshot, playerIndex, skinByPlayerId)
    );

    // append to stage (positioned relative)
    stage.appendChild(mover);

    // force style flush then animate
    requestAnimationFrame(() => {
      mover.style.transition = 'left 320ms cubic-bezier(.2,.9,.2,1), top 320ms cubic-bezier(.2,.9,.2,1), opacity 220ms linear';
      mover.style.left = `${endCenter.x}px`;
      mover.style.top = `${endCenter.y}px`;
      mover.style.opacity = '1';
    });

    const cleanup = () => {
      try { mover.remove(); } catch (e) {}
      resolve();
    };

    mover.addEventListener('transitionend', cleanup, { once: true });
    // safety timeout
    setTimeout(cleanup, 900);
  });
}

function animateBoardMoveReal(fromIndex, toIndex, playerIndex) {
  return new Promise((resolve) => {
    if (fromIndex === null || toIndex === null || playerIndex === null) {
      // nothing to do
      resolve(null);
      return;
    }

    const stage = el.boardStage || document.querySelector('.board-stage');
    const layer = el.nodesLayer || document.querySelector('#nodesLayer');
    if (!stage || !layer) {
      resolve(null);
      return;
    }

    const fromEl = layer.querySelector(`[data-position="${fromIndex}"]`);
    const toEl = layer.querySelector(`[data-position="${toIndex}"]`);
    if (!fromEl || !toEl) {
      // fallback to copy animation
      animateBoardMove(fromIndex, toIndex, playerIndex).then(() => resolve(null));
      return;
    }

    const tokenSvg = fromEl.querySelector('.moving-token-svg');
    const fromPoint = fromEl.querySelector('.node-point');

    // Ensure the source becomes empty immediately (so it's not "old + copy")
    fromEl.classList.remove('occupied', 'token-a', 'token-b', 'can-select', 'selected', 'target');
    if (fromPoint) {
      // we'll re-use tokenSvg if present; otherwise clear it anyway
      if (!tokenSvg) {
        fromPoint.innerHTML = '';
      }
    }

    if (!tokenSvg) {
      // no actual token element found; fallback to copy animation
      animateBoardMove(fromIndex, toIndex, playerIndex).then(() => resolve(null));
      return;
    }

    const stageRect = stage.getBoundingClientRect();
    const fromRect = fromEl.getBoundingClientRect();
    const toRect = toEl.getBoundingClientRect();

    const startCenter = {
      x: fromRect.left - stageRect.left + fromRect.width / 2,
      y: fromRect.top - stageRect.top + fromRect.height / 2,
      w: fromRect.width,
      h: fromRect.height
    };

    const endCenter = {
      x: toRect.left - stageRect.left + toRect.width / 2,
      y: toRect.top - stageRect.top + toRect.height / 2,
      w: toRect.width,
      h: toRect.height
    };

    // Detach the real SVG from the source and animate it inside an overlay wrapper.
    try {
      tokenSvg.remove();
    } catch {}

    const mover = document.createElement('div');
    mover.className = `moving-token ${playerIndex === 0 ? 'token-a' : 'token-b'}`;
    mover.setAttribute('aria-hidden', 'true');
    mover.style.position = 'absolute';
    mover.style.left = `${startCenter.x}px`;
    mover.style.top = `${startCenter.y}px`;
    mover.style.width = `${startCenter.w}px`;
    mover.style.height = `${startCenter.h}px`;
    mover.style.transform = 'translate(-50%, -50%)';
    mover.style.zIndex = 2200;
    mover.style.willChange = 'left, top, opacity';

    mover.appendChild(tokenSvg);
    stage.appendChild(mover);

    requestAnimationFrame(() => {
      mover.style.transition = 'left 320ms cubic-bezier(.2,.9,.2,1), top 320ms cubic-bezier(.2,.9,.2,1), opacity 220ms linear';
      mover.style.left = `${endCenter.x}px`;
      mover.style.top = `${endCenter.y}px`;
      mover.style.opacity = '1';
    });

    const cleanup = () => {
      try {
        // detach svg so caller can insert it into destination
        try { mover.removeChild(tokenSvg); } catch {}
        mover.remove();
      } catch {}
      resolve(tokenSvg);
    };

    mover.addEventListener('transitionend', cleanup, { once: true });
    setTimeout(cleanup, 900);
  });
}

function getViewerPlayerIndex(players) {
  if (!Array.isArray(players) || players.length === 0) {
    return -1;
  }

  if (state.currentPlayerId) {
    const byId = players.findIndex((player) => player.id === state.currentPlayerId);
    if (byId !== -1) {
      return byId;
    }
  }

  if (!state.viewerName) {
    return -1;
  }

  const viewer = normalizeName(state.viewerName);
  return players.findIndex((player) => normalizeName(player.name) === viewer);
}

function getViewerPlayer(players) {
  const index = getViewerPlayerIndex(players);
  if (index === -1) {
    return null;
  }

  return players[index];
}

function emptySnapshot(nowMs) {
  return {
    players: [],
    matchScore: [],
    board: Array(9).fill(null),
    validMoves: [],
    phase: 'placement',
    currentPlayerIndex: 0,
    lineWinnerIndex: null,
    winnerIndex: null,
    isFinished: false,
    finishedReason: null,
    finishPersisted: false,
    roundStartMoveIndex: 0,
    roundFirstPlayerId: '',
    roundFirstPlayerAssigned: false,
    turnStartAt: null,
    turnDeadlineAt: null,
    secondsLeft: 0,
    nowMs
  };
}

function buildSnapshot(nowMs) {
  if (!state.currentGame) {
    return emptySnapshot(nowMs);
  }

  const players = Array.isArray(state.currentGame.players) ? state.currentGame.players : [];
  const moves = Array.isArray(state.currentGame.moves) ? state.currentGame.moves : [];
  const board = Array(9).fill(null);
  const validMoves = [];
  const defaultMatchScore = players.length === 2 ? getDefaultMatchScore(players) : [];
  let matchScore = defaultMatchScore;

  let currentPlayerIndex = 0;
  let lineWinnerIndex = null;
  let finishMarker = null;
  let roundStartMoveIndex = 0;
  let roundFirstPlayerId = String(state.currentGame.firstPlayerId || '').trim();
  let roundFirstPlayerAssigned = false;
  let roundStartedAt = null;
  let lastRematchResetRequestId = '';

  if (players.length === 2) {
    for (let index = 0; index < moves.length; index += 1) {
      const move = moves[index];
      const normalized = normalizeMoveData(move.data);
      const rawAction = normalizeName(move?.data?.action || move?.data?.type).replaceAll('_', '-');
      if (normalized?.kind === 'match-score') {
        matchScore = getAlignedMatchScoreEntries(players, normalized.scores);
        if (roundStartedAt === null) {
          const markerTimestamp = Date.parse(move.timestamp || normalized.createdAt || '');
          if (Number.isFinite(markerTimestamp)) {
            roundStartedAt = markerTimestamp;
          }
        }
        continue;
      }

      const isRematchReset = normalized?.kind === 'rematch-reset' || rawAction === 'rematch-reset';

      if (!isRematchReset) {
        continue;
      }

      const resetRequestId = String(normalized?.requestId || move?.data?.requestId || '').trim();
      const resetFirstPlayerId = String(normalized?.firstPlayerId || move?.data?.firstPlayerId || '').trim();

      if (resetRequestId && resetRequestId === lastRematchResetRequestId) {
        continue;
      }

      roundStartMoveIndex = index + 1;
      if (resetFirstPlayerId) {
        roundFirstPlayerId = resetFirstPlayerId;
        roundFirstPlayerAssigned = true;
      } else {
        // Fallback: calculate deterministic first player from requestId if not specified
        roundFirstPlayerId = '';
        roundFirstPlayerAssigned = false;
      }

      lastRematchResetRequestId = resetRequestId || `legacy-reset-${index}`;

      const isLobbyReset = resetRequestId.startsWith('lobby-reset-');
      const markerTimestamp = Date.parse(move.timestamp || normalized?.startedAt || move?.data?.startedAt || '');
      // Lobby resets can happen while waiting for an opponent: don't start the clock yet.
      roundStartedAt = isLobbyReset ? null : Number.isFinite(markerTimestamp) ? markerTimestamp : nowMs;
    }

    // After reset is found, ensure currentPlayerIndex is set to the first player for this round
    const configuredFirstIndex = players.findIndex((player) => player.id === roundFirstPlayerId);
    
    if (roundStartMoveIndex > 0) {
      if (configuredFirstIndex !== -1) {
        // Rematch reset has explicit firstPlayerId - use it
        currentPlayerIndex = configuredFirstIndex;
      } else {
        // Missing/invalid firstPlayerId in reset - calculate deterministically as fallback
        const seed = `${String(state.currentGameId || 'rematch-seed')}:${lastRematchResetRequestId || roundStartMoveIndex}`;
        const playerIndex = getDeterministicPlayerIndex(players, seed);
        roundFirstPlayerId = players[playerIndex]?.id || '';
        currentPlayerIndex = playerIndex;
      }
    }

    for (let index = roundStartMoveIndex; index < moves.length; index += 1) {
      const move = moves[index];
      const playerIndexById = players.findIndex((player) => player.id === move.playerId);
      const playerIndex = playerIndexById !== -1 ? playerIndexById : currentPlayerIndex;
      const normalized = normalizeMoveData(move.data);

      if (!normalized) {
        continue;
      }

      if (normalized.kind === 'first-turn') {
        if (!roundFirstPlayerAssigned && validMoves.length === 0 && normalized.firstPlayerId) {
          const assignedFirstIndex = players.findIndex((player) => player.id === normalized.firstPlayerId);
          if (assignedFirstIndex !== -1) {
            roundFirstPlayerId = normalized.firstPlayerId;
            currentPlayerIndex = assignedFirstIndex;
            roundFirstPlayerAssigned = true;
          }

          const markerTimestamp = Date.parse(move.timestamp || normalized.assignedAt || '');
          if (roundStartedAt === null && Number.isFinite(markerTimestamp)) {
            roundStartedAt = markerTimestamp;
          }
        }

        continue;
      }

      if (normalized.kind === 'finish') {
        finishMarker = normalized;
        break;
      }

      if (normalized.kind === 'heartbeat') {
        continue;
      }

      if (
        normalized.kind !== 'place' &&
        normalized.kind !== 'move' &&
        normalized.kind !== 'pass' &&
        normalized.kind !== 'timeout-pass'
      ) {
        continue;
      }

      if (lineWinnerIndex !== null || playerIndex !== currentPlayerIndex) {
        continue;
      }

      const phase = getPhase(board);

      if (normalized.kind === 'pass' || normalized.kind === 'timeout-pass') {
        const isOpeningPass = normalized.kind === 'pass' && phase === 'placement' && validMoves.length === 0;
        const isTimeoutPass = normalized.kind === 'timeout-pass';

        if (!isOpeningPass && !isTimeoutPass) {
          continue;
        }

        validMoves.push(move);
        currentPlayerIndex = currentPlayerIndex === 0 ? 1 : 0;
        continue;
      }

      if (normalized.kind === 'place') {
        if (phase !== 'placement') {
          continue;
        }

        const to = normalized.to;
        if (!isInsideBoard(to) || board[to] !== null || countPieces(board, playerIndex) >= 3) {
          continue;
        }

        board[to] = playerIndex;
      } else {
        if (phase !== 'movement') {
          continue;
        }

        const from = normalized.from;
        const to = normalized.to;

        if (
          !isInsideBoard(from) ||
          !isInsideBoard(to) ||
          board[from] !== playerIndex ||
          board[to] !== null ||
          !ADJACENCY[from].includes(to)
        ) {
          continue;
        }

        board[from] = null;
        board[to] = playerIndex;
      }

      validMoves.push(move);
      lineWinnerIndex = findWinner(board);

      if (lineWinnerIndex === null) {
        currentPlayerIndex = currentPlayerIndex === 0 ? 1 : 0;
      }
    }
  }

  const backendWinnerIndex =
    typeof state.currentGame.winnerPlayerId === 'string'
      ? players.findIndex((player) => player.id === state.currentGame.winnerPlayerId)
      : -1;

  const hasRoundReset = roundStartMoveIndex > 0;
  const status = String(state.currentGame.status || 'active').toLowerCase();

  let winnerIndex = null;
  let finishedReason = null;
  let finishPersisted = false;

  if (finishMarker) {
    const markerWinnerIndex = players.findIndex((player) => player.id === finishMarker.winnerPlayerId);
    winnerIndex = markerWinnerIndex !== -1 ? markerWinnerIndex : lineWinnerIndex;
    finishedReason = finishMarker.reason || (winnerIndex !== null ? 'line' : 'finished');
    finishPersisted = true;
  } else if (lineWinnerIndex !== null) {
    winnerIndex = lineWinnerIndex;
    finishedReason = 'line';
  }

  if (!hasRoundReset) {
    if (backendWinnerIndex !== -1) {
      winnerIndex = backendWinnerIndex;
    }

    if (status !== 'active' || backendWinnerIndex !== -1) {
      finishPersisted = true;
      if (!finishedReason) {
        finishedReason = state.currentGame.finishedReason || (winnerIndex !== null ? 'line' : 'finished');
      }
    }
  }

  const isFinished = winnerIndex !== null || finishPersisted;

  let turnStartAt = null;
  let turnDeadlineAt = null;
  let secondsLeft = 0;

  if (players.length === 2 && !isFinished) {
    if (validMoves.length > 0) {
      const lastMove = validMoves[validMoves.length - 1];
      turnStartAt = Date.parse(lastMove.timestamp || '');
    } else if (roundStartedAt !== null) {
      turnStartAt = roundStartedAt;
    } else {
      // If the round has no moves yet, start the timer from the actual round start
      // instead of the lobby join timestamps, which can be several seconds earlier.
      turnStartAt = nowMs;
    }

    if (!Number.isFinite(turnStartAt)) {
      turnStartAt = nowMs;
    }

    turnDeadlineAt = turnStartAt + TURN_TIMEOUT_MS;
    secondsLeft = Math.max(0, Math.min(TURN_TIMEOUT_SECONDS, Math.ceil((turnDeadlineAt - nowMs) / 1000)));
  }

  return {
    players,
    board,
    validMoves,
    matchScore,
    phase: getPhase(board),
    currentPlayerIndex,
    lineWinnerIndex,
    winnerIndex,
    isFinished,
    finishedReason,
    finishPersisted,
    roundStartMoveIndex,
    roundFirstPlayerId,
    roundFirstPlayerAssigned,
    turnStartAt,
    turnDeadlineAt,
    secondsLeft,
    nowMs
  };
}

function getDefaultMatchScore(players) {
  if (!Array.isArray(players) || players.length === 0) {
    return [];
  }

  return players.map((player) => ({
    name: String(player?.name || '').trim(),
    wins: 0
  }));
}

function normalizeMatchScoreEntries(rawScore) {
  if (!rawScore) {
    return [];
  }

  if (Array.isArray(rawScore)) {
    return rawScore
      .map((entry) => ({
        name: String(entry?.name || entry?.playerName || entry?.player || '').trim(),
        wins: Number(entry?.wins ?? entry?.score ?? entry?.value ?? 0)
      }))
      .filter((entry) => entry.name.length > 0 && Number.isFinite(entry.wins));
  }

  if (typeof rawScore === 'object') {
    return Object.entries(rawScore)
      .map(([name, wins]) => ({
        name: String(name || '').trim(),
        wins: Number(wins ?? 0)
      }))
      .filter((entry) => entry.name.length > 0 && Number.isFinite(entry.wins));
  }

  return [];
}

function getAlignedMatchScoreEntries(players, rawScore) {
  const baseScore = getDefaultMatchScore(players);
  const normalizedScore = normalizeMatchScoreEntries(rawScore);

  if (!baseScore.length) {
    return normalizedScore;
  }

  const scoreMap = new Map(
    normalizedScore.map((entry) => [normalizeName(entry.name), Number(entry.wins || 0)])
  );

  return baseScore.map((entry) => ({
    name: entry.name,
    wins: scoreMap.get(normalizeName(entry.name)) || 0
  }));
}

function incrementMatchScoreEntries(scoreEntries, winnerName, players) {
  const alignedEntries = getAlignedMatchScoreEntries(players, scoreEntries);
  const normalizedWinner = normalizeName(winnerName);

  return alignedEntries.map((entry) => ({
    name: entry.name,
    wins: entry.wins + (normalizeName(entry.name) === normalizedWinner ? 1 : 0)
  }));
}

function formatMatchScoreLabel(scoreEntries) {
  const entries = getAlignedMatchScoreEntries(
    Array.isArray(state.currentGame?.players) ? state.currentGame.players : [],
    scoreEntries
  );

  if (entries.length < 2) {
    return 'Serie: 0 - 0';
  }

  return `Serie: ${entries[0].wins} - ${entries[1].wins}`;
}

function getDeterministicPlayerIndex(players, seed) {
  if (!Array.isArray(players) || players.length === 0) {
    return 0;
  }

  const normalizedSeed = String(seed || 'seed');
  let hash = 0;

  for (let i = 0; i < normalizedSeed.length; i += 1) {
    hash = (hash * 31 + normalizedSeed.charCodeAt(i)) >>> 0;
  }

  const sortedIds = players
    .map((player) => String(player?.id || ''))
    .sort((left, right) => left.localeCompare(right));

  const selectedId = sortedIds[hash % sortedIds.length] || sortedIds[0] || '';
  const selectedIndex = players.findIndex((player) => String(player?.id || '') === selectedId);
  return selectedIndex !== -1 ? selectedIndex : 0;
}

function normalizeMoveData(data) {
  if (!data || typeof data !== 'object') {
    return null;
  }

  const action = normalizeName(data.action || data.type).replaceAll('_', '-');

  if (action === 'place') {
    const to = Number(data.to);
    if (!isInsideBoard(to)) {
      return null;
    }

    return {
      kind: 'place',
      to
    };
  }

  if (action === 'move') {
    const from = Number(data.from);
    const to = Number(data.to);
    if (!isInsideBoard(from) || !isInsideBoard(to)) {
      return null;
    }

    return {
      kind: 'move',
      from,
      to
    };
  }

  if (action === 'pass') {
    return {
      kind: 'pass'
    };
  }

  if (action === 'timeout-pass') {
    return {
      kind: 'timeout-pass'
    };
  }

  if (action === 'heartbeat') {
    return {
      kind: 'heartbeat',
      at: String(data.at || data.heartbeatAt || '').trim()
    };
  }

  if (action === 'timeout-marker') {
    const timedOutPlayerId = String(data.timedOutPlayerId || data.playerId || '').trim();
    if (!timedOutPlayerId) {
      return null;
    }

    return {
      kind: 'timeout-marker',
      timedOutPlayerId,
      timedOutPlayerName: String(data.timedOutPlayerName || data.playerName || '').trim(),
      turnStartAt: Number(data.turnStartAt || 0),
      at: String(data.at || data.createdAt || '').trim()
    };
  }

  if (action === 'match-score') {
    const scores = normalizeMatchScoreEntries(data.scores || data.score || data.entries || data.matchScore);
    if (!scores.length) {
      return null;
    }

    return {
      kind: 'match-score',
      scores,
      requestId: String(data.requestId || '').trim(),
      previousGameId: String(data.previousGameId || data.gameId || '').trim(),
      createdAt: String(data.createdAt || data.at || '').trim()
    };
  }

  if (action === 'rematch-lobby') {
    const requestId = String(data.requestId || '').trim();
    const newGameId = String(data.newGameId || '').trim();
    if (!requestId || !newGameId) {
      return null;
    }

    return {
      kind: 'rematch-lobby',
      requestId,
      newGameId,
      previousGameId: String(data.previousGameId || data.gameId || '').trim(),
      scores: normalizeMatchScoreEntries(data.scores || data.score || data.entries || data.matchScore),
      createdAt: String(data.createdAt || data.at || '').trim()
    };
  }

  if (action === 'rematch-request') {
    const requestId = String(data.requestId || '').trim();
    if (!requestId) {
      return null;
    }

    return {
      kind: 'rematch-request',
      requestId,
      byPlayerId: String(data.byPlayerId || data.playerId || '').trim(),
      byPlayerName: String(data.byPlayerName || data.playerName || '').trim(),
      requestedAt: String(data.requestedAt || data.at || '').trim()
    };
  }

  if (action === 'rematch-response') {
    const requestId = String(data.requestId || '').trim();
    if (!requestId) {
      return null;
    }

    const acceptedValue = data.accepted;
    if (acceptedValue === undefined || acceptedValue === null) {
      return null;
    }

    const accepted = acceptedValue === true || acceptedValue === 'true' || acceptedValue === 1 || acceptedValue === '1';

    return {
      kind: 'rematch-response',
      requestId,
      accepted,
      byPlayerId: String(data.byPlayerId || data.playerId || '').trim(),
      byPlayerName: String(data.byPlayerName || data.playerName || '').trim(),
      respondedAt: String(data.respondedAt || data.at || '').trim()
    };
  }

  if (action === 'rematch-reset') {
    const requestId = String(data.requestId || '').trim();
    if (!requestId) {
      return null;
    }

    return {
      kind: 'rematch-reset',
      requestId,
      firstPlayerId: String(data.firstPlayerId || '').trim(),
      startedAt: String(data.startedAt || data.at || '').trim()
    };
  }

  if (action === 'first-turn') {
    const firstPlayerId = String(data.firstPlayerId || '').trim();
    if (!firstPlayerId) {
      return null;
    }

    return {
      kind: 'first-turn',
      firstPlayerId,
      roundToken: String(data.roundToken || '').trim(),
      assignedAt: String(data.assignedAt || data.at || '').trim()
    };
  }

  if (action === 'finish') {
    const winnerPlayerId = String(data.winnerPlayerId || '').trim();
    if (!winnerPlayerId) {
      return null;
    }

    return {
      kind: 'finish',
      winnerPlayerId,
      reason: String(data.reason || '').trim(),
      finishedAt: String(data.finishedAt || data.at || '').trim()
    };
  }

  return null;
}

function getPhase(board) {
  const p1 = countPieces(board, 0);
  const p2 = countPieces(board, 1);
  return p1 < 3 || p2 < 3 ? 'placement' : 'movement';
}

function countPieces(board, playerIndex) {
  return board.reduce((acc, value) => acc + (value === playerIndex ? 1 : 0), 0);
}

function findWinner(board) {
  for (const line of WINNING_LINES) {
    const [a, b, c] = line;
    if (board[a] !== null && board[a] === board[b] && board[b] === board[c]) {
      return board[a];
    }
  }

  return null;
}

function isInsideBoard(index) {
  return Number.isInteger(index) && index >= 0 && index < 9;
}

function formatPosition(index) {
  const row = Math.floor(index / 3) + 1;
  const col = (index % 3) + 1;
  return `r${row}c${col}`;
}

/**
 * apiRequest – Esegue una chiamata REST verso il backend configurato.
 *
 * URL base e API key vengono letti a runtime da config.js (localStorage),
 * quindi cambiare Codespace richiede solo di aggiornare la configurazione
 * nella schermata apposita senza toccare il codice.
 */
async function apiRequest(path, options = {}) {
  const base = getApiBase();
  const key  = getApiKey();

  if (!base) {
    throw new Error('Backend non configurato. Torna al menu e clicca "Cambia backend".');
  }

  const headers = {
    'X-API-Key': key,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
  };

  const response = await fetch(`${base}${path}`, {
    method: options.method || 'GET',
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

function parseJsonSafe(raw) {
  if (!raw) {
    return {};
  }

  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}


function isGameOnlyPage() {
  return !el.playMatchBtn && !!el.gameScreen;
}

function getRequestedGameId() {
  const gameId = new URLSearchParams(window.location.search).get('gameId');
  if (!gameId || typeof gameId !== 'string') {
    return null;
  }

  const normalized = gameId.trim();
  return normalized.length > 0 ? normalized : null;
}

function isRematchEntry() {
  return new URLSearchParams(window.location.search).get('rematch') === '1';
}

function pause(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}


function isRouteNotFoundError(error) {
  const message = normalizeName(error?.message || '');
  return message.includes('route not found');
}

function isGameNotFoundError(error) {
  const message = normalizeName(error?.message || '');
  return message.includes('game not found');
}

function gameHasBoardPlay(game) {
  const moves = Array.isArray(game?.moves) ? game.moves : [];
  return moves.some((move) => {
    const action = normalizeName(move?.data?.action || move?.data?.type).replaceAll('_', '-');
    return action === 'place' || action === 'move' || action === 'pass' || action === 'timeout-pass';
  });
}

function getLastMoveIndexByAction(moves, actionSet) {
  if (!Array.isArray(moves) || !actionSet || actionSet.size === 0) {
    return -1;
  }

  for (let index = moves.length - 1; index >= 0; index -= 1) {
    const move = moves[index];
    const action = normalizeName(move?.data?.action || move?.data?.type).replaceAll('_', '-');
    if (actionSet.has(action)) {
      return index;
    }
  }

  return -1;
}

function lobbyNeedsResetForNewOpponent(game) {
  const moves = Array.isArray(game?.moves) ? game.moves : [];
  if (!moves.length) {
    return false;
  }

  const lastBoardPlayIndex = getLastMoveIndexByAction(
    moves,
    new Set(['place', 'move', 'pass', 'timeout-pass'])
  );
  const lastMatchScoreIndex = getLastMoveIndexByAction(moves, new Set(['match-score']));
  const lastHistoryIndex = Math.max(lastBoardPlayIndex, lastMatchScoreIndex);

  if (lastHistoryIndex === -1) {
    return false;
  }

  const lastResetIndex = getLastMoveIndexByAction(moves, new Set(['rematch-reset']));
  return lastResetIndex <= lastHistoryIndex;
}

async function prepareLobbyForNewOpponent(gameId, actorPlayer, game) {
  const safeGameId = String(gameId || '').trim();
  const actorId = String(actorPlayer?.id || '').trim();
  const actorName = String(actorPlayer?.name || state.viewerName || 'Player').trim();

  if (!safeGameId || !actorId) {
    return false;
  }

  if (!lobbyNeedsResetForNewOpponent(game)) {
    return false;
  }

  const nonce = Math.random().toString(36).slice(2, 8);
  const requestId = `lobby-reset-${Date.now()}-${nonce}`;
  const nowIso = new Date().toISOString();

  // First reset the scoreboard (so the next opponent doesn't inherit an old rematch series).
  await postControlMoveToGame(safeGameId, actorId, {
    action: 'match-score',
    requestId,
    scores: [{ name: actorName, wins: 0 }],
    createdAt: nowIso
  });

  // Then reset the round so the board starts empty for the next match.
  await postControlMoveToGame(safeGameId, actorId, {
    action: 'rematch-reset',
    requestId,
    firstPlayerId: actorId,
    startedAt: nowIso
  });

  return true;
}

function shouldDeleteStaleGameForMatchmaking(game) {
  if (!game || !game.id) {
    return false;
  }

  const status = normalizeName(game.status || 'active');
  const players = Array.isArray(game.players) ? game.players : [];
  const gameAgeMs = getGameAgeMs(game);
  const isUnusedTooOld = gameAgeMs >= UNUSED_LOBBY_MAX_AGE_MS;

  if (status !== 'active') {
    return true;
  }

  if (players.length === 0) {
    // Delete never-used empty lobbies after 5 minutes.
    return isUnusedTooOld;
  }

  // Never delete games where someone is still inside.
  return false;
}

function getGameAgeMs(game) {
  const updated = Date.parse(String(game?.updatedAt || ''));
  const created = Date.parse(String(game?.createdAt || ''));
  const ref = Number.isFinite(updated) ? updated : Number.isFinite(created) ? created : Date.now();
  return Math.max(0, Date.now() - ref);
}

function safeStorageGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function normalizeName(value) {
  return String(value || '').trim().toLowerCase();
}

function setBusy(value) {
  state.busy = value;

  for (const button of document.querySelectorAll('button[data-busy-lock="1"]')) {
    button.disabled = value;
  }
}

function showToast(message, type = 'info') {
  clearTimeout(state.toastTimer);

  if (!el.toast) {
    window.alert(String(message || 'Errore sconosciuto'));
    return;
  }

  el.toast.className = `toast ${type}`;
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');

  state.toastTimer = window.setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 2800);
}

function showMatchResultPage(message, type = 'info') {
  let overlay = document.getElementById('matchResultOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'matchResultOverlay';
    overlay.style.cssText = `
      position: fixed;
      inset: 0;
      background: rgba(6, 12, 20, 0.82);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 3000;
      padding: 20px;
      backdrop-filter: blur(5px);
    `;
    document.body.appendChild(overlay);
  }

  const isSuccess = type === 'success';
  const isError = type === 'error';
  const accent = isSuccess ? '#73eab7' : isError ? '#f47373' : '#8be9fd';
  const overlayBackground = isSuccess
    ? 'rgba(18, 56, 35, 0.84)'
    : isError
      ? 'rgba(86, 20, 20, 0.86)'
      : 'rgba(6, 12, 20, 0.82)';
  const cardBackground = isSuccess
    ? 'linear-gradient(155deg, #15412d 0%, #0f2f22 72%)'
    : isError
      ? 'linear-gradient(155deg, #5a1e1e 0%, #3a1616 72%)'
      : 'linear-gradient(155deg, #17314a 0%, #0f2033 72%)';

  overlay.style.background = overlayBackground;

  const card = document.createElement('div');
  card.style.cssText = `
    width: min(92vw, 640px);
    background: ${cardBackground};
    border: 1px solid rgba(255, 255, 255, 0.24);
    border-radius: 16px;
    color: #f7fbff;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.48);
    padding: 24px;
    text-align: center;
  `;

  card.innerHTML = `
    <div style="font-family: Rajdhani, sans-serif; letter-spacing: 0.06em; color: ${accent}; font-size: 0.9rem; text-transform: uppercase; margin-bottom: 8px;">Match Result</div>
    <h2 style="font-family: Rajdhani, sans-serif; margin: 0 0 12px 0; font-size: clamp(1.35rem, 5vw, 2rem);">Game Over</h2>
    <p style="margin: 0 0 18px 0; font-size: clamp(1rem, 3vw, 1.15rem); line-height: 1.45;">${escapeHtml(String(message || 'Match closed.'))}</p>
    <p style="margin: 0 0 16px 0; color: #bed0e6; font-size: 0.95rem;">Press the button to return to menu.</p>
    <button id="matchResultContinueBtn" type="button" style="
      background: #f9b233;
      color: #182235;
      border: 0;
      border-radius: 10px;
      padding: 10px 18px;
      font-weight: 700;
      cursor: pointer;
    ">Back to main menu</button>
  `;

  overlay.innerHTML = '';
  overlay.appendChild(card);

  const navigateToMenu = () => {
    window.location.href = './index.html';
  };

  const continueBtn = document.getElementById('matchResultContinueBtn');
  if (continueBtn) {
    continueBtn.addEventListener('click', navigateToMenu, { once: true });
  }
}

function showRematchPromptModal(requesterName, callback) {
  // Create a modal overlay if it doesn't exist
  let modalOverlay = document.getElementById('rematchPromptOverlay');
  if (!modalOverlay) {
    modalOverlay = document.createElement('div');
    modalOverlay.id = 'rematchPromptOverlay';
    modalOverlay.style.cssText = `
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.6);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 2000;
      backdrop-filter: blur(4px);
    `;
    document.body.appendChild(modalOverlay);
  }

  const modalBox = document.createElement('div');
  modalBox.style.cssText = `
    background: linear-gradient(135deg, #17314a 0%, #0f2033 70%);
    border: 2px solid rgba(139, 233, 253, 0.4);
    border-radius: 16px;
    padding: 32px;
    max-width: 400px;
    text-align: center;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
    backdrop-filter: blur(8px);
  `;

  modalBox.innerHTML = `
    <p style="color: #f7fbff; font-size: 16px; font-weight: 500; margin: 0 0 8px 0;">
      ${escapeHtml(requesterName)}
    </p>
    <h3 style="color: #f9b233; font-size: 20px; margin: 0 0 24px 0; font-weight: 700;">
      chiede una rivincita
    </h3>
    <div style="display: flex; gap: 12px; justify-content: center;">
      <button id="rematchDeclineBtn" style="
        background: rgba(244, 115, 115, 0.8);
        color: white;
        border: none;
        padding: 10px 20px;
        border-radius: 8px;
        cursor: pointer;
        font-weight: 600;
        font-size: 14px;
      ">Rifiuta</button>
      <button id="rematchAcceptBtn" style="
        background: #f9b233;
        color: #102036;
        border: none;
        padding: 10px 20px;
        border-radius: 8px;
        cursor: pointer;
        font-weight: 600;
        font-size: 14px;
      ">Accetta</button>
    </div>
  `;

  modalOverlay.appendChild(modalBox);

  const handleResponse = (accepted) => {
    modalOverlay.remove();
    callback(accepted);
  };

  document.getElementById('rematchDeclineBtn').addEventListener('click', () => {
    handleResponse(false);
  });

  document.getElementById('rematchAcceptBtn').addEventListener('click', () => {
    handleResponse(true);
  });
}

function showOpponentLeftChoiceModal(message, isTimeout, callback) {
  let modalOverlay = document.getElementById('opponentLeftChoiceOverlay');
  if (!modalOverlay) {
    modalOverlay = document.createElement('div');
    modalOverlay.id = 'opponentLeftChoiceOverlay';
    modalOverlay.style.cssText = `
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.6);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 2000;
      backdrop-filter: blur(4px);
    `;
    document.body.appendChild(modalOverlay);
  }

  const modalBox = document.createElement('div');
  modalBox.style.cssText = `
    background: linear-gradient(135deg, #17314a 0%, #0f2033 70%);
    border: 2px solid ${isTimeout ? 'rgba(244, 115, 115, 0.55)' : 'rgba(139, 233, 253, 0.4)'};
    border-radius: 16px;
    padding: 32px;
    max-width: 420px;
    text-align: center;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
    backdrop-filter: blur(8px);
  `;

  modalBox.innerHTML = `
    <p style="color: ${isTimeout ? '#f47373' : '#8be9fd'}; font-size: 13px; font-weight: 700; margin: 0 0 8px 0; letter-spacing: 0.06em; text-transform: uppercase;">
      Match update
    </p>
    <h3 style="color: #f7fbff; font-size: 20px; margin: 0 0 16px 0; font-weight: 700;">
      ${escapeHtml(message)}
    </h3>
    <p style="color: #bed0e6; font-size: 15px; line-height: 1.45; margin: 0 0 24px 0;">
      Do you want to stay in this lobby or return to the main menu?
    </p>
    <div style="display: flex; gap: 12px; justify-content: center; flex-wrap: wrap;">
      <button id="opponentLeftStayBtn" style="
        background: #f9b233;
        color: #102036;
        border: none;
        padding: 10px 20px;
        border-radius: 8px;
        cursor: pointer;
        font-weight: 700;
        font-size: 14px;
      ">Stay in lobby</button>
      <button id="opponentLeftMenuBtn" style="
        background: rgba(244, 115, 115, 0.82);
        color: white;
        border: none;
        padding: 10px 20px;
        border-radius: 8px;
        cursor: pointer;
        font-weight: 700;
        font-size: 14px;
      ">Main menu</button>
    </div>
  `;

  modalOverlay.innerHTML = '';
  modalOverlay.appendChild(modalBox);

  const handleResponse = (stay) => {
    modalOverlay.remove();
    callback(stay);
  };

  document.getElementById('opponentLeftStayBtn').addEventListener('click', () => {
    handleResponse(true);
  });

  document.getElementById('opponentLeftMenuBtn').addEventListener('click', () => {
    handleResponse(false);
  });
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
