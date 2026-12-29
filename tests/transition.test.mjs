import test from "node:test";
import assert from "node:assert/strict";
import { T, sleep, room } from "./room.mjs";

// The guest's Spotify reaches the end about a second before the host's
async function nearEnd() {
  const r = await room();
  await sleep(1600); // past the grace period after joining
  for (const p of [r.host, r.dj, r.guest]) p.progress(p.pl.dur - 900);
  r.guest.playCalls.length = r.guest.seeks.length = 0;
  return r;
}

test("a guest who finishes first doesn't hear the old song again", async () => {
  const r = await nearEnd();
  r.guest.songEnds(T("q"), "autoplay"); // their own Spotify moves on to something else
  await sleep(60);
  assert.equal(r.guest.pl.playing, false, "waits in silence instead of playing something else");
  r.host.songEnds(T("b"));
  await sleep(80);
  assert.deepEqual(r.guest.playCalls, [T("b")]);
  assert.ok(r.guest.pl.playing);
  assert.ok(r.host.pl.playing, "the wait never pauses the room");
  r.end();
});

test("nor when their Spotify just stops at the end", async () => {
  const r = await nearEnd();
  r.guest.pl.pos = 0; r.guest.pl.playing = false; // same song, back at the start
  r.host.E.broadcastState();
  await sleep(40);
  assert.deepEqual([r.guest.seeks.length, r.guest.pl.playing], [0, false]);
  r.host.songEnds(T("b"));
  await sleep(80);
  assert.deepEqual(r.guest.playCalls, [T("b")]);
  assert.ok(r.guest.pl.playing);
  r.end();
});

test("nor when their Spotify is set to repeat the song", async () => {
  const r = await nearEnd();
  r.guest.progress(300); // starts over
  await sleep(40);
  assert.equal(r.guest.pl.playing, false);
  assert.ok(r.host.pl.playing);
  r.host.songEnds(T("b"));
  await sleep(80);
  assert.deepEqual(r.guest.playCalls, [T("b")]);
  assert.ok(r.guest.pl.playing);
  r.end();
});

test("a guest's Spotify stopping at the end doesn't pause the room", async () => {
  const r = await nearEnd();
  r.guest.stops();
  await sleep(40);
  assert.ok(r.host.pl.playing);
  assert.doesNotMatch(r.host.E.chatLog.map((m) => m.text).join(), /paused/);
  r.end();
});

test("the same goes for a DJ, and their pick mid-song still works", async () => {
  const r = await nearEnd();
  await r.make();
  r.dj.songEnds(T("q"), "autoplay");
  await sleep(60);
  assert.ok(!r.dj.pl.playing && r.host.pl.uri === T("a"));
  r.host.songEnds(T("b"));
  await sleep(80);
  assert.deepEqual([r.dj.pl.uri, r.dj.pl.playing], [T("b"), true]);
  r.dj.progress(60000); r.dj.click(T("c"));
  await sleep(80);
  assert.equal(r.host.pl.uri, T("c"));
  r.end();
});

test("a room on repeat goes round together", async () => {
  const r = await nearEnd();
  r.guest.progress(300);
  await sleep(30);
  r.host.progress(400); r.host.E.broadcastState();
  await sleep(40);
  assert.deepEqual([r.guest.pl.uri, r.guest.pl.playing, r.guest.seeks.length], [T("a"), true, 0]);
  r.end();
});

test("pausing in the middle still pauses everyone", async () => {
  const r = await room();
  await sleep(1600);
  r.guest.progress(60000);
  r.guest.stops();
  await sleep(40);
  assert.equal(r.host.pl.playing, false);
  r.end();
});

test("the next song starts without a jump", async () => {
  const r = await nearEnd();
  r.host.songEnds(T("b"));
  await sleep(80);
  assert.equal(r.guest.pl.uri, T("b"));
  assert.deepEqual(r.guest.seeks, []);
  r.end();
});

test("a guest who is really behind still catches up", async () => {
  const r = await room();
  await sleep(1600);
  r.host.pl.pos = 60000; r.guest.pl.pos = 50000;
  r.host.E.broadcastState();
  await sleep(40);
  assert.ok(Math.abs(r.guest.pl.pos - 60000) < 500);
  // and one who wandered off mid-song is brought back
  r.guest.progress(60000); r.guest.click(T("c"));
  await sleep(2100);
  assert.equal(r.guest.pl.uri, T("a"));
  r.end();
});
