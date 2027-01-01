'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const {screen} = require('./tube-harness');

function openCatalog({remoteEnabled = false, remoteMode = "auto", tracks = [], trackFails = false, lagAudio = false, traktMock = {}, series = [], captureWindowTimers = false, delaySeek = false, wakeMock = null, realWake = false, signedIn = false, hidden = false, initialLaunch = null, Image} = {}) {
    const nodes = new Map(), events = {}, requests = [], opened = [], audioSelections = [], subtitleSilence = [], transport = [], nativeSeeks = [], seekCallbacks = [], redirects = [];
    const stored = new Map();
    if (initialLaunch) stored.set('remoteLaunch', JSON.stringify(initialLaunch));
    const timers = new Map();
    let now = Date.now();
    let timerId = 0, remote, prepared, failed, nativeListener, nativeTime = 0, nativeDuration = 120000, durationSequence = [], currentAudio = tracks[0];
    let nativeState = 'PLAYING', stateFails = false, timeFails = false, durationFails = false;
    let readCurrentStreams = () => currentAudio ? [currentAudio] : [];
    let insideNativeCallback = false;
    const reentrantTransport = [];
    function recordNative(action) {
        if (insideNativeCallback) reentrantTransport.push(action);
    }
    function fireTimers(delay) {
        for (const [id, timer] of [...timers]) if (timer.delay === delay && timers.delete(id)) timer.fn();
    }
    function emitNative(fn, flush = true) {
        insideNativeCallback = true;
        try { fn(); } finally { insideNativeCallback = false; }
        if (flush) fireTimers(0);
    }
    function Xhr() {
        this.open = (_method, url) => { this.url = url; };
        this.send = () => requests.push(this);
        this.abort = () => { this.aborted = true; };
    }
    function element(tag) {
        return {
            tagName: tag, children: [], style: {}, textContent: '',
            appendChild(child) { this.children.push(child); this.lastChild = child; },
            focus() { document.activeElement = this; },
            click() { if (this.onclick) this.onclick(); },
            hasAttribute(name) { return this[name] !== undefined; },
            get innerHTML() { return this.markup || ''; },
            set innerHTML(value) { this.markup = value; this.children = []; this.lastChild = null; },
        };
    }
    nodes.set('video', Object.assign(element('video'), {
        play() { this.paused = false; }, pause() { this.paused = true; }, load() {}, removeAttribute(name) { delete this[name]; },
    }));
    nodes.set('#actions', element('div'));
    for (let i = 0; i < 6; i++) nodes.get('#actions').appendChild(element('button'));
    nodes.set('section', element('section'));
    for (let i = 0; i < 8; i++) nodes.get('section').appendChild(element(i ? 'button' : 'input'));
    const document = {
        hidden,
        querySelector(id) {
            if (!nodes.has(id)) nodes.set(id, element(id));
            return nodes.get(id);
        },
        body: element("body"),
        createElement: element,
        createTextNode: text => ({nodeType: 3, nodeValue: text}),
        addEventListener(name, fn) { events[name] = fn; },
        removeEventListener(name, fn) { if (events[name] === fn) delete events[name]; },
    };
    const films = Array.from({length: 10}, (_, i) => ({u: '/film/' + i, n: 'Film ' + (i + 1), y: '2025'}));
    const scope = vm.createContext({
        Date: class extends Date { static now() { return now; } },
        document, window: {libraryData: [films, series, [], []], addEventListener(name, fn) { events['window:' + name] = fn; },
            removeEventListener(name, fn) { if (events['window:' + name] === fn) delete events['window:' + name]; }, setTimeout(fn, delay) {
            if (captureWindowTimers) { timers.set(++timerId, {fn, delay}); return timerId; }
        }, setInterval() {}, webapis: {avplay: {
            open(url) { opened.push(url); }, setDisplayRect() {}, setListener(listener) { nativeListener = listener; },
            play() { recordNative('play'); transport.push('play'); },
            pause() { recordNative('pause'); transport.push('pause'); },
            stop() { recordNative('stop'); },
            close() { recordNative('close'); },
            seekTo(ms, done, fail) {
                recordNative('seek');
                nativeSeeks.push(ms);
                if (delaySeek) seekCallbacks.push({done, fail});
                else done();
            },
            getCurrentTime() { if (timeFails) throw Error('clock unavailable'); return nativeTime; },
            getDuration() { if (durationFails) throw Error('duration unavailable'); return durationSequence.length ? durationSequence.shift() : nativeDuration; },
            getState() { if (stateFails) throw Error('state unavailable'); return nativeState; },
            prepareAsync(done, fail) { prepared = done; failed = fail; },
            getCurrentStreamInfo() { return readCurrentStreams(); },
            getTotalTrackInfo() { return tracks; },
            setSilentSubtitle(silent) { subtitleSilence.push(silent); },
            setSelectTrack(type, index) {
                audioSelections.push([type, index]);
                if (trackFails) throw Error('Track selection not supported');
                if (type === 'AUDIO' && !lagAudio) currentAudio = tracks.find(track => track && track.type === type && track.index === index);
            },
        }}},
        XMLHttpRequest: Xhr, signedIn, Image,
        localStorage: {getItem: name => name === 'yatsePlayback' ? remoteMode : stored.get(name) || null,
            setItem: (key,value) => stored.set(key,value), removeItem: key => stored.delete(key)},
        location: {hash: initialLaunch ? '#remote=1' : '', replace: url => redirects.push(url)},
        ptLogin: {start() {}, stop() {}, key: () => false, visible: () => false},
        setTimeout(fn, delay) { timers.set(++timerId, {fn, delay}); return timerId; },
        clearTimeout(id) { timers.delete(id); }, setInterval() {}, clearInterval() {},
    });
    vm.runInContext(fs.readFileSync(require.resolve('../parser.js'), 'utf8'), scope);
    if (remoteEnabled) {
        scope.trakt = Object.assign({isSignedIn: () => false, hasKeys: () => false, parseTitle: () => ({}),
            hasEpisode: info => info.season != null && info.season !== '' && Number.isInteger(Number(info.season)) &&
                Number(info.season) >= 0 && Number.isInteger(Number(info.episode)) && Number(info.episode) > 0,
            startRemote(options) { remote = options; }, stopRemote() {}, stopDeviceAuth() {}, pushState() {}}, traktMock);
        scope.parseSearchResults = html => JSON.parse(html.slice(html.indexOf('\n') + 1));
        vm.runInContext(fs.readFileSync(require.resolve('../yatse.js'), 'utf8'), scope);
    }
    if (wakeMock) scope.tubeWake = wakeMock;
    if (realWake) {
        stored.set('tubeBridge', JSON.stringify({address: 'http://bridge.invalid:58081', code: 'fictional-code'}));
        vm.runInContext(fs.readFileSync(require.resolve('../tube-media.js'), 'utf8'), scope);
        vm.runInContext(fs.readFileSync(require.resolve('../tube-wake.js'), 'utf8'), scope);
    }
    vm.runInContext(fs.readFileSync(require.resolve('../legacy.js'), 'utf8'), scope);
    return {nodes, document, requests, opened, remote, stored, redirects, audioSelections, subtitleSilence, transport,
        nativeSeeks, reentrantTransport, prepared(flush) { emitNative(prepared, flush); },
        failPrepare() { emitNative(failed); }, nativeEnded() { emitNative(nativeListener.onstreamcompleted); },
        nativeErrorAt(ms) { nativeTime = ms; emitNative(nativeListener.onerror); },
        bufferingStart() { emitNative(() => nativeListener.onbufferingstart?.()); },
        bufferingComplete() { emitNative(() => nativeListener.onbufferingcomplete?.()); },
        nativeProgress(ms) { nativeTime = ms; emitNative(() => nativeListener.oncurrentplaytime?.(ms)); },
        preparedHandle() { return prepared; },
        timerHandle(delay) { return [...timers.values()].find(timer => timer.delay === delay)?.fn; },
        advanceClock(ms) { now += ms; },
        setDuration(ms) { nativeDuration = ms; },
        setTime(ms) { nativeTime = ms; },
        setNativeState(state) { nativeState = state; },
        failState(value) { stateFails = value; },
        failTime(value) { timeFails = value; },
        failDuration(value) { durationFails = value; },
        setCurrentStreams(reader) { readCurrentStreams = reader || (() => currentAudio ? [currentAudio] : []); },
        setDurationSequence(values) { durationSequence = values.slice(); },
        finishSeek(flush, failed = false) { emitNative(seekCallbacks.shift()[failed ? 'fail' : 'done'], flush); },
        fireTimers, key(code) { events.keydown({keyCode: code, preventDefault() {}}); },
        pageHide() { if (events['window:pagehide']) events['window:pagehide'](); },
        pageShow() { if (events['window:pageshow']) events['window:pageshow'](); },
        setHidden(value) { document.hidden = value; },
        foreground() { document.hidden = false; events.visibilitychange(); },
        hide() { document.hidden = true; events.visibilitychange(); }};
}

test('PLAY.ER reads pause and duration independently when AVPlay getters fail', () => {
    const tv = openCatalog({remoteEnabled:true});
    tv.remote.onCmd({action:'play_url', title:'Film', url:'https://example.test/film.mp4'});
    tv.setTime(30000);
    tv.prepared();
    assert.equal(tv.remote.getState().time, 30);
    tv.setNativeState('PAUSED');
    tv.setTime(32000);
    tv.failDuration(true);
    let state = tv.remote.getState();
    assert.equal(state.paused, true, 'an unavailable duration must not hide the player pause');
    assert.equal(state.duration, 120);
    assert.equal(state.time, 32);
    tv.failDuration(false);
    tv.failTime(true);
    tv.setDuration(180000);
    state = tv.remote.getState();
    assert.equal(state.paused, true, 'an unavailable clock must not hide the player pause');
    assert.equal(state.duration, 180, 'an unavailable clock must not hide the player duration');
    assert.equal(state.time, 32, 'retain the latest valid clock even when duration was unavailable');
    tv.failTime(false);
    tv.setTime(0);
    assert.equal(tv.remote.getState().time, 0, 'a valid zero is a real seek');
    tv.setTime(45000);
    assert.equal(tv.remote.getState().time, 45);
    tv.remote.onCmd({action:'play_url', title:'Jiný film', url:'https://example.test/other.mp4'});
    tv.failTime(true);
    assert.equal(tv.remote.getState().time, 0, 'a new stream does not inherit the previous position');
});

test('PLAY.ER keeps Yatse timeline stable when AVPlay temporarily loses duration', () => {
    const tv = openCatalog({remoteEnabled:true});
    tv.remote.onCmd({action:'play_url', title:'Film', url:'https://example.test/film.mp4'});
    tv.setTime(30000);
    tv.prepared();
    assert.equal(tv.remote.getState().duration, 120);
    tv.setDuration(0);
    tv.setTime(32000);
    const during = tv.remote.getState();
    assert.equal(during.playing, true);
    assert.equal(during.duration, 120);
    assert.equal(during.time, 32);
    tv.setDuration(180000);
    assert.equal(tv.remote.getState().duration, 180);
    tv.remote.onCmd({action:'play_url', title:'Jiný film', url:'https://example.test/other.mp4'});
    tv.setDuration(0);
    assert.equal(tv.remote.getState().duration, 0, 'a new stream must not inherit the previous length');
});

test('a new PLAY.ER title cannot publish the previous timeline while it prepares', () => {
    const reports = [];
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        pushState() { reports.push(tv.remote.getState()); },
    }});
    tv.remote.onCmd({action: 'play_url', title: 'First', url: 'https://example.test/first.mp4'});
    tv.setTime(45000);
    tv.setDuration(180000);
    tv.prepared();
    const old = tv.remote.getState();
    assert.deepEqual([old.time, old.duration], [45, 180]);

    // Both engines may still expose old metadata until preparation finishes.
    const video = tv.nodes.get('video');
    video.currentTime = 20;
    video.duration = 200;
    reports.length = 0;
    tv.remote.onCmd({action: 'play_url', title: 'Second', url: 'https://example.test/second.mp4'});
    const pending = tv.remote.getState();
    assert.equal(pending.title, 'Second');
    assert.notEqual(pending.playSession, old.playSession);
    assert.deepEqual([pending.time, pending.duration], [0, 0]);
    assert.deepEqual(reports.filter(report => report.playSession === pending.playSession)
        .map(report => [report.time, report.duration]), [[0, 0]]);

    tv.setTime(0);
    tv.setDuration(100000);
    tv.prepared();
    const prepared = tv.remote.getState();
    assert.equal(prepared.playSession, pending.playSession);
    assert.deepEqual([prepared.time, prepared.duration], [0, 100]);
});

test('PLAY.ER moves a stalled buffer to HTML without losing Yatse metadata or the requested position', () => {
    const reports = [];
    const tv = openCatalog({remoteEnabled: true, delaySeek: true, captureWindowTimers: true, traktMock: {
        pushState() { reports.push(tv.remote.getState()); },
    }});
    tv.remote.onCmd({action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'});
    tv.setTime(30000);
    tv.prepared();
    const {playSession} = tv.remote.getState();
    tv.bufferingStart();
    const deadline = tv.timerHandle(20000);
    assert.equal(typeof deadline, 'function', 'AVPlay can stall without delivering an error');
    tv.bufferingStart();
    assert.equal(tv.timerHandle(20000), deadline, 'repeated callbacks do not extend the deadline');
    tv.advanceClock(19000);
    tv.remote.onCmd({action: 'seek_sec', sec: 85, playSession});
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [85000]);
    tv.fireTimers(20000);
    const video = tv.nodes.get('video');
    assert.equal(video.src, 'https://example.test/film.mp4');
    const pending = tv.remote.getState();
    assert.deepEqual([pending.title, pending.playSession, pending.duration], ['Film', playSession, 120]);
    assert.ok(reports.every(state => state.playing && state.playSession === playSession && state.title === 'Film'));
    video.duration = 120;
    video.onplaying();
    tv.fireTimers(240);
    tv.finishSeek();
    assert.equal(video.currentTime, 85);
    assert.equal(tv.remote.getState().playSession, playSession);
    assert.deepEqual(tv.reentrantTransport, []);
});

test('PLAY.ER does not restart after buffering completes, the clock advances, Pause, or Stop', () => {
    const start = () => {
        const tv = openCatalog({remoteEnabled: true});
        tv.remote.onCmd({action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'});
        tv.setTime(30000);
        tv.prepared();
        tv.bufferingStart();
        assert.equal(typeof tv.timerHandle(20000), 'function');
        return tv;
    };
    for (const recover of [tv => tv.bufferingComplete(), tv => tv.nativeProgress(31000), tv => tv.setTime(31000)]) {
        const tv = start();
        recover(tv);
        tv.fireTimers(20000);
        assert.equal(tv.nodes.get('video').src, undefined);
        assert.equal(tv.remote.getState().playing, true);
    }
    const paused = start();
    const session = paused.remote.getState().playSession;
    const oldDeadline = paused.timerHandle(20000);
    paused.remote.onCmd({action: 'key', code: 19, playSession: session});
    paused.fireTimers(20000);
    assert.equal(paused.nodes.get('video').src, undefined);
    paused.remote.onCmd({action: 'key', code: 415, playSession: session});
    oldDeadline();
    assert.equal(paused.nodes.get('video').src, undefined);
    paused.fireTimers(20000);
    assert.equal(paused.nodes.get('video').src, 'https://example.test/film.mp4');

    const stopped = start();
    const stale = stopped.timerHandle(20000);
    stopped.key(413);
    stopped.remote.onCmd({action: 'play_url', title: 'Jiný film', url: 'https://example.test/other.mp4'});
    stopped.prepared();
    stale();
    assert.equal(stopped.nodes.get('video').src, undefined);
    assert.equal(stopped.remote.getState().title, 'Jiný film');
});

test('PLAY.ER preserves a seek to the beginning when AVPlay stalls on the old position', () => {
    const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true});
    tv.remote.onCmd({action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'});
    tv.setTime(30000);
    tv.prepared();
    tv.bufferingStart();
    tv.remote.onCmd({action: 'seek_sec', sec: 0, playSession: tv.remote.getState().playSession});
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [0]);
    tv.advanceClock(20000);
    tv.fireTimers(20000);
    const video = tv.nodes.get('video');
    video.currentTime = 0;
    video.duration = 120;
    video.onplaying();
    assert.equal(video.src, 'https://example.test/film.mp4');
    assert.equal(tv.remote.getState().time, 0);
});

test('PLAY.ER retries a stalled HTML video from the same position and ignores old player events', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'});
    tv.setTime(30000);
    tv.prepared();
    const {playSession} = tv.remote.getState();
    tv.nativeErrorAt(30000);
    const video = tv.nodes.get('video');
    let reloads = 0;
    video.load = () => { reloads++; video.currentTime = 0; };
    video.duration = 120;
    video.onplaying();
    video.currentTime = 36;
    const priorPlaying = video.onplaying, priorError = video.onerror;
    video.onwaiting?.();
    const firstDeadline = tv.timerHandle(20000);
    assert.equal(typeof firstDeadline, 'function');
    video.onstalled?.();
    assert.equal(tv.timerHandle(20000), firstDeadline);
    tv.fireTimers(20000);
    assert.equal(reloads, 1);
    assert.equal(video.src, 'https://example.test/film.mp4');
    assert.deepEqual([tv.remote.getState().playing, tv.remote.getState().playSession, tv.remote.getState().time],
        [true, playSession, 36]);
    priorError();
    priorPlaying();
    assert.equal(video.currentTime, 0, 'events from the previous HTML source cannot finish the retry');
    video.onplaying();
    assert.equal(video.currentTime, 36);
    assert.equal(tv.remote.getState().title, 'Film');
});

test('PLAY.ER leaves a progressing or paused HTML stream alone and retries a stalled stream only once', () => {
    const scrobbles = [];
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}), parseTitle: title => ({title}),
        resolveMedia(info, done) { done({...info, traktType: 'movie', traktIds: {trakt: 42}}); },
        scrobble(action, _media, progress) { scrobbles.push([action, progress]); },
    }});
    tv.remote.onCmd({action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'});
    tv.failPrepare();
    const video = tv.nodes.get('video');
    const {playSession} = tv.remote.getState();
    let plays = 0;
    video.play = () => { plays++; video.paused = false; };
    video.duration = 120;
    video.currentTime = 20;
    video.onplaying();
    video.onwaiting?.();
    assert.equal(typeof tv.timerHandle(20000), 'function');
    video.currentTime = 21;
    video.ontimeupdate?.();
    tv.fireTimers(20000);
    assert.equal(plays, 0);
    video.onwaiting();
    tv.remote.onCmd({action: 'key', code: 19, playSession});
    tv.fireTimers(20000);
    assert.equal(plays, 0);
    tv.remote.onCmd({action: 'key', code: 415, playSession});
    assert.equal(plays, 1);
    tv.fireTimers(20000);
    assert.equal(plays, 2, 'the only retry reloads the stream');
    video.onplaying();
    assert.equal(tv.remote.getState().time, 21);
    video.onwaiting();
    video.currentTime = 0; // An exhausted stream can lose its clock before the watchdog fires.
    tv.fireTimers(20000);
    assert.equal(plays, 2);
    assert.equal(tv.remote.getState().playing, false);
    assert.deepEqual(scrobbles.at(-1), ['stop', 17.5]);
});

