import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../ZMRD-HAUS-Connect/worker.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '');

test('worker forwards the original queue order when it recreates the audio document', async () => {
 for (const compact of [false, true]) {
  let listener, created = false, sent;
  const saved = {queue: [{id: 'abcdefghij2'}, {id: 'abcdefghij1'}], index: 0,
    position: 20, duration: 100, originalOrder: [1, 0]};
  if (compact) saved.queueRevision = 'fixture-queue';
  const local = {async get() { return {accountsV2: {fixture: {fx: {shuffle: true}}}}; }};
  const session = {async get() { return {active: 'fixture', player: saved, epoch: 'fixture-epoch',
    playerCursor: compact ? {queueRevision: 'fixture-queue', index: 0, position: 20, duration: 100} : null}; },
    async set() {}, async remove() {}};
  const chrome = {storage: {local, session}, declarativeNetRequest: {}, offscreen: {
    async createDocument() { created = true; },
  }, runtime: {id: 'fixture', getURL: path => path, async getContexts() { return created ? [{}] : []; },
    async sendMessage(message) { sent = message; return {queue: message.queue}; },
    onMessage: {addListener(fn) { listener = fn; }}}};
  vm.runInNewContext(source, {chrome, BASE: 'https://example.test', DEFAULT: {}, settings: x => x,
    songs: x => x, validId: () => true, deviceNameProvider: () => async () => '[ CHROME ] :: TEST',
    crypto: {randomUUID: () => 'fixture'}, console, setTimeout, clearTimeout, performance,
    AbortController, AbortSignal, createMetadataReader: () => ({}),
    playerOverview: x => x, musicArtPath: () => '', kodi: {}, android: {}, receiverPort: 'receiver'});
  const result = await new Promise(resolve => listener({target: 'worker', action: 'toggle'}, {id: 'fixture'}, resolve));
  assert.equal(result.ok, true);
  assert.equal(sent.restore, true);
  assert.deepEqual(Array.from(sent.originalOrder), [1, 0]);
  assert.equal(sent.position, 20);
 }
});
