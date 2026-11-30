const OFFLINE_FALLBACK_MODES = new Set(['1vAI']);
const RECOVERABLE_HTTP_STATUS_MIN = 500;
const RECOVERABLE_HTTP_STATUS_MAX = 599;

/**
 * Offline question-bank fallback is intentionally exclusive to 1vAI.
 * Network failures and server-side service outages may use it; auth,
 * validation, client, and cancellation errors must remain visible.
 */
export function isOfflineQuestionBankFallbackAllowed({ mode, error } = {}) {
  if (!OFFLINE_FALLBACK_MODES.has(mode) || !error) return false;
  if (error.code === 'NETWORK_ERROR' || error.code === 'REQUEST_TIMEOUT') return true;
  return Number.isInteger(error.status)
    && error.status >= RECOVERABLE_HTTP_STATUS_MIN
    && error.status <= RECOVERABLE_HTTP_STATUS_MAX;
}
