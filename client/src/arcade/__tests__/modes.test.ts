import { describe, expect, it } from 'vitest';

import { battleLines, decisionBanners, feltDamage, turnCue } from '../battleText';
import learn from '../fixtures/learn-state.json';
import debate from '../fixtures/debate-state.json';
import { DEBATE_THIS_LINE, MODES, MODE_LINES, MENU_LINE, againLine, teachLine } from '../modes';
import { ROUND_LABELS, plateFor, screenFor, splashKey } from '../screen';
import { useArcadeStore } from '../store';
import { isDebateSnapshot } from '../types';
import type { DebateSnapshot } from '../types';

const frames = {
  debate: debate as DebateSnapshot[],
  learn: learn as DebateSnapshot[],
};

describe('the contract’s fixtures', () => {
  it('are all snapshots the client accepts, with the mode fields present', () => {
    for (const list of Object.values(frames)) {
      for (const frame of list) {
        expect(isDebateSnapshot(frame)).toBe(true);
        expect(frame).toHaveProperty('mode');
        // The explorer's field, gone with the explorer.
        expect(frame).not.toHaveProperty('focus');
        expect(frame).toHaveProperty('question');
      }
    }
  });

  it('still accepts a snapshot from a server that predates the modes, as a debate', () => {
    const old: Record<string, unknown> = { ...frames.debate.at(-1)! };
    for (const key of ['mode', 'question']) delete old[key];
    expect(isDebateSnapshot(old)).toBe(true);
    const store = useArcadeStore.getState();
    store.clear();
    store.receive(old);
    expect(useArcadeStore.getState().snapshot).toMatchObject({ mode: null, question: null });
  });

  it('rejects a mode or a question it cannot draw', () => {
    const good = frames.learn.find((f) => f.question)!;
    expect(isDebateSnapshot({ ...good, mode: 'karaoke' })).toBe(false);
    expect(isDebateSnapshot({ ...good, question: { number: 'three', of: 5 } })).toBe(false);
  });

  it('no longer knows sparring or the explorer', () => {
    const good = frames.learn.find((f) => f.question)!;
    for (const gone of ['sparring', 'explore']) {
      expect(isDebateSnapshot({ ...good, mode: gone })).toBe(false);
      expect(isDebateSnapshot({ ...good, stage: gone })).toBe(false);
    }
    expect(MODES.map((m) => m.id)).toEqual(['learn', 'debate']);
  });
});

describe('which screen a mode shows', () => {
  it('opens on the mode select, whatever has or has not been chosen yet', () => {
    expect(screenFor(true, frames.debate[0])).toBe('mode');
    expect(screenFor(true, frames.debate[1])).toBe('mode');
  });

  it('runs a debate on the select, versus, fight and decision screens', () => {
    const seen = frames.debate.map((f) => screenFor(true, f));
    expect([...new Set(seen)]).toEqual(['mode', 'select', 'versus', 'fight', 'decision']);
  });
});

describe('the round plate', () => {
  it('counts rounds in a debate', () => {
    const rebuttal = frames.debate.find((f) => f.stage === 'rebuttal')!;
    expect(plateFor(rebuttal)).toEqual({ title: 'ROUND 2', sub: 'REBUTTAL', pips: 4, lit: 2 });
  });

  it('labels the new stages', () => {
    expect(ROUND_LABELS.mode).toBe('CHOOSE YOUR GAME');
    expect(ROUND_LABELS).not.toHaveProperty('sparring');
    expect(ROUND_LABELS).not.toHaveProperty('explore');
  });
});

describe('what the mode buttons say', () => {
  it('says each choice the way a person would', () => {
    expect(MODE_LINES).toEqual({
      debate: "Let's debate.",
      learn: 'Teach me a theory.',
    });
    expect(MENU_LINE).toBe('Take me back to the menu.');
  });

  it('asks for another go in the mode’s own terms', () => {
    expect(againLine('debate')).toBe("I'd like a rematch.");
    expect(againLine(null)).toBe("I'd like a rematch.");
  });
});

