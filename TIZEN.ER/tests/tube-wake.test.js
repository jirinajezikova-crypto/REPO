'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const {screen} = require('./tube-harness');

function wakeFixture({paired = true, accept = true, config} = {}) {
    const pending = [], timers = new Map(), listeners = {}, handed = [];
    let nextTimer = 0, now = Date.now();
    const document = {hidden: false, addEventListener(name, fn) { listeners[name] = fn; },
        removeEventListener(name) { delete listeners[name]; }};
    const window = {addEventListener(name, fn) { listeners[name] = fn; },
        removeEventListener(name) { delete listeners[name]; }};
    function Xhr() {
        this.open = (_method, url) => { this.url = url; };
        this.abort = () => {
            this.aborted = true;
            this.detachedAtAbort = [this.onload, this.onerror, this.ontimeout].every(fn => fn === null);
        };
        this.send = () => pending.push(this);
    }
    const localStorage = {getItem: () => config !== undefined ? config : paired ?
        JSON.stringify({address: 'http://bridge.invalid:58081', code: 'fictional-code'}) : null};
    const ctx = vm.createContext({document, window, localStorage, XMLHttpRequest: Xhr,
        Date: class extends Date { static now() { return now; } },
        setTimeout(fn, ms) { timers.set(++nextTimer, {fn, ms}); return nextTimer; },
        clearTimeout(id) { timers.delete(id); }});
    for (const file of ['tube-media.js','tube-wake.js'])
        vm.runInContext(fs.readFileSync(require.resolve('../' + file), 'utf8'), ctx);
    const stop = ctx.tubeWake.start(value => { handed.push(value); return accept; });
    return {pending, timers, listeners, handed, document, stop,
        advance(ms) { now += ms; },
        fire(ms) {
            for (const [id, t] of [...timers]) if (t.ms === ms && timers.delete(id)) t.fn();
        },
        reply(value, request = pending.at(-1)) {
            request.status = 200;
            request.responseText = JSON.stringify(value);
            request.onload();
        },
    };
}

test('Android selection wakes TubeHaus, transfers controls and resumes polling at the delivered cursor', () => {
    for (const kind of ['music', 'video']) {
        const wake = wakeFixture();
        wake.fire(80);
        wake.reply({seq: 4, cmds: []});
        wake.fire(80);
        assert.match(wake.pending.at(-1).url, /since=4&music=1&compact=1$/);
        const cmd = kind === 'music' ? {type:'music', queue:['abcdefghi01','abcdefghi02'], index:0} :
            {type:'play', id:'abcdefghi02'};
        wake.reply({seq: 5, cmds: [{cmd}, {cmd:{type:'seek', to:12}}, {cmd:{type:'pause'}}]});
        assert.equal(wake.handed.length, 1);
        assert.equal(wake.pending.length, 2);
        wake.fire(80);
        assert.equal(wake.pending.length, 2);

        const tv = screen({launch:{from:'iptv', cast:wake.handed[0]}});
        tv.setPlayerTime(0);
        const request = tv.requests.find(r => r.x.url.includes('/api/v1/videos/abcdefghi02')) ||
            tv.requests.find(r => r.x.url.includes('/api/v1/videos/abcdefghi01'));
        assert.ok(request, 'the handoff starts loading without waiting for the catalog');
        assert.equal(tv.requests.some(r => r.body && r.body.method === 'Files.GetDirectory'), false);
        const audio = {itag:140, type:'audio/mp4; codecs="mp4a.40.2"', url:'/media/aaaaaaaaaaaaaaaaaaaaaaaa'};
        const video = {itag:18, type:'video/mp4; codecs="avc1.42E01E, mp4a.40.2"', qualityLabel:'720p',
            url:'/media/bbbbbbbbbbbbbbbbbbbbbbbb'};
        tv.respond({adaptiveFormats:[audio], formatStreams:[video], lengthSeconds:100}, request);
        assert.equal(tv.remote.getState().mediaType, kind === 'music' ? 'audio' : 'video');
        assert.equal(tv.remote.getState().paused, true);
        if (kind === 'music') assert.equal(tv.remote.getState().time, 12);
        else assert.equal(tv.seeks.at(-1), 12000);
        tv.flush(80);
        assert.match(tv.requests.findLast(r => r.x.url.includes('/cast/wait?')).x.url, /since=5&music=1&compact=1$/);
    }
});

