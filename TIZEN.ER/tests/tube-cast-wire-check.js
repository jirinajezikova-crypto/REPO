'use strict';
const assert = require('node:assert/strict');
const {screen} = require('./tube-harness');

async function run() {
    const [, , base, kind] = process.argv;
    assert.match(base, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
    assert.ok(kind === 'music' || kind === 'video');
    const tv = screen();
    tv.setPlayerTime(0);

    function wireUrl(url) {
        const parsed = new URL(url);
        assert.equal(parsed.origin, 'http://bridge.invalid:58081');
        return base + parsed.pathname + parsed.search;
    }

    async function exchange(request) {
        const response = await fetch(wireUrl(request.x.url), {
            method: request.x.method,
            ...(request.body ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(request.body)} : {}),
        });
        assert.equal(response.status, 200, new URL(request.x.url).pathname);
        tv.respond(await response.json(), request);
    }

    const latest = segment => tv.requests.findLast(request => request.x.url.includes(segment));
    tv.flush(80);
    await exchange(latest('/cast/wait?'));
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

    tv.press(413);
    await exchange(latest('/cast/state'));
    process.stdout.write(JSON.stringify({mediaUrl}));
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
