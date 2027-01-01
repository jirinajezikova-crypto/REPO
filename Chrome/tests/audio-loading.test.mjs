import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../ZMRD-HAUS-Connect/audio.js', import.meta.url), 'utf8')
  .replace(/^import .*?;\n/, '');

function player() {
  let listener;
  const events = {}, checkpoints = [];
  class FakeAudio {
    constructor() { this.currentTime = 0; this.duration = NaN; this.readyState = 0; this.paused = true; }
    pause() { this.paused = true; }
    play() { this.paused = false; return Promise.resolve(); }
    load() {}
    removeAttribute() { this.src = ''; }
    getAttribute(name) { return this[name]; }
    addEventListener(name, callback) { events[name] = callback; }
  }
  let audio;
  const context = vm.createContext({
    Audio: class extends FakeAudio { constructor() { super(); audio = this; } },
    BASE: 'https://example.test', BANDS: [], navigator: {},
    settings: x => ({volume: 0.8, width: 100, balance: 0, speed: 1, ...x}),
    clamp: (v, min, max) => Math.min(max, Math.max(min, Number.isFinite(+v) ? +v : min)),
    songs: rows => rows, Date,
    chrome: {runtime: {id: 'fixture', sendMessage(message) { checkpoints.push(message); return Promise.resolve({}); },
      onMessage: {addListener(fn) { listener = fn; }}}},
  });
  vm.runInContext(source, context);
  const command = (action, extra = {}) => {
    let result;
    listener({target: 'audio', action, ...extra}, {id: 'fixture'}, value => { result = value; });
    return result;
  };
  return {audio, events, checkpoints, command};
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

test('the latest queued seek is bounded once duration becomes known', () => {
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
