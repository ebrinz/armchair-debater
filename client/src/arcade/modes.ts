/**
 * The two things to do in the study, and what the UI says to the bot to ask
 * for them. Every line is something a person would say, because saying it is
 * the other way in: the buttons only ever send what the player could have said.
 */

import type { Mode } from './types';

export const MODES: { id: Mode; title: string; blurb: string }[] = [
  {
    id: 'learn',
    title: 'LEARN',
    blurb: 'Pick a theory. The tutor teaches it in four steps, then checks that it has landed.',
  },
  {
    id: 'debate',
    title: 'DEBATE',
    blurb: 'Pick a theory. The house takes a rival and argues you down — a judge scores every turn.',
  },
];

export const MODE_LINES: Record<Mode, string> = {
  debate: "Let's debate.",
  learn: 'Teach me a theory.',
};

export const MENU_LINE = 'Take me back to the menu.';

/** Asking for another go, in the mode's own terms. */
export const againLine = (mode: Mode | null): string =>
  mode === 'learn' ? 'Teach me that one again.' : "I'd like a rematch.";

/** What clicking a card says to the tutor. */
export const teachLine = (theoryName: string): string => `Teach me ${theoryName}.`;

/** The report's hand-off: the next rung of the ladder. */
export const DEBATE_THIS_LINE = 'Let me debate with it.';
