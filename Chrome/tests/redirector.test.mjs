import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const bundle = process.env.REDIRECTOR_BUNDLE_DIR;
const source = name => readFileSync(bundle ? resolve(bundle, name)
    : new URL('../ZMRD-HAUS-Redirector/' + name, import.meta.url), 'utf8');
const KODI_PLUGIN = 'plugin://plugin.video.tube_er/?';

function workerFixture({regexSupported = () => true, withholdGoogleTabUrl = false} = {}) {
    const domain = 'https://yt.south-fork.uk';
    const fallback = 'https://tube.haus';
    const page = '/watch?v=abcdefghijk&t=30s';
    const state = {destination: domain, online: true, checked: 1};
    const captured = {};
    const requests = [];
    const deliveries = [];
    let tabUrl = domain + page, pendingUrl;
    let allowed = true;
    let healthResult;
    let rpcGate;
    let storageHook;
    let rpcResult = {id: 1, result: 'OK'};
    const credentials = {};
    const extension = 'chrome-extension://fixture/';
    let publishedRules = [];
    let available = [domain,fallback];
    let rulesWriteCount = 0;
    let now = 1000;
    const alarms = new Map();
    class Clock extends Date { static now() { return now; } }
    const context = vm.createContext({
        URL, URLSearchParams, AbortSignal, TextEncoder, btoa, atob, crypto, console, Date: Clock,
        fetch: async (url, options) => {
            if (url.endsWith('/health') && healthResult !== undefined) {
                return {ok: healthResult !== null, json: async () => healthResult};
            }
            if (options.method === 'POST') {
                const payload = JSON.parse(options.body);
                deliveries.push({url, ...options, payload});
                if (rpcGate) await rpcGate;
                return {ok: true, json: async () => typeof rpcResult === 'function' ? rpcResult(payload) : rpcResult};
            }
            requests.push(url);
            return {ok: available.some(base=>url.startsWith(base)), json: async () => ({ok: true})};
        },
        chrome: {
            storage: {local: {
                get: async defaults => {
                    if (storageHook) await storageHook(defaults);
                    return {...defaults, ...state};
                },
                set: async data => Object.assign(state, data)
            }, session:{
                get: async defaults => ({...defaults, ...credentials}),
                set: async data => Object.assign(credentials,data),
                remove: async key => { delete credentials[key]; }
            }},
            permissions:{contains:async () => allowed},
            declarativeNetRequest: {
                getDynamicRules: async () => publishedRules,
                getSessionRules: async () => [],
                isRegexSupported: async options => {
                    (captured.checkedRegex ||= []).push(options);
                    return {isSupported:regexSupported(options.regex),reason:'memoryLimitExceeded'};
                },
                updateDynamicRules: async ({addRules}) => { rulesWriteCount++; publishedRules = addRules; }
            },
            action: {setBadgeText: async () => {}},
            alarms: {
                create: async (name, options) => { alarms.set(name, options); },
                clear: async name => alarms.delete(name),
                onAlarm: {addListener(fn) { captured.alarmListener = fn; }}
            },
            contextMenus: {
                removeAll: fn => fn(), create: menu => (captured.menus ||= []).push(menu),
                onClicked: {addListener(fn) { captured.menuClicked = fn; }}
            },
            runtime: {getURL: file => extension+file, ...Object.fromEntries(['onInstalled', 'onStartup', 'onMessage'].map(k => [k, {addListener(fn) { captured[k] = fn; }}]))},
            tabs: {
                onRemoved: {addListener() {}},
                get: async () => ({url: withholdGoogleTabUrl && new URL(tabUrl).hostname === 'www.google.com'
                    ? undefined : tabUrl, pendingUrl, active: true}),
                create: async data => { captured.newTab = data.url; },
                update: async (tabId, data) => { tabUrl = data.url; pendingUrl = undefined; Object.assign(captured, {tabId, ...data}); }
            },
            webNavigation: {
                onCommitted: {addListener(fn) { captured.committed = fn; }},
                onBeforeNavigate: {addListener(fn) { captured.before = fn; }},
                onHistoryStateUpdated: {addListener(fn) { captured.history = fn; }},
                onReferenceFragmentUpdated: {addListener(fn) { captured.fragment = fn; }},
                getFrame: async () => ({url:tabUrl,documentLifecycle:'active'}),
                onErrorOccurred: {addListener(fn) { captured.errorListener = fn; }}
            }
        }
    });
    context.importScripts = (...files) => files.forEach(file => vm.runInContext(source(file), context));
    vm.runInContext(source('worker.js'), context);
    return {
        domain, fallback, page, state, captured, requests, alarms, deliveries, extension,
        rules: () => publishedRules,
        ruleWrites: () => rulesWriteCount,
        setAvailable: values => { available = values; },
        session: () => ({...credentials}),
        setNow: value => { now = value; },
        setAllowed: value => { allowed = value; },
        setRpcResult: value => { rpcResult = value; },
        holdRpc: value => { rpcGate = value; },
        hookStorage: value => { storageHook = value; },
        setHealth: value => { healthResult = value; },
        tabUrl: () => tabUrl,
        beforeNavigate: (url, reportedPending) => {
            pendingUrl = reportedPending;
            captured.before({url,tabId:5,frameId:0});
        },
        navigate: (url, frameId = 0) => {
            pendingUrl = undefined;
            tabUrl = url;
            captured.committed({url, tabId:5, frameId});
        },
        changePreview(url, event = 'fragment', qualifiers = []) {
            tabUrl = url;
            pendingUrl = undefined;
            captured[event]?.({url,tabId:5,frameId:0,documentId:'document-google',
                documentLifecycle:'active',transitionQualifiers:qualifiers});
        },
        message: (data,sender = {}) => new Promise(resolve => captured.onMessage(data, sender, resolve))
    };
}

const flushWorker = () => new Promise(resolve => setImmediate(resolve));

