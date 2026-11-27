# Cloudflare Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The game as it stands, live in Cloudflare account `18371f32e044036e0c5e05ecfeaa4f25` behind an email allow-list, with every model call on Cloudflare's bill.

**Architecture:** One Worker serves the built arcade and routes each session to its own Pipecat container over a WebSocket. The bot gains a `cloudflare` value for both provider switches (OpenAI through `/ai/v1`, Deepgram Nova-3 and Aura-2 through the AI Gateway WebSocket) and a WebSocket transport entry; nothing existing is re-defaulted. Cloudflare Access sits over the whole hostname.

**Tech Stack:** Pipecat 1.11.0 (Python 3.12, uv), React/Vite client, Cloudflare Workers + Containers + Durable Objects (TypeScript, `wrangler` 4.166), Cloudflare Access, AI Gateway unified billing, Podman for image builds.

**Spec:** [`2026-11-27-cloudflare-deploy-design.md`](2026-11-27-cloudflare-deploy-design.md). Its "First deploy" section governs; the bake-off sections are deferred and not built here.

## Global Constraints

- `LLM_PROVIDER` and `SPEECH_PROVIDER` keep their current defaults. With no new variable set, `./armchair`, the evals and the playtests behave exactly as at `eb8ac58`.
- LLM model `openai/gpt-5.4-mini`, fallback `openai/gpt-4.1`. STT model `@cf/deepgram/nova-3`. TTS model `@cf/deepgram/aura-2-en`, voice `atlas`. All four are environment values, never literals outside `providers.py` defaults.
- One credential: `CLOUDFLARE_API_TOKEN`. Account id from `CLOUDFLARE_ACCOUNT_ID`. Gateway id from `CLOUDFLARE_GATEWAY_ID`, default `default`.
- Caps: 30 minutes per session, 3 simultaneous sessions, $50 monthly gateway spend limit.
- `flow.yaml` and the judge prompts stay shared. A prompt edit must leave the suite passing on the default providers too. If the two models need opposite wording, stop and ask the author.
- No recorder in the cloud: `ARMCHAIR_RECORD` is never set in the container.
- The image is `linux/amd64` and carries no local speech models.
- Every Pipecat class, import path and parameter is confirmed against the installed 1.11.0 source (`server/.venv/lib/python3.12/site-packages/pipecat/`) before it is written, as `AGENTS.md` §3 requires. Every Cloudflare Containers API name is confirmed against <https://developers.cloudflare.com/containers/llms-full.txt> before it is written: the API changed in 2026.
- The three checkpoints (end of Tasks 1, 2, 3) are gates. A failure stops the build and goes to the author with what was observed.
- Commit after each task on `debate-mode`; push at the milestones marked.

## Needed from the author before the task that uses it

| What | Used by |
|---|---|
| A Cloudflare API token for the account with **Workers AI: Read** and **AI Gateway: Run**, exported as `CLOUDFLARE_API_TOKEN`, and unified-billing credits loaded | Task 1 checkpoint onward |
| `wrangler login` in an interactive terminal (`! npx wrangler login`), on the Workers Paid plan | Task 6 |
| The email addresses for the allow-list | Task 7 |
| Ears: one spoken session at the Task 3 checkpoint and one per mode at Task 7 | Tasks 3, 7 |

## Review Focus

1. **The Cloudflare token is missing, wrong, or out of credits.** Expect: the bot refuses to start with a message naming `CLOUDFLARE_API_TOKEN`, or the arcade shows a lost-session reason; never a bot that connects and sits silent. Pinned in Tasks 1 and 2.
2. **A fourth player presses START while three games are running.** Expect: the title screen says the study is full; no container is started. Pinned in Task 6.
3. **A session reaches 30 minutes mid-sentence.** Expect: the arcade shows why, the session ends once, and PRESS START works again. Pinned in Task 4.
4. **The container is still booting when the browser opens its socket.** Expect: the connection waits or retries and the game starts; no blank title-screen error on a cold start. Pinned in Task 6.
5. **A second tab, or a replayed `/start` response, tries to join a running session.** Expect: refused; the first player's game is undisturbed. Pinned in Task 6.

