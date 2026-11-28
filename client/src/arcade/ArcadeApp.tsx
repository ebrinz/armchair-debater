import { RTVIEvent } from '@pipecat-ai/client-js';
import {
  PipecatClientProvider,
  usePipecatClient,
  usePipecatClientMediaTrack,
  usePipecatClientTransportState,
  useRTVIClientEvent,
} from '@pipecat-ai/client-react';
import '@fontsource/press-start-2p';
import '@fontsource/vt323';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { BotAudioOutput } from '@/components/pipecat/bot-audio';

import { DEFAULT_TRANSPORT, TRANSPORT_FACTORIES, TRANSPORT_PROPS } from '../config';
import { usePipecatApp } from '../hooks/use-pipecat-app';
import './arcade.css';
import { decisionBanners, nextSpoken } from './battleText';
import type { Spoken } from './battleText';
import { CrtOverlay } from './components/CrtOverlay';
import { LiveRegion } from './components/LiveRegion';
import { MicToggle } from './components/MicToggle';
import { SfxToggle } from './components/SfxToggle';
import { Stage } from './components/Stage';
import bundledDeck from './fixtures/theory-cards.json';
import { useAudioLevel } from './hooks/useAudioLevel';
import { useSuperFlare } from './hooks/useHitEffects';
import { mockFrame, mockKind, mockLength, mockLevel, mockTalk, startMockReplay } from './mock';
import {
  DEBATE_THIS_LINE,
  MENU_LINE,
  MODE_LINES,
  SPAR_THIS_LINE,
  againLine,
  askLine,
  teachLine,
} from './modes';
import {
  ROUND_LABELS,
  VERSUS_MS,
  lostMessage,
  nextSplash,
  screenFor,
  splashKey,
  startErrorMessage,
} from './screen';
import type { SplashState } from './screen';
import { pickLine } from './selection';
import { DeckScreen } from './screens/DeckScreen';
import { DecisionScreen } from './screens/DecisionScreen';
import { LessonScreen } from './screens/LessonScreen';
import { ModeScreen } from './screens/ModeScreen';
import { FightScreen } from './screens/FightScreen';
import { SelectScreen } from './screens/SelectScreen';
import { TitleScreen } from './screens/TitleScreen';
import { VersusScreen } from './screens/VersusScreen';
import { useArcadeStore } from './store';
import type { TheoryCard } from './types';

/**
 * Transport states that mean the bot is live, and the ones that mean an
 * attempt is in flight. Both mirror the scaffold's own reading of the
 * transport in src/components/pipecat/connect-button.tsx (DISCONNECT_STATES
 * at line 139, TRANSITIONAL_STATES at line 130); `connected` is the narrower
 * of the two so the title screen can show CONNECTING… while it happens.
 */
const LIVE_STATES = ['connected', 'ready'];
const BUSY_STATES = ['initializing', 'authenticating', 'authenticated', 'connecting'];

/**
 * What the polite live region says on each screen. On the fight screen the
 * round banner and the hit lines are read here rather than from a second live
 * region — the same words, once, in the order they appear on screen;
 * `fightText` is worked out by the view, which knows what was last read out.
 */
const announce = (
  screen: ReturnType<typeof screenFor>,
  snapshot: ReturnType<typeof useArcadeStore.getState>['snapshot'],
  fightText: string
): string => {
  if (screen === 'title') return '';
  if (!snapshot) return ROUND_LABELS.mode;
  if (screen === 'fight') return fightText;
  if (screen === 'versus') {
    return `${snapshot.user.theory_name ?? 'You'} versus ${snapshot.bot.theory_name ?? 'the house'}`;
  }
  if (screen === 'lesson' && snapshot.lesson) {
    const { step, of, title } = snapshot.lesson;
    return `${ROUND_LABELS.lesson}. Step ${step} of ${of}, ${title}`;
  }
  const lines = [ROUND_LABELS[snapshot.stage]];
  if (screen === 'decision' && snapshot.verdict) {
    lines.push(...decisionBanners(snapshot), snapshot.verdict.rationale);
  }
  return lines.filter(Boolean).join('. ');
};



