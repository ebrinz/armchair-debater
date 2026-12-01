# Cloudflare Deployment — Design

**Date:** 2026-11-27 · **Status:** approved in conversation 2026-11-27, with
the scope in "First deploy" below · **Builds on:** everything shipped through
`eb8ac58`; the game itself is not changed here.

**Deployed 2026-12-01** at `armchair-debater.armchair-debater-cloudflare.workers.dev`,
behind Access (one-time PIN, an email allow-list). What the build found that
this document did not know:

- **Aura-1, not Aura-2.** The gateway's websocket refuses Aura-2; the voice is
  Aura-1's `zeus`. Its socket goes mute after about five idle seconds, so the bot
  sends a blank line every three.
- **Access must be a hostname application.** The Worker's own Access switch
  blocks WebSockets.
- **Containers need the Workers Paid plan**, and `max_instances` is not
  supported, so the cap of three games is the Worker's own (the Lobby).
- **A cold start is about 24 seconds.**
- **Still unverified:** a spoken session (no unified-billing credits yet), the
  evals under the Cloudflare model, and the spend limit on the gateway.

## First deploy (the author's decision, 2026-11-27)

Stand the deployment up now and choose models later:

- **LLM:** OpenAI through unified billing. `openai/gpt-5.4-mini` (designer's
  pick: tool calling is documented for it and its examples show no reasoning
  tokens). `gpt-4.1` is the fallback if it misbehaves.
- **Speech:** Deepgram on Workers AI: Nova-3 in, Aura-2 out, voice `atlas`
  (designer's pick, the only male voice described as mature; one environment
  variable to change).
- **Auth:** Cloudflare Access with an email allow-list.
- **Where:** live in the author's Cloudflare account
  `18371f32e044036e0c5e05ecfeaa4f25`, on its `workers.dev` hostname unless the
  account has a domain the author prefers. A runbook for repeating it in the
  owner's account is still written.
- **Both bake-offs are deferred** to a later project. Their sections below are
  kept as that project's brief. The sentence-at-a-time voice adapter is not
  built now.
- **No separate spike.** The three untested facts are checked at the first
  build step that touches each, on the author's machine, before anything is
  deployed: tool calls through Cloudflare's chat endpoint, then Nova-3 and
  Aura-2 over the gateway WebSocket, then a spoken session over the WebSocket
  transport. A failure at any of them stops the build and goes to the author.
- **Tooling:** the `wrangler` CLI only. No plugin or skill is installed.

## Intent

Put the game as it stands today on the internet, privately, in a form that
someone other than its author can own and run without effort: one Cloudflare
account, one bill, one credential, a login wall in front. Then go back to
gameplay.

The owner is a non-technical person the author is setting this up for. "Without
effort" means: they top up one Cloudflare credit wallet and add or remove
players' email addresses. They hold no OpenAI, Gradium, ElevenLabs or Deepgram
account.

## Goals

- The four modes play end to end, by voice, from a Cloudflare URL.
- Every running cost is on the Cloudflare bill: hosting, the LLM, speech-to-text,
  text-to-speech.
- Only people on an email allow-list can reach the site or start a session.
- A forgotten tab cannot run up the bill: sessions have a hard length cap and
  the number of simultaneous sessions is capped.
- Local play (`./armchair`), the evals and the playtests keep working exactly
  as they do now, on the providers they use now.
- The voice can be upgraded later by configuration, without touching the game.

## Non-goals

- Public launch: no bot check, no per-visitor rate limiting, no privacy page.
  The login wall stands in for all three.
- Phone layouts, gameplay fixes, new features, the missing Explore and Sparring
  playtests. These are the next project.
- Matching The Armchair voice. A catalogue voice is accepted for now.
- Removing Pipecat Cloud files (`pcc-deploy.toml`, the existing `Dockerfile`).
  They stay; this adds a second deploy target beside them.
- CI/CD. Deploys are one command run by hand.

## Anti-goals

- A second vendor account or key the owner must manage.
- A rewrite of the flow, judge, scorer or state contract.
- Any code change that makes the local Gradium + General Compute setup behave
  differently. Prompt wording is the one shared thing: see "Prompts" below.

## Constraints (from Cloudflare's and Pipecat's docs, 2026-11-27; untested)

- Cloudflare Containers accept no inbound UDP. Traffic reaches a container only
  through a Worker and a Durable Object, as HTTP or WebSocket. So the browser
  cannot use the current peer-to-peer WebRTC transport there.