test('the PLAY.ER timeline remains on the same title while the backup player prepares', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'});
    tv.setTime(30000);
    tv.prepared();
    const original = tv.remote.getState();
    assert.deepEqual([original.time, original.duration], [30, 120]);

    const video = tv.nodes.get('video');
    video.currentTime = 0;
    video.duration = 250;
    tv.nativeErrorAt(35000);
    const pending = tv.remote.getState();
    assert.equal(pending.playSession, original.playSession);
    assert.deepEqual([pending.time, pending.duration], [35, 120]);
    video.duration = 125;
    video.onplaying();
    const fallback = tv.remote.getState();
    assert.deepEqual([fallback.time, fallback.duration], [35, 125]);
});

test('replacing a prepared video announces the new session without an idle report', () => {
    const reports = [];
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        pushState() { reports.push(tv.remote.getState()); },
    }});
    tv.remote.onCmd({action: 'play_url', title: 'First', url: 'https://example.test/first.mp4'});
    tv.prepared();
    const oldSession = tv.remote.getState().playSession;
    reports.length = 0;

    tv.remote.onCmd({action: 'play_url', title: 'Second', url: 'https://example.test/second.mp4'});
    assert.equal(reports.length, 1);
    const replacement = reports[0];
    assert.deepEqual([replacement.playing, replacement.title, replacement.time, replacement.duration],
        [true, 'Second', 0, 0]);
    assert.notEqual(replacement.playSession, oldSession);

    tv.remote.onCmd({action: 'key', code: 413, playSession: oldSession});
    assert.equal(reports.length, 1);
    tv.remote.onCmd({action: 'key', code: 413, playSession: replacement.playSession});
    assert.equal(reports.length, 2);
    assert.deepEqual([reports[1].playing, reports[1].playSession, reports[1].title], [false, '', '']);
});

test('a direct video supersedes a preparing automatic result without reporting its old loading session', () => {
    const reports = [];
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        pushState() { reports.push(tv.remote.getState()); },
    }});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    const oldLoading = tv.remote.getState().playLoadingSession;
    assert.ok(oldLoading);
    searchResult(tv.requests[0], [resultRow('01')]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/clip.mp4",label:"720p"});');
    const staleReady = tv.preparedHandle();
    assert.ok(staleReady);
    reports.length = 0;

    tv.remote.onCmd({action: 'play_url', title: 'Direct', url: 'https://example.test/direct.mp4'});
    staleReady();
    tv.remote.onCmd({action: 'key', code: 413, playLoadingSession: oldLoading});
    assert.deepEqual(reports.map(r => [r.playing, r.title, r.playLoadingSession]), [[true, 'Direct', '']]);
    assert.deepEqual(tv.transport, []);

    tv.fireTimers(20000);
    assert.deepEqual(reports.map(r => [r.playing, r.title]), [[true, 'Direct'], [false, '']]);
});

test('PLAY.ER reports the last confirmed pause through missing Samsung state samples', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'play_url', title: 'Film', url: 'https://example.test/first.mp4'});
    tv.setTime(30000);
    tv.prepared();
    tv.setNativeState('PAUSED');
    const paused = tv.remote.getState();
    assert.equal(paused.paused, true);

    tv.failState(true);
    const duringFailure = tv.remote.getState();
    assert.deepEqual([duringFailure.playing, duringFailure.paused, duringFailure.duration, duringFailure.time,
        duringFailure.playSession], [true, true, 120, 30, paused.playSession]);
    tv.failState(false);
    tv.setNativeState('IDLE');
    assert.equal(tv.remote.getState().paused, true, 'a transient engine state is not a Resume');
    tv.setNativeState('PLAYING');
    assert.equal(tv.remote.getState().paused, false, 'a confirmed resume clears the pause');
    tv.setNativeState('PAUSED');
    assert.equal(tv.remote.getState().paused, true);

    tv.remote.onCmd({action: 'play_url', title: 'New', url: 'https://example.test/second.mp4'});
    tv.failState(true);
    tv.prepared();
    const next = tv.remote.getState();
    assert.notEqual(next.playSession, paused.playSession);
    assert.equal(next.paused, false, 'a new video does not inherit the previous pause');
});

test('PLAY.ER starts the backup player paused if the Samsung player loses state during an error', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'});
    tv.prepared();
    tv.setNativeState('PAUSED');
    const paused = tv.remote.getState();
    assert.equal(paused.paused, true);
    tv.failState(true);
    tv.nativeErrorAt(35000);
    const queued = tv.remote.getState();
    assert.equal(queued.playSession, paused.playSession);
    assert.equal(queued.paused, true);
    const video = tv.nodes.get('video');
    video.duration = 120;
    video.onplaying();
    assert.equal(video.paused, true);
    assert.equal(video.currentTime, 35);
    assert.equal(tv.remote.getState().paused, true);
});

test('PLAY.ER cancels automatic search on pagehide or visibility loss and ignores its late result', () => {
    for (const hide of ['pageHide', 'hide']) {
        const tv = openCatalog({remoteEnabled:true});
        tv.remote.onCmd({action:'search', title:'Movie', allowAutoplay:true});
        const request = tv.requests[0];
        assert.ok(tv.remote.getState().playLoadingSession);
        tv[hide]();
        assert.equal(request.aborted, true);
        assert.equal(tv.remote.getState().playLoadingSession, '');
        searchResult(request, [{title:'Movie', href:'/late'}]);
        assert.equal(tv.requests.length, 1);
        assert.deepEqual(tv.opened, []);
    }
});

test('PLAY.ER hidden startup waits for a visible page before a Yatse handoff', () => {
    const cmd = {action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'};
    const tv = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: cmd});
    assert.deepEqual(tv.opened, []);
    assert.equal(tv.stored.has('remoteLaunch'), false);
    tv.pageHide();
    tv.foreground();
    assert.deepEqual(tv.opened, []);
    tv.pageShow();
    assert.deepEqual(tv.opened, [cmd.url]);
    tv.foreground();
    tv.pageShow();
    assert.deepEqual(tv.opened, [cmd.url]);
});

test('PLAY.ER hidden startup handles pageshow without a preceding pagehide', () => {
    const cmd = {action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'};
    const tv = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: cmd});
    tv.setHidden(false);
    tv.pageShow();
    assert.deepEqual(tv.opened, [cmd.url]);
    tv.fireTimers(1000);
    assert.deepEqual(tv.opened, [cmd.url]);
    const visible = openCatalog({remoteEnabled: true, initialLaunch: cmd});
    assert.deepEqual(visible.opened, [cmd.url]);
});

test('PLAY.ER hidden startup preserves the exact episode when it becomes visible silently', () => {
    const cmd = {action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true};
    const tv = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: cmd});
    assert.equal(tv.requests.length, 0);
    tv.setHidden(false);
    tv.fireTimers(1000);
    assert.match(tv.requests[0].url, /Series%20S02E01/);
    searchResult(tv.requests[0], [resultRow('02'), resultRow('01')]);
    assert.match(tv.requests[1].url, /episode-01$/);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/episode.mp4",label:"720p"});');
    assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/episode.mp4']);
});

test('PLAY.ER hidden startup drops expired or superseded handoffs', () => {
    const old = {action: 'play_url', title: 'Old', url: 'https://example.test/old.mp4'};
    const expired = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: old});
    expired.advanceClock(31000);
    expired.foreground();
    assert.deepEqual(expired.opened, []);
    const newer = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: old});
    newer.setHidden(false);
    newer.remote.onCmd({action: 'play_url', title: 'New', url: 'https://example.test/new.mp4'});
    newer.fireTimers(1000);
    assert.deepEqual(newer.opened, ['https://example.test/new.mp4']);
    const stopped = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: old});
    stopped.setHidden(false);
    stopped.remote.onCmd({action: 'key', code: 413});
    stopped.fireTimers(1000);
    assert.deepEqual(stopped.opened, []);
    const switched = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: old});
    switched.setHidden(false);
    switched.key(48);
    switched.fireTimers(1000);
    assert.deepEqual(switched.redirects, ['tube.html']);
    assert.deepEqual(switched.opened, []);
});

test('PLAY.ER deferred handoff keeps Pause and Play from TV or Yatse', () => {
    for (const origin of ['tv', 'yatse']) for (const code of [19, 415, 10252]) {
        const cmd = {action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'};
        const tv = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: cmd});
        tv.setHidden(false);
        if (origin === 'tv') tv.key(code); else tv.remote.onCmd({action: 'key', code});
        assert.deepEqual(tv.opened, [cmd.url]);
        tv.prepared();
        assert.deepEqual(tv.transport, code === 415 ? ['play'] : ['play', 'pause']);
        tv.fireTimers(1000);
        assert.deepEqual(tv.opened, [cmd.url]);
    }
});

test('PLAY.ER deferred handoff keeps Pause through exact episode search', () => {
    const cmd = {action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true};
    const tv = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: cmd});
    tv.setHidden(false);
    tv.key(19);
    assert.match(tv.requests[0].url, /Series%20S02E01/);
    assert.equal(tv.remote.getState().playLoadingPaused, true);
    searchResult(tv.requests[0], [resultRow('02'), resultRow('01')]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/episode.mp4",label:"720p"});');
    tv.prepared();
    assert.deepEqual(tv.transport, ['play', 'pause']);
});

test('PLAY.ER deferred handoff keeps a valid direct seek without accepting stale sessions', () => {
    const cmd = {action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'};
    const tv = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: cmd, captureWindowTimers: true});
    tv.setHidden(false);
    tv.remote.onCmd({action: 'seek_sec', sec: 20, playSession: 'older-session'});
    tv.remote.onCmd({action: 'seek_sec', sec: 'invalid'});
    assert.deepEqual(tv.opened, []);
    tv.remote.onCmd({action: 'seek_sec', sec: 45});
    assert.deepEqual(tv.opened, [cmd.url]);
    tv.prepared();
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [45000]);
});

test('PLAY.ER deferred handoff keeps fast forward and waits for pageshow', () => {
    const cmd = {action: 'play_url', title: 'Film', url: 'https://example.test/film.mp4'};
    const seek = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: cmd, captureWindowTimers: true});
    seek.setHidden(false);
    seek.key(417);
    assert.deepEqual(seek.opened, [cmd.url]);
    seek.prepared();
    seek.fireTimers(240);
    assert.deepEqual(seek.nativeSeeks, [60000]);
    const waiting = openCatalog({remoteEnabled: true, hidden: true, initialLaunch: cmd});
    waiting.pageHide();
    waiting.setHidden(false);
    waiting.key(415);
    assert.deepEqual(waiting.opened, []);
    waiting.pageShow();
    assert.deepEqual(waiting.opened, [cmd.url]);
});

test('PLAY.ER cancels manual playback loading on hide and allows a new selection', () => {
    for (const hide of ['pageHide', 'hide']) for (const origin of ['local', 'yatse']) {
        const tv = openCatalog({remoteEnabled: true, remoteMode: 'search'});
        if (origin === 'local') {
            tv.nodes.get('input').value = 'Movie';
            tv.nodes.get('section').children[1].click();
        } else tv.remote.onCmd({action: 'search', title: 'Movie', allowAutoplay: false});
        searchResult(tv.requests[0], [{title: 'Movie', href: '/movie'}]);
        tv.nodes.get('#list').children[0].onclick();
        const detail = tv.requests[1];
        tv[hide]();
        assert.equal(detail.aborted, true);
        videoDetail(detail, 'videos.push({src:"https://video.prehrajto.cz/old.mp4",label:"720p"});');
        assert.deepEqual(tv.opened, []);
        tv.document.hidden = false;
        tv.nodes.get('#list').children[0].onclick();
        videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/new.mp4",label:"720p"});');
        assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/new.mp4']);
    }
});

test('PLAY.ER retains ordinary search when hidden after an unplayable result', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'search'});
    tv.remote.onCmd({action: 'search', title: 'Movie', allowAutoplay: false});
    searchResult(tv.requests[0], [{title: 'Movie', href: '/movie'}]);
    tv.nodes.get('#list').children[0].onclick();
    videoDetail(tv.requests[1], '<p>No compatible sources.</p>');
    tv.remote.onCmd({action: 'search', title: 'Another', allowAutoplay: false});
    const search = tv.requests[2];
    tv.hide();
    assert.equal(search.aborted, undefined);
    searchResult(search, [{title: 'Another', href: '/another'}]);
    assert.equal(tv.nodes.get('#list').children.length, 1);
    assert.deepEqual(tv.opened, []);
});

test('PLAY.ER cancels the unauthenticated retry of a manual playback request when hidden', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'search', signedIn: true});
    tv.remote.onCmd({action: 'search', title: 'Movie', allowAutoplay: false});
    searchResult(tv.requests[0], [{title: 'Movie', href: '/movie'}]);
    tv.nodes.get('#list').children[0].onclick();
    const first = tv.requests[1];
    assert.equal(first.withCredentials, true);
    first.status = 403;
    first.onload();
    const retry = tv.requests[2];
    assert.equal(retry.withCredentials, undefined);
    tv.pageHide();
    assert.equal(retry.aborted, true);
    videoDetail(retry, 'videos.push({src:"https://video.prehrajto.cz/old.mp4",label:"720p"});');
    assert.deepEqual(tv.opened, []);
});

test('PLAY.ER aborts a timed-out authenticated request before trying anonymously', () => {
    const tv = openCatalog({remoteEnabled:true, signedIn:true});
    tv.remote.onCmd({action:'search', title:'Series', isSeries:true, season:2, episode:1, allowAutoplay:true});
    const first=tv.requests[0];
    assert.equal(first.withCredentials,true);
    first.ontimeout();
    const anonymous=tv.requests[1];
    assert.equal(first.aborted,true,'release the connection before attempting anonymous access');
    assert.equal(anonymous.withCredentials,undefined);
    searchResult(first,[{...resultRow('01'),href:'/late-authenticated'}]);
    assert.equal(tv.requests.length,2,'the late authenticated response cannot open a stream');
    searchResult(anonymous,[{...resultRow('01'),href:'/current-anonymous'}]);
    assert.match(tv.requests[2].url,/current-anonymous$/);
    videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/actual.mp4",label:"720p"});');
    assert.deepEqual(tv.opened,['https://video.prehrajto.cz/actual.mp4']);
});

