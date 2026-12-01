import { describe, expect, it } from 'vitest';

import fixtures from '../fixtures/debate-state.json';
import { ROUNDS, ROUND_LABELS, lostMessage, startErrorMessage, nextSplash, roundNumber, screenFor, splashKey } from '../screen';
import type { DebateSnapshot } from '../types';

const snapshots = fixtures as DebateSnapshot[];
const at = (stage: string) => snapshots.find((s) => s.stage === stage)!;

describe('screenFor', () => {
  it('is the title screen whenever disconnected, whatever the snapshot', () => {
    expect(screenFor(false, null)).toBe('title');
    expect(screenFor(false, at('closing'))).toBe('title');
  });
  it('is the mode select when connected with nothing heard yet, and select in setup', () => {
    expect(screenFor(true, null)).toBe('mode');
    expect(screenFor(true, at('setup'))).toBe('select');
  });
  it('is the versus splash for the lock-in: both theories set while still in setup', () => {
    const lockIn = snapshots.find((s) => s.stage === 'setup' && s.user.theory_id)!;
    expect(lockIn.bot.theory_id).toBeTruthy();
    expect(screenFor(true, lockIn)).toBe('versus');
    expect(screenFor(false, lockIn)).toBe('title');
  });
  it('is fight in every debate round', () => {
    for (const stage of ['opening', 'rebuttal', 'crossexam', 'closing']) {
      expect(screenFor(true, at(stage))).toBe('fight');
    }
  });
  it('is decision at the verdict', () => {
    expect(screenFor(true, at('verdict'))).toBe('decision');
  });
});

describe('round labels', () => {
  it('uses the spec copy', () => {
    expect(ROUND_LABELS.opening).toBe('ROUND 1 · OPENING');
    expect(ROUND_LABELS.rebuttal).toBe('ROUND 2 · REBUTTAL');
    expect(ROUND_LABELS.crossexam).toBe('ROUND 3 · CROSS-EXAMINATION');
    expect(ROUND_LABELS.closing).toBe('FINAL ROUND · CLOSING');
  });
  it('numbers the rounds', () => {
    expect(
      (['setup', 'opening', 'rebuttal', 'crossexam', 'closing', 'verdict'] as const).map(roundNumber)
    ).toEqual([0, 1, 2, 3, 4, 4]);
    expect(ROUNDS).toBe(4);
  });
});

describe('the versus splash', () => {
  const lockIn = snapshots.find((s) => s.stage === 'setup' && s.user.theory_id)!;
  const opening = snapshots.find((s) => s.stage === 'opening' && !s.last_hit)!;
  const firstHit = snapshots.find((s) => s.last_hit)!;

  it('is keyed by the pairing, at the start of a debate only', () => {
    expect(splashKey(null)).toBeNull();
    expect(splashKey(snapshots[0])).toBeNull(); // nobody matched yet
    expect(splashKey(lockIn)).toBe('gwt|iit');
    // Live, `opening` lands milliseconds after the lock-in: same splash.
    expect(splashKey(opening)).toBe('gwt|iit');
    // A page reloaded mid-fight, or the verdict, gets no splash.
    expect(splashKey(firstHit)).toBeNull();
    expect(splashKey(snapshots.at(-1)!)).toBeNull();
  });

  it('starts holding when a pairing appears and leaves the hold to the timer', () => {
    const idle = { seen: null, holding: null };
    const started = nextSplash(idle, 'gwt|iit');
    expect(started).toEqual({ seen: 'gwt|iit', holding: 'gwt|iit' });
    // The same key again changes nothing — the same object, so no re-render loop.
    expect(nextSplash(started, 'gwt|iit')).toBe(started);
    // The first hit clears the key; the hold is the timer's to end, not this.
    expect(nextSplash(started, null)).toEqual({ seen: null, holding: 'gwt|iit' });
  });

  it('does not restart once the timer has ended it, but a rematch splashes again', () => {
    const ended = { seen: 'gwt|iit', holding: null };
    expect(nextSplash(ended, 'gwt|iit')).toBe(ended);
    const afterRematch = nextSplash(nextSplash(ended, null), 'gwt|iit');
    expect(afterRematch.holding).toBe('gwt|iit');
  });
});

describe('the lost-session line', () => {
  it('says what went wrong and what to do', () => {
    expect(lostMessage('GradiumSTTService#0 failed to reconnect after 3 attempts')).toBe(
      'Connection lost: GradiumSTTService#0 failed to reconnect after 3 attempts. Press START to play again.'
    );
  });
  it('says the session ran out of time in the arcade\'s own words', () => {
    expect(lostMessage('time_limit')).toBe(
      'TIME! The study closes after thirty minutes. Press START for another.'
    );
  });
  it('says the house has run out of credit, and whose job that is', () => {
    expect(lostMessage('out_of_credit')).toBe(
      'THE HOUSE IS OUT OF CREDIT. The game cannot go on until its owner tops up the account.'
    );
  });
});

describe('the line when a game could not be started', () => {
  it('says the study is full in the arcade\'s own words', () => {
    expect(startErrorMessage('Failed to start session: study_full')).toBe(
      'THE STUDY IS FULL. Three games are in play. Try again in a few minutes.'
    );
  });
  it('asks a player who keeps pressing START to wait', () => {
    expect(startErrorMessage('Failed to start session: slow_down')).toBe(
      'EASY NOW. Too many games started in a row. Try again in a few minutes.'
    );
  });
  it('tells someone who is not on the list', () => {
    expect(startErrorMessage('Failed to start session: forbidden')).toBe(
      'MEMBERS ONLY. Your login is not on the list for this study.'
    );
  });
  it('leaves any other error, and no error, as they are', () => {
    expect(startErrorMessage('Failed to start session: Microphone denied')).toBe(
      'Failed to start session: Microphone denied'
    );
    expect(startErrorMessage(null)).toBeNull();
  });
});