interface ViewProps {
  connected: boolean;
  busy: boolean;
  error: string | null;
  onStart: () => void;
  /** Live audio levels, 0..1. Zero on every path with no Pipecat client. */
  userLevel?: number;
  botLevel?: number;
  mock?: boolean;
  /** Says a line to the bot, as if the player had typed it. Every button in the
   *  UI comes down to this: a pick, a mode, a rematch, the way back to the menu. */
  say: (line: string) => void;
  /** Opens or shuts the microphone. Given, the MIC toggle is shown; the view
   *  owns the state and applies it whenever a session is live. */
  onMic?: (on: boolean) => void;
}

const noMic = () => {};

/**
 * The arcade root: the stage, whichever screen the server's state calls for,
 * and the CRT. The screen is never stored — `screenFor` derives it.
 */
const ArcadeView = ({
  connected,
  busy,
  error,
  onStart,
  say,
  userLevel = 0,
  botLevel = 0,
  mock = false,
  onMic,
}: ViewProps) => {
  const snapshot = useArcadeStore((s) => s.snapshot);
  // The mute outlives a session: set on the title screen it holds for the game,
  // and the label says so. Applied once a session is live, since the client's
  // transport only has a microphone then.
  const [micOn, setMicOn] = useState(true);
  useEffect(() => {
    if (connected) onMic?.(micOn);
  }, [connected, micOn, onMic]);
  const cards = useArcadeStore((s) => s.cards);
  const hitCount = useArcadeStore((s) => s.hitCount);

  // The versus splash is the one screen that needs time as well as state: see
  // `nextSplash`. Applied during render like `spoken` below; the timer only
  // ever ends a hold, so it cannot fight the server's state.
  const [splash, setSplash] = useState<SplashState>({ seen: null, holding: null });
  const splashed = nextSplash(splash, splashKey(snapshot));
  if (splashed !== splash) setSplash(splashed);
  const holding = splash.holding;
  useEffect(() => {
    if (!holding) return;
    const timer = window.setTimeout(
      () => setSplash((state) => ({ ...state, holding: null })),
      VERSUS_MS
    );
    return () => window.clearTimeout(timer);
  }, [holding]);

  // The deck is the one screen the server has no say in: it is a view of the
  // title screen, reachable only before connecting. It reads the cards the
  // server sent if there are any, and otherwise the copy bundled with the client
  // (a server test pins that copy to the real cards).
  const [browsing, setBrowsing] = useState(false);
  const deck = cards.length > 0 ? cards : (bundledDeck as { cards: TheoryCard[] }).cards;

  const fromState = screenFor(connected, snapshot);
  const screen = holding && fromState === 'fight' ? 'versus' : fromState;
  // The fire belongs to the stage, which is mounted here rather than in the
  // fight screen, so the super-effective flare is lifted to this level.
  const flare = useSuperFlare(hitCount, snapshot?.last_hit ?? null);

  // What the live region last read out, and the words that went with it, so a
  // stage change reads the banner and a hit within the same stage does not.
  // `nextSpoken` is a render-time update — React re-renders straight after a
  // state change made during render — but it is pure and returns the SAME
  // object when nothing changed, so this bails out via setState's own
  // Object.is check instead of re-deriving (and losing) the text on every
  // render. See its doc comment for the regression that shape guards against.
  const [spoken, setSpoken] = useState<Spoken>({ announced: null, text: '' });
  const advanced = nextSpoken(spoken, snapshot, hitCount);
  if (advanced !== spoken) setSpoken(advanced);

  return (
    <div className="arcade">
      <Stage
        dim={screen !== 'fight'}
        fire={screen === 'decision' ? 'dim' : flare && screen === 'fight' ? 'flare' : 'idle'}
      />
      <div className="arcade-screen">
        {screen === 'title' && !browsing && (
          <TitleScreen
            onStart={onStart}
            onDeck={() => setBrowsing(true)}
            busy={busy}
            error={error}
          />
        )}
        {screen === 'title' && browsing && (
          <DeckScreen cards={deck} onBack={() => setBrowsing(false)} />
        )}
        {screen === 'mode' && (
          <ModeScreen chosen={snapshot?.mode ?? null} onMode={(mode) => say(MODE_LINES[mode])} />
        )}
        {screen === 'select' && (
          <SelectScreen
            snapshot={snapshot}
            cards={cards}
            solo={snapshot?.mode === 'sparring' || snapshot?.mode === 'learn'}
            learn={snapshot?.mode === 'learn'}
            onPick={(mine, house) =>
              say(snapshot?.mode === 'learn' ? teachLine(mine.name) : pickLine(mine, house))
            }
          />
        )}
        {screen === 'lesson' && snapshot && (
          <LessonScreen snapshot={snapshot} cards={deck} botLevel={botLevel} />
        )}
        {screen === 'explore' && (
          <DeckScreen
            cards={deck}
            follow={snapshot?.focus ?? null}
            onAsk={(card) => say(askLine(card.name))}
            onBack={() => say(MENU_LINE)}
          />
        )}
        {screen === 'versus' && snapshot && <VersusScreen snapshot={snapshot} cards={cards} />}
        {screen === 'fight' && snapshot && (
          <FightScreen
            snapshot={snapshot}
            hitCount={hitCount}
            userLevel={userLevel}
            botLevel={botLevel}
            mock={mock}
          />
        )}
        {screen === 'decision' && snapshot && (
          <DecisionScreen
            snapshot={snapshot}
            onRematch={() => say(againLine(snapshot.mode))}
            onMenu={() => say(MENU_LINE)}
            onSpar={() => say(SPAR_THIS_LINE)}
            onDebate={() => say(DEBATE_THIS_LINE)}
            userLevel={userLevel}
            botLevel={botLevel}
            mock={mock}
          />
        )}
      </div>
      <LiveRegion
        text={
          screen === 'title' && browsing
            ? 'The deck. Twelve theories of consciousness.'
            : announce(screen, snapshot, spoken.text)
        }
      />
      <CrtOverlay />
      <SfxToggle />
      {onMic && <MicToggle on={micOn} onToggle={() => setMicOn(!micOn)} />}
    </div>
  );
};

