'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {screen} = require('./tube-harness');

const {music, video} = JSON.parse(fs.readFileSync(0, 'utf8'));
const audio = {type: 'audio/mp4; codecs="mp4a.40.2"', itag: 140, url: '/media/aaaaaaaaaaaaaaaaaaaaaaaa'};
const direct = {type: 'video/mp4; codecs="avc1.64001F, mp4a.40.2"', qualityLabel: '720p', itag: 22,
    url: '/media/bbbbbbbbbbbbbbbbbbbbbbbb'};

const tv = screen({launch: {from: 'iptv', cmd: music}});
assert.equal(tv.requests.length, 1);
assert.match(tv.requests[0].x.url, /\/videos\/abcdefghi02\?/);
tv.respond({adaptiveFormats: [audio], formatStreams: [direct]});
assert.match(tv.played[0], /\/audio\.ts\?start=0$/);
assert.equal(tv.remote.getState().mediaType, 'audio');
assert.equal(tv.remote.getState().item.title, 'Druhá');
assert.equal(tv.remote.getState().position, 1);
tv.remote.onCmd({action: 'tube_step', delta: 1});
assert.match(tv.requests.at(-1).x.url, /\/videos\/abcdefghi01\?/);
tv.respond({adaptiveFormats: [audio]});
assert.equal(tv.remote.getState().position, 2);
assert.equal(tv.remote.getState().item.title, 'Jedna');
tv.press(48);
assert.deepEqual(tv.redirects, ['index.html']);

const clip = screen({launch: {from: 'play', cmd: video}});
assert.equal(clip.requests.length, 1);
assert.match(clip.requests[0].x.url, /\/videos\/abcdefghiv1\?/);
clip.respond({adaptiveFormats: [audio], formatStreams: [direct]});
assert.ok(clip.played[0].endsWith(direct.url));
assert.equal(clip.remote.getState().mediaType, 'video');
assert.equal(clip.remote.getState().item.title, 'Klip');
clip.press(48);
assert.deepEqual(clip.redirects, ['play.html']);
