'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function fixture({playing = true, rejectGuide = () => false} = {}) {
    let now = Date.UTC(2026, 0, 1), timerId = 0;
    const requests = [], timers = new Map(), writes = [], serializations = [];
    const initial = {Old: [[now / 1000 - 60, now / 1000 + 3600, 'Old guide']]};
    const storage = new Map([['epg', JSON.stringify(initial)], ['checked', JSON.stringify(now - 60000)],
        ['epgUrl', JSON.stringify('http://epg.invalid/epg.json')], ['epgAliases', '{}']]);
    const localStorage = {
        getItem: key => storage.has(key) ? storage.get(key) : null,
        setItem(key, value) {
            writes.push(key);
            if (key === 'epg' && rejectGuide(JSON.parse(value))) throw Error('quota');
            storage.set(key, value);
        },
        removeItem: key => storage.delete(key),
    };
    function Xhr() {
        this.open = (_method, url) => { this.url = url; this.readyState = 1; };
        this.send = () => requests.push(this);
        this.abort = () => { this.aborted = true; };
    }
    const ctx = vm.createContext({
        Date: class extends Date { static now() { return now; } },
        JSON: {parse: JSON.parse, stringify(value) { if (value && value.A) serializations.push(value); return JSON.stringify(value); }},
        localStorage, seed: initial, mapping: {A: 'A', B: 'B', C: 'C'},
        LAN_EPG_BASE: 'http://epg.invalid', source: 'http://epg.invalid/ces.m3u', playing,
        XMLHttpRequest: Xhr,
        setTimeout(fn, delay) { timers.set(++timerId, {fn, at: now + delay}); return timerId; },
        clearTimeout(id) { timers.delete(id); },
    });
    vm.runInContext(fs.readFileSync(require.resolve('../guide.js'), 'utf8'), ctx);
    return {ctx, storage, requests, writes, serializations, initial, now: () => now,
        respond(body, {status = 200, request = requests.at(-1), xml = false} = {}) {
            request.status = status;
            request.readyState = 4;
            if (xml) request.response = new Uint8Array(Buffer.from(body)).buffer;
            else request.responseText = typeof body === 'string' ? body : JSON.stringify(body);
            request.onload();
        },
        advance(ms) {
            now += ms;
            for (const [id, timer] of [...timers].sort(([, a], [, b]) => a.at - b.at))
                if (timer.at <= now && timers.delete(id)) timer.fn();
        }};
}

function guideAt(now, title = 'Current') {
    return Object.fromEntries(['A', 'B', 'C'].map(id => [id, [[now / 1000 - 60, now / 1000 + 3600, title + id]]]));
}

test('EPG is available immediately but large storage writes wait until IPTV stops', () => {
    const fx = fixture(), receivedAt = fx.now();
    fx.ctx.updateGuide(true);
    fx.respond(guideAt(receivedAt));
    assert.equal(fx.ctx.epgPrograms({epg: 'A', id: 'A', key: 'A', name: 'A'})[0][2], 'CurrentA');
    assert.deepEqual(JSON.parse(fx.storage.get('epg')), fx.initial);
    assert.equal(fx.serializations.length, 0);
    assert.equal(fx.writes.includes('checked'), false);
    fx.ctx.playing = false;
    fx.ctx.scheduleGuideSave();
    fx.advance(1000);
    assert.deepEqual(JSON.parse(fx.storage.get('epg')), fx.initial);
    fx.ctx.playing = true;
    fx.advance(1000);
    assert.deepEqual(JSON.parse(fx.storage.get('epg')), fx.initial, 'resumed playback cancels the deferred write');
    fx.ctx.playing = false;
    fx.ctx.scheduleGuideSave();
    fx.ctx.scheduleGuideSave();
    fx.advance(2000);
    assert.deepEqual(JSON.parse(fx.storage.get('epg')), guideAt(receivedAt));
    assert.equal(fx.writes.filter(key => key === 'epg').length, 1);
    assert.equal(JSON.parse(fx.storage.get('checked')), receivedAt);
    assert.equal(JSON.parse(fx.storage.get('epgUrl')), 'http://epg.invalid/epg.json');
});

test('EPG refresh while stopped retains immediate persistence and quota fallback', () => {
    const fx = fixture({playing: false, rejectGuide: data => Object.values(data).some(rows => rows.length > 1)});
    const data = guideAt(fx.now());
    for (const id of Object.keys(data)) data[id].push([fx.now() / 1000 + 30000, fx.now() / 1000 + 33000, 'Later']);
    fx.ctx.updateGuide(true);
    fx.respond(data);
    assert.ok(fx.writes.filter(key => key === 'epg').length > 1);
    assert.equal(JSON.parse(fx.storage.get('epg')).A.length, 1);
    assert.equal(fx.ctx.guide.A.length, 2, 'RAM retains the full guide when storage must be trimmed');
    assert.equal(JSON.parse(fx.storage.get('checked')), fx.now());
});

