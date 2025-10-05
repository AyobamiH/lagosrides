// Ambient module declarations to satisfy TypeScript for plain JS runtime modules.
declare module 'prom-client';
declare module './services/metricsRegistry' {
  export function metricsText(): Promise<string>;
  export function bridgeOfferAcceptLatency(ms: number): void;
  export function bridgeMatchLatency(ms: number): void;
}
declare module './services/lifecycle' {
  export function markStarted(): void;
  export function isStarted(): boolean;
  export function beginDrain(): void;
  export function isDraining(): boolean;
}
// Local relative inside services directory
declare module './metricsRegistry' {
  export function bridgeOfferAcceptLatency(ms: number): void;
  export function bridgeMatchLatency(ms: number): void;
}