test('a failing navigation switches to the next healthy TubeHaus even if the first health endpoint still works', async () => {
    const {domain, fallback, page, state, captured, requests, rules} = workerFixture();
    captured.errorListener({tabId: 5, frameId: 0, url: domain + page, error: 'net::ERR_CONNECTION_RESET'});
    await flushWorker();
    assert.equal(state.destination, fallback);
    assert.deepEqual(requests.sort(), ['http://192.168.200.100:58080/api/p/health', fallback + '/api/p/health']);
    assert.equal(captured.url, fallback + page);
    const transforms = rules().filter(rule => rule.action.type === 'redirect')
        .map(rule => rule.action.redirect.transform).filter(Boolean);
    assert.ok(transforms.length);
    assert.ok(transforms.every(rule => rule.host === 'tube.haus'));

    const fastRules = rules().filter(rule => rule.condition.regexFilter);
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

test('temporary pause restores redirect rules without waiting for another health check', async () => {
    const {captured, requests, alarms, rules, setNow, message} = workerFixture();
    assert.equal((await message({type: 'mode', until: 301000})).enabled, false);
    assert.equal(alarms.get('resume-redirects').when, 301000);
    assert.equal(rules().length, 0);

    captured.onStartup();
    await flushWorker();
    assert.equal(alarms.get('resume-redirects').when, 301000, 'startup restores the pause alarm');
    assert.equal(rules().length, 0);
    const healthChecks = requests.length;

    setNow(301000);
    captured.alarmListener({name: 'resume-redirects'});
    await flushWorker();
    assert.ok(rules().some(rule => rule.action.type === 'redirect'));
    assert.equal(requests.length, healthChecks);

    await message({type: 'mode', until: 601000});
    await message({type: 'mode', until: -1});
    assert.equal(alarms.has('resume-redirects'), false);
    setNow(601000);
    captured.alarmListener({name: 'resume-redirects'});
    await flushWorker();
    assert.equal((await message({type: 'state'})).enabled, false);
    assert.equal(rules().length, 0);
});

test('video filtering recognizes TikTok links without hiding mixed cards or non-video results', () => {
    const origin = 'https://www.google.cz';
    const cards = [];
    const hidden = new Set();
    const frameCallbacks = [];
    let observer;
    function addResult(href, headingCount = 1, siblingLinks = null, linkedHeading = false) {
        const card = {
            classList: {add: () => hidden.add(card), remove: () => hidden.delete(card)},
            querySelectorAll: selector => selector.startsWith('a')
                ? (siblingLinks || []).map(href => ({href})) : Array(headingCount)
        };
        const heading = {closest: selector => selector.startsWith('a') ? (siblingLinks && !linkedHeading ? null : {href}) : card,
            querySelector: () => null};
        cards.push(heading);
        return card;
    }
    const direct = addResult('https://www.tiktok.com/@test/video/123');
    const wrapped = addResult(origin + '/url?q=https%3A%2F%2Fvm.tiktok.com%2Ftest');
    const sibling = addResult('',1,[origin+'/search?q=fixture','https://www.tiktok.com/@test/video/456']);
    addResult('',1,['https://www.tiktok.com/@test/video/789','https://youtu.be/abcdefghijk']);
    addResult('https://www.tiktok.com/@test/video/999',1,
        ['https://www.tiktok.com/@test/video/999','https://youtube.com/watch?v=abcdefghijk'],true);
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
    location.search = '?q=test&udm=vids';
    observer();
    frameCallbacks.shift()();
    assert.deepEqual(hidden, new Set([direct, wrapped, sibling]));
    const dynamic = addResult('https://m.tiktok.com/');
    location.search = '?q=test&tbm=vid';
    observer();
    observer();
    assert.equal(frameCallbacks.length, 1);
    frameCallbacks.shift()();
    assert.deepEqual(hidden, new Set([direct, wrapped, sibling, dynamic]));
    location.search = '?q=test&udm=2';
    observer();
    frameCallbacks.shift()();
    assert.equal(hidden.size, 0);
});

test('video filter handles semantic result cards without hiding a mixed result', () => {
    const hidden=new Set(), frames=[];
    const matches=(node,selectors)=>selectors.split(',').some(raw=>{
        const selector=raw.trim();
        return selector==='main' && node.tag==='main' || selector==='article' && node.tag==='article' ||
            selector==='[role="listitem"]' && node.role==='listitem' || selector==='h3' && node.tag==='h3' ||
            selector==='a[href]' && node.tag==='a' && !!node.href;
    });
    function node(tag,attrs={},children=[]) {
        const n={tag,...attrs,children,classList:{add(){hidden.add(n);},remove(){hidden.delete(n);}},
            closest(selectors){for(let p=this;p;p=p.parent)if(matches(p,selectors))return p;return null;},
            contains(other){for(let p=other;p;p=p.parent)if(p===this)return true;return false;},
            querySelectorAll(selectors){return this.children.flatMap(child=>
                [...(matches(child,selectors)?[child]:[]),...child.querySelectorAll(selectors)]);},
            querySelector(selectors){return this.querySelectorAll(selectors)[0]||null;}};
        for(const child of children)child.parent=n;
        return n;
    }
    const item=(href,extra=[])=>node('article',{},[
        node('a',{href},[node('h3')]),...extra.map(url=>node('a',{href:url}))]);
    const tiktok=item('https://www.tiktok.com/@test/video/123');
    const mixed=item('https://www.tiktok.com/@test/video/456',['https://youtube.com/watch?v=abcdefghijk']);
    const youtube=item('https://youtube.com/watch?v=abcdefghijk');
    const listItem=node('div',{role:'listitem'},[node('a',{href:'https://vm.tiktok.com/example'})]);
    const main=node('main',{},[tiktok,mixed,youtube,listItem]);
    const context={URL,URLSearchParams,location:{origin:'https://www.google.com',pathname:'/search',search:'?udm=vids'},
        document:{body:{},querySelector:selector=>matches(main,selector)?main:null},
        window:{addEventListener(){}},MutationObserver:class{observe(){}},requestAnimationFrame:fn=>frames.push(fn)};
    vm.runInNewContext(source('video-filter.js'),context);
    frames.shift()();
    assert.deepEqual(hidden,new Set([tiktok,listItem]));
});

test('video filtering hides standalone TikTok cards even without a heading and retains mixed cards', () => {
    const hidden=new Set(), frames=[];
    let observe;
    const make = urls => {
        const card={classList:{add(){hidden.add(card);},remove(){hidden.delete(card);}},
            querySelectorAll:selector=>selector==='a[href]'?anchors:[],
            contains:node=>anchors.includes(node)};
        const anchors=urls.map(href=>({href,closest:()=>card}));
        return {card,anchors};
    };
    const noHeading=make(['https://www.tiktok.com/@test/video/123']);
    const mixed=make(['https://www.tiktok.com/@test/video/456','https://youtube.com/watch?v=abcdefghijk']);
    const youtube=make(['https://youtube.com/watch?v=abcdefghijk']);
    const anchors=[...noHeading.anchors,...mixed.anchors,...youtube.anchors];
    const search={contains:()=>true,querySelectorAll:selector=>selector==='a[href]'?anchors:[]};
    const location={origin:'https://www.google.com',pathname:'/search',search:'?q=Katy&udm=vids'};
    const context={URL,URLSearchParams,location,document:{body:{},querySelector:()=>search},
        window:{addEventListener(){}},MutationObserver:class{constructor(cb){observe=cb;}observe(){}},
        requestAnimationFrame:fn=>frames.push(fn)};
    vm.runInNewContext(source('video-filter.js'),context);
    frames.shift()();
    assert.deepEqual(hidden,new Set([noHeading.card]));
    location.search='?q=Katy&udm=2';
    observe();
    frames.shift()();
    assert.equal(hidden.size,0);
});

test('TikTok filter takes effect on the open Google tab and can be switched off without a reload', async () => {
    const nodes=new Map(), calls=[], registrations=new Map();
    const element=id=>{
        if(!nodes.has(id))nodes.set(id,{checked:false,disabled:true,textContent:'',
            addEventListener(name,fn){this[name]=fn;}});
        return nodes.get(id);
    };
    const tab={id:5,url:'https://www.google.com/search?q=fixture&udm=vids'};
    const context=vm.createContext({
        URL, document:{getElementById:element},
        chrome:{
            runtime:{getManifest:()=>JSON.parse(source('manifest.json'))},
            permissions:{request:async()=>true},
            tabs:{query:async()=>[tab],sendMessage:async(_id,msg)=>{
                calls.push(['message',msg]);
                if(msg.type==='tiktokFilterPing')throw Error('no receiver');
                return {ok:true};
            }},
            scripting:{
                getRegisteredContentScripts:async({ids})=>ids.filter(id=>registrations.has(id)).map(id=>registrations.get(id)),
                registerContentScripts:async scripts=>{scripts.forEach(s=>registrations.set(s.id,s));},
                unregisterContentScripts:async({ids})=>{ids.forEach(id=>registrations.delete(id));},
                insertCSS:async details=>calls.push(['css',details]),
                executeScript:async details=>calls.push(['js',details]),
                removeCSS:async details=>calls.push(['remove-css',details])
            }
        }
    });
    vm.runInContext(source('video-filter-settings.js'),context);
    await flushWorker();
    const box=element('hide-tiktok');
    box.checked=true;
    await box.change();
    assert.equal(registrations.has('hide-tiktok-videos'),true);
    assert.deepEqual(calls.filter(c=>c[0]==='css').map(c=>c[1].target.tabId),[5]);
    assert.deepEqual(calls.filter(c=>c[0]==='js').map(c=>c[1].target.tabId),[5]);
    assert.doesNotMatch(element('video-filter-status').textContent,/F5/);
    const newNodes=new Map();
    const newElement=id=>{
        if(!newNodes.has(id))newNodes.set(id,{checked:false,disabled:true,textContent:'',
            addEventListener(name,fn){this[name]=fn;}});
        return newNodes.get(id);
    };
    const reopened=vm.createContext({URL,document:{getElementById:newElement},chrome:context.chrome});
    vm.runInContext(source('video-filter-settings.js'),reopened);
    await flushWorker();
    assert.equal(newElement('hide-tiktok').checked,true);
    assert.equal(calls.filter(c=>c[0]==='js').length,2,'reopening the popup applies an already enabled filter');
    box.checked=false;
    await box.change();
    assert.equal(registrations.has('hide-tiktok-videos'),false);
    assert.ok(calls.some(c=>c[0]==='message'&&c[1].type==='tiktokFilterStop'));
    assert.ok(calls.some(c=>c[0]==='remove-css'));
});

test('TikTok filter is idempotent and Stop unhides the current results', () => {
    const hidden=new Set(), frames=[], listeners=new Set();
    let observers=0, disconnected=0;
    const card={classList:{add(){hidden.add(card);},remove(){hidden.delete(card);}},
        querySelectorAll:selector=>selector==='a[href]'?[anchor]:[]};
    const anchor={href:'https://tiktok.com/@test/video/123',closest:()=>card};
    const search={contains:()=>true,querySelectorAll:selector=>selector==='a[href]'?[anchor]:[]};
    const window={addEventListener(){},removeEventListener(){}};
    const runtime={onMessage:{addListener(fn){listeners.add(fn);},removeListener(fn){listeners.delete(fn);}}};
    const context=vm.createContext({window,chrome:{runtime},URL,URLSearchParams,
        location:{origin:'https://www.google.com',pathname:'/search',search:'?udm=vids'},
        document:{body:{},querySelector:()=>search},
        MutationObserver:class{constructor(){observers++;}observe(){}disconnect(){disconnected++;}},
        requestAnimationFrame:fn=>frames.push(fn)});
    vm.runInContext(source('video-filter.js'),context);
    vm.runInContext(source('video-filter.js'),context);
    assert.equal(observers,1);
    frames.shift()();
    assert.equal(hidden.has(card),true);
    let result;
    [...listeners][0]({type:'tiktokFilterStop'},null,value=>{result=value;});
    assert.equal(result.ok,true);
    assert.equal(disconnected,1);
    assert.equal(hidden.size,0);
    assert.equal(listeners.size,0);
    vm.runInContext(source('video-filter.js'),context);
    assert.equal(observers,2);
});

test('legacy share links and fragment timestamps preserve the intended video and position', () => {
    const context = vm.createContext({URL});
    vm.runInContext(source('common.js'), context);
    const {convert} = context;
    const target = 'https://yt.south-fork.uk/watch?v=abcdefghijk';
    assert.equal(convert('https://youtu.be/abcdefghijk#t=1m30s'), target + '&t=1m30s');
    assert.equal(convert('https://www.youtube.com/v/abcdefghijk#t=90'), target + '&t=90');
    assert.equal(convert('https://www.youtube.com/attribution_link?u=%2Fwatch%3Fv%3Dabcdefghijk%26t%3D12s'),
        target + '&t=12s');
    assert.equal(convert('https://www.youtube.com/watch?v=abcdefghijk&start=6#t=90'), target + '&start=6');
    assert.equal(convert('https://www.youtube.com/watch?v=abcdefghijk#comments'), target + '#comments');
    assert.equal(convert('https://www.youtube.com/attribution_link?u=https%3A%2F%2Fyoutube.com.example.org%2Fwatch'), null);
    assert.equal(convert('https://www.youtube.com/attribution_link?u=%2Fattribution_link%3Fu%3D%2Fwatch'), null);
});


test('device mode hands exactly one normalized video, Music or playlist link to the selected destination', async () => {
    for (const [mode, address, link, file, seconds] of [
        ['kodi', 'http://kodi.invalid:8080', 'https://yt.south-fork.uk/watch?v=abcdefghijk&list=PLfixture',
            KODI_PLUGIN + 'action=play&videoId=abcdefghijk'],
        ['kodi', 'http://kodi.invalid:8080', 'https://music.youtube.com/watch?v=abcdefghijk&t=12s',
            KODI_PLUGIN + 'action=connect_audio&videoId=abcdefghijk', 12],
        ['kodi', 'https://kodi.invalid', 'https://www.youtube.com/playlist?list=PLfixture',
            KODI_PLUGIN + 'action=play_playlist&playlistId=PLfixture'],
        ['tv', 'http://epg.invalid:58082', 'https://www.youtube.com/shorts/abcdefghijk#t=1m30s',
            'tizen://share/tube/video/abcdefghijk?start=90'],
        ['tv', 'http://epg.invalid:58082', 'https://music.youtube.com/watch?v=abcdefghijk&t=45',
            'tizen://share/tube/music/abcdefghijk?start=45']
    ]) {
        const tv = workerFixture();
        const sender = {url:tv.extension+'popup.html'};
        await tv.message({type:'deviceSettings', mode, endpoint:address},sender);
        assert.equal(tv.rules().length,0,'device mode uses navigation handling, not browser DNR');
        tv.navigate(link, 1);
        await flushWorker();
        assert.equal(tv.captured.url,undefined,'never cast an embedded frame');
        tv.navigate(link);
        await flushWorker();
        const landing = new URL(tv.captured.url);
        assert.equal(landing.pathname,'/device-send.html');
        const dispatch = {type:'deviceDispatch',ticket:landing.hash.slice(1)};
        const receipt = {url:landing.href,tab:{id:5}};
        assert.doesNotMatch((await tv.message(dispatch,{...receipt,tab:{id:6}})).message,/přijat/);
        assert.match((await tv.message(dispatch,receipt)).message,/přijat/);
        await tv.message(dispatch,receipt);
        assert.equal(tv.deliveries.length,1,'reload or repeated IPC cannot send again');
        const [rpc] = tv.deliveries;
        assert.equal(rpc.url,address+'/jsonrpc');
        assert.equal(rpc.redirect,'error');
        const options = seconds ? {options:{resume:{hours:0,minutes:0,seconds,milliseconds:0}}} : {};
        assert.deepEqual(rpc.payload,{jsonrpc:'2.0',id:1,method:'Player.Open',params:{item:{file},...options}});
    }
});

test('device send failure leaves a browser link and never retries the playback command', async () => {
    const tv = workerFixture();
    const sourceUrl = 'https://youtu.be/abcdefghijk';
    const config = {type:'deviceSettings',mode:'kodi',endpoint:'http://kodi.invalid:8080'};
    const popup = {url:tv.extension+'popup.html'};
    tv.setAllowed(false);
    assert.match((await tv.message(config,popup)).error,/nebyl povolen/);
    tv.setAllowed(true);
    await tv.message(config,popup);
    tv.setRpcResult({id:1,error:{message:'Kodi je offline'}});
    tv.navigate(sourceUrl);
    await flushWorker();
    const landing = new URL(tv.captured.url);
    const result = await tv.message({type:'deviceDispatch',ticket:landing.hash.slice(1)},
        {url:landing.href,tab:{id:5}});
    assert.match(result.message,/Kodi je offline/);
    assert.equal(result.fallbackLink,sourceUrl+'?yt=1');
    tv.navigate(result.fallbackLink);
    await flushWorker();
    assert.equal(tv.deliveries.length,1);
});

test('switching targets keeps separate endpoints and session credentials without leaking passwords into preferences', async () => {
    const tv = workerFixture();
    const popup = {url:tv.extension+'popup.html'};
    const kodi = 'http://kodi.invalid:8080/jsonrpc';
    const epg = 'http://epg.invalid:58082/jsonrpc';
    const select = (mode, endpoint = '', credentials = {}) =>
        tv.message({type:'deviceSettings', mode, endpoint, ...credentials}, popup);
    await select('kodi',kodi,{user:'kodi-user',password:'kodi-fixture'});
    await select('tv',epg,{user:'tv-user',password:'tv-fixture'});
    await select('browser');
    const stored = await tv.message({type:'state'});
    assert.deepEqual(JSON.parse(JSON.stringify(stored.deviceProfiles)), {kodi, tv:epg});
    assert.doesNotMatch(JSON.stringify(tv.state),/fixture|password|credentials/i);

    async function deliver(mode, endpoint, expectedAuth, config) {
        await select(mode,endpoint,config);
        tv.navigate('https://youtu.be/abcdefghijk');
        await flushWorker();
        const landing = new URL(tv.captured.url);
        const result = await tv.message({type:'deviceDispatch',ticket:landing.hash.slice(1)},
            {url:landing.href,tab:{id:5}});
        assert.match(result.message,/přijat/);
        const request = tv.deliveries.at(-1);
        assert.equal(request.url,endpoint);
        assert.equal(request.headers.Authorization,expectedAuth);
    }
    await deliver('kodi',kodi,'Basic '+btoa('kodi-user:kodi-fixture'));
    await deliver('tv',epg,'Basic '+btoa('tv-user:tv-fixture'));
    await deliver('tv',epg,undefined,{clearCredentials:true});
    await deliver('kodi','http://new-kodi.invalid:8080/jsonrpc',undefined);
});

test('a previously configured endpoint survives upgrading from a single saved target', async () => {
    const tv = workerFixture();
    const kodi = 'http://kodi.invalid:8080/jsonrpc';
    tv.state.device = {mode:'kodi',endpoint:kodi};
    const before = await tv.message({type:'state'});
    assert.equal(before.deviceProfiles.kodi,kodi);
    await tv.message({type:'deviceSettings',mode:'browser'}, {url:tv.extension+'popup.html'});
    const after = await tv.message({type:'state'});
    assert.equal(after.deviceProfiles.kodi,kodi);
});

test('Kodi connection check verifies the TUBE.ER add-on without selecting or playing on the target', async () => {
    const tv = workerFixture();
    const popup = {url:tv.extension+'popup.html'};
    const target = 'http://draft-kodi.invalid:8080/jsonrpc';
    const probe = {type:'deviceProbe',mode:'kodi',endpoint:target,user:'demo',password:'fixture'};
    let enabled = true;
    tv.setRpcResult(({method}) => ({id:1,result:method === 'JSONRPC.Ping' ? 'pong' :
        {addon:{addonid:'plugin.video.tube_er',enabled}}}));
    const response = await tv.message(probe,popup);
    assert.equal(response.ok,true);
    assert.equal(tv.deliveries.length,2);
    const [rpc] = tv.deliveries;
    assert.equal(rpc.url,target);
    assert.equal(rpc.headers.Authorization,'Basic '+btoa('demo:fixture'));
    assert.deepEqual(rpc.payload,{jsonrpc:'2.0',id:1,method:'JSONRPC.Ping',params:{}});
    assert.deepEqual(tv.deliveries[1].payload,{jsonrpc:'2.0',id:1,method:'Addons.GetAddonDetails',
        params:{addonid:'plugin.video.tube_er',properties:['enabled']}});
    assert.equal((await tv.message({type:'state'})).device.mode,'browser');
    assert.equal(tv.state.deviceProfiles,undefined);
    assert.match((await tv.message(probe,{url:'https://www.youtube.com/'})).error,/jen z nabídky/);
    tv.setAllowed(false);
    assert.match((await tv.message(probe,popup)).error,/nemá přístup/);
    assert.equal(tv.deliveries.length,2);
    tv.setAllowed(true);
    enabled = false;
    assert.match((await tv.message(probe,popup)).error,/Povol.*TUBE\.ER/);
    tv.setRpcResult(({method}) => method === 'JSONRPC.Ping' ? {id:1,result:'pong'}
        : {id:1,error:{code:-32602,message:'Invalid params.'}});
    assert.match((await tv.message(probe,popup)).error,/není.*TUBE\.ER/);
    tv.setRpcResult({id:1,result:'OK'});
    assert.match((await tv.message(probe,popup)).error,/neodpovídá rozhraní/);
});


test('Samsung connection check distinguishes online TV, offline TV and unavailable TV status', async () => {
    const tv = workerFixture();
    tv.setRpcResult({id:1,result:'pong'});
    const probe = {type:'deviceProbe',mode:'tv',endpoint:'http://epg.invalid:58082'};
    const popup = {url:tv.extension+'popup.html'};
    for (const [health, expected] of [
        [{tvBridge:{connected:true}}, true],
        [{tvBridge:{connected:false}}, false],
        [{}, null],
        [null, null]
    ]) {
        tv.setHealth(health);
        const result = await tv.message(probe,popup);
        assert.equal(result.ok,true);
        assert.equal(result.tvConnected,expected);
    }
    assert.ok(tv.deliveries.every(request => request.payload.method === 'JSONRPC.Ping'));
    assert.equal((await tv.message({type:'state'})).device.mode,'browser');
});

test('manual send uses the current playback position without switching automatic routing', async () => {
    const tv = workerFixture();
    const popup = {url:tv.extension+'popup.html'};
    for (const [mode, endpoint] of [['kodi','http://kodi.invalid:8080'],['tv','http://epg.invalid:58082']]) {
        await tv.message({type:'deviceSettings',mode,endpoint},popup);
    }
    await tv.message({type:'deviceSettings',mode:'browser'},popup);
    await tv.message({type:'mode',until:-1});
    const url = 'https://music.youtube.com/watch?v=abcdefghijk&start=3&yt=1';
    tv.navigate(url);
    for (const [mode,file] of [
        ['kodi',KODI_PLUGIN + 'action=connect_audio&videoId=abcdefghijk'],
        ['tv','tizen://share/tube/music/abcdefghijk?start=27']
    ]) {
        const body = {type:'deviceSendNow',mode,tabId:5,url,time:27.9};
        assert.match((await tv.message(body,popup)).message,/přijat/);
        assert.equal(tv.deliveries.at(-1).payload.params.item.file,file);
        if (mode === 'kodi') {
            assert.equal(tv.deliveries.at(-1).payload.params.options.resume.seconds,27);
            assert.equal(tv.session().kodiLastDispatch.endpoint,'http://kodi.invalid:8080/jsonrpc');
            assert.equal(tv.session().kodiLastDispatch.at,1000);
        }
    }
    assert.equal(tv.deliveries.length,2);
    assert.equal((await tv.message({type:'state'})).device.mode,'browser');
    assert.equal((await tv.message({type:'state'})).enabled,false);
    assert.equal(tv.captured.url,undefined,'manual sending does not navigate the current tab');

    const stale = {type:'deviceSendNow',mode:'tv',tabId:5,url:'https://youtu.be/abcdefghi02'};
    assert.match((await tv.message(stale,popup)).error,/nahrazeno/);
    assert.match((await tv.message({...stale,url},{url:'https://www.youtube.com/'})).error,/jen z nabídky/);
    assert.equal(tv.deliveries.length,2,'stale tab or non-popup requests never play media');
});


test('context menu sends Google video links without opening them and rejects non-media destinations', async () => {
    const tv = workerFixture();
    tv.captured.onInstalled();
    await flushWorker();
    assert.ok(tv.captured.menus.some(item => item.id === 'send-link-kodi'));
    assert.ok(tv.captured.menus.some(item => item.id === 'send-link-tv'));
    const popup = {url:tv.extension+'popup.html'};
    for (const [mode, endpoint] of [['kodi','http://kodi.invalid:8080'],['tv','http://epg.invalid:58082']]) {
        await tv.message({type:'deviceSettings',mode,endpoint},popup);
    }
    await tv.message({type:'deviceSettings',mode:'browser'},popup);
    tv.captured.menuClicked({menuItemId:'send-link-kodi',linkUrl:
        'https://www.google.cz/url?q=https%3A%2F%2Fyoutu.be%2Fabcdefghijk%3Ft%3D15s'});
    await flushWorker();
    assert.equal(tv.deliveries[0].payload.params.item.file,KODI_PLUGIN + 'action=play&videoId=abcdefghijk');
    assert.equal(tv.deliveries[0].payload.params.options.resume.seconds,15);
    assert.equal(tv.captured.newTab,undefined,'successful link send keeps the results page open');

    tv.captured.menuClicked({menuItemId:'send-link-tv',linkUrl:'https://music.youtube.com/watch?v=abcdefghijk'});
    await flushWorker();
    assert.equal(tv.deliveries[1].payload.params.item.file,'tizen://share/tube/music/abcdefghijk');

    tv.captured.menuClicked({menuItemId:'send-link-tv',
        linkUrl:'https://www.google.cz/url?q=https%3A%2F%2Fexample.invalid%2Fabcdefghijk'});
    await flushWorker();
    assert.equal(tv.deliveries.length,2);
    const feedback = new URL(tv.captured.newTab);
    assert.equal(feedback.pathname,'/device-send.html');
    assert.match(feedback.searchParams.get('notice'),/nevede na podporované/);
    assert.equal((await tv.message({type:'state'})).device.mode,'browser');
});


test('queued automatic playback is dropped when the dispatch tab leaves its status page', async () => {
    const tv = workerFixture();
    const popup = {url:tv.extension+'popup.html'};
    await tv.message({type:'deviceSettings',mode:'kodi',endpoint:'http://kodi.invalid:8080'},popup);
    let release;
    tv.holdRpc(new Promise(resolve => { release = resolve; }));
    const prepare = async id => {
        tv.navigate('https://youtu.be/'+id);
        await flushWorker();
        const landing = new URL(tv.captured.url);
        return tv.message({type:'deviceDispatch',ticket:landing.hash.slice(1)},
            {url:landing.href,tab:{id:5}});
    };
    const first = prepare('abcdefghij1');
    await flushWorker();
    assert.equal(tv.deliveries.length,1);
    const queued = prepare('abcdefghij2');
    await flushWorker();
    assert.equal(tv.deliveries.length,1,'second command waits for the request already in flight');
    tv.navigate('https://example.invalid/');
    release();
    assert.match((await first).message,/přijat/);
    assert.match((await queued).message,/Odeslání se nepodařilo/);
    assert.equal(tv.deliveries.length,1,'no device request for a departed page');
});

test('an in-flight Kodi request does not delay sending to Samsung', async () => {
    const tv = workerFixture();
    const popup = {url:tv.extension+'popup.html'};
    await tv.message({type:'deviceSettings',mode:'kodi',endpoint:'http://kodi.invalid:8080'},popup);
    await tv.message({type:'deviceSettings',mode:'tv',endpoint:'http://epg.invalid:58082'},popup);
    let release;
    tv.holdRpc(new Promise(resolve => { release = resolve; }));
    const url = 'https://youtu.be/abcdefghijk';
    tv.captured.menuClicked({menuItemId:'send-link-kodi',linkUrl:url});
    await flushWorker();
    assert.equal(tv.deliveries.length,1);

    tv.holdRpc(undefined);
    tv.captured.menuClicked({menuItemId:'send-link-tv',linkUrl:url});
    await flushWorker();
    const urls = tv.deliveries.map(request => request.url);
    release();
    await flushWorker();
    assert.deepEqual(urls,['http://kodi.invalid:8080/jsonrpc','http://epg.invalid:58082/jsonrpc']);
    assert.equal(tv.captured.newTab,undefined);
});

test('CONNECT popup saves devices separately, then enables automatic Kodi sends with one switch', async () => {
    const tv = workerFixture();
    const popup = {url:tv.extension+'popup.html'};
    await tv.message({type:'mode',until:-1});
    assert.equal((await tv.message({type:'state'})).device.mode,'browser');
    const elements = new Map();
    function element(id) {
        if (!elements.has(id)) elements.set(id,{
            value:'',textContent:'',options:['browser','kodi','tv'].map(value=>({value})),
            parentElement:{classList:{toggle(){},add(){}}},
            addEventListener(name,fn){this[name]=fn;},
            setAttribute(){}
        });
        return elements.get(id);
    }
    const context=vm.createContext({
        URL, document:{getElementById:element,addEventListener(){},dispatchEvent(){}}, clearTimeout(){}, setTimeout(){},
        chrome:{
            tabs:{query:async()=>[{id:5}]},
            scripting:{getRegisteredContentScripts:async()=>[]},
            storage:{local:{get:async defaults=>defaults},session:{get:async defaults=>defaults}},
            permissions:{request:async()=>true},
            runtime:{getManifest:()=>JSON.parse(source('manifest.json')),sendMessage:message=>tv.message(message,popup)}
        }
    });
    // The extension loads classic scripts into one shared global scope.
    for (const match of source('popup.html').matchAll(/<script src="([^"]+)"><\/script>/g)) {
        vm.runInContext(source(match[1]),context,{filename:match[1]});
    }
    await flushWorker();
    assert.equal(element('device-save').disabled,false);
    assert.equal(element('device-test').disabled,false);
    assert.equal(element('hide-tiktok').disabled,false);
    assert.equal(element('keep-google-results').disabled,false);
    assert.equal(tv.deliveries.length,0,'loading the popup does not query Kodi playback');
    assert.equal(element('auto-route').checked,false);
    const target=element('route-target');
    assert.equal(target.options[1].disabled,true);
    element('device-address').value='http://kodi.invalid:8080';
    await element('device-save').click();
    assert.match(element('device-status').textContent,/Zařízení uloženo/);
    assert.equal(target.options[1].disabled,false);
    assert.equal(target.options[2].disabled,true);
    target.value='kodi';
    await target.change();
    assert.equal(element('route-label').textContent,'[ KODI ]');
    assert.equal((await tv.message({type:'state'})).enabled,false);
    const automatic=element('auto-route');
    automatic.checked=true;
    await automatic.change();
    assert.match(element('status').textContent,/\[ KODI \].*AUTOMATICKY/);

    tv.navigate('https://youtu.be/abcdefghijk?t=18');
    await flushWorker();
    const landing=new URL(tv.captured.url);
    await tv.message({type:'deviceDispatch',ticket:landing.hash.slice(1)},{url:landing.href,tab:{id:5}});
    assert.equal(tv.deliveries.length,1);
    assert.equal(tv.deliveries[0].payload.params.item.file,KODI_PLUGIN + 'action=play&videoId=abcdefghijk');
    assert.equal(tv.deliveries[0].payload.params.options.resume.seconds,18);
    automatic.checked=false;
    await automatic.change();
    assert.equal((await tv.message({type:'state'})).device.mode,'kodi','turning off preserves the target');
    tv.navigate('https://youtu.be/abcdefghij2');
    await flushWorker();
    assert.equal(tv.deliveries.length,1);
});


test('a regex Chrome rejects for size is skipped and the short link still redirects after navigation', async () => {
    const tv=workerFixture({regexSupported:regex=>!regex.includes('index')});
    await tv.message({type:'mode',until:0});
    assert.equal(tv.captured.checkedRegex.length,6);
    assert.ok(tv.captured.checkedRegex.every(options => options.requireCapturing && options.isCaseSensitive));
    const installed=tv.rules().filter(rule=>rule.condition.regexFilter);
    assert.equal(installed.length,3);
    assert.ok(installed.every(rule=>!rule.condition.regexFilter.includes('index')));
    assert.ok(tv.rules().some(rule=>rule.condition.urlFilter?.includes('/watch?')));
    tv.navigate('https://youtu.be/abcdefghijk?t=30s&list=PLsample&index=2');
    await flushWorker();
    assert.equal(tv.captured.url,'https://yt.south-fork.uk/watch?t=30s&list=PLsample&index=2&v=abcdefghijk');
    assert.equal(new Set(tv.rules().map(rule=>rule.id)).size,tv.rules().length);
});


test('Kodi can be selected before a page commits and still sends exactly once', async () => {
    const url='https://youtu.be/abcdefghijk?start=21';
    for (const canIntercept of [true,false]) {
        const tv=workerFixture();
        await tv.message({type:'deviceSettings',mode:'kodi',endpoint:'http://kodi.invalid:8080'},
            {url:tv.extension+'popup.html'});
        tv.beforeNavigate(url,canIntercept?url:'https://example.invalid/');
        await flushWorker();
        if (canIntercept) assert.match(tv.captured.url,/device-send\.html#/);
        else {
            assert.equal(tv.captured.url,undefined,'ignore a stale or unavailable pending URL');
            tv.navigate(url);
            await flushWorker();
        }
        const landing=new URL(tv.captured.url);
        tv.captured.committed({frameId:0,tabId:5,url});
        await flushWorker();
        assert.equal(tv.captured.url,landing.href);
        const sender={url:landing.href,tab:{id:5}};
        const request={type:'deviceDispatch',ticket:landing.hash.slice(1)};
        assert.match((await tv.message(request,sender)).message,/přijat/);
        await tv.message(request,sender);
        assert.equal(tv.deliveries.length,1);
        assert.equal(tv.deliveries[0].payload.params.item.file,KODI_PLUGIN + 'action=play&videoId=abcdefghijk');
        assert.equal(tv.deliveries[0].payload.params.options.resume.seconds,21);
    }
});

test('automatic device mode can process Google video redirect links, while leaving ordinary search alone', async () => {
    const tv=workerFixture();
    const wrapper='https://www.google.cz/url?url=';
    const media='https://music.youtube.com/watch?v=abcdefghijk&t=42s';
    const url=wrapper+encodeURIComponent(media);
    const popup={url:tv.extension+'popup.html'};
    tv.beforeNavigate(url,url);
    await flushWorker();
    assert.equal(tv.captured.url,undefined,'browser routing does not take over the Google wrapper');
    await tv.message({type:'deviceSettings',mode:'tv',endpoint:'http://epg.invalid:58082'},popup);

    for (const link of [
        wrapper+encodeURIComponent('https://example.invalid/watch?v=abcdefghijk'),
        wrapper+encodeURIComponent('https://www.youtube.com/results?search_query=test'),
        wrapper+encodeURIComponent(media+'&yt=1'),
        'https://www.google.cz.example.invalid/url?url='+encodeURIComponent(media)
    ]) {
        tv.beforeNavigate(link,link);
        await flushWorker();
        assert.equal(tv.captured.url,undefined);
    }
    tv.beforeNavigate(url,url);
    await flushWorker();
    const landing=new URL(tv.captured.url);
    const reply=await tv.message({type:'deviceDispatch',ticket:landing.hash.slice(1)},
        {url:landing.href,tab:{id:5}});
    assert.equal(tv.deliveries.length,1);
    assert.equal(tv.deliveries[0].payload.params.item.file,'tizen://share/tube/music/abcdefghijk?start=42');
    assert.equal(reply.fallbackLink,media+'&yt=1');
});

const previewToken = 'CAUSGQoIN2U4Y2JlMjUSC1l6VXM4b2hTQjN3GAAg3emOxg9SAggB';
const previewUrl = 'https://www.google.com/search?udm=vids&q=fixture#sv=' + previewToken;

test('Google video thumbnails redirect to the current TubeHaus server even without Google host access', async () => {
    const tv = workerFixture({withholdGoogleTabUrl:true});
    tv.state.destination = tv.fallback;
    tv.changePreview(previewUrl, 'fragment');
    await flushWorker();
    assert.equal(tv.captured.url, 'https://tube.haus/watch?v=YzUs8ohSB3w');
    assert.equal(tv.deliveries.length, 0);
});

test('Google thumbnail history changes send exactly the selected video to Kodi or Samsung', async () => {
    for (const [mode, endpoint, file, event] of [
        ['kodi', 'http://kodi.invalid:8080', KODI_PLUGIN + 'action=play&videoId=YzUs8ohSB3w', 'history'],
        ['tv', 'http://epg.invalid:58082', 'tizen://share/tube/video/YzUs8ohSB3w', 'fragment'],
    ]) {
        const tv = workerFixture({withholdGoogleTabUrl:true});
        await tv.message({type:'deviceSettings',mode,endpoint},{url:tv.extension+'popup.html'});
        tv.changePreview(previewUrl, event);
        await flushWorker();
        tv.changePreview(previewUrl,event === 'history' ? 'fragment' : 'history');
        await flushWorker();
        assert.equal(tv.deliveries.length,1);
        assert.equal(tv.deliveries[0].payload.params.item.file,file);
        assert.equal(tv.tabUrl(),previewUrl,'stay on Google while sending to the device');
        assert.equal(tv.captured.url,undefined,'never open the success page');
    }
});

test('Google results send linked videos and unambiguous thumbnails without changing the tab', async () => {
    const tv = workerFixture();
    const page = previewUrl.split('#')[0], url = 'https://youtu.be/abcdefghijk?t=19';
    const popup = {url:tv.extension+'popup.html'};
    await tv.message({type:'deviceSettings',mode:'kodi',endpoint:'http://kodi.invalid:8080'},popup);
    tv.state.keepGoogleResults = true;
    tv.navigate(page);
    await flushWorker();
    const google = {url:page,tab:{id:5},frameId:0,documentId:'document-google'};
    const sent = [];
    let click, changed, navigated;
    const anchor = {href:url};
    const card = {closest:selector=>selector === '#search' ? {} : null, querySelectorAll:()=>[anchor]};
    const title = {closest:selector=>selector === 'a[href]' ? anchor : null};
    const thumb = {closest:selector=>selector.startsWith('img') ? thumb : selector.startsWith('.Mjj') ? card : null};
    const context = vm.createContext({
        URL, URLSearchParams, atob,
        clearTimeout(){}, setTimeout(){},
        location:{href:page,assign(value){navigated=value;}},
        window:{addEventListener(name,fn,capture){ if(name==='click'&&capture)click=fn; }},
        chrome:{
            storage:{local:{get:async defaults=>({...defaults,...tv.state})},onChanged:{addListener(fn){changed=fn;}}},
            runtime:{sendMessage(message){sent.push(message);return tv.message(message,google);}}
        }
    });
    for (const script of ['common.js','device.js','google-connect.js']) vm.runInContext(source(script),context);
    await flushWorker();
    function event(target,extra={}){
        const e={target,isTrusted:true,button:0,preventDefault(){this.prevented=true;},
            stopImmediatePropagation(){this.stopped=true;},...extra};
        click(e);
        return e;
    }
    assert.equal(event(title).prevented,true);
    assert.equal(event(thumb).stopped,true);
    await flushWorker();
    // Sends to one endpoint may coalesce, but the later click must still send the exact item.
    assert.equal(sent.length,2);
    assert.ok(tv.deliveries.length>=1);
    assert.ok(tv.deliveries.every(r=>r.payload.params.item.file===KODI_PLUGIN+'action=play&videoId=abcdefghijk'));
    assert.equal(tv.deliveries.at(-1).payload.params.options.resume.seconds,19);
    assert.equal(tv.tabUrl(),page);
    assert.equal(navigated,undefined);
    assert.equal(event(title,{ctrlKey:true}).prevented,undefined);
    card.querySelectorAll=()=>[anchor,{href:'https://youtu.be/abcdefghi02'}];
    assert.equal(event(thumb).prevented,undefined,'do not guess between two different results');
    changed({keepGoogleResults:{newValue:false}},'local');
    assert.equal(event(title).prevented,undefined);
    assert.equal(sent.length,2);
});

test('Google results display only the latest send error without replaying uncertain commands', async () => {
    const page='https://www.google.com/search?udm=vids&q=test', url='https://youtu.be/abcdefghijk';
    const calls=[], pending=[], notices=[], timers=new Map();
    let click, seq=0, navigated;
    const doc={
        body:{appendChild(node){notices.push(node);node.parentNode=this;},
            removeChild(node){node.parentNode=null;}},
        createElement(){return {style:{},setAttribute(name,value){this[name]=value;}};}
    };
    const context=vm.createContext({
        URL, URLSearchParams, atob, document:doc,
        location:{href:page,assign(value){navigated=value;}},
        window:{addEventListener(name,fn){if(name==='click')click=fn;}},
        setTimeout(fn){timers.set(++seq,fn);return seq;},
        clearTimeout(id){timers.delete(id);},
        chrome:{
            storage:{local:{get:async defaults=>({...defaults,keepGoogleResults:true,device:{mode:'kodi'}})},
                onChanged:{addListener(){}}},
            runtime:{sendMessage(message){
                calls.push(message);
                return new Promise((resolve,reject)=>pending.push({resolve,reject}));
            }}
        }
    });
    for(const script of ['common.js','device.js','google-connect.js'])vm.runInContext(source(script),context);
    await flushWorker();
    const anchor={href:url}, target={closest:selector=>selector==='a[href]'?anchor:null};
    const send=()=>click({target,isTrusted:true,button:0,preventDefault(){},stopImmediatePropagation(){}});
    send();
    send();
    pending[0].resolve({handled:true,notice:'Old failure'});
    await flushWorker();
    assert.equal(notices.length,0,'a previous response must not cover a newer selection');
    pending[1].resolve({handled:true,notice:'Kodi neodpovídá'});
    await flushWorker();
    assert.equal(notices.length,1);
    assert.equal(notices[0].textContent,'Kodi neodpovídá');
    assert.equal(notices[0].role,'alert');
    assert.equal(navigated,undefined);
    send();
    pending[2].reject(Error('Connection closed'));
    await flushWorker();
    assert.match(notices.at(-1).textContent,/Odeslání se nepodařilo/);
    assert.equal(navigated,undefined,'an uncertain send must not navigate or replay the video');
    assert.equal(calls.length,3);
});

test('a slow earlier Google click cannot replace a newer click before either is queued', async () => {
    const tv=workerFixture(), page=previewUrl.split('#')[0];
    const popup={url:tv.extension+'popup.html'};
    await tv.message({type:'deviceSettings',mode:'kodi',endpoint:'http://kodi.invalid:8080'},popup);
    tv.state.keepGoogleResults=true;
    tv.navigate(page);
    await flushWorker();
    let release, calls=0;
    const blocked=new Promise(resolve=>{release=resolve;});
    tv.hookStorage(async defaults=>{
        if (Object.hasOwn(defaults,'keepGoogleResults') && ++calls===1) await blocked;
    });
    const sender={url:page,tab:{id:5},frameId:0,documentId:'document-google'};
    const first=tv.message({type:'googleLink',url:'https://youtu.be/abcdefghij1'},sender);
    await flushWorker();
    const second=tv.message({type:'googleLink',url:'https://youtu.be/abcdefghij2'},sender);
    assert.equal((await second).handled,true);
    release();
    assert.equal((await first).handled,true);
    assert.deepEqual(tv.deliveries.map(row=>row.payload.params.item.file),
        [KODI_PLUGIN+'action=play&videoId=abcdefghij2']);
});

test('Kodi controls read volume and timeline, then seek only if the same item is still playing', async () => {
    const tv = workerFixture();
    const popup = {url:tv.extension+'popup.html'};
    await tv.message({type:'deviceSettings',mode:'kodi',endpoint:'http://kodi.invalid:8080'},popup);
    let file='https://stream.invalid/fixture.mp4', playerid=1, canseek=true;
    tv.setRpcResult(({method,params})=>({id:1,result:{
        'Application.GetProperties':{volume:41,muted:false},
        'Application.SetVolume':params.volume,
        'Application.SetMute':params.mute,
        'Player.GetActivePlayers':playerid===null?[]:[{playerid,type:playerid===0?'audio':'video'}],
        'Player.GetProperties':{time:{seconds:23},totaltime:{minutes:2},canseek,speed:1},
        'Player.GetItem':{item:{file}},
        'Player.Seek':{time:params.value?.time},
        'Player.PlayPause':{speed:0},
        'Player.GoTo':'OK',
    }[method]}));
    const call = (action,extra={}) => tv.message({type:'kodiControl',action,...extra},popup);
    const {volume,muted,player}=await call('state');
    assert.deepEqual([volume,muted,player.time,player.duration],[41,false,23,120]);
    assert.match(player.token,/^[a-f0-9-]{36}$/);
    assert.equal(Object.hasOwn(player,'file'),false,'do not return the backing media URL to the UI');
    assert.equal(player.speed,1);
    await call('playPause');
    assert.deepEqual(tv.deliveries.at(-1).payload.params,{playerid:1,play:'toggle'});
    assert.equal(tv.deliveries.at(-1).payload.method,'Player.PlayPause');
    for(const [action,to] of [['previous','previous'],['next','next']]) {
        await call(action);
        assert.equal(tv.deliveries.at(-1).payload.method,'Player.GoTo');
        assert.deepEqual(tv.deliveries.at(-1).payload.params,{playerid:1,to});
    }
    assert.equal((await call('volume',{value:67})).volume,67);
    assert.equal((await call('mute',{value:true})).muted,true);
    assert.equal((await call('seek',{value:91,token:player.token})).time,91);
    assert.deepEqual(tv.deliveries.at(-1).payload.params,
        {playerid:1,value:{time:{hours:0,minutes:1,seconds:31,milliseconds:0}}});
    file='https://stream.invalid/replacement.mp4';
    assert.match((await call('seek',{value:10,token:player.token})).error,/jinou položku/);
    assert.equal(tv.deliveries.filter(r=>r.payload.method==='Player.Seek').length,1);
    assert.match((await call('volume',{value:101})).error,/Neplatný/);
    assert.match((await tv.message({type:'kodiControl',action:'mute',value:true},{url:previewUrl})).error,/jen z nabídky/);
    canseek=false;
    assert.equal((await call('state')).player.token,'');
    playerid=null;
    assert.equal((await call('state')).player,null);
    const before=tv.deliveries.filter(row=>['Player.PlayPause','Player.GoTo'].includes(row.payload.method)).length;
    for(const action of ['playPause','previous','next'])
        assert.match((await call(action)).error,/nic nepřehrává/);
    assert.equal(tv.deliveries.filter(row=>['Player.PlayPause','Player.GoTo'].includes(row.payload.method)).length,before);
});

test('Kodi controls remain available when stream details or timing are unavailable', async () => {
    const tv=workerFixture(), popup={url:tv.extension+'popup.html'};
    await tv.message({type:'deviceSettings',mode:'kodi',endpoint:'http://kodi.invalid:8080'},popup);
    let missing='';
    tv.setRpcResult(({method})=>{
        if(method===missing)return {id:1,error:{message:'Temporarily unavailable'}};
        return {id:1,result:{
            'Application.GetProperties':{volume:25,muted:false},
            'Player.GetActivePlayers':[{playerid:1,type:'video'}],
            'Player.GetProperties':{time:{seconds:23},totaltime:{minutes:2},canseek:true},
            'Player.GetItem':{item:{file:'https://stream.invalid/live'}},
        }[method]};
    });
    const call=(action,extra={})=>tv.message({type:'kodiControl',action,...extra},popup);
    const original=await call('state');
    assert.ok(original.player.token);
    missing='Player.GetItem';
    const withoutFile=await call('state');
    assert.equal(withoutFile.volume,25);
    assert.equal(withoutFile.player.time,23);
    assert.equal(withoutFile.player.token,'');
    assert.match((await call('seek',{value:20,token:original.player.token})).error,/Obnov/);
    missing='Player.GetProperties';
    const withoutTiming=await call('state');
    assert.equal(withoutTiming.volume,25);
    assert.equal(withoutTiming.player.timeKnown,false);
    assert.equal(withoutTiming.player.token,'');
    assert.equal(tv.deliveries.filter(row=>row.payload.method==='Player.Seek').length,0);
});

test('Kodi popup controls transport, stops polling when closed and abandons a drag across an item change', async () => {
    const controls = new Map(), timers = new Map(), calls = [];
    let id = 0, playback = {token:'first',time:25,duration:120,speed:1};
    const get = key => {
        if (!controls.has(key)) controls.set(key,{
            value:'0',open:false,textContent:'',setAttribute(){},
            addEventListener(name,fn){this[name]=fn;}
        });
        return controls.get(key);
    };
    const popup = vm.createContext({
        document:{getElementById:get,addEventListener(){}},
        redirectorPopup:{async send(message){
            calls.push(message);
            return message.action==='state'?{volume:30,muted:false,player:playback}:{ok:true};
        }},
        setTimeout(fn){timers.set(++id,fn);return id;},
        clearTimeout(id){timers.delete(id);}
    });
    vm.runInContext(source('kodi-controls.js'),popup);
    const section=get('kodi-controls'), slider=get('kodi-seek');
    assert.equal(calls.filter(call=>call.action==='state').length,0);
    section.open=true;
    section.toggle();
    await flushWorker();
    assert.equal(get('kodi-seek-time').textContent,'0:25 / 2:00');
    assert.equal(get('kodi-volume-value').textContent,'30 %');
    assert.match(get('kodi-play-pause').textContent,/Pauza/);
    for (const [id,action] of [['kodi-previous','previous'],['kodi-play-pause','playPause'],['kodi-next','next']]) {
        assert.ok(source('popup.html').includes('id="'+id+'"'));
        assert.equal(get(id).disabled,false);
        await get(id).click();
        assert.equal(calls.at(-2).action,action);
    }
    playback.speed=0;
    [...timers.values()][0]();
    await flushWorker();
    assert.match(get('kodi-play-pause').textContent,/Přehrát/);
    slider.value='78';
    slider.input();
    assert.equal(get('kodi-seek-time').textContent,'1:18 / 2:00');
    await slider.change();
    assert.equal(calls.find(call=>call.action==='seek')?.value,78);

    slider.value='81';
    slider.input();
    playback={token:'second',time:4,duration:60};
    [...timers.values()][0]();
    await flushWorker();
    await slider.change();
    assert.equal(calls.filter(call=>call.action==='seek').length,1);
    assert.equal(get('kodi-seek-time').textContent,'0:04 / 1:00');
    playback={token:'',time:4,duration:60,timeKnown:true};
    [...timers.values()][0]();
    await flushWorker();
    assert.equal(get('kodi-control-status').textContent,'Přetáčení není dostupné.');
    assert.equal(slider.disabled,true);
    playback={token:'',time:0,duration:0,timeKnown:false};
    [...timers.values()][0]();
    await flushWorker();
    assert.equal(get('kodi-seek-time').textContent,'– / –');
    assert.equal(get('kodi-control-status').textContent,'Čas přehrávání není dostupný.');
    assert.equal(slider.disabled,true);
    assert.equal(get('kodi-volume').disabled,false);
    playback=null;
    [...timers.values()][0]();
    await flushWorker();
    for(const id of ['kodi-previous','kodi-play-pause','kodi-next']) assert.equal(get(id).disabled,true);
    section.open=false;
    section.toggle();
    assert.equal(timers.size,0,'closing the controls stops playback polling');
});

test('Kodi popup opens during playback and respects manual closing and a slow start', async () => {
    async function fixture({profile=true, playing=true, recent=false, deferred=false}={}) {
        const elements=new Map(), timers=new Map(), events=new Map(), calls=[];
        let counter=0;
        const releases=[];
        const get=id=>{
            if(!elements.has(id))elements.set(id,{open:false,value:'0',textContent:'',setAttribute(){},
                addEventListener(name,fn){this[name]=fn;}});
            return elements.get(id);
        };
        const state=()=>({volume:30,muted:false,player:playing?{token:'',time:2,duration:100}:null});
        const popup=vm.createContext({
            Date, document:{getElementById:get,addEventListener(name,fn){events.set(name,fn);}},
            chrome:{storage:{session:{get:async()=>({kodiLastDispatch:recent?
                {endpoint:'http://kodi.invalid/jsonrpc',at:Date.now()}:null})}}},
            redirectorPopup:{async send(message){
                calls.push(message);
                if(message.type==='state')return {deviceProfiles:profile?{kodi:'http://kodi.invalid/jsonrpc'}:{}};
                if(deferred)return new Promise(resolve=>{releases.push(()=>resolve(state()));});
                return state();
            }},
            setTimeout(fn){timers.set(++counter,fn);return counter;},
            clearTimeout(id){timers.delete(id);}
        });
        vm.runInContext(source('kodi-controls.js'),popup);
        await flushWorker();
        return {get,calls,timers,events,release:()=>releases.forEach(resolve=>resolve()),play:()=>{playing=true;},
            fire(){const [id,fn]=timers.entries().next().value;timers.delete(id);fn();}};
    }
    const active=await fixture();
    assert.equal(active.get('kodi-controls').open,true,'an active Kodi player opens the controls');
    assert.equal(active.get('kodi-seek-time').textContent,'0:02 / 1:40');
    active.get('kodi-controls').toggle();
    assert.equal(active.calls.filter(call=>call.action==='state').length,1,'initial response is reused');
    active.events.get('redirector-kodi-sent')();
    await flushWorker();
    assert.equal(active.calls.filter(call=>call.action==='state').length,2,'an open control refreshes after sending');
    assert.equal(active.timers.size,1,'refresh continues polling');
    active.get('kodi-controls').open=false;
    active.get('kodi-controls').toggle();
    assert.equal(active.timers.size,0);
    active.events.get('redirector-kodi-sent')();
    await flushWorker();
    assert.equal(active.get('kodi-controls').open,false,'manual close is respected');

    const idle=await fixture({playing:false});
    assert.equal(idle.get('kodi-controls').open,false);
    assert.equal(idle.timers.size,0,'idle Kodi is checked once');
    idle.events.get('redirector-kodi-sent')();
    await flushWorker();
    assert.equal(idle.timers.size,1,'a send from the popup starts the short check window');
    idle.play();
    idle.fire();
    await flushWorker();
    assert.equal(idle.get('kodi-controls').open,true);
    const delayed=await fixture({playing:false,recent:true});
    assert.equal(delayed.timers.size,1,'a recently sent item gets a short start window');
    delayed.play();
    delayed.fire();
    await flushWorker();
    assert.equal(delayed.get('kodi-controls').open,true);
    const missing=await fixture({profile:false});
    assert.equal(missing.calls.filter(call=>call.action==='state').length,0);
    const race=await fixture({deferred:true});
    race.get('kodi-controls').open=true;
    race.get('kodi-controls').toggle();
    race.get('kodi-controls').open=false;
    race.get('kodi-controls').toggle();
    race.release();
    await flushWorker();
    assert.equal(race.get('kodi-controls').open,false,'a late reply cannot undo a manual close');
});

test('unrecognized Google previews, ordinary searches, stale events and Back do not redirect', async () => {
    const tv = workerFixture({withholdGoogleTabUrl:true});
    const altered = Buffer.from(previewToken,'base64url');
    altered[1] = 2;
    for (const url of [
        previewUrl.split('#')[0],
        previewUrl.replace('udm=vids','udm=2'),
        previewUrl.replace('google.com','google.com.invalid'),
        previewUrl.replace('/search','/other'),
        previewUrl.replace(previewToken,previewToken.slice(0,21)),
        previewUrl.replace(previewToken,altered.toString('base64url')),
    ]) {
        tv.changePreview(url);
        await flushWorker();
        assert.equal(tv.captured.url,undefined);
    }
    tv.captured.fragment?.({url:previewUrl,frameId:0,tabId:5,documentId:'old-document'});
    await flushWorker();
    assert.equal(tv.captured.url,undefined,'ignore a stale frame URL');
    tv.changePreview(previewUrl,'fragment',['forward_back']);
    await flushWorker();
    assert.equal(tv.captured.url,undefined,'do not trap the browser Back button');
    tv.state.until = -1;
    tv.changePreview(previewUrl);
    await flushWorker();
    assert.equal(tv.captured.url,undefined,'respect the global pause');
});


test('health checks keep existing Chrome rules until their destination or enabled state changes', async () => {
    const tv=workerFixture();
    await tv.message({type:'probe'});
    assert.equal(tv.ruleWrites(),1);
    await tv.message({type:'probe'});
    assert.equal(tv.ruleWrites(),1,'healthy rechecks do not reinstall unchanged rules');
    tv.setAvailable([tv.fallback]);
    await tv.message({type:'probe'});
    assert.equal(tv.ruleWrites(),2);
    assert.ok(tv.rules().some(rule=>rule.action.redirect?.transform?.host==='tube.haus'));
    await tv.message({type:'mode',until:-1});
    assert.equal(tv.ruleWrites(),3);
    assert.equal(tv.rules().length,0);
    await tv.message({type:'probe'});
    assert.equal(tv.ruleWrites(),3,'polling while disabled does not reinstall rules');
    await tv.message({type:'mode',until:0});
    assert.equal(tv.ruleWrites(),4);
});