---

### Task 1: `LLM_PROVIDER=cloudflare`

**Files:**
- Modify: `server/providers.py`, `server/bot.py` (`make_llm`), `server/judge.py:133`, `server/warmup.py:32`, `server/.env.example`
- Test: `server/tests/test_providers.py`, `server/tests/test_judge.py`, `server/tests/test_warmup.py`

**Interfaces:**
- Produces: `LLMConfig.headers: dict[str, str]` (default empty); `LLM_PROVIDERS = ("general_compute", "openai", "cloudflare")`; `providers.cloudflare_account() -> str` and `providers.cloudflare_gateway() -> str` (the latter defaults to `"default"`); env `CLOUDFLARE_LLM_MODEL`.

- [ ] **Step 1: Write the failing tests** in `test_providers.py` (add the four `CLOUDFLARE_*` names to `PROVIDER_VARS`):

```python
def test_cloudflare_llm_points_at_the_account_endpoint(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "cloudflare")
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "cf-token")
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "acct123")
    config = providers.llm_config()
    assert config.provider == "cloudflare"
    assert config.base_url == "https://api.cloudflare.com/client/v4/accounts/acct123/ai/v1"
    assert config.model == "openai/gpt-5.4-mini"
    assert config.require_key() == "cf-token"
    assert config.headers == {"cf-aig-gateway-id": "default"}

def test_cloudflare_llm_model_and_gateway_come_from_env(monkeypatch):
    # CLOUDFLARE_LLM_MODEL=openai/gpt-4.1, CLOUDFLARE_GATEWAY_ID=armchair
    # -> config.model == "openai/gpt-4.1"; config.headers == {"cf-aig-gateway-id": "armchair"}

def test_cloudflare_without_an_account_id_is_an_error(monkeypatch):
    # LLM_PROVIDER=cloudflare, token set, no CLOUDFLARE_ACCOUNT_ID
    # -> pytest.raises(RuntimeError, match="CLOUDFLARE_ACCOUNT_ID")

def test_cloudflare_limits_use_max_completion_tokens(monkeypatch):
    # config.limits(400, temperature=0.1) == {"max_completion_tokens": 400}

def test_other_providers_send_no_extra_headers(monkeypatch):
    # general_compute and openai: config.headers == {}
```

In `test_judge.py` and `test_warmup.py`, one test each: with `LLM_PROVIDER=cloudflare`, the `AsyncOpenAI` client is constructed with `default_headers={"cf-aig-gateway-id": "default"}` (patch `AsyncOpenAI` as the existing tests in those files do).

- [ ] **Step 2: Run** `cd server && uv run pytest tests/test_providers.py tests/test_judge.py tests/test_warmup.py -q`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Add the `cloudflare` branch to `llm_config()`, the `headers` field, and the two helpers. `limits()` treats `cloudflare` as it treats `openai`. Pass `default_headers=config.headers or None` at the three client constructions (`make_llm` uses `QuietOpenAILLMService(default_headers=…)`; confirm the parameter name in `pipecat/services/openai/base_llm.py`). Update the module docstring and `.env.example` (commented, like the OpenAI block).
- [ ] **Step 4: Run** `uv run pytest -q`. Expected: all pass, 312 plus the new ones.
- [ ] **Step 5: Commit** `feat(providers): LLM_PROVIDER=cloudflare, the LLM on Cloudflare's bill`.
- [ ] **Step 6: Checkpoint (gate; needs the token).** Write a throwaway script in the scratchpad that calls the endpoint with the `openai` client, `stream=True`, the `mode_select` node's messages and the `choose_mode` tool schema from `flow.yaml`, user line "Let's debate.". Run it five times. Pass: every run streams a `choose_mode` tool call with `{"mode": "debate"}`; report median and worst time to first token. If tool calls fail or first token exceeds 2 s at the median, repeat with `CLOUDFLARE_LLM_MODEL=openai/gpt-4.1` and report both to the author.
- [ ] **Step 7: Evals.** `LLM_PROVIDER=cloudflare uv run pipecat eval suite evals/suite.yaml` (judge on local Ollama, `-t 120`, per the project memory). Fix prompts from failing assertions; after any prompt edit, re-run the suite on the default providers as well. Commit prompt fixes separately as `fix(flow): …`. Pass: both suites green. **Push.**