test('PLAY.ER retries a silent authenticated search within the original deadline', () => {
    for (const respond of [true, false]) {
        const tv = openCatalog({remoteEnabled:true, signedIn:true});
        tv.remote.onCmd({action:'search', title:'Series', isSeries:true, season:2, episode:1, allowAutoplay:true});
        const first = tv.requests[0];
        const session = tv.remote.getState().playLoadingSession;
        tv.fireTimers(10000);
        assert.equal(first.aborted, true, 'recover without the native timeout event');
        const anonymous = tv.requests[1];
        assert.equal(anonymous.url, first.url);
        assert.equal(anonymous.withCredentials, undefined);
        assert.equal(tv.remote.getState().playLoadingSession, session);
        searchResult(first, [{...resultRow('01'), href:'/late-authenticated'}]);
        assert.equal(tv.requests.length, 2);
        if (respond) {
            searchResult(anonymous, [{...resultRow('01'), href:'/current-anonymous'}]);
            videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/actual.mp4",label:"720p"});');
            assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/actual.mp4']);
        } else {
            tv.fireTimers(12500);
            assert.equal(anonymous.aborted, true, 'the anonymous attempt shares the overall deadline');
            assert.equal(tv.remote.getState().playLoadingSession, '');
            assert.match(tv.nodes.get('#status').textContent, /Přehraj\.to neodpovídá/);
        }
    }
});

test('a stopped or replaced PLAY.ER search cannot start an anonymous retry', () => {
    for (const replace of [false, true]) {
        const tv = openCatalog({remoteEnabled:true, signedIn:true});
        tv.remote.onCmd({action:'search', title:'First', allowAutoplay:true});
        const older = tv.requests[0], lateDeadline = tv.timerHandle(10000);
        assert.equal(typeof lateDeadline, 'function');
        if (replace) tv.remote.onCmd({action:'search', title:'Second', allowAutoplay:true});
        else tv.remote.onCmd({action:'key', code:413});
        assert.equal(older.aborted, true);
        lateDeadline();
        searchResult(older, [{title:'First',href:'/wrong'}]);
        assert.equal(tv.requests.length, replace ? 2 : 1);
        assert.deepEqual(tv.opened, []);
        if (replace) {
            const newer = tv.requests[1];
            assert.match(newer.url, /\/Second$/);
            tv.fireTimers(10000);
            assert.equal(newer.aborted, true);
            assert.equal(tv.requests[2].url, newer.url);
            assert.equal(tv.requests[2].withCredentials, undefined);
        }
    }
});

test('PLAY.ER starts, ends and falls back after leaving the native Samsung callback', () => {
    const tv = openCatalog({remoteEnabled:true});
    const start = () => tv.remote.onCmd({action:'play_url', title:'Film', url:'https://example.test/film.mp4'});
    start();
    tv.prepared();
    assert.deepEqual(tv.transport, ['play']);
    tv.nativeEnded();
    assert.equal(tv.remote.getState().playing, false);
    start();
    tv.failPrepare();
    assert.equal(tv.nodes.get('video').src, 'https://example.test/film.mp4');
    assert.deepEqual(tv.reentrantTransport, []);
});

test('Stop wins when the native AVPlay prepare event has been delivered but Play is pending', () => {
    const tv = openCatalog({remoteEnabled:true});
    tv.remote.onCmd({action:'play_url', url:'https://example.test/film.mp4'});
    tv.prepared(false);
    tv.key(413);
    tv.fireTimers(0);
    assert.deepEqual(tv.transport, []);
    assert.equal(tv.remote.getState().playing, false);
});

test('PLAY.ER stops active playback on pagehide', () => {
    const tv = openCatalog({remoteEnabled:true});
    tv.remote.onCmd({action:'play_url', title:'Film', url:'https://example.test/film.mp4'});
    assert.equal(tv.remote.getState().playing, true);
    const late = tv.preparedHandle();
    tv.pageHide();
    assert.equal(tv.remote.getState().playing, false);
    late();
    assert.equal(tv.remote.getState().playing, false);
    assert.deepEqual(tv.transport, []);
});

test('PLAY.ER zero opens TubeHaus except while typing a search', () => {
    const typing = openCatalog({remoteEnabled: true});
    typing.document.activeElement = typing.nodes.get('section').children[0];
    typing.document.activeElement.tagName = 'INPUT';
    typing.key(48);
    assert.deepEqual(typing.redirects, []);
    const tv = openCatalog({remoteEnabled: true});
    tv.key(48);
    assert.deepEqual(tv.redirects, ['tube.html']);
    assert.equal(JSON.parse(tv.stored.get('tubeLaunch')).from, 'play');
});

test('PLAY.ER zero leaves active playback for TubeHaus', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action:'play_url', title:'Film', url:'https://example.test/film.mp4'});
    assert.equal(tv.remote.getState().playing, true);
    tv.key(48);
    assert.deepEqual(tv.redirects, ['tube.html']);
});

test('a phone selection stops PLAY.ER and hands the command batch to TubeHaus', () => {
    let receive, stopped = 0;
    const wake = {start(callback) { receive = callback; return () => { stopped++; }; }};
    const tv = openCatalog({remoteEnabled:true, wakeMock:wake});
    tv.remote.onCmd({action:'play_url', title:'Film', url:'https://example.test/film.mp4'});
    const cast = {seq:5, at:Date.now(), events:[{cmd:{type:'music', queue:['abcdefghi01'], index:0}}]};
    assert.equal(receive(cast), true);
    assert.deepEqual(tv.redirects, ['tube.html']);
    assert.equal(JSON.parse(tv.stored.get('tubeLaunch')).from, 'play');
    assert.equal(JSON.parse(tv.stored.get('tubeLaunch')).cast.events[0].cmd.queue[0], 'abcdefghi01');
    assert.equal(stopped, 1);
    assert.equal(tv.remote.getState().playing, false);
});

test('PLAY.ER remains controllable during a phone bridge outage and receives music or video after recovery', () => {
    for (const command of [{type: 'play', id: 'abcdefghi01'},
                           {type: 'music', queue: ['abcdefghi02'], index: 0}]) {
        const tv = openCatalog({remoteEnabled: true, realWake: true});
        tv.remote.onCmd({action:'play_url', title:'Film', url:'https://example.test/film.mp4'});
        tv.prepared();
        tv.fireTimers(80);
        const poll = tv.requests.findLast(r => r.url.includes('/cast/wait?'));
        assert.ok(poll);
        poll.ontimeout();
        assert.equal(poll.aborted, true);
        const session = tv.remote.getState().playSession;
        tv.remote.onCmd({action: 'key', code: 19, playSession: session});
        assert.equal(tv.transport.at(-1), 'pause');
        tv.remote.onCmd({action: 'key', code: 415, playSession: session});
        assert.equal(tv.transport.at(-1), 'play');
        tv.fireTimers(500);
        const recovered = tv.requests.findLast(r => r.url.includes('/cast/wait?'));
        assert.notEqual(recovered, poll);
        assert.match(recovered.url, /since=-1&music=1/);
        recovered.status = 200;
        recovered.responseText = JSON.stringify({seq: 1, cmds: [{cmd: command}]});
        recovered.onload();
        assert.deepEqual(tv.redirects, ['tube.html']);
        assert.equal(JSON.parse(tv.stored.get('tubeLaunch')).cast.events[0].cmd.type, command.type);
        assert.equal(tv.remote.getState().playing, false);
    }
});

test('PLAY.ER zero from Yatse opens TubeHaus', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action:'key', code:48});
    assert.deepEqual(tv.redirects, ['tube.html']);
});

test('the web section switch opens TubeHaus from focused PLAY.ER search and returns to PLAY.ER', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.document.activeElement = tv.nodes.get('section').children[0];
    tv.document.activeElement.tagName = 'INPUT';
    tv.remote.onCmd({action: 'key', code: 48});
    assert.deepEqual(tv.redirects, [], 'a literal zero is still available for typing');
    const toggle = {action: 'nav', target: 'toggle_tube'};
    tv.remote.onCmd(toggle);
    assert.deepEqual(tv.redirects, ['tube.html']);
    const launch = JSON.parse(tv.stored.get('tubeLaunch'));
    assert.equal(launch.from, 'play');
    assert.equal(launch.cmd, null, 'a switch must not be replayed on the destination screen');

    const tube = screen({launch});
    assert.deepEqual(tube.redirects, []);
    tube.press(404); // The physical zero does not close the setup screen.
    assert.equal(tube.nodes.get('setup').style.display, 'block');
    tube.remote.onCmd(toggle);
    assert.deepEqual(tube.redirects, ['play.html']);
});

test('PLAY.ER passes an explicit video selection to the TubeHaus catalog, without starting playback', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'nav', target: 'tube', kind: 'video'});
    assert.deepEqual(tv.redirects, ['tube.html']);
    const tube = screen({launch: JSON.parse(tv.stored.get('tubeLaunch'))});
    assert.equal(tube.requests[0].body.params.directory, 'tizen://dir/tube/video');
    assert.equal(tube.requests[0].body.params.media, 'video');
    assert.equal(tube.remote.getState().playing, false);
});

test('PLAY.ER movie action uses the same key styling as series', () => {
    const tv = openCatalog();
    assert.equal(tv.nodes.get('#summary').children[3].innerHTML,
        '<b class="keycap">[ <b class="kwhite">OK</b> ]</b> VYHLEDAT TITUL');
});

test('blue adds the selected movie or series to the Trakt watchlist once', () => {
    for (const isSeries of [false,true]) {
        const calls=[];
        const tv=openCatalog({remoteEnabled:true,series:[{u:'/film/series',n:'Seriál',y:'2020'}],
            traktMock:{isSignedIn:()=>true,getAuth:()=>({username:'fixture'}),
                toggleWatchlist:(item,add,cb)=>calls.push({item,add,cb})}});
        if (isSeries) tv.nodes.get('#types').children[2].onclick();
        tv.key(406); tv.key(406);
        assert.equal(calls.length,1);
        assert.equal(calls[0].add,true);
        assert.equal(calls[0].item.series,isSeries);
        assert.match(tv.nodes.get('footer').innerHTML, /WATCHLIST/);
        calls[0].cb(null);
    }
});

function watchlistFixture({deferRefresh=false, artwork, Image, posters=[]}={}) {
    const pending=[]; let refresh;
    const rows=[{u:'/trakt/movie/1',n:'První',y:'2020',traktIds:{trakt:1}},
        {u:'/trakt/movie/2',n:'Druhý',y:'2021',traktIds:{trakt:2}}];
    rows.forEach((row, i) => { row.poster = posters[i]; });
    const tv=openCatalog({remoteEnabled:true,Image,captureWindowTimers:!!Image,
        traktMock:{isSignedIn:()=>true,hasKeys:()=>true,getCzTranslation:(_item,cb)=>cb(null),getArtwork:artwork,
        getAuth:()=>({username:'fixture'}),loadWatchlist:(force,cb)=>{if(force&&deferRefresh) refresh=cb; else cb(null,rows.slice());},
        loadInProgress:(_force,cb)=>cb(null,[]),loadFavorites:(_force,cb)=>cb(null,[]),
        loadRecommended:(_force,cb)=>cb(null,[]),
        toggleWatchlist:(item,add,cb)=>pending.push({item,add,cb})}});
    for(let i=0;i<9;i++) {
        const nav=tv.nodes.get('#types').children;
        const tab=nav.find(x=>x.textContent==='Trakt: Watchlist');
        if(tab) {tab.onclick(); return {tv,pending,finishRefresh:()=>refresh(null,rows.slice())};}
        nav.at(-1).onclick();
    }
    throw Error('Watchlist tab missing');
}

test('PLAY.ER requests missing Trakt artwork for the selected title and ignores a late result', () => {
    const requests = [], images = [];
    const {tv} = watchlistFixture({
        artwork: (item, cb) => {
            const request = {id:item.traktIds.trakt, cb, aborted:false};
            requests.push(request);
            return () => { request.aborted = true; };
        },
        Image: function () { images.push(this); },
    });
    tv.fireTimers(650);
    assert.deepEqual(requests.map(r => r.id), [1]);
    tv.key(40);
    assert.equal(requests[0].aborted, true);
    tv.fireTimers(650);
    assert.deepEqual(requests.map(r => r.id), [1,2]);
    requests[0].cb({poster:'https://images.example/first.jpg'});
    assert.equal(images.length, 0);
    requests[1].cb({poster:'https://images.example/second.jpg', fanart:'https://images.example/second-wide.jpg'});
    assert.equal(images[0].src, 'https://images.example/second.jpg');
    images[0].onerror();
    assert.equal(images[1].src, 'https://images.example/second-wide.jpg');
    images[1].onload();
    assert.equal(tv.nodes.get('#summary').children[0].children[0], images[1]);
});

test('PLAY.ER cancels an unfinished poster image when selection changes', () => {
    const images = [];
    const {tv} = watchlistFixture({
        posters:['https://images.example/first.jpg', 'https://images.example/second.jpg'],
        Image: function () { this.removeAttribute = name => { if (name === 'src') this.removed = true; }; images.push(this); },
    });
    tv.fireTimers(650);
    const late = images[0].onload;
    tv.key(40);
    assert.equal(images[0].removed, true);
    assert.equal(images[0].onload, null);
    late();
    tv.fireTimers(650);
    images[1].onload();
    assert.equal(tv.nodes.get('#summary').children[0].children[0], images[1]);
});

test('PLAY.ER uses an available Trakt poster without requesting title artwork', () => {
    const images = [];
    const {tv} = watchlistFixture({
        posters:['https://images.example/first.jpg'],
        artwork: () => assert.fail('already has a poster'),
        Image: function () { images.push(this); },
    });
    tv.fireTimers(650);
    images[0].onload();
    assert.equal(tv.nodes.get('#summary').children[0].children[0].src, 'https://images.example/first.jpg');
});

test('watchlist removal keeps the newly selected title', () => {
    const {tv,pending}=watchlistFixture();
    tv.key(405); tv.key(405);
    tv.key(40);
    assert.equal(pending.length,1);
    assert.equal(pending[0].item.n,'První');
    pending[0].cb(null);
    assert.equal(tv.nodes.get('#summary').children[1].children[0].textContent,'Druhý');
    assert.equal(tv.nodes.get('#titles').children.length,1);
});

test('a late watchlist refresh cannot restore a removed title', () => {
    const {tv,pending,finishRefresh}=watchlistFixture({deferRefresh:true});
    tv.key(405);
    tv.key(404);
    pending[0].cb(null);
    finishRefresh();
    assert.equal(tv.nodes.get('#titles').children.length,1);
    assert.equal(tv.nodes.get('#summary').children[1].children[0].textContent,'Druhý');
});

test('watchlist removal does not cancel a search started while it was pending', () => {
    const {tv,pending}=watchlistFixture();
    tv.key(405);
    tv.key(13);
    assert.equal(tv.nodes.get('#catalog').style.display,'none');
    const search=tv.requests.at(-1);
    pending[0].cb(null);
    assert.equal(tv.nodes.get('#catalog').style.display,'none');
    assert.ok(!search.aborted);
});

test('PLAY.ER catalog footer prominently shows the TubeHaus zero shortcut', () => {
    const tv = openCatalog();
    const footer = tv.nodes.get('footer').innerHTML;
    assert.match(footer, /\[ 0 \]<\/b> TUBE\|HAUS/);
    assert.ok(footer.indexOf('[ 0 ]') < footer.indexOf('[ INFO ]'));
    assert.ok(footer.indexOf('[ ZPĚT ]') < footer.indexOf('kred'));
    assert.ok(footer.indexOf('kred') < footer.indexOf('kgreen'));
    assert.ok(footer.indexOf('kgreen') < footer.indexOf('kyellow'));
    assert.ok(footer.indexOf('kyellow') < footer.indexOf('kblue'));
    assert.match(footer, /<span class="hintLeft">[\s\S]*<\/span><span class="hintRight">[\s\S]*<\/span>$/);
});

test('PLAY.ER ignores superseded chart updates and bounds a silent ČSFD request', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.nodes.get('#types').children[3].onclick(); // Most popular films need only one page.
    tv.key(404);
    const stalled = tv.requests.at(-1), late = stalled.onload;
    assert.match(stalled.url, /nejoblibenejsi/);
    tv.fireTimers(15000);
    assert.equal(stalled.aborted, true);
    assert.match(tv.nodes.get('#hud').textContent, /Ponechán uložený žebříček/);

    tv.key(404);
    const replaced = tv.requests.at(-1), lateReplacement = replaced.onload;
    tv.key(404);
    assert.equal(replaced.aborted, true);
    const newest = tv.requests.at(-1);
    const chart = prefix => Array.from({length: 55}, (_, i) =>
        '<article id="highlight-' + i + '"><a href="/film/' + i +
        '/prehled/" title="' + prefix + i + '"></a></article>').join('');
    newest.status = 200;
    newest.responseText = chart('Fresh');
    newest.onload();
    assert.equal(JSON.parse(tv.stored.get('chart2'))[0].n, 'Fresh0');
    for (const [request, callback] of [[stalled, late], [replaced, lateReplacement]]) {
        request.status = 200;
        request.responseText = chart('Stale');
        callback();
    }
    assert.equal(JSON.parse(tv.stored.get('chart2'))[0].n, 'Fresh0');
});