/**
 * Lives inside PipecatClientProvider: feeds every server message to the store,
 * reads the transport, and forgets the debate when the session ends.
 */
const ArcadeSession = ({
  error,
  onStart,
}: {
  error: string | null;
  onStart: () => void;
}) => {
  const receive = useArcadeStore((s) => s.receive);
  const clear = useArcadeStore((s) => s.clear);
  const lost = useArcadeStore((s) => s.lost);
  const dismissLost = useArcadeStore((s) => s.dismissLost);

  // The scaffold's console hands this callback the message body unwrapped
  // (console.tsx:380-385), so it is passed straight to the store, which
  // ignores anything that is not one of the two messages it knows.
  useRTVIClientEvent(
    RTVIEvent.ServerMessage,
    useCallback((data: unknown) => receive(data), [receive])
  );

  // usePipecatClient() -> PipecatClient | undefined
  // (node_modules/@pipecat-ai/client-react/dist/index.d.ts:360); sendText is
  // PipecatClient.sendText(content, options?) => Promise<void>
  // (node_modules/@pipecat-ai/client-js/dist/index.d.ts:1278), called the same
  // way by the scaffold at src/components/pipecat/text-input.tsx:187.
  const client = usePipecatClient();
  const say = useCallback(
    (line: string) => {
      void client?.sendText(line);
    },
    [client]
  );
  // PipecatClient.enableMic(enable: boolean): void
  // (node_modules/@pipecat-ai/client-js/dist/index.d.ts:1214).
  const onMic = useCallback((on: boolean) => client?.enableMic(on), [client]);

  const transportState = usePipecatClientTransportState();
  const connected = LIVE_STATES.includes(transportState);
  const busy = BUSY_STATES.includes(transportState);

  // usePipecatClientMediaTrack(trackType, participantType) -> MediaStreamTrack | null
  // (node_modules/@pipecat-ai/client-react/dist/index.d.ts:363; the scaffold
  // uses the same call for the bot at src/components/pipecat/bot-audio.tsx:60).
  // These hooks need the provider, so they live here and not in ArcadeView,
  // which also renders on the ?mock and still-booting paths.
  const userLevel = useAudioLevel(usePipecatClientMediaTrack('audio', 'local'));
  const botLevel = useAudioLevel(usePipecatClientMediaTrack('audio', 'bot'));

  useEffect(() => {
    if (!connected) clear();
    // The reason the last session ended stays on the title screen until the
    // next one is live: a failed start keeps it, and adds its own error.
    else dismissLost();
  }, [connected, clear, dismissLost]);

  return (
    <>
      <ArcadeView
        connected={connected}
        busy={busy}
        error={error ?? (lost ? lostMessage(lost) : null)}
        onStart={onStart}
        say={say}
        userLevel={userLevel}
        botLevel={botLevel}
        onMic={onMic}
      />
      <BotAudioOutput />
    </>
  );
};

