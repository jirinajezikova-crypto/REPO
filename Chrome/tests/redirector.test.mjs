import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = name => readFileSync(new URL('../ZMRD-HAUS-Redirector/' + name, import.meta.url), 'utf8');

test('a failing navigation switches to the next healthy TubeHaus even if the first health endpoint still works', async () => {
    const domain = 'https://yt.south-fork.uk';
    const fallback = 'https://tube.haus';
    const page = '/watch?v=abcdefghijk&t=30s';
    const state = {destination: domain, online: true, checked: 1};
    const captured = {};
    const requests = [];
    let publishedRules = [];
    const context = vm.createContext({
        URL, AbortSignal, console,
        fetch: async url => {
            requests.push(url);
            return {ok: url.startsWith(fallback)||url.startsWith(domain), json: async () => ({ok: true})};
        },
        chrome: {
            storage: {local: {
                get: async defaults => ({...defaults, ...state}),
                set: async data => Object.assign(state, data)
            }},
            declarativeNetRequest: {
                getDynamicRules: async () => [],
                updateDynamicRules: async ({addRules}) => { publishedRules = addRules; }
            },
            action: {setBadgeText: async () => {}},
            alarms: {onAlarm: {addListener() {}}},
            contextMenus: {onClicked: {addListener() {}}},
            runtime: Object.fromEntries(['onInstalled', 'onStartup', 'onMessage'].map(k => [k, {addListener() {}}])),
            tabs: {
                onRemoved: {addListener() {}},
                get: async () => ({url: domain + page}),
                update: async (tabId, data) => Object.assign(captured, {tabId, ...data})
            },
            webNavigation: {
                onCommitted: {addListener() {}},
                onHistoryStateUpdated: {addListener() {}},
                onErrorOccurred: {addListener(fn) { captured.errorListener = fn; }}
            }
        }
    });
    context.importScripts = file => vm.runInContext(source(file), context);
    vm.runInContext(source('worker.js'), context);

    captured.errorListener({tabId: 5, frameId: 0, url: domain + page, error: 'net::ERR_CONNECTION_RESET'});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.destination, fallback);
    assert.deepEqual(requests.sort(), ['http://192.168.200.100:58080/api/p/health', fallback + '/api/p/health']);
    assert.equal(captured.url, fallback + page);
    const transforms = publishedRules.filter(rule => rule.action.type === 'redirect')
        .map(rule => rule.action.redirect.transform).filter(Boolean);
    assert.ok(transforms.length);
    assert.ok(transforms.every(rule => rule.host === 'tube.haus'));

    const fastRules = publishedRules.filter(rule => rule.condition.regexFilter);
    const direct = url => {
        for (const rule of fastRules) {
            assert.deepEqual(Array.from(rule.condition.resourceTypes), ['main_frame']);
            const match = url.match(new RegExp(rule.condition.regexFilter));
            if (match) return rule.action.redirect.regexSubstitution.replace(/\\([1-9])/g,
                (_, group) => match[Number(group)]);
        }
        return null;
    };
    assert.equal(direct('https://youtu.be/abcdefghijk'), fallback + '/watch?v=abcdefghijk');
    assert.equal(direct('https://m.youtube.com/live/abcdefghijk?t=30&list=PL123&index=2'),
        fallback + '/watch?v=abcdefghijk&t=30&list=PL123&index=2');
    assert.equal(direct('https://www.youtube-nocookie.com/embed/abcdefghijk/?start=45'),
        fallback + '/watch?v=abcdefghijk&start=45');
    for (const url of [
        'https://youtu.be/abcdefghijk?yt=1',
        'https://youtu.be/abcdefghijk?v=otherIdabcd',
        'https://youtu.be/abcdefghijk/extra',
        'https://youtu.be.example.com/abcdefghijk',
        'https://www.youtube.com/redirect?video=abcdefghijk'
    ]) assert.equal(direct(url), null, url);
});

test('video filtering recognizes TikTok links without hiding mixed cards or non-video results', () => {
    const origin = 'https://www.google.cz';
    const cards = [];
    const hidden = new Set();
    const frameCallbacks = [];
    let observer;
    function addResult(href, headingCount = 1) {
        const card = {
            classList: {add: () => hidden.add(card), remove: () => hidden.delete(card)},
            querySelectorAll: () => Array(headingCount)
        };
        const heading = {closest: selector => selector.startsWith('a') ? {href} : card};
        cards.push(heading);
        return card;
    }
    const direct = addResult('https://www.tiktok.com/@test/video/123');
    const wrapped = addResult(origin + '/url?q=https%3A%2F%2Fvm.tiktok.com%2Ftest');
    addResult('https://www.tiktok.com.example.invalid/');
    addResult('https://www.tiktok.com/', 2);
    addResult('https://youtu.be/abcdefghijk');
    const search = {querySelectorAll: () => cards, contains: () => true};
    const location = {origin, pathname: '/search', search: '?q=test'};
    const context = {
        URL, URLSearchParams, location,
        document: {body: {}, querySelector: () => search},
        window: {addEventListener() {}},
        MutationObserver: class { constructor(callback) { observer = callback; } observe() {} },
        requestAnimationFrame: callback => frameCallbacks.push(callback)
    };
    vm.runInNewContext(source('video-filter.js'), context);
    frameCallbacks.shift()();
    assert.equal(hidden.size, 0);
    location.search = '?q=test&udm=7';
    observer();
    frameCallbacks.shift()();
    assert.deepEqual(hidden, new Set([direct, wrapped]));
    const dynamic = addResult('https://m.tiktok.com/');
    location.search = '?q=test&tbm=vid';
    observer();
    observer();
    assert.equal(frameCallbacks.length, 1);
    frameCallbacks.shift()();
    assert.deepEqual(hidden, new Set([direct, wrapped, dynamic]));
    location.search = '?q=test&udm=2';
    observer();
    frameCallbacks.shift()();
    assert.equal(hidden.size, 0);
});
