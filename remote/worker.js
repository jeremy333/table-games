// worker.js — the remote-games service (Cloudflare Workers).
// A remote game lives here instead of on the host's phone, so players take
// their turns whenever they like. Each game is one Durable Object ("Table")
// that keeps the game state, runs the same game file the app uses, and sends
// phone notifications: right away when it's someone's turn, and each morning
// while their turn is still waiting.
//
// Deployed automatically by .github/workflows/build-host-app.yml.

import { GAMES } from './games.js';
import { sendPush, newVapidKeys } from './webpush.js';

const SITE = 'https://jeremy333.github.io/table-games/';
const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...HEADERS, 'Content-Type': 'application/json' } });
const randomId = (n) => {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => abc[b % abc.length]).join('');
};

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: HEADERS });
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean); // api, tables, CODE, action
    if (parts[0] !== 'api') return json({ error: 'Not found' }, 404);

    if (parts[1] === 'vapid') {
      const keys = env.KEYS.get(env.KEYS.idFromName('vapid'));
      return keys.fetch('https://keys/public');
    }
    if (parts[1] === 'tables' && parts.length === 2 && req.method === 'POST') {
      const code = randomId(10);
      const stub = env.TABLE.get(env.TABLE.idFromName(code));
      const body = await req.text();
      return stub.fetch(`https://table/${code}/create`, { method: 'POST', body });
    }
    if (parts[1] === 'tables' && parts[2]) {
      const code = parts[2].replace(/[^a-z0-9]/g, '').slice(0, 20);
      const stub = env.TABLE.get(env.TABLE.idFromName(code));
      return stub.fetch(new Request(`https://table/${code}/${parts[3] || 'view'}${url.search}`, req));
    }
    return json({ error: 'Not found' }, 404);
  },
};

// The service's own notification keys, made once and kept.
export class Keys {
  constructor(state) { this.state = state; }
  async get() {
    let keys = await this.state.storage.get('vapid');
    if (!keys) {
      keys = await newVapidKeys();
      await this.state.storage.put('vapid', keys);
    }
    return keys;
  }
  async fetch(req) {
    const keys = await this.get();
    if (new URL(req.url).pathname === '/private') return json(keys);
    return json({ publicKey: keys.publicKey });
  }
}

