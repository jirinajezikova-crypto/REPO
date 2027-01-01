'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const playlist = (...ids) => '#EXTM3U\n' + ids.map(entry => {
    const {id, logo, group, url} = typeof entry === 'string' ? {id: entry} : entry;
    return `#EXTINF:-1 tvg-id="${id}"${logo ? ` tvg-logo="${logo}"` : ''}${group ? ` group-title="${group}"` : ''},${id}\n${url || `https://stream.invalid/${id}.m3u8`}\n`;
}).join('');

function boot(key, {cachedIds, age = 1000, cacheUrl = "http://epg.invalid/ces.m3u", programs = () => [], saved = {},
                    hasBuffer = true, bufferThrows = false, deferNative = false, monotonicPlayer = false, storageFail = [], nova = playlist('Nova'),
                    actualGuide = false, failFirstRequest = false, wakeMock = null, realWake = false, tvinputdevice,
                    hash = (key || saved.remoteTune) ? '#remote=1' : ''} = {}) {
    const nodes = new Map();
    const requests = [], opened = [], prepared = [], intervals = [], played = [], listeners = [], htmlPlayed = [], redirects = [];
    const buffers = [], playerCalls = [], htmlCleanup = [];
    let now = Date.now(), wallOffset = 0;
    const initial = now;
    const timers = new Map(), handlers = {};
    let reports = 0, guideSaveSchedules = 0;
    let timerId = 0;
    const stored = Object.assign({}, saved, key ? {remoteTune: {key}} : {});
    if (cachedIds) {
        stored.cache = {url: cacheUrl, s: playlist(...cachedIds)};
        stored.playlistChecked = now - age;
    }
    let remote;
    const localStorage = {
        getItem: k => Object.hasOwn(stored, k) ? JSON.stringify(stored[k]) : null,
        setItem: (k, value) => { if (storageFail.includes(k)) throw Error('storage unavailable'); stored[k] = JSON.parse(value); },
        removeItem: k => { delete stored[k]; },
    };
    const guide = vm.createContext({localStorage, seed: {}, mapping: {}});
    vm.runInContext(fs.readFileSync(require.resolve('../guide.js'), 'utf8'), guide);
    const node = tag => ({
        tagName: tag, style: {}, children: [], textContent: '',
        querySelectorAll(tag) { return this.children.filter(child => child.tagName === tag); }, focus() {},
        set innerHTML(_value) { this.children = []; },
        appendChild(child) { this.children.push(child); },
        removeChild(child) { this.children.splice(this.children.indexOf(child), 1); },
        pause() { htmlCleanup.push('pause'); },
        load() { htmlCleanup.push('load'); },
        play() { htmlPlayed.push(this.src); },
        removeAttribute(name) { htmlCleanup.push(name); delete this[name]; },
    });
    function XHR() {
        if (failFirstRequest) {
            failFirstRequest = false;
            throw Error('network unavailable');
        }
        this.open = (method, url) => { this.url = url; this.readyState = 1; };
        this.getResponseHeader = name => this.headers?.[name] ?? null;
        this.abort = () => { this.aborted = true; };
        this.send = () => requests.push(this);
    }
    function nativeCallback(callback) {
        return (...args) => {
            const before = timerId;
            callback(...args);
            if (!deferNative) {
                for (const [id, timer] of [...timers]) {
                    if (id > before && timer.at === now && timers.delete(id)) timer.fn();
                }
            }
        };
    }
    const avplay = {
        open(url) { opened.push(url); playerCalls.push('open'); }, setDisplayRect() {},
        setListener(listener) {
            listeners.push({...listener, onerror: nativeCallback(listener.onerror),
                onstreamcompleted: nativeCallback(listener.onstreamcompleted)});
        },
        setBufferingParam(...args) { playerCalls.push('buffer'); buffers.push(args); if (bufferThrows) throw Error('unsupported'); },
        prepareAsync(ready, fail) { playerCalls.push('prepare'); prepared.push({ready: nativeCallback(ready), fail: nativeCallback(fail)}); },
        play() { played.push(opened.at(-1)); }, stop() {}, close() {},
    };
    if (!hasBuffer) delete avplay.setBufferingParam;
    const ctx = vm.createContext({
        Date: class extends Date { static now() { return now + wallOffset; } },
        document: {
            querySelector: id => {
                if (id === '#list .selected') return nodes.get('#list')?.children.find(el => el.className === 'row selected');
                if (!nodes.has(id)) nodes.set(id, node());
                return nodes.get(id);
            },
            addEventListener(event, handler) { handlers[event] = handler; },
            removeEventListener(event, handler) { if (handlers[event] === handler) delete handlers[event]; },
            createElement: node, createTextNode: text => ({nodeValue: text}),
        },
        window: {tizen: {tvinputdevice}, webapis: {avplay}, performance: monotonicPlayer ? {now: () => now - initial} : undefined,
            addEventListener(event, handler) { handlers[event] = handler; },
            removeEventListener(event, handler) { if (handlers[event] === handler) delete handlers[event]; }},
        location: {hash, replace: url => redirects.push(url)},
        LAN_EPG_BASE: 'http://epg.invalid', builtin: playlist('First'),
        load: guide.load, save: guide.save,
        epgStatus: '', mapping: {}, epgPrograms: programs, updateGuide() {}, scheduleGuideSave() { guideSaveSchedules++; }, novaPlaylist: nova,
        iptvStationArt: {'DisneyJunior.cz': 'iptv-art/stations/DisneyJunior.cz.png'},
        XMLHttpRequest: XHR,
        setTimeout(fn, delay) { timers.set(++timerId, {fn, at: now + delay}); return timerId; },
        setInterval(fn) { intervals.push(fn); }, clearTimeout(id) { timers.delete(id); },
        trakt: {syncLocalCsfd() {}, isSignedIn() { return false; }, pushState() { reports++; }, startRemote(options) { remote = options; }},
    });
    if (wakeMock) ctx.tubeWake = wakeMock;
    if (realWake) {
        ctx.localStorage = localStorage;
        vm.runInContext(fs.readFileSync(require.resolve('../tube-media.js'), 'utf8'), ctx);
        vm.runInContext(fs.readFileSync(require.resolve('../tube-wake.js'), 'utf8'), ctx);
    }
    if (actualGuide) {
        Object.assign(ctx, {localStorage, seed: {}});
        vm.runInContext(fs.readFileSync(require.resolve('../guide.js'), 'utf8'), ctx);
    }
    vm.runInContext(fs.readFileSync(require.resolve('../tv.js'), 'utf8'), ctx);
    return {ctx, opened, prepared, played, htmlPlayed, htmlCleanup, listeners, requests, nodes, stored, remote, buffers, playerCalls, redirects,
        reports: () => reports, guideSaveSchedules: () => guideSaveSchedules, shiftWallClock(ms) { wallOffset += ms; },
        press: (keyCode, repeat = false) => handlers.keydown({keyCode, repeat, preventDefault() {}}), pageHide() { if (handlers.pagehide) handlers.pagehide(); },
        hide() { ctx.document.hidden = true; if (handlers.visibilitychange) handlers.visibilitychange(); },
        foreground() { ctx.document.hidden = false; if (handlers.visibilitychange) handlers.visibilitychange(); }, flush(delay) {
        now += delay;
        for (const [id, timer] of [...timers].sort(([, a], [, b]) => a.at - b.at)) {
            if (timer.at <= now && timers.delete(id)) timer.fn();
        }
    }, refreshGuide: () => intervals.at(-1)(), respond(...ids) {
        const request = requests.at(-1);
        request.status = 200;
        request.responseText = playlist(...ids);
        request.onload();
    }};
}

test('IPTV stops playback on pagehide without a visibility event and ignores late player callbacks', () => {
    for (const html of [false, true]) {
        const tv = boot('First', {cachedIds:['First', 'Second']});
        if (html) {
            tv.prepared[0].fail();
            tv.ctx.vid.onplaying();
        } else tv.prepared[0].ready();
        assert.equal(tv.remote.getState().playing, true);
        const late = html ? tv.ctx.vid.onerror : tv.listeners[0].onerror;
        const openCount = tv.opened.length, htmlCount = tv.htmlPlayed.length;
        tv.press(38);
        tv.pageHide();
        assert.equal(tv.remote.getState().playing, false);
        late();
        tv.flush(20000);
        assert.equal(tv.opened.length, openCount);
        assert.equal(tv.htmlPlayed.length, htmlCount);
        assert.equal(tv.remote.getState().playing, false);
    }
});

test('hiding IPTV cancels pending Yatse tunes and allows a fresh selection on return', () => {
    for (const event of ['hide', 'pageHide']) for (const wasPlaying of [false, true]) {
        const tv = boot(wasPlaying ? 'First' : null, {cachedIds: ['First']});
        if (wasPlaying) tv.prepared[0].ready();
        tv.remote.onCmd({action: 'tune', key: 'Target'});
        assert.equal(tv.remote.getState().iptvTunePending, true);
        const reports = tv.reports();
        tv[event]();
        assert.equal(tv.remote.getState().iptvTunePending, false);
        assert.equal(tv.remote.getState().playing, false);
        assert.ok(tv.reports() > reports, 'the cancelled selection updates the remote state');
        tv.respond('First', 'Target');
        assert.deepEqual(tv.opened, wasPlaying ? ['https://stream.invalid/First.m3u8'] : []);
        tv.foreground();
        tv.remote.onCmd({action: 'tune', key: 'Target'});
        assert.equal(tv.opened.at(-1), 'https://stream.invalid/Target.m3u8');
    }
});

test('hiding IPTV with an unfinished channel number applies a deferred playlist update', () => {
    const tv = boot(null, {cachedIds: ['First']});
    tv.press(49);
    tv.ctx.fetchList('https://custom.invalid/stations.m3u', true);
    tv.respond('New');
    assert.equal(tv.ctx.current().key, 'First');
    tv.pageHide();
    assert.equal(tv.ctx.current().key, 'New');
    tv.flush(1100);
    assert.deepEqual(tv.opened, []);
});

test('hiding IPTV cancels pending numeric tune and TubeHaus shortcut', () => {
    for (const event of ['hide', 'pageHide']) for (const key of [48, 49]) {
        const tv = boot(null, {cachedIds: ['First']});
        tv.press(key);
        tv[event]();
        tv.flush(1100);
        assert.deepEqual(tv.opened, []);
        assert.deepEqual(tv.redirects, []);
        tv.foreground();
        tv.press(49);
        tv.flush(1100);
        assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
    }
});

test('tuning aborts the automatic public guide request and idle IPTV can retry it after Stop', () => {
    const tv = boot(null, {cachedIds: ['First'], actualGuide: true});
    tv.flush(6000);
    assert.equal(tv.requests[0].url, 'http://epg.invalid/epg.json');
    tv.requests[0].onerror();
    const publicGuide = tv.requests[1], lateError = publicGuide.onerror;
    assert.match(publicGuide.url, /epg-cz\.xml\.gz$/);

    tv.press(13);
    assert.equal(publicGuide.aborted, true);
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
    lateError();
    tv.prepared[0].ready();
    assert.equal(tv.requests.length, 2);
    assert.equal(tv.remote.getState().playing, true);

    tv.press(413);
    tv.refreshGuide();
    assert.equal(tv.requests[2].url, 'http://epg.invalid/epg.json');
});

test('IPTV zero opens TubeHaus after the channel entry timeout', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second']});
    tv.press(48);
    tv.flush(1049);
    assert.deepEqual(tv.redirects, []);
    tv.flush(1);
    assert.deepEqual(tv.redirects, ['tube.html']);
    assert.equal(tv.stored.tubeLaunch.from, 'iptv');
});

test('IPTV retains zero-prefixed station entry and Back cancels the shortcut', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second']});
    tv.press(48); tv.press(50); tv.flush(1050);
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/Second.m3u8');
    assert.deepEqual(tv.redirects, []);
    tv.press(48); tv.press(10009); tv.flush(1050);
    assert.deepEqual(tv.redirects, []);
});

test('IPTV zero from Yatse uses the same shortcut', () => {
    const tv = boot(null, {cachedIds: ['First']});
    tv.remote.onCmd({action:'key', code:48});
    tv.flush(1050);
    assert.deepEqual(tv.redirects, ['tube.html']);
});

test('the web section switch goes directly to TubeHaus from the IPTV programme guide', () => {
    const tv = boot(null, {cachedIds: ['First']});
    tv.press(406);
    assert.equal(tv.nodes.get('#epg').style.display, 'block');
    tv.remote.onCmd({action: 'nav', target: 'toggle_tube'});
    assert.deepEqual(tv.redirects, ['tube.html']);
    assert.deepEqual(tv.stored.tubeLaunch, {from: 'iptv', cmd: null, cast: null});
});

test('IPTV passes the requested TubeHaus catalog mode through the screen handoff', () => {
    for (const kind of ['music', 'video']) {
        const tv = boot(null, {cachedIds: ['First']});
        const cmd = {action: 'nav', target: 'tube', kind};
        tv.remote.onCmd(cmd);
        assert.deepEqual(tv.redirects, ['tube.html']);
        assert.deepEqual(tv.stored.tubeLaunch, {from: 'iptv', cmd, cast: null});
    }
});

test('a newer local selection or menu cancels the pending TubeHaus shortcut', () => {
    const tv = boot(null, {cachedIds:['First','Second']});
    tv.press(48);
    tv.press(40);
    tv.press(13);
    tv.flush(1050);
    assert.deepEqual(tv.redirects, []);
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/Second.m3u8');

    const menu = boot(null, {cachedIds:['First','Second']});
    menu.press(48);
    menu.press(404);
    menu.flush(1050);
    assert.deepEqual(menu.redirects, []);
});

test('a newer Yatse tune cancels the pending TubeHaus shortcut', () => {
    const tv = boot(null, {cachedIds:['First','Second']});
    tv.press(48);
    tv.remote.onCmd({action:'tune',key:'Second'});
    tv.flush(1050);
    assert.deepEqual(tv.redirects, []);
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/Second.m3u8');
});

test('stopping IPTV schedules guide persistence without doing so on channel change', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second']});
    tv.prepared[0].ready();
    tv.remote.onCmd({action: 'tune', key: 'Second'});
    assert.equal(tv.guideSaveSchedules(), 0);
    tv.prepared[1].ready();
    tv.press(413);
    assert.equal(tv.guideSaveSchedules(), 1);
});

