import test from "node:test";
import assert from "node:assert/strict";
import { T, PL, sleep, person, room, chat } from "./room.mjs";

test("DJ picks a song in Spotify and the whole room follows", async () => {
  const r = await room();
  assert.equal(await r.make(), null);
  assert.ok(r.dj.E.isDj() && !r.guest.E.isDj());
  assert.match(r.dj.notes.join(), /now a DJ/);
  r.dj.progress(60000);
  r.dj.click(T("b"));
  await sleep(80);
  for (const p of [r.host, r.dj, r.guest]) assert.equal(p.pl.uri, T("b"));
  assert.equal(r.dj.playCalls.filter((u) => u === T("b")).length, 0, "the DJ's own song isn't restarted");
  assert.match(chat(r.guest), /Dana played Song b/);
  r.end();
});

test("a guest without DJ is pulled back, and forged requests are refused", async () => {
  const r = await room();
  r.guest.progress(60000);
  r.guest.click(T("c"));
  await sleep(2200); // the regular resync runs every 2 s
  assert.equal(r.host.pl.uri, T("a"));
  assert.equal(r.guest.pl.uri, T("a"));
  r.guest.E.participants.forEach((p) => { p.isDj = true; });
  for (const m of [{ op: "play", uri: T("c") }, { op: "queue", uri: T("c") }, { op: "next" }]) r.guest.E.sendToHost({ t: "dj", ...m });
  await sleep(60);
  assert.equal(r.host.pl.uri, T("a"));
  assert.equal(r.host.queue.length + r.host.nextCalls, 0);
  assert.match(r.guest.notes.join(), /not a DJ/);
  r.end();
});

test("DJ adds a song and a playlist to the room's queue", async () => {
  const r = await room();
  await r.make();
  const m = r.dj.menus["Add to the room's queue"];
  assert.ok(m.show([T("d")]) && !r.guest.menus["Add to the room's queue"].show([T("d")]));
  assert.ok(!r.dj.menus["Suggest in Listen Together"].show([T("d")]));
  m.run([T("d")]);
  await sleep(40);
  r.dj.E.djSend("queue", PL);
  await sleep(40);
  assert.deepEqual(r.host.queue, [T("d"), T("x"), T("y")]);
  assert.equal(r.host.pl.uri, T("a"));
  assert.match(chat(r.host), /Dana added Mix \(2 songs\)/);
  assert.match(r.dj.notes.join(), /Added to the room's queue/);
  r.end();
});

test("DJ can play and queue other people's suggestions", async () => {
  const r = await room();
  await r.make();
  r.guest.E.suggest({ uri: T("e") }); r.guest.E.suggest({ uri: T("f") });
  await sleep(60);
  const [a, b] = r.dj.E.suggestions;
  await r.dj.E.queueSuggestion(a.id);
  r.dj.E.playSuggestion(b.id);
  await sleep(80);
  assert.deepEqual(r.host.queue, [T("e")]);
  assert.equal(r.guest.pl.uri, T("f"));
  assert.equal(r.host.E.suggestions.length, 0);
  r.end();
});

test("the DJ's song ending by itself doesn't change the room's song", async () => {
  const r = await room();
  await r.make();
  r.dj.pl.next = T("q");
  r.dj.songEnds(T("q"), "autoplay");
  await sleep(2200); // the regular resync runs every 2 s
  assert.equal(r.host.pl.uri, T("a"));
  assert.equal(r.dj.pl.uri, T("a"));
  r.end();
});

test("coming back from an ad isn't a pick either", async () => {
  const r = await room();
  await r.make();
  r.dj.click("spotify:ad:123"); r.dj.progress(1000);
  r.dj.click(T("q"));
  await sleep(2200); // the regular resync runs every 2 s
  assert.equal(r.host.pl.uri, T("a"));
  r.end();
});

test("next on the DJ's Spotify plays the room's queue", async () => {
  const r = await room();
  await r.make();
  r.dj.E.djSend("queue", T("d"));
  await sleep(40);
  r.dj.progress(60000);
  r.dj.pressNext(T("r"), "autoplay");
  await sleep(80);
  for (const p of [r.host, r.dj, r.guest]) assert.equal(p.pl.uri, T("d"));
  assert.match(chat(r.host), /Dana skipped/);
  r.end();
});

test("a pick while paused starts the room and credits the DJ only", async () => {
  const r = await room();
  await r.make();
  r.host.E.localName = "Host";
  r.dj.E.guestControl(false);
  await sleep(700);
  assert.equal(r.host.pl.playing, false);
  r.dj.progress(60000);
  r.dj.click(T("b"));
  await sleep(80);
  assert.ok(r.host.pl.playing && r.guest.pl.playing);
  assert.doesNotMatch(chat(r.host), /Host resumed/);
  r.end();
});

test("removing DJ takes effect at once", async () => {
  const r = await room();
  await r.make();
  await r.make(false);
  r.dj.progress(60000);
  r.dj.click(T("b"));
  await sleep(2200); // the regular resync runs every 2 s
  assert.equal(r.host.pl.uri, T("a"));
  assert.equal(r.dj.pl.uri, T("a"));
  r.end();
});

test("the DJ keeps the role after reopening Spotify, but not after being kicked", async () => {
  const r = await room();
  await r.make();
  const again = person("Dana", r.Peer, r.dj.store);
  await again.E.joinRoom({ code: r.code, displayName: "Dana" });
  await sleep(40);
  assert.ok(again.E.isDj());
  assert.equal(r.host.E.participants.length, 3);
  r.host.E.kick(again.id());
  await sleep(300);
  const third = person("Dana", r.Peer, r.dj.store);
  await third.E.joinRoom({ code: r.code, displayName: "Dana" });
  await sleep(40);
  assert.ok(!third.E.isDj());
  third.E.leave(); r.end();
});

test("the host reopening Spotify remembers who the DJs are", async () => {
  const r = await room();
  await r.make();
  r.host.E.saveSession();
  const saved = JSON.parse(r.host.store["listen-together:session"]);
  assert.equal(saved.djs.length, 1);
  await r.host.E.createRoom({ code: r.code, restore: saved, displayName: "Host" });
  assert.deepEqual(Object.keys(r.host.E.djCids), saved.djs);
  r.end();
});

test("someone on the original app can't be made DJ", async () => {
  const r = await room();
  r.host.E.participants.find((p) => p.id === r.dj.id()).djOk = false;
  assert.match(await r.make(), /needs this version/);
  assert.ok(!r.dj.E.isDj());
  r.end();
});

test("handing the room to someone keeps the DJ", async () => {
  const r = await room();
  await r.make();
  r.host.E.transferHost(r.guest.id());
  await sleep(120);
  assert.ok(r.guest.E.isHost && r.dj.E.isDj() && !r.host.E.isDj());
  r.dj.progress(60000);
  r.dj.click(T("b"));
  await sleep(80);
  for (const p of [r.host, r.dj, r.guest]) assert.equal(p.pl.uri, T("b"));
  r.end();
});
