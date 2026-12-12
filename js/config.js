// config.js — site settings you can edit right on GitHub (pencil icon).

// Relay for networks that block phones from talking to each other directly
// (common on home routers, mesh Wi-Fi, guest networks, and some hotspots).
// Paste the TURN credentials URL from your free Metered / Open Relay account,
// including the apiKey, between the quotes. Leave empty to turn the relay off.
// Example: 'https://yourapp.metered.live/api/v1/turn/credentials?apiKey=abc123'
export const TURN_CREDENTIALS_URL = 'https://table_games.metered.live/api/v1/turn/credentials?apiKey=7f13742756320a90a9e3d30caf1b24b4a32d';

// Remote games (play over days, with turn notifications). After the remote-games
// service is deployed to Cloudflare, paste its address between the quotes, e.g.
// 'https://table-games-remote.yourname.workers.dev'. Leave empty to hide remote play.
export const REMOTE_URL = '';