test('PLAY.ER arrow navigation reuses each page and still updates the title details and focus', () => {
    const {nodes, document, key} = openCatalog();
    const nodesBefore = nodes.get('#titles').children.slice();
    const footer = nodes.get('footer').innerHTML;
    const tabs = nodes.get('#types').children.slice();
    key(40);
    assert.equal(document.activeElement, nodesBefore[1]);
    assert.equal(nodes.get('#types').children[0], tabs[0]);
    assert.match(tabs[0].textContent, /2 \/ 10$/);
    assert.equal(nodes.get('#summary').children[1].children[0].textContent, 'Film 2');
    assert.equal(nodes.get('footer').innerHTML, footer);
    nodes.get('#titles').children.forEach((button, index) => assert.equal(button, nodesBefore[index]));
    key(427);
    assert.notEqual(nodes.get('#titles').children[0], nodesBefore[0]);
    assert.equal(document.activeElement, nodes.get('#titles').children[1]);
    assert.match(nodes.get('#types').children[0].textContent, /9 \/ 10$/);
});

test('a direct playback command cancels the previous PLAY.ER search', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Old title', allowAutoplay: true});
    const search = tv.requests[0];
    assert.match(search.url, /\/hledej\/Old%20title$/);
    tv.remote.onCmd({action: 'play_url', title: 'New clip', url: 'https://example.test/new.mp4'});
    assert.equal(search.aborted, true);
    search.status = 200;
    search.responseText = 'This is a late response to the search.';
    search.onload();
    assert.deepEqual(tv.opened, ['https://example.test/new.mp4']);
    assert.equal(tv.remote.getState().title, 'New clip');
    assert.doesNotMatch(tv.nodes.get('#status').textContent, /nevrátil/);
});

test('Yatse Stop cancels loading a PLAY.ER episode rather than letting it autoplay', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    const search = tv.requests[0];
    assert.match(search.url, /Series%20S02E01$/);
    tv.remote.onCmd({action: 'key', code: 413});
    assert.equal(search.aborted, true);
    search.status = 200;
    search.responseText = 'This is a late response to the episode search.';
    search.onload();
    assert.equal(tv.requests.length, 1);
    assert.deepEqual(tv.opened, []);
    assert.doesNotMatch(tv.nodes.get('#status').textContent, /nevrátil/);
});

test('Back from a Yatse episode restores the manual search, page and highlighted item', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'search'});
    const input = tv.nodes.get('input');
    input.value = 'Vlastní hledání';
    tv.nodes.get('section').children[1].click();
    searchResult(tv.requests[0], [{title: 'První strana', href: '/one'}], true);
    tv.key(427);
    searchResult(tv.requests[1], [{title: 'První volba', href: '/first'}, {title: 'Druhá volba', href: '/second'}]);
    tv.key(40);
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[2], [resultRow('01')]);
    tv.key(10009);
    assert.equal(tv.requests.length, 3);
    assert.equal(input.value, 'Vlastní hledání');
    assert.match(tv.nodes.get('#status').textContent, /strana 2.*2 \/ 2/);
    assert.equal(tv.document.activeElement, tv.nodes.get('#list').children[1]);
    tv.key(13);
    assert.match(tv.requests[3].url, /\/second$/);
});

test('closing a Moviebase episode picker restores the original catalogue selection', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.key(40);
    tv.remote.onCmd({action: 'search', title: 'Shared show', isSeries: true, season: 2, chooseEpisode: true});
    assert.equal(tv.nodes.get('#pop').style.display, 'block');
    tv.key(10009);
    assert.equal(tv.nodes.get('#catalog').style.display, 'block');
    assert.equal(tv.document.activeElement, tv.nodes.get('#titles').children[1]);
    assert.equal(tv.requests.length, 0);
});

test('Stop during an alternate Yatse search restores manual episode results instead of resuming autoplay', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Alternate wording S02E01', href: '/manual'}]);
    const pending = tv.requests[1];
    assert.match(pending.url, /Series%202x01$/);
    tv.remote.onCmd({action: 'key', code: 413});
    assert.equal(pending.aborted, true);
    assert.equal(tv.remote.getState().playLoadingSession, '');
    assert.match(tv.nodes.get('#status').textContent, /S02E01/);
    tv.nodes.get('#list').children[0].onclick();
    assert.match(tv.requests[2].url, /\/manual$/);
});

function searchResult(request, rows, next = false) {
    request.status = 200;
    request.responseText = 'snippet-videoListing-videoListingWrapper' + (next ? ' rel="next"' : '') +
        '\n' + JSON.stringify(rows);
    request.onload();
}

function resultRow(episode) {
    return {title: 'Series S02E' + episode, href: '/episode-' + episode};
}

test('a Yatse special starts scrobbling the correct season-zero episode', () => {
    const scrobbles = [];
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}),
        resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(action, media) { scrobbles.push({action, season: media.season, episode: media.episode}); },
    }});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 0, episode: 1,
        traktIds: {trakt: 42}, allowAutoplay: true});
    assert.match(tv.requests[0].url, /Series%20S00E01$/);
    searchResult(tv.requests[0], [{title: 'Series S00E01', href: '/special'}]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/special.mp4",label:"720p"});');
    tv.prepared();
    assert.equal(tv.remote.getState().item.season, 0);
    assert.equal(tv.remote.getState().item.episode, 1);
    assert.deepEqual(scrobbles, [{action: 'start', season: 0, episode: 1}]);
});

test('a shared Moviebase show lets the viewer choose a season and searches only that episode', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', altTitle: 'Original', isSeries: true,
        season: 2, episode: null, chooseEpisode: true, traktIds: {tmdb: 1396}});
    assert.equal(tv.requests.length, 0);
    assert.equal(tv.nodes.get('#pop').children[1].textContent, 'Řada  02');
    assert.equal(tv.nodes.get('#pop').children[2].textContent, 'Díl  01');
    tv.nodes.get('#pop').children[3].onclick();
    assert.match(tv.requests[0].url, /Series%20S02E01$/);
    searchResult(tv.requests[0], [resultRow('01'), resultRow('02')]);
    assert.equal(tv.nodes.get('#list').children.length, 1);
});

test('an incomplete shared episode opens the picker without guessing season zero', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: null,
        episode: 0, chooseEpisode: true, allowAutoplay: true});
    assert.equal(tv.requests.length, 0);
    assert.equal(tv.nodes.get('#pop').children[1].textContent, 'Řada  01');
    assert.equal(tv.nodes.get('#pop').children[2].textContent, 'Díl  01');
    assert.deepEqual(tv.opened, []);
});

test('the shared-show episode picker works with the TV remote', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, chooseEpisode: true});
    tv.key(37);
    tv.key(38);
    assert.equal(tv.nodes.get('#pop').children[2].textContent, 'Díl  02');
    tv.key(39);
    tv.key(13);
    assert.match(tv.requests[0].url, /Series%20S02E02$/);
    searchResult(tv.requests[0], [resultRow('01'), resultRow('02')]);
    assert.equal(tv.nodes.get('#list').children.length, 1);
});

test('a shared-show picker respects search or autoplay mode and requires an exact match', () => {
    for (const [mode, title, shouldPlay] of [
        ['search', 'Series S02E01', false],
        ['auto', 'Series S02E01', true],
        ['auto', 'Different Series S02E01', false],
        ['auto', 'Series 2021 S02E01', false],
    ]) {
        const tv = openCatalog({remoteEnabled: true, remoteMode: mode});
        tv.remote.onCmd({action: 'search', title: 'Series', year: '2020', isSeries: true,
            season: 2, chooseEpisode: true, allowAutoplay: true});
        tv.nodes.get('#pop').children[3].onclick();
        searchResult(tv.requests[0], [{title, href: '/candidate'}]);
        if (mode === 'auto' && !shouldPlay) {
            assert.match(tv.requests[1].url, /Series%202x01$/);
            searchResult(tv.requests[1], [{title, href: '/wrong'}]);
        }
        assert.equal(tv.requests.length, mode === 'auto' ? 2 : 1);
        assert.deepEqual(tv.opened, []);
        if (shouldPlay) assert.match(tv.requests[1].url, /\/candidate$/);
    }
});

test('a shared Moviebase episode keeps its artwork during automatic playback', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    const poster = 'https://moviebase.app/show/72748/card.jpg';
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 1, episode: 2,
        poster, fanart: poster, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Series S01E02', href: '/episode'}]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/episode.mp4",label:"720p"});');
    tv.prepared();
    const item = tv.remote.getState().item;
    assert.equal(item.poster, poster);
    assert.equal(item.fanart, poster);
    assert.equal(item.season, 1);
    assert.equal(item.episode, 2);
});

test('Stop cancels automatic loading after a shared-show episode is chosen', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2,
        chooseEpisode: true, allowAutoplay: true});
    tv.nodes.get('#pop').children[3].onclick();
    const request = tv.requests[0];
    tv.remote.onCmd({action: 'key', code: 413});
    assert.equal(request.aborted, true);
    searchResult(request, [resultRow('01')]);
    assert.equal(tv.requests.length, 1);
    assert.deepEqual(tv.opened, []);
});

test('a shared Moviebase episode searches and keeps only the exact episode', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 1, episode: 2});
    assert.match(tv.requests[0].url, /Series%20S01E02$/);
    searchResult(tv.requests[0], [{title: 'Series S01E01', href: '/first'},
                                  {title: 'Series S01E02', href: '/second'}]);
    assert.equal(tv.nodes.get('#list').children.length, 1);
    assert.match(tv.nodes.get('#list').children[0].lastChild.nodeValue, /S01E02/);
});

test('a late Trakt match reports Pause when the viewer already paused', () => {
    const actions = [];
    let resolve;
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}),
        resolveMedia(info, done) {
            resolve = () => done({...info, traktType: 'show', traktIds: {trakt: 42}});
        },
        scrobble(action) { actions.push(action); },
    }});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1,
        traktIds: {trakt: 42}, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Series S02E01', href: '/episode'}]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/episode.mp4",label:"720p"});');
    tv.prepared();
    tv.key(19);
    assert.equal(tv.transport.at(-1), 'pause');
    assert.deepEqual(actions, []);
    resolve();
    assert.deepEqual(actions, ['pause']);
});

test('PLAY.ER retries a temporary Trakt lookup failure without reviving stopped playback', () => {
    for (const stopped of [false, true]) {
        const actions = [];
        let lookups = 0;
        const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true, traktMock: {
            isSignedIn: () => true, getAuth: () => ({}),
            resolveMedia(info, done) {
                lookups++;
                if (lookups === 1) done(null, {status: 503});
                else done({...info, traktType: 'show', traktIds: {trakt: 42}});
            },
            scrobble(action) { actions.push(action); },
        }});
        tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
        searchResult(tv.requests[0], [{title: 'Series S02E01', href: '/episode'}]);
        videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/episode.mp4",label:"720p"});');
        tv.prepared();
        assert.equal(lookups, 1);
        assert.ok(tv.timerHandle(30000));
        if (stopped) tv.remote.onCmd({action: 'key', code: 413});
        tv.fireTimers(30000);
        assert.equal(lookups, stopped ? 1 : 2);
        assert.deepEqual(actions, stopped ? [] : ['start']);
    }
});

test('a late failed PLAY.ER lookup after Stop cannot schedule another attempt', () => {
    let finish, calls = 0;
    const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}),
        resolveMedia(_info, done) { calls++; finish = done; },
    }});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Series S02E01', href: '/episode'}]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/episode.mp4",label:"720p"});');
    tv.prepared();
    tv.remote.onCmd({action: 'key', code: 413});
    finish(null, {status: 503});
    tv.fireTimers(30000);
    assert.equal(calls, 1);
});

test('a Yatse episode without a season does not autoplay a guessed special', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, episode: 1, allowAutoplay: true});
    assert.match(tv.requests[0].url, /\/hledej\/Series$/);
    searchResult(tv.requests[0], [{title: 'Series S00E01', href: '/special'}]);
    assert.equal(tv.requests.length, 1);
    assert.deepEqual(tv.opened, []);
});

test('PLAY.ER looks on the next page for the exact episode before changing the search title', () => {
    for (const firstPage of [[resultRow('02')], [{title: 'Other Series S02E01', href: '/wrong'}]]) {
        const tv = openCatalog({remoteEnabled: true});
        tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
        searchResult(tv.requests[0], firstPage, true);
        assert.match(tv.requests[1].url, /Series%20S02E01\?videoListing-visualPaginator-page=2$/);
        searchResult(tv.requests[1], [resultRow('10'), resultRow('01')]);
        assert.match(tv.requests[2].url, /\/episode-01$/);
        assert.equal(tv.nodes.get('#list').children.length, 1);
    }
});

test('a Yatse episode request can autoplay a show whose title contains Trailer', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Trailer Park Boys',
        isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [
        {title: 'Trailer Park Boys S02E01 Trailer', href: '/teaser'},
        {title: 'Trailer Park Boys S02E02 CZ', href: '/wrong'},
        {title: 'Trailer Park Boys S02E01 CZ', href: '/episode'},
    ]);
    assert.match(tv.requests[1].url, /\/episode$/);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/episode.mp4",label:"720p"});');
    assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/episode.mp4']);
});

test('movie autoplay checks the next page for an exact result before changing title', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Film', altTitle: 'Original',
        year: '2020', isSeries: false, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Jiný film 2020', href: '/wrong'}], true);
    assert.match(tv.requests[1].url, /Film\?videoListing-visualPaginator-page=2$/);
    searchResult(tv.requests[1], [{title: 'Film 2021 CZ', href: '/remake'},
        {title: 'Film 2020 CZ', href: '/correct'}], true);
    assert.match(tv.requests[2].url, /\/correct$/);
    videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/movie.mp4",label:"720p"});');
    assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/movie.mp4']);
});

test('movie autoplay checks at most two pages and restores original results if nothing matches', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Film', altTitle: 'Original',
        year: '2020', isSeries: false, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Podobný film', href: '/manual'}], true);
    searchResult(tv.requests[1], [{title: 'Jiný film', href: '/other'}], true);
    assert.match(tv.requests[2].url, /\/hledej\/Original$/);
    searchResult(tv.requests[2], [], false);
    assert.equal(tv.requests.length, 3);
    assert.equal(tv.remote.getState().playLoadingSession, '');
    tv.nodes.get('#list').children[0].onclick();
    assert.match(tv.requests[3].url, /\/manual$/);
});

test('movie search mode leaves paging to the user', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'search'});
    tv.remote.onCmd({action: 'search', title: 'Film', isSeries: false, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Jiný film', href: '/manual'}], true);
    assert.equal(tv.requests.length, 1);
    assert.equal(tv.nodes.get('#list').children.length, 1);
    assert.deepEqual(tv.opened, []);
});

test('stopping during movie page search restores choices and ignores a late result', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Film', isSeries: false, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Jiný film', href: '/manual'}], true);
    const pending = tv.requests[1], late = pending.onload;
    tv.remote.onCmd({action: 'key', code: 413});
    assert.equal(pending.aborted, true);
    pending.status = 200;
    pending.responseText = 'snippet-videoListing-videoListingWrapper\n' +
        JSON.stringify([{title: 'Film CZ', href: '/late'}]);
    late();
    assert.equal(tv.remote.getState().playLoadingSession, '');
    assert.equal(tv.requests.length, 2);
    assert.deepEqual(tv.opened, []);
    tv.nodes.get('#list').children[0].onclick();
    assert.match(tv.requests[2].url, /\/manual$/);
});

test('movie autoplay tries the original title when localized results contain no exact match', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Český film', altTitle: 'Original Film',
        year: '2020', isSeries: false, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Český film 2021 CZ', href: '/remake'},
        {title: 'Český film trailer', href: '/trailer'}]);
    assert.match(tv.requests[1].url, /Original%20Film$/);
    searchResult(tv.requests[1], [{title: 'Original Film 2020 CZ', href: '/correct'}]);
    assert.match(tv.requests[2].url, /\/correct$/);
    videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/movie.mp4",label:"720p"});');
    assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/movie.mp4']);
});

test('failed original-title movie search restores earlier manual results', () => {
    for (const failure of ['empty', 'nonmatching', 'http', 'rate-limit', 'timeout']) {
        const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
        tv.remote.onCmd({action: 'search', title: 'Český film', altTitle: 'Original Film',
            year: '2020', isSeries: false, allowAutoplay: true});
        searchResult(tv.requests[0], [{title: 'Něco podobného', href: '/manual'}]);
        const fallback = tv.requests[1];
        assert.match(fallback.url, /Original%20Film$/);
        if (failure === 'empty') searchResult(fallback, []);
        else if (failure === 'nonmatching') searchResult(fallback, [{title: 'Další jiný film', href: '/other'}]);
        else if (failure === 'http') { fallback.status = 503; fallback.onload(); }
        else if (failure === 'rate-limit') { fallback.status = 429; fallback.onload(); }
        else fallback.ontimeout();
        assert.equal(tv.remote.getState().playLoadingSession, '');
        assert.equal(tv.nodes.get('#list').children.length, 1);
        const status = tv.nodes.get('#status').textContent;
        if (failure === 'rate-limit') assert.match(status, /Limit Přehraj\.to/);
        if (failure === 'http') assert.match(status, /HTTP 503/);
        if (failure === 'timeout') assert.match(status, /Spojení HTTPS selhalo/);
        if (['http','rate-limit','timeout'].includes(failure)) assert.match(status, /Předchozí výsledky/);
        tv.nodes.get('#list').children[0].onclick();
        assert.match(tv.requests[2].url, /\/manual$/);
    }
});

