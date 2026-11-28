/**
 * The two limits behind the login, as plain logic so they are tested without
 * Cloudflare: how many games run at once, and how often one person may start one.
 */

export const MAX_SESSIONS = 3;
/** Past this a seat is free whatever happened: the bot ends a session at thirty
 *  minutes, so one older than that has gone without saying so. */
export const SESSION_TTL_MS = 32 * 60 * 1000;

export class Seats {
  private readonly taken: Map<string, number>;

  constructor(entries: Iterable<[string, number]> = []) {
    this.taken = new Map(entries);
  }

  /** Seat this session if there is room. Never the same session twice. */
  admit(sid: string, now: number): boolean {
    for (const [seated, since] of this.taken) {
      if (now - since > SESSION_TTL_MS) this.taken.delete(seated);
    }
    if (this.taken.has(sid) || this.taken.size >= MAX_SESSIONS) return false;
    this.taken.set(sid, now);
    return true;
  }

  release(sid: string): void {
    this.taken.delete(sid);
  }

  entries(): [string, number][] {
    return [...this.taken];
  }
}

export const STARTS_PER_WINDOW = 5;
export const START_WINDOW_MS = 10 * 60 * 1000;

export class StartLimiter {
  private readonly starts: Map<string, number[]>;

  constructor(entries: Iterable<[string, number[]]> = []) {
    this.starts = new Map(entries);
  }

  /** May this person start a game now? Counts it if so. */
  allow(who: string, now: number): boolean {
    const recent = (this.starts.get(who) ?? []).filter((at) => now - at < START_WINDOW_MS);
    if (recent.length >= STARTS_PER_WINDOW) {
      this.starts.set(who, recent);
      return false;
    }
    this.starts.set(who, [...recent, now]);
    return true;
  }

  entries(): [string, number[]][] {
    return [...this.starts];
  }
}
