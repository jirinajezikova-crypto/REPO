'use strict';
const fs = require('node:fs');
const vm = require('node:vm');

function load(context, file) {
    vm.runInContext(fs.readFileSync(require.resolve('../' + file), 'utf8'), context);
}

function screen({paired = true, launch = null, deferSeek = false, rejectFirstFormat = false, random,
    avAvailable = true, deferPrepare = false, lan = 'http://epg.invalid:58082', failRemote = false, missingRemote = false,
    loadPage = false, registerKey, getKey, hidden = false} = {}) {
    const nodes = new Map(), requests = [], played = [], seeks = [], seekCallbacks = [], redirects = [], reports = [], listeners = {}, timers = new Map();
    const nativeScripts = [], prepareCallbacks = [], playCalls = [], seekFailures = [], intervals = [];
    const html = loadPage ? fs.readFileSync(require.resolve('../tube.html'), 'utf8') : '';
    const pageIds = new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g), match => match[1]));
    let preparing = false;
    let timerId = 0, now = Date.now(), failRequest = false, failPreparation = false, playerTime = 30000;
    function element() {
        return {style: {}, value: '', textContent: '', children: [], set innerHTML(_value) { this.children = []; },
            appendChild(child) { this.children.push(child); },
            removeAttribute(name) { delete this[name]; },
            focus() { d.activeElement = this; }, blur() {}, click() { if (this.onclick) this.onclick(); }, tagName: 'DIV'};
    }
    const storage = new Map(paired ? [['tubeBridge', JSON.stringify({address: 'http://bridge.invalid:58081', code: 'fictional-code'})]] : []);
    if (launch) storage.set('tubeLaunch', JSON.stringify(launch));
    const d = {hidden, body: {className: ''}, head: {
        appendChild(script) { nativeScripts.push(script); script.parentNode = this; },
        removeChild(script) { nativeScripts.splice(nativeScripts.indexOf(script), 1); }
    }, getElementById(id) {
        if (loadPage && !pageIds.has(id)) return null;
        if (!nodes.has(id)) nodes.set(id, element());
        return nodes.get(id);
    }, createElement: element,
    addEventListener(name, callback) { (listeners[name] ||= new Set()).add(callback); },
    removeEventListener(name, callback) { listeners[name]?.delete(callback); }};
    function dispatch(name, event) { for (const fn of listeners[name] || []) fn(event); }
    function Xhr() {
        if (failRequest) {
            failRequest = false;
            throw Error('TV network unavailable');
        }
        this.open = (method, url) => { this.method = method; this.url = url; };
        this.setRequestHeader = () => {};
        this.abort = () => { this.aborted = true; };
        this.send = body => { requests.push({x: this, body: body ? JSON.parse(body) : null}); };
    }
    let playerListener, brokenTransport;
    function completePreparation(done) {
        const before = timerId;
        preparing = true;
        try { done(); } finally { preparing = false; }
        if (!deferPrepare) {
            // Advance just the timers created by successful AVPlay preparation.
            for (const [id, timer] of Array.from(timers)) {
                if (id > before && timer.delay === 0 && timers.delete(id)) timer.fn();
            }
        }
    }
    const av = {
        open(url) { played.push(url); }, setListener(listener) { playerListener = listener; }, setDisplayRect() {},
        prepareAsync(done, fail) {
            if (failPreparation) { failPreparation = false; fail(); }
            else if (rejectFirstFormat && played.length === 1) fail();
            else if (deferPrepare) prepareCallbacks.push(() => completePreparation(done));
            else completePreparation(done);
        }, play() {
            if (brokenTransport === 'play') { brokenTransport = ''; throw Error('play rejected'); }
            playCalls.push({url: played.at(-1), preparing});
        }, pause() {
            if (brokenTransport === 'pause') { brokenTransport = ''; throw Error('pause rejected'); }
        }, stop() {}, close() {}, getCurrentTime() { return playerTime; },
        seekTo(ms, done, fail) {
            seeks.push(ms);
            if (done && deferSeek) { seekCallbacks.push(done); seekFailures.push(fail); }
            else if (done) done();
        },
    };
    let remote, avAccesses = 0;
    const ctx = vm.createContext({
        Math: random ? Object.assign(Object.create(Math), {random}) : Math,
        Date: class extends Date { static now() { return now; } },
        document: d, window: {addEventListener: d.addEventListener,
            removeEventListener: d.removeEventListener, get webapis() { avAccesses++; return avAvailable ? {avplay: av} : undefined; },
            tizen: {tvinputdevice: {registerKey: registerKey || (() => {}), getKey}}},
        trakt: {getLanBase: () => lan,
            startRemote(opts) { if (failRemote) throw Error('TV remote unavailable'); remote = opts; },
            stopRemote() {}, pushState() { if (remote) reports.push(remote.getState()); }},
        localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key)},
        location: {replace: url => redirects.push(url)}, XMLHttpRequest: Xhr,
        setTimeout: (fn, delay) => { timers.set(++timerId, {fn, delay}); return timerId; },
        clearTimeout: id => timers.delete(id), setInterval: fn => (intervals.push(fn), intervals.length), clearInterval() {},
    });
    if (missingRemote) { delete ctx.trakt; ctx.LAN_EPG_BASE = lan; }
    if (loadPage) {
        for (const [, file] of html.matchAll(/<script src="([^"]+)"><\/script>/g)) load(ctx, file);
    } else {
        load(ctx, 'tube-media.js');
        load(ctx, 'tube.js');
    }
    return {nodes, body: d.body, played, seeks, seekCallbacks, seekFailures, redirects, requests, remote, reports, storage, nativeScripts, prepareCallbacks, playCalls,
        avAccesses: () => avAccesses, enableAv() { avAvailable = true; },
        hide() { d.hidden = true; dispatch('visibilitychange'); },
        foreground() { d.hidden = false; dispatch('visibilitychange'); },
        setHidden(value) { d.hidden = value; },
        tick() { for (const fn of intervals) fn(); },
        reconnect() { dispatch('online'); },
        disconnect() { dispatch('offline'); },
        pageHide() { dispatch('pagehide'); },
        pageShow() { dispatch('pageshow'); },
        advance(ms) { now += ms; },
        setPlayerTime(ms) { playerTime = ms; },
        failNextRequest() { failRequest = true; },
        failNextPreparation() { failPreparation = true; },
        rejectNextTransport(method) { brokenTransport = method; },
        complete() { playerListener.onstreamcompleted(); this.flush(0); },
        progress(ms) { playerListener.oncurrentplaytime(ms); },
        bufferingStart() { playerListener.onbufferingstart?.(); this.flush(0); },
        bufferingComplete() { playerListener.onbufferingcomplete?.(); this.flush(0); },
        failPlaybackDeferred() { playerListener.onerror('PLAYER_ERROR'); },
        failPlayback() { playerListener.onerror('PLAYER_ERROR'); this.flush(0); },
        press(code, repeat = false) { dispatch('keydown', {keyCode: code, repeat, preventDefault() {}}); }, flush(delay) {
        for (const [id, timer] of Array.from(timers)) if (timer.delay === delay && timers.delete(id)) timer.fn();
    }, respond(data, request = requests.at(-1)) {
        request.x.status = 200;
        request.x.responseText = JSON.stringify(data);
        request.x.onload();
    }};
}

module.exports = {load, screen};
