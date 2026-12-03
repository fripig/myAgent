// Reconnect delays: 1 s doubling to 30 s, each with ±20% jitter.

export const BACKOFF_BASE_MS = 1000;
export const BACKOFF_MAX_MS = 30_000;
export const BACKOFF_JITTER = 0.2;
/** A connection that stays open this long resets the backoff. */
export const BACKOFF_RESET_AFTER_MS = 60_000;

export class Backoff {
  private attempt = 0;
  private readonly random: () => number;

  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  /** Delay before the next attempt, then advance. */
  next(): number {
    const base = Math.min(BACKOFF_BASE_MS * 2 ** this.attempt, BACKOFF_MAX_MS);
    this.attempt = Math.min(this.attempt + 1, 30);
    const factor = 1 + (this.random() * 2 - 1) * BACKOFF_JITTER;
    return Math.round(base * factor);
  }

  reset(): void {
    this.attempt = 0;
  }
}