test('invalid selection, Stop and missing pairing never interrupt the current section', () => {
    for (const opts of [{paired:false}, {config:'null'}, {config:'{broken'}]) {
        const unpaired = wakeFixture(opts);
        unpaired.fire(80);
        assert.equal(unpaired.pending.length, 0);
    }
    const wake = wakeFixture();
    wake.fire(80);
    wake.reply({seq:1, cmds:[{cmd:{type:'play', id:'invalid'}}]});
    wake.fire(80);
    wake.reply({seq:2, cmds:[{cmd:{type:'play', id:'abcdefghi01'}}, {cmd:{type:'stop'}}]});
    wake.fire(80);
    assert.equal(wake.handed.length, 0);
    assert.match(wake.pending.at(-1).url, /since=2/);
    const active = wake.pending.at(-1), stale = active.onload;
    wake.stop();
    assert.equal(active.aborted, true);
    active.status = 200;
    active.responseText = JSON.stringify({seq:3, cmds:[{cmd:{type:'play', id:'abcdefghi01'}}]});
    stale();
    assert.equal(wake.handed.length, 0);
});

test('a failed handoff keeps the current section and retries without losing the selection', () => {
    const wake = wakeFixture({accept:false});
    wake.fire(80);
    wake.reply({seq:4, cmds:[{cmd:{type:'play', id:'abcdefghi01'}}]});
    assert.equal(wake.handed.length, 1);
    wake.fire(5000);
    assert.match(wake.pending.at(-1).url, /since=-1/);
    wake.stop();
});

test('wake advances past long control-only batches and delivers a later selection on an old bridge', () => {
    for (const kind of ['music', 'video']) {
        const wake = wakeFixture();
        const controls = Array.from({length: 150}, () => ({cmd: {type: 'pause'}}));
        wake.fire(80);
        const unsupported = wake.pending.at(-1);
        unsupported.status = 404;
        unsupported.onload();
        wake.fire(80);
        wake.reply({seq: 5, cmds: [{cmd: {type: 'play', id: 'abcdefghi01'}},
            {cmd: {type: 'stop'}}, ...controls]});
        assert.equal(wake.handed.length, 0);
        wake.fire(80);
        assert.match(wake.pending.at(-1).url, /since=5&music=1$/);
        const selection = kind === 'music' ? {type: 'music', queue: ['abcdefghi01', 'abcdefghi02'], index: 1} :
            {type: 'play', id: 'abcdefghi02'};
        const suffix = [{cmd: selection}, {cmd: {type: 'seek', to: 12}}, {cmd: {type: 'pause'}}];
        wake.reply({seq: 6, cmds: [...controls, ...suffix]});
        assert.equal(wake.handed.length, 1);
        assert.equal(JSON.stringify(wake.handed[0].events), JSON.stringify(suffix));
        const tv = screen({launch: {from: 'iptv', cast: wake.handed[0]}});
        tv.setPlayerTime(0);
        const stream = tv.requests.find(r => r.x.url.includes('/api/v1/videos/abcdefghi02'));
        assert.ok(stream);
        const audio = {itag: 140, type: 'audio/mp4; codecs="mp4a.40.2"', url: '/media/aaaaaaaaaaaaaaaaaaaaaaaa'};
        const video = {itag: 18, type: 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"', qualityLabel: '720p',
            url: '/media/bbbbbbbbbbbbbbbbbbbbbbbb'};
        tv.respond({adaptiveFormats: [audio], formatStreams: [video], lengthSeconds: 100}, stream);
        assert.equal(tv.remote.getState().paused, true);
        if (kind === 'music') assert.equal(tv.remote.getState().time, 12);
        else assert.equal(tv.seeks.at(-1), 12000);
        assert.equal(tv.remote.getState().mediaType, kind === 'music' ? 'audio' : 'video');
    }
});

test('wake keeps its cursor when too many controls follow a valid selection', () => {
    const wake = wakeFixture();
    wake.fire(80);
    wake.reply({seq: 5, cmds: []});
    wake.fire(80);
    wake.reply({seq: 6, cmds: [{cmd: {type: 'play', id: 'abcdefghi01'}},
        ...Array.from({length: 128}, () => ({cmd: {type: 'pause'}}))]});
    assert.equal(wake.handed.length, 0);
    wake.fire(500);
    assert.match(wake.pending.at(-1).url, /since=5&music=1&compact=1$/);
    wake.stop();
});