test('a refreshed playlist stays in memory during IPTV and is persisted after Stop', () => {
    const tv = boot('First', {cachedIds: ['First'], age: 21600001});
    const oldCache = tv.stored.cache.s, oldChecked = tv.stored.playlistChecked;
    tv.prepared[0].ready();
    tv.respond('First', 'Second');
    assert.equal(tv.stored.cache.s, oldCache);
    assert.equal(tv.stored.playlistChecked, oldChecked);
    assert.equal(tv.ctx.playlistIsFresh('http://epg.invalid/ces.m3u'), true);
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Second'});
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/Second.m3u8');
    tv.press(413);
    tv.flush(2000);
    assert.equal(tv.stored.cache.s, playlist('First', 'Second'));
    assert.ok(tv.stored.playlistChecked > oldChecked);
});

test('playlist persistence waits again if playback resumes before the idle timer', () => {
    const tv = boot('First', {cachedIds: ['First'], age: 21600001});
    const oldCache = tv.stored.cache.s;
    tv.prepared[0].ready();
    tv.respond('First', 'Second');
    tv.press(413);
    tv.flush(1000);
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'First'});
    tv.flush(1000);
    assert.equal(tv.stored.cache.s, oldCache);
    tv.press(413);
    tv.flush(2000);
    assert.equal(tv.stored.cache.s, playlist('First', 'Second'));
});

test('failed playlist cache storage does not mark an older cached list fresh', () => {
    const tv = boot(null, {cachedIds: ['Old'], age: 21600001, storageFail: ['cache']});
    const oldCache = tv.stored.cache.s, oldChecked = tv.stored.playlistChecked;
    tv.respond('New');
    assert.equal(tv.stored.cache.s, oldCache);
    assert.equal(tv.stored.playlistChecked, oldChecked);
    assert.equal(tv.ctx.current().key, 'New');
    assert.equal(tv.ctx.playlistIsFresh('http://epg.invalid/ces.m3u'), true);
});

test('only the newest playlist refresh is saved after playback', () => {
    const tv = boot('First', {cachedIds: ['First'], age: 21600001});
    tv.prepared[0].ready();
    tv.respond('First', 'Second');
    tv.ctx.fetchList('http://epg.invalid/ces.m3u', false);
    tv.respond('First', 'Third');
    assert.equal(tv.stored.cache.s, playlist('First'));
    tv.press(413);
    tv.flush(2000);
    assert.equal(tv.stored.cache.s, playlist('First', 'Third'));
});

test('a fresh idle playlist replaces an older pending save', () => {
    const tv = boot('First', {cachedIds: ['First'], age: 21600001});
    tv.prepared[0].ready();
    tv.respond('First', 'Second');
    tv.press(413);
    tv.ctx.fetchList('http://epg.invalid/ces.m3u', false);
    tv.respond('First', 'Third');
    tv.flush(2000);
    assert.equal(tv.stored.cache.s, playlist('First', 'Third'));
});

test('a large playlist yields while playing and tunes the latest requested station after parsing', () => {
    const tv = boot('First', {cachedIds: ['First'], age: 21600001});
    tv.prepared[0].ready();
    const entries = ['First', ...Array.from({length: 1300}, (_, i) => 'Channel' + i)];
    const request = tv.requests[0];
    request.status = 200;
    request.responseText = playlist(...entries);
    assert.ok(request.responseText.length > 65536);
    request.onload();
    assert.equal(tv.ctx.request, request, 'large input remains in progress after the first slice');
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Channel700'});
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Channel1200'});
    for (let i = 0; tv.ctx.request && i < 100; i++) tv.flush(8);
    assert.equal(tv.ctx.request, null);
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/Channel1200.m3u8');
    assert.equal(tv.ctx.baseRows.length, entries.length);
    assert.equal(tv.ctx.baseRows[701].id, 'Channel700');
});

test('a newer playlist replaces an unfinished large parse without a stale result', () => {
    const tv = boot(null, {cachedIds: ['First'], age: 21600001});
    const old = tv.requests[0];
    old.status = 200;
    old.responseText = playlist(...Array.from({length: 1300}, (_, i) => 'Old' + i));
    old.onload();
    assert.equal(tv.ctx.request, old);
    tv.ctx.fetchList('https://new.invalid/playlist.m3u', true);
    assert.equal(old.aborted, true);
    tv.respond('New');
    for (let i = 0; i < 100; i++) tv.flush(8);
    assert.equal(tv.ctx.source, 'https://new.invalid/playlist.m3u');
    assert.equal(tv.ctx.current().key, 'New');
    assert.equal(tv.ctx.baseRows.length, 1);
});

test('Stop cancels a station selection while a large playlist is parsing', () => {
    const tv = boot('First', {cachedIds: ['First'], age: 21600001});
    tv.prepared[0].ready();
    const request = tv.requests[0];
    request.status = 200;
    request.responseText = playlist('First', ...Array.from({length: 1300}, (_, i) => 'Station' + i));
    request.onload();
    assert.equal(tv.ctx.request, request);
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Station1200'});
    tv.press(413);
    for (let i = 0; tv.ctx.request && i < 100; i++) tv.flush(8);
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
    assert.equal(tv.remote.getState().playing, false);
});

test('large playlist parsing preserves metadata, bare URLs and the 5000-station limit', () => {
    const tv = boot(null, {cachedIds: ['First'], age: 21600001});
    const request = tv.requests[0];
    request.status = 200;
    request.responseText = '#EXTM3U\r\n' +
        '#EXTINF:-1 tvg-id="CT1.cz" tvg-logo="https://img.invalid/logo.png" group-title="Sports;News" http-user-agent="Example",CT1 (Czech Republic)\r\n' +
        'https://stream.invalid/first.m3u8\r\n' +
        'https://stream.invalid/bare.m3u8\r\n' +
        playlist(...Array.from({length: 5100}, (_, i) => 'Tail' + i)).replace(/\n/g, '\r\n');
    request.onload();
    assert.equal(tv.ctx.request, request);
    for (let i = 0; tv.ctx.request && i < 100; i++) tv.flush(8);
    assert.equal(tv.ctx.request, null);
    const rows = tv.ctx.baseRows;
    assert.equal(rows.length, 5000);
    assert.equal(rows[0].id, 'CT1.cz');
    assert.equal(rows[0].name, 'ČT1');
    assert.equal(rows[0].g, 'Sport');
    assert.equal(rows[0].logo, 'https://img.invalid/logo.png');
    assert.equal(rows[0].ua, 'Example');
    assert.equal(rows[1].name, 'Stanice 2');
    assert.equal(rows[1].key, 'https://stream.invalid/bare.m3u8');
    assert.equal(rows[4999].id, 'Tail4997');
});

test('cached playlist parsing handles CRLF, a final unterminated row and the station limit', () => {
    const tv = boot(null, {cachedIds:['First']});
    const input = '#EXTM3U\r\n' +
        '#EXTINF:-1 tvg-id="CT1.cz" group-title="News",CT1 (Czech Republic)\r\nhttps://stream.invalid/first\r\n' +
        'https://stream.invalid/bare\r\n' +
        playlist(...Array.from({length:4997}, (_,i) => 'Tail' + i)).replace(/\n/g, '\r\n') +
        '#EXTINF:-1 tvg-id="Last",Last\r\nhttps://stream.invalid/last\r\n' +
        '#EXTINF:-1 tvg-id="Ignored",Ignored\r\nhttps://stream.invalid/ignored';
    const rows = tv.ctx.parse(input);
    assert.equal(rows.length, 5000);
    assert.equal(rows[0].name, 'ČT1');
    assert.equal(rows[0].g, 'Zprávy');
    assert.equal(rows[1].url, 'https://stream.invalid/bare');
    assert.equal(rows.at(-1).key, 'Last');
    const final = tv.ctx.parse('#EXTINF:-1 tvg-id="Final",Final\r\nhttps://stream.invalid/final');
    assert.equal(final[0].key, 'Final');
    const saved = Array.from({length:5000}, (_,i) => 'Cached' + i);
    const fromCache = boot('Cached4999', {cachedIds:saved});
    assert.equal(fromCache.ctx.baseRows.length, 5000);
    assert.equal(fromCache.opened[0], 'https://stream.invalid/Cached4999.m3u8');
});

test('a large playlist without stations retains the previous list and fails cleanly', () => {
    const tv = boot(null, {cachedIds: ['First'], age: 21600001});
    const request = tv.requests[0];
    request.status = 200;
    request.responseText = ('# comment ' + 'x'.repeat(70) + '\n').repeat(1100);
    request.onload();
    assert.equal(tv.ctx.request, request);
    for (let i = 0; tv.ctx.request && i < 100; i++) tv.flush(8);
    assert.equal(tv.ctx.request, null);
    assert.equal(tv.ctx.current().key, 'First');
    assert.match(tv.nodes.get('#notice').textContent, /nepodařilo načíst/);
});

test('leaving IPTV cancels a large parse while scrobbling finishes', () => {
    const tv = boot('First', {cachedIds: ['First'], age: 21600001});
    tv.prepared[0].ready();
    let finish, destination;
    tv.ctx.trakt.afterScrobbles = callback => { finish = callback; };
    tv.ctx.location.replace = url => { destination = url; };
    const request = tv.requests[0];
    request.status = 200;
    request.responseText = playlist(...Array.from({length: 1300}, (_, i) => 'Old' + i));
    request.onload();
    assert.equal(tv.ctx.request, request);
    tv.ctx.openTube();
    assert.equal(request.aborted, true);
    assert.equal(tv.ctx.request, null);
    for (let i = 0; i < 20; i++) tv.flush(8);
    assert.equal(tv.ctx.current().key, 'First');
    finish();
    assert.equal(destination, 'tube.html');
});

test('enabled NOVA channels are included in all stations and their normal categories', () => {
    const tv = boot(null, {cachedIds: ['First'], nova: playlist({id: 'Nova', group: 'News'})});
    assert.deepEqual(Array.from(tv.ctx.all, row => row.key), ['First', 'nova:Nova']);
    assert.deepEqual(Array.from(tv.ctx.all, row => row.num), [1, 2]);
    assert.match(tv.ctx.all[1].name, /NOVA TV/);
    tv.ctx.select(tv.ctx.groups.indexOf('Zprávy'));
    assert.equal(tv.ctx.current().key, 'nova:Nova');
    tv.ctx.select(tv.ctx.groups.indexOf('NOVA TV'));
    assert.equal(tv.ctx.current().key, 'nova:Nova');
    assert.equal(tv.requests.length, 0);
});

test('duplicate NOVA and LAN station IDs remain independently tunable from Yatse', () => {
    const tv = boot(null, {cachedIds: ['First'], nova: playlist({id: 'First', url: 'https://nova.invalid/live.m3u8'})});
    tv.remote.onCmd({action: 'tune', source: 'nova', key: 'First'});
    assert.equal(tv.opened.at(-1), 'https://nova.invalid/live.m3u8');
    assert.equal(tv.remote.getState().channelKey, 'First');
    assert.equal(tv.remote.getState().channelSource, 'nova');
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'First'});
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/First.m3u8');
    assert.equal(tv.remote.getState().channelKey, 'First');
    assert.equal(tv.remote.getState().channelSource, '');
});

test('the bundled NOVA playlist joins the real channel list without merging duplicate sources', () => {
    const bundled = vm.createContext({});
    vm.runInContext(fs.readFileSync(require.resolve('../nova.js'), 'utf8'), bundled);
    const tv = boot(null, {cachedIds: ['Nova.cz', 'CT1.cz'], nova: bundled.novaPlaylist});
    const nova = Array.from(tv.ctx.all).filter(row => row.tuneSource === 'nova');
    assert.equal(nova.length, 7);
    assert.equal(tv.ctx.all.length, 9);
    assert.equal(new Set(Array.from(tv.ctx.all, row => row.key)).size, 9);
    const station = nova.find(row => row.tuneKey === 'Nova.cz');
    assert.ok(station);
    assert.equal(station.epg, 'Nova.cz');
    tv.ctx.select(0, station.key);
    tv.ctx.toggle();
    assert.equal(tv.ctx.fav(station), true);
    assert.equal(tv.ctx.fav(tv.ctx.all[0]), false);
    tv.remote.onCmd({action: 'tune', source: 'nova', key: 'Nova.cz'});
    assert.equal(tv.opened.at(-1), station.url);
    assert.equal(tv.remote.getState().channelKey, 'Nova.cz');
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Nova.cz'});
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/Nova.cz.m3u8');
});

test('NOVA switch updates the combined list and preserves the playing station until Stop', () => {
    const tv = boot(null, {cachedIds: ['First'], saved: {'iptv.nova.disabled': true}});
    const keys = () => Array.from(tv.ctx.all, row => row.key);
    assert.deepEqual(keys(), ['First']);
    tv.ctx.sources();
    const toggle = () => tv.nodes.get('#dialog').children.find(el => el.textContent.startsWith('NOVA TV seznam:')).onclick();
    toggle();
    assert.deepEqual(keys(), ['First', 'nova:Nova']);
    tv.ctx.closeMenu();
    tv.remote.onCmd({action: 'tune', source: 'nova', key: 'Nova'});
    tv.prepared.at(-1).ready();
    tv.ctx.sources();
    toggle();
    assert.equal(tv.ctx.current().key, 'nova:Nova');
    assert.equal(tv.remote.getState().channelSource, 'nova');
    assert.equal(tv.opened.length, 1);
    tv.press(413);
    assert.deepEqual(keys(), ['First']);
    tv.remote.onCmd({action: 'tune', source: 'nova', key: 'Nova'});
    assert.equal(tv.opened.length, 1);
    assert.equal(tv.stored['iptv.nova.disabled'], true);
});

test('legacy NOVA-only source and favourites migrate to the combined list once', () => {
    const tv = boot(null, {cachedIds: ['First'], saved: {source: 'builtin:nova', last: 'Nova',
        'iptv.fav': ['Nova'], tvBookmark: {key: 'Nova', group: 'Vše'}}});
    assert.equal(tv.stored.source, 'http://epg.invalid/ces.m3u');
    assert.deepEqual(Array.from(tv.ctx.all, row => row.key), ['First', 'nova:Nova']);
    assert.equal(tv.ctx.current().key, 'nova:Nova');
    assert.ok(tv.ctx.fav(tv.ctx.current()));
    tv.ctx.toggle();
    assert.equal(tv.ctx.fav(tv.ctx.current()), false);
    const reload = boot(null, {cachedIds: ['First'], saved: tv.stored});
    assert.equal(reload.ctx.current().key, 'nova:Nova');
    assert.equal(reload.ctx.fav(reload.ctx.current()), false);
});

test('invalid saved IPTV favourites cannot prevent startup and are only replaced on a user change', () => {
    for (const invalid of [{bad:true}, 'not-an-array']) {
        const tv = boot(null, {cachedIds:['First'], saved:{'iptv.fav':invalid}});
        assert.equal(tv.ctx.fav(tv.ctx.current()), false);
        assert.deepEqual(tv.stored['iptv.fav'], invalid);
        tv.ctx.toggle();
        assert.deepEqual(tv.stored['iptv.fav'], ['First']);
        assert.equal(tv.ctx.fav(tv.ctx.current()), true);
    }
});

