/**
 * The two limits behind the login, as plain logic so they are tested without
 * Cloudflare: how many games run at once, and how often one person may start one.
 */

export const MAX_SESSIONS = 3;
/** Past this a seat is free whatever happened: the bot ends a session at thirty
 *  minutes, so one older than that has gone without saying so. */
export const SESSION_TTL_MS = 32 * 60 * 1000;

export interface Seat {
  who: string;
  since: number;
}

export class Seats {
  private readonly taken: Map<string, Seat>;

  constructor(entries: Iterable<[string, Seat]> = []) {
    this.taken = new Map(entries);
  }

  private expire(now: number): void {
    for (const [sid, seat] of this.taken) {
      if (now - seat.since > SESSION_TTL_MS) this.taken.delete(sid);
    }
  }

  /** Seat this session for this person if there is room. Never the same session twice. */
  admit(sid: string, who: string, now: number): boolean {
    this.expire(now);
    if (this.taken.has(sid) || this.taken.size >= MAX_SESSIONS) return false;
    this.taken.set(sid, { who, since: now });
    return true;
  }

  /** Is this a seated game, and this person's? A session nobody was seated for
   *  gets no container, and nobody reaches a game that is not theirs. */
  owns(sid: string, who: string, now: number): boolean {
    this.expire(now);
    return this.taken.get(sid)?.who === who;
  }

  release(sid: string): void {
    this.taken.delete(sid);
  }

  entries(): [string, Seat][] {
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