### Task 2: `SPEECH_PROVIDER=cloudflare`

**Files:**
- Create: `server/cloudflare_speech.py`, `server/tests/test_cloudflare_speech.py`
- Modify: `server/providers.py` (`SPEECH_PROVIDERS`, `make_stt`, `make_tts`, `voices`), `server/pyproject.toml` and `server/uv.lock` (add the `deepgram` extra: it is not installed today, and `DeepgramTTSService` needs it), `server/.env.example`, `server/tests/test_providers.py`

**Interfaces:**
- Consumes: `providers.cloudflare_account()`, `providers.cloudflare_gateway()` from Task 1.
- Produces:
  - `cloudflare_speech.gateway_url(account: str, gateway: str, model: str, **params: str | int) -> str` returning `wss://gateway.ai.cloudflare.com/v1/{account}/{gateway}/workers-ai?model={model}&…` with params URL-encoded in the order given.
  - `cloudflare_speech.auth_headers(token: str) -> dict[str, str]` returning `{"cf-aig-authorization": f"Bearer {token}"}`.
  - `class CloudflareSTTService(WebsocketSTTService)` with `__init__(self, *, token: str, account: str, gateway: str, model: str = "@cf/deepgram/nova-3", **kwargs)`.
  - `class CloudflareTTSService(DeepgramTTSService)` with `__init__(self, *, token: str, account: str, gateway: str, model: str = "@cf/deepgram/aura-2-en", voice: str = "atlas", **kwargs)`.
  - Env: `CLOUDFLARE_STT_MODEL`, `CLOUDFLARE_TTS_MODEL`, `CLOUDFLARE_TTS_VOICE`, `CLOUDFLARE_JUDGE_VOICE`.

