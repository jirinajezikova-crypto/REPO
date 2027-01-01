'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const python = fs.readFileSync(path.join(__dirname, '../../TIZEN-EPG/epg_server.py'), 'utf8');
const html = python.match(/^REMOTE_HTML = r"""([\s\S]*?)"""/m)[1];
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function remote() {
    const nodes = new Map(), requests = [], timers = new Map();
    const node = id => {
        if (!nodes.has(id)) nodes.set(id, {textContent: '', attributes: {},
            setAttribute(name, value) { this.attributes[name] = value; },
            removeAttribute(name) { delete this.attributes[name]; }});
        return nodes.get(id);
    };
    let poll;
    let counter = 0, now = Date.now();
    const box = vm.createContext({
        document: {getElementById: node}, AbortController,
        Date: class extends Date { static now() { return now; } },
        fetch: (url, options) => new Promise(resolve => requests.push({url, options, resolve})),
        setInterval: callback => { poll = callback; },
        setTimeout: callback => { timers.set(++counter, callback); return counter; },
        clearTimeout: id => timers.delete(id),
    });
    vm.runInContext(script, box);
    return {node, box, requests, poll,
        advance(ms) { now += ms; },
        timeout() { for (const [id, run] of [...timers]) if (timers.delete(id)) run(); },
        async reply(data, request = requests.at(-1), status = 200) {
            request.resolve({ok: status >= 200 && status < 300, status, json: async () => data});
            await new Promise(resolve => setImmediate(resolve));
        },
    };
}

test('web remote displays the four TV modes, honest connection status and latest state', async () => {
    const ui = remote();
    await ui.reply({connected: false, page: 'iptv', playing: true, title: 'Old'});
    assert.equal(ui.node('st').textContent, 'Čekám na TV · Otevřete TIZEN.ER na televizi');

    const samples = [
        [{page: 'iptv', playing: true, channel: 'ČT 1'}, 'IPTV.ER · Přehrává se · ČT 1'],
        [{page: 'iptv', playing: false, iptvConnecting: true, channel: 'ČT 2'}, 'IPTV.ER · Připojuji · ČT 2'],
        [{page: 'play', playing: true, paused: true, title: 'Film'}, 'PLAY.ER · Pozastaveno · Film'],
        [{page: 'tube', mediaType: 'audio', tubeQueueSession: 'queue-1-1',
            tubeLoadingItem: {title: 'Skladba < živě'}}, 'TUBE|HAUS MUSIC · Připravuji · Skladba < živě'],
        [{page: 'tube', mediaType: 'video', playing: true, item: {title: 'Klip'}}, 'TUBE|HAUS VIDEO · Přehrává se · Klip'],
    ];
    for (const [state, expected] of samples) {
        ui.poll();
        await ui.reply({connected: true, ...state});
        assert.equal(ui.node('st').textContent, expected);
    }

    ui.poll();
    const old = ui.requests.at(-1);
    ui.poll();
    assert.equal(ui.requests.at(-1), old, 'only one status read normally in flight');
    ui.timeout();
    assert.ok(old.options.signal.aborted);
    assert.match(ui.node('st').textContent, /nepodařilo načíst/);
    ui.poll();
    await ui.reply({connected: true, page: 'tube', mediaType: 'video'});
    await ui.reply({connected: true, page: 'iptv', playing: true, title: 'stará zpráva'}, old);
    assert.equal(ui.node('st').textContent, 'TUBE|HAUS VIDEO');
});

