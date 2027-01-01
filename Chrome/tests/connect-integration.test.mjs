import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const dir = new URL('../ZMRD-HAUS-Connect/', import.meta.url);
const common = await readFile(new URL('common.js', dir), 'utf8');
const uri = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const commonUrl = uri(common);
async function moduleFrom(name) {
  const source = (await readFile(new URL(name, dir), 'utf8')).replace("'./common.js'", JSON.stringify(commonUrl));
  return import(uri(source));
}
const android = await moduleFrom('android-connect.js');
const receiver = await moduleFrom('chrome-receiver.js');
const kodi = await moduleFrom('kodi.js');
const localName = '[ CHROME ] :: ABC123456789';
const tracks = [{id: 'abcdefghij1', title: 'First', artist: 'A', len: 100},
  {id: 'abcdefghij2', title: 'Second', artist: 'B', len: 120},
  {id: 'abcdefghij1', title: 'Repeated', artist: 'A', len: 100}];

test('Android transfer retains duplicate tracks, pause and Chrome sender name', async () => {
  const cmd = android.queueCommand({queue: tracks, index: 2, playing: false, position: 35});
  assert.deepEqual(cmd.queue, tracks.map(track => track.id));
  assert.equal(cmd.index, 2);
  assert.equal(cmd.paused, true);
  let sent;
  await android.send(async (path, body) => { sent = {path, body}; return {ok: true}; },
    'android-123', cmd, {id: tracks[2].id, index: 2, size: 3}, localName);
  assert.equal(sent.body.from, localName);
  assert.equal(sent.body.watch, true);
  assert.deepEqual(sent.body.cursor, {v: tracks[2].id, index: 2, size: 3});
});

test('Android handoff confirms the selected duplicate and rejects a different queue position', async () => {
  const controller = new AbortController(), handoff = 'A'.repeat(20);
  const command = android.queueCommand({queue: tracks, index: 2, playing: false, position: 35});
  const response = index => ({now: {handoff, v: tracks[2].id, music: true, index, size: 3,
    pos: 35000, len: 100000, playing: false, ended: false}});
  const confirmed = await android.confirm(async () => response(2), 'android-123', handoff,
    command, performance.now(), controller.signal);
  assert.equal(confirmed.index, 2);
  await assert.rejects(android.confirm(async () => response(0), 'android-123', handoff,
    command, performance.now(), controller.signal), /nepotvrdil správnou skladbu/);
});

test('Chrome receiver registers the requested name and acknowledges a ready paused queue', async () => {
  const controller = new AbortController(), token = 'A'.repeat(20), id = 'chrome-fixture';
  let query, posted, waits = 0;
  const state = {token, id: tracks[2].id, title: tracks[2].title, index: 2, size: 3,
    position: 35, duration: 100, playing: false, ended: false, ready: true};
  async function read(path, options) {
    if (path.includes('/wait?')) {
      if (!waits++) {
        query = new URLSearchParams(path.split('?')[1]);
        return {seq: 1, cmds: [{cmd: {type: 'music', handoff: token,
          queue: tracks.map(track => track.id), index: 2, t: 35, paused: true}}]};
      }
      if (controller.signal.aborted) throw Error('stopped');
      return new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(Error('stopped')), {once:true}));
    }
    if (path.endsWith('/devices')) return {devices: [{id, mine: true, remote: true, music: true}]};
    if (path.endsWith('/state')) { posted = options.body; controller.abort(); return {}; }
    throw Error('unexpected request');
  }
  await receiver.runReceiver({id, name: localName, signal: controller.signal, read}, {
    notice() {}, async start() { return {ready: Promise.resolve(state)}; },
    async state() { return state; }, async control() {},
  });
  assert.equal(query.get('name'), localName);
  assert.equal(query.get('music'), '1');
  assert.equal(posted.handoff, token);
  assert.equal(posted.v, tracks[2].id);
  assert.equal(posted.index, 2);
  assert.equal(posted.playing, false);
});

test('Kodi queue encoding retains duplicate IDs, order and track metadata', () => {
  const uri = new URL(kodi.queueDirectory(tracks, 0));
  const decoded = JSON.parse(uri.searchParams.get('tracks'));
  assert.deepEqual(decoded.map(track => track.id), tracks.map(track => track.id));
  assert.equal(decoded[2].title, 'Repeated');
  assert.equal(kodi.parseTrack({file: kodi.trackUri(tracks[2])}).title, 'Repeated');
});