export const ArcadeApp = () => {
  const mock = useMemo(
    () => new URLSearchParams(window.location.search).has('mock'),
    []
  );
  // `?mock` replays the debate; `?mock=sparring` and `?mock=explore` the others.
  const kind = useMemo(() => mockKind(window.location.search), []);
  // `?frame=n` pins one fixture frame; `?talk=bot|user` gives that side a fake voice.
  const frame = useMemo(() => mockFrame(window.location.search, mockLength(kind)), [kind]);
  const talk = useMemo(() => mockTalk(window.location.search), []);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!mock || !talk) return;
    const timer = window.setInterval(() => setNow(performance.now()), 50);
    return () => window.clearInterval(timer);
  }, [mock, talk]);
  const fakeLevel = mock && talk ? mockLevel(now) : 0;

  const app = usePipecatApp({
    transportType: DEFAULT_TRANSPORT,
    transportFactory: TRANSPORT_FACTORIES[DEFAULT_TRANSPORT],
    ...TRANSPORT_PROPS[DEFAULT_TRANSPORT],
    initDevicesOnMount: false,
  });

  const { connect } = app;
  const onStart = useCallback(() => {
    void connect();
  }, [connect]);

  // Bumped by the mock rematch: the effect below stops the running replay and
  // starts a fresh one from the title of the fixture.
  const [replay, setReplay] = useState(0);
  useEffect(() => {
    if (!mock) return;
    return startMockReplay(kind, frame);
  }, [mock, kind, frame, replay]);

  // ?mock replays the fixtures with no server and no client of any kind.
  if (mock) {
    // No provider on this path, so nothing is sent: what would have been said
    // is logged, and asking for another go, or for the menu, replays the fixture
    // instead of asking the bot.
    return (
      <ArcadeView
        connected
        busy={false}
        error={null}
        onStart={() => {}}
        say={(line) => {
          console.info(line);
          if (line === MENU_LINE || line === againLine(kind)) setReplay((n) => n + 1);
        }}
        userLevel={talk === 'user' ? fakeLevel : 0}
        botLevel={talk === 'bot' ? fakeLevel : 0}
        mock
        onMic={noMic}
      />
    );
  }

  // The transport module is still loading; show the title screen, mid-boot.
  if (!app.client) {
    return (
      <ArcadeView
        connected={false}
        busy
        error={startErrorMessage(app.error)}
        onStart={() => {}}
        say={() => {}}
      />
    );
  }

  return (
    <PipecatClientProvider client={app.client}>
      <ArcadeSession error={startErrorMessage(app.error)} onStart={onStart} />
    </PipecatClientProvider>
  );
};
