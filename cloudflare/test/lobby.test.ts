import { describe, expect, it } from 'vitest';

import { MAX_SESSIONS, SESSION_TTL_MS, Seats, STARTS_PER_WINDOW, START_WINDOW_MS, StartLimiter } from '../src/seats';

describe('Seats', () => {
  it('seats three games and turns the fourth away', () => {
    const seats = new Seats();
    expect(MAX_SESSIONS).toBe(3);
    expect(seats.admit('a', 'ada@example.com', 0)).toBe(true);
    expect(seats.admit('b', 'ada@example.com', 0)).toBe(true);
    expect(seats.admit('c', 'ada@example.com', 0)).toBe(true);
    expect(seats.admit('d', 'ada@example.com', 0)).toBe(false);
  });
  it('frees a seat when a game ends', () => {
    const seats = new Seats();
    for (const sid of ['a', 'b', 'c']) seats.admit(sid, 'ada@example.com', 0);
    seats.release('a');
    expect(seats.admit('d', 'ada@example.com', 1)).toBe(true);
  });
  it('forgets a game that never said it ended, once it is past any session length', () => {
    const seats = new Seats();
    for (const sid of ['a', 'b', 'c']) seats.admit(sid, 'ada@example.com', 0);
    expect(seats.admit('d', 'ada@example.com', SESSION_TTL_MS - 1)).toBe(false);
    expect(seats.admit('d', 'ada@example.com', SESSION_TTL_MS + 1)).toBe(true);
  });
  it('never seats the same session twice', () => {
    const seats = new Seats();
    expect(seats.admit('a', 'ada@example.com', 0)).toBe(true);
    expect(seats.admit('a', 'ada@example.com', 1)).toBe(false);
  });
  it('releasing a session that was never seated is harmless', () => {
    const seats = new Seats();
    seats.release('ghost');
    expect(seats.admit('a', 'ada@example.com', 0)).toBe(true);
  });
  it('survives being saved and restored', () => {
    const seats = new Seats();
    for (const sid of ['a', 'b', 'c']) seats.admit(sid, 'ada@example.com', 0);
    const restored = new Seats(seats.entries());
    expect(restored.admit('d', 'ada@example.com', 1)).toBe(false);
    expect(restored.owns('a', 'ada@example.com', 1)).toBe(true);
  });
});

describe('whose game it is', () => {
  it('is the game of whoever was seated for it', () => {
    const seats = new Seats();
    seats.admit('a', 'ada@example.com', 0);
    expect(seats.owns('a', 'ada@example.com', 1)).toBe(true);
  });
  it("is not someone else's, even someone else on the list", () => {
    const seats = new Seats();
    seats.admit('a', 'ada@example.com', 0);
    expect(seats.owns('a', 'bob@example.com', 1)).toBe(false);
  });
  it('is nobody\'s if it was never seated: a made-up session gets no container', () => {
    expect(new Seats().owns('invented', 'ada@example.com', 0)).toBe(false);
  });
  it('is nobody\'s once released or expired', () => {
    const seats = new Seats();
    seats.admit('a', 'ada@example.com', 0);
    expect(seats.owns('a', 'ada@example.com', SESSION_TTL_MS + 1)).toBe(false);
    seats.admit('b', 'ada@example.com', 0);
    seats.release('b');
    expect(seats.owns('b', 'ada@example.com', 1)).toBe(false);
  });
});

describe('StartLimiter', () => {
  it('lets one person start five games in ten minutes and no more', () => {
    const limiter = new StartLimiter();
    expect([STARTS_PER_WINDOW, START_WINDOW_MS]).toEqual([5, 10 * 60 * 1000]);
    for (let i = 0; i < 5; i++) expect(limiter.allow('ada@example.com', i)).toBe(true);
    expect(limiter.allow('ada@example.com', 6)).toBe(false);
  });
  it('counts each person separately', () => {
    const limiter = new StartLimiter();
    for (let i = 0; i < 5; i++) limiter.allow('ada@example.com', i);
    expect(limiter.allow('bob@example.com', 6)).toBe(true);
  });
  it('lets them start again once the window has passed', () => {
    const limiter = new StartLimiter();
    for (let i = 0; i < 5; i++) limiter.allow('ada@example.com', i);
    expect(limiter.allow('ada@example.com', START_WINDOW_MS + 5)).toBe(true);
  });
});