test('favourite membership stays accurate after removing duplicate saved keys', () => {
    const tv = boot(null, {cachedIds:['First', '__proto__'], saved:{'iptv.fav':['First','First','__proto__']}});
    assert.equal(tv.ctx.fav(tv.ctx.current()), true);
    tv.ctx.toggle();
    assert.equal(tv.ctx.fav(tv.ctx.current()), true);
    tv.ctx.toggle();
    assert.equal(tv.ctx.fav(tv.ctx.current()), false);
    tv.ctx.toggle();
    assert.equal(tv.ctx.fav(tv.ctx.current()), true);
    tv.ctx.select(1);
    assert.deepEqual(Array.from(tv.ctx.rows, row => row.key), ['First', '__proto__']);
});

test('a refreshed normal playlist keeps NOVA channels after playback stops', () => {
    const tv = boot('First', {cachedIds: ['First']});
    tv.prepared[0].ready();
    tv.ctx.fetchList('http://epg.invalid/ces.m3u', true);
    tv.respond('Second');
    assert.equal(tv.ctx.current().key, 'First');
    tv.press(413);
    assert.deepEqual(Array.from(tv.ctx.all, row => row.key), ['Second', 'nova:Nova']);
});

test('a phone selection stops the IPTV stream and transfers its full command batch', () => {
    let receive, stopped = 0;
    const wake = {start(callback) { receive = callback; return () => { stopped++; }; }};
    const tv = boot('First', {cachedIds:['First'], wakeMock:wake});
    tv.prepared[0].ready();
    const cast = {seq:5, at:Date.now(), events:[{cmd:{type:'play', id:'abcdefghi01'}}]};
    assert.equal(receive(cast), true);
    assert.deepEqual(tv.redirects, ['tube.html']);
    assert.equal(tv.stored.tubeLaunch.from, 'iptv');
    assert.equal(tv.stored.tubeLaunch.cast.events[0].cmd.id, 'abcdefghi01');
    assert.equal(stopped, 1);
    assert.equal(tv.remote.getState().playing, false);
});

test('a phone handoff leaves IPTV playing if the launch cannot be saved', () => {
    let receive, stopped = 0;
    const wake = {start(callback) { receive = callback; return () => { stopped++; }; }};
    const tv = boot('First', {cachedIds:['First'], wakeMock:wake, storageFail:['tubeLaunch']});
    tv.prepared[0].ready();
    assert.equal(receive({seq:5, at:Date.now(), events:[{cmd:{type:'play', id:'abcdefghi01'}}]}), false);
    assert.deepEqual(tv.redirects, []);
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(stopped, 0);
});

test('IPTV remains controllable during a phone bridge outage and accepts music or video after recovery', () => {
    for (const command of [{type: 'play', id: 'abcdefghi01'},
                           {type: 'music', queue: ['abcdefghi02'], index: 0}]) {
        const tv = boot('First', {cachedIds: ['First', 'Second'], realWake: true,
            saved: {tubeBridge: {address: 'http://bridge.invalid:58081', code: 'fictional-code'}}});
        tv.prepared[0].ready();
        tv.flush(80);
        const poll = tv.requests.findLast(r => r.url.includes('/cast/wait?'));
        assert.ok(poll);
        poll.ontimeout();
        assert.equal(poll.aborted, true);
        tv.press(427);
        tv.flush(170);
        assert.equal(tv.opened.at(-1), 'https://stream.invalid/Second.m3u8');
        tv.prepared[1].ready();
        assert.equal(tv.remote.getState().playing, true);
        assert.equal(tv.remote.getState().channelKey, 'Second');
        tv.flush(330);
        const recovered = tv.requests.findLast(r => r.url.includes('/cast/wait?'));
        assert.notEqual(recovered, poll);
        assert.match(recovered.url, /since=-1&music=1/);
        recovered.status = 200;
        recovered.responseText = JSON.stringify({seq: 1, cmds: [{cmd: command}]});
        recovered.onload();
        assert.deepEqual(tv.redirects, ['tube.html']);
        assert.equal(tv.stored.tubeLaunch.cast.events[0].cmd.type, command.type);
        assert.equal(tv.remote.getState().playing, false);
    }
});

test('IPTV requests a balanced resume buffer before preparing the live stream', () => {
    const tv = boot('First', {cachedIds: ['First']});
    assert.deepEqual(tv.buffers, [['PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', 6]]);
    assert.deepEqual(tv.playerCalls.slice(0, 3), ['open', 'buffer', 'prepare']);
    tv.prepared[0].ready();
    assert.equal(tv.remote.getState().playing, true);
});

test('IPTV resume buffer setting is saved and takes effect on the next station', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second']});
    tv.prepared[0].ready();
    tv.ctx.sources();
    const option = () => tv.nodes.get('#dialog').children.find(el => el.textContent.startsWith('Buffer při obnovení:'));
    assert.match(option().textContent, /6 s/);
    option().onclick();
    assert.equal(tv.stored['iptv.rebuffer.seconds'], 10);
    assert.equal(tv.buffers.length, 1, 'changing the setting does not interrupt the current stream');
    tv.ctx.closeMenu();
    tv.remote.onCmd({action: 'tune', key: 'Second'});
    assert.deepEqual(tv.buffers.at(-1), ['PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', 10]);
    tv.ctx.sources();
    option().onclick();
    assert.equal(tv.stored['iptv.rebuffer.seconds'], 'tv');
    tv.ctx.closeMenu();
    tv.remote.onCmd({action: 'tune', key: 'First'});
    assert.equal(tv.buffers.length, 2, 'TV default leaves the AVPlay buffer untouched');
    const reload = boot('First', {cachedIds: ['First'], saved: tv.stored});
    assert.deepEqual(reload.buffers, []);
    tv.ctx.sources();
    option().onclick();
    assert.equal(tv.stored['iptv.rebuffer.seconds'], 4);
    const faster = boot('First', {cachedIds: ['First'], saved: tv.stored});
    assert.deepEqual(faster.buffers[0], ['PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', 4]);
});

test('IPTV still plays when resume buffering is unavailable or rejected', () => {
    for (const options of [{hasBuffer: false}, {bufferThrows: true}, {saved: {'iptv.rebuffer.seconds': 'bad'}}]) {
        const tv = boot('First', {cachedIds: ['First'], ...options});
        assert.equal(tv.prepared.length, 1);
        tv.prepared[0].ready();
        assert.equal(tv.remote.getState().playing, true);
        assert.deepEqual(tv.htmlPlayed, []);
        if (options.saved) assert.equal(tv.buffers[0][2], 6);
    }
});

test('IPTV scrobbling stays disabled after the page is reloaded', () => {
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble: false}});
    assert.equal(tv.ctx.iptvScrobbleEnabled, false);
});

test('IPTV scrobbling defaults off and can be explicitly enabled and retained', () => {
    const tv=boot('First',{cachedIds:['First']});
    assert.equal(tv.ctx.iptvScrobbleEnabled,false);
    tv.ctx.sources();
    const toggle=()=>tv.nodes.get('#dialog').children.find(el=>el.textContent.startsWith('Trakt.tv scrobbling v IPTV:'));
    assert.match(toggle().textContent,/Vypnuto/);
    toggle().onclick();
    assert.equal(tv.stored.iptvScrobble,true);
    assert.equal(boot('First',{cachedIds:['First'],saved:tv.stored}).ctx.iptvScrobbleEnabled,true);
});

test('default-off IPTV playback sends no Trakt scrobble despite an authenticated account', () => {
    const now=Date.now()/1000, calls=[];
    const tv=boot('First',{cachedIds:['First'],programs:()=>[[now-300,now+3000,'Series','S01E01']]});
    Object.assign(tv.ctx.trakt,{isSignedIn:()=>true,resolveMedia:()=>calls.push('lookup'),scrobble:()=>calls.push('scrobble')});
    tv.prepared[0].ready();
    tv.ctx.tickIptvScrobble();
    assert.equal(tv.ctx.iptvScrobble,null);
    assert.deepEqual(calls,[]);
    assert.equal(tv.remote.getState().playing,true);
});

test('invalid saved IPTV scrobble values do not enable tracking', () => {
    for (const value of ['true',1,{},null])
        assert.equal(boot('First',{cachedIds:['First'],saved:{iptvScrobble:value}}).ctx.iptvScrobbleEnabled,false);
});

test('disabling IPTV scrobbling finishes the active session and re-enabling starts fresh', () => {
    const now = Date.now() / 1000;
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true}, programs: () => [[now - 300, now + 3000, 'Series', 'S00E01']]});
    tv.prepared[0].ready();
    const calls = [];
    Object.assign(tv.ctx.trakt, {
        isSignedIn: () => true,
        getAuth: () => ({}),
        parseTitle: () => ({title: 'Series', season: 0, episode: 1, isSeries: true}),
        hasEpisode: () => true,
        resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(action, _media, _pct, done) { calls.push(action); if (done) done(true); },
    });
    tv.ctx.tickIptvScrobble();
    tv.ctx.iptvScrobble.startedAt -= 601000;
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, ['start']);
    tv.ctx.sources();
    const toggle = () => tv.nodes.get('#dialog').children.find(el => el.textContent.startsWith('Trakt.tv scrobbling v IPTV:'));
    toggle().onclick();
    assert.deepEqual(calls, ['start', 'pause']);
    assert.equal(tv.ctx.iptvScrobble, null);
    assert.equal(tv.stored.iptvScrobble, false);
    assert.equal(boot('First', {cachedIds: ['First'], saved: tv.stored}).ctx.iptvScrobbleEnabled, false);
    toggle().onclick();
    tv.ctx.tickIptvScrobble();
    assert.equal(tv.ctx.iptvScrobble.scrobbled, false);
    assert.deepEqual(calls, ['start', 'pause']);
});

test('disabling IPTV scrobbling pauses a recently started session without marking it watched', () => {
    for (const late of [false, true]) for (const highProgress of [false, true]) {
        const now = Date.now() / 1000, calls = [];
        const start = highProgress ? now - 2700 : now - 300;
        const end = highProgress ? now + 300 : now + 2700;
        const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true},
            programs: () => [[start, end, 'Series', 'S01E01']]});
        let finishStart;
        Object.assign(tv.ctx.trakt, {
            isSignedIn: () => true, getAuth: () => ({}),
            parseTitle: () => ({title: 'Series', season: 1, episode: 1, isSeries: true}),
            hasEpisode: () => true,
            resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
            scrobble(action, _media, pct, done) {
                calls.push({action, pct});
                if (action === 'start') { if (late) finishStart = done; else done(true); }
            },
        });
        tv.prepared[0].ready();
        tv.ctx.iptvScrobble.startedAt -= 121000;
        tv.ctx.tickIptvScrobble();
        assert.deepEqual(calls.map(x => x.action), ['start']);
        tv.ctx.sources();
        tv.nodes.get('#dialog').children.find(el => el.textContent.startsWith('Trakt.tv scrobbling v IPTV:')).onclick();
        assert.equal(tv.ctx.iptvScrobble, null);
        assert.equal(tv.remote.getState().playing, true);
        if (late) {
            assert.deepEqual(calls.map(x => x.action), ['start']);
            tv.flush(60000);
            finishStart(true);
        }
        assert.deepEqual(calls.map(x => x.action), ['start', 'pause']);
        assert.equal(calls[1].pct, calls[0].pct);
        tv.ctx.tickIptvScrobble();
        assert.equal(calls.length, 2);
    }
});

test('a rejected IPTV start after disabling does not send a pause', () => {
    const now = Date.now() / 1000, calls = [];
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true},
        programs: () => [[now - 300, now + 2700, 'Series', 'S01E01']]});
    let finishStart;
    Object.assign(tv.ctx.trakt, {
        isSignedIn: () => true, getAuth: () => ({}),
        parseTitle: () => ({title: 'Series', season: 1, episode: 1, isSeries: true}),
        hasEpisode: () => true,
        resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(action, _media, _pct, done) { calls.push(action); if (action === 'start') finishStart = done; },
    });
    tv.prepared[0].ready();
    tv.ctx.iptvScrobble.startedAt -= 121000;
    tv.ctx.tickIptvScrobble();
    tv.ctx.sources();
    tv.nodes.get('#dialog').children.find(el => el.textContent.startsWith('Trakt.tv scrobbling v IPTV:')).onclick();
    finishStart(false);
    assert.deepEqual(calls, ['start']);
});

test('ordinary IPTV Stop retains the existing short-view and completed-programme rules', () => {
    for (const completed of [false, true]) {
        const now = Date.now() / 1000, calls = [];
        const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true},
            programs: () => [[now - (completed ? 2700 : 300), now + (completed ? 300 : 2700), 'Series', 'S01E01']]});
        Object.assign(tv.ctx.trakt, {
            isSignedIn: () => true,
            parseTitle: () => ({title: 'Series', season: 1, episode: 1, isSeries: true}),
            hasEpisode: () => true,
            resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
            scrobble(action, _media, _pct, done) { calls.push(action); if (done) done(true); },
        });
        tv.prepared[0].ready();
        tv.ctx.iptvScrobble.startedAt -= 121000;
        tv.ctx.tickIptvScrobble();
        tv.ctx.stop();
        assert.deepEqual(calls, completed ? ['start', 'stop'] : ['start']);
    }
});

test('a successful late IPTV lookup after disabling never starts scrobbling', () => {
    const now = Date.now() / 1000, calls = [];
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true},
        programs: () => [[now - 300, now + 2700, 'Series', 'S01E01']]});
    let finishLookup;
    Object.assign(tv.ctx.trakt, {
        isSignedIn: () => true, getAuth: () => ({}),
        parseTitle: () => ({title: 'Series', season: 1, episode: 1, isSeries: true}),
        hasEpisode: () => true,
        resolveMedia(info, done) { finishLookup = () => done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(action) { calls.push(action); },
    });
    tv.prepared[0].ready();
    tv.ctx.iptvScrobble.startedAt -= 121000;
    tv.ctx.tickIptvScrobble();
    tv.ctx.sources();
    tv.nodes.get('#dialog').children.find(el => el.textContent.startsWith('Trakt.tv scrobbling v IPTV:')).onclick();
    finishLookup();
    assert.deepEqual(calls, []);
    assert.equal(tv.ctx.iptvScrobble, null);
});