test('movie search mode keeps the first nonmatching results without autoplay', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'search'});
    tv.remote.onCmd({action: 'search', title: 'Český film', altTitle: 'Original Film',
        isSeries: false, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Jiný film', href: '/manual'}]);
    assert.equal(tv.requests.length, 1);
    assert.equal(tv.nodes.get('#list').children.length, 1);
    assert.deepEqual(tv.opened, []);
});

test('autoplay tries the original show title when the localized spelling finds another show', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Český název', altTitle: 'Original',
        isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    const wrong = [{title: 'Other Show S02E01', href: '/wrong'}];
    searchResult(tv.requests[0], wrong);
    assert.match(tv.requests[1].url, /2x01$/);
    searchResult(tv.requests[1], wrong);
    assert.match(tv.requests[2].url, /Original%20S02E01$/);
    searchResult(tv.requests[2], [{title: 'Original S02E01', href: '/correct'}]);
    assert.match(tv.requests[3].url, /\/correct$/);
});

test('an exhausted alternate episode search restores the previous manual results', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [{title: 'Alternate wording S02E01', href: '/manual'}]);
    assert.match(tv.requests[1].url, /Series%202x01$/);
    searchResult(tv.requests[1], []);
    assert.equal(tv.remote.getState().playLoadingSession, '');
    assert.equal(tv.nodes.get('#list').children.length, 1);
    tv.nodes.get('#list').children[0].onclick();
    assert.match(tv.requests[2].url, /\/manual$/);
});

test('a failed alternate episode request restores manual choices', () => {
    for (const failure of ['http', 'timeout']) {
        const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
        tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
        searchResult(tv.requests[0], [{title: 'Alternate wording S02E01', href: '/manual'}]);
        const retry = tv.requests[1];
        assert.match(retry.url, /Series%202x01$/);
        if (failure === 'http') {
            retry.status = 503;
            retry.onload();
        } else {
            retry.ontimeout();
        }
        assert.equal(tv.remote.getState().playLoadingSession, '');
        assert.deepEqual(tv.opened, []);
        assert.equal(tv.nodes.get('#list').children.length, 1);
        tv.nodes.get('#list').children[0].onclick();
        assert.match(tv.requests[2].url, /\/manual$/);
    }
});

test('manual back paging does not automatically skip forward and search mode does not autoplay', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'search'});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [resultRow('02')], true);
    searchResult(tv.requests[1], [resultRow('01')], true);
    assert.equal(tv.requests.length, 2);
    tv.key(428);
    searchResult(tv.requests[2], [resultRow('02')], true);
    assert.equal(tv.requests.length, 3);
    assert.match(tv.nodes.get('#status').textContent, /CH \+/);
});

test('automatic episode paging is bounded before trying a different search spelling', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [], true);
    searchResult(tv.requests[1], [], true);
    assert.match(tv.requests[2].url, /\/hledej\/Series%202x01$/);
});

function videoDetail(request, html) {
    request.status = 200;
    request.responseText = html;
    request.onload();
}

test('Yatse automatic episode search skips slash and dash double episodes', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [
        {title: 'Series S02E01/E02 CZ 1080p', href: '/slash-double'},
        {title: 'Series S02E01–02 CZ 1080p', href: '/dash-double'},
        {title: 'Series S02E01 CZ 1080p', href: '/single'},
    ]);
    assert.match(tv.requests[1].url, /\/single$/);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/single.mp4",label:"720p"});');
    assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/single.mp4']);
});

test('Yatse chooses a single episode over a combined result with an ampersand', () => {
    const tv=openCatalog({remoteEnabled:true,remoteMode:'auto'});
    tv.remote.onCmd({action:'search',title:'Series',isSeries:true,season:2,episode:1,allowAutoplay:true});
    searchResult(tv.requests[0],[
        {title:'Series S02E01 & E02 CZ 1080p',href:'/combined'},
        {title:'Series S02E01 CZ 1080p',href:'/single'}
    ]);
    assert.match(tv.requests[1].url,/\/single$/);
    videoDetail(tv.requests[1],'videos.push({src:"https://video.prehrajto.cz/single.mp4",label:"720p"});');
    assert.deepEqual(tv.opened,['https://video.prehrajto.cz/single.mp4']);
});

test('automatic playback skips an unplayable version and tries only the next exact match', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    const first = resultRow('01');
    searchResult(tv.requests[0], [
        first, {...first}, {title: 'Different Series S02E01', href: '/wrong'},
        {...first, href: '/playable'},
    ]);
    assert.match(tv.requests[1].url, /\/episode-01$/);
    videoDetail(tv.requests[1], '<p>No compatible sources.</p>');
    assert.match(tv.requests[2].url, /\/playable$/);
    videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/right.mp4",label:"720p"});');
    assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/right.mp4']);
});

test('automatic source attempts stop after three exact versions or an explicit Stop', () => {
    const auto = () => {
        const t = openCatalog({remoteEnabled: true});
        t.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
        searchResult(t.requests[0], Array.from({length: 5}, (_, i) => ({...resultRow('01'), href: '/version-' + i})));
        return t;
    };
    const tv = auto();
    for (let i = 1; i <= 3; i++) videoDetail(tv.requests[i], '<p>Unavailable.</p>');
    assert.equal(tv.requests.length, 4);
    assert.match(tv.nodes.get('#status').textContent, /Zkus jinou verzi/);

    const stopped = auto();
    stopped.remote.onCmd({action: 'key', code: 413});
    videoDetail(stopped.requests[1], '<p>Unavailable, too late.</p>');
    assert.equal(stopped.requests.length, 2);
    assert.deepEqual(stopped.opened, []);
});

test('PLAY.ER gives explicitly Czech audio precedence over subtitles, English and stray CZ letters', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    const rows = [
        {title: 'Series S02E01 CZ titulky 1080p', href: '/subtitles'},
        {title: 'Series S02E01 EN 720p', href: '/english'},
        {title: 'Series S02E01 Czek release', href: '/unrelated-tag'},
        {title: 'Series S02E01 český dabing 720p', href: '/czech-audio'},
    ];
    searchResult(tv.requests[0], rows);
    assert.match(tv.requests[1].url, /\/czech-audio$/);
    videoDetail(tv.requests[1], '<p>No sources.</p>');
    assert.match(tv.requests[2].url, /\/subtitles$/);
    videoDetail(tv.requests[2], '<p>No sources.</p>');
    assert.match(tv.requests[3].url, /\/english$/);
});

test('Czech dubbing with subtitles ranks ahead of English dubbing with Czech subtitles', () => {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'auto'});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [
        {title: 'Series S02E01 EN dabing CZ titulky 1080p', href: '/english-subtitles'},
        {title: 'Series S02E01 CZ dabing CZ titulky 1080p', href: '/czech-both'},
        {title: 'Series S02E01 český dabing 720p', href: '/czech-audio'},
    ]);
    assert.match(tv.requests[1].url, /\/czech-both$/);
    videoDetail(tv.requests[1], '<p>No sources.</p>');
    assert.match(tv.requests[2].url, /\/czech-audio$/);
    videoDetail(tv.requests[2], '<p>No sources.</p>');
    assert.match(tv.requests[3].url, /\/english-subtitles$/);
});

test('automatic Yatse playback selects the discovered Czech audio once but leaves unidentified tracks alone', () => {
    const make = (language, trackFails = false) => {
        const tracks = [
            {type: 'AUDIO', index: 1, extra_info: '{"language":"eng"}'},
            {type: 'TEXT', index: 2, extra_info: '{"language":"ces"}'},
            {type: 'AUDIO', index: 3, extra_info: JSON.stringify({track_lang: language})},
        ];
        const tv = openCatalog({remoteEnabled: true, tracks, trackFails});
        tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
        searchResult(tv.requests[0], [resultRow('01')]);
        videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/right.mp4",label:"720p"});');
        tv.prepared();
        return tv;
    };
    const tv = make('cs-CZ');
    assert.deepEqual(tv.audioSelections, [['AUDIO', 3]]);
    assert.equal(tv.remote.getState().tracks.currentaudiostream.index, 3);
    tv.remote.onCmd({action: 'track', kind: 'audio', index: 1});
    assert.deepEqual(tv.audioSelections, [['AUDIO', 3], ['AUDIO', 1]]);
    assert.equal(tv.remote.getState().tracks.currentaudiostream.index, 1);

    assert.deepEqual(make('und').audioSelections, []);
    const refused = make('ces', true);
    assert.equal(refused.remote.getState().tracks.currentaudiostream.index, 1);
    assert.equal(refused.remote.getState().playing, true);
});

test('direct playback and manual result selection preserve the player audio default', () => {
    const tracks = [{type: 'AUDIO', index: 1, extra_info: '{"language":"eng"}'},
        {type: 'AUDIO', index: 3, extra_info: '{"language":"ces"}'}];
    const direct = openCatalog({remoteEnabled: true, tracks});
    direct.remote.onCmd({action: 'play_url', title: 'Direct', url: 'https://video.prehrajto.cz/direct.mp4'});
    direct.prepared();
    assert.deepEqual(direct.audioSelections, []);
    const manual = openCatalog({remoteEnabled: true, remoteMode: 'search', tracks});
    manual.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(manual.requests[0], [resultRow('01')]);
    manual.nodes.get('#list').children[0].onclick();
    videoDetail(manual.requests[1], 'videos.push({src:"https://video.prehrajto.cz/right.mp4",label:"720p"});');
    manual.prepared();
    assert.deepEqual(manual.audioSelections, []);
});

test('Samsung remote can switch subtitles in the track menu and return to the running video', () => {
    const tv = openCatalog({remoteEnabled: true, tracks: [
        {type: 'AUDIO', index: 1, extra_info: '{"language":"eng"}'},
        {type: 'AUDIO', index: 3, extra_info: '{"language":"ces"}'},
        {type: 'TEXT', index: 5, extra_info: '{"language":"ces"}'},
    ]});
    tv.remote.onCmd({action: 'play_url', url: 'https://video.prehrajto.cz/direct.mp4'});
    tv.prepared();
    tv.key(405);
    assert.equal(tv.nodes.get('#trackPanel').style.display, 'block');
    const list = tv.nodes.get('#trackRows');
    assert.match(list.children[0].textContent, /Zvuk.*Angličtina/);
    tv.key(40);
    tv.key(13);
    assert.equal(tv.remote.getState().tracks.currentaudiostream.index, 3);
    tv.key(40);
    tv.key(40);
    tv.key(13);
    assert.equal(tv.remote.getState().tracks.currentsubtitle.index, 5);
    assert.equal(tv.remote.getState().tracks.subtitleenabled, true);
    tv.remote.onCmd({action: 'track', kind: 'subtitle', enabled: false});
    assert.deepEqual(tv.subtitleSilence, [false, true]);
    assert.match(list.children[2].textContent, /Vypnuto.*✓/);
    tv.key(10009);
    assert.equal(tv.nodes.get('#trackPanel').style.display, 'none');
    assert.equal(tv.remote.getState().playing, true);
    assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/direct.mp4']);
});

test('track names are readable on TV and still carry their original language and channel data to Yatse', () => {
    const tv = openCatalog({remoteEnabled: true, tracks: [
        {type: 'AUDIO', index: 1, extra_info: '{"language":"cs-CZ","fourCC":"aac","channels":2}'},
        {type: 'AUDIO', index: 4, extra_info: '{"language":"ces","fourCC":"ac-3","channels":6}'},
        {type: 'AUDIO', index: 5, extra_info: '{"language":"und"}'},
        {type: 'TEXT', index: 7, extra_info: '{"track_lang":"eng"}'},
    ]});
    tv.remote.onCmd({action: 'play_url', url: 'https://video.prehrajto.cz/direct.mp4'});
    tv.prepared();
    tv.key(405);
    const labels = tv.nodes.get('#trackRows').children.map(row => row.textContent);
    assert.match(labels[0], /Čeština.*AAC.*2 kan\./);
    assert.match(labels[1], /Čeština.*AC-3.*6 kan\./);
    assert.match(labels[2], /Neurčený jazyk/);
    assert.match(labels[4], /Angličtina/);
    const tracks = tv.remote.getState().tracks;
    assert.equal(tracks.audiostreams[0].name, 'Čeština');
    assert.equal(tracks.audiostreams[0].language, 'cs-CZ');
    assert.equal(tracks.audiostreams[1].codec, 'ac-3');
    assert.equal(tracks.audiostreams[1].channels, 6);
});

test('Yatse can enable the first subtitle when AVPlay has not selected one, and stale controls cannot change the next video', () => {
    const tv = openCatalog({remoteEnabled: true, tracks: [
        {type: 'AUDIO', index: 1}, {type: 'TEXT', index: 5}, {type: 'TEXT', index: 8},
    ]});
    function start(url) {
        tv.remote.onCmd({action: 'play_url', url});
        tv.prepared();
        return tv.remote.getState().playSession;
    }
    const first = start('https://video.prehrajto.cz/first.mp4');
    const enable = {action: 'track', kind: 'subtitle', enabled: true, playSession: first};
    tv.remote.onCmd(enable);
    assert.deepEqual(tv.audioSelections, [['TEXT', 5]]);
    assert.equal(tv.remote.getState().tracks.currentsubtitle.index, 5);
    assert.equal(tv.remote.getState().tracks.subtitleenabled, true);
    tv.remote.onCmd({...enable, index: 8});
    tv.remote.onCmd({...enable, enabled: false});
    tv.remote.onCmd(enable);
    assert.deepEqual(tv.audioSelections, [['TEXT', 5], ['TEXT', 8]], 'turning subtitles back on keeps the selected track');
    const next = start('https://video.prehrajto.cz/second.mp4');
    assert.notEqual(next, first);
    tv.remote.onCmd(enable);
    assert.equal(tv.remote.getState().tracks.subtitleenabled, false);
    tv.remote.onCmd({...enable, playSession: next});
    assert.equal(tv.remote.getState().tracks.subtitleenabled, true);
    assert.deepEqual(tv.audioSelections.at(-1), ['TEXT', 5]);
});

test('TV and Yatse keep all selectable tracks when AVPlay has no current stream information', () => {
    const tv = openCatalog({remoteEnabled: true, tracks: [
        {type: 'AUDIO', index: 1}, null, {type: 'AUDIO', index: 3},
        {type: 'TEXT', index: 5}, {type: 'TEXT', index: 8}, {type: 'TEXT', index: -1},
    ]});
    tv.remote.onCmd({action: 'play_url', url: 'https://video.prehrajto.cz/direct.mp4'});
    tv.prepared();
    const {trackSession} = tv.remote.getState();
    for (const reader of [() => { throw Error('current stream not found'); }, () => null]) {
        tv.setCurrentStreams(reader);
        const tracks = tv.remote.getState().tracks;
        assert.deepEqual(Array.from(tracks.audiostreams, row => row.index), [1, 3]);
        assert.deepEqual(Array.from(tracks.subtitles, row => row.index), [5, 8]);
        assert.equal(tracks.currentaudiostream.index, undefined);
    }
    tv.key(405);
    assert.equal(tv.nodes.get('#trackRows').children.length, 5, 'the Samsung remote can open the complete menu');
    tv.remote.onCmd({action: 'track', kind: 'audio', index: 3, trackSession});
    tv.remote.onCmd({action: 'track', kind: 'subtitle', enabled: true, trackSession});
    assert.deepEqual(tv.audioSelections, [['AUDIO', 3], ['TEXT', 5]]);
    assert.equal(tv.remote.getState().tracks.currentsubtitle.index, 5);
    tv.setCurrentStreams();
    assert.equal(tv.remote.getState().tracks.currentaudiostream.index, 3);
});

test('rapid Yatse track commands advance from the last selection even if AVPlay reports the old track', () => {
    const tv = openCatalog({remoteEnabled: true, lagAudio: true, tracks: [
        {type: 'AUDIO', index: 1}, {type: 'AUDIO', index: 3}, {type: 'AUDIO', index: 5},
    ]});
    tv.remote.onCmd({action: 'play_url', url: 'https://video.prehrajto.cz/direct.mp4'});
    tv.prepared();
    const state = tv.remote.getState();
    assert.equal(state.tracks.currentaudiostream.index, 1);
    const trackSession = state.trackSession;
    const advance = {action: 'track', kind: 'audio', index: 3, step: 'next', trackSession};
    tv.remote.onCmd(advance);
    tv.remote.onCmd(advance);
    tv.remote.onCmd({...advance, step: 'previous'});
    tv.remote.onCmd({...advance, trackSession: '100-1'});
    assert.deepEqual(tv.audioSelections, [['AUDIO', 3], ['AUDIO', 5], ['AUDIO', 3]]);
    assert.equal(typeof trackSession, 'string');
    assert.equal(tv.remote.getState().tracks.currentaudiostream.index, 1);
});