test('web remote sends search text to the open mode and preserves explicit share URLs and TV keys', async () => {
    const ui = remote();
    await ui.reply({connected: true, page: 'tube', mediaType: 'audio'});
    ui.node('q').value = ' Hudební klip ';
    ui.box.sendSearch();
    assert.equal(ui.requests.at(-1).url, '/jsonrpc');
    assert.deepEqual(JSON.parse(ui.requests.at(-1).options.body),
        {jsonrpc: '2.0', id: 1, method: 'Input.SendText', params: {text: 'Hudební klip'}});
    await ui.reply({error: {code: -32602}});
    assert.match(ui.node('feedback').textContent, /nepodařilo odeslat/);

    ui.node('q').value = 'Film https://moviebase.app/movie/46838';
    ui.box.sendSearch();
    assert.equal(ui.requests.at(-1).url, '/tv/cmd');
    assert.deepEqual(JSON.parse(ui.requests.at(-1).options.body),
        {action: 'share', uri: 'Film https://moviebase.app/movie/46838'});
    await ui.reply({ok: true});
    assert.equal(ui.node('feedback').textContent, 'Příkaz odeslán');
    await ui.reply({connected: true, page: 'play'});

    assert.match(html, /onclick="k\(413\)"/);
    ui.box.k(413);
    assert.deepEqual(JSON.parse(ui.requests.at(-1).options.body), {action: 'key', code: 413});
    await ui.reply({ok: false}, ui.requests.at(-1), 503);
    assert.match(ui.node('feedback').textContent, /nepodařilo odeslat/);
});

test('the visible web zero sends a section switch instead of typing a digit into PLAY.ER', async () => {
    const ui = remote();
    await ui.reply({connected: true, page: 'play'});
    const click = html.match(/class="sectionSwitch" onclick="([^"]+)"/);
    assert.ok(click);
    vm.runInContext(click[1], ui.box);
    assert.equal(ui.requests.at(-1).url, '/tv/cmd');
    assert.deepEqual(JSON.parse(ui.requests.at(-1).options.body), {action: 'nav', target: 'toggle_tube'});
    await ui.reply({ok: true});
    await ui.reply({connected: true, page: 'tube', mediaType: 'audio'});
    assert.equal(ui.node('st').textContent, 'TUBE|HAUS MUSIC');
});

test('web TubeHaus buttons send separate catalog commands', async () => {
    const ui = remote();
    await ui.reply({connected: true, page: 'iptv'});
    for (const kind of ['music', 'video']) {
        const click = `openTubeCatalog('${kind}')`;
        assert.ok(html.includes(`onclick="${click}"`));
        vm.runInContext(click, ui.box);
        const request = ui.requests.at(-1);
        assert.equal(request.url, '/tv/cmd');
        assert.deepEqual(JSON.parse(request.options.body), {action: 'nav', target: 'tube', kind});
        await ui.reply({ok: true});
        await ui.reply({connected: true, page: 'tube', mediaType: kind === 'video' ? 'video' : 'audio'});
    }
});

test('rapid web navigation, OK, section changes and plain text reach the server in click order', async () => {
    const ui = remote();
    await ui.reply({connected: true, page: 'iptv'});
    ui.box.k(40);
    ui.box.k(13);
    ui.box.openTubeCatalog('video');
    ui.box.audio('mute');
    ui.node('q').value = 'Klip';
    ui.box.sendSearch();
    const commands = () => ui.requests.filter(r => r.options?.method === 'POST');
    const sequence = [
        ['/tv/cmd', {action: 'key', code: 40}, {ok: true}],
        ['/tv/cmd', {action: 'key', code: 13}, {ok: true}],
        ['/tv/cmd', {action: 'nav', target: 'tube', kind: 'video'}, {ok: true}],
        ['/jsonrpc', {jsonrpc: '2.0', id: 1, method: 'Input.ExecuteAction', params: {action: 'mute'}}, {result: 'OK'}],
        ['/jsonrpc', {jsonrpc: '2.0', id: 1, method: 'Input.SendText', params: {text: 'Klip'}}, {result: 'OK'}],
    ];
    for (const [i, [path, body, result]] of sequence.entries()) {
        assert.equal(commands().length, i + 1, 'send the next command only after the previous acknowledgement');
        const active = commands()[i];
        assert.equal(active.url, path);
        assert.deepEqual(JSON.parse(active.options.body), body);
        await ui.reply(result, active);
    }
    assert.equal(commands().length, sequence.length);
});

