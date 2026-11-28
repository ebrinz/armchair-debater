import { createRemoteJWKSet, jwtVerify } from 'jose';

import { gate, type AccessConfig, type Verify } from './access';
import { newSessionId, rewriteStart, sessionRoute, type StartResult } from './routing';

export { Lobby } from './lobby';
export { BotSession } from './session';

const json = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A refusal. `info` is the field the Pipecat client shows, so the arcade can
 *  put it in its own words (client/src/arcade/screen.ts, START_REFUSALS). */
const refuse = (code: string, status: number): Response => json({ info: code, error: code }, status);

const verifyWithAccess: Verify = async (token, config) => {
  const keys = createRemoteJWKSet(new URL(`${config.teamDomain}/cdn-cgi/access/certs`));
  const { payload } = await jwtVerify(token, keys, {
    issuer: config.teamDomain,
    audience: config.audience,
  });
  return { email: payload.email };
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const config: AccessConfig = {
      teamDomain: env.ACCESS_TEAM_DOMAIN,
      audience: env.ACCESS_AUD,
      allowOpen: env.ALLOW_OPEN === 'true',
    };
    const entry = await gate(request.headers, config, verifyWithAccess);
    if (!entry.ok) {
      return refuse(entry.status === 503 ? 'access_not_configured' : 'forbidden', entry.status);
    }

    if (url.pathname === '/start' && request.method === 'POST') {
      const sid = newSessionId();
      const lobby = env.LOBBY.getByName('lobby');
      const admitted = await lobby.admit(sid, entry.who);
      if (admitted === 'full') return refuse('study_full', 503);
      if (admitted === 'slow_down') return refuse('slow_down', 429);

      try {
        const headers = new Headers(request.headers);
        headers.set('x-armchair-session', sid);
        const started = await env.BOT_SESSION.getByName(sid).fetch(new Request(request, { headers }));
        if (!started.ok) throw new Error(`The bot answered /start with ${started.status}`);
        return json(rewriteStart((await started.json()) as StartResult, url.origin, sid), 200);
      } catch (error) {
        console.error('start failed', error);
        await lobby.release(sid);
        return refuse('start_failed', 502);
      }
    }

    const route = sessionRoute(url.pathname);
    if (route) {
      url.pathname = route.rest;
      return env.BOT_SESSION.getByName(route.sid).fetch(new Request(url, request));
    }

    return refuse('not_found', 404);
  },
} satisfies ExportedHandler<Env>;
