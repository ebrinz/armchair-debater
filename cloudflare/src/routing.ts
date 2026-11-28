/**
 * Where a request goes. Pure, so it is tested without Cloudflare.
 *
 * Each game has its own container, named by a session id the Worker makes up at
 * /start. The browser then talks to /s/{sid}/…, which is that container's own
 * path with the prefix taken off.
 */

export interface StartResult {
  wsUrl: string;
  token: string | null;
  sessionId: string;
}

const SESSION_PATH = /^\/s\/([A-Za-z0-9-]{1,64})(\/.*)$/;

export const newSessionId = (): string => crypto.randomUUID();

export const sessionRoute = (pathname: string): { sid: string; rest: string } | null => {
  const match = SESSION_PATH.exec(pathname);
  return match ? { sid: match[1], rest: match[2] } : null;
};

/** The bot answers /start with its own address inside the container; the
 *  browser needs this origin's path for the session instead. */
export const rewriteStart = (body: StartResult, origin: string, sid: string): StartResult => {
  const url = new URL(origin);
  const scheme = url.protocol === 'http:' ? 'ws' : 'wss';
  return { ...body, wsUrl: `${scheme}://${url.host}/s/${sid}/ws-client` };
};

/** Headers only the Worker may set on what it forwards to a game's container:
 *  which session this is, and that this request is the one allowed to start it. */
export const SESSION_HEADER = 'x-armchair-session';
export const START_HEADER = 'x-armchair-start';
export const INTERNAL_HEADERS = [SESSION_HEADER, START_HEADER];

/** A copy of a browser's headers with the Worker's own taken out, so a client
 *  cannot claim to be the Worker. */
export const withoutInternalHeaders = (headers: Headers): Headers => {
  const clean = new Headers(headers);
  for (const name of INTERNAL_HEADERS) clean.delete(name);
  return clean;
};
