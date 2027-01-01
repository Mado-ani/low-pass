// How two players reach each other. Each player shares one small state object,
// always absolute, so a lost update is repaired by the next one.
//   page build: the live room of the Claude artifact (internet)
//   lan build:  a WebSocket relay on a computer on the same Wi-Fi (server/server.mjs)
//   online build: the same relay on a web host, one private race per link
export interface PlayerState {
  n: number;          // rises with every update; a frozen n means the player is gone
  j: number;          // when they joined: the earliest player hosts
  ready: boolean;
  mode: number;       // the host's choice: 0 race, 1 dogfight
  go: [number, number, number] | null; // host only: match id, course seed, mode
  racing: boolean;
  p: number[];        // x, y, z, yaw, pitch, roll, speed, heat
  up: boolean;        // false while wrecked
  shot: number; hit: number; dodge: number; // counters, so none can be missed
  rk: number[];       // latest rocket: launch point, direction, speed
  gun: boolean;       // cannon firing now
  dmg: number;        // all cannon damage dealt to the rival this match
  hp: number; dead: number; // own armour, and times shot down
  fin: number;        // finish time in seconds, 0 until then
  look: [number, number]; // jet and paint
}
export interface Other { id: string; s: PlayerState; at: number }
export interface Link { me: string; send(s: PlayerState | null): void; others(): Other[]; alive(): boolean; up(): boolean; close(): void }

export const linkKind: 'room' | 'lan' | 'online' | null =
  import.meta.env.MODE === 'page' ? 'room' : import.meta.env.MODE === 'lan' ? 'lan' : import.meta.env.MODE === 'online' ? 'online' : null;

/** The race code in the link (…/#48213), if this page was opened from one. */
export const raceCode = () => /^#([a-z0-9]{5,12})$/.exec(location.hash)?.[1] ?? '';
export function setRaceCode(code: string) { history.replaceState(null, '', '#' + code); }
export function raceLink(): string {
  if (!raceCode()) setRaceCode(String(10000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90000)));
  return location.href;
}

const num = (v: unknown, lo = -1e9, hi = 1e9) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);
/** Never trust what another device sends: keep only numbers in range. */
function clean(v: unknown): PlayerState | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const list = (x: unknown) => (Array.isArray(x) ? x : []);
  const look = list(o.look), go = list(o.go), p = list(o.p);
  return {
    n: num(o.n), j: num(o.j, 0, 1e15), ready: o.ready === true, racing: o.racing === true, up: o.up !== false,
    mode: num(o.mode, 0, 1) >= 1 ? 1 : 0,
    go: go.length === 3 ? [num(go[0]), num(go[1], 1, 1e7), num(go[2], 0, 1) >= 1 ? 1 : 0] : null,
    rk: Array.from({ length: 7 }, (_, i) => num(list(o.rk)[i], -1e5, 1e5)),
    gun: o.gun === true, dmg: num(o.dmg, 0, 1e5), hp: num(o.hp, 0, 100), dead: num(o.dead, 0, 999),
    p: Array.from({ length: 8 }, (_, i) => num(p[i], -1e6, 1e6)),
    shot: num(o.shot), hit: num(o.hit), dodge: num(o.dodge), fin: num(o.fin, 0, 1e4),
    look: [Math.floor(num(look[0], 0, 3)), Math.floor(num(look[1], 0, 3))],
  };
}

class Roster {
  private list = new Map<string, Other>();
  put(id: string, raw: unknown) {
    const s = clean(raw);
    if (!s) { this.list.delete(id); return; }
    const old = this.list.get(id);
    if (!old || old.s.n !== s.n) this.list.set(id, { id, s, at: performance.now() });
  }
  keep(ids: Set<string>) { for (const id of this.list.keys()) if (!ids.has(id)) this.list.delete(id); }
  drop(id: string) { this.list.delete(id); }
  all() { return [...this.list.values()].filter((o) => performance.now() - o.at < 6000); }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function openRoom(): Promise<Link> {
  const claude = (window as any).claude;
  const room = claude?.use ? await Promise.race([claude.use('room'), new Promise((r) => setTimeout(() => r(null), 15000))]) : null;
  if (!room) throw new Error('no room');
  let dead = false;
  const fail = () => { dead = true; };
  const roster = new Roster();
  const mine = () => room.peers().find((p: any) => p.sameTab)?.peer as string | undefined;
  room.onPeers(({ peers }: any) => {
    roster.keep(new Set(peers.map((p: any) => p.peer)));
    for (const p of peers) if (!p.sameTab && p.kind === 'viewer') roster.put(p.peer, p.presence.duel);
  }, fail);
  for (let i = 0; i < 100 && !dead && !(room.connected() && mine()); i++) await new Promise((r) => setTimeout(r, 100));
  const me = mine();
  if (dead || !me) throw new Error('not admitted');
  return {
    me, others: () => roster.all(), alive: () => !dead, up: () => room.connected(), close() {},
    send: (s) => { room.presence({ duel: s }).catch(() => {}); },
  };
}

const myId = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(36)).join('').slice(0, 12);

/** A relay connection that repairs itself: phones cut it whenever the player switches app. */
function openRelay(code: string): Promise<Link> {
  return new Promise((ok, no) => {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/link?race=${code}&id=${myId}`;
    const roster = new Roster();
    let ws: WebSocket, done = false, joined = false, failures = 0, hiddenAt = 0;
    const stop = () => { done = true; ws.close(); document.removeEventListener('visibilitychange', seen); removeEventListener('online', dial); };
    const link: Link = {
      me: myId, others: () => roster.all(), alive: () => !done, up: () => ws.readyState === 1, close: stop,
      send: (s) => { if (ws.readyState === 1) ws.send(JSON.stringify(s)); },
    };
    function dial() {
      const old = ws, now = (ws = new WebSocket(url));
      old?.close();
      now.onmessage = (e) => {
        if (now !== ws) return;
        const m = JSON.parse(e.data);
        if (m.me) { joined = true; failures = 0; ok(link); } else if (m.s) roster.put(m.id, m.s); else roster.drop(m.id);
      };
      now.onclose = (e) => {
        if (now !== ws || done) return;
        if (e.code === 1013 || e.code === 1008 || (!joined && ++failures > 4)) { stop(); no(new Error(e.code === 1013 ? 'full' : 'no server')); return; }
        setTimeout(() => { if (now === ws && !done) dial(); }, 700);
      };
    }
    // After a pause the old socket can look open and still be dead, so always replace it.
    function seen() {
      if (document.hidden) hiddenAt = performance.now();
      else if (ws.readyState !== 1 || performance.now() - hiddenAt > 2000) dial();
    }
    document.addEventListener('visibilitychange', seen);
    addEventListener('online', dial);
    dial();
  });
}

let open: Promise<Link> | null = null, openFor = '';
export async function connect(): Promise<Link> {
  const code = linkKind === 'online' ? raceCode() : '';
  if (open && code !== openFor) { const old = open; open = null; void old.then((l) => l.close(), () => {}); }
  openFor = code;
  const mine = (open ??= linkKind === 'room' ? openRoom() : openRelay(code));
  try {
    const l = await mine;
    if (!l.alive()) { if (open === mine) open = null; return connect(); }
    return l;
  } catch (e) { if (open === mine) open = null; throw e; }
}
