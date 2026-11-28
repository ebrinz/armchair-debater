/**
 * The Worker's own check that a request came through the login. Cloudflare
 * Access turns strangers away at the edge; this is the second lock, so that a
 * misconfigured or removed Access application leaves the site shut, not open.
 *
 * Access signs every request it lets through (the Cf-Access-Jwt-Assertion
 * header). A request without a token that verifies against this deployment's
 * team and application did not come through the login.
 */

export interface AccessConfig {
  /** e.g. https://<team>.cloudflareaccess.com — empty until Access is set up. */
  teamDomain: string;
  /** The Access application's audience tag. */
  audience: string;
  /** Local development only: let requests in when Access is not configured. */
  allowOpen: boolean;
}

export type Verify = (token: string, config: AccessConfig) => Promise<{ email?: unknown }>;

export type Gate = { ok: true; who: string } | { ok: false; status: 403 | 503 };

export const gate = async (headers: Headers, config: AccessConfig, verify: Verify): Promise<Gate> => {
  if (!config.teamDomain || !config.audience) {
    return config.allowOpen ? { ok: true, who: 'local' } : { ok: false, status: 503 };
  }
  const token = headers.get('cf-access-jwt-assertion');
  if (!token) return { ok: false, status: 403 };
  try {
    const { email } = await verify(token, config);
    if (typeof email !== 'string' || !email) return { ok: false, status: 403 };
    return { ok: true, who: email.toLowerCase() };
  } catch {
    return { ok: false, status: 403 };
  }
};
