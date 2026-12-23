export interface DuckingConfig { amount:number; attackMs:number; releaseMs:number; }
export const DEFAULT_DUCKING: DuckingConfig = { amount: 60, attackMs: 20, releaseMs: 300 };
export function sidechainDuckingFilter(config: Partial<DuckingConfig> = {}) { const c={...DEFAULT_DUCKING,...config}; return `sidechaincompress=threshold=${Math.max(.01,Math.min(1,1-c.amount/100)).toFixed(3)}:ratio=10:attack=${Math.max(1,c.attackMs)/1000}:release=${Math.max(1,c.releaseMs)/1000}:makeup=1`; }