describe('learn mode', () => {
  it('accepts the learn fixture, with the lesson field present', () => {
    for (const frame of frames.learn) {
      expect(isDebateSnapshot(frame)).toBe(true);
      expect(frame).toHaveProperty('lesson');
    }
    expect(isDebateSnapshot({ ...frames.learn[0], lesson: { step: 'two', of: 4, title: 'x' } })).toBe(false);
  });

  it('fills lesson in as null for a server that predates it', () => {
    const old: Record<string, unknown> = { ...frames.debate.at(-1)! };
    delete old.lesson;
    const store = useArcadeStore.getState();
    store.clear();
    store.receive(old);
    expect(useArcadeStore.getState().snapshot?.lesson).toBeNull();
  });

  it('runs a lesson on the select, lesson, fight and decision screens', () => {
    const seen = frames.learn.map((f) => screenFor(true, f));
    expect([...new Set(seen)]).toEqual(['mode', 'select', 'lesson', 'fight', 'decision']);
    const seated = frames.learn.find((f) => f.stage === 'setup' && f.user.theory_id)!;
    expect(splashKey(seated)).toBeNull();
  });

  it('plates the lesson by step and the check by question', () => {
    const second = frames.learn.find((f) => f.lesson?.step === 2)!;
    expect(plateFor(second)).toEqual({ title: 'STEP 2', sub: 'THE TERMS', pips: 4, lit: 2 });
    const check = frames.learn.find((f) => f.question?.number === 3)!;
    expect(plateFor(check)).toEqual({ title: 'CHECK 3', sub: 'OF 3', pips: 3, lit: 3 });
    expect(ROUND_LABELS.lesson).toBe('THE LESSON');
    expect(ROUND_LABELS.check).toBe('THE CHECK');
  });

  it('puts LEARN first on the menu and says each line the way a person would', () => {
    expect(MODES[0].id).toBe('learn');
    expect(MODE_LINES.learn).toBe('Teach me a theory.');
    expect(teachLine('Illusionism')).toBe('Teach me Illusionism.');
    expect(againLine('learn')).toBe('Teach me that one again.');
    expect(DEBATE_THIS_LINE).toBe('Let me debate with it.');
  });

  it('reads a scored check answer as the tutor’s question, felt at double', () => {
    const answer = frames.learn.find((f) => f.last_hit && f.last_hit.recovery > 0)!.last_hit!;
    const lines = battleLines(answer, 'learn');
    expect(lines[0]).toBe(`THE TUTOR: "${answer.reason}"`);
    expect(lines.at(-1)).toBe(`YOU won some back!  +${answer.recovery}`);
    const at = (damage: number) => battleLines({ ...answer, damage, recovery: 0 }, 'learn')[1];
    expect(at(0)).toBe('Got it!');
    expect(at(5)).toBe('Nearly…  −5');
    expect(at(14)).toBe('A gap.  −14');
    expect(at(20)).toBe('Missed the point.  −20');
    expect(feltDamage({ ...answer, damage: 25 }, 'learn')).toBe(50);
    // The debate's wording and scale are untouched.
    expect(battleLines(answer)[0]).toBe(`THE HOUSE used "${answer.reason}"`);
    expect(feltDamage({ ...answer, damage: 25 }, 'debate')).toBe(25);
    expect(turnCue(null, 'check')).toBe('ANSWER THE TUTOR');
    expect(turnCue(answer, 'check')).toBe('ANSWER THE TUTOR');
  });

  it('calls the report from the grasp bar alone', () => {
    const end = frames.learn.at(-1)!;
    const at = (health: number) => ({ ...end, user: { ...end.user, health } });
    expect(decisionBanners(at(70))).toEqual(["YOU'VE GOT IT"]);
    expect(decisionBanners(at(69))).toEqual(['NEARLY']);
    expect(decisionBanners(at(40))).toEqual(['NEARLY']);
    expect(decisionBanners(at(39))).toEqual(['NOT YET']);
    expect(decisionBanners(end)).toEqual(["YOU'VE GOT IT"]);
  });
});
