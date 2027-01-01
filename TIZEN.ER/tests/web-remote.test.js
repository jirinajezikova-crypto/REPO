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
    let counter = 0;
    const box = vm.createContext({
        document: {getElementById: node}, AbortController,
        fetch: (url, options) => new Promise(resolve => requests.push({url, options, resolve})),
        setInterval: callback => { poll = callback; },
        setTimeout: callback => { timers.set(++counter, callback); return counter; },
        clearTimeout: id => timers.delete(id),
    });
    vm.runInContext(script, box);
    return {node, box, requests, poll,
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
    assert.equal(ui.node('st').textContent, 'Čekám na TV');

    const samples = [
        [{page: 'iptv', playing: true, channel: 'ČT 1'}, 'IPTV.ER · Přehrává se · ČT 1'],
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
