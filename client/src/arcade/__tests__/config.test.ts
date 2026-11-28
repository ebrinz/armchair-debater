import { describe, expect, it } from 'vitest';

import { transportFromEnv } from '../../lib/transportEnv';

describe('transportFromEnv', () => {
  it('is WebRTC unless a build asks otherwise', () => {
    expect(transportFromEnv(undefined)).toBe('smallwebrtc');
    expect(transportFromEnv('')).toBe('smallwebrtc');
    expect(transportFromEnv('smallwebrtc')).toBe('smallwebrtc');
  });
  it('is the WebSocket for a host that takes no inbound UDP', () => {
    expect(transportFromEnv('websocket')).toBe('websocket');
  });
  it('refuses a transport this build cannot make, naming the variable', () => {
    expect(() => transportFromEnv('daily')).toThrow(/VITE_TRANSPORT/);
    expect(() => transportFromEnv('carrier-pigeon')).toThrow(/VITE_TRANSPORT/);
  });
});