test('scoped Yatse Pause and Play survive lagging AVPlay state without closing the track menu', () => {
    const tv = openCatalog({remoteEnabled: true, tracks: [{type: 'AUDIO', index: 1}]});
    tv.remote.onCmd({action: 'play_url', url: 'https://video.prehrajto.cz/direct.mp4'});
    tv.prepared();
    tv.key(405);
    const {playSession} = tv.remote.getState();
    assert.match(playSession, /^play-\d+-\d+$/);
    tv.remote.onCmd({action: 'key', code: 19, playSession});
    tv.remote.onCmd({action: 'key', code: 415, playSession});
    tv.remote.onCmd({action: 'key', code: 19, playSession: 'previous-video'});
    assert.deepEqual(tv.transport, ['play', 'pause', 'play']);
    assert.equal(tv.nodes.get('#trackPanel').style.display, 'block');
});

test('cancelling a new Yatse search cannot revive the old results through paging', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Previous title'});
    searchResult(tv.requests[0], [{title: 'Previous title', href: '/previous'}], true);
    tv.remote.onCmd({action: 'search', title: 'Next title'});
    const incoming = tv.requests.at(-1);
    assert.match(incoming.url, /\/hledej\/Next%20title$/);
    tv.key(413);
    assert.equal(incoming.aborted, true);
    tv.key(427);
    assert.equal(tv.requests.length, 2);
    tv.remote.onCmd({action: 'search', title: 'Next title'});
    searchResult(tv.requests.at(-1), [{title: 'Next title', href: '/next'}]);
    assert.match(tv.nodes.get('#status').textContent, /Next title/);
});

test('automatic playback skips removed versions without retrying a rate-limited source', () => {
    for (const status of [404, 410, 429]) {
        const tv = openCatalog({remoteEnabled: true});
        tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
        searchResult(tv.requests[0], [
            resultRow('01'), {title: 'Other S02E01', href: '/wrong'}, {...resultRow('01'), href: '/fallback'},
        ]);
        tv.requests[1].status = status;
        tv.requests[1].onload();
        if (status === 429) {
            assert.equal(tv.requests.length, 2);
            assert.match(tv.nodes.get('#status').textContent, /Limit/);
        } else {
            assert.match(tv.requests[2]?.url || '', /\/fallback$/);
            videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/right.mp4",label:"720p"});');
            assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/right.mp4']);
        }
    }
});

test('PLAY.ER tries another exact match only when both players fail before starting', () => {
    for (const starts of [false, true]) {
        const tv = openCatalog({remoteEnabled: true});
        tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
        searchResult(tv.requests[0], [resultRow('01'), {title: 'Other S02E01', href: '/wrong'},
            {...resultRow('01'), href: '/fallback'}]);
        videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/first.mp4",label:"720p"});');
        tv.failPrepare();
        const html = tv.nodes.get('video');
        if (starts) html.onplaying();
        html.onerror();
        if (starts) {
            assert.equal(tv.requests.length, 2);
        } else {
            assert.match(tv.requests[2]?.url || '', /\/fallback$/);
            videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/second.mp4",label:"720p"});');
            tv.prepared();
            assert.equal(tv.remote.getState().item.episode, 1);
            assert.deepEqual(tv.opened, ['https://video.prehrajto.cz/first.mp4', 'https://video.prehrajto.cz/second.mp4']);
        }
    }
});

test('late completion from a closed Samsung player cannot end HTML fallback playback', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'play_url', title: 'Clip', url: 'https://example.test/clip.mp4'});
    tv.failPrepare();
    const video = tv.nodes.get('video');
    video.onplaying();
    tv.nativeEnded();
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.remote.getState().title, 'Clip');
    video.onended();
    assert.equal(tv.remote.getState().playing, false);
});

test('startup timeout or early completion tries only the next exact episode and preserves Trakt position and pause', () => {
    for (const failure of ['native timeout', 'HTML timeout', 'early completion']) {
        const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true});
        tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1,
            allowAutoplay: true, progress: 40});
        searchResult(tv.requests[0], [resultRow('01'), {title: 'Other S02E01', href: '/wrong'},
            {...resultRow('01'), href: '/next'}]);
        videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/first.mp4",label:"720p"});');
        const oldReady = tv.preparedHandle();
        tv.key(19);
        if (failure === 'HTML timeout') tv.failPrepare();
        if (failure === 'early completion') tv.nativeEnded();
        else tv.fireTimers(20000);
        assert.match(tv.requests[2].url, /\/next$/);
        oldReady();
        assert.deepEqual(tv.transport, []);
        videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/next.mp4",label:"720p"});');
        tv.prepared();
        tv.fireTimers(1000);
        assert.equal(tv.remote.getState().item.episode, 1);
        assert.equal(tv.remote.getState().paused, true);
        assert.deepEqual(tv.nativeSeeks, [48000]);
    }
});

test('the saved Yatse resume position remains available for a manual retry after startup times out', () => {
    const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true});
    tv.remote.onCmd({action: 'search', title: 'Movie', allowAutoplay: true, progress: 40});
    searchResult(tv.requests[0], [{title: 'Movie', href: '/one'}]);
    const detail = 'videos.push({src:"https://video.prehrajto.cz/first.mp4",label:"720p"});';
    videoDetail(tv.requests[1], detail);
    tv.fireTimers(20000);
    assert.equal(tv.remote.getState().playLoadingSession, '');
    assert.equal(tv.requests.length, 2);
    tv.nodes.get('#list').children[0].onclick();
    videoDetail(tv.requests[2], detail);
    tv.prepared();
    tv.fireTimers(1000);
    assert.deepEqual(tv.nativeSeeks, [48000]);
});

test('a premature Samsung completion resumes the same video through HTML', () => {
    const tv = openCatalog({remoteEnabled: true});
    const url = 'https://example.test/clip.mp4';
    tv.remote.onCmd({action: 'play_url', title: 'Clip', url});
    tv.prepared();
    tv.setTime(47000);
    tv.nativeEnded();
    const video = tv.nodes.get('video');
    assert.equal(video.src, url);
    video.currentTime = 0;
    video.duration = 120;
    video.onplaying();
    assert.equal(video.currentTime, 47);
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.remote.getState().title, 'Clip');
});

test('a normal Samsung end does not retry when the clock resets or the duration is unavailable', () => {
    for (const [time, duration] of [[119000, 120000], [0, 120000], [47000, 0]]) {
        const tv = openCatalog({remoteEnabled: true});
        tv.setDuration(duration);
        tv.remote.onCmd({action: 'play_url', url: 'https://example.test/clip.mp4'});
        tv.prepared();
        tv.setTime(time);
        tv.nativeEnded();
        assert.equal(tv.remote.getState().playing, false);
        assert.equal(tv.nodes.get('video').src, undefined);
    }
});

test('an early HTML end saves the actual Trakt progress while a normal end saves completion', () => {
    for (const [second, percent] of [[48, 40], [119, 100]]) {
        const scrobbles = [];
        const tv = openCatalog({remoteEnabled: true, traktMock: {
            isSignedIn: () => true, getAuth: () => ({}), parseTitle: title => ({title}),
            resolveMedia(info, done) { done({...info, traktType: 'movie', traktIds: {trakt: 42}}); },
            scrobble(action, _media, progress) { scrobbles.push([action, progress]); },
        }});
        tv.remote.onCmd({action: 'play_url', title: 'Clip', url: 'https://example.test/clip.mp4'});
        tv.failPrepare();
        const video = tv.nodes.get('video');
        video.duration = 120;
        video.currentTime = 0;
        video.onplaying();
        video.currentTime = second;
        video.onended();
        assert.equal(tv.remote.getState().playing, false);
        assert.deepEqual(scrobbles.at(-1), ['stop', percent]);
        if (percent < 100) assert.match(tv.nodes.get('#status').textContent, /před koncem/);
    }
});

test('PLAY.ER resumes the same video at the Samsung position after switching engines', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'play_url', title: 'Clip', url: 'https://example.test/clip.mp4'});
    tv.prepared();
    tv.nativeErrorAt(47000);
    const video = tv.nodes.get('video');
    video.currentTime = 0;
    video.duration = 120;
    video.onplaying();
    assert.equal(video.currentTime, 47);
    assert.equal(tv.remote.getState().time, 47);
    assert.equal(tv.remote.getState().title, 'Clip');
    video.currentTime = 50;
    video.onplaying();
    assert.equal(video.currentTime, 50, 'later playing notifications do not seek backwards');
});

test('PLAY.ER keeps a recent pause when AVPlay fails before reporting its new state', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'play_url', title: 'Clip', url: 'https://example.test/clip.mp4'});
    tv.prepared();
    tv.key(19);
    assert.equal(tv.transport.at(-1), 'pause');
    tv.nativeErrorAt(47000);
    const video = tv.nodes.get('video');
    video.duration = 120;
    video.onplaying();
    assert.equal(video.currentTime, 47);
    assert.equal(tv.remote.getState().paused, true);
    tv.key(415);
    assert.equal(tv.remote.getState().paused, false);
});

test('PLAY.ER bounds the wait for HTML playback after an AVPlay failure mid-video', () => {
    for (const starts of [false, true]) {
        const tv = openCatalog({remoteEnabled: true});
        tv.remote.onCmd({action: 'play_url', title: 'Clip', url: 'https://example.test/clip.mp4'});
        tv.prepared();
        tv.nativeErrorAt(47000);
        const video = tv.nodes.get('video');
        if (starts) video.onplaying();
        tv.fireTimers(20000);
        assert.equal(video.style.display, starts ? 'block' : 'none');
        if (!starts) assert.match(tv.nodes.get('#status').textContent, /se nespustilo/);
    }
});

test('Trakt in-progress specials display and search the actual season zero episode', () => {
    let loaded;
    const scrobbles = [];
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        isSignedIn: () => true,
        getAuth: () => ({}),
        parseTitle: () => ({title: 'Series', isSeries: true, season: 0, episode: 1}),
        resolveMedia(info, done) { done({...info, traktType: 'show'}); },
        scrobble(action, media) { scrobbles.push({action, season: media.season, episode: media.episode}); },
        loadInProgress(_force, done) { loaded = done; },
    }});
    for (let i = 0; i < 5; i++) tv.key(39);
    loaded(null, [{u: '/trakt/show/42', n: 'Series', y: '2020', series: true,
        traktIds: {trakt: 42}, season: 0, episode: 1, epTitle: 'Special', progress: 40}]);
    assert.match(tv.nodes.get('#titles').children[0].children[0].textContent, /S00E01.*40%/);
    const summary = tv.nodes.get('#summary');
    assert.match(summary.children[1].children[2].textContent, /S00E01.*Special/);
    assert.match(summary.children[3].innerHTML, /POKRAČOVAT S00E01/);
    tv.key(13);
    assert.match(tv.requests[0].url, /\/hledej\/Series%20S00E01$/);
    searchResult(tv.requests[0], [{title: 'Series S00E01', href: '/special'}]);
    tv.nodes.get('#list').children[0].onclick();
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/special.mp4",label:"720p"});');
    tv.prepared();
    assert.equal(tv.remote.getState().item.season, 0);
    assert.equal(tv.remote.getState().item.episode, 1);
    assert.deepEqual(scrobbles, [{action: 'start', season: 0, episode: 1}]);
});

test('the episode picker permits season zero', () => {
    const tv = openCatalog({remoteEnabled: true, series: [{u: '/film/series', n: 'Series', y: '2020', series: true}]});
    tv.key(39);
    tv.key(13);
    tv.key(37);
    tv.key(37);
    tv.key(40);
    assert.equal(tv.nodes.get('#pop').children[1].textContent, 'Řada  00');
    tv.nodes.get('#pop').children[3].onclick();
    assert.match(tv.requests[0].url, /\/hledej\/Series%20S00E01$/);
});

test('a missing Trakt season opens the picker instead of guessing a special', () => {
    let loaded;
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}),
        loadInProgress(_force, done) { loaded = done; },
    }});
    for (let i = 0; i < 5; i++) tv.key(39);
    loaded(null, [{u: '/trakt/show/43', n: 'Series', y: '2020', series: true,
        season: 0, seasonKnown: false, episode: 1, progress: 40}]);
    tv.key(13);
    assert.equal(tv.requests.length, 0);
    assert.equal(tv.nodes.get('#pop').children[1].textContent, 'Řada  01');
});

test('Trakt next episode may suggest a season zero special', () => {
    const tv = openCatalog({remoteEnabled: true,
        series: [{u: '/trakt/show/42', n: 'Series', y: '2020', series: true, traktIds: {trakt: 42}}],
        traktMock: {
            isSignedIn: () => true, getAuth: () => ({}),
            getShowNextEpisode(_id, done) { done({season: 0, number: 2}); },
        },
    });
    tv.key(39);
    tv.key(13);
    assert.equal(tv.nodes.get('#pop').children[1].textContent, 'Řada  00');
    assert.equal(tv.nodes.get('#pop').children[2].textContent, 'Díl  02');
    tv.nodes.get('#pop').children[3].onclick();
    assert.match(tv.requests[0].url, /\/hledej\/Series%20S00E02$/);
});

function playTrackedResult(item, title) {
    let loaded;
    const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}),
        resolveMedia(_info, done) { done(null); },
        loadInProgress(_force, done) { loaded = done; },
    }});
    for (let i = 0; i < 5; i++) tv.key(39);
    loaded(null, [item]);
    tv.key(13);
    if (item.series && item.seasonKnown === false) tv.nodes.get('#pop').children[3].onclick();
    searchResult(tv.requests[0], [{title, href: '/result'}]);
    tv.nodes.get('#list').children[0].onclick();
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/result.mp4",label:"720p"});');
    tv.prepared();
    tv.fireTimers(1000);
    return tv.nativeSeeks;
}

test('Trakt resume seeks only the matching film or episode chosen on TV', () => {
    const show = {u: '/trakt/show/1', n: 'Series', y: '2020', series: true,
        season: 2, episode: 1, progress: 40};
    assert.deepEqual(playTrackedResult(show, 'Series S02E01 CZ 1080p'), [48000]);
    assert.deepEqual(playTrackedResult(show, 'Series S02E02 CZ 1080p'), []);
    assert.deepEqual(playTrackedResult(show, 'Other S02E01 CZ 1080p'), []);
    const translated = {...show, n: 'Seriál', origTitle: 'Series', alt: 'Alternative'};
    assert.deepEqual(playTrackedResult(translated, 'Alternative S02E01 CZ'), [48000]);
    const movie = {u: '/trakt/movie/2', n: 'Film', y: '2020', series: false, progress: 40};
    assert.deepEqual(playTrackedResult(movie, 'Film 2020 1080p'), [48000]);
    assert.deepEqual(playTrackedResult(movie, 'Film 2 2020 1080p'), []);
    assert.deepEqual(playTrackedResult(movie, 'Film 2021 1080p'), []);
});

test('Trakt resume does not guess which episode an unknown season belongs to', () => {
    const show = {u: '/trakt/show/3', n: 'Series', y: '2020', series: true,
        season: 0, seasonKnown: false, episode: 1, progress: 40};
    assert.deepEqual(playTrackedResult(show, 'Series S01E01 CZ'), []);
});

test('Yatse resume still seeks only a matching selected result', () => {
    function play(title) {
        const tv = openCatalog({remoteEnabled: true, remoteMode: 'search', captureWindowTimers: true});
        tv.remote.onCmd({action: 'search', title: 'Film', year: '2020', progress: 40});
        searchResult(tv.requests[0], [{title, href: '/result'}]);
        tv.nodes.get('#list').children[0].onclick();
        videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/result.mp4",label:"720p"});');
        tv.prepared();
        tv.fireTimers(1000);
        return tv.nativeSeeks;
    }
    assert.deepEqual(play('Film 2020 1080p'), [48000]);
    assert.deepEqual(play('Film 2 2020 1080p'), []);
});

function titleParser() {
    const context = vm.createContext({localStorage: {getItem: () => null, setItem() {}}});
    vm.runInContext(fs.readFileSync(require.resolve('../trakt.js'), 'utf8'), context);
    return context.trakt.parseTitle;
}

function manualYatseSelection(command, title, resolvedTitle) {
    const infos = [], scrobbles = [], parseTitle = titleParser();
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'search', traktMock: {
        isSignedIn: () => true, getAuth: () => ({}), parseTitle,
        resolveMedia(info, done) {
            infos.push(info);
            done({traktType: info.isSeries ? 'show' : 'movie',
                traktIds: info.traktIds || {trakt: 99}, title: resolvedTitle || info.title,
                year: info.year, season: info.season, episode: info.episode});
        },
        scrobble(action, media) { scrobbles.push({action, id: media.traktIds.trakt, title: media.title,
            season: media.season, episode: media.episode}); },
    }});
    tv.remote.onCmd({...command, action: 'search'});
    searchResult(tv.requests[0], [{title, href: '/chosen', thumb: ''}]);
    tv.nodes.get('#list').children[0].onclick();
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/chosen.mp4",label:"720p"});');
    tv.prepared();
    return {infos, scrobbles, state: tv.remote.getState()};
}