test('IPTV scrobbling excludes time spent reconnecting from the viewing threshold', () => {
    const now = Date.now() / 1000, calls = [];
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble: true},
        programs: () => [[now - 300, now + 3000, 'Series', 'S01E01']]});
    Object.assign(tv.ctx.trakt, {
        isSignedIn: () => true,
        parseTitle: () => ({title: 'Series', season: 1, episode: 1, isSeries: true}),
        hasEpisode: () => true,
        resolveMedia(info, done) { calls.push('lookup'); done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(action, _media, _pct, done) { calls.push(action); if (done) done(true); },
    });
    tv.prepared[0].ready();
    tv.flush(60000);
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, []);
    tv.listeners[0].oncurrentplaytime(3000);
    tv.listeners[0].onerror();
    tv.shiftWallClock(120000);
    tv.flush(1000);
    tv.prepared[1].ready();
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, [], 'waiting for reconnection does not count as watching');
    tv.flush(60000);
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, ['lookup', 'start']);
});

test('IPTV scrobbling pauses its viewing clock during AVPlay buffering', () => {
    const now = Date.now() / 1000, calls = [];
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble: true},
        programs: () => [[now - 300, now + 3000, 'Series', 'S01E01']]});
    let finishLookup;
    Object.assign(tv.ctx.trakt, {
        isSignedIn: () => true,
        parseTitle: () => ({title: 'Series', season: 1, episode: 1, isSeries: true}),
        hasEpisode: () => true,
        resolveMedia(info, done) { calls.push('lookup'); finishLookup = () => done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(action, _media, _pct, done) { calls.push(action); if (done) done(true); },
    });
    tv.prepared[0].ready();
    tv.ctx.iptvScrobble.startedAt -= 119000;
    tv.listeners[0].onbufferingstart();
    tv.flush(10000);
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, []);
    tv.listeners[0].onbufferingstart();
    tv.listeners[0].onbufferingcomplete();
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, [], 'ten seconds of buffering must not cross the two-minute threshold');
    tv.flush(1000);
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, ['lookup']);
    tv.listeners[0].onbufferingstart();
    finishLookup();
    assert.deepEqual(calls, ['lookup'], 'a late lookup does not start scrobbling during buffering');
    tv.listeners[0].oncurrentplaytime(1000);
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, ['lookup', 'start']);
});

test('IPTV scrobbles an explicitly identified season-zero special', () => {
    const now = Date.now() / 1000;
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true}, programs: () => [[now - 300, now + 3000, 'Series', 'S00E01']]});
    const calls = [];
    Object.assign(tv.ctx.trakt, {
        isSignedIn: () => true,
        parseTitle: () => ({title: 'Series', season: 0, episode: 1, isSeries: true}),
        hasEpisode: info => info.season === 0 && info.episode === 1,
        resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(action, media, _pct, done) { calls.push({action, season: media.season, episode: media.episode}); done(true); },
    });
    tv.prepared[0].ready();
    assert.ok(tv.ctx.iptvScrobble);
    tv.ctx.iptvScrobble.startedAt -= 121000;
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, [{action: 'start', season: 0, episode: 1}]);
});

test('IPTV retries a failed Trakt start after a delay without repeating the lookup', () => {
    const now = Date.now() / 1000;
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true}, programs: () => [[now - 300, now + 3000, 'Series', 'S00E01']]});
    tv.prepared[0].ready();
    const callbacks = [];
    let lookups = 0;
    Object.assign(tv.ctx.trakt, {
        isSignedIn: () => true,
        parseTitle: () => ({title: 'Series', season: 0, episode: 1, isSeries: true}),
        hasEpisode: info => info.season === 0 && info.episode === 1,
        resolveMedia(info, done) { lookups++; done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(_action, _media, _pct, done) { callbacks.push(done); },
    });
    tv.ctx.tickIptvScrobble();
    tv.ctx.iptvScrobble.startedAt -= 121000;
    tv.ctx.tickIptvScrobble();
    tv.ctx.tickIptvScrobble();
    assert.equal(callbacks.length, 1);
    callbacks[0](false);
    tv.ctx.tickIptvScrobble();
    tv.flush(29999);
    tv.ctx.tickIptvScrobble();
    assert.equal(callbacks.length, 1);
    tv.flush(1);
    tv.ctx.tickIptvScrobble();
    assert.equal(callbacks.length, 2);
    callbacks[1](true);
    assert.equal(tv.ctx.iptvScrobble.scrobbled, true);
    assert.equal(lookups, 1);
});

test('IPTV retries a temporary title lookup failure while the same programme plays', () => {
    const now = Date.now() / 1000, calls = [];
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true}, programs: () => [[now - 300, now + 3000, 'Series', 'S00E01']]});
    tv.prepared[0].ready();
    Object.assign(tv.ctx.trakt, {
        isSignedIn: () => true,
        parseTitle: () => ({title: 'Series', season: 0, episode: 1, isSeries: true}),
        hasEpisode: () => true,
        resolveMedia(info, done) {
            calls.push('lookup');
            if (calls.length === 1) done(null, {status: 503});
            else done({...info, traktType: 'show', traktIds: {trakt: 42}});
        },
        scrobble(action, _media, _pct, done) { calls.push(action); done(true); },
    });
    tv.ctx.tickIptvScrobble();
    tv.ctx.iptvScrobble.startedAt -= 121000;
    tv.ctx.tickIptvScrobble();
    tv.flush(29999);
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, ['lookup']);
    tv.flush(1);
    tv.ctx.tickIptvScrobble();
    assert.deepEqual(calls, ['lookup', 'lookup', 'start']);
});

test('a late failed IPTV lookup after scrobbling is disabled cannot retry', () => {
    const now = Date.now() / 1000;
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true}, programs: () => [[now - 300, now + 3000, 'Series', 'S00E01']]});
    let finish, calls = 0;
    Object.assign(tv.ctx.trakt, {
        isSignedIn: () => true,
        getAuth: () => ({}),
        parseTitle: () => ({title: 'Series', season: 0, episode: 1, isSeries: true}),
        resolveMedia(_info, done) { calls++; finish = done; },
    });
    tv.prepared[0].ready();
    tv.ctx.iptvScrobble.startedAt -= 121000;
    tv.ctx.tickIptvScrobble();
    tv.ctx.sources();
    tv.nodes.get('#dialog').children.find(el => el.textContent.startsWith('Trakt.tv scrobbling v IPTV:')).onclick();
    finish(null, {status: 503});
    tv.flush(31000);
    tv.ctx.tickIptvScrobble();
    assert.equal(calls, 1);
    assert.equal(tv.ctx.iptvScrobble, null);
});

test('a late Trakt response after IPTV stops does not revive scrobbling', () => {
    const now = Date.now() / 1000;
    const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true}, programs: () => [[now - 300, now + 3000, 'Series', 'S00E01']]});
    tv.prepared[0].ready();
    const callbacks = [];
    Object.assign(tv.ctx.trakt, {
        isSignedIn: () => true,
        parseTitle: () => ({title: 'Series', season: 0, episode: 1, isSeries: true}),
        hasEpisode: () => true,
        resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(_action, _media, _pct, done) { callbacks.push(done); },
    });
    tv.ctx.tickIptvScrobble();
    tv.ctx.iptvScrobble.startedAt -= 121000;
    tv.ctx.tickIptvScrobble();
    assert.equal(callbacks.length, 1);
    tv.ctx.stop();
    callbacks[0](true);
    tv.flush(31000);
    tv.ctx.tickIptvScrobble();
    assert.equal(tv.ctx.iptvScrobble, null);
    assert.equal(callbacks.length, 1);
});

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
    assert.equal(tv.remote.getState().iptvTunePending, true);
    tv.remote.onCmd({action: 'key', code: 413});
    assert.equal(tv.remote.getState().iptvTunePending, false);
    tv.respond('First', 'Cancelled');
    assert.equal(tv.opened.length, 2);
});

test('opening IPTV.ER reuses a fresh channel list and still fetches for an unknown remote station', () => {
    const tv = boot('First', {cachedIds: ['First', 'Known']});
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
    tv.remote.onCmd({action: 'tune', key: 'Known'});
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8', 'https://stream.invalid/Known.m3u8']);
    assert.equal(tv.requests.length, 0);
    tv.remote.onCmd({action: 'tune', key: 'New'});
    assert.equal(tv.requests.length, 1);
    tv.respond('First', 'Known', 'New');
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/New.m3u8');
});

test('repeated Yatse station searches reuse the already parsed cached playlist', () => {
    const tv = boot('First', {cachedIds: ['First', ...Array.from({length: 4999}, (_, i) => 'Station' + i)]});
    const original = tv.ctx.parse;
    let cacheParses = 0;
    tv.ctx.parse = function (text) {
        if (text === tv.ctx.cached.s) cacheParses++;
        return original(text);
    };
    for (const key of ['Missing1', 'Missing2', 'Missing3'])
        tv.remote.onCmd({action: 'tune', source: 'lan', key});
    assert.equal(cacheParses, 0, 'the cached playlist was already parsed during startup');
    assert.equal(tv.requests.length, 1);
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
    tv.respond('First', 'Missing3');
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/Missing3.m3u8');
});

test('replacing a cached IPTV playlist uses the new rows when Yatse selects a LAN station', () => {
    const tv = boot('First', {cachedIds: ['First', 'Old'], age: 21600001});
    tv.prepared[0].ready();
    tv.respond('First', 'New');
    const original = tv.ctx.parse, refreshed = tv.ctx.cached.s;
    let refreshedParses = 0;
    tv.ctx.parse = function (text) {
        if (text === refreshed) refreshedParses++;
        return original(text);
    };
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'New'});
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/New.m3u8');
    assert.equal(tv.ctx.source, 'http://epg.invalid/ces.m3u');
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Old'});
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/New.m3u8');
    assert.equal(tv.requests.at(-1).url, 'http://epg.invalid/ces.m3u');
    assert.equal(refreshedParses, 0, 'the newly fetched playlist has already been parsed');
});

test('a cached LAN list from another source is parsed once and remains reusable', () => {
    const tv = boot(null, {cachedIds: ['First', 'Target'], saved: {source: 'https://custom.invalid/list.m3u'}});
    const original = tv.ctx.parse;
    let cacheParses = 0;
    tv.ctx.parse = function (text) {
        if (text === tv.ctx.cached.s) cacheParses++;
        return original(text);
    };
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Target'});
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/Target.m3u8');
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Missing'});
    assert.equal(cacheParses, 1);
});

test('opening IPTV.ER refreshes an expired, empty or unrelated cached playlist', () => {
    assert.equal(boot(null, {cachedIds: ['Known'], age: 7 * 3600000}).requests.length, 1);
    assert.equal(boot(null, {cachedIds: []}).requests.length, 1);
    assert.equal(boot(null, {cachedIds: ['Known'], cacheUrl: 'https://old.invalid/playlist'}).requests.length, 1);
});

test('an unchanged LAN playlist refresh sends only a version and preserves the displayed rows', () => {
    const version = 'a'.repeat(64), lan = 'http://epg.invalid/ces.m3u';
    const tv = boot(null, {saved: {cache: {url: lan, s: playlist('First', 'Second'), version},
        playlistChecked: Date.now() - 7 * 3600000}, storageFail: ['cache']});
    const checked = tv.stored.playlistChecked;
    const request = tv.requests[0], current = tv.ctx.current();
    assert.equal(request.url, lan + '?version=' + version);
    request.status = 204;
    request.responseText = '';
    request.headers = {'X-Playlist-Version': version};
    request.onload();
    assert.equal(tv.ctx.current(), current, 'the unchanged playlist is not rebuilt');
    assert.ok(tv.stored.playlistChecked > checked, 'only the freshness stamp needs writing');
    assert.equal(tv.ctx.playlistIsFresh(lan), true);
    assert.equal(tv.requests.length, 1);
    tv.press(13);
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
});

test('a LAN server that ignores the playlist version can still send changed rows', () => {
    const version = 'b'.repeat(64), lan = 'http://epg.invalid/ces.m3u';
    const tv = boot(null, {saved: {cache: {url: lan, s: playlist('First'), version}}});
    assert.equal(tv.requests[0].url, lan + '?version=' + version);
    tv.respond('New');
    assert.equal(tv.ctx.current().key, 'New');
    tv.ctx.fetchList(lan, true);
    assert.equal(tv.requests.at(-1).url, lan, 'a legacy response cannot validate a future cached list');
});

test('a changed LAN playlist updates the cached version alongside the new rows', () => {
    const before = 'a'.repeat(64), after = 'b'.repeat(64), lan = 'http://epg.invalid/ces.m3u';
    const tv = boot(null, {saved: {cache: {url: lan, s: playlist('First'), version: before}}});
    tv.requests[0].headers = {'X-Playlist-Version': after};
    tv.respond('Second');
    assert.equal(tv.ctx.current().key, 'Second');
    assert.equal(tv.stored.cache.version, after);
    tv.ctx.fetchList(lan, true);
    assert.equal(tv.requests.at(-1).url, lan + '?version=' + after);
});

test('IPTV channel rows are reused when paging, stay selectable, and hide unused slots', () => {
    const tv = boot(null, {cachedIds: Array.from({length: 9}, (_, i) => 'Station' + (i + 1))});
    const list = tv.nodes.get('#list');
    const firstPage = list.children.slice();
    assert.equal(firstPage.length, 7);
    tv.remote.onCmd({action: 'key', code: 40});
    assert.equal(list.children[1].className, 'row selected');

    tv.remote.onCmd({action: 'key', code: 427});
    assert.equal(tv.nodes.get('#count').textContent, '9 / 10');
    assert.equal(list.children[1].className, 'row selected');
    assert.equal(list.children[1].children.at(-1).nodeValue, 'Station9');
    firstPage.forEach((row, i) => assert.equal(list.children[i], row));
    assert.equal(list.children[2].children.at(-1).nodeValue, 'Nova · NOVA TV');
    assert.equal(list.children[3].style.display, 'none');
    list.children[0].onclick();
    assert.deepEqual(tv.opened, ['https://stream.invalid/Station8.m3u8']);
});

test('IPTV uses playlist artwork and keeps the station badge if the logo fails', () => {
    const tv = boot(null, {cachedIds: [
        {id: 'News', logo: 'https://images.invalid/news.png'}, 'NoLogo',
        ...Array.from({length: 5}, (_, i) => 'X' + i),
        {id: 'Sport', logo: 'https://images.invalid/sport.png', group: 'Sports'},
    ]});
    const logo = tv.nodes.get('#list').children[0].children.find(el => el.className === 'logo');
    const [badge, first] = logo.children;
    assert.equal(badge.textContent, 'News');
    assert.equal(first.src, 'https://images.invalid/news.png');
    first.onload();
    assert.equal(badge.style.display, 'none');
    tv.remote.onCmd({action: 'key', code: 427});
    const second = logo.children[1];
    assert.equal(second.src, 'https://images.invalid/sport.png');
    first.onload();
    assert.equal(badge.textContent, 'Sport');
    assert.equal(badge.style.display, '');
    second.onerror();
    const category = logo.children[1];
    assert.equal(category.src, 'iptv-art/sports.png');
    category.onerror();
    assert.equal(logo.children.length, 1);
    assert.equal(badge.style.display, '');
});

