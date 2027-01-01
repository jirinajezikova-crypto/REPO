'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function fixture({playing = true, rejectGuide = () => false, failFirstRequest = false} = {}) {
    let now = Date.UTC(2026, 0, 1), timerId = 0;
    const requests = [], timers = new Map(), writes = [], serializations = [], parses = [];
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
        if (failFirstRequest) {
            failFirstRequest = false;
            throw Error('network unavailable');
        }
        this.open = (_method, url) => { this.url = url; this.readyState = 1; };
        this.getResponseHeader = name => this.headers?.[name] ?? null;
        this.send = () => requests.push(this);
        this.abort = () => { this.aborted = true; };
    }
    const ctx = vm.createContext({
        Date: class extends Date { static now() { return now; } },
        JSON: {parse(value) { parses.push(String(value).length); return JSON.parse(value); },
            stringify(value) { if (value && value.A) serializations.push(value); return JSON.stringify(value); }},
        localStorage, seed: initial, mapping: {A: 'A', B: 'B', C: 'C'},
        LAN_EPG_BASE: 'http://epg.invalid', source: 'http://epg.invalid/ces.m3u', playing,
        XMLHttpRequest: Xhr,
        setTimeout(fn, delay) { timers.set(++timerId, {fn, at: now + delay}); return timerId; },
        clearTimeout(id) { timers.delete(id); },
    });
    vm.runInContext(fs.readFileSync(require.resolve('../guide.js'), 'utf8'), ctx);
    return {ctx, storage, requests, writes, serializations, parses, initial, now: () => now,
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

function largeGuide(now) {
    const row = title => [[now / 1000 - 60, now / 1000 + 3600, title]];
    const special = 'Žluťoučký \\" {[,]} \\u0041 ' + 'x'.repeat(24000);
    const part = (key, value) => JSON.stringify(key) + ':' + JSON.stringify(value);
    return '{' + [part('A', row('old')), part('__proto__', row(special)), part('A', row(special + ' replacement')),
        part('B', row(special)), part('C', row(special))].join(',') + '}';
}

function drainGuide(fx) {
    for (let i = 0; fx.ctx.busy && i < 100; i++) fx.advance(10);
    assert.equal(fx.ctx.busy, false, 'guide parsing completed');
}

test('large EPG JSON yields between pieces and publishes the complete original object', () => {
    const fx = fixture(), text = largeGuide(fx.now()), expected = JSON.parse(text);
    fx.ctx.updateGuide(true);
    fx.respond(text);
    assert.equal(fx.ctx.busy, true);
    assert.equal(fx.ctx.guide.Old[0][2], 'Old guide', 'partial data is not published');
    drainGuide(fx);
    assert.deepEqual(JSON.parse(JSON.stringify(fx.ctx.guide)), expected);
    assert.ok(Math.max(...fx.parses) < text.length / 2, 'the entire large response is not parsed in one call');
    assert.equal(fx.serializations.length, 0, 'no guide is serialized during playback');
});

test('malformed large EPG falls back without publishing partial station data', () => {
    const fx = fixture(), good = largeGuide(fx.now());
    fx.ctx.updateGuide(true);
    fx.respond(good.slice(0, -1) + ',}');
    for (let i = 0; fx.requests.length < 2 && i < 100; i++) fx.advance(10);
    assert.equal(fx.requests.length, 2);
    assert.equal(fx.ctx.guide.Old[0][2], 'Old guide');
    const xml = '<tv>' + ['A', 'B', 'C'].map(id =>
        `<programme channel="${id}" start="20260101000000 +0000" stop="20260101010000 +0000"><title>${id}</title></programme>`).join('') + '</tv>';
    fx.respond(xml, {xml: true});
    assert.equal(fx.ctx.guide.A[0][2], 'A');
});

test('large JSON preserves an escape sequence split across processing chunks', () => {
    const fx = fixture(), prefix = '{"A":[[1,2,"';
    const text = prefix + 'x'.repeat(32768 - prefix.length) + '\\' + '"quoted"]],"B":[[1,2,"' +
        'y'.repeat(40000) + '"]],"C":[[1,2,"end"]]}';
    const expected = JSON.parse(text);
    fx.ctx.updateGuide(true);
    fx.respond(text);
    drainGuide(fx);
    assert.deepEqual(JSON.parse(JSON.stringify(fx.ctx.guide)), expected);
});

test('large JSON keeps numeric and prototype-like station names and nested values', () => {
    const fx = fixture(), data = Object.create(null), long = 'Řetězec, "quoted" \\ [ ] { } '.repeat(2600);
    data['12'] = [[1, 2, long, {flags: [true, null, false]}]];
    data['constructor'] = [[3, 4, long]];
    data['__proto__'] = [[5, 6, long]];
    data['A'] = [[7, 8, long]];
    const text = JSON.stringify(data);
    fx.ctx.updateGuide(true);
    fx.respond(text);
    drainGuide(fx);
    assert.deepEqual(JSON.parse(JSON.stringify(fx.ctx.guide)), JSON.parse(text));
    assert.equal(Object.hasOwn(fx.ctx.guide, '__proto__'), true);
});

test('large non-object JSON retains the original parsing behavior', () => {
    const fx = fixture(), data = [[1, 2, 'A'.repeat(24000)], [1, 2, 'B'.repeat(24000)], [1, 2, 'C'.repeat(24000)]];
    fx.ctx.updateGuide(true);
    fx.respond(JSON.stringify(data));
    assert.equal(fx.ctx.busy, false);
    assert.deepEqual(JSON.parse(JSON.stringify(fx.ctx.guide)), data);
});

test('large malformed JSON variants never replace the old guide', () => {
    const good = largeGuide(Date.UTC(2026, 0, 1));
    for (const text of [good.replace(':', '::'), good.replace('"B":', ',"B":'), good.slice(0, -1) + ']}']) {
        const fx = fixture();
        fx.ctx.updateGuide(true);
        fx.respond(text);
        for (let i = 0; fx.requests.length < 2 && i < 100; i++) fx.advance(10);
        assert.equal(fx.requests.length, 2);
        assert.equal(fx.ctx.guide.Old[0][2], 'Old guide');
    }
});

test('changing EPG source during large parsing supersedes the old response', () => {
    const fx = fixture();
    fx.ctx.updateGuide(true);
    fx.respond(largeGuide(fx.now()));
    assert.equal(fx.ctx.busy, true);
    fx.storage.set('epgCustom', JSON.stringify('https://custom.invalid/new.json'));
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests.length, 2);
    assert.equal(fx.requests[1].url, 'https://custom.invalid/new.json');
    fx.respond(guideAt(fx.now(), 'New'));
    fx.advance(1000);
    assert.equal(fx.ctx.guide.A[0][2], 'NewA');
    assert.equal(fx.ctx.busy, false);
});

