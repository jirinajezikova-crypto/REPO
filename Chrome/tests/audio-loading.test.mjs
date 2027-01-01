import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../ZMRD-HAUS-Connect/audio.js', import.meta.url), 'utf8')
  .replace(/^import .*?;\n/, '');

function player() {
  let listener;
  const events = {}, checkpoints = [], handlers = {}, audios = [];
  class FakeAudio {
    constructor() { this.currentTime = 0; this.duration = NaN; this.readyState = 0; this.paused = true; this.ended = false; this.loads = 0; }
    pause() { this.paused = true; }
    play() { this.paused = false; return Promise.resolve(); }
    load() { this.loads++; }
    removeAttribute() { this.src = ''; }
    getAttribute(name) { return this[name]; }
    addEventListener(name, callback) {
      (handlers[name] ||= []).push(callback);
      events[name] = () => [...handlers[name]].forEach(fn => fn());
    }
    removeEventListener(name, callback) { handlers[name] = (handlers[name] || []).filter(fn => fn !== callback); }
  }
  let audio;
  const context = vm.createContext({
    Audio: class extends FakeAudio { constructor() { super(); audio = this; audios.push(this); } },
    BASE: 'https://example.test', BANDS: [], navigator: {},
    settings: x => ({volume: 0.8, width: 100, balance: 0, speed: 1, ...x}),
    clamp: (v, min, max) => Math.min(max, Math.max(min, Number.isFinite(+v) ? +v : min)),
    songs: rows => rows.map(row => ({...row})), Date, performance, setTimeout, clearTimeout,
    crypto: {randomUUID: () => 'fixture-document'}, validId: () => true,
    playerOverview: state => ({index: state.index, position: state.position, duration: state.duration,
      playing: state.playing, ready: state.ready, error: state.error}),
    chrome: {runtime: {id: 'fixture', sendMessage(message) { checkpoints.push(message); return Promise.resolve({}); },
      onMessage: {addListener(fn) { listener = fn; }}}},
  });
  vm.runInContext(source, context);
  const command = (action, extra = {}) => {
    let result;
    listener({target: 'audio', action, ...extra}, {id: 'fixture'}, value => { result = value; });
    return result;
  };
  const request = (action, extra = {}) => new Promise(resolve =>
    listener({target: 'audio', action, ...extra}, {id: 'fixture'}, resolve));
  return {audio, audios, events, checkpoints, command, request};
}

const queue = [{id: 'abcdefghij1', title: 'One'}, {id: 'abcdefghij2', title: 'Two'}];

test('a seek during metadata loading supersedes the restored position', () => {
  const p = player();
  p.command('playList', {queue, index: 0, position: 42, paused: true});
  p.audio.currentTime = 12; // Stale time from the previous media element source.
  assert.equal(p.command('state').position, 42);
  const pending = p.command('seek', {position: 70});
  assert.equal(pending.position, 70);
  assert.equal(pending.ready, false);
  p.audio.duration = 120;
  p.audio.readyState = 1;
  p.events.loadedmetadata();
  assert.equal(p.audio.currentTime, 70);
});

test('previous resets a pending resume to zero before switching tracks', () => {
  const p = player();
  p.command('playList', {queue, index: 1, position: 42, paused: true});
  assert.equal(p.command('prev').index, 1);
  assert.equal(p.command('state').position, 0);
  p.audio.duration = 120;
  p.audio.readyState = 1;
  p.events.loadedmetadata();
  assert.equal(p.audio.currentTime, 0);
});

test('the latest queued seek is bounded once duration becomes known', async () => {
  const p = player();
  p.command('playList', {queue, index: 0, position: 42, paused: true});
  p.command('seek', {position: 10});
  p.command('seek', {position: 180});
  p.audio.duration = 120;
  p.audio.readyState = 2;
  p.events.loadedmetadata();
  assert.equal(p.audio.currentTime, 120);
  assert.equal(p.command('state').ready, true);
  p.command('seek', {position: 30});
  assert.equal(p.audio.currentTime, 30);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.checkpoints.at(-1).state.position, 30);
});