- Containers must be `linux/amd64`. A rollout or host restart can stop a running
  instance.
- Only Deepgram's models hosted on Workers AI (Nova-3, Aura-1, Aura-2) give
  *streaming* speech on Cloudflare's bill. Aura-2 has 40 fixed voices, none
  described as elderly or gravelly.
- Other text-to-speech models are on Cloudflare's bill (`keySource: "Unified"`)
  but return a finished audio file per request: ElevenLabs Flash v2.5 (any
  `voice_id`, $0.05 per 1k characters), Inworld TTS-2 (95 fixed voices, $0.025),
  MiniMax Speech 2.8, xAI Grok TTS, OpenAI TTS-1, Gemini TTS. They are usable
  live only sentence by sentence, if each sentence comes back fast enough.
- Real-time WebSocket routes to ElevenLabs, OpenAI Realtime, Gemini Live and
  Cartesia all need the provider's own key. Gradium is not on Cloudflare.
- The LLM catalogue (2026-11-27) includes current OpenAI, Anthropic and Google
  models through one endpoint. No page publishes time-to-first-token. Some
  newer models reason by default or are Responses-API only, which does not fit
  Pipecat's chat-completions service or a one-second first word.
- Pipecat 1.11 ships no Cloudflare service. `OpenAILLMService` takes a
  `base_url` and `default_headers`; the Deepgram services take URL overrides but
  send `Authorization: Token …` and build Deepgram-shaped URLs, where Cloudflare
  wants `cf-aig-authorization` and
  `wss://gateway.ai.cloudflare.com/v1/{account}/{gateway}/workers-ai?model=…`.
- Unified billing: a prepaid credit wallet, 5% fee on purchases, provider prices
  passed through, auto top-up and per-gateway spend limits. Lists OpenAI,
  Anthropic, Google, xAI, Groq, plus Workers AI models.
- The prompts and the judge's JSON were tuned on `deepseek-v3.2`.

## Approaches considered

1. **The Pipecat container on Cloudflare Containers, all models on Cloudflare's
   bill, catalogue voice. Chosen.** Keeps every line of game logic and the whole
   test loop. Costs: a new browser transport, two thin speech adapters, a new
   image, a Worker. The owner gets exactly one bill.
2. **The same, but text-to-speech on Gradium or a designed ElevenLabs voice.**
   Keeps the character's voice. Rejected for now because it gives the owner a
   second account and key. Left open by design: it is a provider switch away.
3. **Rebuild on Cloudflare's Agents SDK voice (`withVoice`).** Beta, TypeScript
   only, also WebSocket audio, no equivalent of Pipecat Flows or the eval
   harness. Rejected: a rewrite of about 3,600 lines of server code and its
   tests for no gain in audio quality or billing.

The author chose approach 1 on 2026-11-27, with the voice pipeline to be
matured later if needed.

## Design

### Shape

```
browser ──HTTPS/WSS──> Cloudflare Access (email login)
                          │
                          ▼
                       Worker ── static assets: the built arcade (client/dist)
                          │
                          ├─ POST /start      → picks a session id, wakes a container
                          └─ WSS  /ws/{id}    → Durable Object → that session's container
                                                   │
                                   Pipecat bot (bot.py, one session per container)
                                                   │ outbound only
                              ┌────────────────────┼─────────────────────┐
                              ▼                    ▼                     ▼
                       LLM: /ai/v1 chat     STT: Workers AI        TTS: Workers AI
                       (unified billing)    Deepgram, gateway WSS  Deepgram Aura, gateway WSS
```

One origin. One container per session, so a crash or a cap ends one game and
nobody else's. Everything the bot calls is authenticated with a single
Cloudflare API token, held as a Worker secret and passed to the container as an
environment variable when it starts.

### Server changes (`server/`)

- **`providers.py` gains a `cloudflare` value for both switches.** Nothing
  existing is removed or re-defaulted.
  - `LLM_PROVIDER=cloudflare`: an `LLMConfig` whose base URL is the account's
    `/ai/v1` endpoint, whose key is the Cloudflare token, and which carries the
    `cf-aig-gateway-id` header. `LLMConfig` grows a field for extra headers;
    `make_llm`, `judge.py` and `warmup.py` pass it through. The model comes from
    `CLOUDFLARE_LLM_MODEL`.
  - `SPEECH_PROVIDER=cloudflare`: `make_stt()` returns a thin subclass of
    Pipecat's Deepgram speech-to-text service that overrides only how the
    connection is opened (URL and auth header). `make_tts()` returns whichever
    text-to-speech adapter won the voice bake-off below: the same kind of thin
    Deepgram subclass for Aura-2, or a small sentence-at-a-time HTTP service
    for a file-returning model. Only the winner is built; the others are spike
    code and are thrown away. Adapters live in one new module,
    `cloudflare_speech.py`. The model and voice come from
    `CLOUDFLARE_TTS_MODEL` and `CLOUDFLARE_TTS_VOICE`.
  - `voices()` learns the Cloudflare names so the judge can have a voice of
    their own later; unset, the house reads the verdict, as now.