test('forced source changes cancel in-flight requests and XML processing', () => {
    for (const stage of ['request', 'xml']) {
        const fx = fixture();
        fx.ctx.updateGuide(true);
        const first = fx.requests[0], late = first.onload;
        if (stage === 'xml') {
            fx.respond('{invalid');
            fx.respond('<tv><!--' + 'x'.repeat(40000) + '--></tv>', {xml: true});
        }
        fx.storage.set('epgCustom', JSON.stringify('https://custom.invalid/new.json'));
        fx.ctx.updateGuide(true);
        if (stage === 'request') assert.equal(first.aborted, true);
        const current = fx.requests.at(-1);
        assert.equal(current.url, 'https://custom.invalid/new.json');
        late();
        fx.respond(guideAt(fx.now(), 'New'), {request: current});
        fx.advance(1000);
        assert.equal(fx.ctx.guide.A[0][2], 'NewA');
        assert.equal(fx.ctx.busy, false);
    }
});

test('deferred EPG storage does not block switching away from IPTV', () => {
    const fx = fixture();
    fx.ctx.updateGuide(true);
    fx.respond(guideAt(fx.now()));
    fx.ctx.playing = false;
    fx.ctx.swapping = true;
    fx.ctx.scheduleGuideSave();
    fx.advance(2000);
    assert.deepEqual(JSON.parse(fx.storage.get('epg')), fx.initial);
    fx.ctx.swapping = false;
    fx.ctx.scheduleGuideSave();
    fx.advance(2000);
    assert.equal(JSON.parse(fx.storage.get('epg')).A[0][2], 'CurrentA');
});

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

test('unchanged LAN EPG reuses the active programme data without parsing or writing it again', () => {
    const fx = fixture();
    const url = 'http://epg.invalid/epg.json', version = 'a'.repeat(64);
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests[0].url, url, 'programmes from local storage do not have a RAM validator');
    fx.requests[0].headers = {'X-Guide-Version': version};
    fx.respond(guideAt(fx.now()));
    const data = fx.ctx.guide, index = fx.ctx.guideNorm;
    const bodyParses = () => fx.parses.filter(bytes => bytes > 100).length;
    const before = bodyParses();
    fx.advance(60000);
    fx.ctx.updateGuide(true);
    const request = fx.requests.at(-1);
    assert.equal(request.url, url + '?version=' + version);
    request.headers = {'X-Guide-Version': version};
    fx.respond('', {status: 204});
    assert.equal(fx.ctx.guide, data);
    assert.equal(fx.ctx.guideNorm, index);
    assert.equal(bodyParses(), before);
    assert.equal(fx.writes.includes('epg'), false);
    assert.match(fx.ctx.epgStatus, /jen RAM/);
    assert.equal(fx.ctx.guideRamChecked, fx.now());
    assert.equal(fx.requests.length, 2, 'no public fallback was needed');
    fx.ctx.playing = false;
    fx.ctx.scheduleGuideSave();
    fx.advance(2000);
    assert.equal(fx.writes.filter(key => key === 'epg').length, 1, 'save the guide once when idle');
});