test('wake preserves complete short command batches during handoff', () => {
    const wake = wakeFixture();
    const batch = [{cmd: {type: 'pause'}}, {cmd: {type: 'play', id: 'abcdefghi01'}},
        {cmd: {type: 'seek', to: 12}}];
    wake.fire(80);
    wake.reply({seq: 1, cmds: batch});
    assert.equal(JSON.stringify(wake.handed[0].events), JSON.stringify(batch));
});

test('an older bridge falls back to the original wake poll without losing its cursor', () => {
    const wake = wakeFixture();
    wake.fire(80);
    const first = wake.pending.at(-1);
    assert.match(first.url, /since=-1&music=1&compact=1$/);
    first.status = 404;
    first.onload();
    wake.fire(80);
    assert.match(wake.pending.at(-1).url, /since=-1&music=1$/);
    wake.reply({seq: 5, cmds: [{cmd: {type: 'play', id: 'abcdefghi01'}}]});
    assert.equal(wake.handed.length, 1);
    assert.equal(wake.handed[0].seq, 5);
});

test('wake retries compact polling after network recovery or an upgraded bridge', () => {
    const wake = wakeFixture();
    const reject = () => { const req = wake.pending.at(-1); req.status = 404; req.onload(); };
    wake.fire(80);
    wake.reply({seq: 9, cmds: []});
    wake.fire(80);
    reject();
    wake.fire(80);
    const legacy = wake.pending.at(-1);
    assert.match(legacy.url, /since=9&music=1$/);
    wake.listeners.online();
    assert.equal(legacy.aborted, true);
    wake.fire(80);
    assert.match(wake.pending.at(-1).url, /since=9&music=1&compact=1$/);
    reject();
    wake.fire(80);
    wake.reply({seq: 9, cmds: []});
    wake.advance(59999);
    wake.fire(1000);
    assert.match(wake.pending.at(-1).url, /since=9&music=1$/);
    wake.reply({seq: 9, cmds: []});
    wake.advance(1);
    wake.fire(1000);
    assert.match(wake.pending.at(-1).url, /since=9&music=1&compact=1$/);
    wake.reply({seq: 10, cmds: [{cmd: {type: 'play', id: 'abcdefghi01'}}]});
    assert.equal(wake.handed[0].seq, 10);
});

test('wake retries compact mode if the TV clock moves backwards', () => {
    const wake = wakeFixture();
    wake.fire(80);
    const first = wake.pending.at(-1);
    first.status = 404;
    first.onload();
    wake.advance(-1);
    wake.fire(80);
    assert.match(wake.pending.at(-1).url, /since=-1&music=1&compact=1$/);
    wake.stop();
});

test('reconnection and visibility changes do not replay or revive an old request', () => {
    const wake = wakeFixture();
    wake.fire(80);
    wake.reply({seq:10, cmds:[]});
    wake.fire(80);
    const first = wake.pending.at(-1), late = first.onload;
    wake.listeners.online();
    assert.equal(first.aborted, true);
    wake.fire(80);
    assert.match(wake.pending.at(-1).url, /since=10/);
    first.status = 200;
    first.responseText = JSON.stringify({seq:11, cmds:[{cmd:{type:'play', id:'abcdefghi01'}}]});
    late();
    assert.equal(wake.handed.length, 0);
    wake.document.hidden = true;
    wake.listeners.visibilitychange();
    assert.equal(wake.pending.at(-1).aborted, true);
    wake.document.hidden = false;
    wake.listeners.visibilitychange();
    wake.fire(80);
    assert.match(wake.pending.at(-1).url, /since=10/);
    wake.reply({seq:1, cmds:[{cmd:{type:'play', id:'abcdefghi01'}}]});
    assert.equal(wake.handed.length, 0, 'a reset sequence first re-registers');
    wake.fire(80);
    assert.match(wake.pending.at(-1).url, /since=-1/);
    wake.stop();
});