test('IPTV retries a failed station logo after a cooldown without losing the fallback', () => {
    const tv = boot(null, {cachedIds:[{id:'News', logo:'https://images.invalid/news.png', group:'News'}]});
    const logo = tv.nodes.get('#list').children[0].children.find(el => el.className === 'logo');
    const first = logo.children[1];
    first.onerror();
    const fallback = logo.children[1];
    assert.equal(fallback.src, 'iptv-art/news.png');
    fallback.onload();
    tv.ctx.draw();
    assert.equal(logo.children[1], fallback, 'ordinary redraws must not retry immediately');
    tv.flush(29999);
    tv.ctx.draw();
    assert.equal(logo.children[1], fallback);
    tv.flush(1);
    tv.ctx.draw();
    const retry = logo.children[1];
    assert.equal(retry.src, 'https://images.invalid/news.png');
    first.onload();
    assert.equal(logo.children[1], retry, 'a stale image cannot replace the new attempt');
    retry.onload();
    tv.ctx.draw();
    assert.equal(logo.children[1], retry);
});

test('the program guide updates artwork for the selected station and the playback panel reuses its logo', () => {
    const tv = boot(null, {cachedIds: [
        {id: 'News', logo: 'https://images.invalid/news.png'},
        {id: 'Sport', logo: '//images.invalid/sport.png'},
    ]});
    tv.remote.onCmd({action: 'key', code: 406});
    const findDetailLogo = () => tv.nodes.get('#epg').children
        .find(el => el.id === 'epgDetail').children.find(el => el.className === 'logo epgDetailLogo');
    const guideLogo = findDetailLogo();
    assert.equal(guideLogo.children[1].src, 'https://images.invalid/news.png');
    tv.remote.onCmd({action: 'key', code: 40});
    assert.equal(findDetailLogo(), guideLogo);
    assert.equal(guideLogo.children[1].src, 'https://images.invalid/sport.png');

    tv.remote.onCmd({action: 'tune', key: 'Sport'});
    const findPanelLogo = () => tv.nodes.get('#osd').children
        .find(el => el.className === 'osdStation').children.find(el => el.className === 'logo osdLogo');
    const panelLogo = findPanelLogo();
    const image = panelLogo.children[1];
    assert.equal(image.src, 'https://images.invalid/sport.png');
    tv.remote.onCmd({action: 'key', code: 13});
    assert.equal(findPanelLogo().children[1], image);
});

test('the guide keeps visible programs and logos while navigating, then replaces them on a new page', () => {
    const now = Math.floor(Date.now() / 1000);
    const read = [];
    let suffix = '';
    const tv = boot(null, {
        cachedIds: ['First', ...Array.from({length: 6}, (_, i) => 'X' + i),
            {id: 'Sport', logo: 'https://images.invalid/sport.png', group: 'Sports'}],
        programs: channel => {
            read.push(channel.id);
            return [[now - 2700, now + 900, 'Live ' + channel.id + suffix],
                [now + 900, now + 1200, 'Next ' + channel.id + suffix]];
        },
    });
    const command = code => tv.remote.onCmd({action: 'key', code});
    const section = id => tv.nodes.get('#epg').children.find(el => el.id === id);
    command(406);
    const firstPage = section('epgRows');
    const categoryIcon = firstPage.children[0].children[0].children.find(el => el.className === 'logo epgGridLogo');
    assert.equal(categoryIcon.children[1].src, 'iptv-art/undefined.png');
    read.length = 0;
    command(40);
    assert.equal(section('epgRows'), firstPage);
    assert.equal(firstPage.children[1].className, 'epgRow on');
    assert.equal(firstPage.children[0].className, 'epgRow');
    assert.equal(section('epgDetail').children.find(el => el.id === 'epgDetTitle').textContent, 'Live X0');
    assert.deepEqual(read, []);

    command(39);
    assert.equal(section('epgRows'), firstPage);
    assert.equal(section('epgDetail').children.find(el => el.id === 'epgDetTitle').textContent, 'Next X0');
    command(38);
    command(427);
    assert.notEqual(section('epgRows'), firstPage);
    assert.equal(section('epgRows').children.length, 2);
    const logo = section('epgRows').children[0].children[0].children.find(el => el.className === 'logo epgGridLogo');
    assert.equal(logo.children[1].src, 'https://images.invalid/sport.png');
    logo.children[1].onerror();
    assert.equal(logo.children[1].src, 'iptv-art/sports.png');
    const lastPage = section('epgRows');
    tv.refreshGuide();
    assert.equal(section('epgRows'), lastPage, 'the timer keeps the grid when guide data did not change');
    suffix = ' updated';
    tv.ctx.guide = {};
    tv.refreshGuide();
    assert.match(section('epgDetail').children.find(el => el.id === 'epgDetTitle').textContent, / updated$/);
});

test('a matching station uses packaged art offline without probing an SVG URL', () => {
    const tv = boot(null, {cachedIds: [
        {id: 'DisneyJunior.cz@SD', logo: 'https://images.invalid/disney.svg?v=1', group: 'Kids'},
        {id: 'DisneyJunior.cz@HD', logo: 'https://images.invalid/disney-hd.png', group: 'Kids'},
        {id: 'AnotherExample.cz@SD', group: 'Kids'},
    ]});
    const [sd, hd, other] = tv.nodes.get('#list').children.map(row => row.children.find(el => el.className === 'logo'));
    assert.equal(sd.children[1].src, 'iptv-art/stations/DisneyJunior.cz.png');
    assert.equal(hd.children[1].src, 'https://images.invalid/disney-hd.png');
    hd.children[1].onerror();
    assert.equal(hd.children[1].src, 'iptv-art/stations/DisneyJunior.cz.png');
    hd.children[1].onerror();
    assert.equal(hd.children[1].src, 'iptv-art/kids.png');
    assert.equal(other.children[1].src, 'iptv-art/kids.png');
});

test('rapid live channel steps open only the last station and report the old station until then', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second', 'Third', 'Fourth']});
    const initialReports = tv.reports();
    const step = code => tv.remote.onCmd({action: 'key', code});
    step(427);
    tv.press(427);
    step(427);
    tv.press(428);
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
    assert.equal(tv.remote.getState().channelKey, 'First');
    assert.equal(tv.reports(), initialReports);
    assert.match(tv.nodes.get('#channelPreview').textContent, /3.*Third/);
    tv.flush(250);
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8', 'https://stream.invalid/Third.m3u8']);
    assert.equal(tv.remote.getState().channelKey, 'Third');
    assert.equal(tv.reports(), initialReports + 1);
    assert.equal(tv.nodes.get('#channelPreview').style.display, 'none');

    tv.prepared[0].ready();
    tv.prepared[1].ready();
    assert.deepEqual(tv.played, ['https://stream.invalid/Third.m3u8']);
    step(427);
    step(428);
    tv.flush(250);
    assert.equal(tv.opened.length, 2, 'returning to the active station does not restart it');
});

test('Samsung track keys switch live channels without repeating or changing guide selection', () => {
    const codes = {MediaTrackNext: 10233, MediaTrackPrevious: 10232};
    const registered = [];
    const tv = boot('First', {cachedIds: ['First', 'Second', 'Third'], tvinputdevice: {
        getKey: name => ({code: codes[name]}), registerKey: name => registered.push(name),
    }});
    assert.ok(registered.includes('MediaTrackNext'));
    assert.ok(registered.includes('MediaTrackPrevious'));
    tv.press(codes.MediaTrackNext);
    tv.press(codes.MediaTrackNext, true);
    assert.equal(tv.opened.length, 1);
    tv.flush(250);
    assert.equal(tv.remote.getState().channelKey, 'Second');
    tv.press(codes.MediaTrackPrevious);
    tv.flush(250);
    assert.equal(tv.remote.getState().channelKey, 'First');
    tv.press(406);
    const opens = tv.opened.length;
    tv.press(codes.MediaTrackNext);
    tv.flush(250);
    assert.equal(tv.opened.length, opens);
    assert.equal(tv.remote.getState().channelKey, 'First');
    tv.press(413);
    tv.press(codes.MediaTrackNext);
    tv.flush(250);
    assert.equal(tv.opened.length, opens);
});

test('Stop and direct station choices cancel queued channel steps', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second', 'Third']});
    const key = code => tv.remote.onCmd({action: 'key', code});
    key(427);
    key(413);
    tv.flush(250);
    assert.equal(tv.opened.length, 1);
    assert.equal(tv.remote.getState().playing, false);
    key(50);
    key(413);
    tv.flush(1100);
    assert.equal(tv.opened.length, 1, 'Stop also cancels a numeric channel choice');

    tv.remote.onCmd({action: 'tune', key: 'First'});
    key(427);
    tv.remote.onCmd({action: 'tune', key: 'Third'});
    tv.flush(250);
    assert.deepEqual(tv.opened, ['First', 'First', 'Third'].map(cid => 'https://stream.invalid/' + cid + '.m3u8'));
});

test('browsing guide categories and favoriting another station keeps live playback on the original channel', () => {
    const tv = boot('Second', {cachedIds: [{id: 'First', group: 'News'}, {id: 'Second', group: 'Sports'}, 'Third'],
        programs: station => [[0, 4000000000, station.name + ' live']]});
    const url = 'https://stream.invalid/Second.m3u8';
    tv.prepared[0].ready();
    tv.listeners[0].oncurrentplaytime(1000);
    tv.press(406);
    tv.press(38);
    tv.press(405);
    assert.deepEqual(tv.stored['iptv.fav'], ['First']);
    assert.equal(tv.remote.getState().title, 'Second live');
    tv.press(404);
    tv.press(404);
    const header = tv.nodes.get('#epg').children.find(el => el.id === 'epgHead');
    assert.equal(header.children[1].textContent, 'Zprávy');
    assert.equal(tv.remote.getState().channelKey, 'Second');
    tv.listeners[0].onerror();
    tv.flush(1000);
    assert.deepEqual(tv.opened, [url, url]);
    tv.prepared[1].ready();
    tv.press(10009);
    tv.press(427);
    tv.flush(170);
    assert.equal(tv.remote.getState().channelKey, 'Third');
});

test('playing from a guide category tunes its selected row and uses that category for channel steps', () => {
    const tv = boot('First', {cachedIds: [{id: 'First', group: 'News'}, {id: 'Second', group: 'Sports'},
        {id: 'Third', group: 'Sports'}, {id: 'Fourth', group: 'News'}]});
    tv.press(406);
    for (let n = 0; n < 3; n++) tv.press(404);
    tv.press(415);
    assert.equal(tv.remote.getState().channelKey, 'Second');
    tv.press(428);
    tv.flush(170);
    assert.equal(tv.remote.getState().channelKey, 'Third');
});

test('removing the playing favourite keeps the stream until Stop and then selects a nearby favourite', () => {
    const tv = boot(null, {cachedIds: ['First', 'Second', 'Third'], saved: {'iptv.fav': ['First', 'Second', 'Third']}});
    tv.press(39);
    tv.press(40);
    tv.press(13);
    tv.prepared[0].ready();
    tv.press(405);
    assert.equal(tv.remote.getState().channelKey, 'Second');
    assert.equal(tv.remote.getState().playing, true);
    tv.press(413);
    assert.equal(tv.nodes.get('#count').textContent, '2 / 2');
    tv.press(13);
    assert.deepEqual(tv.opened, ['Second', 'Third'].map(key => `https://stream.invalid/${key}.m3u8`));
});

test('removing the last favourite in the live guide leaves no hidden station to launch on Stop', () => {
    const tv = boot(null, {cachedIds: ['First'], saved: {'iptv.fav': ['First']}});
    tv.press(39);
    tv.press(13);
    tv.prepared[0].ready();
    tv.press(406);
    tv.press(405);
    assert.equal(tv.nodes.get('#epg').children.find(el => el.id === 'epgHead').children[2].textContent, '0 / 0 stanic');
    assert.equal(tv.remote.getState().channelKey, 'First');
    tv.press(413);
    assert.equal(tv.nodes.get('#count').textContent, '0 / 0');
    tv.press(13);
    assert.equal(tv.opened.length, 1);
});

test('IPTV leaves the unused web player alone and cleans up only an active fallback', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second']});
    tv.prepared[0].ready();
    tv.remote.onCmd({action: 'tune', key: 'Second'});
    assert.deepEqual(tv.htmlCleanup, []);
    tv.prepared[1].fail();
    assert.deepEqual(tv.htmlPlayed, ['https://stream.invalid/Second.m3u8']);
    assert.deepEqual(tv.htmlCleanup, []);
    tv.press(413);
    assert.deepEqual(tv.htmlCleanup, ['pause', 'src', 'load']);
    assert.equal(tv.nodes.get('video').src, undefined);
    assert.equal(tv.remote.getState().playing, false);
});

test('native IPTV starts and falls back only after AVPlay callbacks return', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second'], deferNative: true});
    tv.prepared[0].ready();
    assert.deepEqual(tv.played, []);
    tv.remote.onCmd({action: 'tune', key: 'Second'});
    tv.flush(0);
    assert.deepEqual(tv.played, []);
    tv.prepared[1].ready();
    tv.prepared[1].ready();
    tv.flush(0);
    assert.deepEqual(tv.played, ['https://stream.invalid/Second.m3u8']);
    assert.equal(tv.remote.getState().playing, true);

    const failed = boot('First', {cachedIds: ['First'], deferNative: true});
    failed.prepared[0].fail();
    assert.deepEqual(failed.htmlPlayed, []);
    failed.flush(0);
    assert.deepEqual(failed.htmlPlayed, ['https://stream.invalid/First.m3u8']);
    assert.equal(failed.remote.getState().playing, false);
});

test('IPTV shows only sustained AVPlay buffering and clears it on recovery', () => {
    const tv = boot('First', {cachedIds: ['First']});
    const listener = tv.listeners[0], status = () => tv.nodes.get('#bufferStatus').style.display;
    assert.ok(fs.readFileSync(require.resolve('../index.html'), 'utf8').includes('id="bufferStatus"'));
    tv.prepared[0].ready();
    listener.onbufferingstart();
    tv.flush(1000);
    assert.equal(status(), 'none');
    listener.onbufferingcomplete();
    tv.flush(600);
    assert.equal(status(), 'none', 'brief buffering never flashes the indicator');
    listener.onbufferingstart();
    tv.flush(1500);
    assert.equal(status(), 'block');
    listener.onbufferingcomplete();
    assert.equal(status(), 'none');
    assert.equal(tv.remote.getState().playing, true);
    listener.onbufferingstart();
    tv.flush(1000);
    listener.onbufferingstart();
    tv.flush(500);
    assert.equal(status(), 'block', 'repeated start events do not postpone the indicator');
    listener.oncurrentplaytime(4000);
    assert.equal(status(), 'none', 'actual playback progress clears a missing completion event');
});