test('a new guide source or a rollback server cannot reuse the old validator', () => {
    const fx = fixture({playing: false});
    const cz = 'http://epg.invalid/epg.json', sk = 'http://epg.invalid/epg-sk.json';
    const czVersion = 'a'.repeat(64), skVersion = 'b'.repeat(64);
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests[0].url, cz);
    fx.requests[0].headers = {'X-Guide-Version': czVersion};
    fx.respond(guideAt(fx.now(), 'Czech'));
    fx.ctx.source = 'http://epg.invalid/slk.m3u';
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests.at(-1).url, sk);
    fx.requests.at(-1).headers = {'X-Guide-Version': skVersion};
    fx.respond(guideAt(fx.now(), 'Slovak'));
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests.at(-1).url, sk + '?version=' + skVersion);
    fx.respond(guideAt(fx.now(), 'Legacy server'));
    assert.equal(fx.ctx.guide.A[0][2], 'Legacy serverA');
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests.at(-1).url, sk);
});

test('a cached guide that expires during validation tries another feed', () => {
    const fx = fixture({playing: false});
    const url = 'http://epg.invalid/epg.json', version = 'a'.repeat(64);
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests[0].url, url);
    fx.requests[0].headers = {'X-Guide-Version': version};
    const data = guideAt(fx.now());
    Object.values(data).forEach(rows => { rows[0][1] = fx.now() / 1000 + 1; });
    fx.respond(data);
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests.at(-1).url, url + '?version=' + version);
    fx.advance(2000);
    fx.requests.at(-1).headers = {'X-Guide-Version': version};
    fx.respond('', {status: 204});
    assert.match(fx.requests.at(-1).url, /epg-cz\.xml\.gz$/);
    assert.notEqual(fx.ctx.guideRamChecked, fx.now(), 'expired guide is not marked as fresh');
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

test('automatic EPG uses the LAN feed during IPTV and defers public fallback until it is idle', () => {
    const fx = fixture();
    fx.storage.set('checked', '0');
    fx.ctx.updateGuide(false);
    assert.equal(fx.requests[0].url, 'http://epg.invalid/epg.json');
    fx.respond('', {status: 503});
    assert.equal(fx.requests.length, 1);
    assert.equal(fx.ctx.busy, false);
    assert.equal(fx.ctx.retryAfter, 0, 'deferred work is not treated as a failed refresh');

    fx.ctx.updateGuide(true);
    fx.respond('', {status: 503});
    const explicit = fx.requests[2];
    assert.match(explicit.url, /epg-cz\.xml\.gz$/);
    fx.ctx.pauseExternalGuide();
    assert.equal(explicit.aborted, undefined, 'an explicit update is still allowed while watching');
});

test('EPG switches sources after a silent request and ignores its late reply', () => {
    const fx = fixture({playing: false});
    fx.storage.set('epgCustom', JSON.stringify('https://custom.invalid/guide.json'));
    fx.ctx.updateGuide(true);
    const stalled = fx.requests[0], late = stalled.onload;
    fx.advance(15999);
    assert.equal(fx.requests.length, 1);
    fx.advance(1);
    assert.equal(stalled.aborted, true);
    assert.equal(fx.requests[1].url, 'http://epg.invalid/epg.json');
    assert.equal(fx.ctx.guide.Old[0][2], 'Old guide');
    fx.respond(guideAt(fx.now(), 'Fresh'));
    stalled.status = 200;
    stalled.responseText = JSON.stringify(guideAt(fx.now(), 'Stale'));
    late();
    assert.equal(fx.ctx.guide.A[0][2], 'FreshA');
    assert.equal(fx.ctx.busy, false);
});

test('failure to create an EPG request does not leave the guide stuck loading', () => {
    const fx = fixture({playing: false, failFirstRequest: true});
    fx.storage.set('epgCustom', JSON.stringify('https://custom.invalid/guide.json'));
    fx.ctx.updateGuide(true);
    assert.equal(fx.requests[0].url, 'http://epg.invalid/epg.json');
    fx.respond(guideAt(fx.now()));
    assert.equal(fx.ctx.busy, false);
    assert.equal(fx.ctx.guide.A[0][2], 'CurrentA');
});