test('Android wake retires both kinds of timed-out poll before retrying the last acknowledged position', () => {
    for (const cause of ['native', 'watchdog']) {
        const wake = wakeFixture();
        wake.fire(80);
        wake.reply({seq: 40, cmds: []});
        wake.fire(80);
        const timedOut = wake.pending.at(-1), late = timedOut.onload;
        if (cause === 'native') timedOut.ontimeout();
        else wake.fire(36000);
        assert.equal(timedOut.aborted, true, cause);
        assert.equal(timedOut.detachedAtAbort, true, cause);
        assert.equal(wake.pending.length, 2);
        wake.fire(500);
        const current = wake.pending.at(-1);
        assert.match(current.url, /since=40&music=1/);
        assert.equal(wake.pending.length, 3);

        timedOut.status = 200;
        timedOut.responseText = JSON.stringify({seq: 41, cmds: [{cmd: {type: 'play', id: 'abcdefghi01'}}]});
        late();
        assert.equal(wake.handed.length, 0);
        const cmd = cause === 'native' ? {type: 'play', id: 'abcdefghi02'} :
            {type: 'music', queue: ['abcdefghi02'], index: 0};
        wake.reply({seq: 42, cmds: [{cmd}]}, current);
        assert.equal(wake.handed.length, 1);
        assert.equal(wake.handed[0].seq, 42);
        assert.equal(wake.handed[0].events[0].cmd.type, cmd.type);
        wake.fire(36000);
        wake.fire(1500);
        assert.equal(wake.pending.length, 3, 'the handoff stops the wake listener');
    }
});

test('pagehide cancels phone polling even if document.hidden has not changed', () => {
    const wake = wakeFixture();
    wake.fire(80);
    const active = wake.pending.at(-1), late = active.onload;
    wake.listeners.pagehide();
    assert.equal(active.aborted, true);
    active.status = 200;
    active.responseText = JSON.stringify({seq:1, cmds:[{cmd:{type:'play', id:'abcdefghi01'}}]});
    late();
    wake.listeners.online();
    wake.fire(80);
    assert.equal(wake.handed.length, 0);
    assert.equal(wake.pending.length, 1);
    wake.listeners.pageshow();
    wake.fire(80);
    assert.equal(wake.pending.length, 2);
    wake.reply({seq:1, cmds:[{cmd:{type:'play', id:'abcdefghi01'}}]});
    assert.equal(wake.handed.length, 1);
    assert.equal(wake.listeners.pagehide, undefined);
    assert.equal(wake.listeners.pageshow, undefined);
});

test('Android wake replaces an old request after silent standby without interrupting IPTV or PLAY.ER', () => {
    const wake = wakeFixture();
    wake.fire(80);
    wake.reply({seq: 10, cmds: []});
    wake.fire(80);
    const old = wake.pending.at(-1), late = old.onload;
    wake.advance(4000);
    wake.fire(4000);
    assert.equal(wake.pending.length, 2, 'ordinary long polling needs no new request');

    wake.advance(60000);
    wake.fire(4000);
    assert.equal(old.aborted, true);
    wake.fire(80);
    const current = wake.pending.at(-1);
    assert.match(current.url, /since=10&music=1/);
    old.status = 200;
    old.responseText = JSON.stringify({seq: 11, cmds: [{cmd: {type: 'play', id: 'abcdefghi01'}}]});
    late();
    assert.equal(wake.handed.length, 0);
    wake.reply({seq: 11, cmds: [{cmd: {type: 'music', queue: ['abcdefghi02'], index: 0}}]}, current);
    assert.equal(wake.handed.length, 1);
    assert.equal(wake.handed[0].events[0].cmd.type, 'music');
    assert.equal(wake.timers.size, 0, 'a handoff stops the wake listener and its timers');
});

test('an immediately empty phone poll is rate limited but a real long poll reconnects promptly', () => {
    const wake = wakeFixture();
    wake.fire(80);
    wake.reply({seq:1, cmds:[]});
    wake.fire(80);
    wake.reply({seq:1, cmds:[]});
    wake.fire(80);
    assert.equal(wake.pending.length, 2);
    wake.fire(1000);
    assert.equal(wake.pending.length, 3);
    wake.advance(1500);
    wake.reply({seq:1, cmds:[]});
    wake.fire(80);
    assert.equal(wake.pending.length, 4);
    wake.reply({seq:2, cmds:[{cmd:{type:'play', id:'abcdefghi01'}}]});
    assert.equal(wake.handed.length, 1);
});