test('initial buffering remains on the connection screen until playback is ready', () => {
    const tv = boot('First', {cachedIds: ['First']});
    const listener = tv.listeners[0], status = () => tv.nodes.get('#bufferStatus').style.display;
    listener.onbufferingstart();
    tv.flush(2000);
    assert.equal(status(), 'none');
    tv.prepared[0].ready();
    tv.flush(1500);
    assert.equal(status(), 'block');
    listener.onbufferingcomplete();
    assert.equal(status(), 'none');
});

test('old buffering callbacks cannot affect the newly selected IPTV station', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second']});
    const first = tv.listeners[0];
    tv.prepared[0].ready();
    first.onbufferingstart();
    tv.remote.onCmd({action: 'tune', key: 'Second'});
    const second = tv.listeners[1];
    tv.prepared[1].ready();
    second.onbufferingstart();
    tv.flush(1500);
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'block');
    first.onbufferingcomplete();
    first.onbufferingstart();
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'block');
    second.onbufferingcomplete();
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'none');
});

test('IPTV buffering indication does not prevent the stall watchdog from reconnecting', () => {
    const tv = boot('First', {cachedIds: ['First']});
    tv.prepared[0].ready();
    tv.listeners[0].oncurrentplaytime(3000);
    tv.listeners[0].onbufferingstart();
    tv.flush(1500);
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'block');
    tv.flush(16500);
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'none');
    assert.equal(tv.remote.getState().playing, false);
    tv.flush(1000);
    assert.equal(tv.opened.length, 2);
});

test('IPTV checks the actual playback clock before reconnecting when progress events stop', () => {
    for (const html of [false, true]) {
        const tv = boot('First', {cachedIds: ['First'], monotonicPlayer: true});
        let clock = html ? 3 : 3000;
        let signal;
        if (html) {
            tv.prepared[0].fail();
            const video = tv.nodes.get('video');
            video.onplaying();
            video.currentTime = clock;
            video.ontimeupdate();
            signal = value => { video.currentTime = value; };
        } else {
            tv.ctx.window.webapis.avplay.getCurrentTime = () => clock;
            tv.prepared[0].ready();
            tv.listeners[0].oncurrentplaytime(clock);
            signal = value => { clock = value; };
        }
        signal(html ? 21 : 21000);
        tv.flush(18000);
        assert.equal(tv.remote.getState().playing, true, 'an advancing player must not reconnect');
        assert.equal(tv.opened.length, 1);
        assert.equal(tv.htmlPlayed.length, html ? 1 : 0);
        tv.flush(18000);
        assert.equal(tv.remote.getState().playing, false, 'a clock that subsequently stops must still recover');
        tv.flush(1000);
        assert.equal(html ? tv.htmlPlayed.length : tv.opened.length, 2);
    }
});

test('IPTV clock read failure still allows a genuine stall to reconnect', () => {
    for (const sample of [() => { throw Error('unavailable'); }, () => NaN, () => undefined, () => 2999]) {
        const tv = boot('First', {cachedIds: ['First']});
        tv.ctx.window.webapis.avplay.getCurrentTime = sample;
        tv.prepared[0].ready();
        tv.listeners[0].oncurrentplaytime(3000);
        tv.flush(18000);
        assert.equal(tv.remote.getState().playing, false);
        tv.flush(1000);
        assert.equal(tv.opened.length, 2);
    }
});

test('IPTV clears a stale buffering indication when its clock is advancing', () => {
    const tv = boot('First', {cachedIds: ['First']});
    let clock = 3000;
    tv.ctx.window.webapis.avplay.getCurrentTime = () => clock;
    tv.prepared[0].ready();
    tv.listeners[0].oncurrentplaytime(clock);
    tv.listeners[0].onbufferingstart();
    tv.flush(1500);
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'block');
    clock = 21000;
    tv.flush(16500);
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'none');
    tv.flush(18000);
    assert.equal(tv.remote.getState().playing, false);
});

test('IPTV lets the playback clock resume after buffering completes near the stall deadline', () => {
    const tv = boot('First', {cachedIds: ['First'], monotonicPlayer: true});
    tv.prepared[0].ready();
    const listener = tv.listeners[0];
    listener.oncurrentplaytime(3000);
    listener.onbufferingstart();
    tv.flush(17000);
    assert.equal(tv.remote.getState().playing, true);
    listener.onbufferingcomplete();
    tv.flush(1000);
    assert.equal(tv.remote.getState().playing, true, 'buffer completion must not trigger an immediate reconnect');
    assert.equal(tv.opened.length, 1);
    tv.flush(5000);
    listener.oncurrentplaytime(4000);
    tv.flush(13000);
    assert.equal(tv.remote.getState().playing, true);
    tv.flush(5000);
    assert.equal(tv.remote.getState().playing, false, 'a genuinely stalled clock still causes recovery');
    tv.flush(1000);
    assert.equal(tv.opened.length, 2);
});

test('repeated buffer completion without playback progress cannot postpone recovery indefinitely', () => {
    const tv = boot('First', {cachedIds: ['First'], monotonicPlayer: true});
    tv.prepared[0].ready();
    const listener = tv.listeners[0];
    listener.oncurrentplaytime(3000);
    tv.flush(15000);
    listener.onbufferingstart();
    listener.onbufferingcomplete();
    tv.flush(15000);
    assert.equal(tv.remote.getState().playing, true);
    listener.onbufferingstart();
    listener.onbufferingcomplete();
    tv.flush(3000);
    assert.equal(tv.remote.getState().playing, false);
    tv.flush(1000);
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8', 'https://stream.invalid/First.m3u8']);
});

test('real playback progress restores the grace period for a later buffering event', () => {
    const tv = boot('First', {cachedIds: ['First'], monotonicPlayer: true});
    tv.prepared[0].ready();
    const listener = tv.listeners[0];
    listener.oncurrentplaytime(3000);
    tv.flush(15000);
    listener.onbufferingstart();
    listener.onbufferingcomplete();
    tv.flush(1000);
    listener.oncurrentplaytime(4000);
    tv.flush(16000);
    listener.onbufferingstart();
    listener.onbufferingcomplete();
    tv.flush(17000);
    assert.equal(tv.remote.getState().playing, true);
    listener.oncurrentplaytime(5000);
    tv.flush(2000);
    assert.equal(tv.opened.length, 1);
});

test('IPTV reconnects after prolonged buffering even when AVPlay reports no playback clock', () => {
    const tv = boot('First', {cachedIds: ['First']});
    const listener = tv.listeners[0];
    tv.prepared[0].ready();
    tv.flush(30000);
    assert.equal(tv.remote.getState().playing, true, 'a missing clock alone does not interrupt playback');
    listener.onbufferingstart();
    tv.flush(10000);
    listener.onbufferingstart();
    tv.flush(7999);
    assert.equal(tv.remote.getState().playing, true);
    tv.flush(1);
    assert.equal(tv.remote.getState().playing, false, 'repeated callbacks do not postpone recovery');
    tv.flush(1000);
    assert.equal(tv.opened.length, 2);
    assert.equal(tv.opened[1], tv.opened[0]);
    tv.prepared[1].ready();
    tv.listeners[1].onbufferingstart();
    tv.flush(18000);
    assert.deepEqual(tv.htmlPlayed, [tv.opened[0]], 'a second stall goes to the web fallback');
});

test('IPTV checks the native clock before reconnecting when buffering never delivered a progress event', () => {
    const tv = boot('First', {cachedIds: ['First']});
    let clock = 0;
    tv.ctx.window.webapis.avplay.getCurrentTime = () => clock;
    tv.prepared[0].ready();
    tv.listeners[0].onbufferingstart();
    tv.flush(1500);
    clock = 17000;
    tv.flush(16500);
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.opened.length, 1);
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'none');
    tv.flush(18000);
    assert.equal(tv.remote.getState().playing, false, 'recovery still runs when the sampled clock stops');
    tv.flush(1000);
    assert.equal(tv.opened.length, 2);
});

test('IPTV clears the buffering deadline when a clockless player resumes', () => {
    const tv = boot('First', {cachedIds: ['First']});
    tv.prepared[0].ready();
    tv.listeners[0].onbufferingstart();
    tv.flush(17000);
    tv.listeners[0].onbufferingcomplete();
    tv.flush(30000);
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.opened.length, 1);
    assert.deepEqual(tv.htmlPlayed, []);
});

test('HTML IPTV fallback also clears its waiting indication on recovery and Stop', () => {
    const tv = boot('First', {cachedIds: ['First']});
    tv.prepared[0].fail();
    const video = tv.nodes.get('video');
    video.onplaying();
    video.onwaiting();
    const delayed = video.onwaiting;
    tv.flush(1500);
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'block');
    video.onplaying();
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'none');
    video.onwaiting();
    tv.press(413);
    delayed();
    tv.flush(1500);
    assert.equal(tv.nodes.get('#bufferStatus').style.display, 'none');
});

test('IPTV stall recovery uses elapsed time across forward and backward TV clock adjustments', () => {
    const tv = boot('First', {cachedIds: ['First'], monotonicPlayer: true});
    tv.prepared[0].ready();
    tv.listeners[0].oncurrentplaytime(1000);
    tv.flush(10000);
    tv.listeners[0].oncurrentplaytime(11000);
    tv.shiftWallClock(3600000);
    tv.flush(8000);
    assert.equal(tv.remote.getState().playing, true);
    tv.shiftWallClock(-7200000);
    tv.flush(10000);
    assert.equal(tv.remote.getState().playing, false);
    tv.flush(1000);
    assert.equal(tv.opened.length, 2);
});

test('an AVPlay stall after real playback reconnects once, then falls back to the TV web player', () => {
    const tv = boot('First', {cachedIds: ['First']});
    const url = 'https://stream.invalid/First.m3u8';
    tv.prepared[0].ready();
    tv.listeners[0].oncurrentplaytime(3000);
    tv.flush(10000);
    tv.listeners[0].oncurrentplaytime(6000);
    tv.flush(8000);
    assert.deepEqual(tv.opened, [url], 'a progressing stream is not interrupted');
    tv.listeners[0].oncurrentplaytime(6000);
    tv.flush(11000);
    assert.equal(tv.remote.getState().playing, false, 'a stalled station is reconnecting');
    assert.deepEqual([tv.remote.getState().iptvConnecting, tv.remote.getState().channelKey], [true, 'First']);
    assert.match(tv.nodes.get('#osd').children.find(node => node.className === 'osdStation').children.at(-1).nodeValue,
        /Obnovuji připojení/);
    tv.flush(1200);
    assert.deepEqual(tv.opened, [url, url]);
    assert.deepEqual(tv.htmlPlayed, []);
    tv.prepared[1].ready();
    assert.equal(tv.remote.getState().playing, true);
    tv.listeners[1].oncurrentplaytime(1000);
    tv.listeners[1].onerror();
    assert.deepEqual(tv.opened, [url, url]);
    assert.deepEqual(tv.htmlPlayed, [url], 'the second failure uses the original fallback');
    tv.nodes.get('video').onerror();
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.remote.getState().iptvConnecting, false);
    tv.flush(60000);
    assert.deepEqual(tv.opened, [url, url]);
});

test('IPTV only resets the reconnect allowance after a minute without buffering interruptions', () => {
    for (const interrupted of [true, false]) {
        const tv = boot('First', {cachedIds: ['First'], monotonicPlayer: true});
        tv.prepared[0].ready();
        tv.listeners[0].oncurrentplaytime(1000);
        tv.listeners[0].onerror();
        tv.flush(0);
        tv.flush(1000);
        tv.prepared[1].ready();
        const retry = tv.listeners[1];
        retry.oncurrentplaytime(1000);
        for (let i = 1; i <= 4; i++) {
            tv.flush(15000);
            if (interrupted) {
                retry.onbufferingstart();
                retry.onbufferingcomplete();
            }
            retry.oncurrentplaytime(1000 + i * 15000);
        }
        retry.onerror();
        tv.flush(0);
        if (interrupted) {
            assert.equal(tv.htmlPlayed.length, 1, 'a flapping stream falls back instead of retrying native endlessly');
        } else {
            assert.equal(tv.htmlPlayed.length, 0);
            tv.flush(1000);
            assert.equal(tv.opened.length, 3, 'stable playback earns a fresh reconnect');
        }
    }
});

test('Stop and a direct tune cancel reconnects and discard late callbacks', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second']});
    const url = 'https://stream.invalid/First.m3u8';
    tv.prepared[0].ready();
    tv.listeners[0].oncurrentplaytime(1000);
    tv.listeners[0].onerror();
    tv.press(406);
    tv.press(413);
    tv.flush(1300);
    tv.listeners[0].onstreamcompleted();
    assert.deepEqual(tv.opened, [url]);
    assert.deepEqual(tv.htmlPlayed, []);
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.nodes.get('#epg').style.display, 'none');

    tv.remote.onCmd({action: 'tune', key: 'First'});
    tv.prepared[1].ready();
    tv.listeners[1].oncurrentplaytime(1000);
    tv.listeners[1].onerror();
    tv.remote.onCmd({action: 'tune', key: 'Second'});
    tv.flush(1300);
    assert.deepEqual(tv.opened, [url, url, 'https://stream.invalid/Second.m3u8']);
    assert.equal(tv.remote.getState().channelKey, 'Second');
    assert.deepEqual(tv.htmlPlayed, []);
});

test('Yatse Stop follows the same IPTV tune through reconnect and ignores a replacement', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second']});
    const state = () => tv.remote.getState();
    const first = state().playSession;
    assert.match(first, /^iptv-\d+-\d+$/);
    tv.prepared[0].ready();
    assert.equal(state().playSession, first);
    tv.listeners[0].oncurrentplaytime(1000);
    tv.listeners[0].onerror();
    assert.equal(state().playSession, first);
    tv.flush(1300);
    assert.equal(state().playSession, first);
    tv.prepared[1].fail();
    assert.equal(state().playSession, first, 'HTML fallback still opens the same station');

    tv.press(427);
    tv.flush(180);
    const second = state().playSession;
    assert.notEqual(second, first);
    assert.equal(state().channelKey, 'Second');
    tv.remote.onCmd({action: 'key', code: 413, playSession: first});
    assert.equal(state().iptvConnecting, true);
    tv.remote.onCmd({action: 'key', code: 413, playSession: second});
    tv.prepared[2].ready();
    assert.deepEqual([state().iptvConnecting, state().playing, state().playSession], [false, false, '']);
});

