import { describe, expect, it } from 'vitest';

import { INTERNAL_HEADERS, newSessionId, rewriteStart, sessionRoute, withoutInternalHeaders } from '../src/routing';

describe('sessionRoute', () => {
  it("finds the session and what is left of the path", () => {
    expect(sessionRoute('/s/abc/ws-client')).toEqual({ sid: 'abc', rest: '/ws-client' });
    expect(sessionRoute('/s/abc/ws-client/tok')).toEqual({ sid: 'abc', rest: '/ws-client/tok' });
  });
  it('is null for anything that is not a session path', () => {
    expect(sessionRoute('/start')).toBeNull();
    expect(sessionRoute('/s//x')).toBeNull();
    expect(sessionRoute('/s/abc')).toBeNull();
    expect(sessionRoute('/assets/s/abc/x')).toBeNull();
  });
  it('refuses a session name that could not have come from newSessionId', () => {
    expect(sessionRoute('/s/../ws-client')).toBeNull();
    expect(sessionRoute('/s/a%2Fb/ws-client')).toBeNull();
    expect(sessionRoute(`/s/${'a'.repeat(65)}/ws-client`)).toBeNull();
  });
  it('accepts the ids it hands out', () => {
    const sid = newSessionId();
    expect(sessionRoute(`/s/${sid}/ws-client`)).toEqual({ sid, rest: '/ws-client' });
    expect(newSessionId()).not.toBe(sid);
  });
});

describe('rewriteStart', () => {
  it("points the browser at this origin's path for the session, keeping the token", () => {
    expect(
      rewriteStart(
        { wsUrl: 'wss://0.0.0.0:7860/ws-client', token: 't', sessionId: 'x' },
        'https://armchair.example.workers.dev',
        'abc',
      ),
    ).toEqual({
      wsUrl: 'wss://armchair.example.workers.dev/s/abc/ws-client',
      token: 't',
      sessionId: 'x',
    });
  });
  it('uses ws for a plain-http origin, as in local development', () => {
    expect(
      rewriteStart({ wsUrl: 'ws://x/ws-client', token: null, sessionId: 'x' }, 'http://localhost:8787', 'abc')
        .wsUrl,
    ).toBe('ws://localhost:8787/s/abc/ws-client');
  });
});

describe('withoutInternalHeaders', () => {
  it("drops the Worker's own headers from what a browser sent, keeping the rest", () => {
    const sent = new Headers({ 'x-armchair-session': 'spoofed', 'x-armchair-start': '1', cookie: 'c' });
    const clean = withoutInternalHeaders(sent);
    for (const name of INTERNAL_HEADERS) expect(clean.has(name)).toBe(false);
    expect(clean.get('cookie')).toBe('c');
    expect(sent.has('x-armchair-session')).toBe(true); // the original is untouched
  });
});