test('manual Yatse movie selection scrobbles the chosen title, not the searched movie', () => {
    const command = {title: 'Original', year: '2020', id: 41, traktIds: {trakt: 41},
        poster: 'https://example.test/original.jpg'};
    const match = manualYatseSelection(command, 'Original 2020 1080p');
    assert.equal(match.scrobbles[0].id, 41);
    assert.equal(match.state.item.id, 41);
    assert.equal(match.state.item.poster, command.poster);
    const other = manualYatseSelection(command, 'Other 2021 1080p');
    assert.equal(other.infos[0].title, 'Other');
    assert.equal(other.infos[0].traktIds, undefined);
    assert.equal(other.scrobbles[0].id, 99);
    assert.equal(other.state.item.id, 0);
    assert.equal(other.state.item.title, 'Other 2021 1080p');
    assert.equal(other.state.item.poster, '');
    assert.equal(other.state.item.year, '2021');
});

test('manual Yatse episode selection keeps the chosen show instead of the requested show', () => {
    const command = {title: 'Series', isSeries: true, season: 2, episode: 1,
        id: 41, epTitle: 'Original episode', traktIds: {trakt: 41}, poster: 'https://example.test/original.jpg'};
    const other = manualYatseSelection(command, 'Other S02E01 1080p');
    assert.equal(other.infos[0].title, 'Other');
    assert.equal(other.infos[0].traktIds, undefined);
    assert.equal(other.scrobbles[0].id, 99);
    assert.equal(other.state.item.id, 0);
    assert.equal(other.state.item.showtitle, 'Other');
    assert.equal(other.state.item.title, 'Other S02E01 1080p');
    assert.equal(other.state.item.poster, '');
    assert.equal(other.state.show, 'Other');
    assert.equal(other.state.item.season, 2);
    assert.equal(other.state.item.episode, 1);
});

test('unrelated Trakt resolution cannot scrobble a manually selected video', () => {
    const other = manualYatseSelection({title: 'Original', year: '2020', traktIds: {trakt: 41}},
        'Other 2021 1080p', 'Unrelated');
    assert.equal(other.scrobbles.length, 0);
});

test('a different episode of the same catalog show uses the show ID and the selected episode number', () => {
    let loaded;
    const infos = [], scrobbles = [], parseTitle = titleParser();
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}), parseTitle,
        loadInProgress(_force, done) { loaded = done; },
        resolveMedia(info, done) { infos.push(info); done({...info, traktType: 'show'}); },
        scrobble(action, info) { scrobbles.push({action, id: info.traktIds.trakt, season: info.season, episode: info.episode}); },
    }});
    for (let i = 0; i < 5; i++) tv.key(39);
    loaded(null, [{u: '/trakt/show/41', n: 'Series', y: '2020', series: true,
        traktIds: {trakt: 41}, season: 2, episode: 1, epTitle: 'First', poster: 'https://example.test/show.jpg'}]);
    tv.key(13);
    searchResult(tv.requests[0], [{title: 'Series S02E02 1080p', href: '/second'}]);
    tv.nodes.get('#list').children[0].onclick();
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/second.mp4",label:"720p"});');
    tv.prepared();
    assert.equal(infos[0].traktIds.trakt, 41);
    assert.deepEqual(scrobbles, [{action: 'start', id: 41, season: 2, episode: 2}]);
    assert.equal(tv.remote.getState().item.showtitle, 'Series');
    assert.equal(tv.remote.getState().item.episode, 2);
    assert.equal(tv.remote.getState().item.poster, 'https://example.test/show.jpg');
});

test('a multi-episode result does not guess one Trakt episode', () => {
    let loaded;
    const infos = [], parseTitle = titleParser();
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}), parseTitle,
        loadInProgress(_force, done) { loaded = done; },
        resolveMedia(info) { infos.push(info); },
    }});
    for (let i = 0; i < 5; i++) tv.key(39);
    loaded(null, [{u: '/trakt/show/41', n: 'Series', y: '2020', series: true,
        traktIds: {trakt: 41}, season: 2, episode: 1}]);
    tv.key(13);
    searchResult(tv.requests[0], [{title: 'Series S02E01-E02 1080p', href: '/double'}]);
    tv.nodes.get('#list').children[0].onclick();
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/double.mp4",label:"720p"});');
    tv.prepared();
    assert.equal(infos.length, 0);
    assert.equal(tv.remote.getState().item.type, 'unknown');
    assert.equal(tv.remote.getState().item.id, 0);
});

test('direct multi-episode and invalid episode names never guess a Trakt item', () => {
    for (const title of ['Series S02E01-E02', 'Series S02E01E02', 'Series S02E01/E02',
        'Series S02E01–02', 'Series S00E00']) {
        const infos = [], parseTitle = titleParser();
        const tv = openCatalog({remoteEnabled: true, traktMock: {
            isSignedIn: () => true, getAuth: () => ({}), parseTitle,
            resolveMedia(info) { infos.push(info); },
        }});
        tv.remote.onCmd({action: 'play_url', title, url: 'https://video.prehrajto.cz/example.mp4'});
        tv.prepared();
        assert.equal(infos.length, 0, title);
        assert.equal(tv.remote.getState().item.type, 'unknown', title);
    }
});

test('a same-named series remake does not inherit the original Trakt ID', () => {
    const command = {title: 'Series', year: '2020', isSeries: true, season: 2, episode: 1,
        id: 41, traktIds: {trakt: 41}, poster: 'https://example.test/original.jpg'};
    const remake = manualYatseSelection(command, 'Series 2021 S02E01 1080p');
    assert.equal(remake.infos[0].traktIds, undefined);
    assert.equal(remake.scrobbles[0].id, 99);
    assert.equal(remake.state.item.year, '2021');
    assert.equal(remake.state.item.poster, '');
});

test('a matching alternate series title retains its catalog artwork and Trakt ID', () => {
    const command = {title: 'Seriál', altTitle: 'Series', year: '2020', isSeries: true,
        season: 2, episode: 1, id: 41, traktIds: {trakt: 41}, poster: 'https://example.test/show.jpg'};
    const match = manualYatseSelection(command, 'Series S02E01 1080p');
    assert.equal(match.scrobbles[0].id, 41);
    assert.equal(match.state.item.id, 41);
    assert.equal(match.state.item.poster, command.poster);
    assert.equal(match.state.item.showtitle, 'Seriál');
});

function pendingTrackedResume(options = {}) {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'search', captureWindowTimers: true, ...options});
    tv.remote.onCmd({action: 'search', title: 'Film', year: '2020', progress: 40});
    searchResult(tv.requests[0], [{title: 'Film 2020 1080p', href: '/film'}]);
    tv.nodes.get('#list').children[0].onclick();
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/film.mp4",label:"720p"});');
    tv.prepared();
    return tv;
}

test('a manual TV or Yatse seek cancels the delayed Trakt resume', () => {
    const commands = [
        tv => tv.key(39),
        tv => tv.remote.onCmd({action: 'seek_sec', sec: 30}),
        tv => tv.remote.onCmd({action: 'seek_pct', pct: 25}),
        tv => tv.remote.onCmd({action: 'seek_delta', sec: 30}),
    ];
    for (const command of commands) {
        const tv = pendingTrackedResume();
        command(tv);
        tv.fireTimers(240);
        const expected = tv.nativeSeeks.slice();
        assert.equal(expected.length, 1);
        tv.fireTimers(1000);
        assert.deepEqual(tv.nativeSeeks, expected);
    }
});

test('a manual seek cancels a resume waiting for the duration', () => {
    const tv = pendingTrackedResume();
    tv.setDuration(0);
    tv.fireTimers(1000);
    tv.setDuration(120000);
    tv.remote.onCmd({action: 'seek_sec', sec: 30});
    tv.fireTimers(240);
    tv.fireTimers(600);
    assert.deepEqual(tv.nativeSeeks, [30000]);
});

test('manual seek wins even when the automatic resume seek is still in progress', () => {
    const tv = pendingTrackedResume({delaySeek: true});
    tv.fireTimers(1000);
    assert.deepEqual(tv.nativeSeeks, [48000]);
    tv.remote.onCmd({action: 'seek_sec', sec: 30});
    tv.fireTimers(240);
    tv.finishSeek();
    assert.deepEqual(tv.nativeSeeks, [48000, 30000]);
    tv.finishSeek();
});

test('pausing does not cancel a pending Trakt resume', () => {
    const tv = pendingTrackedResume();
    tv.key(19);
    tv.fireTimers(1000);
    assert.deepEqual(tv.nativeSeeks, [48000]);
});

test('an unavailable manual seek keeps the pending Trakt resume', () => {
    const tv = pendingTrackedResume();
    tv.setDuration(0);
    tv.key(39);
    tv.setDuration(120000);
    tv.fireTimers(1000);
    assert.deepEqual(tv.nativeSeeks, [48000]);
});

test('Yatse pause and play commands during preparation apply to the current video', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'play_url', title: 'Clip', url: 'https://video.prehrajto.cz/clip.mp4'});
    const session = tv.remote.getState().playSession;
    assert.match(session, /^play-\d+-\d+$/);
    tv.remote.onCmd({action: 'key', code: 19, playSession: session});
    assert.equal(tv.remote.getState().paused, true);
    tv.remote.onCmd({action: 'key', code: 415, playSession: session});
    assert.equal(tv.remote.getState().paused, false);
    tv.remote.onCmd({action: 'key', code: 19, playSession: session});
    tv.prepared();
    assert.deepEqual(tv.transport, ['play', 'pause']);
    assert.equal(tv.remote.getState().paused, true);
    assert.equal(tv.remote.getState().playSession, session);
});

test('a TV pause during preparation starts the Trakt scrobble paused', () => {
    const actions = [];
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}),
        resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(action) { actions.push(action); },
    }});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1,
        traktIds: {trakt: 42}, allowAutoplay: true});
    searchResult(tv.requests[0], [resultRow('01')]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/clip.mp4",label:"720p"});');
    tv.key(19);
    tv.prepared();
    assert.deepEqual(actions, ['pause']);
    assert.deepEqual(tv.transport, ['play', 'pause']);
});

test('a pause stays with its video and is discarded on Stop or a new selection', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'play_url', title: 'First', url: 'https://video.prehrajto.cz/first.mp4'});
    const oldSession = tv.remote.getState().playSession;
    const oldReady = tv.preparedHandle();
    tv.remote.onCmd({action: 'key', code: 19, playSession: oldSession});
    tv.remote.onCmd({action: 'key', code: 413, playSession: oldSession});
    oldReady();
    assert.deepEqual(tv.transport, []);
    tv.remote.onCmd({action: 'play_url', title: 'Second', url: 'https://video.prehrajto.cz/second.mp4'});
    const nextSession = tv.remote.getState().playSession;
    assert.notEqual(nextSession, oldSession);
    tv.remote.onCmd({action: 'key', code: 19, playSession: oldSession});
    tv.prepared();
    assert.deepEqual(tv.transport, ['play']);
    assert.equal(tv.remote.getState().paused, false);
});

test('pause intent follows playback into the HTML fallback and remains changeable', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'play_url', title: 'Clip', url: 'https://video.prehrajto.cz/clip.mp4'});
    const session = tv.remote.getState().playSession;
    tv.remote.onCmd({action: 'key', code: 19, playSession: session});
    tv.failPrepare();
    assert.equal(tv.remote.getState().playSession, session);
    tv.nodes.get('video').onplaying();
    assert.equal(tv.nodes.get('video').paused, true);
    assert.equal(tv.remote.getState().paused, true);

    const second = openCatalog({remoteEnabled: true});
    second.remote.onCmd({action: 'play_url', title: 'Clip', url: 'https://video.prehrajto.cz/clip.mp4'});
    const secondSession = second.remote.getState().playSession;
    second.prepared();
    second.remote.onCmd({action: 'key', code: 19, playSession: secondSession});
    second.nativeErrorAt(50000);
    assert.equal(second.remote.getState().playSession, secondSession);
    second.remote.onCmd({action: 'key', code: 415, playSession: secondSession});
    second.nodes.get('video').onplaying();
    assert.equal(second.nodes.get('video').paused, false);
    assert.equal(second.remote.getState().paused, false);
});

test('startup pause survives automatic retry of the next playable version', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [resultRow('01'), {...resultRow('01'), href: '/missing'},
        {...resultRow('01'), href: '/next'}]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/first.mp4",label:"720p"});');
    tv.key(19);
    tv.failPrepare();
    tv.nodes.get('video').onerror();
    tv.requests[2].status = 404;
    tv.requests[2].responseText = '';
    tv.requests[2].onload();
    assert.match(tv.requests[3].url, /\/next$/);
    videoDetail(tv.requests[3], 'videos.push({src:"https://video.prehrajto.cz/next.mp4",label:"720p"});');
    tv.prepared();
    assert.deepEqual(tv.transport, ['play', 'pause']);
    assert.equal(tv.remote.getState().paused, true);
});

function startingTrackedResume(options = {}) {
    const tv = openCatalog({remoteEnabled: true, remoteMode: 'search', captureWindowTimers: true, ...options});
    tv.remote.onCmd({action: 'search', title: 'Film', year: '2020', progress: 40});
    searchResult(tv.requests[0], [{title: 'Film 2020 1080p', href: '/film'}]);
    tv.nodes.get('#list').children[0].onclick();
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/film.mp4",label:"720p"});');
    return tv;
}

test('Yatse seeks during preparation apply the latest target instead of Trakt resume', () => {
    const tv = startingTrackedResume();
    const session = tv.remote.getState().playSession;
    tv.remote.onCmd({action: 'seek_sec', sec: 30, playSession: session});
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: session});
    const pending = tv.remote.getState();
    assert.equal(pending.seekPending, true);
    assert.equal(pending.time, 70);
    assert.equal(pending.duration, 0);
    assert.deepEqual(tv.nativeSeeks, [], 'the reported seek is still pending until preparation');
    tv.prepared();
    tv.fireTimers(240);
    tv.fireTimers(1000);
    assert.deepEqual(tv.nativeSeeks, [70000]);
    assert.equal(tv.remote.getState().seekPending, false);
});

test('preparation queues percentage and physical remote jumps in order with bounds', () => {
    const tv = startingTrackedResume();
    const session = tv.remote.getState().playSession;
    tv.remote.onCmd({action: 'seek_pct', pct: 25, playSession: session});
    tv.key(427); // +300 seconds, bounded to duration - 1
    tv.key(37); // -60 seconds from the bound
    tv.prepared();
    tv.fireTimers(240);
    tv.fireTimers(1000);
    assert.deepEqual(tv.nativeSeeks, [59000]);
});

test('a queued seek waits for duration and accepts a newer target during the wait', () => {
    const tv = startingTrackedResume();
    const session = tv.remote.getState().playSession;
    tv.remote.onCmd({action: 'seek_sec', sec: 30, playSession: session});
    tv.setDuration(0);
    tv.prepared();
    assert.equal(tv.remote.getState().seekPending, true);
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: session});
    tv.fireTimers(1000);
    tv.setDuration(120000);
    tv.fireTimers(600);
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [70000]);
    assert.equal(tv.remote.getState().seekPending, false);
});

test('Yatse seeks during a temporary duration loss are applied when duration returns', () => {
    for (const cmd of [{action: 'seek_sec', sec: 70}, {action: 'seek_pct', pct: 50},
                       {action: 'seek_delta', sec: 15}]) {
        const tv = startingTrackedResume();
        tv.prepared();
        tv.setTime(30000);
        assert.equal(tv.remote.getState().duration, 120);
        tv.setDuration(0);
        tv.remote.onCmd({...cmd, playSession: tv.remote.getState().playSession});
        assert.equal(tv.remote.getState().seekPending, true, cmd.action);
        tv.fireTimers(240);
        assert.deepEqual(tv.nativeSeeks, []);
        tv.setDuration(120000);
        tv.fireTimers(600);
        tv.fireTimers(240);
        assert.deepEqual(tv.nativeSeeks, [{seek_sec: 70000, seek_pct: 60000, seek_delta: 45000}[cmd.action]]);
    }
});

test('Stop and replacement discard a queued startup seek', () => {
    const tv = startingTrackedResume();
    const oldSession = tv.remote.getState().playSession;
    const oldReady = tv.preparedHandle();
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: oldSession});
    tv.remote.onCmd({action: 'key', code: 413, playSession: oldSession});
    oldReady();
    tv.remote.onCmd({action: 'play_url', title: 'New', url: 'https://video.prehrajto.cz/new.mp4'});
    tv.remote.onCmd({action: 'seek_sec', sec: 50, playSession: oldSession});
    tv.prepared();
    tv.fireTimers(240);
    tv.fireTimers(1000);
    assert.deepEqual(tv.nativeSeeks, []);
    assert.equal(tv.remote.getState().seekPending, false);
});

test('startup seek follows video into HTML fallback', () => {
    const tv = startingTrackedResume();
    const session = tv.remote.getState().playSession;
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: session});
    tv.failPrepare();
    const video = tv.nodes.get('video');
    video.duration = 120;
    video.onplaying();
    tv.fireTimers(240);
    tv.fireTimers(1000);
    assert.equal(video.currentTime, 70);
    assert.equal(tv.remote.getState().seekPending, false);
});