test('web navigation timeout drops the waiting OK and never retries the uncertain request', async () => {
    const ui = remote();
    await ui.reply({connected: true, page: 'iptv'});
    ui.box.k(40);
    const first = ui.requests.at(-1);
    ui.box.k(13);
    ui.timeout();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(first.options.signal.aborted);
    assert.match(ui.node('feedback').textContent, /nepodařilo odeslat/);
    await ui.reply({ok: true}, first);
    assert.equal(ui.requests.filter(r => r.url === '/tv/cmd').length, 1);
    ui.box.k(413);
    assert.deepEqual(JSON.parse(ui.requests.at(-1).options.body), {action: 'key', code: 413});
});

test('an expired pending action is dropped even if an earlier web command is acknowledged', async () => {
    const ui = remote();
    await ui.reply({connected: true, page: 'iptv'});
    ui.box.k(40);
    const first = ui.requests.at(-1);
    ui.box.k(13);
    ui.advance(4100);
    await ui.reply({ok: true}, first);
    assert.equal(ui.requests.filter(r => r.url === '/tv/cmd').length, 1);
    assert.match(ui.node('feedback').textContent, /vypršely/);
});

test('web audio buttons send rapid presses in order and display the reported volume', async () => {
    const ui = remote();
    await ui.reply({connected: true, page: 'play', volume: 32, muted: true});
    assert.equal(ui.node('audioStatus').textContent, 'Hlasitost 32 % · Ztlumeno');
    for (const action of ['volumeup', 'mute', 'volumedown']) {
        const click = `audio('${action}')`;
        assert.ok(html.includes(`onclick="${click}"`));
        vm.runInContext(click, ui.box);
    }
    const commands = () => ui.requests.filter(r => r.url === '/jsonrpc');
    assert.equal(commands().length, 1);
    for (const [i, action] of ['volumeup', 'mute', 'volumedown'].entries()) {
        assert.deepEqual(JSON.parse(commands()[i].options.body),
            {jsonrpc: '2.0', id: 1, method: 'Input.ExecuteAction', params: {action}});
        await ui.reply({result: 'OK'}, commands()[i]);
    }
    assert.equal(commands().length, 3);
    await ui.reply({connected: false}, ui.requests.findLast(r => r.url === '/tv/state'));
    assert.equal(ui.node('audioStatus').textContent, '');
});

test('a timed out audio command drops waiting presses and accepts new presses after recovery', async () => {
    const ui = remote();
    await ui.reply({connected: true, page: 'iptv'});
    ui.box.audio('volumeup');
    ui.box.audio('mute');
    const old = ui.requests.at(-1);
    ui.timeout();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(old.options.signal.aborted);
    assert.match(ui.node('feedback').textContent, /nepodařilo odeslat/);
    assert.equal(ui.requests.filter(r => r.url === '/jsonrpc').length, 1);
    ui.box.audio('volumedown');
    const current = ui.requests.at(-1);
    assert.equal(JSON.parse(current.options.body).params.action, 'volumedown');
    await ui.reply({result: 'OK'}, old);
    assert.equal(ui.requests.filter(r => r.url === '/jsonrpc').length, 2);
    await ui.reply({result: 'OK'}, current);
});

test('a slow share can finish without the audio command timeout', async () => {
    const ui = remote();
    await ui.reply({connected: true, page: 'play'});
    ui.node('q').value = 'https://moviebase.app/movie/46838';
    ui.box.sendSearch();
    const request = ui.requests.at(-1);
    ui.timeout();
    assert.equal(ui.node('feedback').textContent, '');
    await ui.reply({ok: true}, request);
    assert.equal(ui.node('feedback').textContent, 'Příkaz odeslán');
});

test('resolving a share does not block later web navigation', async () => {
    const ui = remote();
    await ui.reply({connected: true, page: 'play'});
    ui.node('q').value = 'https://moviebase.app/movie/46838';
    ui.box.sendSearch();
    const share = ui.requests.at(-1);
    ui.box.k(413);
    const stop = ui.requests.at(-1);
    assert.notEqual(share, stop);
    assert.deepEqual(JSON.parse(stop.options.body), {action: 'key', code: 413});
    await ui.reply({ok: true}, stop);
    await ui.reply({ok: false}, share);
});
