// Runs the real engine.js for several people in one simulated room (fake PeerJS and fake Spotify).
//   node --test --test-force-exit "tests/*.test.mjs"
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";

const SRC = readFileSync(new URL("../listen-together/engine.js", import.meta.url), "utf8");
export const T = (c) => "spotify:track:" + c.repeat(22);
export const PL = "spotify:playlist:" + "p".repeat(22);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function emitter(o = {}) {
  const l = {};
  o.on = (e, f) => (l[e] ||= []).push(f);
  o.fire = (e, d) => (l[e] || []).forEach((f) => f(d));
  return o;
}

function network() {
  const peers = {};
  let n = 0;
  return class Peer {
    constructor(id) {
      emitter(this);
      this.id = id || "peer" + ++n;
      peers[this.id] = this;
      setTimeout(() => this.fire("open", this.id), 1);
    }
    connect(to) {
      const mk = (peer) => emitter({ peer, open: false });
      const a = mk(to), b = mk(this.id);
      const wire = (x, y) => {
        x.send = (d) => setTimeout(() => y.open && y.fire("data", d), 2);
        x.close = () => {
          if (!x.open) return;
          x.open = false;
          setTimeout(() => { y.open = false; }, 3); // what was already sent still arrives
          setTimeout(() => { x.fire("close"); y.fire("close"); }, 4);
        };
      };
      wire(a, b); wire(b, a);
      setTimeout(() => {
        if (!peers[to]) return this.fire("error", { type: "peer-unavailable" });
        peers[to].fire("connection", b);
        a.open = b.open = true;
        b.fire("open"); a.fire("open");
      }, 2);
      return a;
    }
    destroy() { delete peers[this.id]; }
  };
}

export function person(name, Peer, store = {}) {
  const ev = {};
  const pl = { uri: null, provider: "context", pos: 0, playing: false, dur: 200000, next: null };
  const item = (uri, uid, provider) => ({ uri, uid, provider, name: "Song " + uri.slice(-1), artists: [{ name: "Band" }], images: [{ url: "spotify:image:" + "0".repeat(40) }] });
  const s = { name, pl, store, notes: [], queue: [], uids: [], uidN: 0, upNext: [], menus: {}, playCalls: [], seeks: [], nextCalls: 0 };
  const fire = (e) => (ev[e] || []).forEach((f) => f());
  const change = (uri, provider = "context") => {
    Object.assign(pl, { uri, provider, pos: 0, playing: true });
    fire("songchange");
  };
  // What the person does by hand in Spotify
  s.click = (uri) => change(uri);
  s.pressNext = (uri, provider) => change(uri, provider);
  s.songEnds = (uri, provider) => { pl.pos = pl.dur - 200; fire("onprogress"); change(uri, provider); };
  s.stops = () => { pl.playing = false; fire("onplaypause"); };
  s.progress = (pos) => { pl.pos = pos; fire("onprogress"); };
  const Player = {
    addEventListener: (e, f) => (ev[e] ||= []).push(f),
    get data() { return pl.uri ? { item: { uri: pl.uri, name: pl.uri, provider: pl.provider, artists: [] } } : null; },
    getProgress: () => pl.pos, getDuration: () => pl.dur, isPlaying: () => pl.playing,
    seek: (p) => { s.seeks.push(p); pl.pos = p; },
    play: () => { if (!pl.playing) { pl.playing = true; fire("onplaypause"); } },
    pause: () => { if (pl.playing) { pl.playing = false; fire("onplaypause"); } },
    playUri: (u) => { s.playCalls.push(u); setTimeout(() => { const was = pl.playing; change(u); if (!was) fire("onplaypause"); }, 5); },
    next: () => { s.nextCalls++; change((s.uids.shift(), s.queue.shift()) || T("z")); }
  };
  const el = () => ({ style: {}, appendChild() {}, classList: { add() {} } });
  const ctx = {
    console, setTimeout, setInterval: (f, ms) => { const i = setInterval(f, ms); i.unref(); return i; },
    clearTimeout, clearInterval, URL, TextEncoder, atob, Uint8Array, crypto: webcrypto, Peer,
    fetch: () => Promise.reject(new Error("offline")),
    navigator: { language: "en" },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    document: { createElement: el, head: el(), documentElement: { lang: "en", appendChild() {} }, querySelector: () => null, getElementById: () => null },
    Spicetify: {
      Player, Locale: { getLocale: () => "en" },
      get Queue() { return { nextTracks: pl.next ? [{ contextTrack: { uri: pl.next } }] : [] }; },
      Platform: {
        // Same behaviour as Spotify's own: getQueue, addToQueue, removeFromQueue, reorderQueue, clearQueue, skipToNext
        PlayerAPI: {
          getQueue: () => ({
            current: null,
            queued: s.queue.map((uri, i) => item(uri, s.uids[i] ||= "q" + s.uidN++, "queue")),
            nextUp: s.upNext.map((uri, i) => item(uri, "c" + i, "context"))
          }),
          addToQueue: async (i) => { s.queue.push(...i.map((x) => x.uri)); },
          removeFromQueue: async (refs) => {
            if (s.locked) throw new Error("restricted");
            for (const r of refs) {
              const i = s.queue.findIndex((u, n) => u === r.uri && s.uids[n] === r.uid);
              if (i >= 0) { s.queue.splice(i, 1); s.uids.splice(i, 1); } else s.upNext = s.upNext.filter((u) => u !== r.uri);
            }
          },
          reorderQueue: async ([r], { before }) => {
            const i = s.queue.indexOf(r.uri);
            if (i >= 0) { s.queue.splice(i, 1); s.uids.splice(i, 1); }
            const at = s.queue.indexOf(before.uri);
            s.queue.splice(at, 0, r.uri); s.uids.splice(at, 0, r.uid);
          },
          clearQueue: async () => { s.queue.length = 0; s.uids.length = 0; },
          skipToNext: async (r) => {
            const i = s.queue.indexOf(r.uri);
            if (i >= 0) { s.queue.splice(i, 1); s.uids.splice(i, 1); }
            change(r.uri);
          }
        },
        PlaylistAPI: { getMetadata: async () => ({ name: "Mix" }), getContents: async () => ({ items: [{ uri: T("x") }, { uri: T("y") }] }) }
      },
      CosmosAsync: { get: async (u) => (/tracks\//.test(u) ? { name: "Song " + u.slice(-1), artists: [] } : null) },
      showNotification: (m) => s.notes.push(m),
      ContextMenu: { Item: class { constructor(label, run, show) { s.menus[label] = { run, show }; } register() {} } }
    }
  };
  ctx.window = ctx;
  vm.runInNewContext(SRC, ctx);
  s.E = ctx.ListenTogether.Engine;
  s.id = () => s.E.peer.id;
  return s;
}

export async function room() {
  const Peer = network();
  const host = person("Host", Peer), dj = person("Dana", Peer), guest = person("Gus", Peer);
  host.click(T("a"));
  const code = await host.E.createRoom({ displayName: "Host", roomName: "R" });
  for (const p of [dj, guest]) await p.E.joinRoom({ code, displayName: p.name });
  await sleep(60);
  assert.equal(dj.pl.uri, T("a"));
  const make = async (on = true) => { const r = host.E.setDj(dj.id(), on); await sleep(20); return r; };
  const end = () => [dj, guest, host].forEach((p) => p.E.leave());
  return { Peer, host, dj, guest, code, make, end };
}
export const chat = (p) => p.E.chatLog.map((m) => m.text).join("\n");

