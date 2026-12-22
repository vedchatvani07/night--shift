export const BACKOFF_MINUTES = [2, 5, 15, 30];

export function isRateLimitError(err) {
  if (!err) return false;
  const status = err.status ?? err.statusCode ?? err.response?.status;
  if (status === 429 || status === 402) return true;
  const msg = String(err.message ?? err);
  return /rate.?limit|quota|billing|too many requests|credit|limit reached|exceeded/i.test(msg);
}

export function getBackoffMs(attemptIndex) {
  const idx = Math.min(attemptIndex, BACKOFF_MINUTES.length - 1);
  return BACKOFF_MINUTES[idx] * 60 * 1000;
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `fn()` and, on any rate-limit / quota / billing error:
 *   1. Saves state
 *   2. Logs "limit reached, waiting"
 *   3. Waits 2, 5, 15, then every 30 minutes
 *   4. Retries the exact same step without counting it as a failed fix.
 */
export async function withRateLimitRetry(fn, { saveState, logger, sleep = defaultSleep, maxRetries = Infinity } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (!isRateLimitError(err) || attempt >= maxRetries) {
        throw err;
      }
      if (saveState) saveState();
      const waitMs = getBackoffMs(attempt);
      const waitMinutes = waitMs / 60000;
      logger?.warn("limit reached, waiting", {
        attempt: attempt + 1,
        waitMinutes,
        error: String(err.message ?? err)
      });
      await sleep(waitMs);
      attempt += 1;
    }
  }
}