test('newer EPG data replaces pending data and suppresses an unnecessary refresh', () => {
    const fx = fixture();
    fx.ctx.updateGuide(true);
    fx.respond(guideAt(fx.now(), 'First'));
    fx.advance(60000);
    fx.ctx.updateGuide(true);
    const secondAt = fx.now();
    fx.respond(guideAt(secondAt, 'Second'));
    fx.ctx.retryAfter = 0;
    fx.ctx.updateGuide(false);
    assert.equal(fx.requests.length, 2, 'the newer in-memory guide is still fresh');
    fx.ctx.playing = false;
    fx.ctx.scheduleGuideSave();
    fx.advance(2000);
    assert.equal(JSON.parse(fx.storage.get('epg')).A[0][2], 'SecondA');
    assert.equal(JSON.parse(fx.storage.get('checked')), secondAt);
});

test('invalid JSON and empty XML move on to the next EPG source', () => {
    const fx = fixture({playing: false});
    fx.ctx.updateGuide(true);
    const late = fx.requests[0].onload;
    fx.respond('{invalid');
    assert.equal(fx.requests.length, 2);
    late();
    assert.equal(fx.requests.length, 2, 'an old callback cannot replace the current source');
    fx.respond('<tv></tv>', {xml: true});
    assert.equal(fx.requests.length, 3);
    const xml = '<tv>' + ['A', 'B', 'C'].map(id =>
        `<programme channel="${id}" start="20260101000000 +0000" stop="20260101010000 +0000"><title>${id} programme</title></programme>`).join('') + '</tv>';
    fx.respond(xml, {xml: true});
    assert.equal(fx.ctx.epgPrograms({epg: 'A', id: 'A', key: 'A', name: 'A'})[0][2], 'A programme');
    assert.equal(fx.ctx.busy, false);
});

test('a newer stopped refresh cannot be overwritten by a scheduled older save', () => {
    const fx = fixture();
    fx.ctx.updateGuide(true);
    fx.respond(guideAt(fx.now(), 'First'));
    fx.ctx.playing = false;
    fx.ctx.scheduleGuideSave();
    fx.advance(1000);
    fx.ctx.updateGuide(true);
    const secondAt = fx.now();
    fx.respond(guideAt(secondAt, 'Second'));
    fx.advance(2000);
    assert.equal(JSON.parse(fx.storage.get('epg')).A[0][2], 'SecondA');
    assert.equal(fx.writes.filter(key => key === 'epg').length, 1);
    assert.equal(JSON.parse(fx.storage.get('checked')), secondAt);
});

test('a configured custom EPG is tried first and falls back to the LAN source', () => {
    const fx = fixture({playing: false});
    fx.storage.set('epgCustom', JSON.stringify('https://custom.invalid/guide.json'));
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests[0].url, 'https://custom.invalid/guide.json');
    fx.respond('{invalid');
    assert.equal(fx.requests[1].url, 'http://epg.invalid/epg.json');
    fx.respond(guideAt(fx.now(), 'LAN'));
    assert.equal(fx.ctx.guide.A[0][2], 'LANA');
    assert.equal(JSON.parse(fx.storage.get('epgUrl')), 'http://epg.invalid/epg.json');
});

test('XML guide loaded during IPTV is available before deferred persistence', () => {
    const fx = fixture();
    fx.ctx.updateGuide(true);
    fx.respond('{invalid');
    const xml = '<tv>' + ['A', 'B', 'C'].map(id =>
        `<programme channel="${id}" start="20260101000000 +0000" stop="20260101010000 +0000"><title>${id} XML</title></programme>`).join('') + '</tv>';
    fx.respond(xml, {xml: true});
    assert.equal(fx.ctx.guide.A[0][2], 'A XML');
    assert.deepEqual(JSON.parse(fx.storage.get('epg')), fx.initial);
    assert.equal(fx.serializations.length, 0);
    fx.ctx.playing = false;
    fx.ctx.scheduleGuideSave();
    fx.advance(2000);
    assert.equal(JSON.parse(fx.storage.get('epg')).A[0][2], 'A XML');
    assert.equal(JSON.parse(fx.storage.get('epgUrl')), fx.requests[1].url);
});

test('when every EPG source fails the prior guide remains and retry is possible', () => {
    const fx = fixture({playing: false});
    fx.ctx.updateGuide(true);
    fx.respond('', {status: 503});
    fx.respond('<tv></tv>', {xml: true});
    fx.respond('<tv></tv>', {xml: true});
    assert.equal(fx.ctx.busy, false);
    assert.match(fx.ctx.epgStatus, /EPG nedostupné/);
    assert.deepEqual(JSON.parse(fx.storage.get('epg')), fx.initial);
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests.length, 4);
});
