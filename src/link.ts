// How two players reach each other. Each player shares one small state object,
// always absolute, so a lost update is repaired by the next one.
//   page build: the live room of the Claude artifact (internet)
//   lan build:  a WebSocket relay on a computer on the same Wi-Fi (server/server.mjs)
//   online build: the same relay on a web host, one private race per link
export interface PlayerState {
  n: number;          // rises with every update; a frozen n means the player is gone
  j: number;          // when they joined: the earliest player hosts
  ready: boolean;
  go: [number, number] | null; // host only: race id and course seed
  racing: boolean;
  p: number[];        // x, y, z, yaw, pitch, roll, speed, heat
  up: boolean;        // false while wrecked
  shot: number; hit: number; dodge: number; // counters, so none can be missed
  fin: number;        // finish time in seconds, 0 until then
  look: [number, number]; // jet and paint
}
export interface Other { id: string; s: PlayerState; at: number }
export interface Link { me: string; send(s: PlayerState | null): void; others(): Other[]; alive(): boolean }

export const linkKind: 'room' | 'lan' | 'online' | null =
  import.meta.env.MODE === 'page' ? 'room' : import.meta.env.MODE === 'lan' ? 'lan' : import.meta.env.MODE === 'online' ? 'online' : null;

/** The race code in the link (…/#k3v6q2rt), if this page was opened from one. */
export const raceCode = () => /^#([a-z0-9]{6,12})$/.exec(location.hash)?.[1] ?? '';
export function raceLink(): string {
  if (!raceCode()) {
    const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
    history.replaceState(null, '', '#' + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => abc[b % abc.length]).join(''));
  }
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
    go: go.length === 2 ? [num(go[0]), num(go[1], 1, 1e7)] : null,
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
    me, others: () => roster.all(), alive: () => !dead,
    send: (s) => { room.presence({ duel: s }).catch(() => {}); },
  };
}

function openLan(): Promise<Link> {
  return new Promise((ok, no) => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/link?race=${linkKind === 'online' ? raceCode() : ''}`);
    const roster = new Roster();
    ws.onerror = () => no(new Error('no server'));
    ws.onclose = () => no(new Error('closed')); // ignored once connected
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.me) ok({
        me: m.me, others: () => roster.all(), alive: () => ws.readyState === 1,
        send: (s) => { if (ws.readyState === 1) ws.send(JSON.stringify(s)); },
      });
      else if (m.s) roster.put(m.id, m.s);
      else roster.drop(m.id);
    };
  });
}

let open: Promise<Link> | null = null;
export async function connect(): Promise<Link> {
  open ??= linkKind === 'room' ? openRoom() : openLan();
  try {
    const l = await open;
    if (!l.alive()) { open = null; return connect(); }
    return l;
  } catch (e) { open = null; throw e; }
}
