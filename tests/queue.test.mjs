import test from "node:test";
import assert from "node:assert/strict";
import { T, sleep, person, room, chat } from "./room.mjs";

const names = (p) => p.E.queue.items.map((i) => i.name.slice(-1)).join("");
const id = (p, n) => p.E.queue.items.find((i) => i.name.endsWith(n)).id;
const settle = () => sleep(60);
// Host's queue: b, c added by hand; then d, e from their playlist
async function withQueue() {
  const r = await room();
  r.host.queue.push(T("b"), T("c"));
  r.host.upNext = [T("d"), T("e")];
  r.host.E.refreshQueue();
  await r.make();
  await settle();
  return r;
}

test("everyone sees the host's queue, with covers and who added what", async () => {
  const r = await withQueue();
  for (const p of [r.host, r.dj, r.guest]) assert.equal(names(p), "bcde");
  const first = r.guest.E.queue.items[0];
  assert.equal(first.by, "Host");
  assert.equal(first.sub, "Band");
  assert.match(first.art, /^https:\/\/i\.scdn\.co\/image\//);
  assert.deepEqual([...r.guest.E.queue.items.map((i) => i.queued)], [true, true, false, false]);
  r.dj.E.djSend("queue", T("f"));
  await settle();
  assert.equal(names(r.guest), "bcfde");
  assert.equal(r.guest.E.queue.items[2].by, "Dana");
  r.end();
});

test("someone who joins later gets the queue too", async () => {
  const r = await withQueue();
  const late = person("Lee", r.Peer);
  await late.E.joinRoom({ code: r.code, displayName: "Lee" });
  await settle();
  assert.equal(names(late), "bcde");
  late.E.leave(); r.end();
});

test("changes the host makes in Spotify itself show up by themselves", async () => {
  const r = await withQueue();
  r.host.queue.shift(); r.host.uids.shift();
  await sleep(2200);
  assert.equal(names(r.guest), "cde");
  r.end();
});

test("host and DJ can remove songs, also from what comes after", async () => {
  const r = await withQueue();
  assert.equal(await r.host.E.queueAction("remove", id(r.host, "b")), null);
  await r.dj.E.queueAction("remove", id(r.dj, "c"));
  await settle();
  await r.dj.E.queueAction("remove", id(r.dj, "d"));
  await settle();
  for (const p of [r.host, r.dj, r.guest]) assert.equal(names(p), "e");
  assert.match(chat(r.guest), /Host removed Song b from the queue\n.*Dana removed Song c/);
  r.end();
});

test("only one copy goes when a song is in the queue twice", async () => {
  const r = await withQueue();
  r.host.queue.push(T("b"));
  r.host.E.refreshQueue();
  await settle();
  await r.dj.E.queueAction("remove", r.dj.E.queue.items[2].id);
  await settle();
  assert.equal(names(r.guest), "bcde");
  r.end();
});

test("play next and play now", async () => {
  const r = await withQueue();
  await r.dj.E.queueAction("top", id(r.dj, "c"));
  await settle();
  assert.equal(names(r.guest), "cbde");
  await r.dj.E.queueAction("play", id(r.dj, "b"));
  await sleep(100);
  assert.equal(names(r.guest), "cde");
  for (const p of [r.host, r.dj, r.guest]) assert.equal(p.pl.uri, T("b"));
  r.end();
});

test("a guest without DJ can't touch the queue, even by faking requests", async () => {
  const r = await withQueue();
  assert.match(await r.guest.E.queueAction("remove", id(r.guest, "b")), /not a DJ/);
  for (const op of ["q-remove", "q-top", "q-play"]) r.guest.E.sendToHost({ t: "dj", op, id: id(r.guest, "c") });
  r.guest.E.clearQueue();
  await settle();
  assert.equal(names(r.host), "bcde");
  assert.equal(r.host.pl.uri, T("a"));
  r.end();
});

test("a DJ can't clear the whole queue, the host can", async () => {
  const r = await withQueue();
  await r.dj.E.clearQueue();
  r.dj.E.sendToHost({ t: "dj", op: "q-clear" });
  await settle();
  assert.equal(names(r.host), "bcde");
  await r.host.E.clearQueue();
  await settle();
  assert.equal(names(r.guest), "de");
  r.end();
});

test("two people removing the same song, and Spotify refusing", async () => {
  const r = await withQueue();
  const same = id(r.dj, "b");
  await r.host.E.queueAction("remove", id(r.host, "b"));
  await r.dj.E.queueAction("remove", same);
  await settle();
  assert.match(r.dj.notes.join(), /no longer in the queue/);
  assert.equal(names(r.dj), "cde");
  r.host.locked = true;
  await r.dj.E.queueAction("remove", id(r.dj, "c"));
  await settle();
  assert.match(r.dj.notes.join(), /didn't allow/);
  assert.equal(names(r.dj), "cde");
  r.end();
});

test("many songs added at once keep who added them", async () => {
  const r = await room();
  await r.make();
  [..."fghijk"].forEach((c) => r.dj.E.djSend("queue", T(c)));
  await sleep(100);
  assert.deepEqual([...new Set(r.guest.E.queue.items.map((i) => i.by))], ["Dana"]);
  assert.equal(names(r.guest), "fghijk");
  r.end();
});

test("after handing over the room, the queue shown is the new host's", async () => {
  const r = await withQueue();
  r.guest.queue.push(T("z"));
  r.host.E.transferHost(r.guest.id());
  await sleep(150);
  for (const p of [r.host, r.dj, r.guest]) assert.equal(names(p), "z");
  r.end();
});

test("files that are only on the host's PC are marked, and a broken queue message is ignored", async () => {
  const r = await room();
  r.host.queue.push("spotify:local:A:B:C:100");
  r.host.E.refreshQueue();
  await settle();
  assert.equal(r.guest.E.queue.items[0].local, true);
  assert.ok(!JSON.stringify(r.guest.E.queue).includes("spotify:local"));
  r.host.E.sendAll({ t: "queue", queue: { items: [null, { id: "<b>" }, { id: "ok1", name: "X", art: "https://evil.example/a.png" }], more: "x" } });
  await sleep(20);
  assert.equal(r.guest.E.queue.items.length, 1);
  assert.equal(r.guest.E.queue.items[0].art, null);
  r.end();
});
