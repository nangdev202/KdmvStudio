// fetch with a time limit and retry with exponential backoff, for the cloud providers.
const { redact } = require('./redact.cjs');

const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const MAX_WAIT_MS = 30_000;

async function fetchWithRetry(url, init = {}, options = {}) {
  const {
    fetchImpl = fetch,
    timeoutMs = 60_000,
    retries = 2,
    baseDelayMs = 500,
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = options;

  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    let response;
    try {
      response = await fetchImpl(url, { ...init, signal });
    } catch (error) {
      if (init.signal?.aborted || attempt >= retries) {
        throw new Error(timeout.aborted ? `Timed out after ${Math.round(timeoutMs / 1000)} s.` : redact(error?.message ?? String(error)));
      }
    }
    if (response && (!RETRY_STATUS.has(response.status) || attempt >= retries)) return response;
    const asked = Number(response?.headers?.get?.('retry-after')) * 1000;
    await sleep(Math.min(MAX_WAIT_MS, asked > 0 ? asked : baseDelayMs * 2 ** attempt));
  }
}

/** A `fetch` that always applies these options. */
const retryingFetch = (options) => (url, init) => fetchWithRetry(url, init, options);

module.exports = { fetchWithRetry, retryingFetch };
