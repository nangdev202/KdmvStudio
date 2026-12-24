/** Decides whether a character's line is voiced online or on this computer, and says why. */
import type { CloneBackend, CloneDiagnostics, CloneProvider } from '../src/types/audioGen';

export interface CloneRoute {
  choice: CloneBackend;
  /** `unavailable` says why the online server cannot copy a voice; `run` is only used without it. */
  remote: { unavailable?: string; run: () => Promise<{ modelId: string }> };
  local: { run: () => Promise<{ modelId: string }> };
  /** Cancelling must not be mistaken for a failure and retried on the other side. */
  cancelled?: () => boolean;
  log?: (line: string) => void;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function routeClone<T extends { modelId: string }>(
  route: Omit<CloneRoute, 'remote' | 'local'> & { remote: { unavailable?: string; run: () => Promise<T> }; local: { run: () => Promise<T> } }
): Promise<T & CloneDiagnostics> {
  const { choice, remote, local } = route;
  const log = route.log ?? ((line: string) => console.log(line));
  const done = (value: T, providerUsed: CloneProvider, fallbackReason?: string): T & CloneDiagnostics => {
    log(`[voice-clone] providerUsed=${providerUsed} modelId=${value.modelId}${fallbackReason ? ` fallbackReason=${fallbackReason}` : ''}`);
    return { ...value, providerUsed, ...(fallbackReason ? { fallbackReason } : {}) };
  };
  const failed = (error: unknown): never => {
    log(`[voice-clone] choice=${choice} failed: ${message(error)}`);
    throw error;
  };

  if (choice === 'local-python') return done(await local.run().catch(failed), 'local-python');
  // asked for by name, so a server that cannot do it is an error and nothing is switched silently
  if (choice === 'voxcpm-remote') return done(await remote.run().catch(failed), 'voxcpm-remote');

  let reason = remote.unavailable;
  if (!reason) {
    try {
      return done(await remote.run(), 'voxcpm-remote');
    } catch (error) {
      if (route.cancelled?.()) return failed(error);
      reason = message(error);
    }
  }
  try {
    return done(await local.run(), 'local-python', reason);
  } catch (error) {
    if (route.cancelled?.()) return failed(error);
    return failed(Object.assign(new Error(`${message(error)} (Online: ${reason})`), { errorCode: (error as { errorCode?: string }).errorCode }));
  }
}