- **A WebSocket transport entry in `bot.py`'s `transport_params`**, beside
  `webrtc` and `eval`. The pipeline, observers and handlers are not touched.
  Local play stays on WebRTC.
- **A session length cap.** `ARMCHAIR_MAX_SESSION_MINUTES` (unset locally, so
  no change there). At the cap the bot tells the arcade why, through the
  existing `session_lost` message path, and ends the session gracefully.
- **The recorder stays off in the cloud** (`ARMCHAIR_RECORD` unset). No
  transcripts of other people are stored anywhere.
- **Dependencies are split** so the cloud image does not carry the local speech
  models used by evals and playtests.

### Client changes (`client/`)

- The WebSocket transport is added to `config.ts` (the scaffold already has the
  shape for it, unused) and chosen at build time by an environment variable.
  Default builds, `./armchair` and `?mock` are unchanged.
- The cap's message is shown on the title screen the way a lost session is now.

### Cloudflare side (new top-level `cloudflare/` directory)

- A Worker with static assets, a container-backed Durable Object class, and the
  two routes above. It refuses a new session when the concurrency cap is
  reached, with a message the title screen can show.
- `Dockerfile.cloudflare`: a plain Python base, `linux/amd64`, only the runtime
  dependencies.
- The container sleeps soon after its WebSocket closes, so idle costs nothing.
- Cloudflare Access application over the whole hostname, one policy: an email
  allow-list with one-time-PIN login.
- AI Gateway with a monthly spend limit; the wallet on auto top-up is the
  owner's choice.
- An owner's page in the README: how to top up, how to add a player, where to
  see spend, what the caps are and how to change them.

### Prompts

There is one `flow.yaml` and one set of judge prompts, shared by every
provider. They stay shared: no per-provider override mechanism. A prompt fix
made for the new model must leave the suite passing on the default
`deepseek-v3.2` setup too, so each fix is checked on both. If the two models
need opposite wording for the same line, the builder stops and asks the author
instead of inventing a mechanism.

The model is whichever won the LLM bake-off below. If the winner cannot be made
to pass the evals, the builder moves to the runner-up and reports it to the
author.

### Billing, precisely

"One bill" means one Cloudflare account and invoice, paid two ways:

- the Workers Paid plan (a card on file): the Worker, the containers, Access;
- the prepaid credit wallet: the LLM through unified billing and, per
  Cloudflare's 2026-08-07 changelog, Workers AI speech.

The gateway spend limit bounds only the wallet side. Hosting spend is bounded
by the session cap and the concurrency cap (3 sessions × 30 minutes on
`standard-1` is cents). The spike confirms on a real invoice which side speech
lands on; the owner's page says what it found.

### Deferred: the spike and the two bake-offs

*Superseded for the first deploy by "First deploy" at the top: the three
questions in the first table are checked inside the build, and the bake-offs
wait for a later project.*

The spike has not been run. Three facts above are from docs only and each could
change the design, so the plan starts with the spike and stops for the author's
go-ahead on its results; everything after it is provisional until then. Claude
runs it in the author's Cloudflare account, after the author has logged in with
`wrangler login` and loaded some credits. It is throwaway code, kept out of the
repo's history.

| Question | If the answer is no |
|---|---|
| Do Nova-3 and Aura-2 stream over the external gateway WebSocket with a Cloudflare token, in a shape Pipecat's Deepgram parsers accept? | Aura-1 for speech; or the adapters grow a message translator. |
| Do streamed tool calls work through `/ai/v1/chat/completions`, well enough for the flow? | That model drops out of the LLM bake-off. |
| Does one spoken debate over WebSocket, in a container on a half-vCPU instance, sound acceptable and keep up in real time? | A larger instance; if audio is the problem, the TURN-relay or SFU-adapter routes are reopened with the author. |

The spike also runs two bake-offs. Neither winner is chosen on paper.