test('a replacement or Stop cancels a pending seek from the previous queue', () => {
  const p = player();
  p.command('playList', {queue, index: 0, position: 42, paused: true});
  p.command('seek', {position: 70});
  p.command('playList', {queue, index: 1, position: 0, paused: true});
  p.audio.duration = 120;
  p.audio.readyState = 2;
  p.events.loadedmetadata();
  assert.equal(p.command('state').index, 1);
  assert.equal(p.audio.currentTime, 0);
  p.command('stop');
  assert.equal(p.command('state').queue.length, 0);
});

test('shuffle restores the original order and selected duplicate after the audio document closes', () => {
  const tracks = [{id: 'abcdefghij1', title: 'First'}, {id: 'abcdefghij2', title: 'Other'},
    {id: 'abcdefghij1', title: 'Repeated'}, {id: 'abcdefghij3', title: 'Last'}];
  const old = player();
  const state = old.command('playList', {queue: tracks, index: 2, fx: {shuffle: true}, paused: true});
  const saved = JSON.parse(JSON.stringify(state)); // Chrome storage serializes the checkpoint.
  assert.equal(saved.queue[saved.index].title, 'Repeated');
  assert.equal(saved.originalOrder.length, tracks.length);

  const resumed = player();
  resumed.command('playList', {...saved, fx: {shuffle: true}, restore: true, paused: true});
  const unshuffled = resumed.command('fx', {fx: {shuffle: false}});
  assert.deepEqual(Array.from(unshuffled.queue, row => row.title), tracks.map(row => row.title));
  assert.equal(unshuffled.index, 2);
  assert.equal(unshuffled.queue[unshuffled.index].title, 'Repeated');
});

test('disabling shuffle while the audio document is closed restores order at the selected track', () => {
  const old = player();
  const saved = JSON.parse(JSON.stringify(old.command('playList', {queue, index: 1, fx: {shuffle: true}, paused: true})));
  const resumed = player();
  const state = resumed.command('playList', {...saved, fx: {shuffle: false}, restore: true, paused: true});
  assert.deepEqual(Array.from(state.queue, row => row.title), ['One', 'Two']);
  assert.equal(state.index, 1);
});

test('older or invalid checkpoints keep the saved queue playable', () => {
  for (const originalOrder of [undefined, [0, 0], [0, 5]]) {
    const resumed = player();
    const state = resumed.command('playList', {queue, index: 1, originalOrder, fx: {shuffle: false}, restore: true, paused: true});
    assert.deepEqual(Array.from(state.queue, row => row.title), ['One', 'Two']);
    assert.equal(state.index, 1);
    assert.equal(state.originalOrder, null);
  }
});

const settle = () => new Promise(resolve => setImmediate(resolve));

test('a rejected old play request cannot poison the next track', async () => {
  const p = player();
  p.command('playList', {queue, index: 0, paused: true});
  let reject;
  p.audio.play = () => new Promise((_, fail) => { reject = fail; });
  p.command('toggle');
  p.command('playList', {queue, index: 1, paused: true});
  reject(Error('old track failed'));
  await settle();
  assert.equal(p.command('state').index, 1);
  assert.equal(p.command('state').error, '');
});

test('a successful retry clears the previous playback error', async () => {
  const p = player();
  p.command('playList', {queue, index: 0, paused: true});
  p.audio.play = () => Promise.reject(Error('temporary failure'));
  p.command('toggle');
  await settle();
  assert.equal(p.command('state').error, 'temporary failure');
  p.audio.play = () => { p.audio.paused = false; return Promise.resolve(); };
  p.command('toggle');
  await settle();
  assert.equal(p.command('state').error, '');
  assert.equal(p.checkpoints.at(-1).state.error, '');
});

