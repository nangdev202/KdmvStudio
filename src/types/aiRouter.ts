export type AiCapability = 'translate' | 'transcribe' | 'tts' | 'chat';
export type AiProvider = string;

export interface CapabilityRoute {
  primaryProvider: AiProvider;
  fallbackOrder: AiProvider[];
  timeoutMs: number;
  retries: number;
}

export type CapabilityRoutes = Record<AiCapability, CapabilityRoute>;

export interface ProviderOverride {
  endpoint?: string;
  model?: string;
}

export interface RouteAttempt {
  provider: AiProvider;
  attempt: number;
  error: string;
}

export interface RouterExecutionOptions {
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  baseDelayMs?: number;
  onRetry?: (attempt: RouteAttempt, delayMs: number) => void;
}
