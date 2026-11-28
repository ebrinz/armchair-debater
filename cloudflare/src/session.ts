import { DurableObject } from 'cloudflare:workers';

import { SESSION_HEADER, START_HEADER } from './routing';

const PORT = 7860;
/** How long the container outlives its last connection. Its seat is held until then. */
const INACTIVITY_TIMEOUT_MS = 60 * 1000;
const READY_ATTEMPTS = 150; // × 200 ms: thirty seconds for a cold start

/**
 * One game: a Durable Object that owns one container running the Pipecat bot.
 * Requests are forwarded to the bot unchanged, WebSocket upgrades included.
 */
export class BotSession extends DurableObject<Env> {
  private starting: Promise<void> | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const container = ctx.container!;
    if (container.running) {
      // After a restart of this object: the timeout and the watch must be set again.
      void ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS));
      this.watch();
    }
  }

  async fetch(request: Request): Promise<Response> {
    // Only the Worker's /start, having taken a seat in the lobby, may start
    // the container. The Worker drops both headers from anything a browser
    // sends, so neither can be claimed from outside.
    if (request.headers.get(START_HEADER) === '1') {
      const sid = request.headers.get(SESSION_HEADER);
      if (sid) await this.ctx.storage.put('sid', sid);
      // Concurrent requests share one start and one wait.
      this.starting ??= this.startAndWait().finally(() => {
        this.starting = undefined;
      });
    }
    if (this.starting) await this.starting;
    if (!this.ctx.container!.running) {
      return new Response(JSON.stringify({ info: 'not_found', error: 'not_found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }

    const url = new URL(request.url);
    url.protocol = 'http:';
    url.host = 'container';
    const forwarded = new Request(url, request);
    forwarded.headers.delete('host');
    forwarded.headers.delete(SESSION_HEADER);
    forwarded.headers.delete(START_HEADER);
    // Returned as it is, which is what keeps a WebSocket upgrade a WebSocket.
    return this.ctx.container!.getTcpPort(PORT).fetch(forwarded);
  }

  private async startAndWait(): Promise<void> {
    const container = this.ctx.container!;
    if (!container.running) {
      container.start({
        image: container.images.base,
        instance: 'standard-1',
        // The bot calls Cloudflare's own model endpoints, which are on the internet.
        enableInternet: true,
        env: {
          LLM_PROVIDER: 'cloudflare',
          SPEECH_PROVIDER: 'cloudflare',
          CLOUDFLARE_API_TOKEN: this.env.CLOUDFLARE_API_TOKEN,
          CLOUDFLARE_ACCOUNT_ID: this.env.CLOUDFLARE_ACCOUNT_ID,
          CLOUDFLARE_GATEWAY_ID: this.env.CLOUDFLARE_GATEWAY_ID,
          CLOUDFLARE_LLM_MODEL: this.env.CLOUDFLARE_LLM_MODEL,
          CLOUDFLARE_TTS_VOICE: this.env.CLOUDFLARE_TTS_VOICE,
          ARMCHAIR_MAX_SESSION_MINUTES: this.env.MAX_SESSION_MINUTES,
        },
      });
      this.watch();
    }
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);

    const port = container.getTcpPort(PORT);
    let lastError: unknown;
    for (let attempt = 0; attempt < READY_ATTEMPTS; attempt++) {
      try {
        const response = await port.fetch('http://container/', {
          redirect: 'manual',
          signal: AbortSignal.timeout(1000),
        });
        await response.body?.cancel();
        if (response.status >= 500) throw new Error(`The bot answered ${response.status}`);
        return;
      } catch (error) {
        lastError = error;
        await scheduler.wait(200);
      }
    }
    throw new Error(`The bot did not come up on port ${PORT}`, { cause: lastError });
  }

  /** When the container stops, however it stops, its seat is free. */
  private watch(): void {
    const release = async () => {
      const sid = await this.ctx.storage.get<string>('sid');
      if (sid) await this.env.LOBBY.getByName('lobby').release(sid);
    };
    this.ctx.waitUntil(this.ctx.container!.monitor().then(release, release));
  }
}
