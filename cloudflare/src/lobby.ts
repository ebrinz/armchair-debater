import { DurableObject } from 'cloudflare:workers';

import { Seats, StartLimiter, type Seat } from './seats';

/**
 * One for the whole deployment: who is playing, and who has been starting
 * games. Kept in storage so a restart does not hand out a fourth seat.
 */
export class Lobby extends DurableObject<Env> {
  private seats = new Seats();
  private limiter = new StartLimiter();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.seats = new Seats((await ctx.storage.get<[string, Seat][]>('seats')) ?? []);
      this.limiter = new StartLimiter((await ctx.storage.get<[string, number[]][]>('starts')) ?? []);
    });
  }

  /** May this person start a game now, and is there a seat? Takes the seat if so. */
  async admit(sid: string, who: string): Promise<'ok' | 'slow_down' | 'full'> {
    const now = Date.now();
    if (!this.limiter.allow(who, now)) {
      await this.ctx.storage.put('starts', this.limiter.entries());
      return 'slow_down';
    }
    const seated = this.seats.admit(sid, who, now);
    await this.ctx.storage.put({ starts: this.limiter.entries(), seats: this.seats.entries() });
    return seated ? 'ok' : 'full';
  }

  /** Is this a seated game, and this person's? */
  async owns(sid: string, who: string): Promise<boolean> {
    return this.seats.owns(sid, who, Date.now());
  }

  async release(sid: string): Promise<void> {
    this.seats.release(sid);
    await this.ctx.storage.put('seats', this.seats.entries());
  }
}
