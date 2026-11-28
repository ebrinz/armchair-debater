import { describe, expect, it } from 'vitest';

import { gate } from '../src/access';

const config = { teamDomain: 'https://team.cloudflareaccess.com', audience: 'aud123', allowOpen: false };
const verifyAs = (email: string) => async () => ({ email });
const reject = async () => {
  throw new Error('bad signature');
};
const headers = (token?: string) => new Headers(token ? { 'cf-access-jwt-assertion': token } : {});

describe('gate', () => {
  it('lets in a request that Access has signed, and says who it is', async () => {
    expect(await gate(headers('jwt'), config, verifyAs('Ada@Example.com'))).toEqual({
      ok: true,
      who: 'ada@example.com',
    });
  });
  it('turns away a request with no Access token: it did not come through the login', async () => {
    expect(await gate(headers(), config, verifyAs('ada@example.com'))).toEqual({ ok: false, status: 403 });
  });
  it('turns away a token that does not verify', async () => {
    expect(await gate(headers('forged'), config, reject)).toEqual({ ok: false, status: 403 });
  });
  it('turns away a verified token that names nobody', async () => {
    expect(await gate(headers('jwt'), config, async () => ({}))).toEqual({ ok: false, status: 403 });
  });
  it('fails closed when Access has not been configured for this deployment', async () => {
    const unset = { teamDomain: '', audience: '', allowOpen: false };
    expect(await gate(headers('jwt'), unset, verifyAs('ada@example.com'))).toEqual({ ok: false, status: 503 });
  });
  it('is open only when local development says so', async () => {
    const dev = { teamDomain: '', audience: '', allowOpen: true };
    expect(await gate(headers(), dev, reject)).toEqual({ ok: true, who: 'local' });
  });
  it('ignores the open switch once Access is configured', async () => {
    expect(await gate(headers(), { ...config, allowOpen: true }, reject)).toEqual({ ok: false, status: 403 });
  });
});