**LLM bake-off.** Each candidate is called through Cloudflare's chat endpoint
with a real node prompt from `flow.yaml` and its tools, streaming, reasoning
off or at its lowest setting, several times.

| Candidate | Why it is in |
|---|---|
| `anthropic/claude-haiku-5.5` | Cheapest ($0.10 / $0.50 per 1M), built for speed. Tool calling through this endpoint is unconfirmed. |
| `openai/gpt-5.4-mini` | Tools confirmed; examples show no reasoning tokens. |
| `google/gemini-3.5-flash-lite` | Described as low-latency; whether thinking can be switched off is unconfirmed. |
| The newest OpenAI model that supports chat completions with reasoning off | To be identified from the `gpt-6.x` pages; dropped if there is none. |

Measured: time to first token (median and worst), whether the right tool is
called with valid arguments, whether the reply keeps to the voice rules (no
markup, under 70 words). The fastest candidate that gets the tool calls right
goes forward to the full eval suite. Results go to the author as a table.

**Voice bake-off.** Each candidate speaks the same three lines of the
professor's, of different lengths.

| Candidate | Delivery | Voices to try |
|---|---|---|
| Deepgram Aura-2 | Streaming WebSocket | `atlas`, `zeus`, `draco` |
| ElevenLabs Flash v2.5 | A finished file per sentence | Two or three older, gravelly male voices from ElevenLabs' library. Whether Cloudflare's shared key reaches library voices beyond the basic premade set is unconfirmed; the spike finds out. |
| Inworld TTS-2 | A finished file per sentence | Two or three of its 95, chosen by ear |

Measured: delay from sending the text to the first audible sound, per sentence.
The author gets the audio files and the delays and picks by ear. A file-based
voice is only eligible if its first-sentence delay is close to Aura-2's;
"close" is the author's judgement on hearing them.

### Verification

- Unit tests beside `tests/test_providers.py` for the new provider values, the
  headers, and the session cap.
- The full eval suite under `LLM_PROVIDER=cloudflare`, with prompts fixed from
  failing assertions until it passes. Text mode, so no speech cost.
- The existing suite and playtests still pass on the default providers.
- One spoken session per mode against the deployed URL, at the end.
- Access: an address off the allow-list cannot load the page or open a socket.
- The cap: a session left running ends at the limit with the message shown.

## Calls made by the designer (not decided by the author)

- **The LLM may come from any vendor on unified billing**, chosen by the
  bake-off. The author first said "OpenAI via Cloudflare" and has since asked
  about Claude and Gemini; whether it must stay OpenAI is *awaiting the
  author's confirmation*. If it must, the non-OpenAI candidates are dropped.
- **The bake-off candidate lists** above, for both the LLM and the voice.
- **Speech-to-text: Nova-3 with Pipecat's own turn detection**, not Flux. It is
  the documented external path and keeps the tuned interruption rule.
- **Caps: 30 minutes per session, 3 simultaneous sessions, a $50 monthly gateway
  spend limit.** All three are settings the owner's page explains.
- **Instance: `standard-1`** (half a vCPU, 4 GiB), subject to the spike.
- **Done means working in the author's Cloudflare account**, on a `workers.dev`
  hostname with Access over it and preview URLs switched off, plus a runbook
  that repeats the deploy in the owner's account. Moving it to the owner's
  account (and a custom domain, if they have one) is a follow-up the author
  does with the owner. *Awaiting the author's confirmation.*
- **One invoice, two payment mechanisms, is acceptable** (see "Billing,
  precisely").
- **Prompts stay shared across providers**, with both suites kept passing.
- **Design docs stay in `docs/design/`**, where the others are.

## Left to the builder

- The exact Pipecat WebSocket transport classes, serializer and client package,
  verified against the installed version as `AGENTS.md` requires.
- The Worker's code and `wrangler` configuration, written against the current
  Containers API (it changed in 2026: check before writing).
- How the dependency split is expressed in `pyproject.toml`.
- Prompt changes needed for the new model, driven by the evals.
- Wording of the cap and capacity messages, in the game's voice.

## Risks

- **WebSocket audio on poor connections.** Pipecat recommends WebRTC for
  production browsers. Accepted for a private audience; the spike tells us how
  it sounds.
- **A Cloudflare restart ends a game mid-play.** Accepted; the arcade already
  shows why a session was lost.
- **Model drift.** A different LLM will play differently. The evals are the
  guard.
- **Catalogue models change.** One Workers AI model in the research was retired
  a week before this was written. Model names are configuration, never code.
