import type { AiCapability, AiProvider, CapabilityRoute, RouteAttempt, RouterExecutionOptions } from '../types/aiRouter';

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Primary followed by unique fallback providers in the user's configured order. */
export function orderedProviders(route: CapabilityRoute): AiProvider[] {
  return [...new Set([route.primaryProvider, ...route.fallbackOrder].filter(Boolean))];
}

/** Executes a capability route with a timeout per attempt and exponential retry before fallback. */
export async function runCapabilityRoute<T>(
  _capability: AiCapability,
  route: CapabilityRoute,
  handlers: Record<string, (signal: AbortSignal, provider: AiProvider) => Promise<T>>,
  options: RouterExecutionOptions = {}
): Promise<{ value: T; provider: AiProvider; attempts: RouteAttempt[] }> {
  const providers = orderedProviders(route);
  const attempts: RouteAttempt[] = [];
  let errorCode: unknown;
  const sleep = options.sleep ?? wait;
  for (const provider of providers) {
    const handler = handlers[provider];
    if (!handler) {
      attempts.push({ provider, attempt: 0, error: 'Provider is not available in this runtime.' });
      continue;
    }
    for (let attempt = 0; attempt <= Math.max(0, route.retries); attempt++) {
      if (options.signal?.aborted) throw Object.assign(new Error('AI request cancelled.'), { code: 'CANCELLED' });
      const controller = new AbortController();
      const parentAbort = () => controller.abort();
      options.signal?.addEventListener('abort', parentAbort, { once: true });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timed = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(Object.assign(new Error(`Provider timed out after ${route.timeoutMs} ms.`), { code: 'TIMEOUT' }));
          }, Math.max(1, route.timeoutMs));
        });
        const value = await Promise.race([handler(controller.signal, provider), timed]);
        return { value, provider, attempts };
      } catch (error) {
        if (options.signal?.aborted) throw Object.assign(new Error('AI request cancelled.'), { code: 'CANCELLED' });
        errorCode = (error as { errorCode?: unknown }).errorCode;
        const entry = { provider, attempt: attempt + 1, error: message(error) };
        attempts.push(entry);
        if (attempt < Math.max(0, route.retries)) {
          const delayMs = Math.min(30_000, (options.baseDelayMs ?? 400) * 2 ** attempt);
          options.onRetry?.(entry, delayMs);
          await sleep(delayMs);
        }
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        options.signal?.removeEventListener('abort', parentAbort);
      }
    }
  }
  const error = new Error(attempts.length ? attempts.map(a => `${a.provider}: ${a.error}`).join(' · ') : 'No provider is configured for this capability.');
  Object.assign(error, { attempts, errorCode });
  throw error;
}