test('Yatse and Trakt only see an IPTV station playing after the latest stream starts', () => {
    const now = Date.now() / 1000;
    const tv = boot('First', {cachedIds: ['First', 'Second', 'Third'], saved: {iptvScrobble:true},
        programs: station => [[now - 60, now + 600, station.key + ' programme']]});
    tv.ctx.trakt.isSignedIn = () => true;
    const state = () => tv.remote.getState();
    assert.equal(state().playing, false);
    assert.deepEqual([state().iptvConnecting, state().title], [true, 'First']);
    tv.refreshGuide();
    assert.equal(tv.ctx.iptvScrobble, null);
    tv.prepared[0].ready();
    assert.equal(state().playing, true);
    assert.equal(state().iptvConnecting, false);
    assert.equal(tv.ctx.iptvScrobble.key, 'First');
    tv.remote.onCmd({action: 'tune', key: 'Second'});
    assert.equal(state().playing, false);
    assert.deepEqual([state().iptvConnecting, state().title], [true, 'Second']);
    assert.equal(state().duration, 0);
    tv.remote.onCmd({action: 'tune', key: 'Third'});
    tv.prepared[1].ready();
    assert.equal(state().playing, false);
    assert.deepEqual([state().iptvConnecting, state().title], [true, 'Third']);
    tv.refreshGuide();
    assert.equal(tv.ctx.iptvScrobble, null);
    tv.prepared[2].fail();
    assert.equal(state().playing, false);
    tv.nodes.get('video').onplaying();
    assert.equal(state().playing, true);
    assert.equal(state().title, 'Third programme');
    assert.equal(tv.ctx.iptvScrobble.key, 'Third');
    tv.press(413);
    assert.equal(state().iptvConnecting, false);
});

test('repeat Yatse tunes do not restart the same IPTV stream while connecting or playing', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second']});
    const tune = () => tv.remote.onCmd({action: 'tune', source: 'lan', key: 'First'});
    const url = 'https://stream.invalid/First.m3u8', reports = tv.reports();
    tune();
    assert.deepEqual(tv.opened, [url]);
    assert.equal(tv.reports(), reports, 'the current connection attempt is still in progress');
    tv.prepared[0].ready();
    assert.equal(tv.remote.getState().playing, true);

    tv.press(427); // Preview Second; selecting First again should cancel the queued change.
    tune();
    tv.flush(250);
    assert.deepEqual(tv.opened, [url]);
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.remote.getState().channelKey, 'First');

    tv.listeners[0].oncurrentplaytime(1000);
    tv.listeners[0].onerror();
    tune();
    assert.deepEqual(tv.opened, [url], 'keep the scheduled reconnect instead of reopening immediately');
    tv.flush(1200);
    assert.deepEqual(tv.opened, [url, url]);
    tv.prepared[1].ready();
    assert.equal(tv.remote.getState().playing, true);

    tv.press(413);
    assert.equal(tv.remote.getState().playing, false);
    tune();
    assert.deepEqual(tv.opened, [url, url, url], 'a tune after Stop must open the stream again');
});

test('reselecting a NOVA stream does not reopen it', () => {
    const tv = boot(null, {cachedIds: ['First']});
    const tune = () => tv.remote.onCmd({action: 'tune', source: 'nova', key: 'Nova'});
    tune();
    tv.prepared[0].ready();
    tune();
    assert.deepEqual(tv.opened, ['https://stream.invalid/Nova.m3u8']);
    assert.equal(tv.remote.getState().playing, true);
});

test('an IPTV tune still opens a refreshed stream URL for the same station ID', () => {
    const tv = boot('First', {cachedIds: ['First'], age: 21600001});
    tv.prepared[0].ready();
    tv.respond({id: 'First', url: 'https://new.invalid/First.m3u8'});
    tv.remote.onCmd({action: 'tune', key: 'First'});
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8', 'https://new.invalid/First.m3u8']);
    assert.equal(tv.remote.getState().playing, false);
    tv.prepared[1].ready();
    assert.equal(tv.remote.getState().playing, true);
});

test('IPTV reconnect gets the latest unambiguous stream from the same playlist', () => {
    for (const html of [false, true]) {
        const tv = boot('First', {cachedIds: ['First', 'Second'], age: 21600001});
        const getState = () => tv.remote.getState();
        const session = getState().playSession;
        const url = 'https://stream.invalid/First.m3u8', latest = 'https://new.invalid/First.m3u8';
        const started = html ? tv.htmlPlayed : tv.opened;
        const video = tv.nodes.get('video');
        if (html) {
            tv.prepared[0].fail();
            video.onplaying();
            video.currentTime = 1;
            video.ontimeupdate();
        } else {
            tv.prepared[0].ready();
            tv.listeners[0].oncurrentplaytime(1000);
        }
        if (html) video.onerror();
        else tv.listeners[0].onerror();
        assert.equal(getState().iptvConnecting, true);
        // The refresh may finish while the retry is already waiting.
        tv.respond('Second', {id: 'First', url: latest});
        const requestCount = tv.requests.length;
        assert.deepEqual(started, [url], 'no restart until the scheduled retry');
        tv.flush(1000);
        assert.deepEqual(started, [url, latest]);
        assert.equal(tv.requests.length, requestCount, 'use the refresh already in memory');
        if (html) video.onplaying();
        else tv.prepared[1].ready();
        assert.deepEqual([getState().playing, getState().channelKey, getState().playSession], [true, 'First', session]);
        tv.remote.onCmd({action: 'key', code: 413, playSession: session});
        assert.equal(getState().playing, false, 'Yatse Stop still targets the same session after recovery');
    }
});

test('IPTV retries its original stream if the refreshed station cannot be identified safely', () => {
    const original = 'https://stream.invalid/First.m3u8', latest = 'https://new.invalid/First.m3u8';
    for (const issue of ['different source', 'missing station', 'two old matches', 'two new matches']) {
        const alternate = {id: 'First', url: 'https://alternate.invalid/First.m3u8'};
        const cachedIds = ['First', issue === 'two old matches' ? alternate : 'Second'];
        const tv = boot('First', {cachedIds, age: 21600001});
        tv.prepared[0].ready();
        tv.listeners[0].oncurrentplaytime(1000);
        if (issue === 'different source') tv.ctx.fetchList('https://other.invalid/channels.m3u', true);
        if (issue === 'missing station') tv.respond('Second');
        else if (issue === 'two new matches') tv.respond({id: 'First', url: latest}, alternate);
        else tv.respond({id: 'First', url: latest});
        assert.deepEqual(tv.opened, [original], 'refresh alone never interrupts the current stream');
        tv.listeners[0].onerror();
        tv.flush(1000);
        assert.deepEqual(tv.opened, [original, original], issue);
        assert.equal(tv.remote.getState().channelKey, 'First');
    }
});

test('Yatse explicit LAN tune uses the latest deferred playlist instead of the displayed list', () => {
    for (const kept of [true, false]) {
        const tv = boot('First', {cachedIds: ['First', 'Second'], age: 21600001});
        tv.prepared[0].ready();
        if (kept) tv.respond('First', {id:'Second',url:'https://new.invalid/Second.m3u8'});
        else tv.respond('First', 'Third');
        assert.equal(tv.remote.getState().channelKey,'First','refresh leaves the current stream in place');
        tv.remote.onCmd({action:'tune',source:'lan',key:'Second'});
        if (kept) {
            assert.deepEqual(tv.opened,['https://stream.invalid/First.m3u8','https://new.invalid/Second.m3u8']);
        } else {
            assert.equal(tv.opened.length,1);
            assert.equal(tv.remote.getState().channelKey,'First');
            assert.match(tv.nodes.get('#notice').textContent,/není ve vybraném playlistu/);
        }
    }
});

test('an initial native preparation failure falls back immediately', () => {
    const tv = boot('First', {cachedIds: ['First']});
    tv.prepared[0].fail();
    assert.deepEqual(tv.htmlPlayed, ['https://stream.invalid/First.m3u8']);
    assert.equal(tv.opened.length, 1);
});

test('the web fallback can reconnect once after reaching playback', () => {
    const tv = boot('First', {cachedIds: ['First']});
    const url = 'https://stream.invalid/First.m3u8';
    tv.prepared[0].fail();
    const video = tv.nodes.get('video');
    video.onplaying();
    video.currentTime = 3;
    video.ontimeupdate();
    video.onerror();
    tv.flush(1200);
    assert.deepEqual(tv.htmlPlayed, [url, url]);
    video.onplaying();
    video.currentTime = 6;
    video.ontimeupdate();
    video.onerror();
    tv.flush(20000);
    assert.deepEqual(tv.htmlPlayed, [url, url], 'a second outage does not loop');
    assert.equal(tv.remote.getState().playing, false);
});


test('bundled NOVA list is selectable locally and disabling it is saved', () => {
    const tv = boot(null, {cachedIds: ['First']});
    tv.ctx.fetchList('builtin:nova', true);
    assert.equal(tv.nodes.get('#list').children[0].children.at(-1).nodeValue, 'Nova · NOVA TV');
    assert.equal(tv.requests.length, 0);
    tv.ctx.novaEnabled = false;
    tv.ctx.fetchList('builtin:nova', true);
    assert.equal(tv.requests.length, 0);
});


test('Yatse can choose NOVA regardless of the current list, but not when disabled', () => {
    const tv = boot(null, {cachedIds: ['First']});
    tv.remote.onCmd({action: 'tune', source: 'nova', key: 'Nova'});
    assert.deepEqual(tv.opened, ['https://stream.invalid/Nova.m3u8']);
    assert.equal(tv.remote.getState().channelSource, 'nova');
    tv.ctx.novaEnabled = false;
    tv.remote.onCmd({action: 'tune', source: 'nova', key: 'Nova'});
    assert.equal(tv.opened.length, 1);
});


test('NOVA selection handed off from another TV page respects the saved switch', () => {
    const selected = {remoteTune: {key: 'Nova', source: 'nova'}};
    const enabled = boot(null, {cachedIds: ['First'], saved: selected});
    assert.equal(enabled.opened.at(-1), 'https://stream.invalid/Nova.m3u8');
    const disabled = boot(null, {cachedIds: ['First'], saved: {'iptv.nova.disabled': true}});
    disabled.remote.onCmd({action: 'tune', key: 'Nova', source: 'nova'});
    assert.deepEqual(disabled.opened, []);
    assert.match(disabled.nodes.get('#notice').textContent, /vypnutý/);
});


test('Yatse switches from NOVA to the requested normal playlist even for the same station ID', () => {
    const tv = boot(null, {cachedIds: ['First', 'Nova']});
    tv.ctx.novaPlaylist = playlist({id: 'Nova', logo: 'https://other.invalid/nova.png'});
    tv.remote.onCmd({action: 'tune', source: 'nova', key: 'Nova'});
    assert.equal(tv.remote.getState().channelSource, 'nova');
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Nova'});
    assert.equal(tv.remote.getState().channelSource, '');
    assert.deepEqual(tv.opened, ['https://stream.invalid/Nova.m3u8', 'https://stream.invalid/Nova.m3u8']);
    assert.equal(tv.requests.length, 0);
});

test('a deferred Yatse station selection cancels an older playlist request', () => {
    for (const source of [undefined, 'lan']) {
        const custom = 'https://custom.invalid/stations.m3u';
        const lan = 'http://epg.invalid/ces.m3u';
        const initial = source ? custom : lan;
        const deferred = source ? lan : custom;
        const tv = boot('First', {cachedIds: ['First'], cacheUrl: initial, saved: {source: initial}});
        tv.prepared[0].ready();
        tv.ctx.fetchList(deferred, true);
        tv.respond('Target');
        tv.ctx.fetchList('https://older.invalid/playlist.m3u', true);
        const pending = tv.requests.at(-1), late = pending.onload;
        tv.remote.onCmd({action: 'tune', key: 'Target', source});
        assert.equal(pending.aborted, true);
        assert.equal(tv.opened.at(-1), 'https://stream.invalid/Target.m3u8');
        tv.prepared[1].ready();
        pending.status = 200;
        pending.responseText = playlist('Obsolete');
        late();
        tv.press(413);
        assert.equal(tv.ctx.current().key, 'Target');
        assert.equal(tv.ctx.source, deferred);
        assert.equal(tv.stored.source, deferred);
    }
});

test('a late background playlist cannot undo a newer NOVA selection', () => {
    const tv = boot(null);
    const pending = tv.requests[0];
    const lateReply = pending.onload;
    tv.remote.onCmd({action: 'tune', source: 'nova', key: 'Nova'});
    assert.equal(tv.remote.getState().channelSource, 'nova');
    pending.status = 200;
    pending.responseText = playlist('Old');
    lateReply();
    tv.press(413);
    assert.equal(tv.ctx.current().key, 'nova:Nova');
    assert.equal(Array.from(tv.ctx.all, row => row.key).includes('Old'), false);
    assert.equal(pending.aborted, true);
});

test('normal station without a cached list is fetched after leaving NOVA', () => {
    const tv = boot(null);
    tv.remote.onCmd({action: 'tune', source: 'nova', key: 'Nova'});
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Other'});
    assert.equal(tv.requests.at(-1).url, 'http://epg.invalid/ces.m3u');
    tv.respond('Other');
    assert.equal(tv.opened.at(-1), 'https://stream.invalid/Other.m3u8');
    assert.equal(tv.remote.getState().channelSource, '');
});

test('IPTV saves the exit position after a pending Start succeeds', () => {
    for (const ok of [true, false]) {
        const now = Date.now() / 1000;
        const tv = boot('First', {cachedIds: ['First'], saved: {iptvScrobble:true}, programs: () => [[now - 600, now + 1200, 'Series', 'S00E01']]});
        tv.prepared[0].ready();
        const calls = [];
        let finishStart;
        Object.assign(tv.ctx.trakt, {
            isSignedIn: () => true,
            parseTitle: () => ({title: 'Series', season: 0, episode: 1, isSeries: true}),
            hasEpisode: () => true,
            resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
            scrobble(action, _media, pct, done) { calls.push({action, pct}); if (action === 'start') finishStart = done; },
        });
        tv.ctx.tickIptvScrobble();
        tv.ctx.iptvScrobble.startedAt -= 601000;
        tv.ctx.tickIptvScrobble();
        tv.ctx.stop();
        assert.deepEqual(calls.map(call => call.action), ['start']);
        tv.flush(60000);
        finishStart(ok);
        assert.deepEqual(calls.map(call => call.action), ok ? ['start', 'pause'] : ['start']);
        if (ok) assert.equal(calls[1].pct, calls[0].pct);
        assert.equal(tv.ctx.iptvScrobble, null);
    }
});

