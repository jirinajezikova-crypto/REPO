import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../ZMRD-HAUS-Connect/worker.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '');

test('worker registers Chrome receiver using the stable display name', async () => {
  let connect, registered;
  const local = {async get() { return {accountsV2: {fixture: {fx: {}, token: 'synthetic'}}}; }};
  const session = {async get() { return {active: 'fixture', epoch: 'test-epoch'}; }, async set() {}};
  const chrome = {storage: {local, session}, declarativeNetRequest: {}, runtime: {
    id: 'fixture', getURL: path => path,
    onConnect: {addListener(fn) { connect = fn; }}, onMessage: {addListener() {}},
  }};
  const name = '[ CHROME ] :: ABC123456789';
  vm.runInNewContext(source, {chrome, BASE: 'https://example.test', DEFAULT: {}, settings: x => x,
    songs: x => x, validId: () => true, deviceNameProvider: () => async () => name,
    crypto: {randomUUID: () => 'fixture-id'}, console, setTimeout, clearTimeout, performance,
    AbortController, AbortSignal, createMetadataReader: () => ({}),
    playerOverview: x => x, musicArtPath: () => '', kodi: {}, android: {validReceiver: () => false},
    receiverPort: 'receiver', async runReceiver(scope) { registered = scope; }});
  connect({name: 'receiver', sender: {id: 'fixture', url: 'popup.html'},
    onDisconnect: {addListener() {}}, disconnect() {}, postMessage() {}});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(registered.name, name);
  assert.equal(registered.id, 'chrome-fixture-id');
});

test('TV playback control is sent with the stable Chrome sender name', async () => {
  let listener, sent;
  const local = {async get() { return {accountsV2: {fixture: {fx: {}, token: 'synthetic'}}}; }};
  const session = {async get() { return {active: 'fixture', epoch: 'test-epoch'}; }};
  const chrome = {storage: {local, session}, declarativeNetRequest: {}, runtime: {
    id: 'fixture', getURL: path => path, onMessage: {addListener(fn) { listener = fn; }},
  }};
  const name = '[ CHROME ] :: ABC123456789';
  async function fetch(url, options) {
    let value;
    if (url.endsWith('/devices')) value = {devices: [{id: 'samsung-fixture', mine: true, tv: true, remote: true, music: true}]};
    else if (url.endsWith('/send')) { sent = JSON.parse(options.body); value = {ok: true}; }
    else throw Error('Unexpected fixture URL');
    return {ok: true, headers: {get: () => 'application/json'}, async json() { return value; }};
  }
  vm.runInNewContext(source, {chrome, fetch, BASE: 'https://example.test', DEFAULT: {}, settings: x => x,
    songs: x => x, validId: () => true, deviceNameProvider: () => async () => name,
    crypto: {randomUUID: () => 'fixture-id'}, console, setTimeout, clearTimeout, performance,
    AbortController, AbortSignal, createMetadataReader: () => ({}),
    playerOverview: x => x, musicArtPath: () => '', kodi: {}, android: {samsungCastId: 'samsung-fixture'},
    receiverPort: 'receiver'});
  const result = await new Promise(resolve => listener({target: 'worker', action: 'tvCommand', command: 'toggle'},
    {id: 'fixture'}, resolve));
  assert.equal(result.ok, true);
  assert.equal(sent.from, name);
  assert.equal(sent.to, 'samsung-fixture');
  assert.equal(sent.cmd.type, 'toggle');
});

test('device discovery removes only the active Chrome receiver identity', async () => {
  let listener;
  const local = {async get() { return {accountsV2: {fixture: {fx:{}, token:'synthetic'}}}; }};
  const session = {async get() { return {active:'fixture', epoch:'test-epoch',
    chromeReceiverIdentity:{active:'fixture', epoch:'test-epoch', id:'chrome-self'}}; }};
  const chrome = {storage:{local,session}, declarativeNetRequest:{}, runtime:{id:'fixture',
    getURL:path=>path,onMessage:{addListener(fn){listener=fn;}}}};
  const found = [{id:'chrome-self',name:'Self'}, {id:'chrome-peer',name:'Peer'},
    {id:'samsung-fixture',name:'TV',kind:'tv'}];
  vm.runInNewContext(source, {chrome, BASE:'https://example.test',DEFAULT:{},settings:x=>x,
    songs:x=>x,validId:()=>true,deviceNameProvider:()=>async()=> 'Chrome',
    crypto:{randomUUID:()=> 'fixture-id'},console,setTimeout,clearTimeout,performance,
    AbortController,AbortSignal,createMetadataReader:()=>({}),playerOverview:x=>x,musicArtPath:()=>'',
    kodi:{},android:{receivers:async(_read, opts)=>{assert.equal(opts.includeSamsung,true);return found;}},
    receiverPort:'receiver'});
  const result = await new Promise(resolve => listener({target:'worker',action:'androidDevices'}, {id:'fixture'}, resolve));
  assert.equal(result.ok,true);
  assert.deepEqual(Array.from(result.value, item=>item.id), ['chrome-peer','samsung-fixture']);
});
