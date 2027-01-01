'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {screen} = require('./tube-harness');

async function run() {
    const [, , base, kind, source = 'tube'] = process.argv;
    assert.match(base, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
    assert.ok(kind === 'music' || kind === 'video');
    async function wakeFromExistingSection() {
        const requests = [], timers = new Map();
        let handoff, id = 0;
        const doc = {hidden:false, addEventListener(){}, removeEventListener(){}};
        const win = {addEventListener(){}, removeEventListener(){}};
        function Xhr() {
            this.open = (_method, url) => { this.url = url; };
            this.send = () => requests.push(this);
            this.abort = () => {};
        }
        const context = vm.createContext({document:doc, window:win, XMLHttpRequest:Xhr,
            localStorage:{getItem:() => JSON.stringify({address:'http://bridge.invalid:58081', code:'fictional-code'})},
            setTimeout(fn, ms) { timers.set(++id, {fn, ms}); return id; },
            clearTimeout(timer) { timers.delete(timer); }});
        for (const file of ['tube-media.js', 'tube-wake.js'])
            vm.runInContext(fs.readFileSync(require.resolve('../' + file), 'utf8'), context);
        context.tubeWake.start(value => { handoff = value; return true; });
        for (const [key, timer] of [...timers]) if (timer.ms === 80 && timers.delete(key)) timer.fn();
        const request = requests.at(-1);
        const response = await fetch(wireUrl(request.url));
        assert.equal(response.status, 200);
        request.status = response.status;
        request.responseText = await response.text();
        request.onload();
        assert.ok(handoff);
        return handoff;
    }

    function wireUrl(url) {
        const parsed = new URL(url);
        assert.equal(parsed.origin, 'http://bridge.invalid:58081');
        return base + parsed.pathname + parsed.search;
    }

    const launch = source === 'wake' ? {from:'iptv', cast:await wakeFromExistingSection()} : null;
    const tv = screen({launch});
    tv.setPlayerTime(0);

    async function exchange(request, status = 200) {
        const response = await fetch(wireUrl(request.x.url), {
            method: request.x.method,
            ...(request.body ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(request.body)} : {}),
        });
        assert.equal(response.status, status, new URL(request.x.url).pathname);
        if (status === 200) tv.respond(await response.json(), request);
        else {
            request.x.status = status;
            request.x.responseText = await response.text();
            request.x.onload();
        }
    }

    const latest = segment => tv.requests.findLast(request => request.x.url.includes(segment));
    if (source !== 'wake') {
        tv.flush(80);
        await exchange(latest('/cast/wait?'));
    }
    const expectedId = kind === 'music' ? 'abcdsong001' : 'abcdclip001';
    const metadata = latest('/api/v1/videos/');
    assert.match(metadata.x.url, new RegExp('/videos/' + expectedId + '\\?'));
    await exchange(latest('/cast/state'));
    await exchange(metadata);
    await exchange(latest('/cast/state'));

    const player = tv.remote.getState();
    assert.equal(player.playing, true);
    assert.equal(player.mediaType, kind === 'music' ? 'audio' : 'video');
    assert.equal(player.paused, kind === 'music');
    assert.equal(player.time, 1);
    assert.equal(tv.played.length, 1);
    const mediaUrl = wireUrl(tv.played[0]);
    assert.match(mediaUrl, kind === 'music' ? /\/audio\.ts\?start=1$/ : /\/join\/.*\/stream\.ts\?start=1$/);

    tv.flush(80);
    await exchange(latest('/cast/wait?'), 503);
    tv.setPlayerTime(1500);
    tv.flush(500);
    const beforeRecovery = latest('/cast/state');
    await exchange(latest('/cast/wait?'));
    const recovered = latest('/cast/state');
    assert.notEqual(recovered, beforeRecovery, 'recovery sends fresh state even with a duplicate command');
    assert.equal(recovered.body.v, expectedId);
    assert.equal(tv.played.length, 1, 'recovering cast controls never restarts playback');
    await exchange(recovered);

    tv.press(413);
    await exchange(latest('/cast/state'));
    process.stdout.write(JSON.stringify({mediaUrl}));
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