- [ ] **Step 1: Probe first (gate; needs the token).** Before any service code, two throwaway scripts in the scratchpad using `websockets`:
  - STT: open `gateway_url(…, "@cf/deepgram/nova-3", encoding="linear16", sample_rate=16000, interim_results="true")`, stream a 16 kHz mono WAV of a spoken sentence (synthesize one with the repo's Kokoro, as `playtest/speech.py` does), print every message received.
  - TTS: open the URL for `@cf/deepgram/aura-2-en` with `encoding=linear16&sample_rate=24000` and the voice, send `{"type":"Speak","text":"…"}` then `{"type":"Flush"}`, save the binary frames to a WAV, print the JSON messages and the delay to the first audio frame.

  Record in the task notes: the exact query parameter that selects the voice, whether the header needs the `Bearer ` prefix, the result message shape, and the first-audio delay. Pass: transcripts arrive with `is_final`, and playable audio arrives for Aura-2. If Aura-2 does not stream here, retry with `@cf/deepgram/aura-1`; if neither does, stop and report.
- [ ] **Step 2: Write the failing tests** in `test_cloudflare_speech.py`:

```python
def test_gateway_url_names_the_account_gateway_and_model():
    url = gateway_url("acct123", "default", "@cf/deepgram/nova-3", encoding="linear16", sample_rate=16000)
    assert url == ("wss://gateway.ai.cloudflare.com/v1/acct123/default/workers-ai"
                   "?model=%40cf%2Fdeepgram%2Fnova-3&encoding=linear16&sample_rate=16000")

def test_auth_headers_carry_only_the_cloudflare_token():
    assert auth_headers("cf-token") == {"cf-aig-authorization": "Bearer cf-token"}
```

(Adjust the two expected literals to what Step 1 proved, and say so in the commit.) Then, with a fake websocket in the style of the repo's existing service tests:
  - STT: a final result message pushes one `TranscriptionFrame` with the transcript; an interim pushes an `InterimTranscriptionFrame`; an empty transcript pushes nothing; audio handed to `run_stt` is sent as binary.
  - STT and TTS: a handshake refused with HTTP 401 pushes an error frame whose text names `CLOUDFLARE_API_TOKEN` and leaves the service not usable (`is_usable` false), so `bot.session_lost` reports it.
  - TTS: the connect URL is the gateway URL with the model and voice, and the headers are `auth_headers(token)`, with no `Authorization: Token` header.

  In `test_providers.py`: `SPEECH_PROVIDER=cloudflare` builds the two classes with the env values; missing `CLOUDFLARE_API_TOKEN` raises `RuntimeError` naming it; `voices()` returns `{"house": …, "judge": …}` only when `CLOUDFLARE_JUDGE_VOICE` is set and differs from the house voice.
- [ ] **Step 3: Run** the two test files. Expected: FAIL.
- [ ] **Step 4: Implement.** `CloudflareTTSService` overrides only `_connect_websocket` (the parent's is at `pipecat/services/deepgram/tts.py`, building `{base_url}/v1/speak` with `Authorization: Token`); everything else, including the `Speak`/`Flush`/`Clear` handling, is inherited. `CloudflareSTTService` is written on `WebsocketSTTService` (`pipecat/services/stt_service.py:1008`), because 1.11's `DeepgramSTTService` connects through the Deepgram SDK and cannot be given this URL or header; model its connect, receive loop, keepalive (`{"type":"KeepAlive"}` every 5 s) and frame pushing on `DeepgramSTTService._on_message` and on the repo's simplest websocket STT, `pipecat/services/gradium/stt.py`. Wire both into `providers.py` with lazy imports, as the other providers are.
- [ ] **Step 5: Run** `uv run pytest -q`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(providers): SPEECH_PROVIDER=cloudflare, Nova-3 and Aura-2 on Workers AI`.
- [ ] **Step 7: Checkpoint (gate).** With `LLM_PROVIDER=cloudflare SPEECH_PROVIDER=cloudflare` in `server/.env`: `./armchair --playtest debate_happy --real-speech`. Pass: the scenario passes the rules checker. Restore `.env` afterwards. **Push.**

### Task 3: WebSocket transport, bot and browser

**Files:**
- Modify: `server/bot.py` (`transport_params`), `server/pyproject.toml` (add the `websocket` extra), `client/src/config.ts`, `client/package.json`, `client/env.example`
- Test: `server/tests/test_transports.py` (create), `client/src/arcade/__tests__/config.test.ts` (create)

**Interfaces:**
- Produces: transport key `"websocket"` in `bot.py`; client build variable `VITE_TRANSPORT` (`smallwebrtc` default, or `websocket`); the client connects to whatever `wsUrl` and `token` `/start` returns, through the existing `websocketResponseTransformer`.

- [ ] **Step 1: Write the failing tests.**
  - Server: move the `transport_params` dict to a module-level function `transport_params() -> dict` in `bot.py`. Test: its keys are `{"webrtc", "eval", "websocket"}`; `transport_params()["websocket"]()` is a `FastAPIWebsocketParams` with `audio_in_enabled` and `audio_out_enabled` true and a `ProtobufFrameSerializer` as `serializer`.
  - Client: extract the choice into an exported pure function `transportFromEnv(value: string | undefined): TransportType` in `config.ts`. Test: `undefined` and `'smallwebrtc'` give `'smallwebrtc'`; `'websocket'` gives `'websocket'`; anything else throws naming `VITE_TRANSPORT`.
- [ ] **Step 2: Run** both. Expected: FAIL.
- [ ] **Step 3: Implement.** Confirm `FastAPIWebsocketParams` (`pipecat/transports/websocket/fastapi.py:59`) and `ProtobufFrameSerializer` (`pipecat/serializers/protobuf.py`). In the client, `npm install @pipecat-ai/websocket-transport` at the version matching `@pipecat-ai/client-js` ^1.13; add its lazy factory to `TRANSPORT_FACTORIES`; set `AVAILABLE_TRANSPORTS` and `DEFAULT_TRANSPORT` from `transportFromEnv(import.meta.env.VITE_TRANSPORT)`. Confirm the client transport's constructor options (serializer, sample rates) against its package README.
- [ ] **Step 4: Run** `uv run pytest -q` and `npm test && npm run lint && npm run build`. Expected: all pass; the default build is byte-for-byte the WebRTC build's behaviour (`npm run e2e` passes).
- [ ] **Step 5: Commit** `feat: a WebSocket transport beside WebRTC, chosen at build time`.
- [ ] **Step 6: Checkpoint (gate; needs the author's ears).** Terminal one: `cd server && uv run bot.py -t websocket --ws-auth token`. Terminal two: `cd client && VITE_TRANSPORT=websocket npm run dev`. The author plays one debate round by voice. Pass: speech both ways, an interruption cuts the bot off, health bars move. Report audio quality in the author's words. **Push.**

### Task 4: The session length cap

**Files:**
- Create: `server/session_cap.py`, `server/tests/test_session_cap.py`
- Modify: `server/bot.py`, `client/src/arcade/screen.ts` (`lostMessage`), `client/src/arcade/__tests__/screen.test.ts`, `server/.env.example`

**Interfaces:**
- Produces: `session_cap.max_seconds() -> float | None` (reads `ARMCHAIR_MAX_SESSION_MINUTES`; unset or empty is `None`); `session_cap.start(worker, seconds: float) -> asyncio.Task`; the server message `{"type": "session_lost", "reason": "time_limit"}`.

- [ ] **Step 1: Write the failing tests.**

```python
def test_no_cap_unless_asked(monkeypatch):          # unset -> max_seconds() is None
def test_cap_in_minutes(monkeypatch):               # "30" -> 1800.0
def test_a_cap_that_is_not_a_positive_number_is_an_error(monkeypatch):
    # "0", "-5", "soon" -> ValueError naming ARMCHAIR_MAX_SESSION_MINUTES
async def test_at_the_cap_the_arcade_is_told_then_the_session_ends_once():
    # fake worker; start(worker, 0.01); await the task
    # -> worker.rtvi.send_server_message called once with
    #    {"type": "session_lost", "reason": "time_limit"}, before stop_when_done, called once
async def test_a_cancelled_cap_does_nothing():      # cancel before expiry -> neither call made
```

  Client: `lostMessage({type:'session_lost', reason:'time_limit'})` returns the fixed copy `"TIME! The study closes after thirty minutes. Press START for another."`; any other reason returns what it returns today.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** In `bot.py`, start the cap in `on_client_connected` when `max_seconds()` is not `None`, and cancel it in `on_client_disconnected`. It shares the `ended` guard's intent with `end_lost_session`: a session lost for another reason first must not be ended twice (test: after `stop_when_done` has been called by the error handler, the cap firing makes no second call).
- [ ] **Step 4: Run** `uv run pytest -q` and `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: an optional hard cap on a session's length`.

### Task 5: The cloud image

**Files:**
- Create: `server/Dockerfile.cloudflare`, `server/.dockerignore` (if absent)
- Modify: `server/pyproject.toml`, `server/uv.lock`, `server/bot.py` (only if the eval import needs to move)

**Interfaces:**
- Produces: an image whose entrypoint runs `python bot.py -t websocket --host 0.0.0.0 --port 7860 --ws-auth token` and listens on 7860; `GET /` or `POST /start` answers once it is ready.

- [ ] **Step 1: Split the dependencies.** Runtime: `pipecat-ai[runner,silero,websocket,webrtc,openai,deepgram]` plus `pyyaml`. Move `evals`, `gradium` and `pipecatcloud` so the default local `uv sync` still installs them and the cloud image does not; the existing `Dockerfile` (Pipecat Cloud) must still build what it built. If `bot.py`'s module-level `from pipecat.evals.transport import EvalTransportParams` fails without the `evals` extra, import it inside the `"eval"` entry instead.
- [ ] **Step 2: Verify locally.** `uv sync && uv run pytest -q`. Expected: all pass, unchanged count.
- [ ] **Step 3: Write `Dockerfile.cloudflare`.** `python:3.12-slim` base, `uv sync --locked --no-dev` with only the runtime set, copy the same files the existing `Dockerfile` copies plus `cloudflare_speech.py` and `session_cap.py`, expose 7860. No `.env` in the image.
- [ ] **Step 4: Build and run.** `podman build --platform linux/amd64 --security-opt label=disable -f Dockerfile.cloudflare -t armchair-cf .` then run it with the five `CLOUDFLARE_*`/provider variables and `-p 7860:7860`. Pass: `curl -s -X POST localhost:7860/start -H 'content-type: application/json' -d '{"transport":"websocket"}'` returns JSON with `wsUrl` and a non-null `token`; the image is under 2 GB (`podman images`); the client from Task 3's checkpoint, pointed at it, plays a turn.
- [ ] **Step 5: Commit** `build: a slim linux/amd64 image for Cloudflare Containers`.

### Task 6: The Worker

**Files:**
- Create: `cloudflare/package.json`, `cloudflare/wrangler.jsonc`, `cloudflare/tsconfig.json`, `cloudflare/src/index.ts`, `cloudflare/src/routing.ts`, `cloudflare/src/lobby.ts`, `cloudflare/test/routing.test.ts`, `cloudflare/test/lobby.test.ts`, `cloudflare/deploy.sh`
- Modify: `.gitignore` (`cloudflare/node_modules`, `.wrangler`), `client/src/arcade/screen.ts` or `ArcadeApp.tsx` (the "full" message), `client/src/config.ts` (same-origin `/start` for the cloud build)

**Interfaces:**
- Consumes: the image from Task 5; `/start` and `/ws-client/{token}` from the Pipecat runner; `VITE_TRANSPORT` from Task 3.
- Produces, in `routing.ts` (pure, no Cloudflare imports):
  - `newSessionId(): string` (a UUID).
  - `sessionRoute(pathname: string): { sid: string; rest: string } | null` matching `/s/{sid}/…`.
  - `rewriteStart(body: {wsUrl: string; token: string | null; sessionId: string}, origin: string, sid: string): {wsUrl: string; token: string | null; sessionId: string}` setting `wsUrl` to `wss://{host of origin}/s/{sid}/ws-client`.
- Produces, in `lobby.ts`: `class Lobby` (a Durable Object, one instance named `lobby`) with `admit(sid: string, now: number): boolean`, `release(sid: string): void`, constants `MAX_SESSIONS = 3` and `SESSION_TTL_MS = 32 * 60 * 1000`.
- HTTP contract: `POST /start` returns the rewritten runner response, or `503 {"error":"full"}`; `GET/WSS /s/{sid}/*` is proxied to that session's container with the `/s/{sid}` prefix stripped; everything else is static assets with single-page-app fallback.

- [ ] **Step 1: Write the failing tests** (vitest, plain Node for `routing`; `@cloudflare/vitest-pool-workers` for `Lobby` if it supports Durable Objects in the installed version, otherwise test `Lobby`'s logic through a plain class it delegates to):

```ts
// routing
expect(sessionRoute('/s/abc/ws-client/tok')).toEqual({ sid: 'abc', rest: '/ws-client/tok' });
expect(sessionRoute('/start')).toBeNull();
expect(sessionRoute('/s//x')).toBeNull();
expect(rewriteStart({ wsUrl: 'wss://0.0.0.0:7860/ws-client', token: 't', sessionId: 'x' },
                    'https://armchair.example.workers.dev', 'abc'))
  .toEqual({ wsUrl: 'wss://armchair.example.workers.dev/s/abc/ws-client', token: 't', sessionId: 'x' });
// lobby
// three admits succeed; a fourth returns false; after release(first) a fourth succeeds;
// an entry older than SESSION_TTL_MS no longer counts; admitting the same sid twice returns false.
```

- [ ] **Step 2: Run** `cd cloudflare && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement the Worker** against the current Containers docs: a container-backed Durable Object class for the bot (image `../server/Dockerfile.cloudflare`, instance type `standard-1`, port 7860, internet enabled, short inactivity timeout, `max_instances` 3), started with the environment `LLM_PROVIDER=cloudflare`, `SPEECH_PROVIDER=cloudflare`, `CLOUDFLARE_API_TOKEN` (from a Worker secret), `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_GATEWAY_ID`, `CLOUDFLARE_LLM_MODEL`, `CLOUDFLARE_TTS_VOICE`, `ARMCHAIR_MAX_SESSION_MINUTES=30`, `PIPECAT_WEBSOCKET_AUTH=token`. `/start`: ask `Lobby.admit`; on refusal return the 503; otherwise start the container named by the new sid, wait until its port answers, forward the request, rewrite the response. When a session's socket closes, call `Lobby.release`. Static assets from `../client/dist`, with `/start` and `/s/*` reaching the Worker first. Preview URLs off.
- [ ] **Step 4: Client.** In the cloud build `/start` is same-origin: reuse the `VITE_SAME_ORIGIN=1` path in `config.ts` for the endpoint. A 503 `full` from `/start` shows the fixed copy `"THE STUDY IS FULL. Three games are in play. Try again in a few minutes."` on the title screen (test in the client's existing error-message tests).
- [ ] **Step 5: `deploy.sh`.** Builds the client with `VITE_SAME_ORIGIN=1 VITE_TRANSPORT=websocket` (base `/`), then `wrangler deploy` with `WRANGLER_DOCKER_BIN` (or the documented equivalent) pointing at Podman. Confirm the variable name in wrangler's docs.
- [ ] **Step 6: Run** `npm test` in `cloudflare/` and `client/`. Expected: pass. Then `npx wrangler dev` and exercise locally: START plays a turn; the Review Focus cases 2, 4 and 5 behave as written (four tabs; a cold first START; a second tab reusing the first tab's `wsUrl` and token is refused and the first game continues).
- [ ] **Step 7: Commit** `feat(cloudflare): a Worker that serves the arcade and gives each session a container`.

### Task 7: Deploy, lock, verify, document

**Files:**
- Modify: `README.md` (a "Deploying to Cloudflare" section and an owner's page), `docs/design/2026-11-27-cloudflare-deploy-design.md` (status, and what the checkpoints found)

- [ ] **Step 1: Deploy (needs `wrangler login`).** `npx wrangler secret put CLOUDFLARE_API_TOKEN`, then `cloudflare/deploy.sh`. Record the hostname.
- [ ] **Step 2: Access, before sharing the URL.** Create a Cloudflare Access self-hosted application over the Worker's hostname with one Allow policy, an email list from the author, one-time-PIN login. Use the API if the available token has Access scope; otherwise walk the author through the dashboard clicks and confirm from outside. Pass: `curl -sI https://<host>/` and `curl -sI -X POST https://<host>/start` both redirect to the Access login; a WebSocket upgrade to `/s/x/ws-client` without the Access cookie is refused.
- [ ] **Step 3: Spend limit.** Set the gateway's monthly spend limit to $50 (dashboard or API). Confirm it reads back.
- [ ] **Step 4: Verify live.** The author logs in with an allow-listed address and plays one spoken session in each of the four modes. An address off the list cannot get past the login. Leave one session idle with `ARMCHAIR_MAX_SESSION_MINUTES` temporarily deployed as `1`: it ends at one minute with the TIME message; redeploy at 30. Check the Cloudflare billing page a day later for which side Workers AI speech landed on, and record it.
- [ ] **Step 5: Document.** README: how to deploy from scratch in another account (the runbook: plan, token and its two permissions, credits, `wrangler login`, secret, `deploy.sh`, Access, spend limit); the owner's page (top up, add or remove a player, see spend, the three caps and where each is set, how to change the voice or model). Update the design doc's status to implemented with the checkpoint findings.
- [ ] **Step 6: Commit** `docs: deploying to Cloudflare, and the owner's page`. **Push, and fast-forward `master`.**