export class Table {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.t = null; // the table, loaded from storage
  }

  async load() {
    if (!this.t) this.t = (await this.state.storage.get('table')) || null;
    return this.t;
  }

  async save() {
    this.t.updated = Date.now();
    await this.state.storage.put('table', this.t);
  }

  game() {
    return this.t && GAMES[this.t.gameId];
  }

  seatFor(token) {
    return this.t ? this.t.seats.findIndex((s) => s.token === token) : -1;
  }

  // Who the game is waiting on right now.
  waiting() {
    const game = this.game();
    const st = this.t.state;
    if (!st || st.phase === 'over' || st.winners) return [];
    if (typeof game.waitingFor === 'function') return game.waitingFor(st);
    return typeof st.turn === 'number' ? [st.turn] : [];
  }

  info(seat) {
    const t = this.t;
    const waiting = this.waiting();
    return {
      code: t.code, gameId: t.gameId, names: t.seats.map((s) => s.name), seat, host: seat === 0,
      waiting, yourTurn: waiting.includes(seat), over: waiting.length === 0,
      notify: { on: !!t.seats[seat]?.sub, hour: t.seats[seat]?.hour ?? 8 },
      updated: t.updated,
    };
  }

  viewFor(seat) {
    return this.game().viewFor(this.t.state, seat);
  }

  async fetch(req) {
    const url = new URL(req.url);
    const [, code, action] = url.pathname.split('/');
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

    if (action === 'create') {
      if (await this.load()) return json({ error: 'Try again' }, 409);
      const game = GAMES[body.gameId];
      const names = Array.isArray(body.names) ? body.names.map((n) => String(n).slice(0, 24)).filter(Boolean) : [];
      if (!game) return json({ error: 'That game can’t be played remotely.' }, 400);
      if (names.length < game.minPlayers || names.length > game.maxPlayers) return json({ error: `${game.name} needs ${game.minPlayers} to ${game.maxPlayers} players.` }, 400);
      this.t = {
        code, gameId: body.gameId, options: body.options || {}, created: Date.now(),
        seats: names.map((name) => ({ name, token: randomId(24), sub: null, tz: 'America/New_York', hour: 8, since: null, reminded: null })),
        // A table game moved to remote keeps its state; a new game starts fresh.
        state: body.state && typeof body.state === 'object' && Array.isArray(body.state.names)
          && body.state.names.length === names.length ? body.state : game.setup(names, body.options || {}),
      };
      this.markWaiting(Date.now());
      await this.save();
      return json({ code, seats: this.t.seats.map((s) => ({ name: s.name, token: s.token })) });
    }

    if (!(await this.load())) return json({ error: 'This remote game has ended or doesn’t exist.' }, 404);
    const token = url.searchParams.get('token') || body.token;
    const seat = this.seatFor(token);
    if (seat < 0) return json({ error: 'This phone isn’t seated at that game.' }, 403);

    if (action === 'ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'Expected a websocket' }, 400);
      const pair = new WebSocketPair();
      this.state.acceptWebSocket(pair[1], [String(seat)]);
      pair[1].send(JSON.stringify({ t: 'view', view: this.viewFor(seat), info: this.info(seat) }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    if (action === 'view') return json({ view: this.viewFor(seat), info: this.info(seat) });

    if (action === 'move') {
      const before = new Set(this.waiting());
      const err = this.game().applyMove(this.t.state, seat, body.move || {});
      if (err) return json({ error: err, view: this.viewFor(seat), info: this.info(seat) });
      const now = Date.now();
      this.markWaiting(now, before);
      await this.save();
      this.broadcast();
      // Tell anyone whose turn just started (not the player who's still mid-turn).
      const fresh = this.waiting().filter((s) => !before.has(s) && s !== seat);
      await this.notify(fresh, 'turn');
      if (this.waiting().length === 0) await this.notifyAll('over');
      await this.scheduleReminder();
      return json({ view: this.viewFor(seat), info: this.info(seat) });
    }

    if (action === 'notify') {
      const s = this.t.seats[seat];
      if (body.subscription === null) s.sub = null;
      else if (body.subscription && body.subscription.endpoint && body.subscription.keys) s.sub = body.subscription;
      if (typeof body.tz === 'string' && body.tz.length < 64) s.tz = body.tz;
      if (body.hour === null || (Number.isInteger(body.hour) && body.hour >= 0 && body.hour <= 23)) s.hour = body.hour;
      await this.save();
      await this.scheduleReminder();
      if (body.test && s.sub) await this.notify([seat], 'test');
      return json({ info: this.info(seat) });
    }

    if (action === 'end' && req.method === 'POST') {
      if (seat !== 0) return json({ error: 'Only the host can end the game.' }, 403);
      for (const ws of this.state.getWebSockets()) { try { ws.send(JSON.stringify({ t: 'ended' })); ws.close(); } catch { /* gone */ } }
      await this.state.storage.deleteAll();
      this.t = null;
      return json({ ok: true });
    }

    return json({ error: 'Not found' }, 404);
  }

  // Remember when each player started waiting, for morning reminders.
  markWaiting(now, before = new Set()) {
    const waiting = new Set(this.waiting());
    this.t.seats.forEach((s, i) => {
      if (!waiting.has(i)) { s.since = null; s.reminded = null; }
      else if (!before.has(i) || !s.since) s.since = s.since || now;
    });
  }

  broadcast() {
    for (const ws of this.state.getWebSockets()) {
      const seat = Number(this.state.getTags(ws)[0]);
      try { ws.send(JSON.stringify({ t: 'view', view: this.viewFor(seat), info: this.info(seat) })); } catch { /* closed */ }
    }
  }

  webSocketMessage(ws, msg) {
    if (msg === 'ping') ws.send('pong');
  }

  async keys() {
    const stub = this.env.KEYS.get(this.env.KEYS.idFromName('vapid'));
    return (await stub.fetch('https://keys/private')).json();
  }

  message(seat, kind) {
    const t = this.t;
    const game = this.game();
    const others = t.seats.filter((_, i) => i !== seat).map((s) => s.name).join(', ');
    const url = `${SITE}#remote=${t.code}`;
    const sinceDay = t.seats[seat].since ? new Date(t.seats[seat].since).toLocaleDateString('en-US', { weekday: 'long', timeZone: t.seats[seat].tz }) : null;
    const text = {
      turn: { title: `Your turn in ${game.name}`, body: `It’s your move (with ${others}).` },
      reminder: { title: `${game.name} is waiting on you`, body: `Your turn has been waiting${sinceDay ? ` since ${sinceDay}` : ''}. Tap to play.` },
      over: { title: `${game.name} is over`, body: 'Tap to see the final results.' },
      test: { title: 'Notifications are on', body: `You’ll get a notification here when it’s your turn in ${game.name}.` },
    }[kind];
    return { ...text, url, tag: `tg-${t.code}` };
  }

  async notify(seats, kind) {
    const targets = seats.filter((i) => this.t.seats[i]?.sub);
    if (!targets.length) return;
    const keys = await this.keys();
    let changed = false;
    await Promise.all(targets.map(async (i) => {
      const result = await sendPush(this.t.seats[i].sub, this.message(i, kind), keys, SITE);
      if (result === 'gone') { this.t.seats[i].sub = null; changed = true; }
    }));
    if (changed) await this.save();
  }

  async notifyAll(kind) {
    await this.notify(this.t.seats.map((_, i) => i), kind);
  }

  // The local hour and date for a time zone.
  local(ts, tz) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date(ts));
    const get = (type) => parts.find((p) => p.type === type)?.value;
    return { hour: Number(get('hour')), date: `${get('year')}-${get('month')}-${get('day')}` };
  }

  // The next morning-reminder time for a waiting player, or null.
  nextReminder(s, now) {
    if (!s.sub || s.hour == null || !s.since) return null;
    const start = Math.ceil(now / 3600000) * 3600000;
    for (let k = 0; k < 50; k++) {
      const ts = start + k * 3600000;
      const l = this.local(ts, s.tz);
      // Only if they've been waiting at least an hour, and not already reminded that day.
      if (l.hour === s.hour && ts - s.since >= 3600000 && s.reminded !== l.date) return ts;
    }
    return null;
  }

  async scheduleReminder() {
    if (!this.t) return;
    const now = Date.now();
    const times = this.waiting().map((i) => this.nextReminder(this.t.seats[i], now)).filter(Boolean);
    if (times.length) await this.state.storage.setAlarm(Math.min(...times));
    else await this.state.storage.deleteAlarm();
  }

  async alarm() {
    if (!(await this.load())) return;
    const now = Date.now();
    const due = this.waiting().filter((i) => {
      const s = this.t.seats[i];
      if (!s.sub || s.hour == null || !s.since) return false;
      const l = this.local(now, s.tz);
      return l.hour === s.hour && now - s.since >= 3600000 && s.reminded !== l.date;
    });
    due.forEach((i) => { this.t.seats[i].reminded = this.local(now, this.t.seats[i].tz).date; });
    if (due.length) {
      await this.save();
      await this.notify(due, 'reminder');
    }
    await this.scheduleReminder();
  }
}