test('selecting the bundled NOVA list keeps the current station until Stop', () => {
    const tv = boot('First', {cachedIds: ['First']});
    tv.prepared[0].ready();
    tv.ctx.fetchList('builtin:nova', true);
    assert.notEqual(tv.remote.getState().channelSource, 'nova');
    assert.equal(tv.ctx.current().key, 'First');
    tv.ctx.stop();
    assert.equal(tv.ctx.current().key, 'nova:Nova');
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
});

test('a newer station selection cancels a pending NOVA group choice', () => {
    const tv = boot('First', {cachedIds: ['First', 'Second']});
    tv.prepared[0].ready();
    tv.ctx.fetchList('builtin:nova', true);
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'Second'});
    tv.prepared[1].ready();
    tv.press(413);
    assert.equal(tv.ctx.current().key, 'Second');
    assert.equal(tv.ctx.groups[tv.ctx.group], 'Vše');
});

test('disabling NOVA during playback preserves station identity until Stop without reloading', () => {
    const tv = boot(null, {cachedIds: ['First']});
    tv.remote.onCmd({action: 'tune', source: 'nova', key: 'Nova'});
    tv.prepared[0].ready();
    tv.ctx.sources();
    tv.nodes.get('#dialog').children.find(el => el.textContent.startsWith('NOVA TV seznam:')).onclick();
    assert.equal(tv.requests.length, 0);
    assert.equal(tv.remote.getState().channelSource, 'nova');
    assert.equal(tv.ctx.current().key, 'nova:Nova');
    tv.press(413);
    assert.equal(tv.ctx.current().key, 'First');
    assert.equal(tv.stored['iptv.nova.disabled'], true);
});

test('returning from PLAY.ER resumes the exact live station after the selected playlist loads', () => {
    const source = 'https://custom.invalid/stations.m3u';
    for (const cachedIds of [undefined, ['Other']]) {
        const tv = boot(null, {hash: '#live', cachedIds, cacheUrl: source,
            saved: {source, tvBookmark: {key: 'News2', group: 'Zprávy'}}});
        assert.deepEqual(tv.opened, []);
        assert.equal(tv.requests[0].url, source);
        tv.respond({id: 'News1', group: 'News'}, {id: 'News2', group: 'News'});
        assert.deepEqual(tv.opened, ['https://stream.invalid/News2.m3u8']);
        assert.equal(tv.ctx.groups[tv.ctx.group], 'Zprávy');
        tv.prepared[0].ready();
        assert.equal(tv.remote.getState().channelKey, 'News2');
    }
});

test('a delayed IPTV playlist does not resume a missing station, a list-only return, or a cancelled return', () => {
    for (const reason of ['missing', 'list', 'stop', 'browse', 'leave', 'local tune', 'Yatse tune']) {
        const tv = boot(null, {hash: reason === 'list' ? '#list' : '#live',
            saved: {tvBookmark: {key: 'Previous', group: 'Vše'}}});
        if (reason === 'stop') tv.press(413);
        if (reason === 'browse') tv.press(40);
        if (reason === 'leave') tv.pageHide();
        if (reason === 'local tune') tv.press(13);
        if (reason === 'Yatse tune') tv.remote.onCmd({action: 'tune', source: 'lan', key: 'New'});
        tv.respond(reason === 'missing' ? 'Unrelated' : 'Previous', 'New');
        const expected = {'local tune': 'First', 'Yatse tune': 'New'}[reason];
        assert.deepEqual(tv.opened, expected ? ['https://stream.invalid/' + expected + '.m3u8'] : [], reason);
    }
});

test('IPTV retries the selected playlist after showing a fallback on startup', () => {
    const source = 'https://custom.invalid/stations.m3u';
    const tv = boot(null, {cachedIds: ['Cached from another source'], saved: {source}});
    assert.equal(tv.requests[0].url, source);
    tv.requests[0].onerror();
    assert.equal(tv.ctx.current().key, 'First');
    tv.flush(299999);
    tv.refreshGuide();
    assert.equal(tv.requests.length, 1);
    tv.flush(1);
    tv.refreshGuide();
    assert.equal(tv.requests.length, 2);
    assert.equal(tv.requests[1].url, source);
    tv.respond('Restored');
    assert.equal(tv.ctx.current().key, 'Restored');
    tv.refreshGuide();
    assert.equal(tv.requests.length, 2);
});

test('IPTV boots with its built-in playlist if the TV cannot create a network request', () => {
    const tv = boot(null, {failFirstRequest: true});
    assert.equal(tv.ctx.current().key, 'First');
    assert.match(tv.nodes.get('#notice').textContent, /Playlist se nepodařilo načíst/);
    tv.press(13);
    tv.prepared[0].ready();
    assert.equal(tv.remote.getState().playing, true);
    tv.ctx.fetchList('http://epg.invalid/ces.m3u', true);
    tv.respond('Recovered');
    tv.press(413);
    assert.equal(tv.ctx.current().key, 'Recovered');
});

test('a silent IPTV playlist request times out and a late response cannot replace the retry', () => {
    const tv = boot(null);
    const stalled = tv.requests[0], late = stalled.onload;
    tv.flush(21000);
    assert.equal(stalled.aborted, true);
    assert.equal(tv.ctx.current().key, 'First');
    tv.ctx.fetchList(stalled.url, true);
    tv.respond('Recovered');
    stalled.status = 200;
    stalled.responseText = playlist('Stale');
    late();
    assert.equal(tv.ctx.current().key, 'Recovered');
});

test('an empty recent IPTV cache does not suppress retry after a failed refresh', () => {
    const tv = boot(null, {cachedIds: []});
    tv.requests[0].onerror();
    tv.flush(300000);
    tv.refreshGuide();
    assert.equal(tv.requests.length, 2);
    assert.equal(tv.requests[1].url, tv.requests[0].url);
});

test('manual refresh loads the saved IPTV source while a fallback is displayed', () => {
    const source = 'https://custom.invalid/stations.m3u';
    const tv = boot(null, {saved: {source}});
    tv.requests[0].onerror();
    assert.equal(tv.ctx.current().key, 'First');
    tv.ctx.sources();
    tv.nodes.get('#dialog').children.find(el => el.textContent === 'Obnovit playlist a program').onclick();
    assert.equal(tv.requests.at(-1).url, source);
});

test('IPTV categories reflect a refreshed playlist and favourites still update immediately', () => {
    const tv = boot(null, {cachedIds: [
        {id: 'First', group: 'News'}, {id: 'Second', group: 'News'}, {id: 'Third', group: 'Sports'},
    ]});
    tv.ctx.select(tv.ctx.groups.indexOf('Zprávy'), 'Second');
    tv.ctx.toggle();
    tv.ctx.fetchList('http://epg.invalid/ces.m3u', true);
    tv.respond({id: 'Second', group: 'News'}, {id: 'New', group: 'News'},
        {id: 'Third', group: 'Sports'}, {id: 'Custom', group: 'constructor'});
    assert.equal(tv.ctx.current().key, 'Second');
    assert.equal(tv.nodes.get('#count').textContent, '1 / 2');
    tv.ctx.select(tv.ctx.groups.indexOf('constructor'));
    assert.equal(tv.ctx.current().key, 'Custom');
    tv.ctx.select(1);
    assert.equal(tv.ctx.current().key, 'Second');
    tv.ctx.toggle();
    assert.equal(tv.nodes.get('#count').textContent, '0 / 0');
});

test('the guide updates the live programme and time marker without replacing programme cells', () => {
    const now = Date.now() / 1000;
    const tv = boot(null, {cachedIds: ['First'], programs: () => [
        [now - 120, now + 10, 'Before'], [now + 10, now + 600, 'After'],
    ]});
    tv.remote.onCmd({action: 'key', code: 406});
    const section = id => tv.nodes.get('#epg').children.find(el => el.id === id);
    const track = section('epgRows').children[0].children[1];
    const cells = track.children.filter(el => el.className.startsWith('epgProg'));
    const marker = track.children.find(el => el.className === 'epgNowDot');
    const detail = section('epgDetail');
    const [logo, station, programme, summary] = detail.children;
    const [liveText, bar] = summary.children;
    const firstWidth = bar.children[0].style.width;
    const firstLeft = marker.style.left;
    assert.match(cells[0].className, /\blive\b/);
    tv.flush(5000);
    tv.refreshGuide();
    assert.ok(parseFloat(bar.children[0].style.width) > parseFloat(firstWidth));
    assert.equal(liveText.nodeValue, 'PRÁVĚ BĚŽÍ');
    tv.flush(30000);
    tv.refreshGuide();
    assert.equal(section('epgRows').children[0].children[1], track);
    assert.doesNotMatch(cells[0].className, /\blive\b/);
    assert.match(cells[1].className, /\blive\b/);
    assert.ok(parseFloat(marker.style.left) > parseFloat(firstLeft));
    assert.equal(bar.style.display, 'none', 'a selected show that has ended no longer shows progress');
    assert.equal(liveText.nodeValue, 'Již odvysíláno');
    tv.press(39);
    assert.equal(programme.textContent, 'After');
    assert.equal(bar.style.display, '');
    tv.press(405);
    assert.match(station.children[0].nodeValue, /★/);
    assert.equal(section('epgDetail'), detail);
    [logo, station, programme, summary].forEach((element, index) => assert.equal(detail.children[index], element));
});

test('IPTV programme windows reuse sorted data and preserve overlapping custom listings', () => {
    let reads = 0;
    const longGuide = Array.from({length: 1000}, (_, i) => [i * 1800, (i + 1) * 1800, String(i)]);
    let data = new Proxy(longGuide, {get(target, key) {
        if (/^\d+$/.test(String(key))) reads++;
        return target[key];
    }});
    const tv = boot(null, {cachedIds: ['First'], programs: () => data});
    const windowTitles = (start, end) => Array.from(tv.ctx.epgProgsInWin(tv.ctx.current(), start, end), p => p[2]);
    assert.deepEqual(windowTitles(1500, 3600), ['0', '1']);
    reads = 0;
    assert.deepEqual(windowTitles(900000, 905400), ['500', '501', '502']);
    assert.ok(reads < 40, 'moving to another window does not scan the full station schedule');

    data = [[0, 9000, 'Overlapping'], [1800, 3600, 'Earlier'], [3600, 5400, 'Visible']];
    assert.deepEqual(windowTitles(3600, 5400), ['Overlapping', 'Visible']);
});

test('IPTV live status reads only the first matching programmes and handles a gap', () => {
    const now = Date.now() / 1000;
    const entries = Array.from({length: 1000}, (_, i) =>
        [now + (i - 500) * 120, now + (i - 500) * 120 + 60, 'Programme ' + i]);
    let reads = 0;
    const data = new Proxy(entries, {get(target, key) {
        if (/^\d+$/.test(String(key))) reads++;
        return target[key];
    }});
    const tv = boot('First', {cachedIds: ['First'], programs: () => data});
    tv.prepared[0].ready();
    reads = 0;
    assert.equal(tv.remote.getState().title, 'Programme 500');
    assert.equal(tv.ctx.liveData().next[2], 'Programme 501');
    assert.ok(reads < 50, 'reporting TV state does not copy the remaining weekly schedule');
    tv.flush(90000);
    assert.equal(tv.remote.getState().title, 'First');
    assert.equal(tv.ctx.liveData().current, null);
    assert.equal(tv.ctx.liveData().next[2], 'Programme 501');
});

test('a custom playlist reports its own source even when a station ID could match the server', () => {
    const source = 'https://custom.invalid/stations.m3u';
    const tv = boot('Shared.cz', {cachedIds: [{id: 'Shared.cz', group: 'Sports'}], cacheUrl: source, saved: {source}});
    tv.prepared[0].ready();
    const state = tv.remote.getState();
    assert.equal(state.channelKey, 'Shared.cz');
    assert.equal(state.channelSource, 'external');
    assert.equal(state.channelArtGroup, 'Sports');
});

test('Yatse waits for the LAN stream when the offline fallback has the same station ID', () => {
    const tv = boot('First');
    tv.prepared[0].ready();
    assert.equal(tv.remote.getState().channelSource, 'external');
    const pending = tv.requests[0];
    tv.remote.onCmd({action: 'tune', source: 'lan', key: 'First'});
    assert.deepEqual(tv.opened, ['https://stream.invalid/First.m3u8']);
    assert.equal(pending.aborted, undefined);
    assert.equal(tv.requests.length, 1);
    pending.status = 200;
    pending.responseText = playlist('First').replace('stream.invalid', 'lan-stream.invalid');
    pending.onload();
    assert.equal(tv.opened.at(-1), 'https://lan-stream.invalid/First.m3u8');
    assert.equal(tv.remote.getState().channelSource, '');
});

test('tuning from the guide keeps the selected station while a playlist refresh waits', () => {
    for (const action of ['play', 'station', 'menu']) {
        const tv = boot(null, {cachedIds: ['First', 'Target'], age: 7 * 3600000});
        tv.press(406);
        tv.press(40);
        tv.respond('Other', 'New');
        if (action === 'play') tv.press(415);
        else if (action === 'station') {
            const grid = tv.nodes.get('#epg').children.find(el => el.id === 'epgRows');
            grid.children[1].children[0].onclick();
        } else {
            tv.press(13);
            const button = tv.nodes.get('#epgAct').children.find(el => el.textContent.includes('Přepnout na stanici'));
            button.onclick();
        }
        assert.deepEqual(tv.opened, ['https://stream.invalid/Target.m3u8'], action);
        tv.press(413);
        assert.equal(tv.ctx.current().key, 'Other', 'Stop applies the downloaded playlist');
    }
});

test('numeric tuning selects the exact playlist row when two streams share a station ID', () => {
    const tv = boot(null, {cachedIds: ['First']});
    tv.ctx.apply(tv.ctx.parse(`#EXTM3U
#EXTINF:-1 tvg-id="Shared.cz" group-title="General",First stream
https://stream.invalid/first.m3u8
#EXTINF:-1 tvg-id="Shared.cz" group-title="General",Second stream
https://stream.invalid/second.m3u8
`), 'http://epg.invalid/ces.m3u');
    tv.ctx.select(2);
    tv.press(50);
    tv.flush(1050);
    assert.deepEqual(tv.opened, ['https://stream.invalid/second.m3u8']);
    assert.equal(tv.remote.getState().channel, 'Second stream');
});

test('a playlist refresh does not change the station number being entered', () => {
    for (const digit of [50, 57]) {
        const tv = boot(null, {cachedIds: ['First', 'Target'], age: 7 * 3600000});
        tv.press(digit);
        tv.respond('Other', 'Different');
        assert.equal(tv.ctx.current().key, 'First');
        tv.flush(1050);
        assert.deepEqual(tv.opened, digit === 50 ? ['https://stream.invalid/Target.m3u8'] : []);
        if (digit === 50) tv.press(413);
        assert.equal(tv.ctx.current().key, 'Other');
    }
});