test('PLAY.ER drains rapid mixed seeks outside the native seek callback', () => {
    for (const failed of [false, true]) {
        const tv = startingTrackedResume({delaySeek: true});
        tv.prepared();
        tv.setDuration(600000);
        tv.setTime(10000);
        const {playSession} = tv.remote.getState();
        tv.remote.onCmd({action: 'seek_sec', sec: 40, playSession});
        tv.fireTimers(240);
        tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession});
        tv.key(417);
        tv.fireTimers(240);
        assert.deepEqual(tv.nativeSeeks, [40000]);

        tv.finishSeek(false, failed);
        assert.deepEqual(tv.reentrantTransport, [], 'do not seek from within the native completion callback');
        assert.deepEqual(tv.nativeSeeks, [40000]);
        assert.equal(tv.remote.getState().seekPending, true);
        tv.fireTimers(0);
        assert.deepEqual(tv.nativeSeeks, [40000, 130000]);

        tv.setTime(130000);
        tv.finishSeek();
        assert.equal(tv.remote.getState().time, 130);
        assert.equal(tv.remote.getState().seekPending, false);
    }
});

test('confirmed native seek keeps Yatse at the target while the Samsung clock catches up', () => {
    const tv = startingTrackedResume({delaySeek: true});
    tv.prepared();
    tv.setDuration(600000);
    tv.setTime(10000);
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: tv.remote.getState().playSession});
    tv.fireTimers(240);
    tv.finishSeek();
    assert.equal(tv.remote.getState().time, 70);
    assert.equal(tv.remote.getState().seekPending, false);

    tv.key(417);
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [70000, 130000], 'the next jump uses the acknowledged position');
    tv.finishSeek();
    tv.failTime(true);
    assert.equal(tv.remote.getState().time, 130);
    tv.failTime(false);
    tv.setTime(129000);
    assert.equal(tv.remote.getState().time, 129, 'the fresh native position supersedes the target');
});

test('a native seek clock hold expires, follows playback to HTML fallback, or is skipped on failure', () => {
    for (const outcome of ['expiry', 'fallback', 'failure']) {
        const tv = startingTrackedResume({delaySeek: true});
        tv.prepared();
        tv.setTime(10000);
        tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: tv.remote.getState().playSession});
        tv.fireTimers(240);
        tv.finishSeek(true, outcome === 'failure');
        assert.equal(tv.remote.getState().time, outcome === 'failure' ? 10 : 70);
        if (outcome === 'fallback') {
            tv.nativeErrorAt(10000);
            const video = tv.nodes.get('video');
            video.duration = 120;
            video.onplaying();
            assert.equal(video.currentTime, 70);
        } else if (outcome === 'expiry') {
            tv.advanceClock(1500);
            assert.equal(tv.remote.getState().time, 10, 'a clock that never catches up eventually wins');
        }
    }
});

test('Stop clears a follow-up seek waiting for the native callback to return', () => {
    const tv = startingTrackedResume({delaySeek: true});
    tv.prepared();
    const {playSession} = tv.remote.getState();
    tv.remote.onCmd({action: 'seek_sec', sec: 40, playSession});
    tv.fireTimers(240);
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession});
    tv.finishSeek(false);
    tv.remote.onCmd({action: 'key', code: 413, playSession});
    tv.fireTimers(0);
    assert.deepEqual(tv.nativeSeeks, [40000]);
});

test('HTML fallback preserves the newest unfinished seek and ignores a late native callback', () => {
    const tv = startingTrackedResume({delaySeek: true});
    const session = tv.remote.getState().playSession;
    tv.prepared();
    tv.remote.onCmd({action: 'seek_sec', sec: 40, playSession: session});
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [40000]);
    tv.nativeErrorAt(10000);
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: session});
    const video = tv.nodes.get('video');
    video.duration = 120;
    video.onplaying();
    tv.fireTimers(240);
    tv.finishSeek();
    assert.equal(video.currentTime, 70);
    assert.equal(tv.remote.getState().seekPending, false);
});

test('startup seek survives automatic retry of a missing video version', () => {
    const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [resultRow('01'), {...resultRow('01'), href: '/missing'},
        {...resultRow('01'), href: '/next'}]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/first.mp4",label:"720p"});');
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: tv.remote.getState().playSession});
    tv.failPrepare();
    tv.nodes.get('video').onerror();
    tv.requests[2].status = 404;
    tv.requests[2].responseText = '';
    tv.requests[2].onload();
    videoDetail(tv.requests[3], 'videos.push({src:"https://video.prehrajto.cz/next.mp4",label:"720p"});');
    tv.prepared();
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [70000]);
});

test('queued seek preserves a startup pause in Trakt even if AVPlay state lags', () => {
    const actions = [];
    const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}),
        resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(action) { actions.push(action); },
    }});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1,
        traktIds: {trakt: 42}, allowAutoplay: true});
    searchResult(tv.requests[0], [resultRow('01')]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/clip.mp4",label:"720p"});');
    const session = tv.remote.getState().playSession;
    tv.remote.onCmd({action: 'key', code: 19, playSession: session});
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: session});
    tv.prepared();
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [70000]);
    assert.deepEqual(actions, ['pause', 'pause']);
});

test('a queued seek expires cleanly if duration never becomes available', () => {
    const tv = startingTrackedResume();
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: tv.remote.getState().playSession});
    tv.setDuration(0);
    tv.prepared();
    for (let i = 0; i < 13; i++) tv.fireTimers(600);
    tv.fireTimers(1000);
    assert.equal(tv.remote.getState().seekPending, false);
    assert.deepEqual(tv.nativeSeeks, []);
    assert.match(tv.nodes.get('#hud').textContent, /Délka videa/);
});

test('stopping while queued seek waits for duration prevents a later seek in the next video', () => {
    const tv = startingTrackedResume();
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: tv.remote.getState().playSession});
    tv.setDuration(0);
    tv.prepared();
    tv.key(413);
    tv.remote.onCmd({action: 'play_url', title: 'New', url: 'https://video.prehrajto.cz/new.mp4'});
    tv.setDuration(120000);
    tv.prepared();
    tv.fireTimers(600);
    tv.fireTimers(240);
    assert.equal(tv.remote.getState().seekPending, false);
    assert.deepEqual(tv.nativeSeeks, []);
});

test('a delayed Trakt resume survives fallback before the timer fires', () => {
    const tv = startingTrackedResume();
    tv.prepared();
    tv.nativeErrorAt(10000);
    const video = tv.nodes.get('video');
    video.duration = 120;
    video.onplaying();
    tv.fireTimers(1000);
    assert.equal(video.currentTime, 48);
});

test('a Trakt resume waiting for duration survives player fallback', () => {
    const tv = startingTrackedResume();
    tv.prepared();
    tv.setDuration(0);
    tv.fireTimers(1000);
    tv.nativeErrorAt(10000);
    const video = tv.nodes.get('video');
    video.duration = 120;
    video.onplaying();
    tv.fireTimers(1000);
    assert.equal(video.currentTime, 48);
});

test('a late retry from the previous video cannot cancel the new video seek', () => {
    const tv = startingTrackedResume();
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: tv.remote.getState().playSession});
    tv.setDuration(0);
    tv.prepared();
    const staleRetry = tv.timerHandle(600);
    assert.equal(typeof staleRetry, 'function');
    tv.key(413);
    tv.remote.onCmd({action: 'play_url', title: 'New', url: 'https://video.prehrajto.cz/new.mp4'});
    tv.remote.onCmd({action: 'seek_sec', sec: 30, playSession: tv.remote.getState().playSession});
    tv.prepared();
    staleRetry();
    tv.setDuration(120000);
    tv.fireTimers(600);
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [30000]);
    assert.equal(tv.remote.getState().seekPending, false);
});

test('a queued absolute seek remains in seconds if reported duration changes', () => {
    const tv = startingTrackedResume();
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: tv.remote.getState().playSession});
    tv.setDurationSequence([120000, 120000, 180000]);
    tv.prepared();
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [70000]);
});

test('an immediate absolute Yatse seek stays in seconds when duration changes', () => {
    const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true});
    tv.remote.onCmd({action: 'play_url', title: 'Clip', url: 'https://video.prehrajto.cz/clip.mp4'});
    tv.prepared();
    tv.setDurationSequence([120000, 180000]);
    tv.remote.onCmd({action: 'seek_sec', sec: 70, playSession: tv.remote.getState().playSession});
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [70000]);
});

test('Yatse pause during automatic search or source loading follows the selected video', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    const loading = tv.remote.getState().playLoadingSession;
    assert.match(loading, /^load-\d+-\d+$/);
    assert.equal(tv.remote.getState().playing, false);
    tv.remote.onCmd({action: 'key', code: 19, playLoadingSession: loading});
    assert.equal(tv.remote.getState().playLoadingPaused, true);
    searchResult(tv.requests[0], [resultRow('01')]);
    tv.remote.onCmd({action: 'key', code: 415, playLoadingSession: loading});
    tv.remote.onCmd({action: 'key', code: 19, playLoadingSession: loading});
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/clip.mp4",label:"720p"});');
    tv.prepared();
    assert.deepEqual(tv.transport, ['play', 'pause']);
    assert.equal(tv.remote.getState().playLoadingSession, '');
    assert.equal(tv.remote.getState().paused, true);
    tv.remote.onCmd({action: 'key', code: 415, playLoadingSession: loading});
    assert.deepEqual(tv.transport, ['play', 'pause', 'play']);
});

test('PLAY.ER auto-search keeps remote jumps and the Trakt resume position', () => {
    for (const progress of [0, 40]) for (const origin of ['tv', 'yatse']) {
        const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true});
        tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1,
            allowAutoplay: true, progress});
        const loading = tv.remote.getState().playLoadingSession;
        tv.remote.onCmd({action: 'key', code: 417, playLoadingSession: 'older-session'});
        tv.remote.onCmd({action: 'key', code: 417}); // An older server cannot identify the intended search.
        if (origin === 'tv') tv.key(417);
        else tv.remote.onCmd({action: 'key', code: 417, playLoadingSession: loading});
        tv.key(19);
        searchResult(tv.requests[0], [resultRow('02'), resultRow('01')]);
        videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/episode.mp4",label:"720p"});');
        tv.prepared();
        tv.fireTimers(240);
        tv.fireTimers(1000);
        assert.deepEqual(tv.nativeSeeks, [progress ? 108000 : 60000]);
        assert.deepEqual(tv.transport, ['play', 'pause']);
    }
    const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1,
        allowAutoplay: true, progress: 40});
    tv.key(427);
    searchResult(tv.requests[0], [resultRow('01')]);
    tv.key(412);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/episode.mp4",label:"720p"});');
    tv.prepared();
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [59000]);
});

test('PLAY.ER auto-search clears queued jumps on Stop and a newer selection', () => {
    for (const replacement of ['stop', 'new']) {
        const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true});
        tv.remote.onCmd({action: 'search', title: 'Old', allowAutoplay: true});
        const old = tv.requests[0];
        tv.key(417);
        if (replacement === 'stop') tv.remote.onCmd({action: 'key', code: 413});
        tv.remote.onCmd({action: 'search', title: 'New', allowAutoplay: true});
        searchResult(old, [{title: 'Old', href: '/old'}]);
        searchResult(tv.requests[1], [{title: 'New', href: '/new'}]);
        videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/new.mp4",label:"720p"});');
        tv.prepared();
        tv.fireTimers(240);
        assert.deepEqual(tv.nativeSeeks, []);
    }
});

test('PLAY.ER auto-search jumps survive retry of a failed video version', () => {
    const tv = openCatalog({remoteEnabled: true, captureWindowTimers: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    tv.key(417);
    searchResult(tv.requests[0], [resultRow('01'), {...resultRow('01'), href: '/next'}]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/first.mp4",label:"720p"});');
    tv.failPrepare();
    tv.nodes.get('video').onerror();
    assert.match(tv.requests[2].url, /\/next$/);
    tv.key(417);
    videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/next.mp4",label:"720p"});');
    tv.prepared();
    tv.fireTimers(240);
    assert.deepEqual(tv.nativeSeeks, [119000]);
});

test('an old loading session cannot pause or stop a newer search', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'First', allowAutoplay: true});
    const oldSession = tv.remote.getState().playLoadingSession;
    tv.remote.onCmd({action: 'search', title: 'Second', allowAutoplay: true});
    const current = tv.remote.getState().playLoadingSession;
    assert.notEqual(current, oldSession);
    const search = tv.requests.at(-1);
    tv.remote.onCmd({action: 'key', code: 19, playLoadingSession: oldSession});
    tv.remote.onCmd({action: 'key', code: 413, playLoadingSession: oldSession});
    assert.equal(search.aborted, undefined);
    assert.equal(tv.remote.getState().playLoadingPaused, false);
    tv.remote.onCmd({action: 'key', code: 413, playLoadingSession: current});
    assert.equal(search.aborted, true);
    assert.equal(tv.remote.getState().playLoadingSession, '');
});

test('manual search and exhausted or failed automatic search have no loading player', () => {
    const manual = openCatalog({remoteEnabled: true, remoteMode: 'search'});
    manual.remote.onCmd({action: 'search', title: 'Movie', allowAutoplay: true});
    assert.equal(manual.remote.getState().playLoadingSession, '');
    const noMatch = openCatalog({remoteEnabled: true});
    noMatch.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(noMatch.requests[0], [{title: 'Other S02E01', href: '/other'}]);
    assert.ok(noMatch.remote.getState().playLoadingSession);
    assert.match(noMatch.requests[1].url, /Series%202x01$/);
    searchResult(noMatch.requests[1], [{title: 'Other S02E01', href: '/other'}]);
    assert.equal(noMatch.remote.getState().playLoadingSession, '');
    const failed = openCatalog({remoteEnabled: true});
    failed.remote.onCmd({action: 'search', title: 'Movie', allowAutoplay: true});
    failed.requests[0].status = 503;
    failed.requests[0].responseText = '';
    failed.requests[0].onload();
    assert.equal(failed.remote.getState().playLoadingSession, '');
});

test('pause during an automatic source retry applies to the next version', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    const loading = tv.remote.getState().playLoadingSession;
    searchResult(tv.requests[0], [resultRow('01'), {...resultRow('01'), href: '/next'}]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/first.mp4",label:"720p"});');
    tv.failPrepare();
    tv.nodes.get('video').onerror();
    assert.equal(tv.remote.getState().playLoadingSession, loading);
    tv.remote.onCmd({action: 'key', code: 19, playLoadingSession: loading});
    videoDetail(tv.requests[2], 'videos.push({src:"https://video.prehrajto.cz/next.mp4",label:"720p"});');
    tv.prepared();
    assert.deepEqual(tv.transport, ['play', 'pause']);
});

test('navigation cancels automatic search and discards its delayed controls', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Movie', allowAutoplay: true});
    const loading = tv.remote.getState().playLoadingSession;
    const request = tv.requests[0];
    tv.key(39);
    assert.equal(request.aborted, true);
    assert.equal(tv.remote.getState().playLoadingSession, '');
    tv.remote.onCmd({action: 'key', code: 19, playLoadingSession: loading});
    searchResult(request, [{title: 'Movie', href: '/late'}]);
    assert.equal(tv.requests.length, 1);
    assert.deepEqual(tv.opened, []);
});

test('an unplayable final automatic result closes the loading session', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    searchResult(tv.requests[0], [resultRow('01')]);
    videoDetail(tv.requests[1], '<p>No compatible sources.</p>');
    assert.equal(tv.remote.getState().playLoadingSession, '');
    assert.equal(tv.remote.getState().playing, false);
});

test('a pause during automatic search starts the correct Trakt episode paused', () => {
    const actions = [];
    const tv = openCatalog({remoteEnabled: true, traktMock: {
        isSignedIn: () => true, getAuth: () => ({}),
        resolveMedia(info, done) { done({...info, traktType: 'show', traktIds: {trakt: 42}}); },
        scrobble(action, media) { actions.push({action, season: media.season, episode: media.episode}); },
    }});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1,
        traktIds: {trakt: 42}, allowAutoplay: true});
    tv.key(19);
    searchResult(tv.requests[0], [resultRow('01')]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/clip.mp4",label:"720p"});');
    tv.prepared();
    assert.deepEqual(actions, [{action: 'pause', season: 2, episode: 1}]);
});

test('late automatic search controls cannot affect a different direct video', () => {
    const tv = openCatalog({remoteEnabled: true});
    tv.remote.onCmd({action: 'search', title: 'Series', isSeries: true, season: 2, episode: 1, allowAutoplay: true});
    const oldLoading = tv.remote.getState().playLoadingSession;
    searchResult(tv.requests[0], [resultRow('01')]);
    videoDetail(tv.requests[1], 'videos.push({src:"https://video.prehrajto.cz/clip.mp4",label:"720p"});');
    tv.prepared();
    tv.remote.onCmd({action: 'play_url', title: 'New', url: 'https://video.prehrajto.cz/new.mp4'});
    tv.remote.onCmd({action: 'key', code: 19, playLoadingSession: oldLoading});
    tv.remote.onCmd({action: 'key', code: 413, playLoadingSession: oldLoading});
    tv.prepared();
    assert.equal(tv.remote.getState().title, 'New');
    assert.equal(tv.remote.getState().playing, true);
    assert.deepEqual(tv.transport, ['play', 'play']);
});
