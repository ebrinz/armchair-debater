/**
 * Which transport a build uses, from VITE_TRANSPORT. WebRTC unless told
 * otherwise; the WebSocket is for a host that takes no inbound UDP, where
 * peer-to-peer WebRTC cannot reach the bot (Cloudflare Containers).
 */
export type BuildTransport = 'smallwebrtc' | 'websocket';

export const transportFromEnv = (value: string | undefined): BuildTransport => {
  if (!value || value === 'smallwebrtc') return 'smallwebrtc';
  if (value === 'websocket') return 'websocket';
  throw new Error(`VITE_TRANSPORT=${value}: expected smallwebrtc or websocket`);
};