test('a late failure after pause and a newer play does not overwrite the new state', async () => {
  const p = player();
  p.command('playList', {queue, index: 0, paused: true});
  let reject;
  p.audio.play = () => { p.audio.paused = false; return new Promise((_, fail) => { reject = fail; }); };
  p.command('toggle');
  p.command('toggle');
  p.audio.play = () => { p.audio.paused = false; return Promise.resolve(); };
  p.command('toggle');
  await settle();
  reject(Error('obsolete failure'));
  await settle();
  assert.equal(p.command('state').error, '');
  assert.equal(p.command('state').playing, true);
});

test('a play promise resolving after Stop cannot publish an obsolete checkpoint', async () => {
  const p = player();
  p.command('playList', {queue, index: 0, paused: true});
  let resolve;
  p.audio.play = () => new Promise(done => { resolve = done; });
  p.command('toggle');
  p.command('stop');
  await settle();
  const count = p.checkpoints.length;
  resolve();
  await settle();
  assert.equal(p.checkpoints.length, count);
  assert.equal(p.command('state').queue.length, 0);
});

test('a prepared handoff retains its loaded audio and applies the requested position', () => {
  const p = player();
  const warm = p.command('prepareHandoffAudio', {token: 'fixture-warm', id: queue[0].id, epoch: 'profile'});
  assert.equal(warm.prepared, true);
  const loads = p.audio.loads;
  p.audio.duration = 120;
  p.audio.readyState = 2;
  const state = p.command('playList', {queue, index: 0, position: 42, paused: true,
    epoch: 'profile', warmToken: 'fixture-warm'});
  assert.equal(p.audio.loads, loads);
  assert.equal(p.audio.currentTime, 42);
  assert.equal(state.ready, true);
  assert.equal(state.playing, false);
});

test('Android receiver confirms the paused track only after its metadata and position are ready', async () => {
  const p = player(), token = 'A'.repeat(20);
  const confirmation = p.request('playList', {queue, index: 0, position: 35, paused: true,
    epoch: 'profile', confirm: 'receiver', receiverToken: token});
  p.audio.duration = 120;
  p.audio.readyState = 2;
  p.events.loadedmetadata();
  const state = await confirmation;
  assert.equal(state.token, token);
  assert.equal(state.id, queue[0].id);
  assert.equal(state.position, 35);
  assert.equal(state.playing, false);
  assert.equal(state.ready, true);
});

test('Android receiver waits for the playing event before confirming an active transfer', async () => {
  const p = player(), token = 'B'.repeat(20);
  let completed = false;
  const confirmation = p.request('playList', {queue, index: 1, position: 15, paused: false,
    epoch: 'profile', confirm: 'receiver', receiverToken: token}).then(value => { completed = true; return value; });
  p.audio.duration = 120;
  p.audio.readyState = 2;
  p.events.loadedmetadata();
  await settle();
  assert.equal(completed, false);
  p.events.playing();
  const state = await confirmation;
  assert.equal(state.id, queue[1].id);
  assert.equal(state.position, 15);
  assert.equal(state.playing, true);
  assert.equal(state.ready, true);
});

test('a ready current track can prefetch and promote the next music item', async () => {
  const p = player();
  p.command('playList', {queue, index: 0, paused: false});
  const current = p.audio, ended = p.events.ended;
  current.duration = 100;
  current.readyState = 4;
  current.currentTime = 95;
  current.buffered = {length: 1, start: () => 0, end: () => 100};
  p.events.loadedmetadata();
  current.currentTime = 95;
  p.events.timeupdate();
  assert.equal(p.audios.length, 2);
  assert.match(p.audios[1].src, /abcdefghij2/);
  current.ended = true;
  ended();
  await settle();
  assert.equal(p.command('state').index, 1);
  assert.equal(p.audios[1].paused, false);
  assert.equal(current.src, '');
});
