'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const playlist = (...ids) => '#EXTM3U\n' + ids.map(id =>
    `#EXTINF:-1 tvg-id="${id}",${id}\nhttps://stream.invalid/${id}.m3u8\n`).join('');

function boot(key) {
    const nodes = new Map();
    const requests = [], opened = [];
    const stored = key ? {remoteTune: {key}} : {};
    let remote;
    const node = () => ({style: {}, appendChild() {}, pause() {}, load() {}, removeAttribute() {}});
    function XHR() {
        this.open = () => {};
        this.send = () => requests.push(this);
    }
    const avplay = {
        open: url => opened.push(url), setDisplayRect() {}, setListener() {},
        prepareAsync() {}, stop() {}, close() {},
    };
    const ctx = vm.createContext({
        document: {
            querySelector: id => {
                if (!nodes.has(id)) nodes.set(id, node());
                return nodes.get(id);
            },
            addEventListener() {}, createElement: node, createTextNode: node,
        },
        window: {webapis: {avplay}}, location: {hash: key ? '#remote=1' : ''},
        LAN_EPG_BASE: 'http://epg.invalid', builtin: playlist('First'),
        load: (k, fallback) => stored[k] || fallback, save: (k, value) => { stored[k] = value; },
        epgStatus: '', mapping: {}, epgPrograms: () => [], updateGuide() {},
        XMLHttpRequest: XHR, setTimeout() {}, setInterval() {}, clearTimeout() {},
        trakt: {syncLocalCsfd() {}, pushState() {}, startRemote(options) { remote = options; }},
    });
    vm.runInContext(fs.readFileSync(require.resolve('../tv.js'), 'utf8'), ctx);
    return {opened, requests, nodes, remote, respond(...ids) {
        const request = requests.at(-1);
        request.status = 200;
        request.responseText = playlist(...ids);
        request.onload();
    }};
}

test('a tune handed off to IPTV.ER waits for the requested channel in the starting playlist', () => {
    const tv = boot('Target');
    assert.deepEqual(tv.opened, []);
    assert.equal(tv.requests.length, 1);
    tv.respond('First', 'Target');
    assert.deepEqual(tv.opened, ['https://stream.invalid/Target.m3u8']);
});

test('an unavailable Yatse channel does not replace the current stream', () => {
    const tv = boot('First');
    tv.remote.onCmd({action: 'tune', key: 'Missing'});
    tv.respond('First', 'Other');
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
    assert.match(tv.nodes.get('#notice').textContent, /není ve vybraném playlistu/);
});

test('the latest tune wins while the playlist loads, and Stop cancels a pending tune', () => {
    const tv = boot('First');
    tv.remote.onCmd({action: 'tune', key: 'Target'});
    tv.remote.onCmd({action: 'tune', key: 'Newer'});
    tv.respond('First', 'Target', 'Newer');
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8', 'https://stream.invalid/Newer.m3u8']);
    tv.remote.onCmd({action: 'tune', key: 'Cancelled'});
    tv.remote.onCmd({action: 'key', code: 413});
    tv.respond('First', 'Cancelled');
    assert.equal(tv.opened.length, 2);
});
