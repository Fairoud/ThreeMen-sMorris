/**
 * config.js – Gestione centralizzata del backend URL e dell'API key
 * per Three Men's Morris. Compatibile con qualsiasi Codespace GitHub.
 *
 * Flusso:
 *  1. L'utente apre il frontend → viene mostrata la schermata di configurazione
 *     se mancano URL e/o API key.
 *  2. Inserisce l'URL del Codespace (es. https://xxx-3000.app.github.dev).
 *  3. Inserisce un username → il frontend chiama POST /auth/register e
 *     salva automaticamente la apiKey restituita.
 *  4. Da quel momento tutti i moduli importano { getApiBase, getApiKey }
 *     e li usano nelle fetch.
 */

const CONFIG_KEYS = {
  apiBase: 'morris_api_base',
  apiKey:  'morris_api_key',
};

/** Restituisce l'URL base del backend senza slash finale. */
export function getApiBase() {
  return sanitizeBase(localStorage.getItem(CONFIG_KEYS.apiBase) || '');
}

/** Restituisce l'API key memorizzata (può essere vuota). */
export function getApiKey() {
  return localStorage.getItem(CONFIG_KEYS.apiKey) || '';
}

/** Salva l'URL base del backend. */
export function setApiBase(value) {
  localStorage.setItem(CONFIG_KEYS.apiBase, sanitizeBase(value));
}

/** Salva l'API key. */
export function setApiKey(value) {
  localStorage.setItem(CONFIG_KEYS.apiKey, String(value || '').trim());
}

/**
 * Chiama POST /auth/register sul backend indicato e salva la chiave.
 * Lancia un errore se la registrazione fallisce.
 */
export async function registerAndSaveKey(backendUrl, username) {
  const base = sanitizeBase(backendUrl);
  if (!base) throw new Error('Inserisci un URL backend valido.');
  if (!username || username.trim().length < 2)
    throw new Error('Inserisci un username di almeno 2 caratteri.');

  const response = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: username.trim() }),
  });

  const text = await response.text();
  let payload = {};
  try { payload = JSON.parse(text); } catch { /* ignore */ }

  if (!response.ok) {
    throw new Error(payload.error || payload.message || `Errore ${response.status} dal backend.`);
  }

  const key = payload.apiKey || payload.api_key || payload.key || '';
  if (!key) throw new Error('Il backend non ha restituito una apiKey.');

  setApiBase(base);
  setApiKey(key);
  return key;
}

/** Verifica se la configurazione è completa (base URL + key presenti). */
export function isConfigured() {
  return Boolean(getApiBase() && getApiKey());
}

/** Cancella la configurazione (utile per "Reimposta"). */
export function clearConfig() {
  localStorage.removeItem(CONFIG_KEYS.apiBase);
  localStorage.removeItem(CONFIG_KEYS.apiKey);
}

// ── helpers ──────────────────────────────────────────────────────────────────

function sanitizeBase(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}
