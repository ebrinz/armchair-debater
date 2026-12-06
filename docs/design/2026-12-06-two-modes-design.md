# Two modes: Debate and Learn

**Decided 2026-12-06.** The study had four things to do; it now has two. Sparring
and Explore are removed, not hidden. They remain in git history at `a2600ba`.

## Why

Four modes over fourteen conversation stages was more than the game needed.
Explore duplicated the deck on the title screen and the lesson's question-taking.
Sparring was a second scoring game with its own verdict that had never had a
simulated eval or a spoken playtest. Fewer modes also means fewer to carry
through the tap-to-talk change that follows.

## Approaches

- **Remove (chosen).** The stages, tools, screens, fixtures, tests and docs for
  both modes come out. The bot's instructions get shorter, and asking for either
  by voice gets the two remaining choices offered.
- **Hide.** Take them off the menu and leave the code. Quicker, but the bot would
  still start a sparring session when asked, and the unused code would have to be
  kept working.

## What the player sees

- The menu offers LEARN and DEBATE.
- Each card's ladder has two rungs, LEARN → DEBATE.
- The lesson report offers: debate it, the lesson again, the menu.
- The deck on the title screen stays: browsing the twelve cards before starting.
- Debate and Learn play as before, cross-examination included.

## What goes

- **Flow:** `spar_setup`, `sparring`, `spar_verdict`, `explore`.
- **Tools:** `take_position`, `answer_heard`, `show_theory`, `spar_this`, and the
  `emit_question` pre-action.
- **Judge:** the examination's answer scoring and its finding.
- **State:** the `sparring` and `explore` stages and modes, the examiner's name,
  the hold-at-fifty rule, and the snapshot's `focus` field.
- **Client:** the explore route, the examination wording, both fixture sets, the
  SPAR rung.

## What stays that Sparring shared

Learn's check scores a single GRASP bar with the same one-bar path Sparring used
(`apply_answer`, `set_solo`, `set_question`, `answer_complete`). That path stays,
now with the tutor as its only user.
