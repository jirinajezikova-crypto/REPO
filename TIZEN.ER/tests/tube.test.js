'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const {load, screen} = require('./tube-harness');

const audio = {type: 'audio/mp4; codecs="mp4a.40.2"', itag: '140', url: '/media/aaaaaaaaaaaaaaaaaaaaaaaa'};
const alternateAudio = {...audio, itag: 141, url: '/media/eeeeeeeeeeeeeeeeeeeeeeee'};
const separateVideo = {type: 'video/mp4; codecs="avc1.64001F"', qualityLabel: '720p', url: '/media/bbbbbbbbbbbbbbbbbbbbbbbb'};
const progressive = {type: 'video/mp4; codecs="avc1.64001F, mp4a.40.2"', itag: 22, qualityLabel: '720p', url: '/media/cccccccccccccccccccccccc'};

test('music stays audio even when TubeHaus also returns video representations', () => {
    const ctx = vm.createContext({});
    load(ctx, 'tube-media.js');
    const info = {adaptiveFormats: [audio, separateVideo], formatStreams: [progressive]};
    assert.equal(ctx.tubeMedia.selectFormat(info, 'music').path, audio.url + '/audio.ts');
    assert.equal(ctx.tubeMedia.selectFormat(info, 'video').path, progressive.url);
    assert.match(ctx.tubeMedia.selectFormat({adaptiveFormats: [audio, separateVideo]}, 'video').path, /^\/join\//);
    assert.equal(ctx.tubeMedia.selectFormat({formatStreams: [progressive]}, 'music'), null);
    assert.equal(ctx.tubeMedia.selectFormat({adaptiveFormats: [{...audio, url: '//other-host/file'}]}, 'music'), null);
    assert.equal(ctx.tubeMedia.bridgeBase('http://example.test:58081/path', 'local-key'), '');
    assert.equal(ctx.tubeMedia.bridgeBase('http://example.test:58081', '../bad'), '');
});

test('a silent stream lookup stops promptly and its response cannot replace a newer track', () => {
    const tv = screen();
    const play = {action: 'tube_play', kind: 'video', position: 0, items};
    tv.remote.onCmd(play);
    const old = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    const late = old.x.onload;
    tv.flush(19000);
    assert.equal(old.x.aborted, true);
    assert.match(tv.nodes.get('status').textContent, /Most TubeHaus neodpovídá/);

    tv.remote.onCmd({...play, position: 1});
    const current = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    assert.match(current.x.url, /abcdefghi02/);
    old.x.status = 200;
    old.x.responseText = JSON.stringify({formatStreams: [progressive]});
    late();
    assert.equal(tv.played.length, 0);
    tv.respond({formatStreams: [progressive]}, current);
    assert.equal(tv.played.length, 1);
    assert.equal(tv.remote.getState().item.title, 'Two');
});

test('music accepts an alternative AAC-LC track and prefers itag 140 when present', () => {
    const ctx=vm.createContext({});
    load(ctx, 'tube-media.js');
    const wrongCodec = {...audio, type: 'audio/mp4; codecs="mp4a.40.20"'};
    assert.equal(ctx.tubeMedia.selectFormat({adaptiveFormats:[alternateAudio]},'music').path, alternateAudio.url+'/audio.ts');
    const format = ctx.tubeMedia.selectFormat({adaptiveFormats:[wrongCodec, alternateAudio, audio], formatStreams:[progressive]}, 'music');
    assert.equal(format.path, audio.url+'/audio.ts');
    assert.equal(format.fallback.path, alternateAudio.url+'/audio.ts');
    assert.equal(format.fallback.fallback, null);
    assert.equal(ctx.tubeMedia.selectFormat({adaptiveFormats:[wrongCodec]}, 'music'), null);
});

test('a joined clip has a distinct fallback if its audio or picture can be replaced', () => {
    const ctx = vm.createContext({});
    load(ctx, 'tube-media.js');
    const lowerVideo = {...separateVideo, itag: 135, qualityLabel: '480p', url: '/media/dddddddddddddddddddddddd'};
    const invalidVideo = {...lowerVideo, url: '/media/ffffffffffffffffffffffff', fps: 60};
    const join = (picture, sound) => '/join/' + picture.url.slice(7) + '/' + sound.url.slice(7) + '/stream.ts';
    for (const [extras, picture, sound] of [
        [[alternateAudio], separateVideo, alternateAudio],
        [[lowerVideo], lowerVideo, audio],
        [[lowerVideo, alternateAudio], lowerVideo, alternateAudio],
    ]) {
        const format = ctx.tubeMedia.selectFormat({
            adaptiveFormats: [...extras, invalidVideo, separateVideo, audio, separateVideo, audio],
        }, 'video');
        assert.equal(format.path, join(separateVideo, audio));
        assert.equal(format.fallback && format.fallback.path, join(picture, sound));
        assert.equal(format.fallback.joined, true);
        assert.equal(format.fallback.fallback, null);
    }
});

test('video retries a distinct stream of the same resolution when no lower resolution exists', () => {
    const ctx = vm.createContext({});
    load(ctx, 'tube-media.js');
    const sameDirect = {...progressive, url: '/media/dddddddddddddddddddddddd'};
    const samePicture = {...separateVideo, url: '/media/eeeeeeeeeeeeeeeeeeeeeeee'};
    const join = (picture) => '/join/' + picture.url.slice(7) + '/' + audio.url.slice(7) + '/stream.ts';
    const direct = ctx.tubeMedia.selectFormat({formatStreams: [progressive, progressive, sameDirect]}, 'video');
    assert.equal(direct.path, progressive.url);
    assert.equal(direct.fallback.path, sameDirect.url);
    assert.equal(direct.fallback.fallback, null);
    const combined = ctx.tubeMedia.selectFormat({adaptiveFormats: [separateVideo, separateVideo, samePicture, audio]}, 'video');
    assert.equal(combined.path, join(separateVideo));
    assert.equal(combined.fallback.path, join(samePicture));
    assert.equal(combined.fallback.fallback, null);
    const lowDirect = {...sameDirect, qualityLabel: '480p', url: '/media/ffffffffffffffffffffffff'};
    const lowPicture = {...samePicture, qualityLabel: '480p', url: '/media/gggggggggggggggggggggggg'};
    assert.equal(ctx.tubeMedia.selectFormat({formatStreams: [progressive, sameDirect, lowDirect]}, 'video').fallback.path, lowDirect.url);
    assert.equal(ctx.tubeMedia.selectFormat({adaptiveFormats: [separateVideo, samePicture, lowPicture, audio]}, 'video').fallback.path, join(lowPicture));
    const higherPicture = {...separateVideo, qualityLabel: '1080p', url: '/media/hhhhhhhhhhhhhhhhhhhhhhhh'};
    assert.equal(ctx.tubeMedia.selectFormat({adaptiveFormats: [separateVideo, samePicture, higherPicture, audio]}, 'video').fallback.path, join(separateVideo));
});

test('Android video starts its same resolution alternative after preparation fails', () => {
    const second = {...progressive, url: '/media/dddddddddddddddddddddddd'};
    const secondPicture = {...separateVideo, url: '/media/eeeeeeeeeeeeeeeeeeeeeeee'};
    for (const [info, expected, seeks] of [
        [{formatStreams: [progressive, second]}, [progressive.url, second.url], [25000]],
        [{adaptiveFormats: [separateVideo, secondPicture, audio]},
            [separateVideo, secondPicture].map(picture => '/join/' + picture.url.slice(7) + '/' + audio.url.slice(7) + '/stream.ts'), []],
    ]) {
        const tv = screen({rejectFirstFormat: true});
        tv.flush(80);
        tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id, t: 25}}]});
        const metadata = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
        tv.respond({...info, lengthSeconds: 100}, metadata);
        tv.flush(0);
        assert.deepEqual(tv.played.map(url => new URL(url).pathname), expected.map(path => '/fictional-code' + path));
        assert.equal(tv.remote.getState().playing, true);
        assert.deepEqual(tv.seeks, seeks);
        if (!seeks.length) assert.ok(tv.played.every(url => new URL(url).searchParams.get('start') === '25'));
        assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    }
});

test('Android video retries the joined format at the same position after a preparation failure', () => {
    const tv = screen({rejectFirstFormat: true});
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id, t: 25}}]});
    const metadata = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.respond({adaptiveFormats: [audio, separateVideo, alternateAudio], lengthSeconds: 100}, metadata);
    tv.flush(0);
    const expected = [audio, alternateAudio].map(track =>
        '/fictional-code/join/' + separateVideo.url.slice(7) + '/' + track.url.slice(7) + '/stream.ts?start=25');
    assert.deepEqual(tv.played.map(url => { const parsed = new URL(url); return parsed.pathname + parsed.search; }), expected);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    assert.equal(tv.remote.getState().mediaType, 'video');
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.seeks.length, 0, 'the bridge applies the initial seek to a joined stream');
});

test('a capable bridge extracts music from the smallest explicitly AAC progressive stream', () => {
    const ctx = vm.createContext({});
    load(ctx, 'tube-media.js');
    const small = {...progressive, itag:18, qualityLabel:'360p', url:'/media/dddddddddddddddddddddddd'};
    const unknown = {...progressive, type:'video/mp4; codecs="avc1.64001F"', itag:18};
    const info = {audioFromVideo:true, formatStreams:[progressive, small, unknown]};
    assert.equal(ctx.tubeMedia.selectFormat(info, 'music').path, small.url + '/audio.ts');
    assert.equal(ctx.tubeMedia.selectFormat({...info, adaptiveFormats:[audio]}, 'music').path, audio.url + '/audio.ts');
    assert.equal(ctx.tubeMedia.selectFormat({audioFromVideo:true,formatStreams:[unknown]}, 'music'), null);
    assert.equal(ctx.tubeMedia.selectFormat({audioFromVideo:true,formatStreams:[{...progressive, type:'video/mp4; codecs="avc1,mp4a.40.20"'}]}, 'music'), null);
    assert.equal(ctx.tubeMedia.selectFormat({audioFromVideo:true,formatStreams:[{...progressive,bitrate:300000},{...small,bitrate:500000}]}, 'music').path, progressive.url + '/audio.ts');
    assert.equal(ctx.tubeMedia.selectFormat({formatStreams:[small]}, 'music'), null);
});

const items = [
    {id: 'abcdefghi01', title: 'One', artist: 'Artist', libraryId: 11, duration: 100},
    {id: 'abcdefghi02', title: 'Two', artist: 'Artist', libraryId: 22, duration: 180},
];

test('AVPlay starts only after preparation returns and ignores a late or duplicate success', () => {
    const tv = screen({deferPrepare: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    tv.respond({adaptiveFormats: [audio]});
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    tv.respond({adaptiveFormats: [alternateAudio]});
    tv.prepareCallbacks[0]();
    tv.prepareCallbacks[1]();
    tv.prepareCallbacks[1]();
    assert.deepEqual(tv.playCalls, []);
    tv.flush(0);
    assert.deepEqual(tv.playCalls, [{url: tv.played[1], preparing: false}]);
    assert.equal(tv.remote.getState().item.title, 'Two');
});

test('Stop between AVPlay preparation and queued start prevents playback', () => {
    const tv = screen({deferPrepare: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive]});
    tv.prepareCallbacks[0]();
    tv.press(413);
    tv.flush(0);
    assert.deepEqual(tv.playCalls, []);
    assert.equal(tv.remote.getState().playing, false);
});

test('TV retries the intended toggle after AVPlay rejects pause or resume', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', position: 0, items});
    tv.respond({formatStreams: [progressive]});
    for (const [method, before] of [['pause', false], ['play', true]]) {
        tv.rejectNextTransport(method);
        tv.press(13);
        assert.equal(tv.remote.getState().paused, before);
        assert.equal(tv.remote.getState().tubeQueuePaused, before);
        tv.press(13);
        assert.equal(tv.remote.getState().paused, !before);
        assert.equal(tv.remote.getState().tubeQueuePaused, !before);
    }
});

test('music with progressive AAC stays on its item and opens audio-only from the bridge', () => {
    const tv = screen();
    tv.remote.onCmd({action:'tube_play',kind:'music',items,position:0});
    tv.respond({audioFromVideo:true,formatStreams:[progressive],lengthSeconds:100});
    assert.match(tv.played.at(-1), /\/audio\.ts\?start=0$/);
    assert.equal(tv.remote.getState().item.title, 'One');
    assert.equal(tv.remote.getState().mediaType, 'audio');
    assert.equal(tv.nodes.get('avHost').children[0].style.display, 'none');
    assert.equal(tv.requests.filter(r=>r.x.url.includes('/videos/abcdefghi02?')).length,0);
});

test('Android music from progressive AAC retains its requested position and pause', () => {
    const tv = screen();
    tv.setPlayerTime(0);
    tv.flush(80);
    tv.respond({seq:1,cmds:[{cmd:{type:'music',queue:[items[0].id],index:0,t:35,paused:true}}]});
    const media=tv.requests.findLast(r=>r.x.url.includes('/api/v1/videos/'));
    tv.respond({audioFromVideo:true,formatStreams:[progressive],lengthSeconds:100},media);
    assert.match(tv.played.at(-1), /\/audio\.ts\?start=35$/);
    assert.equal(tv.remote.getState().time,35);
    assert.equal(tv.remote.getState().paused,true);
});

test('AVPlay can fall back from rejected AAC tracks to audio extracted by a capable bridge', () => {
    const tv = screen({rejectFirstFormat: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    tv.respond({adaptiveFormats: [alternateAudio, audio], formatStreams: [progressive], audioFromVideo: true});
    assert.equal(tv.played.length, 1, 'do not reopen AVPlay inside the preparation callback');
    tv.failNextPreparation();
    tv.flush(0);
    tv.flush(0);
    assert.deepEqual(tv.played.map(url => new URL(url).pathname),
        [audio, alternateAudio, progressive].map(row => '/fictional-code' + row.url + '/audio.ts'));
    assert.equal(tv.remote.getState().item.title, 'One');
    assert.equal(tv.remote.getState().mediaType, 'audio');
});

test('premature stream completion while preparing retries the same music or video item', () => {
    for (const kind of ['music', 'video']) {
        const tv = screen({deferPrepare: true});
        const lower = {...progressive, itag: 18, qualityLabel: '360p', url: '/media/dddddddddddddddddddddddd'};
        tv.remote.onCmd({action: 'tube_play', kind, items, position: 0});
        tv.respond(kind === 'music' ? {adaptiveFormats: [audio, alternateAudio]} : {formatStreams: [progressive, lower]});
        tv.complete();
        const fallback = kind === 'music' ? alternateAudio.url + '/audio.ts?start=0' : lower.url;
        assert.ok(tv.played[1] && tv.played[1].endsWith(fallback), kind);
        assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
        tv.prepareCallbacks[0]();
        tv.prepareCallbacks[1]();
        tv.flush(0);
        assert.equal(tv.remote.getState().item.title, 'One');
        assert.equal(tv.remote.getState().playing, true);
    }
});

test('Stop cancels an audio fallback pending after AVPlay rejects a format', () => {
    const tv = screen({rejectFirstFormat: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    tv.respond({adaptiveFormats: [audio, alternateAudio]});
    tv.press(413);
    tv.flush(0);
    assert.equal(tv.played.length, 1);
    assert.equal(tv.remote.getState().playing, false);
});

test('TubeHaus zero returns directly to the originating section', () => {
    for (const from of ['iptv', 'play']) {
        const tv = screen({launch: {from}});
        tv.press(48);
        assert.deepEqual(tv.redirects, [from === 'play' ? 'play.html' : 'index.html']);
    }
});

test('Yatse enters TubeHaus with playback first and loads the correct catalog on Stop', () => {
    for (const kind of ['music', 'video']) {
        const tv = screen({launch: {from: 'iptv', cmd: {action: 'tube_play', kind, items, position: 1}}});
        assert.equal(tv.requests.length, 1);
        assert.match(tv.requests[0].x.url, /\/videos\/abcdefghi02\?/);
        tv.respond(kind === 'music' ? {adaptiveFormats: [audio]} : {formatStreams: [progressive]});
        assert.equal(tv.remote.getState().item.title, 'Two');
        assert.equal(tv.remote.getState().mediaType, kind === 'music' ? 'audio' : 'video');
        assert.equal(tv.requests.some(r => r.body && r.body.method === 'Files.GetDirectory'), false);
        tv.press(413);
        const catalog = tv.requests.at(-1).body;
        assert.equal(catalog.method, 'Files.GetDirectory');
        assert.equal(catalog.params.directory, 'tizen://dir/tube/' + kind);
    }
});

test('a failed Yatse handoff keeps the stream error visible and permits loading the catalog', () => {
    const tv = screen({launch: {from: 'play', cmd: {action: 'tube_play', kind: 'music', items, position: 0}}});
    tv.requests[0].x.ontimeout();
    assert.match(tv.nodes.get('status').textContent, /Stream není dostupný/);
    assert.equal(tv.requests.length, 1);
    tv.press(13);
    assert.equal(tv.requests.at(-1).body.method, 'Files.GetDirectory');
    tv.press(48);
    assert.deepEqual(tv.redirects, ['play.html']);
});

test('canceling bridge setup during a Yatse handoff opens the catalog without replaying the command', () => {
    const tv = screen({paired: false, launch: {cmd: {action: 'tube_play', kind: 'video', items, position: 0}}});
    assert.equal(tv.nodes.get('setup').style.display, 'block');
    assert.equal(tv.requests.length, 0);
    tv.press(10009);
    assert.equal(tv.nodes.get('setup').style.display, 'none');
    assert.equal(tv.requests.length, 1);
    assert.equal(tv.requests[0].body.params.directory, 'tizen://dir/tube/video');
});

test('TubeHaus red switches music and video while stopping the active stream', () => {
    for (const kind of ['music', 'video']) {
        const tv = screen();
        tv.remote.onCmd({action: 'tube_play', kind, items, position: 0});
        tv.respond(kind === 'music' ? {adaptiveFormats:[audio]} : {formatStreams:[progressive]});
        assert.equal(tv.remote.getState().playing, true);
        tv.press(403);
        assert.equal(tv.remote.getState().playing, false);
        assert.equal(tv.body.className, kind === 'music' ? 'tube-video' : 'tube-music');
        assert.equal(tv.nodes.get('sectionName').textContent, kind === 'music' ? 'TUBE|HAUS VIDEO' : 'TUBE|HAUS MUSIC');
    }
});

test('Yatse can switch TubeHaus modes and return to the previous section', () => {
    const tv = screen({launch:{from:'play'}});
    tv.remote.onCmd({action:'tube_play',kind:'music',items,position:0});
    tv.respond({adaptiveFormats:[audio]});
    tv.remote.onCmd({action:'key',code:403});
    assert.equal(tv.body.className,'tube-video');
    tv.remote.onCmd({action:'key',code:48});
    assert.deepEqual(tv.redirects,['play.html']);
});

test('the Samsung remote and Yatse restore separate TubeHaus lists without fetching fresh lists again', () => {
    const tv = screen();
    const getDirectories = () => tv.requests.filter(r => r.body?.method === 'Files.GetDirectory');
    tv.respond({result: {files: [{label: 'Oblíbené', file: 'tizen://dir/tube/music/likes', filetype: 'directory'}]}});
    tv.press(13);
    tv.respond({result: {files: [{label: 'První skladba'}, {label: 'Druhá skladba'}]}});
    tv.press(40);
    tv.press(403);
    tv.respond({result: {files: [{label: 'Odběry', file: 'tizen://dir/tube/video/feed', filetype: 'directory'}]}});
    tv.press(13);
    tv.respond({result: {files: [{label: 'Klip A'}, {label: 'Klip B'}]}});
    tv.press(40);
    tv.remote.onCmd({action: 'key', code: 403});
    assert.equal(tv.nodes.get('status').textContent, 'Oblíbené');
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
    assert.equal(tv.nodes.get('rows').children[1].children[1].textContent, 'Druhá skladba');
    tv.press(403);
    assert.equal(tv.nodes.get('status').textContent, 'Odběry');
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
    assert.equal(tv.nodes.get('rows').children[1].children[1].textContent, 'Klip B');
    assert.equal(getDirectories().length, 4);
    tv.press(10009);
    assert.equal(getDirectories().at(-1).body.params.directory, 'tizen://dir/tube/video');
});

test('an expired TubeHaus list restores the same item after reordering, even if one reload was cancelled', () => {
    const tv = screen();
    const first = {label: 'První', file: 'tizen://tube/music/likes/play/abcdefghi01'};
    const second = {label: 'Druhá', file: 'tizen://tube/music/likes/play/abcdefghi02'};
    tv.respond({result: {files: [first, second]}});
    tv.press(40);
    tv.press(403);
    tv.advance(31000);
    tv.press(403);
    const firstReload = tv.requests.at(-1);
    tv.press(403);
    assert.equal(firstReload.x.aborted, true);
    tv.press(403);
    assert.equal(tv.requests.at(-1).body.params.directory, 'tizen://dir/tube/music');
    tv.respond({result: {files: [second, first]}});
    assert.equal(tv.nodes.get('listPosition').textContent, '1 / 2');
    const active = tv.nodes.get('rows').children.find(row => row.className === 'row active');
    assert.equal(active.children[1].textContent, 'Druhá');
});

test('a cancelled TubeHaus refresh keeps the last loaded page in its own mode until it expires', () => {
    for (const [age, status] of [[31000, 502], [301000, 502], [31000, 403]]) {
        const tv = screen();
        const music = {result: {files: [
            {label: 'První skladba', file: 'tizen://tube/music/likes/play/abcdefghi01'},
            {label: 'Vybraná skladba', file: 'tizen://tube/music/likes/play/abcdefghi02'},
        ]}};
        const video = {result: {files: [{label: 'Aktuální klip', file: 'tizen://tube/video/feed/play/abcdefghi03'}]}};
        const activeTitle = () => tv.nodes.get('rows').children.find(row => row.className === 'row active').children[1].textContent;
        tv.respond(music);
        tv.press(40);
        tv.press(403);
        tv.respond(video);
        tv.advance(age);

        tv.press(403);
        const firstRefresh = tv.requests.at(-1), late = firstRefresh.x.onload;
        assert.equal(firstRefresh.body.params.directory, 'tizen://dir/tube/music');
        tv.press(403);
        assert.equal(firstRefresh.x.aborted, true);
        tv.respond(video);
        firstRefresh.x.status = 200;
        firstRefresh.x.responseText = JSON.stringify(music);
        late();
        assert.equal(activeTitle(), 'Aktuální klip');

        tv.press(403);
        const retry = tv.requests.at(-1);
        assert.equal(retry.body.params.directory, 'tizen://dir/tube/music');
        assert.equal(retry.body.params.tizenFocus, 'tizen://tube/music/likes/play/abcdefghi02');
        retry.x.status = status;
        retry.x.onload();
        if (status === 403) {
            assert.doesNotMatch(tv.nodes.get('status').textContent, /poslední načtený seznam/);
            assert.equal(tv.nodes.get('listPosition').textContent, '');
            assert.equal(tv.requests.at(-1), retry, 'an explicit refusal does not use cached or bridge data');
        } else if (age < 300000) {
            assert.match(tv.nodes.get('status').textContent, /poslední načtený seznam/);
            assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
            assert.equal(activeTitle(), 'Vybraná skladba');
            assert.equal(tv.requests.at(-1), retry);
        } else {
            const alternate = new URL(tv.requests.at(-1).x.url);
            assert.equal(alternate.searchParams.get('view'), 'tizen://dir/tube-bridge/music');
            assert.equal(tv.nodes.get('listPosition').textContent, '');
        }
    }
});

test('TubeHaus zero remains available for typing in search and setup', () => {
    for (const code of [406,404]) {
        const tv = screen();
        tv.press(code);
        const field = tv.nodes.get(code === 406 ? 'query' : 'bridgeAddress');
        field.tagName = 'INPUT'; field.focus();
        tv.press(48);
        assert.deepEqual(tv.redirects, []);
    }
});

test('TubeHaus browsing labels and colors follow the selected music or video section', () => {
    const tv = screen();
    assert.equal(tv.body.className, 'tube-music');
    assert.equal(tv.nodes.get('sectionName').textContent, 'TUBE|HAUS MUSIC');
    assert.equal(tv.nodes.get('detailMode').textContent, 'TUBE|HAUS MUSIC');
    assert.equal(tv.nodes.get('music').className, 'active');
    tv.press(403);
    assert.equal(tv.body.className, 'tube-video');
    assert.equal(tv.nodes.get('sectionName').textContent, 'TUBE|HAUS VIDEO');
    assert.equal(tv.nodes.get('detailMode').textContent, 'TUBE|HAUS VIDEO');
    assert.equal(tv.nodes.get('video').className, 'active');
    tv.press(403);
    assert.equal(tv.body.className, 'tube-music');
});

test('Android video temporarily uses the video theme and restores the music browser on Stop', () => {
    const tv = screen();
    tv.respond({result: {files: [{label: 'Hudba', filetype: 'directory', file: 'tizen://dir/tube/music/likes'}]}}, tv.requests[0]);
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    assert.equal(tv.body.className, 'tube-video');
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.respond({formatStreams: [progressive]}, media);
    assert.match(tv.nodes.get('hudStatus').textContent, /Videoklip/);
    tv.press(413);
    assert.equal(tv.body.className, 'tube-music');
    assert.equal(tv.nodes.get('sectionName').textContent, 'TUBE|HAUS MUSIC');
    assert.equal(tv.nodes.get('rows').children[0].children[1].textContent, 'Hudba');
});

test('Yatse playback changes the theme with its music or video queue', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    assert.equal(tv.body.className, 'tube-video');
    tv.respond({formatStreams: [progressive]});
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 1});
    assert.equal(tv.body.className, 'tube-music');
    tv.respond({adaptiveFormats: [audio]});
    tv.press(413);
    assert.equal(tv.body.className, 'tube-music');
});

test('Android receives the new clip and start position while its stream loads', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id, t: 18}}]});
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    const loading = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.ok(loading, 'loading state is sent without waiting for stream metadata');
    assert.equal(loading.body.v, items[0].id);
    assert.equal(loading.body.pos, 18000);
    assert.equal(loading.body.playing, false);
    assert.equal(tv.played.length, 0);
    tv.respond({}, loading);
    tv.respond({title: 'Clip', formatStreams: [progressive], lengthSeconds: 100}, media);
    const ready = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(ready.body.v, items[0].id);
    assert.equal(ready.body.title, 'Clip');
    assert.equal(ready.body.playing, true);
});

test('Android sees the next music item while it loads, and Stop supersedes the pending state', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'music', queue: items.map(r => r.id), index: 0}}]});
    const initial = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.ok(initial);
    tv.respond({}, initial);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100},
        tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi01?')));
    const ready = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(ready.body.playing, true);
    tv.respond({}, ready);
    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'next'}}]});
    const loading = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    const media = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
    const delayed = media.x.onload;
    assert.equal(loading.body.v, items[1].id);
    assert.equal(loading.body.playing, false);
    tv.press(413);
    assert.equal(media.x.aborted, true);
    tv.respond({}, loading);
    const stopped = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.deepEqual(stopped.body, {});
    media.x.status = 200;
    media.x.responseText = JSON.stringify({adaptiveFormats: [audio]});
    delayed();
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.requests.findLast(r => r.x.url.endsWith('/cast/state')), stopped);
});

test('a newer Android selection replaces the pending loading state in order', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const firstState = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    const firstMedia = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi01?'));
    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'play', id: items[1].id, t: 12}}]});
    const secondMedia = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
    assert.equal(firstMedia.x.aborted, true);
    assert.equal(tv.requests.filter(r => r.x.url.endsWith('/cast/state')).length, 1);
    tv.respond({}, firstState);
    const secondState = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(secondState.body.v, items[1].id);
    assert.equal(secondState.body.pos, 12000);
    assert.equal(secondState.body.playing, false);
    tv.respond({}, secondState);
    tv.respond({title: 'Second', formatStreams: [progressive], lengthSeconds: 100}, secondMedia);
    const ready = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(ready.body.v, items[1].id);
    assert.equal(ready.body.title, 'Second');
    assert.equal(ready.body.playing, true);
});

test('TV handles Yatse music queue, reports audio player state and advances', () => {
    const tv = screen();
    assert.equal(tv.remote.getState().tubeQueueJump, true);
    assert.equal(tv.requests[0].body.params.directory, 'tizen://dir/tube/music');
    assert.equal(tv.requests[0].body.params.tizenCompact, true);
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    tv.respond({adaptiveFormats: [audio, separateVideo], lengthSeconds: 100});
    assert.match(tv.played[0], /\/audio\.ts\?start=0$/);
    assert.equal(tv.remote.getState().mediaType, 'audio');
    assert.equal(tv.remote.getState().item.id, 11);
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 180});
    assert.equal(tv.remote.getState().item.title, 'Two');
    const opened = tv.played.length, requested = tv.requests.length;
    tv.remote.onCmd({action: 'seek_delta', sec: 15});
    tv.remote.onCmd({action: 'seek_delta', sec: 15});
    assert.equal(tv.played.length, opened);
    tv.flush(250);
    assert.equal(tv.played.length, opened + 1);
    assert.equal(tv.requests.length, requested);
    assert.match(tv.played.at(-1), /\?start=60$/);
});

test('video queue switches section and requests a video stream', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 1});
    assert.equal(tv.requests[1].body.params.directory, 'tizen://dir/tube/video');
    tv.respond({adaptiveFormats: [audio], formatStreams: [progressive]});
    assert.match(tv.played[0], /\/media\/c+$/);
    assert.equal(tv.remote.getState().item.type, 'musicvideo');
    assert.equal(tv.remote.getState().mediaType, 'video');
    tv.remote.onCmd({action: 'nav', target: 'play'});
    assert.deepEqual(tv.redirects, ['play.html']);
});

test('TV reports the full queue position and ignores a stale queue continuation', () => {
    const tv = screen();
    const play = {action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 500, items, position: 0};
    tv.remote.onCmd(play);
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.remote.getState().position, 500);
    tv.remote.onCmd({action: 'tube_step', position: 501, queueId: 'current'});
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.remote.getState().item.title, 'Two');
    assert.equal(tv.remote.getState().position, 501);
    const requests = tv.requests.length;
    tv.remote.onCmd({...play, queueId: 'older', queueStart: 1000, continuation: true});
    assert.equal(tv.requests.length, requests);
    tv.remote.onCmd({...play, queueStart: 1000, continuation: true});
    assert.equal(tv.requests.length, requests);
    assert.equal(tv.remote.getState().position, 1000);
});

test('TubeHaus requests the next queue block when the current one finishes', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 499, queueSize: 501,
        position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({adaptiveFormats: [audio]});
    tv.complete();
    assert.equal(tv.requests.at(-1).body.method, 'TubeHaus.GetQueueBlock');
    assert.deepEqual(tv.requests.at(-1).body.params, {queueId: 'current', position: 500});
    tv.respond({result: {...cmd, queueStart: 500, continuation: true, items: [items[1]]}});
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.remote.getState().item.title, 'Two');
    assert.equal(tv.remote.getState().position, 500);
    assert.equal(tv.remote.getState().paused, false);
    const count = tv.requests.length;
    tv.complete();
    assert.equal(tv.requests.length, count);
    assert.equal(tv.remote.getState().playing, false);
});

test('a saved playlist can continue through its paired bridge when EPG stops responding mid-queue', () => {
    const tv = screen();
    const token = 'b'.repeat(24), order = 'a'.repeat(64);
    const original = {action: 'tube_play', kind: 'music', queueId: 'epg-queue', queueStart: 499, queueSize: 552,
        queueBlockSize: 500, queueOrigin: 'tizen://dir/tube/music/playlist/saved', queueOrder: order,
        position: 0, items: [items[0]]};
    tv.remote.onCmd(original);
    tv.respond({adaptiveFormats: [audio]});
    const session = tv.remote.getState().tubeQueueSession;
    tv.press(19);
    tv.press(40);
    const epg = tv.requests.at(-1);
    assert.deepEqual(epg.body.params, {queueId: 'epg-queue', position: 500});
    tv.flush(15500);
    assert.equal(epg.x.aborted, true);
    const bridge = tv.requests.at(-1);
    const resume = new URL(bridge.x.url);
    assert.equal(resume.pathname, '/fictional-code/tv/queue/resume');
    assert.equal(resume.searchParams.get('view'), 'tizen://dir/tube-bridge/music/playlist/saved');
    assert.equal(resume.searchParams.get('position'), '500');
    assert.equal(resume.searchParams.get('order'), order);
    tv.press(40);
    tv.press(40);
    tv.press(417);
    const block = Array.from({length: 50}, (_, i) => ({id: String(i).padStart(11, '0'), title: 'Track ' + i}));
    const next = {kind: 'music', queueId: token, queueStart: 500, queueSize: 552, queueBlockSize: 50,
        position: 0, continuation: false, items: block};
    tv.respond(next, bridge);
    tv.respond({adaptiveFormats: [audio]});
    assert.match(tv.played.at(-1), /\?start=15$/, 'the pending jump survives EPG failover');
    assert.equal(tv.remote.getState().position, 502);
    assert.equal(tv.remote.getState().item.title, 'Track 2');
    assert.equal(tv.remote.getState().paused, true);
    assert.equal(tv.remote.getState().tubeQueueSession, session);
    tv.remote.onCmd({action: 'tube_step', position: 550, queueSession: session});
    const follow = tv.requests.at(-1);
    assert.match(follow.x.url, new RegExp('/tv/queue\\?token=' + token + '&position=550$'));
    tv.respond({...next, queueStart: 550, items: [items[1], items[0]], continuation: true}, follow);
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.remote.getState().position, 550);
});

test('mid-queue failover respects EPG errors, changed playlists and Stop', () => {
    for (const scenario of ['epg-refusal', 'changed', 'stopped', 'custom']) {
        const tv = screen();
        const original = {action: 'tube_play', kind: 'video', queueId: 'epg-queue', queueStart: 499, queueSize: 501,
            queueBlockSize: 500, queueOrigin: 'tizen://dir/tube/video/playlist/saved', queueOrder: 'a'.repeat(64),
            position: 0, items: [items[0]]};
        if (scenario === 'custom') delete original.queueOrigin;
        tv.remote.onCmd(original);
        tv.respond({formatStreams: [progressive]});
        tv.complete();
        const epg = tv.requests.at(-1);
        if (scenario === 'epg-refusal') tv.respond({error: {code: -32602}}, epg);
        else {
            epg.x.status = 502;
            epg.x.onload();
        }
        if (scenario === 'epg-refusal' || scenario === 'custom') assert.equal(tv.requests.at(-1), epg);
        else {
            const bridge = tv.requests.at(-1);
            assert.match(bridge.x.url, /tv\/queue\/resume/);
            if (scenario === 'stopped') {
                const late = bridge.x.onload;
                tv.press(413);
                assert.equal(bridge.x.aborted, true);
                bridge.x.status = 200;
                bridge.x.responseText = JSON.stringify({kind: 'video', queueId: 'x'.repeat(24), queueStart: 500,
                    queueSize: 501, queueBlockSize: 50, position: 0, continuation: false, items: [items[1]]});
                late();
            } else {
                bridge.x.status = 409;
                bridge.x.onload();
                assert.match(tv.nodes.get('status').textContent, /Playlist se změnil/);
            }
        }
        assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    }
});

test('a saved playlist resumes after either catalog server forgets its active queue', () => {
    for (const source of ['epg', 'bridge']) {
        const tv = source === 'bridge' ? screen({lan: ''}) : screen();
        const kind = 'music', name = 'music/playlist/saved';
        const origin = 'tizen://dir/tube' + (source === 'bridge' ? '-bridge' : '') + '/' + name;
        const order = 'a'.repeat(64);
        const queue = Array.from({length: 50}, (_, i) => ({id: String(i).padStart(11,'0'), title: 'Song ' + i}));
        const epg = source === 'epg';
        const nextPosition = epg ? 500 : 50;
        const begun = {kind, queueId: epg ? '1000-1' : 'b'.repeat(24), queueStart: epg ? 450 : 0,
            queueSize: nextPosition + 2, position: 49, queueBlockSize: epg ? 500 : 50, items: queue,
            queueOrigin: origin, queueOrder: order};
        if (epg) tv.remote.onCmd({...begun, action: 'tube_play'});
        else {
            const page = (start, end) => ({files: queue.slice(start, end).map(track =>
                ({file: 'tizen://tube/' + name + '/play/' + track.id, filetype: 'file', label: track.title})),
                limits: {start, end, total: nextPosition + 2}});
            tv.respond({files: [{file: origin, filetype: 'directory', label: 'Playlist'}]});
            tv.press(13);
            tv.respond(page(0, 28));
            for (let n = 0; n < 4; n++) tv.press(427);
            tv.respond(page(28, 50));
            for (let n = 0; n < 3; n++) tv.press(427);
            tv.press(13);
            tv.respond({...begun, continuation: false});
        }
        tv.respond({adaptiveFormats: [audio]});
        const session = tv.remote.getState().tubeQueueSession;
        tv.complete();
        const lost = tv.requests.at(-1);
        if (epg) tv.respond({error: {code: -32602, data: {reason: 'queue_expired'}}}, lost);
        else {
            lost.x.status = 410;
            lost.x.onload();
        }
        const request = tv.requests.at(-1);
        const url = new URL(request.x.url);
        assert.equal(url.pathname, '/fictional-code/tv/queue/resume');
        assert.equal(url.searchParams.get('view'), 'tizen://dir/tube-bridge/' + name);
        assert.equal(url.searchParams.get('position'), String(nextPosition));
        assert.equal(url.searchParams.get('order'), order);
        tv.respond({...begun, queueId: 'c'.repeat(24), position: 0, queueBlockSize: 50,
            queueStart: nextPosition, items, continuation: false}, request);
        tv.respond({adaptiveFormats: [audio]});
        assert.equal(tv.remote.getState().position, nextPosition);
        assert.equal(tv.remote.getState().item.title, 'One');
        assert.equal(tv.remote.getState().tubeQueueSession, session);
    }
});

test('unsupported music continues across queue blocks and preserves pause', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 499,
        queueSize: 502, position: 0, items: [items[0]]};
    const third = {id: 'abcdefghi03', title: 'Three'};
    tv.remote.onCmd(cmd);
    tv.press(19);
    tv.respond({formatStreams: [progressive]});
    const block = tv.requests.at(-1);
    assert.equal(block.body.method, 'TubeHaus.GetQueueBlock');
    assert.equal(block.body.params.position, 500);
    tv.respond({result: {...cmd, queueStart: 500, items: [items[1], third], continuation: true}}, block);
    tv.respond({formatStreams: [progressive]});
    assert.match(tv.requests.at(-1).x.url, /\/videos\/abcdefghi03\?/);
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.remote.getState().position, 501);
    assert.equal(tv.remote.getState().item.title, 'Three');
    assert.equal(tv.remote.getState().paused, true);
});

test('Stop and a newer selection cancel block loading after an unsupported song', () => {
    for (const replace of [false, true]) {
        const tv = screen();
        const cmd = {action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 499,
            queueSize: 501, position: 0, items: [items[0]]};
        tv.remote.onCmd(cmd);
        tv.respond({formatStreams: [progressive]});
        const block = tv.requests.at(-1), delayed = block.x.onload;
        assert.equal(block.body.method, 'TubeHaus.GetQueueBlock');
        if (replace) tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 1});
        else tv.press(413);
        assert.equal(block.x.aborted, true);
        const latest = tv.requests.at(-1);
        block.x.status = 200;
        block.x.responseText = JSON.stringify({result: {...cmd, queueStart: 500, items: [items[1]], continuation: true}});
        delayed();
        assert.equal(tv.requests.at(-1), latest);
        if (replace) {
            tv.respond({formatStreams: [progressive]}, latest);
            assert.equal(tv.remote.getState().item.title, 'Two');
        } else assert.equal(tv.remote.getState().playing, false);
    }
});

test('unsupported video or a denied music request never skips to another item', () => {
    for (const kind of ['video', 'music']) {
        const tv = screen();
        tv.remote.onCmd({action: 'tube_play', kind, items, position: 0});
        const media = tv.requests.at(-1);
        if (kind === 'video') tv.respond({adaptiveFormats: [audio]}, media);
        else {
            media.x.status = 403;
            media.x.responseText = '{}';
            media.x.onload();
        }
        assert.equal(tv.remote.getState().playing, false);
        assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi02?')).length, 0);
    }
});

test('an unsupported final song stops with a message instead of loading beyond the queue', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 500,
        queueSize: 501, position: 0, items: [items[0]]});
    tv.respond({formatStreams: [progressive]});
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.nodes.get('status').textContent, 'Stream není dostupný nebo nemá podporovaný formát.');
    assert.equal(tv.requests.filter(r => r.body && r.body.method === 'TubeHaus.GetQueueBlock').length, 0);
});

test('Android music advances past an unsupported format and reports the new item', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'music', queue: items.map(r => r.id), index: 0, paused: true}}]});
    const initial = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    const media = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi01?'));
    tv.respond({formatStreams: [progressive]}, media);
    const next = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
    assert.ok(next);
    tv.respond({}, initial);
    const loading = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(loading.body.v, items[1].id);
    assert.equal(loading.body.playing, false);
    tv.respond({}, loading);
    tv.respond({title: 'Second song', adaptiveFormats: [audio]}, next);
    assert.equal(tv.remote.getState().paused, true);
    assert.equal(tv.remote.getState().item.title, 'Second song');
});

test('Stop cancels a queue block requested by the remote at a block boundary', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 500, queueSize: 501,
        position: 0, items: [items[1]]};
    tv.remote.onCmd(cmd);
    tv.respond({adaptiveFormats: [audio]});
    tv.remote.onCmd({action: 'tube_step', delta: -1});
    const block = tv.requests.at(-1);
    assert.deepEqual(block.body.params, {queueId: 'current', position: 499});
    const delayed = block.x.onload;
    tv.press(413);
    assert.equal(block.x.onload, null);
    block.x.status = 200;
    block.x.responseText = JSON.stringify({result: {...cmd, queueStart: 499, continuation: true, items: [items[0]]}});
    delayed();
    assert.equal(tv.played.length, 1);
    assert.equal(tv.remote.getState().playing, false);
});

test('rapid Next presses select the latest item from the same loading block', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 499,
        queueSize: 503, position: 0, items: [items[0]]};
    const third = {id: 'abcdefghi03', title: 'Three'};
    tv.remote.onCmd(cmd);
    tv.respond({adaptiveFormats: [audio]});
    tv.press(19);
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    const block = tv.requests.at(-1), count = tv.requests.length;
    assert.equal(block.body.params.position, 500);
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    assert.equal(tv.requests.length, count, 'reuse the block request already in flight');
    assert.equal(tv.remote.getState().position, 501);
    tv.respond({result: {...cmd, queueStart: 500, items: [items[1], third], continuation: true}}, block);
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.remote.getState().position, 501);
    assert.equal(tv.remote.getState().item.title, 'Three');
    assert.equal(tv.remote.getState().paused, true);
});

test('remote jumps during a queue block load start the selected item at the requested time', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 499,
        queueSize: 502, position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    tv.press(19);
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    const block = tv.requests.at(-1);
    tv.press(417);
    tv.press(417);
    tv.remote.onCmd({action: 'seek_sec', sec: 90, queueSession: 'old-session'});
    tv.remote.onCmd({action: 'seek_pct', pct: 50});
    assert.equal(tv.remote.getState().time, 30);
    assert.equal(tv.remote.getState().duration, 0, 'the previous track duration is not the new track duration');
    tv.respond({result: {...cmd, queueStart: 500, items: [items[1]], continuation: true}}, block);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 20});
    assert.match(tv.played.at(-1), /\?start=19$/);
    assert.equal(tv.remote.getState().paused, true);
});

test('changing or stopping the pending queue selection discards its queued jumps', () => {
    for (const cancel of [false, true]) {
        const tv = screen();
        const cmd = {action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 499,
            queueSize: 503, position: 0, items: [items[0]]};
        const third = {id: 'abcdefghi03', title: 'Three'};
        tv.remote.onCmd(cmd);
        tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
        tv.remote.onCmd({action: 'tube_step', delta: 1});
        const block = tv.requests.at(-1);
        tv.press(417);
        if (cancel) {
            tv.press(413);
            assert.equal(block.x.aborted, true);
            assert.equal(tv.remote.getState().playing, false);
        } else {
            tv.remote.onCmd({action: 'tube_step', delta: 1});
            assert.equal(tv.remote.getState().time, 0);
            tv.press(417);
            tv.respond({result: {...cmd, queueStart: 500, items: [items[1], third], continuation: true}}, block);
            tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
            assert.match(tv.played.at(-1), /\?start=15$/);
            assert.equal(tv.remote.getState().item.title, 'Three');
        }
    }
});

test('Previous during block loading immediately returns to the prior block', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'video', queueId: 'current', queueStart: 499,
        queueSize: 502, position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({formatStreams: [progressive]});
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    const block = tv.requests.at(-1), delayed = block.x.onload;
    tv.press(428);
    assert.equal(block.x.aborted, true);
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.remote.getState().position, 499);
    block.x.status = 200;
    block.x.responseText = JSON.stringify({result: {...cmd, queueStart: 500, items: [items[1]], continuation: true}});
    delayed();
    assert.equal(tv.remote.getState().item.title, 'One');
});

test('navigation loads another block if the pending response does not contain the latest target', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'video', queueId: 'current', queueStart: 499,
        queueSize: 502, position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({formatStreams: [progressive]});
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    const first = tv.requests.at(-1);
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    tv.press(417);
    tv.respond({result: {...cmd, queueStart: 500, items: [items[1]], continuation: true}}, first);
    const next = tv.requests.at(-1);
    assert.notEqual(next, first);
    assert.equal(next.body.params.position, 501);
    tv.respond({result: {...cmd, queueStart: 501, items: [items[1]], continuation: true}}, next);
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    assert.equal(tv.remote.getState().position, 501);
    assert.equal(tv.seeks.at(-1), 15000, 'retry keeps the jump for the same selection');
});

test('a failed request for an older queue selection still tries the latest selection once', () => {
    for (const latestAvailable of [true, false]) {
        const tv = screen();
        const cmd = {action: 'tube_play', kind: 'video', queueId: 'current', queueStart: 499,
            queueSize: 502, position: 0, items: [items[0]]};
        tv.remote.onCmd(cmd);
        tv.respond({formatStreams: [progressive]});
        tv.press(19);
        tv.remote.onCmd({action: 'tube_step', delta: 1});
        const first = tv.requests.at(-1), count = tv.requests.length;
        assert.equal(first.body.params.position, 500);
        tv.remote.onCmd({action: 'tube_step', delta: 1});
        assert.equal(tv.requests.length, count);
        tv.respond({error: {code: -32100, message: 'TubeHaus catalog busy'}}, first);
        const latest = tv.requests.at(-1);
        assert.equal(tv.requests.length, count + 1);
        assert.equal(latest.body.params.position, 501);

        if (latestAvailable) {
            tv.respond({result: {...cmd, queueStart: 500, position: 1, items, continuation: true}}, latest);
            tv.respond({formatStreams: [progressive]});
            assert.equal(tv.remote.getState().position, 501);
            assert.equal(tv.remote.getState().item.title, 'Two');
            assert.equal(tv.remote.getState().paused, true);
        } else {
            tv.respond({error: {code: -32100}}, latest);
            assert.equal(tv.requests.length, count + 1, 'do not retry if the current request fails');
            assert.equal(tv.remote.getState().tubeQueueSession, '');
            assert.match(tv.nodes.get('status').textContent, /nelze načíst/);
        }
    }
});

test('Next beyond the end does not discard the final pending track', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'video', queueId: 'current', queueStart: 499,
        queueSize: 501, position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({formatStreams: [progressive]});
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    const block = tv.requests.at(-1);
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    assert.equal(tv.remote.getState().position, 500);
    tv.respond({result: {...cmd, queueStart: 500, items: [items[1]], continuation: true}}, block);
    tv.respond({formatStreams: [progressive]});
    assert.equal(tv.remote.getState().position, 500);
});

test('a scoped Yatse jump reloads its block when TV has already moved to another block', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 0,
        queueSize: 1001, position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({adaptiveFormats: [audio]});
    tv.press(19);
    tv.remote.onCmd({...cmd, queueStart: 500, continuation: true, items: [items[1]]});
    tv.respond({adaptiveFormats: [audio]});
    tv.remote.onCmd({action: 'tube_step', queueId: 'current', position: 0});
    const block = tv.requests.at(-1);
    assert.equal(block.body.method, 'TubeHaus.GetQueueBlock');
    assert.deepEqual(block.body.params, {queueId: 'current', position: 0});
    tv.respond({result: {...cmd, continuation: true}}, block);
    assert.equal(tv.requests.at(-1), block);
    assert.equal(tv.remote.getState().position, 0);
    assert.equal(tv.remote.getState().item.title, 'One');
    assert.equal(tv.remote.getState().paused, true);
});

test('direct Yatse jumps inside the same block use one request and keep the last selection paused', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'music', queueId: 'current', queueStart: 0,
        queueSize: 1001, queueBlockSize: 500, position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({adaptiveFormats: [audio]});
    tv.press(19);
    const jump = position => tv.remote.onCmd({action: 'tube_step', queueId: 'current', position});
    jump(500);
    const pending = tv.requests.at(-1);
    const count = tv.requests.length;
    assert.equal(pending.body.method, 'TubeHaus.GetQueueBlock');
    jump(501);
    jump(502);
    assert.equal(tv.requests.length, count);
    assert.equal(pending.x.aborted, undefined);
    assert.equal(tv.remote.getState().position, 502);
    tv.respond({result: {...cmd, queueStart: 500, items: [items[0], items[1], {id: 'abcdefghi03', title: 'Three'}],
        continuation: true}}, pending);
    assert.match(tv.requests.at(-1).x.url, /\/videos\/abcdefghi03\?/);
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.remote.getState().item.title, 'Three');
    assert.equal(tv.remote.getState().position, 502);
    assert.equal(tv.remote.getState().paused, true);
});

test('a later scoped jump to a different block cancels the pending request and ignores its delayed response', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'video', queueId: 'current', queueStart: 500,
        queueSize: 1001, queueBlockSize: 500, position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({formatStreams: [progressive]});
    tv.remote.onCmd({action: 'tube_step', queueId: 'current', position: 0});
    const older = tv.requests.at(-1), delayed = older.x.onload;
    tv.remote.onCmd({action: 'tube_step', queueId: 'current', position: 1000});
    const newer = tv.requests.at(-1);
    assert.notEqual(newer, older);
    assert.equal(older.x.aborted, true);
    assert.deepEqual(newer.body.params, {queueId: 'current', position: 1000});
    older.x.status = 200;
    older.x.responseText = JSON.stringify({result: {...cmd, queueStart: 0, continuation: true}});
    delayed();
    assert.equal(tv.remote.getState().playing, false);
    tv.respond({result: {...cmd, queueStart: 1000, items: [items[1]], continuation: true}}, newer);
    tv.respond({formatStreams: [progressive]});
    assert.equal(tv.remote.getState().position, 1000);
    assert.equal(tv.remote.getState().item.title, 'Two');
    const requests = tv.requests.length;
    tv.remote.onCmd({action: 'tube_step', queueId: 'old', position: 0});
    tv.remote.onCmd({action: 'tube_step', queueId: 'current', position: 1001});
    assert.equal(tv.requests.length, requests);
});

test('a queue jump reports an unavailable block and allows returning to IPTV', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'video', queueId: 'current', queueStart: 0,
        queueSize: 501, position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({formatStreams: [progressive]});
    tv.remote.onCmd({action: 'tube_step', queueId: 'current', position: 500});
    const block = tv.requests.at(-1);
    assert.equal(block.body.method, 'TubeHaus.GetQueueBlock');
    tv.respond({error: {code: -32602, message: 'Unavailable'}}, block);
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.nodes.get('status').textContent, 'Další část fronty nelze načíst.');
    tv.remote.onCmd({action: 'nav', target: 'iptv'});
    assert.deepEqual(tv.redirects, ['index.html']);
});

test('an unpaired TV prompts locally and never calls the bridge before saving its pairing', () => {
    const tv = screen({paired: false});
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    assert.equal(tv.requests.length, 1);
    assert.equal(tv.nodes.get('setup').style.display, 'block');
    tv.nodes.get('bridgeCode').value = 'fictional-code';
    tv.nodes.get('apply').onclick();
    assert.equal(tv.requests.at(-1).x.method, 'GET');
    assert.match(tv.requests.at(-1).x.url, /\/api\/v1\/videos\/abcdefghi01\?/);
});

test('TubeHaus search sent by Yatse uses the current media section', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_search', query: 'A&B'});
    assert.equal(tv.requests.at(-1).body.params.directory, 'tizen://dir/tube/music/search?q=A%26B');
    tv.nodes.get('video').onclick();
    tv.remote.onCmd({action: 'tube_search', query: 'A&B'});
    assert.equal(tv.requests.at(-1).body.params.directory, 'tizen://dir/tube/video/search?q=A%26B');
});

test('TV explains a disabled catalog and retries without changing the selected mode', () => {
    const tv = screen({paired: false, launch: {from: 'play'}});
    tv.press(403);
    tv.respond({result: {files: [], tizenCatalog: 'disabled'}});
    assert.match(tv.nodes.get('status').textContent, /není nastavený na serveru EPG/);
    tv.press(13);
    assert.equal(tv.requests.at(-1).body.params.directory, 'tizen://dir/tube/video');
    tv.respond({result: {files: []}});
    assert.match(tv.nodes.get('status').textContent, /Žádné položky/);
    tv.press(48);
    assert.deepEqual(tv.redirects, ['play.html']);
});

test('paired TV plays complete direct music and video queues without EPG', () => {
    for (const kind of ['music', 'video']) {
        const tv = kind === 'music' ? screen() : screen({lan: '', launch: {cmd: {kind}}});
        if (kind === 'music') tv.respond({result: {files: [], tizenCatalog: 'disabled'}});
        const root = 'tizen://dir/tube-bridge/' + kind;
        const view = root + '/playlist/mix';
        const file = 'tizen://tube/' + kind + '/playlist/mix/play/';
        const tracks = Array.from({length: 65}, (_, i) => ({id: String(i).padStart(11, '0'), title: 'Item ' + i}));
        const token = 'a'.repeat(24);
        const response = kind === 'music' ? {adaptiveFormats: [audio]} : {formatStreams: [progressive]};
        function replyQueue(start, position, continuation) {
            return {kind, items: tracks.slice(start, start + 50), queueStart: start, queueSize: 65,
                queueBlockSize: 50, queueId: token, position, continuation};
        }
        function last(route) {
            const request = tv.requests.at(-1);
            const url = new URL(request.x.url);
            assert.equal(request.x.method, 'GET');
            assert.equal(url.pathname, '/fictional-code/' + route);
            return {request, params: url.searchParams};
        }
        const folder = {label: 'Mix', filetype: 'directory', file: view};
        assert.equal(last('tv/catalog').params.get('view'), root);
        tv.respond({files: [folder]});

        if (kind === 'music') {
            tv.press(13);
            assert.equal(last('tv/catalog').params.get('view'), view);
            const page = (start, end) => ({files: tracks.slice(start, end).map(track =>
                ({filetype: 'file', file: file + track.id, label: track.title})),
                limits: {start, end, total: 65}});
            tv.respond(page(0, 28));
            for (let n = 0; n < 4; n++) tv.press(427);
            assert.equal(last('tv/catalog').params.get('start'), '28');
            tv.respond(page(28, 56));
            for (let n = 0; n < 3; n++) tv.press(427);
            tv.press(13);
        } else tv.press(415);
        const first = last('tv/queue');
        assert.equal(first.params.get('view'), view);
        assert.equal(first.params.get('file'), kind === 'music' ? file + tracks[49].id : '');

        const late = first.request.x.onload;
        tv.press(413);
        assert.equal(first.request.x.aborted, true);
        first.request.x.status = 200;
        first.request.x.responseText = JSON.stringify(replyQueue(0, kind === 'music' ? 49 : 0, false));
        late();
        assert.equal(tv.requests.some(r => r.x.url.includes('/api/v1/videos/')), false);

        tv.press(kind === 'music' ? 13 : 415);
        tv.respond(replyQueue(0, kind === 'music' ? 49 : 0, false), last('tv/queue').request);
        tv.respond(response, last('api/v1/videos/' + tracks[kind === 'music' ? 49 : 0].id).request);
        assert.equal(tv.remote.getState().mediaType, kind === 'music' ? 'audio' : 'video');
        assert.equal(tv.remote.getState().queueId, '');
        if (kind === 'music') tv.complete();
        else tv.remote.onCmd({action: 'tube_step', position: 50});
        const next = last('tv/queue');
        assert.equal(next.params.get('token'), token);
        assert.equal(next.params.get('position'), '50');
        tv.press(40);
        assert.equal(last('tv/queue').request, next.request);
        tv.respond(replyQueue(50, 0, true), next.request);
        tv.respond(response, last('api/v1/videos/' + tracks[51].id).request);
        assert.equal(tv.remote.getState().position, 51);
        assert.equal(tv.remote.getState().item.title, tracks[51].title);
        assert.equal(tv.requests.some(r => r.body && ['Player.Open','TubeHaus.GetQueueBlock'].includes(r.body.method)), false);
    }
});

test('TV preloads only the next small bridge block near the end of a track', () => {
    for (const ending of ['cached', 'pending', 'temporary-failure', 'stop']) {
        const tv = screen({lan: ''});
        const token = 'a'.repeat(24);
        const view = 'tizen://dir/tube-bridge/music/playlist/saved';
        const rows = Array.from({length: 52},
            (_, i) => ({id: String(i).padStart(11, '0'), title: 'Song ' + i, duration: 100}));
        const block = (start, continuation) => ({kind: 'music', queueStart: start, queueSize: rows.length,
            queueId: token, queueBlockSize: 50, position: 0, continuation, items: rows.slice(start, start + 50)});
        const queueReads = () => tv.requests.filter(r => r.x.url.includes('/tv/queue?token='));
        const mediaReads = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
        tv.respond({files: [{file: view, label: 'Playlist', filetype: 'directory'}]});
        tv.press(415);
        tv.respond(block(0, false));
        tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
        tv.remote.onCmd({action: 'tube_step', position: 49});
        tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});

        tv.progress(60000);
        tv.flush(0);
        assert.equal(queueReads().length, 0, 'do not fetch until near end');
        tv.press(19);
        tv.progress(91000);
        tv.flush(0);
        assert.equal(queueReads().length, 0, 'do not prefetch while paused');
        tv.press(415);
        tv.progress(93000);
        tv.flush(0);
        tv.progress(95000);
        tv.flush(0);
        const pending = queueReads().at(-1);
        assert.match(pending.x.url, /position=50$/);
        assert.equal(queueReads().length, 1);
        assert.equal(tv.remote.getState().position, 49);
        assert.equal(mediaReads().length, 2, 'preload metadata only');

        if (ending === 'cached') tv.respond(block(50, true), pending);
        if (ending === 'stop') {
            const late = pending.x.onload;
            tv.press(413);
            assert.equal(pending.x.aborted, true);
            pending.x.status = 200;
            pending.x.responseText = JSON.stringify(block(50, true));
            late();
            assert.equal(tv.remote.getState().playing, false);
            assert.equal(mediaReads().length, 2);
            continue;
        }
        tv.complete();
        assert.equal(queueReads().length, 1, 'end reuses the cached or in-flight block');
        if (ending === 'pending') tv.respond(block(50, true), pending);
        if (ending === 'temporary-failure') {
            pending.x.status = 503;
            pending.x.onload();
            assert.equal(queueReads().length, 2, 'failed speculative load is retried as an ordinary read');
            tv.respond(block(50, true), queueReads().at(-1));
        }
        tv.respond({adaptiveFormats: [audio], lengthSeconds: 100}, mediaReads().at(-1));
        assert.equal(tv.remote.getState().position, 50);
        assert.equal(tv.remote.getState().item.title, 'Song 50');
    }
});

test('TV reuses one speculative format lookup without opening the next stream early', () => {
    for (const [kind, ending] of [['music','cached'], ['video','in-flight'], ['music','failure'], ['video','stop']]) {
        const tv = screen();
        const format = kind === 'music' ? {adaptiveFormats: [audio]} : {formatStreams: [progressive]};
        const response = {...format, lengthSeconds: 100};
        const lookups = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
        tv.remote.onCmd({action: 'tube_play', kind, items, position: 0});
        tv.respond(response);
        tv.progress(60000);
        tv.flush(0);
        assert.equal(lookups().length, 1);
        tv.progress(92000);
        tv.flush(0);
        tv.progress(95000);
        tv.flush(0);
        assert.equal(lookups().length, 2);
        const speculative = lookups().at(-1);
        assert.match(speculative.x.url, /\/abcdefghi02\?/);
        assert.equal(tv.played.length, 1);
        assert.equal(tv.remote.getState().item.title, 'One');

        if (ending === 'cached') tv.respond(response, speculative);
        if (ending === 'stop') {
            const late = speculative.x.onload;
            tv.press(413);
            assert.equal(speculative.x.aborted, true);
            speculative.x.status = 200;
            speculative.x.responseText = JSON.stringify(response);
            late();
            assert.equal(tv.played.length, 1);
            tv.remote.onCmd({action: 'tube_play', kind, items, position: 1});
            assert.equal(lookups().length, 3, 'a response from the stopped track must not warm the cache');
            continue;
        }
        tv.complete();
        assert.equal(lookups().length, 2, 'the transition does not repeat the speculative lookup');

        if (ending === 'in-flight') tv.respond(response, speculative);
        if (ending === 'failure') {
            speculative.x.status = 503;
            speculative.x.onload();
            assert.equal(lookups().length, 3);
            tv.respond(response, lookups().at(-1));
        }
        assert.equal(tv.played.length, 2);
        assert.equal(tv.remote.getState().item.title, 'Two');
        assert.equal(tv.remote.getState().mediaType, kind === 'music' ? 'audio' : 'video');
    }
});

test('Android music preloads the next format without opening audio early', () => {
    for (const outcome of ['finished lookup', 'in flight', 'stop']) {
        const tv = screen();
        const lookups = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
        tv.flush(80);
        tv.respond({seq: 1, cmds: [{cmd: {type: 'music', queue: items.map(r => r.id), index: 0}}]},
            tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
        tv.respond({adaptiveFormats: [audio], lengthSeconds: 100, title: 'One'}, lookups()[0]);
        tv.progress(85000);
        tv.flush(0);
        assert.equal(lookups().length, 1, 'no lookup well before the end');
        tv.progress(92000);
        tv.flush(0);
        tv.progress(95000);
        tv.flush(0);
        assert.equal(lookups().length, 2, 'preload at most one next format');
        const pending = lookups()[1];
        assert.match(pending.x.url, /abcdefghi02\?/);
        assert.equal(tv.played.length, 1);
        assert.equal(tv.remote.getState().item.title, 'One');

        if (outcome === 'stop') {
            tv.press(413);
            assert.equal(pending.x.aborted, true);
            assert.equal(tv.played.length, 1);
            continue;
        }
        const next = {adaptiveFormats: [alternateAudio], lengthSeconds: 100, title: 'Two'};
        if (outcome === 'finished lookup') tv.respond(next, pending);
        tv.complete();
        assert.equal(lookups().length, 2, 'reuse the next format lookup');
        if (outcome === 'in flight') tv.respond(next, pending);
        assert.equal(tv.played.length, 2);
        assert.equal(tv.remote.getState().item.title, 'Two');
    }
});

test('an older paired bridge still plays a direct track from the loaded page', () => {
    const tv = screen({lan: ''});
    tv.respond({files: [{label: 'Song', file: 'tizen://tube/music/likes/play/abcdefghi01'}]});
    tv.press(13);
    const open = tv.requests.at(-1);
    assert.match(open.x.url, /tv\/queue\?/);
    open.x.status = 404;
    open.x.responseText = '{}';
    open.x.onload();
    tv.respond({adaptiveFormats: [audio]}, tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')));
    assert.equal(tv.remote.getState().mediaType, 'audio');
    assert.equal(tv.remote.getState().item.title, 'Song');
});

test('without configured EPG the paired TV searches through its bridge and ignores a late old-page response', () => {
    const tv = screen({lan: ''});
    const initial = tv.requests.at(-1);
    const late = initial.x.onload;
    assert.match(initial.x.url, /tv\/catalog\?view=.*music/);
    tv.press(403);
    const video = tv.requests.at(-1);
    assert.equal(initial.x.aborted, true);
    initial.x.status = 200;
    initial.x.responseText = JSON.stringify({files: [{label: 'Late music'}]});
    late();
    tv.respond({files: []}, video);
    tv.press(406);
    tv.nodes.get('query').value = 'A&B';
    tv.press(13);
    const search = new URL(tv.requests.at(-1).x.url);
    assert.equal(search.searchParams.get('view'), 'tizen://dir/tube-bridge/video/search?q=A%26B');
    assert.equal(tv.requests.some(r => r.body && r.body.method === 'Files.GetDirectory'), false);
});

test('reopening a TubeHaus root restores EPG without hiding the usable bridge catalog', () => {
    const tv = screen();
    const first = tv.requests[0];
    first.x.status = 502;
    first.x.onload();
    const bridgeMusic = {files: [{label: 'Seznam z mostu', filetype: 'directory',
        file: 'tizen://dir/tube-bridge/music/playlist/bridge-account'}]};
    const bridgeVideo = {files: [{label: 'Klipy z mostu', filetype: 'directory',
        file: 'tizen://dir/tube-bridge/video/feed'}]};
    const rowLabel = () => tv.nodes.get('rows').children[0].children[1].textContent;
    tv.respond(bridgeMusic);
    tv.press(403);
    tv.respond(bridgeVideo);
    assert.equal(rowLabel(), 'Klipy z mostu');
    assert.equal(tv.requests.filter(r => r.body?.method === 'Files.GetDirectory').length, 1);
    tv.advance(31000);
    tv.press(403);
    tv.respond(bridgeMusic);
    assert.equal(rowLabel(), 'Seznam z mostu');
    const probe = tv.requests.at(-1);
    assert.equal(probe.body?.params.directory, 'tizen://dir/tube/music');
    assert.equal(probe.body.params.tizenFocus, undefined, 'bridge account selection must not move to EPG');
    tv.respond({result: {files: [{label: 'MUSIC FEED', filetype: 'directory',
        file: 'tizen://dir/tube/music/feed'}]}}, probe);
    assert.equal(rowLabel(), 'MUSIC FEED');
    assert.doesNotMatch(tv.nodes.get('status').textContent, /Most TV/);
    tv.press(13);
    assert.equal(tv.requests.at(-1).body.params.directory, 'tizen://dir/tube/music/feed');
});

test('TubeHaus keeps the bridge after an unsuccessful probe and ignores a response after opening a folder', () => {
    const tv = screen();
    const first = tv.requests[0], named = {action: 'nav', target: 'tube', kind: 'music'};
    first.x.status = 502;
    first.x.onload();
    const bridgePath = 'tizen://dir/tube-bridge/music/playlist/bridge-account';
    tv.respond({files: [{label: 'Seznam z mostu', filetype: 'directory', file: bridgePath}]});
    tv.advance(31000);
    tv.remote.onCmd(named);
    const failed = tv.requests.at(-1);
    assert.equal(failed.body?.params.directory, 'tizen://dir/tube/music');
    tv.respond({result: {files: [], tizenCatalog: 'disabled'}}, failed);
    tv.remote.onCmd(named);
    assert.equal(tv.requests.at(-1), failed, 'an immediate retry does not keep hitting an unavailable EPG');
    assert.match(tv.nodes.get('status').textContent, /Most TV/);

    tv.advance(31000);
    tv.remote.onCmd(named);
    const mismatched = tv.requests.at(-1);
    assert.notEqual(mismatched, failed);
    tv.respond({result: {files: [{label: 'Videoklipy', filetype: 'directory', file: 'tizen://dir/tube/video/feed'}]}}, mismatched);
    assert.equal(tv.nodes.get('rows').children[0].children[1].textContent, 'Seznam z mostu');

    tv.advance(31000);
    tv.remote.onCmd(named);
    const silent = tv.requests.at(-1);
    assert.notEqual(silent, mismatched);
    tv.flush(8000);
    assert.equal(silent.x.aborted, true);
    assert.equal(tv.nodes.get('rows').children[0].children[1].textContent, 'Seznam z mostu');

    tv.advance(31000);
    tv.remote.onCmd(named);
    const probe = tv.requests.at(-1), late = probe.x.onload;
    assert.notEqual(probe, silent);
    tv.press(13);
    assert.equal(probe.x.aborted, true);
    const folder = tv.requests.at(-1);
    assert.equal(new URL(folder.x.url).searchParams.get('view'), bridgePath);
    tv.respond({files: [{label: 'Skladba z playlistu'}]}, folder);
    probe.x.status = 200;
    probe.x.responseText = JSON.stringify({result: {files: [{label: 'Pozdní MUSIC FEED'}]}});
    late();
    assert.equal(tv.nodes.get('rows').children[0].children[1].textContent, 'Skladba z playlistu');
});

test('saving the first TV bridge opens its catalogue without EPG and explains an outdated bridge', () => {
    const tv = screen({paired: false, lan: ''});
    assert.equal(tv.requests.length, 0);
    tv.press(404);
    tv.nodes.get('bridgeAddress').value = 'http://bridge.invalid:58081';
    tv.nodes.get('bridgeCode').value = 'fixture';
    tv.nodes.get('apply').onclick();
    const browse = tv.requests.at(-1);
    assert.match(browse.x.url, /fixture\/tv\/catalog\?/);
    browse.x.status = 404;
    browse.x.responseText = '';
    browse.x.onload();
    assert.match(tv.nodes.get('status').textContent, /Aktualizuj ZMRD-TV/);
});

test('the TV Back button returns to PLAY.ER while the TubeHaus catalog is stalled', () => {
    const tv = screen({launch: {from: 'play'}});
    assert.equal(tv.requests.length, 1);
    assert.equal(tv.requests[0].body.method, 'Files.GetDirectory');
    tv.press(10009);
    assert.deepEqual(tv.redirects, ['play.html']);
});

test('TubeHaus mode switching and Back work without AVPlay, the catalogue server, or Yatse polling', () => {
    const tv = screen({paired: false, avAvailable: false, lan: '', failRemote: true, launch: {from: 'play'}});
    assert.equal(tv.requests.length, 0);
    assert.match(tv.nodes.get('status').textContent, /není nastaven/);
    assert.equal(tv.nodes.has('avHost'), false, 'opening the catalogue does not create a native player');
    tv.press(403);
    assert.equal(tv.body.className, 'tube-video');
    tv.press(48);
    assert.deepEqual(tv.redirects, ['play.html']);
    assert.equal(tv.avAccesses(), 0);
});

test('TubeHaus can browse and play locally when the Yatse module was not loaded', () => {
    const tv = screen({missingRemote: true});
    assert.equal(tv.requests[0].x.url, 'http://epg.invalid:58082/jsonrpc');
    assert.equal(tv.requests[0].body.method, 'Files.GetDirectory');
    tv.respond({result: {files: [{label: 'Music', filetype: 'directory', file: 'tizen://dir/tube/music/likes'}]}});
    tv.press(13);
    assert.equal(tv.requests.at(-1).body.params.directory, 'tizen://dir/tube/music/likes');
    tv.press(48);
    assert.deepEqual(tv.redirects, ['index.html']);

    const playback = screen({missingRemote: true, launch: {cmd: {action: 'tube_play', kind: 'music', items, position: 0}}});
    playback.respond({adaptiveFormats: [audio]});
    assert.match(playback.played[0], /audio\.ts/);
});

test('TubeHaus starts the catalog and handles Back before registering optional Samsung keys', () => {
    const registered = [];
    const registerKey = key => {
        registered.push(key);
        if (key === 'Info') throw Error('unsupported key');
    };
    const tv = screen({loadPage: true, registerKey});
    assert.equal(tv.requests[0].body.method, 'Files.GetDirectory');
    assert.match(tv.requests[0].x.url, /\/jsonrpc$/);
    assert.equal(tv.nodes.get('tubeBootBack').style.display, 'none');
    tv.flush(2500);
    assert.match(tv.nodes.get('status').textContent, /Načítám/);
    assert.deepEqual(registered, []);
    tv.flush(40);
    assert.equal(registered.filter(key => key === '0').length, 1);
    assert.ok(registered.includes('ColorF0Red'));
    assert.equal(tv.avAccesses(), 0);

    registered.length = 0;
    const leaving = screen({loadPage: true, launch: {from: 'play'}, registerKey});
    leaving.press(10009);
    leaving.flush(40);
    assert.deepEqual(leaving.redirects, ['play.html']);
    assert.deepEqual(registered, []);
});

test('the TubeHaus rescue controls can return to the source page even if the player script never starts', () => {
    const redirects = [];
    const status = {}, back = {};
    let keydown, timeout, onError;
    const ctx = vm.createContext({window: {addEventListener(_kind, callback) { onError = callback; }}, location: {replace: url => redirects.push(url)},
        document: {getElementById: id => id === 'status' ? status : back,
            addEventListener: (_name, cb) => { keydown = cb; }},
        localStorage: {getItem: () => JSON.stringify({from: 'play'})},
        setTimeout: cb => { timeout = cb; return 1; }, clearTimeout() {}});
    load(ctx, 'tube-boot.js');
    onError({filename: 'file:///one/tube.js?opaque=data', lineno: 14, message: 'not for display'});
    timeout();
    assert.match(status.textContent, /nepodařilo spustit \(tube.js:14\)/);
    assert.doesNotMatch(status.textContent, /opaque|not for display/);
    keydown({keyCode: 10009, preventDefault() {}});
    assert.deepEqual(redirects, ['play.html']);
});

test('TubeHaus waits briefly for a late AVPlay library and still lets Stop cancel the wait', () => {
    for (const stop of [false, true]) {
        const tv = screen({avAvailable: false});
        assert.doesNotMatch(fs.readFileSync(require.resolve('../tube.html'), 'utf8'), /<script[^>]+\$WEBAPIS\//i);
        tv.press(403);
        assert.equal(tv.nativeScripts.length, 0);
        tv.remote.onCmd({action: 'tube_play', kind: 'video', position: 0, items});
        assert.equal(tv.nativeScripts.length, 0, 'a play request alone does not start AVPlay');
        tv.respond({formatStreams: [progressive], lengthSeconds: 90});
        assert.equal(tv.nativeScripts.length, 1);
        assert.equal(tv.nativeScripts[0].src, '$WEBAPIS/webapis/webapis.js');
        assert.equal(tv.played.length, 0);
        assert.equal(tv.nodes.has('avHost'), false);
        if (stop) tv.press(413);
        tv.enableAv();
        tv.flush(250);
        assert.equal(tv.played.length, stop ? 0 : 1);
        assert.equal(tv.remote.getState().playing, !stop);
    }
});

test('a rejected AVPlay script explains the failure promptly and allows a new Play', () => {
    const tv = screen({avAvailable: false});
    const play = {action: 'tube_play', kind: 'music', position: 0, items};
    tv.remote.onCmd(play);
    tv.respond({adaptiveFormats: [audio]});
    tv.nativeScripts[0].onerror();
    tv.flush(250);
    assert.match(tv.nodes.get('status').textContent, /knihovna se nenačetla/);
    assert.equal(tv.nativeScripts.length, 0);
    tv.remote.onCmd(play);
    assert.equal(tv.nativeScripts.length, 1);
    tv.enableAv();
    tv.flush(250);
    assert.match(tv.played[0], /\/audio\.ts\?start=0$/);
});

test('a silent Samsung playback library times out and is retried for the next clip', () => {
    const tv = screen({avAvailable: false});
    const play = {action: 'tube_play', kind: 'video', position: 0, items};
    tv.remote.onCmd(play);
    tv.respond({formatStreams: [progressive]});
    const abandoned = tv.nativeScripts[0];
    const lateError = abandoned.onerror;
    for (let n = 0; n < 16; n++) tv.flush(250);
    assert.equal(tv.remote.getState().playing, false);
    assert.match(tv.nodes.get('status').textContent, /knihovna neodpověděla/);
    assert.deepEqual(tv.nativeScripts, []);
    tv.remote.onCmd(play);
    assert.equal(tv.nativeScripts.length, 1, 'reuse cached metadata but start a fresh native load');
    assert.notEqual(tv.nativeScripts[0], abandoned);
    lateError();
    assert.equal(tv.nativeScripts.length, 1);
    tv.enableAv();
    tv.flush(250);
    assert.equal(tv.remote.getState().playing, true);
    tv.press(413);
    tv.press(10009);
    assert.deepEqual(tv.redirects, ['index.html']);
});

test('TubeHaus keeps seven row elements while moving through a large list', () => {
    const tv = screen();
    const files = Array.from({length: 18}, (_, i) => ({
        label: 'Skladba ' + (i + 1), artist: ['Interpret'], duration: 125, filetype: 'file',
    }));
    tv.respond({result: {files}});
    const slots = tv.nodes.get('rows').children;
    const original = slots.slice();
    assert.equal(slots.length, 7);
    assert.equal(slots[0].children[2].textContent, 'Interpret');
    assert.equal(slots[0].children[3].textContent, '2:05');
    tv.press(40);
    assert.equal(slots[1].className, 'row active');
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 18');
    tv.press(427);
    assert.equal(slots[1].children[1].textContent, 'Skladba 9');
    assert.equal(tv.nodes.get('listPosition').textContent, '9 / 18');
    assert.equal(slots.length, 7);
    slots.forEach((slot, index) => assert.equal(slot, original[index]));
    assert.equal(tv.requests.length, 1);
});

test('TubeHaus loads a large catalogue in bounded pages and keeps the absolute selection', () => {
    const tv = screen();
    const page = (start, end) => ({result: {limits: {start, end, total: 68},
        files: Array.from({length: end - start}, (_, i) => ({label: `Položka ${start+i+1}`, filetype: 'file'}))}});
    assert.deepEqual(tv.requests[0].body.params.limits, {start: 0, end: 28});
    tv.respond(page(0, 28));
    for (let n = 0; n < 4; n++) tv.press(427);
    const pending = tv.requests.at(-1);
    assert.deepEqual(pending.body.params.limits, {start: 28, end: 56});
    tv.press(40);
    tv.press(40);
    assert.equal(tv.requests.length, 2, 'changes within a loading page do not restart the request');
    tv.respond(page(28, 56), pending);
    assert.equal(tv.nodes.get('listPosition').textContent, '31 / 68');
    assert.equal(tv.nodes.get('rows').children[2].children[1].textContent, 'Položka 31');
    tv.press(457);
    assert.equal(tv.nodes.get('detailPosition').textContent, '31 / 68');
});

test('TubeHaus returns across a page boundary without fetching the previous page again', () => {
    for (const bridge of [false, true]) {
        const tv = bridge ? screen({lan: ''}) : screen();
        const pages = () => tv.requests.filter(r => r.body?.method === 'Files.GetDirectory' ||
            r.x.url.includes('/tv/catalog?'));
        const page = (start, end, total = 65) => {
            const content = {limits: {start, end, total},
                files: Array.from({length: end - start}, (_, i) => ({label: 'Položka ' + (start+i+1)}))};
            return bridge ? content : {result: content};
        };
        tv.respond(page(0, 28));
        for (let n = 0; n < 4; n++) tv.press(427);
        const pending = pages().at(-1);
        const late = pending.x.onload;
        tv.press(38);
        assert.equal(pending.x.aborted, true);
        assert.equal(pages().length, 2);
        assert.equal(tv.nodes.get('listPosition').textContent, '28 / 65');

        pending.x.status = 200;
        pending.x.responseText = JSON.stringify(page(28, 56));
        late();
        assert.equal(tv.nodes.get('listPosition').textContent, '28 / 65');

        tv.press(457);
        tv.press(40);
        tv.respond(page(28, 56), pages().at(-1));
        assert.equal(tv.nodes.get('detailPosition').textContent, '29 / 65');
        tv.press(38);
        assert.equal(tv.nodes.get('detailPosition').textContent, '28 / 65');
        assert.equal(pages().length, 3);

        tv.advance(30000);
        tv.press(40);
        assert.equal(pages().length, 4, 'a page that is no longer fresh must be refreshed');
        tv.respond(page(28, 56));
        tv.press(38);
        assert.equal(pages().length, 5, 'the page just left is cached only for its original lifetime');
    }
});

test('a failed page request retains the old selection and allows retry without reopening the folder', () => {
    const tv = screen();
    const page = (start, end, total = 60) => ({result: {limits: {start, end, total},
        files: Array.from({length: end - start}, (_, i) => ({label: 'Položka ' + (start+i+1)}))}});
    tv.respond(page(0, 28));
    for (let n = 0; n < 4; n++) tv.press(427);
    tv.press(40);
    for (let n = 0; n < 4; n++) tv.press(427);
    const failed = tv.requests.at(-1);
    assert.deepEqual(failed.body.params.limits, {start: 56, end: 84});
    failed.x.status = 502;
    failed.x.onload();
    assert.equal(tv.nodes.get('listPosition').textContent, '22 / 60');
    assert.match(tv.nodes.get('status').textContent, /poslední načtený seznam/);
    tv.press(427);
    tv.respond(page(28, 56, 59));
    assert.equal(tv.nodes.get('listPosition').textContent, '29 / 59');
    tv.press(38);
    assert.deepEqual(tv.requests.at(-1).body.params.limits, {start: 0, end: 28},
        'a changed total invalidates the neighboring page');
});

test('invalid catalogue pagination keeps the last usable page and allows a retry', () => {
    for (const bridge of [false, true]) for (const invalid of [
        {limits:{start:28.5, end:29.5, total:60}, files:[{label:'Broken'}]},
        {limits:{start:28, end:29, total:28}, files:[{label:'Broken'}]},
        {limits:{start:28, end:28, total:60}, files:[]},
        {limits:{start:0, end:1, total:60}, files:[{label:'Wrong page'}]},
    ]) {
        const tv = bridge ? screen({lan: ''}) : screen();
        const wrap = content => bridge ? content : {result: content};
        const page = (start, end) => wrap({limits:{start,end,total:60},
            files:Array.from({length:end-start}, (_,i) => ({label:'Položka '+(start+i+1)}))});
        tv.respond(page(0,28));
        for (let i=0; i<4; i++) tv.press(427);
        const pending = tv.requests.at(-1);
        tv.respond(wrap(invalid), pending);
        assert.equal(tv.nodes.get('listPosition').textContent, '22 / 60');
        assert.match(tv.nodes.get('status').textContent, /poslední načtený seznam/);
        tv.press(427);
        tv.respond(page(28,56));
        assert.equal(tv.nodes.get('listPosition').textContent, '29 / 60');
    }
});

test('a relocated remembered item can be restored on a different catalogue page', () => {
    const tv = screen();
    const selected = 'tizen://tube/music/likes/play/abcdefghi01';
    const page = (start, end, target) => ({result: {limits: {start, end, total: 60},
        files: Array.from({length: end - start}, (_, i) => ({label: 'Položka ' + (start+i+1),
            file: start + i === target ? selected : 'placeholder-' + (start+i)}))}});
    tv.respond(page(0, 28, 0));
    tv.press(403);
    tv.respond({result: {files: []}});
    tv.advance(31000);
    tv.press(403);
    assert.equal(tv.requests.at(-1).body.params.tizenFocus, selected);
    tv.respond(page(28, 56, 30));
    assert.equal(tv.nodes.get('listPosition').textContent, '31 / 60');
    const active = tv.nodes.get('rows').children.find(row => row.className === 'row active');
    assert.equal(active.children[1].textContent, 'Položka 31');
});

test('navigation during catalogue restoration follows the relocated item', () => {
    for (const bridge of [false, true]) for (const target of [30, 55]) {
        const tv = bridge ? screen({lan: ''}) : screen();
        const selected = 'tizen://tube/music/likes/play/abcdefghi01';
        const page = (start, end, at) => {
            const content = {limits: {start, end, total: 60}, files: Array.from({length: end - start}, (_, i) => ({
                label: 'Položka ' + (start + i + 1), file: start + i === at ? selected : 'item-' + (start + i)}))};
            return bridge ? content : {result: content};
        };
        const empty = bridge ? {files: []} : {result: {files: []}};
        tv.respond(page(0, 28, 0));
        tv.press(403);
        tv.respond(empty);
        tv.advance(31000);
        tv.press(403);
        const restore = tv.requests.at(-1);
        tv.press(40);
        tv.respond(page(28, 56, target), restore);
        if (target === 55) {
            const next = tv.requests.at(-1);
            if (bridge) assert.equal(new URL(next.x.url).searchParams.get('start'), '56');
            else assert.deepEqual(next.body.params.limits, {start: 56, end: 84});
            tv.press(40);
            tv.respond(page(56, 60, target), next);
        }
        assert.equal(tv.nodes.get('listPosition').textContent, (target + (target === 55 ? 3 : 2)) + ' / 60');
    }
});

test('navigation during initial catalogue and folder loads is applied after the page arrives', () => {
    for (const bridge of [false, true]) {
        const tv = bridge ? screen({lan: ''}) : screen();
        const wrap = files => bridge ? {files} : {result: {files}};
        const root = bridge ? 'tizen://dir/tube-bridge/' : 'tizen://dir/tube/';
        const music = ['a', 'b', 'c'].map(id => ({label: id, filetype: 'directory', file: root + 'music/playlist/' + id}));
        tv.press(40);
        tv.press(40);
        tv.respond(wrap(music));
        assert.equal(tv.nodes.get('listPosition').textContent, '3 / 3');
        tv.press(13);
        tv.press(40);
        tv.press(38);
        tv.press(40);
        tv.respond(wrap([{label: 'První', file: 'item-1'}, {label: 'Druhá', file: 'item-2'}]));
        assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
        assert.equal(tv.nodes.get('rows').children[1].children[1].textContent, 'Druhá');
    }
});

test('navigation after fallback starts is applied to the bridge catalogue', () => {
    for (const restored of [false, true]) {
        const tv = screen();
        if (restored) {
            tv.respond({result: {files: [{label: 'EPG', file: 'tizen://dir/tube/music/playlist/a'}]}});
            tv.press(403);
            tv.respond({result: {files: []}});
            tv.advance(301000);
            tv.press(403);
        }
        const epg = tv.requests.at(-1);
        epg.x.status = 503;
        epg.x.onload();
        const bridge = tv.requests.at(-1);
        assert.equal(new URL(bridge.x.url).searchParams.has('focus'), false);
        tv.press(40);
        tv.respond({files: [
            {label: 'Most A', file: 'tizen://dir/tube-bridge/music/playlist/a'},
            {label: 'Most B', file: 'tizen://dir/tube-bridge/music/playlist/b'}]}, bridge);
        assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
        assert.equal(tv.nodes.get('rows').children[1].children[1].textContent, 'Most B');
    }
});

test('initial queued navigation can cross a page and is cancelled on a mode change', () => {
    for (const bridge of [false, true]) {
        const tv = bridge ? screen({lan: ''}) : screen();
        const wrap = content => bridge ? content : {result: content};
        const page = (start, end) => wrap({limits: {start, end, total: 60},
            files: Array.from({length: end-start}, (_, i) => ({label: 'Položka ' + (start+i+1), file: 'item-' + (start+i)}))});
        for (let i = 0; i < 4; i++) tv.press(427);
        tv.respond(page(0, 28));
        const next = tv.requests.at(-1);
        if (bridge) assert.equal(new URL(next.x.url).searchParams.get('start'), '28');
        else assert.deepEqual(next.body.params.limits, {start: 28, end: 56});
        tv.respond(page(28, 56), next);
        assert.equal(tv.nodes.get('listPosition').textContent, '29 / 60');

        tv.press(403);
        const video = tv.requests.at(-1), late = video.x.onload;
        tv.press(40);
        tv.press(403);
        assert.equal(video.x.aborted, true);
        video.x.status = 200;
        video.x.responseText = JSON.stringify(page(0, 28));
        late();
        assert.equal(tv.nodes.get('listPosition').textContent, '29 / 60');
    }
});

test('navigation during restoration respects sequential list boundaries', () => {
    const tv = screen();
    const page = {result: {files: [
        {label: 'První', file: 'tizen://tube/music/likes/play/abcdefghi01'},
        {label: 'Druhá', file: 'tizen://tube/music/likes/play/abcdefghi02'}]}};
    tv.respond(page);
    tv.press(403);
    tv.respond({result: {files: []}});
    tv.advance(31000);
    tv.press(403);
    const restore = tv.requests.at(-1);
    tv.press(38);
    tv.press(40);
    tv.respond(page, restore);
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
});

test('queued navigation survives the old bridge focus retry', () => {
    const tv = screen({lan: ''});
    const page = {files: [
        {label: 'První', file: 'tizen://tube/music/likes/play/abcdefghi01'},
        {label: 'Druhá', file: 'tizen://tube/music/likes/play/abcdefghi02'}]};
    tv.respond(page);
    tv.press(403);
    tv.respond({files: []});
    tv.advance(31000);
    tv.press(403);
    const focused = tv.requests.at(-1);
    tv.press(40);
    focused.x.status = 400;
    focused.x.onload();
    tv.respond(page, tv.requests.at(-1));
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
});

test('queued navigation follows the fallback page without copying an EPG item to the bridge', () => {
    const tv = screen();
    const page = {result: {files: [
        {label: 'EPG A', file: 'tizen://dir/tube/music/playlist/a'},
        {label: 'EPG B', file: 'tizen://dir/tube/music/playlist/b'}]}};
    tv.respond(page);
    tv.press(403);
    tv.respond({result: {files: []}});
    tv.advance(301000);
    tv.press(403);
    const restore = tv.requests.at(-1);
    tv.press(40);
    restore.x.status = 503;
    restore.x.onload();
    const fallback = tv.requests.at(-1);
    assert.equal(new URL(fallback.x.url).searchParams.has('focus'), false);
    tv.respond({files: [
        {label: 'Most A', file: 'tizen://dir/tube-bridge/music/playlist/a'},
        {label: 'Most B', file: 'tizen://dir/tube-bridge/music/playlist/b'}]}, fallback);
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
    assert.equal(tv.nodes.get('rows').children[1].children[1].textContent, 'Most B');
});

test('switching modes cancels queued navigation for a previous restoration', () => {
    const tv = screen();
    tv.respond({result: {files: [{label: 'Hudba', file: 'music-item'}]}});
    tv.press(403);
    tv.respond({result: {files: [{label: 'Video A', file: 'video-a'}, {label: 'Video B', file: 'video-b'}]}});
    tv.advance(31000);
    tv.press(403);
    const old = tv.requests.at(-1), late = old.x.onload;
    tv.press(40);
    tv.press(403);
    assert.equal(old.x.aborted, true);
    old.x.status = 200;
    old.x.responseText = JSON.stringify({result: {files: [{label: 'Pozdní', file: 'old'}]}});
    late();
    tv.respond({result: {files: [{label: 'Video A', file: 'video-a'}, {label: 'Video B', file: 'video-b'}]}});
    assert.equal(tv.nodes.get('listPosition').textContent, '1 / 2');
    assert.equal(tv.nodes.get('rows').children[0].children[1].textContent, 'Video A');
});

test('navigation during a failed restoration is applied to the available saved page', () => {
    const tv = screen();
    const page = {result: {files: [
        {label: 'První', file: 'tizen://tube/music/likes/play/abcdefghi01'},
        {label: 'Druhá', file: 'tizen://tube/music/likes/play/abcdefghi02'}]}};
    tv.respond(page);
    tv.press(403);
    tv.respond({result: {files: []}});
    tv.advance(31000);
    tv.press(403);
    const restore = tv.requests.at(-1);
    tv.press(40);
    restore.x.status = 502;
    restore.x.onload();
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
    assert.match(tv.nodes.get('status').textContent, /poslední načtený seznam/);
});

test('a failed neighboring page keeps the newly resolved page during restoration', () => {
    for (const bridge of [false, true]) {
        const tv = bridge ? screen({lan: ''}) : screen();
        const selected = 'tizen://tube/music/likes/play/abcdefghi01';
        const page = (start, end, at) => {
            const content = {limits: {start, end, total: 60}, files: Array.from({length: end - start}, (_, i) => ({
                label: 'Položka ' + (start + i + 1), file: start + i === at ? selected : 'item-' + (start + i)}))};
            return bridge ? content : {result: content};
        };
        tv.respond(page(0, 28, 0));
        tv.press(403);
        tv.respond(bridge ? {files: []} : {result: {files: []}});
        tv.advance(31000);
        tv.press(403);
        const restore = tv.requests.at(-1);
        tv.press(40);
        tv.respond(page(28, 56, 55), restore);
        const next = tv.requests.at(-1);
        next.x.status = 502;
        next.x.onload();
        assert.equal(tv.nodes.get('listPosition').textContent, '56 / 60');
        assert.match(tv.nodes.get('status').textContent, /poslední načtený seznam/);
    }
});

test('a relocated remembered item is restored in the direct bridge catalogue', () => {
    const tv = screen({lan: ''});
    const selected = 'tizen://tube/music/likes/play/abcdefghi01';
    const page = (start, end, target) => ({limits: {start, end, total: 60},
        files: Array.from({length: end - start}, (_, i) => ({label: 'Položka ' + (start+i+1),
            file: start + i === target ? selected : 'placeholder-' + (start+i)}))});
    tv.respond(page(0, 28, 0));
    tv.press(403);
    tv.respond({files: []});
    tv.advance(31000);
    tv.press(403);
    const request = tv.requests.at(-1);
    assert.equal(new URL(request.x.url).searchParams.get('focus'), selected);
    tv.respond(page(28, 56, 30), request);
    assert.equal(tv.nodes.get('listPosition').textContent, '31 / 60');
    const active = tv.nodes.get('rows').children.find(row => row.className === 'row active');
    assert.equal(active.children[1].textContent, 'Položka 31');
});

test('an older bridge still restores the requested page when focus is unsupported', () => {
    const tv = screen({lan: ''});
    const selected = 'tizen://tube/music/likes/play/abcdefghi01';
    const page = {limits: {start: 0, end: 1, total: 1}, files: [{label: 'Skladba', file: selected}]};
    tv.respond(page);
    tv.press(403);
    tv.respond({files: []});
    tv.advance(31000);
    tv.press(403);
    const focus = tv.requests.at(-1);
    assert.equal(new URL(focus.x.url).searchParams.get('focus'), selected);
    focus.x.status = 400;
    focus.x.onload();
    const retry = tv.requests.at(-1);
    assert.notEqual(retry, focus);
    assert.equal(new URL(retry.x.url).searchParams.has('focus'), false);
    tv.respond(page, retry);
    assert.equal(tv.nodes.get('listPosition').textContent, '1 / 1');
    assert.equal(tv.nodes.get('rows').children[0].children[1].textContent, 'Skladba');
});

test('an excessively long focus does not exceed the bridge request limit', () => {
    const tv = screen({lan: ''});
    const page = {files: [{label: 'Dlouhá adresa', file: 'tizen://tube/music/search/play/abcdefghi01?q=' + 'č'.repeat(400)}]};
    tv.respond(page);
    tv.press(403);
    tv.respond({files: []});
    tv.advance(31000);
    tv.press(403);
    const retry = tv.requests.at(-1);
    assert.equal(new URL(retry.x.url).searchParams.has('focus'), false);
    assert.ok(retry.x.url.length <= 1800);
    tv.respond(page, retry);
    assert.equal(tv.nodes.get('rows').children[0].children[1].textContent, 'Dlouhá adresa');
});

test('a shortened catalogue reloads its new last page when the requested page disappears', () => {
    const tv = screen();
    const page = (start, end, total) => ({result: {limits: {start, end, total},
        files: Array.from({length: end - start}, (_, i) => ({label: 'Položka ' + (start+i+1)}))}});
    tv.respond(page(0, 28, 60));
    for (let i = 0; i < 4; i++) tv.press(427);
    tv.respond(page(28, 28, 28));
    assert.deepEqual(tv.requests.at(-1).body.params.limits, {start: 0, end: 28});
    tv.respond(page(0, 28, 28));
    assert.equal(tv.nodes.get('listPosition').textContent, '28 / 28');
});

test('the TubeHaus catalogue has a separate deadline and ignores responses after it expires', () => {
    const tv = screen({launch: {from: 'play'}});
    const pending = tv.requests[0];
    const late = pending.x.onload;
    tv.flush(15500);
    assert.equal(pending.x.aborted, true);
    const bridge = tv.requests.at(-1);
    assert.match(bridge.x.url, /tv\/catalog\?/);
    tv.flush(15500);
    assert.equal(bridge.x.aborted, true);
    assert.match(tv.nodes.get('status').textContent, /Katalog TubeHaus neodpovídá/);
    pending.x.status = 200;
    pending.x.responseText = JSON.stringify({result: {files: [{label: 'Late', filetype: 'file'}]}});
    late();
    assert.match(tv.nodes.get('status').textContent, /Katalog TubeHaus neodpovídá/);
    tv.press(13);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/tv/catalog?')).length, 2);
    tv.press(10009);
    assert.deepEqual(tv.redirects, ['play.html']);
});

test('an oversized TubeHaus catalogue reply does not replace the responsive screen', () => {
    const tv = screen();
    tv.respond({result: {files: [{label: 'x'.repeat(160000), filetype: 'file'}]}});
    assert.match(tv.nodes.get('status').textContent, /Katalog TubeHaus neodpovídá/);
    tv.press(403);
    assert.equal(tv.body.className, 'tube-video');
    tv.press(48);
    assert.deepEqual(tv.redirects, ['index.html']);
});

test('an oversized catalogue response is cancelled while downloading and ignores late completion', () => {
    const tv=screen(), request=tv.requests[0], late=request.x.onload;
    request.x.status=200;
    request.x.responseText='x'.repeat(160001);
    request.x.onprogress({loaded:160001});
    assert.equal(request.x.aborted,true);
    assert.match(tv.nodes.get('status').textContent,/Katalog TubeHaus neodpovídá/);
    late();
    tv.press(403);
    assert.equal(tv.body.className,'tube-video');
    tv.press(48);
    assert.deepEqual(tv.redirects,['index.html']);
});

test('multibyte text is not rejected just because its byte count exceeds the character limit', () => {
    const tv=screen(), request=tv.requests[0];
    const response={result:{files:[{label:'Český název',filetype:'directory',file:'tizen://dir/tube/music/likes'}]},
        padding:'ě'.repeat(81000)};
    request.x.status=200;
    request.x.responseText=JSON.stringify(response);
    request.x.onprogress({loaded:Buffer.byteLength(request.x.responseText,'utf8')});
    assert.notEqual(request.x.aborted,true);
    request.x.onload();
    assert.equal(tv.nodes.get('rows').children[0].children[1].textContent,'Český název');
});

test('catalogue still loads if the TV cannot expose responseText during progress', () => {
    const tv=screen(), request=tv.requests[0];
    Object.defineProperty(request.x,'responseText',{configurable:true,get(){throw Error('not ready');}});
    request.x.status=200;
    assert.doesNotThrow(()=>request.x.onprogress({loaded:160001}));
    assert.notEqual(request.x.aborted,true);
    Object.defineProperty(request.x,'responseText',{configurable:true,writable:true,value:''});
    tv.respond({result:{files:[{label:'Hudba',filetype:'directory',file:'tizen://dir/tube/music/likes'}]}},request);
    assert.equal(tv.nodes.get('rows').children[0].children[1].textContent,'Hudba');
});

test('Info shows the full selected title and navigates without reloading the list', () => {
    const tv = screen();
    const longTitle = '<Dlouhý název> ' + 'videoklip '.repeat(20);
    tv.respond({result: {files: [
        {label: longTitle, artist: ['První interpret', 'Druhý interpret'], duration: 125, filetype: 'file',
         file: 'tizen://tube/music/likes/play/abcdefghi01'},
        {label: 'Složka', filetype: 'directory', file: 'tizen://dir/tube/music/likes'},
    ]}});
    tv.press(457);
    assert.equal(tv.nodes.get('itemDetail').style.display, 'block');
    assert.equal(tv.nodes.get('detailTitle').textContent, longTitle);
    assert.equal(tv.nodes.get('detailMeta').textContent, 'První interpret / Druhý interpret · 2:05');
    assert.equal(tv.nodes.get('detailPosition').textContent, '1 / 2');
    tv.press(40);
    assert.equal(tv.nodes.get('detailTitle').textContent, 'Složka');
    assert.equal(tv.nodes.get('detailMeta').textContent, '');
    assert.equal(tv.nodes.get('detailPosition').textContent, '2 / 2');
    assert.equal(tv.requests.length, 1);
    tv.press(10009);
    assert.equal(tv.nodes.get('itemDetail').style.display, 'none');
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
    tv.press(457);
    tv.remote.onCmd({action: 'tube_search', query: 'Nové'});
    assert.equal(tv.nodes.get('itemDetail').style.display, 'none');
    tv.respond({result: {files: [{label: 'Výsledek', filetype: 'file'}]}});
    tv.press(457);
    tv.remote.onCmd({action: 'tube_play', kind: 'music', position: 0, items});
    assert.equal(tv.nodes.get('itemDetail').style.display, 'none');
});

test('video browsing previews only the settled selection and keeps a local fallback', () => {
    const tv = screen({launch: {cmd: {kind: 'video'}}});
    tv.respond({result: {files: [
        {label: 'První', filetype: 'file', file: 'tizen://tube/video/search/play/abcdefghi01?q=A'},
        {label: 'Druhý', filetype: 'file', file: 'tizen://tube/video/search/play/abcdefghi02?q=A', artist: ['Interpret']},
        {label: 'Bez obrázku', filetype: 'directory', file: 'tizen://dir/tube/video/feed'},
    ]}});
    const slot = tv.nodes.get('browseImage');
    assert.equal(slot.children.length, 0);
    tv.press(40);
    assert.equal(tv.nodes.get('browseTitle').textContent, 'Druhý');
    assert.equal(tv.nodes.get('browseMeta').textContent, 'Interpret');
    tv.flush(180);
    assert.equal(slot.children.length, 1);
    assert.equal(slot.children[0].src, 'https://i.ytimg.com/vi/abcdefghi02/mqdefault.jpg');
    tv.press(40);
    tv.flush(180);
    assert.equal(slot.children.length, 0);
    assert.equal(tv.nodes.get('browseTitle').textContent, 'Bez obrázku');
});

test('starting playback cancels a pending browser thumbnail and restores it after Stop', () => {
    const tv = screen({launch: {cmd: {kind: 'video'}}});
    tv.respond({result: {files: [{label: 'Klip', filetype: 'file',
        file: 'tizen://tube/video/search/play/abcdefghi01?q=A'}]}});
    const image = tv.nodes.get('browseImage');
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    const stream = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/abcdefghi01'));
    tv.flush(180);
    assert.equal(image.children.length, 0, 'hidden browsing must not start an image download during playback startup');
    tv.respond({formatStreams: [progressive]}, stream);
    tv.press(413);
    tv.flush(180);
    assert.equal(image.children[0].src, 'https://i.ytimg.com/vi/abcdefghi01/mqdefault.jpg');
});

test('moving to another TubeHaus clip releases the old thumbnail before the next one starts', () => {
    const tv = screen({launch: {cmd: {kind: 'video'}}});
    tv.respond({result: {files: [
        {label: 'První', filetype: 'file', file: 'tizen://tube/video/feed/play/abcdefghi01'},
        {label: 'Druhý', filetype: 'file', file: 'tizen://tube/video/feed/play/abcdefghi02'},
    ]}});
    tv.flush(180);
    const slot = tv.nodes.get('browseImage'), old = slot.children[0], late = old.onload;
    tv.press(40);
    assert.equal(old.src, undefined, 'release the superseded image without waiting for the debounce');
    late();
    assert.equal(old.style.display, 'none');
    tv.flush(180);
    assert.equal(slot.children[0].src, 'https://i.ytimg.com/vi/abcdefghi02/mqdefault.jpg');
});

test('TubeHaus pauses browser artwork when the page or list is hidden and resumes on return', () => {
    for (const [hide, restore] of [[tv => tv.hide(), tv => tv.foreground()],
        [tv => tv.pageHide(), tv => tv.pageShow()],
        [tv => tv.press(404), tv => tv.press(10009)],
        [tv => tv.press(406), tv => tv.press(10009)]]) {
        for (const started of [false, true]) {
            const tv = screen({launch: {cmd: {kind: 'video'}}});
            tv.respond({result: {files: [{label: 'Klip', filetype: 'file',
                file: 'tizen://tube/video/feed/play/abcdefghi01'}]}});
            if (started) tv.flush(180);
            const slot = tv.nodes.get('browseImage'), old = slot.children[0];
            hide(tv);
            tv.flush(180);
            if (started) assert.equal(old.src, undefined, 'release the pending image when hidden');
            assert.ok(!slot.children.some(image => image.src), 'a hidden list must not download artwork');
            restore(tv);
            tv.flush(180);
            assert.equal(slot.children[0].src, 'https://i.ytimg.com/vi/abcdefghi01/mqdefault.jpg');
        }
    }
});

test('TubeHaus loads artwork for the detail only and restores the selected list image on Back', () => {
    const tv = screen({launch: {cmd: {kind: 'video'}}});
    tv.respond({result: {files: [
        {label: 'První', filetype: 'file', file: 'tizen://tube/video/feed/play/abcdefghi01'},
        {label: 'Druhý', filetype: 'file', file: 'tizen://tube/video/feed/play/abcdefghi02'},
    ]}});
    tv.flush(180);
    const browse = tv.nodes.get('browseImage'), old = browse.children[0];
    tv.press(457);
    assert.equal(old.src, undefined);
    const detail = tv.nodes.get('detailArtImage');
    assert.equal(detail.children[0].src, 'https://i.ytimg.com/vi/abcdefghi01/mqdefault.jpg');
    tv.press(40);
    tv.flush(180);
    assert.ok(!browse.children.some(image => image.src), 'do not download a second image behind the detail');
    const pending = detail.children[0];
    assert.equal(pending.src, 'https://i.ytimg.com/vi/abcdefghi02/mqdefault.jpg');
    tv.press(10009);
    assert.equal(pending.src, undefined, 'closing detail releases the unfinished thumbnail');
    tv.flush(180);
    assert.equal(browse.children[0].src, 'https://i.ytimg.com/vi/abcdefghi02/mqdefault.jpg');
});

test('TubeHaus loads only the requested detail artwork and keeps a local fallback for missing art', () => {
    const tv = screen({launch: {cmd: {kind: 'video'}}});
    tv.respond({result: {files: [
        {label: 'Klip', filetype: 'file', file: 'tizen://tube/video/search/play/abcdefghi01?q=A%26B'},
        {label: 'Opakování', filetype: 'file', file: 'tizen://tube/video/playlist/mix/play/abcdefghi01/2'},
        {label: 'Složka', filetype: 'directory', file: 'tizen://dir/tube/video/playlist/mix'},
        {label: 'Bez náhledu', filetype: 'file', file: 'https://images.invalid/video/play/abcdefghi02'},
    ]}});
    assert.equal(tv.nodes.has('detailArtImage'), false);
    tv.press(457);
    const slot = tv.nodes.get('detailArtImage');
    const image = slot.children[0];
    assert.equal(image.src, 'https://i.ytimg.com/vi/abcdefghi01/mqdefault.jpg');
    assert.equal(image.style.display, 'none', 'fallback remains visible while the image has not loaded');
    assert.equal(tv.nodes.get('detailArtLabel').textContent, 'VIDEO');
    image.onload();
    assert.equal(image.style.display, 'block');
    tv.press(40);
    assert.deepEqual(slot.children, [image], 'a duplicate clip keeps the already loaded image');
    tv.press(40);
    assert.equal(slot.children.length, 0);
    assert.equal(tv.nodes.get('detailArtLabel').textContent, 'SLOŽKA');
    tv.press(40);
    assert.equal(slot.children.length, 0, 'the server file field cannot load an arbitrary image URL');
    assert.equal(tv.nodes.get('detailArtLabel').textContent, 'VIDEO');
});

test('TubeHaus retries a failed or stalled thumbnail only after the retry interval', () => {
    for (const failure of ['error', 'timeout']) {
        const tv = screen({launch: {cmd: {kind: 'video'}}});
        const clip = {label: 'Klip', filetype: 'file', file: 'tizen://tube/video/search/play/abcdefghi01?q=A'};
        tv.respond({result: {files: [clip, {...clip, label: 'Opakování'}]}});
        tv.press(457);
        const slot = tv.nodes.get('detailArtImage'), old = slot.children[0], late = old.onload;
        if (failure === 'error') old.onerror?.();
        else tv.flush(7000);
        tv.press(40);
        assert.equal(slot.children[0], old, 'do not retry on every navigation');
        tv.advance(30000);
        tv.press(38);
        const current = slot.children[0];
        assert.notEqual(current, old, 'the same selected clip can recover after a network outage');
        assert.equal(current.src, 'https://i.ytimg.com/vi/abcdefghi01/mqdefault.jpg');
        assert.equal(current.style.display, 'none');
        late();
        assert.equal(current.style.display, 'none', 'an old request cannot reveal the replacement');
        current.onload();
        tv.flush(7000);
        tv.press(40);
        assert.equal(slot.children[0], current, 'successful artwork remains cached');
        assert.equal(current.style.display, 'block');
    }
});

test('TubeHaus loads folder and generated mix artwork on detail without trusting image URLs', () => {
    const tv = screen();
    tv.respond({result: {files: [
        {label: 'Mix', filetype: 'directory', file: 'tizen://dir/tube/music/mix/RDexample', coverId: 'abcdefghi01'},
        {label: 'Skladba', filetype: 'file', file: 'tizen://tube/music/mix/RDexample/play/abcdefghi02'},
        {label: 'Neznámý obal', filetype: 'directory', file: 'tizen://dir/tube/music/playlist/other',
            coverId: 'https://images.invalid/picture.png'},
    ]}});
    assert.equal(tv.nodes.has('detailArtImage'), false);
    tv.press(457);
    const slot = tv.nodes.get('detailArtImage');
    assert.equal(slot.children[0].src, 'https://i.ytimg.com/vi/abcdefghi01/mqdefault.jpg');
    tv.press(40);
    assert.equal(slot.children[0].src, 'https://i.ytimg.com/vi/abcdefghi02/mqdefault.jpg');
    tv.press(40);
    assert.equal(slot.children.length, 0);
});

test('Stop cancels a pending TubeHaus item even when its detail is open', () => {
    for (const origin of ['yatse', 'remote']) {
        const tv = screen();
        tv.respond({result: {files: [
            {label: 'Skladba', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi01'},
        ]}});
        tv.press(13);
        const request = tv.requests.at(-1);
        const ticket = request.body.params.tizenOpenTicket;
        tv.press(457);
        assert.equal(tv.nodes.get('itemDetail').style.display, 'block');
        if (origin === 'yatse') tv.remote.onCmd({action: 'key', code: 413});
        else tv.press(413);
        assert.equal(tv.nodes.get('itemDetail').style.display, 'none', origin);
        tv.remote.onCmd({action: 'tube_play', kind: 'music', position: 0, items, openTicket: ticket});
        assert.equal(tv.remote.getState().playing, false, origin);
        assert.equal(tv.requests.at(-1), request, origin);
    }
});

test('PLAY starts a highlighted playlist while OK opens the folder and Stop cancels an outstanding request', () => {
    const directory = 'tizen://dir/tube/music/mix/RDexample';
    const folder = {label: 'Mix', filetype: 'directory', file: directory};
    const browse = screen();
    browse.respond({result: {files: [folder]}});
    browse.press(13);
    assert.equal(browse.requests.at(-1).body.method, 'Files.GetDirectory');
    assert.equal(browse.requests.at(-1).body.params.directory, directory);

    const tv = screen();
    tv.respond({result: {files: [folder]}});
    tv.press(457);
    assert.equal(tv.nodes.get('detailPlayHint').style.display, 'inline');
    tv.press(415);
    const request = tv.requests.at(-1);
    assert.equal(request.body.method, 'Player.Open');
    assert.equal(request.body.params.item.file, directory);
    tv.press(415);
    assert.equal(tv.requests.at(-1), request);
    tv.press(413);
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0, openTicket: request.body.params.tizenOpenTicket});
    assert.equal(tv.played.length, 0);
    assert.equal(tv.requests.at(-1), request, 'a late command cannot resolve a stopped folder');
    tv.press(10252);
    const retry = tv.requests.at(-1);
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0, openTicket: retry.body.params.tizenOpenTicket});
    tv.respond({adaptiveFormats: [audio]});
    assert.match(tv.played[0], /audio\.ts/);

    const discovery = screen();
    discovery.respond({result: {files: [{...folder, file: 'tizen://dir/tube/music/discover'}]}});
    discovery.press(457);
    assert.equal(discovery.nodes.get('detailPlayHint').style.display, 'none');
    discovery.press(415);
    assert.equal(discovery.requests.at(-1).body.method, 'Files.GetDirectory');
});

test('Play opens a chart from either menu and chart tracks show artwork', () => {
    for (const [kind, chart] of [
        ['music', 'PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i'],
        ['video', 'PL4fGSI1pDJn6t3TXLGiiJdD-sZbrG3tG0'],
    ]) {
        const directory = 'tizen://dir/tube/' + kind + '/chart/' + chart;
        const tv = screen();
        tv.respond({result: {files: [{label: 'Chart', filetype: 'directory', file: directory}]}});
        tv.press(415);
        assert.equal(tv.requests.at(-1).body.method, 'Player.Open');
        assert.equal(tv.requests.at(-1).body.params.item.file, directory);

        const detail = screen();
        detail.respond({result: {files: [
            {label: 'Track', filetype: 'file', file: 'tizen://tube/' + kind + '/chart/' + chart + '/play/abcdefghi01'},
        ]}});
        detail.press(457);
        assert.match(detail.nodes.get('detailArtImage').children[0].src, /abcdefghi01/);
    }
});

test('repeated OK sends one request per pending TubeHaus item and permits retry after failure', () => {
    const tv = screen();
    tv.respond({result: {files: [
        {label: 'První', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi01'},
        {label: 'Druhý', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi02'},
    ]}});
    tv.press(13);
    const first = tv.requests.at(-1), late = first.x.onload;
    tv.press(13);
    assert.equal(tv.requests.length, 2);
    tv.press(40);
    tv.press(13);
    const second = tv.requests.at(-1);
    assert.equal(tv.requests.length, 3);
    assert.equal(second.body.params.item.file, 'tizen://tube/music/likes/play/abcdefghi02');
    assert.equal(first.x.aborted, true);
    first.x.status = 200;
    first.x.responseText = JSON.stringify({error: {code: -32100}});
    late();
    assert.equal(tv.nodes.get('status').textContent, 'Načítám přehrávání…');
    tv.respond({error: {code: -32100}}, second);
    assert.equal(tv.nodes.get('status').textContent, 'Položku nelze otevřít.');
    tv.press(13);
    assert.equal(tv.requests.length, 4);
    assert.equal(tv.requests.at(-1).body.params.item.file, second.body.params.item.file);
});

test('TubeHaus loading status follows the selected item and clears after failure', () => {
    const tv = screen();
    tv.respond({result: {files: [
        {label: 'One', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi01'},
        {label: 'Two', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi02'},
    ]}});
    const status = () => tv.nodes.get('status').textContent;
    assert.equal(status(), 'Seznamy TubeHaus');
    tv.press(13);
    const pending = tv.requests.at(-1);
    const ticket = pending.body.params.tizenOpenTicket;
    assert.equal(status(), 'Načítám přehrávání…');
    tv.press(40);
    assert.equal(status(), 'Seznamy TubeHaus');
    tv.press(38);
    assert.equal(status(), 'Načítám přehrávání…');
    tv.press(40);
    tv.respond({error: {code: -32100}}, pending);
    tv.press(38);
    assert.equal(status(), 'Seznamy TubeHaus');
    tv.remote.onCmd({action: 'tube_play', kind: 'music', position: 0, items, openTicket: ticket});
    assert.equal(tv.remote.getState().playing, false);
    tv.press(13);
    assert.notEqual(tv.requests.at(-1), pending);
    tv.respond({error: {code: -32100}}, tv.requests.at(-1));
    assert.equal(status(), 'Položku nelze otevřít.');
    tv.press(40);
    assert.equal(status(), 'Seznamy TubeHaus');
});

test('latest local selection wins over delayed server commands and Stop cancels pending selection', () => {
    const tv = screen();
    tv.respond({result: {files: [
        {label: 'One', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi01'},
        {label: 'Two', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi02'},
    ]}});
    tv.press(13);
    const first = tv.requests.at(-1);
    tv.press(40);
    tv.press(13);
    const second = tv.requests.at(-1);
    assert.notEqual(first.body.params.tizenOpenTicket, second.body.params.tizenOpenTicket);
    const cmd = {action: 'tube_play', kind: 'music', position: 0, items};
    tv.remote.onCmd({...cmd, position: 1, openTicket: second.body.params.tizenOpenTicket});
    const media = tv.requests.at(-1);
    assert.match(media.x.url, /abcdefghi02/);
    tv.remote.onCmd({...cmd, openTicket: first.body.params.tizenOpenTicket});
    assert.equal(tv.requests.at(-1), media);
    tv.respond({adaptiveFormats: [audio]}, media);
    assert.equal(tv.remote.getState().item.title, 'Two');
    tv.press(413);
    tv.press(13);
    const pending = tv.requests.at(-1);
    tv.press(413);
    tv.remote.onCmd({...cmd, position: 1, openTicket: pending.body.params.tizenOpenTicket});
    assert.equal(tv.remote.getState().playing, false);
});

test('an unanswered or unfulfilled TV play request expires and can be retried', () => {
    for (const acknowledged of [false, true]) {
        const tv = screen();
        tv.respond({result: {files: [{label: 'Mix', filetype: 'directory', file: 'tizen://dir/tube/music/mix/RDsample'}]}});
        tv.press(415);
        const first = tv.requests.at(-1);
        if (acknowledged) tv.respond({result: 'OK'}, first);
        tv.press(415);
        assert.equal(tv.requests.at(-1), first, 'the same pending request is not sent twice');
        tv.flush(acknowledged ? 15000 : 20000);
        assert.match(tv.nodes.get('status').textContent, /nepodařilo potvrdit/);
        if (!acknowledged) assert.equal(first.x.aborted, true);
        tv.press(415);
        const retry = tv.requests.at(-1);
        assert.notEqual(retry, first);
        tv.remote.onCmd({action: 'tube_play', kind: 'music', position: 0, items, openTicket: first.body.params.tizenOpenTicket});
        assert.equal(tv.requests.at(-1), retry, 'the old ticket cannot start playback');
        tv.remote.onCmd({action: 'tube_play', kind: 'music', position: 0, items, openTicket: retry.body.params.tizenOpenTicket});
        tv.respond({adaptiveFormats: [audio]});
        assert.match(tv.played[0], /audio\.ts/);
    }
});

test('TV plays tracks from the loaded page through its bridge when EPG is unreachable', () => {
    for (const kind of ['music', 'video']) {
        const tv = screen();
        if (kind === 'video') tv.press(403);
        const coll = 'tizen://tube/' + kind + '/playlist/fixture';
        tv.respond({result: {files: [
            {label: 'První', filetype: 'file', file: coll + '/play/abcdefghi01'},
            {label: 'Druhý', filetype: 'file', file: coll + '/play/abcdefghi02'},
            {label: 'Jiný seznam', filetype: 'file', file: coll + '-other/play/abcdefghi03'},
        ]}});
        tv.press(13);
        const pending = tv.requests.at(-1);
        pending.x.status = 0;
        pending.x.onerror();
        const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
        assert.match(media.x.url, /videos\/abcdefghi01\?/);
        const format = kind === 'music' ? {adaptiveFormats: [audio]} : {formatStreams: [progressive]};
        tv.respond(format, media);
        assert.equal(tv.remote.getState().item.title, 'První');
        tv.remote.onCmd({action: 'tube_play', kind, position: 1, items,
            openTicket: pending.body.params.tizenOpenTicket});
        assert.equal(tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')), media);
        tv.press(40);
        const next = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
        assert.match(next.x.url, /videos\/abcdefghi02\?/);
        tv.respond(format, next);
        assert.equal(tv.remote.getState().item.title, 'Druhý');
        tv.press(40);
        assert.equal(tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')), next);
    }
});

test('TV keeps the rest of a saved playlist after EPG drops during opening', () => {
    for (const kind of ['music', 'video']) {
        const tv = screen();
        if (kind === 'video') tv.press(403);
        const list = kind + '/playlist/saved';
        const dir = 'tizen://dir/tube/' + list;
        const file = 'tizen://tube/' + list + '/play/abcdefghi01/1';
        tv.respond({result: {files: [{label: 'Playlist', file: dir, filetype: 'directory'}]}});
        tv.press(13);
        tv.respond({result: {files: [{label: 'Opakovaná položka', file, filetype: 'file'}]}});
        tv.press(13);
        const epg = tv.requests.at(-1);
        epg.x.status = 503;
        epg.x.onload();
        const bridge = tv.requests.at(-1);
        const queueUrl = new URL(bridge.x.url);
        assert.equal(queueUrl.pathname, '/fictional-code/tv/queue');
        assert.equal(queueUrl.searchParams.get('view'), 'tizen://dir/tube-bridge/' + list);
        assert.equal(queueUrl.searchParams.get('file'), file);
        const token = 'x'.repeat(24), queueSize = 51;
        const block = Array.from({length: 50}, (_, i) => ({id: String(i).padStart(11, '0'), title: 'Item ' + i}));
        block[49] = {...block[49], id: 'abcdefghi01', title: 'Opakovaná položka'};
        const response = {kind, items: block, queueId: token, position: 49, queueStart: 0, queueSize,
            queueBlockSize: 50, continuation: false};
        tv.remote.onCmd({action: 'tube_play', kind, items, position: 1, openTicket: epg.body.params.tizenOpenTicket});
        assert.equal(tv.requests.at(-1), bridge, 'a delayed EPG ticket cannot overwrite the fallback');
        tv.respond(response, bridge);
        const format = kind === 'music' ? {adaptiveFormats: [audio]} : {formatStreams: [progressive]};
        tv.respond(format);
        assert.equal(tv.remote.getState().item.title, 'Opakovaná položka');

        tv.complete();
        const next = tv.requests.at(-1);
        assert.match(next.x.url, /tv\/queue\?token=.*&position=50$/);
        tv.respond({...response, items: [items[1]], position: 0, queueStart: 50, continuation: true}, next);
        tv.respond(format);
        assert.equal(tv.remote.getState().position, 50);
        assert.equal(tv.remote.getState().item.title, 'Two');
    }
});

test('TV falls back to the open page if the paired account does not have the playlist', () => {
    for (const result of [409, 403, 'timeout', 'stop']) {
        const tv = screen();
        const dir = 'tizen://dir/tube/music/playlist/saved';
        const file = 'tizen://tube/music/playlist/saved/play/abcdefghi01';
        tv.respond({result: {files: [{label: 'Playlist', file: dir, filetype: 'directory'}]}});
        tv.press(13);
        tv.respond({result: {files: [{label: 'Položka', file, filetype: 'file'}]}});
        tv.press(13);
        const epg = tv.requests.at(-1);
        tv.flush(20000);
        assert.equal(epg.x.aborted, true);
        const bridge = tv.requests.at(-1);
        assert.match(bridge.x.url, /tv\/queue\?/);
        if (result === 'stop') {
            const late = bridge.x.onload;
            tv.press(413);
            assert.equal(bridge.x.aborted, true);
            bridge.x.status = 409;
            late();
        } else if (result === 'timeout') {
            tv.flush(5500);
            assert.equal(bridge.x.aborted, true);
        } else {
            bridge.x.status = result;
            bridge.x.onload();
        }
        const metadata = tv.requests.find(r => r.x.url.includes('/api/v1/videos/'));
        if (result === 409 || result === 'timeout') {
            tv.respond({adaptiveFormats: [audio]}, metadata);
            assert.equal(tv.remote.getState().item.title, 'Položka');
        } else {
            assert.equal(metadata, undefined);
            if (result === 403) assert.match(tv.nodes.get('status').textContent, /Most TV odmítl/);
        }
    }
});

test('TV restores a recently loaded page when reloading its catalogue fails', () => {
    const tv = screen();
    tv.respond({result: {files: [{label: 'První', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi01'}]}});
    tv.press(403);
    tv.respond({result: {files: []}});
    tv.advance(31000); // The normal 30-second view reuse window has expired.
    tv.press(403);
    const reload = tv.requests.at(-1);
    assert.equal(reload.body.params.directory, 'tizen://dir/tube/music');
    reload.x.status = 0;
    reload.x.onerror();
    assert.match(tv.nodes.get('status').textContent, /poslední načtený seznam/i);
    assert.equal(tv.nodes.get('listPosition').textContent, '1 / 1');
});

test('TV uses its playback fallback if the EPG request never completes', () => {
    const tv = screen();
    tv.respond({result: {files: [{label: 'První', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi01'}]}});
    tv.press(13);
    const pending = tv.requests.at(-1);
    tv.flush(20000);
    assert.equal(pending.x.aborted, true);
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    assert.match(media.x.url, /videos\/abcdefghi01\?/);
});

test('TV does not replace an explicit EPG refusal with local bridge playback', () => {
    const tv = screen();
    const dir = 'tizen://dir/tube/music/playlist/saved';
    tv.respond({result: {files: [{label: 'Playlist', file: dir, filetype: 'directory'}]}});
    tv.press(13);
    tv.respond({result: {files: [{label: 'První', filetype: 'file',
        file: 'tizen://tube/music/playlist/saved/play/abcdefghi01'}]}});
    tv.press(13);
    tv.respond({error: {code: -32602}});
    assert.match(tv.nodes.get('status').textContent, /nelze otevřít/i);
    assert.equal(tv.requests.some(r => r.x.url.includes('/tv/queue') || r.x.url.includes('/api/v1/videos/')), false);
});

test('an Android selection supersedes a pending local selection', () => {
    const tv = screen();
    tv.respond({result: {files: [{label: 'One', filetype: 'file',
        file: 'tizen://tube/music/likes/play/abcdefghi01'}]}});
    tv.press(13);
    const ticket = tv.requests.at(-1).body.params.tizenOpenTicket;
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[1].id}}]});
    const media = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
    tv.remote.onCmd({action: 'tube_play', kind: 'music', position: 0, items, openTicket: ticket});
    assert.equal(tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')), media);
    tv.respond({formatStreams: [progressive]}, media);
    assert.equal(tv.remote.getState().mediaType, 'video');
});

test('Back restores the selected folder and cancels its unfinished request', () => {
    const tv = screen();
    tv.respond({result: {files: [
        {label: 'První', filetype: 'directory', file: 'tizen://dir/tube/music/likes'},
        {label: 'Druhý', filetype: 'directory', file: 'tizen://dir/tube/music/recent'},
    ]}});
    tv.press(40);
    tv.press(13);
    const child = tv.requests.at(-1);
    assert.equal(child.body.params.directory, 'tizen://dir/tube/music/recent');
    tv.press(10009);
    assert.equal(child.x.onload, null);
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
    assert.equal(tv.nodes.get('rows').children[1].children[1].textContent, 'Druhý');
    assert.equal(tv.requests.length, 2);
});

test('Android video sent through the existing TubeHaus receiver opens without fetching a video list', () => {
    const tv = screen();
    tv.flush(80);
    const poll = tv.requests.at(-1);
    assert.match(poll.x.url, /\/cast\/wait\?since=-1&music=1&compact=1$/);
    tv.respond({seq: 7, cmds: [{cmd: {type: 'play', id: items[0].id, t: 18}}]}, poll);
    assert.equal(tv.requests.filter(r => r.x.url.endsWith('/jsonrpc')).length, 1);
    const loading = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    assert.match(media.x.url, /\/api\/v1\/videos\/abcdefghi01\?local=true&fast=1$/);
    tv.respond({}, loading);
    tv.respond({title: 'Phone clip', formatStreams: [progressive], lengthSeconds: '121'}, media);
    assert.equal(tv.played.length, 1);
    assert.deepEqual(tv.seeks, [18000]);
    assert.equal(tv.remote.getState().item.title, 'Phone clip');
    const firstReport = tv.requests.at(-1);
    assert.match(firstReport.x.url, /\/cast\/state$/);
    assert.equal(firstReport.body.v, items[0].id);
    assert.equal(firstReport.body.playing, true);
    tv.respond({}, firstReport);
    const seekCompleteReport = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.notEqual(seekCompleteReport, firstReport);
    tv.respond({}, seekCompleteReport);
    tv.flush(80);
    const next = tv.requests.at(-1);
    assert.match(next.x.url, /\/cast\/wait\?since=7&music=1&compact=1$/);
    tv.respond({seq: 8, cmds: [{cmd: {type: 'pause'}}]}, next);
    assert.equal(tv.requests.at(-1).body.playing, false);
    assert.equal(tv.remote.getState().paused, true);
});

test('TubeHaus keeps the latest readable clock when AVPlay returns an invalid sample', () => {
    for (const kind of ['music', 'video']) {
        const tv = screen();
        tv.remote.onCmd({action: 'tube_play', kind, items, position: 0});
        tv.respond({adaptiveFormats: [audio], formatStreams: [progressive], lengthSeconds: 100});
        tv.setPlayerTime(34000);
        assert.equal(tv.remote.getState().time, 34);
        tv.setPlayerTime(NaN);
        assert.equal(tv.remote.getState().time, 34);
        tv.setPlayerTime(0);
        assert.equal(tv.remote.getState().time, 0, 'a valid zero must still be reported');
        tv.setPlayerTime(46000);
        assert.equal(tv.remote.getState().time, 46);
        tv.setPlayerTime(NaN);
        tv.remote.onCmd({action: 'tube_step', delta: 1});
        tv.respond({adaptiveFormats: [audio], formatStreams: [progressive], lengthSeconds: 100});
        assert.equal(tv.remote.getState().time, 0, 'another item starts with a fresh clock');
    }
});

test('Android start position remains pending until AVPlay finishes seeking', () => {
    const tv = screen({deferSeek: true});
    tv.setPlayerTime(0);
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id, t: 18}}]});
    tv.respond({}, tv.requests.findLast(r => r.x.url.endsWith('/cast/state')));
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.respond({formatStreams: [progressive], lengthSeconds: 100}, media);

    assert.deepEqual(tv.seeks, [18000]);
    assert.equal(tv.remote.getState().time, 18);
    assert.equal(tv.requests.findLast(r => r.x.url.endsWith('/cast/state')).body.pos, 18000);
    assert.equal(tv.seekCallbacks.length, 1);
    tv.remote.onCmd({action: 'seek_sec', sec: 60});
    tv.flush(250);
    assert.deepEqual(tv.seeks, [18000]);
    assert.equal(tv.remote.getState().time, 60);
    tv.setPlayerTime(18000);
    tv.seekCallbacks.shift()();
    assert.deepEqual(tv.seeks, [18000]);
    tv.flush(0);
    assert.deepEqual(tv.seeks, [18000, 60000]);
    tv.setPlayerTime(60000);
    tv.seekCallbacks.shift()();
    assert.equal(tv.remote.getState().time, 60);
});

test('an Android seek received during AVPlay preparation overrides the initial video position', () => {
    const tv = screen({deferPrepare: true, deferSeek: true});
    const poll = () => tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id, t: 18}}]}, poll());
    tv.respond({formatStreams: [progressive], lengthSeconds: 100},
        tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')));
    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'seek', to: 60}}, {cmd: {type: 'seek', d: 7}},
        {cmd: {type: 'pause'}}]}, poll());

    tv.prepareCallbacks[0]();
    tv.flush(0);
    tv.flush(250);
    assert.deepEqual(tv.seeks, [67000]);
    assert.equal(tv.remote.getState().time, 67);
    assert.equal(tv.remote.getState().paused, true);
    assert.equal(tv.played.length, 1);
});

test('an Android seek received during preparation does not play a joined audio stream at the old position', () => {
    const tv = screen({deferPrepare: true});
    const poll = () => tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'music', queue: [items[0].id], index: 0, t: 18}}]}, poll());
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100},
        tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')));
    assert.match(tv.played[0], /audio\.ts\?start=18$/);
    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'seek', to: 67}}, {cmd: {type: 'pause'}}]}, poll());

    tv.prepareCallbacks[0]();
    tv.flush(0);
    assert.deepEqual(tv.playCalls, []);
    assert.match(tv.played[1], /audio\.ts\?start=67$/);
    tv.prepareCallbacks[1]();
    tv.flush(0);
    tv.flush(250);
    assert.deepEqual(tv.playCalls.map(call => call.url), [tv.played[1]]);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    assert.equal(tv.remote.getState().paused, true);
});

test('a paused Android start discards queued seeks when playback stops', () => {
    const tv = screen({deferSeek: true});
    tv.setPlayerTime(0);
    tv.flush(80);
    tv.respond({seq: 1, cmds: [
        {cmd: {type: 'play', id: items[0].id, t: 18}},
        {cmd: {type: 'pause'}},
    ]});
    tv.respond({formatStreams: [progressive], lengthSeconds: 100},
        tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')));
    assert.equal(tv.remote.getState().paused, true);
    assert.equal(tv.remote.getState().time, 18);
    tv.remote.onCmd({action: 'seek_sec', sec: 60});
    tv.flush(250);
    tv.press(413);
    tv.seekCallbacks.shift()();
    assert.deepEqual(tv.seeks, [18000]);
    assert.equal(tv.remote.getState().playing, false);
});

test('a timed-out Android poll is canceled and retried from its last acknowledged cursor', () => {
    for (const nativeTimeout of [false, true]) {
        const tv = screen();
        const polls = () => tv.requests.filter(r => r.x.url.includes('/cast/wait?'));
        tv.flush(80);
        tv.respond({seq: 12, cmds: []}, polls()[0]);
        tv.flush(80);
        const stalled = polls()[1];
        const late = stalled.x.onload;
        if (nativeTimeout) stalled.x.ontimeout();
        else tv.flush(36000);
        assert.equal(stalled.x.aborted, true);
        assert.equal(polls().length, 2);
        tv.flush(500);
        assert.equal(polls().length, 3);
        assert.match(polls()[2].x.url, /since=12&/);
        stalled.x.status = 200;
        stalled.x.responseText = JSON.stringify({seq: 99, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
        late();
        assert.equal(tv.requests.some(r => r.x.url.includes('/api/v1/videos/')), false);
        tv.respond({seq: 13, cmds: [{cmd: {type: 'play', id: items[1].id}}]}, polls()[2]);
        assert.ok(tv.requests.some(r => r.x.url.includes('/api/v1/videos/' + items[1].id)));
    }
});

test('leaving TubeHaus cancels the Android deadline and does not schedule another poll', () => {
    const tv = screen({launch: {from: 'play'}});
    const polls = () => tv.requests.filter(r => r.x.url.includes('/cast/wait?'));
    tv.flush(80);
    const active = polls()[0];
    tv.press(48);
    assert.equal(active.x.aborted, true);
    tv.flush(36000);
    tv.flush(500);
    assert.equal(polls().length, 1);
    assert.deepEqual(tv.redirects, ['play.html']);
});

test('a malformed receiver reply backs off without blocking catalog browsing or starting an invalid clip', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 'bad', cmds: []});
    tv.respond({result: {files: [{label: 'Oblíbené', file: 'tizen://dir/tube/music/fav', filetype: 'directory'}]}}, tv.requests[0]);
    tv.press(13);
    assert.equal(tv.requests.at(-1).body.params.directory, 'tizen://dir/tube/music/fav');
    tv.flush(5000);
    tv.respond({seq: 3, cmds: [{cmd: {type: 'music', queue: ['invalid'], index: 0}}]});
    assert.equal(tv.played.length, 0);
});

test('an oversized Android reply preserves playback and retries without acknowledging its sequence', () => {
    const stop = {cmd: {type: 'stop'}};
    const tv = readyAndroidVideo();
    const polls = () => tv.requests.filter(r => r.x.url.includes('/cast/wait?'));
    tv.flush(80);
    tv.respond({seq: 2, cmds: [stop], padding: 'x'.repeat(160000)}, polls().at(-1));
    assert.equal(tv.remote.getState().playing, true, 'an oversized reply must not stop the current clip');
    assert.equal(tv.nodes.get('castStatus').textContent, 'Telefon: příjem nedostupný');
    tv.flush(5000);
    assert.match(polls().at(-1).x.url, /since=1&music=1/);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'pause'}}]}, polls().at(-1));
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.remote.getState().paused, true);
});

test('an oversized Android response is stopped during download without acknowledging commands', () => {
    const tv=readyAndroidVideo();
    const polls=()=>tv.requests.filter(r=>r.x.url.includes('/cast/wait?'));
    tv.flush(80);
    const request=polls().at(-1), late=request.x.onload;
    request.x.status=200;
    request.x.responseText='x'.repeat(160001);
    request.x.onprogress({loaded:160001});
    assert.equal(request.x.aborted,true);
    assert.equal(tv.remote.getState().playing,true);
    late();
    tv.flush(5000);
    assert.match(polls().at(-1).x.url,/since=1&music=1/);
});

test('the Android receiver accepts a large command batch and the maximum music queue', () => {
    const tv = screen();
    const queue = Array.from({length: 500}, (_, i) => items[i % 2].id);
    const cmds = Array.from({length: 128}, () => ({cmd: {type: 'ignored'}}));
    cmds.push({cmd: {type: 'music', queue, index: 499}});
    tv.flush(80);
    tv.respond({seq: 1, cmds}, tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    const stream = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    assert.match(stream.x.url, /abcdefghi02/);
    tv.respond({adaptiveFormats: [audio]}, stream);
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.remote.getState().mediaType, 'audio');
});

test('an older bridge falls back to original Android polling without losing the cursor', () => {
    const tv = screen();
    const polls = () => tv.requests.filter(r => r.x.url.includes('/cast/wait?'));
    tv.flush(80);
    assert.match(polls().at(-1).x.url, /since=-1&music=1&compact=1$/);
    tv.respond({seq: 7, cmds: []}, polls().at(-1));
    tv.flush(80);
    const unsupported = polls().at(-1);
    unsupported.x.status = 404;
    unsupported.x.onload();
    tv.flush(80);
    assert.match(polls().at(-1).x.url, /since=7&music=1$/);
    tv.respond({seq: 8, cmds: [{cmd: {type: 'play', id: items[0].id}}]}, polls().at(-1));
    assert.ok(tv.requests.some(r => r.x.url.includes('/api/v1/videos/abcdefghi01')));
});

test('Android receiver retries compact polling after network recovery or an upgraded bridge', () => {
    const tv = screen();
    const polls = () => tv.requests.filter(r => r.x.url.includes('/cast/wait?'));
    const reject = () => { const req = polls().at(-1); req.x.status = 404; req.x.onload(); };
    tv.flush(80);
    tv.respond({seq: 9, cmds: []}, polls().at(-1));
    tv.flush(80);
    reject();
    tv.flush(80);
    const legacy = polls().at(-1);
    assert.match(legacy.x.url, /since=9&music=1$/);
    tv.reconnect();
    assert.equal(legacy.x.aborted, true);
    tv.flush(80);
    assert.match(polls().at(-1).x.url, /since=9&music=1&compact=1$/);
    reject();
    tv.flush(80);
    tv.respond({seq: 9, cmds: []}, polls().at(-1));
    tv.advance(59999);
    tv.flush(1000);
    assert.match(polls().at(-1).x.url, /since=9&music=1$/);
    tv.respond({seq: 9, cmds: []}, polls().at(-1));
    tv.advance(1);
    tv.flush(1000);
    assert.match(polls().at(-1).x.url, /since=9&music=1&compact=1$/);
    tv.respond({seq: 10, cmds: [{cmd: {type: 'play', id: items[1].id}}]}, polls().at(-1));
    assert.ok(tv.requests.some(r => r.x.url.includes('/api/v1/videos/abcdefghi02')));
});

test('Android receiver retries compact mode if the TV clock moves backwards', () => {
    const tv = screen();
    tv.flush(80);
    const first = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    first.x.status = 404;
    first.x.onload();
    tv.advance(-1);
    tv.flush(80);
    assert.match(tv.requests.findLast(r => r.x.url.includes('/cast/wait?')).x.url,
        /since=-1&music=1&compact=1$/);
});

test('Android receiver retries transient failures quickly with a bounded backoff and resets after recovery', () => {
    const tv = screen();
    const polls = () => tv.requests.filter(r => r.x.url.includes('/cast/wait?'));
    const error = () => {
        const poll = polls().at(-1);
        poll.x.status = 0;
        poll.x.onerror();
    };
    tv.flush(80);
    tv.respond({seq: 7, cmds: []}, polls().at(-1));
    tv.flush(80);
    error();
    tv.flush(499);
    assert.equal(polls().length, 2);
    tv.flush(500);
    assert.equal(polls().length, 3);
    assert.match(polls().at(-1).x.url, /since=7&music=1/);
    error();
    tv.flush(1499);
    assert.equal(polls().length, 3);
    tv.flush(1500);
    assert.equal(polls().length, 4);
    error();
    tv.flush(4999);
    assert.equal(polls().length, 4);
    tv.flush(5000);
    tv.respond({seq: 8, cmds: [{cmd: {type: 'play', id: items[0].id}}]}, polls().at(-1));
    assert.ok(tv.requests.some(r => r.x.url.includes('/api/v1/videos/abcdefghi01')));
    tv.flush(80);
    error();
    tv.flush(500);
    assert.match(polls().at(-1).x.url, /since=8&music=1/);
    assert.equal(polls().length, 7);
});

test('both TubeHaus modes report phone receiver readiness without replacing the catalog status', () => {
    const tv = screen({loadPage: true});
    const status = () => tv.nodes.get('castStatus').textContent;
    const latest = () => tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    assert.equal(status(), 'Telefon: ověřuji příjem');
    tv.respond({result: {files: [{label: 'Playlist', filetype: 'directory', file: 'tizen://dir/tube/music/likes'}]}});
    const catalogStatus = tv.nodes.get('status').textContent;

    tv.flush(80);
    tv.respond({seq: 3, cmds: []}, latest());
    assert.equal(status(), 'Telefon: příjem připraven');
    assert.equal(tv.nodes.get('status').textContent, catalogStatus);
    assert.equal(tv.nodes.get('castStatus').className, 'cast-ready');

    tv.press(403);
    assert.equal(tv.nodes.get('sectionName').textContent, 'TUBE|HAUS VIDEO');
    assert.equal(status(), 'Telefon: příjem připraven');
    tv.disconnect();
    assert.equal(status(), 'Telefon: obnovuji příjem');
    tv.reconnect();
    assert.equal(status(), 'Telefon: ověřuji příjem');
    tv.flush(80);
    latest().x.status = 403;
    latest().x.onload();
    assert.equal(status(), 'Telefon: přístup odmítnut');

    tv.flush(5000);
    tv.respond({seq: 1, cmds: []}, latest());
    assert.equal(status(), 'Telefon: obnovuji příjem', 'a reset sequence is not yet registered');
    tv.flush(80);
    assert.match(latest().x.url, /since=-1&/);
    tv.respond({seq: 1, cmds: []}, latest());
    assert.equal(status(), 'Telefon: příjem připraven');

    tv.press(404);
    tv.nodes.get('bridgeAddress').value = 'http://other-bridge.invalid:58081';
    tv.nodes.get('apply').click();
    assert.equal(status(), 'Telefon: ověřuji příjem', 'old bridge readiness does not survive pairing changes');

    const unpaired = screen({paired: false, loadPage: true});
    unpaired.flush(80);
    assert.equal(unpaired.nodes.get('castStatus').textContent, 'Telefon: nastav most');
    assert.equal(unpaired.requests.some(r => r.x.url.includes('/cast/wait?')), false);
});

test('Android receiver limits immediate empty polls without delaying completed long polls', () => {
    const tv = screen();
    const polls = () => tv.requests.filter(r => r.x.url.includes('/cast/wait?'));
    tv.flush(80);
    tv.respond({seq:1, cmds:[]}, polls().at(-1));
    tv.flush(80);
    tv.respond({seq:1, cmds:[]}, polls().at(-1));
    tv.flush(80);
    assert.equal(polls().length, 2);
    tv.flush(1000);
    assert.equal(polls().length, 3);
    tv.advance(1500);
    tv.respond({seq:1, cmds:[]}, polls().at(-1));
    tv.flush(80);
    assert.equal(polls().length, 4);
    tv.respond({seq:2, cmds:[{cmd:{type:'play', id:'abcdefghi01'}}]}, polls().at(-1));
    assert.ok(tv.requests.some(r => r.x.url.includes('/api/v1/videos/abcdefghi01')));
});

test('Android receiver immediately replaces a stuck poll when the TV network returns', () => {
    const tv = screen();
    const polls = () => tv.requests.filter(r => r.x.url.includes('/cast/wait?'));
    const media = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    tv.flush(80);
    tv.respond({seq: 76, cmds: []}, polls().at(-1));
    tv.flush(80);
    const stalled = polls().at(-1);
    const stale = stalled.x.onload;
    tv.reconnect();
    assert.equal(stalled.x.aborted, true);
    tv.flush(80);
    const current = polls().at(-1);
    assert.equal(polls().length, 3);
    assert.match(current.x.url, /since=76&/);
    stalled.x.status = 200;
    stalled.x.responseText = JSON.stringify({seq: 77, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    stale();
    assert.equal(media().length, 0);
    tv.respond({seq: 77, cmds: [{cmd: {type: 'play', id: items[1].id}}]}, current);
    assert.match(media()[0].x.url, /abcdefghi02/);

    tv.flush(80);
    const failed = polls().at(-1);
    failed.x.status = 503;
    failed.x.onload();
    tv.reconnect();
    tv.flush(80);
    assert.match(polls().at(-1).x.url, /since=77&/);
    tv.flush(500);
    assert.equal(polls().length, 5, 'network recovery cancels the old retry timer');

    tv.hide();
    tv.reconnect();
    tv.flush(80);
    assert.equal(polls().length, 5, 'a network event cannot reactivate the background receiver');
});

test('Android receiver ignores duplicate batches and re-registers on a restarted command sequence', () => {
    const tv = screen();
    const latest = () => tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    const next = (seq, cmds = [], delay = 80) => {
        tv.respond({seq, cmds: cmds.map(cmd => ({cmd}))}, latest());
        tv.flush(delay);
    };
    tv.flush(80);
    next(123, [{type: 'music', queue: items.map(row => row.id), index: 0}]);
    tv.respond({adaptiveFormats: [audio]}, tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')));
    assert.equal(tv.remote.getState().playing, true);

    next(123, [{type: 'stop'}], 1000);
    assert.match(latest().x.url, /since=123&/);
    assert.equal(tv.remote.getState().playing, true, 'the command for an acknowledged sequence must not replay');

    next(2, [{type: 'stop'}]);
    assert.equal(tv.remote.getState().playing, true, 'a reply from a lower sequence may only reset registration');
    assert.match(latest().x.url, /since=-1&/);
    next(2);
    assert.match(latest().x.url, /since=2&/);
    next(3, [{type: 'play', id: items[1].id}]);
    tv.respond({formatStreams: [progressive]}, tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/abcdefghi02')));
    assert.equal(tv.remote.getState().mediaType, 'video');
});

test('Android receiver suspends in the background and resumes from the last command', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'music', queue: items.map(row => row.id), index: 1, paused: true}}]});
    assert.match(tv.requests.at(-1).x.url, /\/videos\/abcdefghi02\?/);
    tv.respond({adaptiveFormats: [audio], formatStreams: [progressive]});
    assert.match(tv.played[0], /\/audio\.ts\?start=0$/);
    assert.equal(tv.remote.getState().paused, true);
    tv.flush(80);
    const poll = tv.requests.at(-1);
    tv.hide();
    assert.equal(poll.x.onload, null);
    assert.equal(tv.remote.getState().playing, false);
    const count = tv.requests.length;
    tv.flush(80);
    tv.flush(5000);
    assert.equal(tv.requests.length, count);

    tv.foreground();
    tv.flush(80);
    const resumed = tv.requests.at(-1);
    assert.match(resumed.x.url, /since=1&music=1/);
    assert.equal(tv.played.length, 1);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'music', queue: [items[0].id], index: 0}}]}, resumed);
    assert.match(tv.requests.at(-1).x.url, /\/videos\/abcdefghi01\?/);
    tv.respond({adaptiveFormats: [audio], title: 'One'});
    assert.equal(tv.remote.getState().item.title, 'One');
    assert.equal(tv.remote.getState().mediaType, 'audio');
});

test('one Android receiver reply resolves only the newest valid selection and keeps subsequent controls', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 12, cmds: [
        {cmd: {type: 'play', id: items[0].id}},
        {cmd: {type: 'music', queue: items.map(row => row.id), index: 0}},
        {cmd: {type: 'play', id: items[1].id}},
        {cmd: {type: 'music', queue: ['bad'], index: 0}},
        {cmd: {type: 'pause'}},
    ]});
    const streams = tv.requests.filter(req => req.x.url.includes('/api/v1/videos/'));
    assert.equal(streams.length, 1);
    assert.match(streams[0].x.url, /\/videos\/abcdefghi02\?/);
    tv.respond({formatStreams: [progressive]}, streams[0]);
    assert.equal(tv.remote.getState().paused, true);
    assert.equal(tv.remote.getState().mediaType, 'video');
});

test('a cached Android clip with seeks in the same reply opens only at the final position', () => {
    const tv = screen();
    const poll = () => tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    const play = {type: 'play', id: items[0].id, t: 4};
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: play}]}, poll());
    tv.respond({adaptiveFormats: [audio, separateVideo], lengthSeconds: 100});
    assert.match(tv.played[0], /stream\.ts\?start=4$/);

    tv.flush(80);
    tv.respond({seq: 2, cmds: [play, {type: 'seek', to: 25}, {type: 'seek', d: 7}, {type: 'pause'}]
        .map(cmd => ({cmd}))}, poll());
    tv.flush(250);
    assert.equal(tv.played.length, 2, 'the replay must not open a stream at the obsolete position first');
    assert.match(tv.played[1], /stream\.ts\?start=32$/);
    assert.equal(tv.remote.getState().paused, true);
});

test('Android music applies seeks and track changes in their original order before loading', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [
        {type: 'music', queue: items.map(row => row.id), index: 0},
        {type: 'seek', to: 43},
        {type: 'next'},
        {type: 'seek', d: 20},
    ].map(cmd => ({cmd}))}, tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    const streams = tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    assert.equal(streams.length, 1);
    assert.match(streams[0].x.url, /\/videos\/abcdefghi02\?/);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 110}, streams[0]);
    assert.match(tv.played[0], /audio\.ts\?start=20$/);
});

test('Android selection stopped in the same batch does not request its stream', () => {
    for (const selection of [{type: 'play', id: items[0].id},
                             {type: 'music', queue: items.map(item => item.id), index: 0}]) {
        const tv = screen();
        tv.flush(80);
        tv.respond({seq: 1, cmds: [
            {cmd: selection}, {cmd: {type: 'seek', to: 30}},
            {cmd: {type: 'stop'}}, {cmd: {type: 'pause'}},
        ]});
        assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 0);
        assert.equal(tv.played.length, 0);
        assert.equal(tv.remote.getState().playing, false);
        assert.deepEqual(tv.requests.findLast(r => r.x.url.endsWith('/cast/state')).body, {});
    }
});

test('Android immediate Stop cancels an earlier stream that is still loading', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    const previous = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    const delayed = previous.x.onload;
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[1].id}}, {cmd: {type: 'stop'}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    assert.equal(previous.x.aborted, true);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    previous.x.status = 200;
    previous.x.responseText = JSON.stringify({adaptiveFormats: [audio]});
    delayed();
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.played.length, 0);
});

test('Android selection immediately stopped also stops a playing Yatse track', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.remote.getState().playing, true);
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[1].id}}, {cmd: {type: 'stop'}}]}, poll);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.nodes.get('browser').style.display, 'block');
    assert.deepEqual(tv.requests.findLast(r => r.x.url.endsWith('/cast/state')).body, {});
});

test('Android immediate Stop supersedes an older pending cast report', () => {
    const tv = readyAndroidVideo();
    tv.press(39);
    const pending = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.respond({seq: 2, cmds: [{cmd: {type: 'play', id: items[1].id}}, {cmd: {type: 'stop'}}]}, poll);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    assert.equal(tv.remote.getState().playing, false);
    tv.respond({}, pending);
    assert.deepEqual(tv.requests.findLast(r => r.x.url.endsWith('/cast/state')).body, {});
});

test('Android selection after Stop still starts the latest video', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [
        {cmd: {type: 'play', id: items[0].id}},
        {cmd: {type: 'stop'}},
        {cmd: {type: 'play', id: items[1].id}},
    ]});
    const media = tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    assert.equal(media.length, 1);
    assert.match(media[0].x.url, /videos\/abcdefghi02\?/);
    tv.respond({formatStreams: [progressive]}, media[0]);
    assert.equal(tv.remote.getState().playing, true);
});

test('stopping a video from Android restores the open music folder and selection without reloading', () => {
    const tv = screen();
    tv.respond({result: {files: [
        {label: 'Oblíbené', file: 'tizen://dir/tube/music/likes', filetype: 'directory'},
    ]}});
    tv.press(13);
    tv.respond({result: {files: [
        {label: 'První skladba', filetype: 'file'},
        {label: 'Druhá skladba', filetype: 'file'},
    ]}});
    tv.press(40);
    tv.flush(80);
    tv.respond({seq: 4, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    tv.respond({formatStreams: [progressive]});
    assert.equal(tv.remote.getState().mediaType, 'video');

    tv.press(413);
    assert.equal(tv.nodes.get('browser').style.display, 'block');
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
    assert.equal(tv.nodes.get('rows').children[1].children[1].textContent, 'Druhá skladba');
    assert.equal(tv.nodes.get('rows').children[1].className, 'row active');
    assert.equal(tv.nodes.get('music').className, 'active');
    assert.equal(tv.requests.filter(req => req.body?.method === 'Files.GetDirectory').length, 2);
});

test('seeking while a clip is loading preserves the stream request and starts at the new position', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    const streamRequest = tv.requests.filter(req => req.x.url.includes('/api/v1/videos/'))[0];
    for (let i = 0; i < 3; i++) tv.press(39);
    tv.flush(250);
    assert.equal(tv.requests.filter(req => req.x.url.includes('/api/v1/videos/')).length, 1);
    tv.respond({formatStreams: [progressive]}, streamRequest);
    assert.deepEqual(tv.seeks, [45000]);
    assert.equal(tv.remote.getState().playing, true);
});

test('a seek finishing after Stop cannot reopen the playback HUD', () => {
    const tv = screen({deferSeek: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive]});
    tv.remote.onCmd({action: 'seek_sec', sec: 32});
    tv.flush(250);
    assert.deepEqual(tv.seeks, [32000]);
    tv.press(413);
    tv.seekCallbacks[0]();
    assert.equal(tv.nodes.get('hud').style.display, 'none');
    assert.equal(tv.nodes.get('browser').style.display, 'block');
    assert.equal(tv.remote.getState().playing, false);
});

test('playback panel keeps the clip title visible while loading and reopens on Info', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 1});
    assert.equal(tv.nodes.get('now').textContent, 'Two');
    assert.equal(tv.nodes.get('hudStatus').textContent, 'Videoklip · Načítám stream');
    assert.equal(tv.nodes.get('hudPosition').textContent, '2 / 2');
    const artwork = tv.nodes.get('cover').children[0];
    assert.equal(artwork.src, 'https://i.ytimg.com/vi/abcdefghi02/mqdefault.jpg');
    tv.respond({formatStreams: [progressive], lengthSeconds: '5400'});
    assert.equal(artwork.style.display, 'none', 'unloaded artwork does not delay playback');
    assert.equal(tv.nodes.get('time').textContent, '0:30 / 1:30:00');
    tv.flush(5000);
    assert.equal(tv.nodes.get('hud').style.display, 'none');
    tv.press(457);
    assert.equal(tv.nodes.get('hud').style.display, 'block');
    tv.press(13);
    tv.flush(5000);
    assert.equal(tv.nodes.get('hud').style.display, 'block');
    assert.equal(tv.nodes.get('hudStatus').textContent, 'Videoklip · Pozastaveno');
});

test('Samsung track keys move through music and video queues without repeating held presses', () => {
    for (const kind of ['music', 'video']) {
        const codes = {MediaTrackNext: 301, MediaTrackPrevious: 302};
        const registered = [];
        const tv = screen({getKey: name => ({code: codes[name]}), registerKey: name => registered.push(name)});
        tv.flush(40);
        assert.ok(registered.includes('MediaTrackNext'));
        assert.ok(registered.includes('MediaTrackPrevious'));
        const formats = kind === 'music' ? {adaptiveFormats: [audio]} : {formatStreams: [progressive]};
        tv.remote.onCmd({action: 'tube_play', kind, items, position: 0});
        tv.respond({...formats, lengthSeconds: 100});
        tv.press(19);
        tv.press(codes.MediaTrackNext);
        tv.respond({...formats, lengthSeconds: 100});
        assert.equal(tv.remote.getState().item.title, 'Two');
        assert.equal(tv.remote.getState().paused, true);
        tv.press(codes.MediaTrackPrevious, true);
        assert.equal(tv.remote.getState().item.title, 'Two');
        tv.press(codes.MediaTrackPrevious);
        assert.equal(tv.remote.getState().item.title, 'One');
        assert.equal(tv.remote.getState().paused, true);
        tv.press(413);
        tv.press(codes.MediaTrackNext);
        assert.equal(tv.remote.getState().playing, false);
    }
});

test('unsupported or conflicting Samsung track keys leave arrow navigation and seeking intact', () => {
    for (const previousCode of [302, 412]) {
        const tv = screen({
            getKey: name => name === 'MediaTrackNext' ? null : {code: previousCode},
            registerKey: name => { if (name === 'MediaTrackPrevious' && previousCode === 302) throw Error('unsupported key'); },
        });
        tv.flush(40);
        tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 1});
        tv.respond({formatStreams: [progressive], lengthSeconds: 100});
        tv.press(302);
        tv.press(412);
        tv.flush(250);
        assert.deepEqual(tv.seeks, [15000]);
        assert.equal(tv.remote.getState().item.title, 'Two');
        tv.press(38);
        tv.respond({formatStreams: [progressive], lengthSeconds: 100});
        assert.equal(tv.remote.getState().item.title, 'One');
    }
});

test('recent music streams survive a track change and expire after 90 seconds', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 180});
    tv.remote.onCmd({action: 'tube_step', delta: -1});
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 2);
    assert.equal(tv.remote.getState().item.title, 'One');
    tv.advance(90000);
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 3);
});

test('recent streams keep music and video formats separate and isolate failed tracks', () => {
    const tv = screen();
    const play = (kind, position) => tv.remote.onCmd({action: 'tube_play', kind, items, position});
    play('music', 0);
    tv.respond({adaptiveFormats: [audio]});
    play('video', 0);
    tv.respond({formatStreams: [progressive]});
    play('music', 1);
    const failed = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    failed.x.status = 500;
    failed.x.responseText = '{}';
    failed.x.onload();
    play('music', 0);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 3);
    assert.match(tv.played.at(-1), /\/audio\.ts\?start=0$/);
    play('video', 0);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 3);
    assert.match(tv.played.at(-1), /\/media\/c+$/);
});

test('recent stream cache is bounded and evicts the least recently used entry', () => {
    const tv = screen();
    const queue = Array.from({length: 9}, (_, i) => ({id: 'abcdefgh' + String(i).padStart(3, '0'), title: String(i)}));
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items: queue, position: 0});
    tv.respond({adaptiveFormats: [audio]});
    for (let i = 1; i < 8; i++) {
        tv.remote.onCmd({action: 'tube_step', delta: 1});
        tv.respond({adaptiveFormats: [audio]});
    }
    tv.remote.onCmd({action: 'tube_step', position: 0});
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 8);
    tv.remote.onCmd({action: 'tube_step', position: 8});
    tv.respond({adaptiveFormats: [audio]});
    tv.remote.onCmd({action: 'tube_step', position: 0});
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 9);
    tv.remote.onCmd({action: 'tube_step', position: 1});
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 10);
});

test('a cached stream that fails to open is refreshed before playback', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    tv.respond({adaptiveFormats: [audio]});
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    tv.respond({adaptiveFormats: [audio]});
    tv.failNextPreparation();
    tv.remote.onCmd({action: 'tube_step', delta: -1});
    tv.flush(0);
    const refreshed = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    assert.match(refreshed.x.url, /videos\/abcdefghi01\?/);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 3);
    tv.respond({adaptiveFormats: [audio]}, refreshed);
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.remote.getState().item.title, 'One');
});

test('changing bridge clears all recent stream entries', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    tv.respond({adaptiveFormats: [audio]});
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    tv.respond({adaptiveFormats: [audio]});
    tv.press(413);
    tv.press(404);
    tv.nodes.get('bridgeAddress').value = 'http://different.invalid:58081';
    tv.nodes.get('apply').onclick();
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    assert.match(media.x.url, /different\.invalid/);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 3);
});

test('Android cast restores earlier clip metadata after another selection', () => {
    const tv = screen();
    const sendClip = (seq, id) => {
        tv.flush(80);
        tv.respond({seq, cmds: [{cmd: {type: 'play', id}}]},
            tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    };
    sendClip(1, items[0].id);
    tv.respond({title: 'First clip', author: 'First channel', formatStreams: [progressive]});
    sendClip(2, items[1].id);
    tv.respond({title: 'Second clip', author: 'Second channel', formatStreams: [progressive]});
    sendClip(3, items[0].id);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 2);
    assert.equal(tv.remote.getState().item.title, 'First clip');
    assert.deepEqual(Array.from(tv.remote.getState().item.artist), ['First channel']);
});

test('Android cast metadata and artwork survive replay from the stream cache', () => {
    const tv = screen();
    const sendClip = seq => {
        tv.flush(80);
        const poll = tv.requests.findLast(req => req.x.url.includes('/cast/wait?'));
        tv.respond({seq, cmds: [{cmd: {type: 'play', id: items[0].id}}]}, poll);
    };
    sendClip(1);
    tv.respond({title: 'Phone clip', author: 'Channel One', formatStreams: [progressive], lengthSeconds: '180'});
    const first = tv.remote.getState().item;
    assert.equal(first.thumb, 'https://i.ytimg.com/vi/abcdefghi01/mqdefault.jpg');
    assert.deepEqual(Array.from(first.artist), ['Channel One']);
    sendClip(2);
    const replay = tv.remote.getState().item;
    assert.deepEqual(replay, first);
    assert.equal(tv.nodes.get('now').textContent, 'Phone clip');
    assert.equal(tv.requests.filter(req => req.x.url.includes('/api/v1/videos/')).length, 1);
});

test('local TubeHaus playback replaces an ID-only title with stream metadata, including on cache replay', () => {
    for (const kind of ['music', 'video']) {
        const tv = screen({deferPrepare: true});
        const row = {id: items[0].id, title: items[0].id, artist: '', libraryId: 42};
        const play = {action: 'tube_play', kind, items: [row], position: 0};
        tv.remote.onCmd(play);
        const lookup = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
        const info = {title: 'Skutečný název', author: 'Interpret', lengthSeconds: 95,
            adaptiveFormats: [audio], formatStreams: [progressive]};
        tv.respond(info, lookup);
        const loading = tv.reports.at(-1).tubeLoadingItem;
        assert.equal(loading.title, 'Skutečný název');
        assert.deepEqual(Array.from(loading.artist), ['Interpret']);
        assert.equal(loading.duration, 95);
        assert.equal(loading.id, 42);
        tv.prepareCallbacks[0]();
        tv.flush(0);
        assert.equal(tv.remote.getState().item.title, 'Skutečný název');
        assert.equal(tv.nodes.get('now').textContent, 'Skutečný název');
        tv.remote.onCmd({...play, items: [{...row, title: '', artist: ''}]});
        const cached = tv.reports.at(-1).tubeLoadingItem;
        assert.equal(cached.title, 'Skutečný název');
        assert.deepEqual(Array.from(cached.artist), ['Interpret']);
        assert.equal(cached.duration, 95);
        assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    }
});

test('TubeHaus resolves the settled ID-only selection without changing named duplicates', () => {
    const tv = screen();
    const file = 'tizen://tube/music/playlist/mix/play/';
    tv.respond({result:{files:[
        {label:items[0].id, artist:[], filetype:'file', file:file + items[0].id},
        {label:'Vlastní název', artist:['Vlastní interpret'], filetype:'file', file:file + items[0].id + '/1'},
        {label:items[0].id, artist:[], filetype:'file', file:file + items[0].id + '/2'},
    ]}});
    assert.equal(tv.requests.some(r => r.x.url.includes('/tv/title?')), false);
    tv.flush(650);
    const request = tv.requests.findLast(r => r.x.url.includes('/tv/title?'));
    assert.ok(request);
    assert.match(request.x.url, /id=abcdefghi01$/);
    tv.respond({id:items[0].id, title:'Skutečný název'}, request);
    const slots = tv.nodes.get('rows').children;
    assert.equal(slots[0].children[1].textContent, 'Skutečný název');
    assert.equal(slots[1].children[1].textContent, 'Vlastní název');
    assert.equal(slots[1].children[2].textContent, 'Vlastní interpret');
    assert.equal(slots[2].children[1].textContent, 'Skutečný název');
    assert.equal(tv.nodes.get('browseTitle').textContent, 'Skutečný název');
    assert.equal(tv.requests.some(r => r.x.url.includes('/api/v1/videos/')), false);
});

test('TubeHaus cancels title lookup on navigation or playback and ignores late replies', () => {
    const tv = screen();
    const file = 'tizen://tube/music/playlist/mix/play/';
    tv.respond({result:{files:items.slice(0, 2).map(row =>
        ({label:row.id, artist:[], filetype:'file', file:file + row.id}))}});
    tv.flush(650);
    const first = tv.requests.findLast(r => r.x.url.includes('/tv/title?'));
    const late = first.x.onload;
    tv.press(40);
    assert.equal(first.x.aborted, true);
    first.x.status = 200;
    first.x.responseText = JSON.stringify({id:items[0].id, title:'Opožděná odpověď'});
    late();
    assert.equal(tv.nodes.get('browseTitle').textContent, items[1].id);
    tv.flush(650);
    const second = tv.requests.findLast(r => r.x.url.includes('/tv/title?'));
    assert.match(second.x.url, /id=abcdefghi02$/);
    tv.remote.onCmd({action:'tube_play', kind:'music', items:[items[1]], position:0});
    assert.equal(second.x.aborted, true);
    assert.ok(tv.requests.some(r => r.x.url.includes('/api/v1/videos/abcdefghi02')));
});

test('an older TubeHaus bridge that lacks title lookup remains usable without repeated requests', () => {
    const tv = screen();
    const file = 'tizen://tube/music/playlist/mix/play/';
    tv.respond({result:{files:items.slice(0, 2).map(row =>
        ({label:row.id, artist:[], filetype:'file', file:file + row.id}))}});
    tv.flush(650);
    const first = tv.requests.findLast(r => r.x.url.includes('/tv/title?'));
    first.x.status = 404;
    first.x.responseText = '';
    first.x.onload();
    tv.press(40);
    tv.flush(650);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/tv/title?')).length, 1);
    tv.remote.onCmd({action:'tube_play', kind:'music', items:[items[1]], position:0});
    assert.ok(tv.requests.some(r => r.x.url.includes('/api/v1/videos/abcdefghi02')));
});

test('Android duplicate songs show known metadata at every occurrence in the Yatse queue', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'music',
        queue: [items[0].id, items[1].id, items[0].id], index: 0}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    const stream = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/abcdefghi01?'));
    tv.respond({title: 'Skutečná skladba', author: 'Interpret', lengthSeconds: 100, adaptiveFormats: [audio]}, stream);
    const block = tv.remote.getState().tubeQueueBlock.rows;
    assert.deepEqual(Array.from(block, row => [row[0], row[1], row[2]]), [
        [items[0].id, 'Skutečná skladba', 'Interpret'], [items[1].id, '', ''],
        [items[0].id, 'Skutečná skladba', 'Interpret'],
    ]);
    assert.equal(tv.remote.getState().position, 0);
});

test('repeated local entries keep custom names and get metadata only when missing', () => {
    const tv = screen();
    const rows = [
        {id: items[0].id, title: items[0].id, artist: ''},
        {id: items[0].id, title: 'Vlastní název', artist: 'Vlastní interpret'},
        {id: items[0].id, title: '', artist: ''},
    ];
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items: rows, position: 0});
    tv.respond({title: 'Název serveru', author: 'Interpret serveru', lengthSeconds: 100, adaptiveFormats: [audio]},
        tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/abcdefghi01?')));
    const block = tv.remote.getState().tubeQueueBlock.rows;
    assert.deepEqual(Array.from(block, row => [row[1], row[2]]), [
        ['Název serveru', 'Interpret serveru'], ['Vlastní název', 'Vlastní interpret'],
        ['Název serveru', 'Interpret serveru'],
    ]);
});

test('local TubeHaus metadata preserves a named playlist title and artist', () => {
    for (const artist of ['Vlastní interpret', '']) {
        const tv = screen();
        const row = {id: items[0].id, title: 'Název z playlistu', artist, libraryId: 42};
        tv.remote.onCmd({action: 'tube_play', kind: 'music', items: [row], position: 0});
        tv.respond({title: 'Název na serveru', author: 'Jiný interpret', adaptiveFormats: [audio]});
        const state = tv.remote.getState().item;
        assert.equal(state.title, 'Název z playlistu');
        assert.deepEqual(Array.from(state.artist), [artist || 'Jiný interpret']);
        assert.equal(state.id, 42);
    }
});

test('a TubeHaus catalog shortcut switches modes only while browsing and does not reset the same view', () => {
    const tv = screen();
    const directories = () => tv.requests.filter(req => req.body?.method === 'Files.GetDirectory');
    const video = {action: 'nav', target: 'tube', kind: 'video'};
    tv.remote.onCmd(video);
    assert.equal(directories().at(-1).body.params.directory, 'tizen://dir/tube/video');
    const count = directories().length;
    tv.remote.onCmd(video);
    assert.equal(directories().length, count);
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive], lengthSeconds: 100},
        tv.requests.findLast(req => req.x.url.includes('/api/v1/videos/')));
    tv.remote.onCmd({...video, kind: 'music'});
    assert.equal(tv.remote.getState().playing, true);
    assert.equal(tv.remote.getState().mediaType, 'video');
    assert.equal(directories().length, count);
});

test('TubeHaus suspends phone polling on pagehide and resumes at the acknowledged cursor', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq:10, cmds:[]}, tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    tv.flush(80);
    const old = tv.requests.findLast(r => r.x.url.includes('/cast/wait?')), late = old.x.onload;
    tv.pageHide();
    assert.equal(old.x.aborted, true);
    old.x.status = 200;
    old.x.responseText = JSON.stringify({seq:11, cmds:[{cmd:{type:'play', id:items[0].id}}]});
    late();
    tv.reconnect();
    tv.flush(80);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/cast/wait?')).length, 2);
    assert.equal(tv.requests.some(r => r.x.url.includes('/api/v1/videos/')), false);
    tv.pageShow();
    tv.flush(80);
    const resumed = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    assert.match(resumed.x.url, /since=10/);
    tv.respond({seq:11, cmds:[{cmd:{type:'play', id:items[0].id}}]}, resumed);
    assert.ok(tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/' + items[0].id)));
});

test('TubeHaus restarts a stale Android poll after silent standby and receives a new clip once', () => {
    const tv = screen();
    const polls = () => tv.requests.filter(req => req.x.url.includes('/cast/wait?'));
    tv.flush(80);
    tv.respond({seq: 10, cmds: []}, polls().at(-1));
    tv.flush(80);
    const old = polls().at(-1), late = old.x.onload;
    tv.advance(4000);
    tv.flush(4000);
    assert.equal(polls().length, 2);

    tv.advance(60000);
    tv.flush(4000);
    assert.equal(old.x.aborted, true);
    tv.flush(80);
    const current = polls().at(-1);
    assert.match(current.x.url, /since=10&music=1/);
    old.x.status = 200;
    old.x.responseText = JSON.stringify({seq: 11, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    late();
    tv.respond({seq: 11, cmds: [{cmd: {type: 'play', id: items[1].id}}]}, current);
    const streams = tv.requests.filter(req => req.x.url.includes('/api/v1/videos/'));
    assert.equal(streams.length, 1);
    assert.match(streams[0].x.url, new RegExp(items[1].id));
    tv.respond({formatStreams: [progressive]}, streams[0]);
    assert.equal(tv.remote.getState().mediaType, 'video');
});

test('TubeHaus stops active playback on pagehide even without a visibility event', () => {
    const tv = screen();
    tv.remote.onCmd({action:'tube_play', kind:'video', items:[items[0]], position:0});
    tv.respond({formatStreams:[progressive]}, tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')));
    assert.equal(tv.remote.getState().playing, true);
    tv.pageHide();
    assert.equal(tv.remote.getState().playing, false);
});

test('TubeHaus launch waits for a visible page before starting an Android or Yatse selection', () => {
    for (const origin of ['android', 'yatse']) {
        const launch = origin === 'android' ? {cast: {seq: 7, at: Date.now(),
            events: [{cmd: {type: 'play', id: items[0].id}}]}} :
            {cmd: {action: 'tube_play', kind: 'video', items: [items[0]], position: 0}};
        const tv = screen({hidden: true, launch});
        const streams = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
        assert.equal(streams().length, 0);
        tv.pageHide();
        tv.foreground();
        assert.equal(streams().length, 0, 'pageshow must also have occurred');
        tv.pageShow();
        assert.equal(streams().length, 1);
        tv.foreground();
        tv.pageShow();
        assert.equal(streams().length, 1, 'the deferred selection is applied only once');
        tv.respond({formatStreams: [progressive]}, streams()[0]);
        assert.equal(tv.remote.getState().playing, true);
    }
});

test('TubeHaus discards an expired hidden launch without replaying the Android selection', () => {
    for (const origin of ['android', 'yatse']) {
        const launch = origin === 'android' ? {cast: {seq: 7, at: Date.now(),
            events: [{cmd: {type: 'play', id: items[0].id}}]}} :
            {cmd: {action: 'tube_play', kind: 'video', items: [items[0]], position: 0}};
        const tv = screen({hidden: true, launch});
        tv.advance(31000);
        tv.foreground();
        assert.equal(tv.requests.some(r => r.x.url.includes('/api/v1/videos/')), false);
        assert.ok(tv.requests.find(r => r.body && r.body.method === 'Files.GetDirectory'));
        if (origin === 'android') {
            tv.flush(80);
            const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
            assert.match(poll.x.url, /since=7&/);
            tv.respond({seq: 8, cmds: [{cmd: {type: 'play', id: items[1].id}}]}, poll);
            assert.match(tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')).x.url, /abcdefghi02/);
        }
    }
});

test('TubeHaus uses the original Android selection time when deciding whether a hidden launch expired', () => {
    const tv = screen({hidden: true, launch: {cast: {seq: 7, at: Date.now() - 29000,
        events: [{cmd: {type: 'play', id: items[0].id}}]}}});
    tv.advance(2000);
    tv.foreground();
    assert.equal(tv.requests.some(r => r.x.url.includes('/api/v1/videos/')), false);
    tv.flush(80);
    assert.match(tv.requests.findLast(r => r.x.url.includes('/cast/wait?')).x.url, /since=7&/);
});

test('TubeHaus starts a deferred launch on pageshow even without a preceding pagehide', () => {
    const tv = screen({hidden: true, launch: {cmd: {action: 'tube_play', kind: 'video', items: [items[0]], position: 0}}});
    tv.setHidden(false);
    tv.pageShow();
    const streams = tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    assert.equal(streams.length, 1);
    tv.respond({formatStreams: [progressive]}, streams[0]);
    assert.equal(tv.remote.getState().playing, true);
});

test('TubeHaus starts a deferred launch when the TV becomes visible without an event', () => {
    const tv = screen({hidden: true, launch: {cmd: {action: 'tube_play', kind: 'video', items: [items[0]], position: 0}}});
    tv.setHidden(false);
    tv.tick();
    const streams = tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    assert.equal(streams.length, 1);
    tv.tick();
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    tv.respond({formatStreams: [progressive]}, streams[0]);
    assert.equal(tv.remote.getState().playing, true);
});

test('a new TubeHaus command wins before the hidden startup handoff is applied', () => {
    for (const origin of ['android', 'yatse']) for (const action of ['selection', 'stop', 'remote-stop']) {
        const launch = origin === 'android' ? {cast: {seq: 7, at: Date.now(),
            events: [{cmd: {type: 'play', id: items[0].id}}]}} :
            {cmd: {action: 'tube_play', kind: 'video', items: [items[0]], position: 0}};
        const tv = screen({hidden: true, launch});
        tv.setHidden(false);
        if (action === 'selection') tv.remote.onCmd({action: 'tube_play', kind: 'video', items: [items[1]], position: 0});
        else if (action === 'remote-stop') tv.remote.onCmd({action: 'key', code: 413});
        else tv.press(413);
        tv.tick();
        const streams = tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
        assert.equal(streams.length, action === 'selection' ? 1 : 0);
        if (action === 'selection') assert.match(streams[0].x.url, /abcdefghi02/);
        if (origin === 'android') {
            tv.flush(80);
            const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
            assert.match(poll.x.url, /since=7&/);
        }
    }
});

test('TubeHaus search replaces a deferred handoff and Play can explicitly start it', () => {
    const launch = {cmd: {action: 'tube_play', kind: 'video', items: [items[0]], position: 0}};
    const searching = screen({hidden: true, launch});
    searching.setHidden(false);
    searching.remote.onCmd({action: 'tube_search', query: 'nový'});
    searching.tick();
    assert.equal(searching.requests.some(r => r.x.url.includes('/api/v1/videos/')), false);
    assert.match(searching.requests.find(r => r.body && r.body.method === 'Files.GetDirectory').body.params.directory, /search\?q=/);
    const playback = screen({hidden: true, launch});
    playback.setHidden(false);
    playback.press(415);
    const streams = playback.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    assert.equal(streams.length, 1);
    playback.respond({formatStreams: [progressive]}, streams[0]);
    assert.equal(playback.remote.getState().paused, false);
});

test('an invalid TubeHaus selection does not cancel a deferred valid handoff', () => {
    const tv = screen({hidden: true, launch: {cmd: {action: 'tube_play', kind: 'video', items: [items[0]], position: 0}}});
    tv.setHidden(false);
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items: [{id: 'invalid'}], position: 0});
    tv.tick();
    const streams = tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    assert.equal(streams.length, 1);
    assert.match(streams[0].x.url, /abcdefghi01/);
});

test('TubeHaus online recovery starts pending Android handoff before polling newer controls', () => {
    const tv = screen({hidden: true, launch: {cast: {seq: 7, at: Date.now(),
        events: [{cmd: {type: 'play', id: items[0].id}}]}}});
    tv.setHidden(false);
    tv.reconnect();
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    assert.ok(media);
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    assert.match(poll.x.url, /since=7&/);
    tv.respond({seq: 8, cmds: [{cmd: {type: 'pause'}}]}, poll);
    tv.respond({formatStreams: [progressive]}, media);
    assert.equal(tv.remote.getState().paused, true);
    tv.tick();
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
});

test('a newer Android selection replaces a handoff started during online recovery', () => {
    const tv = screen({hidden: true, launch: {cast: {seq: 7, at: Date.now(),
        events: [{cmd: {type: 'play', id: items[0].id}}]}}});
    tv.setHidden(false);
    tv.reconnect();
    const old = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.respond({seq: 8, cmds: [{cmd: {type: 'play', id: items[1].id}}]}, poll);
    const current = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    assert.equal(old.x.aborted, true);
    assert.match(current.x.url, /abcdefghi02/);
    tv.respond({formatStreams: [progressive]}, current);
    tv.tick();
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 2);
    tv.flush(80);
    assert.match(tv.requests.findLast(r => r.x.url.includes('/cast/wait?')).x.url, /since=8&/);
});

test('hiding TubeHaus cancels pending EPG opens and ignores their delayed commands', () => {
    for (const kind of ['music', 'video']) for (const event of ['hide', 'pageHide']) for (const acknowledged of [false, true]) {
        const tv = screen();
        if (kind === 'video') tv.press(403);
        tv.respond({result: {files: [{label: 'První', filetype: 'file',
            file: 'tizen://tube/' + kind + '/' + (kind === 'video' ? 'feed' : 'likes') + '/play/abcdefghi01'}]}});
        tv.press(13);
        const open = tv.requests.at(-1), ticket = open.body.params.tizenOpenTicket, late = open.x.onload;
        if (acknowledged) tv.respond({result: 'OK'}, open);
        tv[event]();
        if (!acknowledged) {
            assert.equal(open.x.aborted, true);
            open.x.status = 503;
            open.x.responseText = '{}';
            late();
        }
        tv.flush(20000);
        assert.equal(tv.requests.some(r => r.x.url.includes('/api/v1/videos/') || r.x.url.includes('/tv/queue')), false);
        if (event === 'hide') tv.foreground(); else tv.pageShow();
        tv.remote.onCmd({action: 'tube_play', kind, items, position: 0, openTicket: ticket});
        assert.equal(tv.requests.some(r => r.x.url.includes('/api/v1/videos/')), false);
        assert.equal(tv.nodes.get('status').textContent, 'Seznamy TubeHaus');
        tv.press(13);
        const retry = tv.requests.at(-1);
        assert.notEqual(retry.body.params.tizenOpenTicket, ticket);
        tv.remote.onCmd({action: 'tube_play', kind, items, position: 0, openTicket: retry.body.params.tizenOpenTicket});
        const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
        tv.respond(kind === 'music' ? {adaptiveFormats: [audio]} : {formatStreams: [progressive]}, media);
        assert.equal(tv.remote.getState().playing, true);
    }
});

test('hiding TubeHaus cancels direct bridge opens and permits a new selection', () => {
    for (const event of ['hide', 'pageHide']) {
        const tv = screen({lan: ''});
        tv.respond({files: [{label: 'První', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi01'}]});
        tv.press(13);
        const open = tv.requests.at(-1), late = open.x.onload;
        assert.match(open.x.url, /\/tv\/queue\?/);
        tv[event]();
        assert.equal(open.x.aborted, true);
        open.x.status = 200;
        open.x.responseText = JSON.stringify({kind: 'music', items: [items[0]], queueId: '', queueStart: 0,
            queueSize: 1, queueBlockSize: 50, position: 0, continuation: false});
        late();
        assert.equal(tv.requests.some(r => r.x.url.includes('/api/v1/videos/')), false);
        if (event === 'hide') tv.foreground(); else tv.pageShow();
        tv.press(13);
        tv.respond(JSON.parse(open.x.responseText), tv.requests.at(-1));
        const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
        tv.respond({adaptiveFormats: [audio]}, media);
        assert.equal(tv.remote.getState().playing, true);
    }
});

test('a deferred catalog waits for both page visibility and pageshow before loading', () => {
    const tv = screen({launch:{cmd:{action:'tube_play', kind:'video', items:[items[0]], position:0}}});
    assert.equal(tv.requests.some(r => r.body && r.body.method === 'Files.GetDirectory'), false);
    tv.pageHide();
    tv.hide();
    tv.pageShow();
    assert.equal(tv.requests.some(r => r.body && r.body.method === 'Files.GetDirectory'), false);
    tv.foreground();
    assert.equal(tv.requests.filter(r => r.body && r.body.method === 'Files.GetDirectory').length, 1);
});

test('returning to a TubeHaus list fills ID-only rows without changing named duplicates', () => {
    for (const kind of ['music', 'video']) {
        const tv = screen({launch: {cmd: {kind}}});
        const file = 'tizen://tube/' + kind + '/playlist/fav/play/';
        tv.respond({result: {files: [
            {label: items[0].id, artist: [], filetype: 'file', file: file + items[0].id},
            {label: 'Vlastní název', artist: ['Vlastní interpret'], filetype: 'file', file: file + items[0].id + '/1'},
            {label: 'Jiná položka', artist: [], filetype: 'file', file: file + items[1].id},
        ]}});
        const slots = tv.nodes.get('rows').children;
        tv.remote.onCmd({action: 'tube_play', kind, items: [{id: items[0].id, title: items[0].id, artist: ''}], position: 0});
        const lookup = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
        tv.respond({title: 'Skutečný název', author: 'Interpret', adaptiveFormats: [audio], formatStreams: [progressive]}, lookup);
        assert.equal(slots[0].children[1].textContent, items[0].id, 'do not repaint the hidden list during playback');
        tv.flush(180);
        assert.equal(tv.nodes.get('browseImage').children.length, 0, 'do not load a hidden thumbnail');
        tv.press(413);
        assert.equal(slots[0].children[1].textContent, 'Skutečný název');
        assert.equal(slots[0].children[2].textContent, 'Interpret');
        assert.equal(slots[1].children[1].textContent, 'Vlastní název');
        assert.equal(slots[1].children[2].textContent, 'Vlastní interpret');
        assert.equal(slots[2].children[1].textContent, 'Jiná položka');
        assert.equal(tv.requests.filter(r => r.body && r.body.method === 'Files.GetDirectory').length, 1);
    }
});

test('OK does not restart a pending search and Back restores the same folder immediately', () => {
    const tv = screen();
    tv.respond({result: {files: [
        {label: 'První', filetype: 'file'}, {label: 'Druhý', filetype: 'file'},
    ]}});
    tv.press(40);
    tv.remote.onCmd({action: 'tube_search', query: 'Long search'});
    const pending = tv.requests.at(-1);
    const delayed = pending.x.onload;
    tv.press(13);
    tv.press(13);
    tv.remote.onCmd({action: 'tube_search', query: 'Long search'});
    assert.equal(tv.requests.length, 2);

    tv.press(10009);
    assert.equal(pending.x.onload, null);
    pending.x.status = 200;
    pending.x.responseText = JSON.stringify({result: {files: [{label: 'Stale', filetype: 'file'}]}});
    delayed();
    assert.equal(tv.nodes.get('listPosition').textContent, '2 / 2');
    assert.equal(tv.nodes.get('rows').children[1].children[1].textContent, 'Druhý');
    assert.equal(tv.nodes.get('rows').children[1].className, 'row active');
    assert.equal(tv.requests.length, 2);
});

test('a malformed search response offers a retry, while an empty result identifies the query', () => {
    const tv = screen();
    tv.respond({result: {files: []}});
    tv.remote.onCmd({action: 'tube_search', query: 'Píseň'});
    const first = tv.requests.at(-1);
    tv.respond({result: {films: []}});
    assert.match(tv.nodes.get('status').textContent, /neodpovídá.*OK/);
    tv.press(13);
    assert.equal(tv.requests.at(-1).body.params.directory, first.body.params.directory);
    tv.respond({result: {files: []}});
    assert.match(tv.nodes.get('status').textContent, /Píseň.*Žádné položky/);
});

test('an Android or TV remote jump uses the target of an unfinished AVPlay seek', () => {
    const tv = screen({deferSeek: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive]});
    tv.press(39);
    tv.flush(250);
    tv.press(39);
    tv.flush(250);
    assert.deepEqual(tv.seeks, [45000]);
    assert.equal(tv.remote.getState().seekPending, true);
    tv.seekCallbacks[0]();
    assert.deepEqual(tv.seeks, [45000]);
    tv.flush(0);
    assert.deepEqual(tv.seeks, [45000, 60000]);
    assert.equal(tv.remote.getState().seekPending, true);
    tv.seekCallbacks[1]();
    assert.equal(tv.remote.getState().seekPending, false);
});


test('Stop cancels a follow-up seek queued after native completion', () => {
    const tv = screen({deferSeek: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive]});
    tv.press(39);
    tv.flush(250);
    tv.press(39);
    tv.flush(250);
    tv.seekCallbacks[0]();
    tv.press(413);
    tv.flush(0);
    assert.deepEqual(tv.seeks, [45000]);
    assert.equal(tv.remote.getState().seekPending, false);
    assert.equal(tv.remote.getState().playing, false);
});

test('Android pause survives skipping the first music item before resolving a stream', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 10, cmds: [
        {cmd: {type: 'music', queue: items.map(row => row.id), index: 0, t: 42}},
        {cmd: {type: 'pause'}},
        {cmd: {type: 'next'}},
    ]});
    const first = tv.requests.find(req => req.x.url.includes('/videos/abcdefghi01?'));
    const second = tv.requests.find(req => req.x.url.includes('/videos/abcdefghi02?'));
    assert.equal(first, undefined);
    assert.equal(tv.remote.getState().time, 0, 'a track change clears the previous start time');
    tv.respond({adaptiveFormats: [audio]}, second);
    assert.equal(tv.remote.getState().paused, true);
    assert.equal(tv.remote.getState().item.title, 'TubeHaus');
});

test('a burst of Android track steps resolves only the final item without wrapping the queue', () => {
    const tv = screen();
    const third = 'abcdefghi03';
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'music', queue: [...items.map(row => row.id), third], index: 0, paused: true}}]});
    const streams = () => tv.requests.filter(req => req.x.url.includes('/api/v1/videos/'));
    const first = streams()[0];
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.respond({seq: 2, cmds: ['previous', 'next', 'next', 'next', 'previous', 'next', 'seek']
        .map(type => ({cmd: {type, to: 30}}))}, poll);
    assert.equal(first.x.aborted, true);
    assert.equal(streams().length, 2);
    assert.match(streams()[1].x.url, /\/videos\/abcdefghi03\?/);
    tv.flush(250);
    tv.respond({audioFromVideo: true, formatStreams: [progressive], lengthSeconds: 100}, streams()[1]);
    assert.match(tv.played.at(-1), /\/audio\.ts\?start=30$/);
    assert.equal(tv.remote.getState().paused, true);
});

test('Android next and seek start an already cached track once at the requested position', () => {
    const tv = screen();
    const send = (seq, cmds) => {
        tv.flush(80);
        tv.respond({seq, cmds: cmds.map(cmd => ({cmd}))}, tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    };
    send(1, [{type: 'music', queue: items.map(row => row.id), index: 1}]);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 180});
    send(2, [{type: 'previous'}]);
    tv.respond({adaptiveFormats: [alternateAudio], lengthSeconds: 100});
    const openedBefore = tv.played.length;
    send(3, [{type: 'next'}, {type: 'seek', to: 30}, {type: 'pause'}]);
    tv.flush(250);
    assert.equal(tv.played.length, openedBefore + 1);
    assert.ok(tv.played.at(-1).endsWith(audio.url + '/audio.ts?start=30'));
    assert.equal(tv.remote.getState().paused, true);
    send(4, [{type: 'previous'}, {type: 'stop'}]);
    assert.equal(tv.played.length, openedBefore + 1, 'Stop prevents opening the preceding cached track');
    assert.equal(tv.remote.getState().playing, false);
});

test('Android resume before Next does not briefly resume the old track', () => {
    const tv = screen();
    const send = (seq, cmds) => {
        tv.flush(80);
        tv.respond({seq, cmds: cmds.map(cmd => ({cmd}))}, tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    };
    send(1, [{type: 'music', queue: items.map(row => row.id), index: 0, paused: true}]);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    const calls = tv.playCalls.length;

    send(2, [{type: 'previous'}, {type: 'resume'}, {type: 'seek', to: 70},
             {type: 'next'}, {type: 'seek', d: 20}]);
    assert.equal(tv.playCalls.length, calls, 'do not resume the departing track');
    const next = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
    assert.ok(next);
    tv.respond({adaptiveFormats: [alternateAudio], lengthSeconds: 100}, next);
    assert.match(tv.played.at(-1), /audio\.ts\?start=20$/);
    assert.equal(tv.remote.getState().paused, false);

    send(3, [{type: 'next'}, {type: 'pause'}]);
    assert.equal(tv.remote.getState().paused, true, 'a step past the end still applies pause to the current track');
});

test('Android transport bursts apply only the final pause state on the current track', () => {
    const tv = screen();
    const send = (seq, cmds) => {
        tv.flush(80);
        tv.respond({seq, cmds: cmds.map(cmd => ({cmd}))}, tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    };
    send(1, [{type: 'music', queue: [items[0].id], index: 0, paused: true}]);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    const calls = tv.playCalls.length;
    send(2, [{type: 'resume'}, {type: 'seek', to: 20}, {type: 'pause'}, {type: 'next'}]);
    assert.equal(tv.playCalls.length, calls, 'a superseded resume never reaches the player');
    tv.flush(250);
    assert.match(tv.played.at(-1), /audio\.ts\?start=20$/);
    assert.equal(tv.remote.getState().paused, true);

    const afterSeek = tv.playCalls.length;
    send(3, [{type: 'toggle'}, {type: 'pause'}, {type: 'toggle'}]);
    assert.equal(tv.playCalls.length, afterSeek + 1, 'only the final resume reaches the player');
    assert.equal(tv.remote.getState().paused, false);
});

test('Yatse and the Samsung remote keep pause through track changes and a queue block', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'video', queueId: 'q1', queueStart: 0, queueSize: 3,
        position: 0, items};
    tv.remote.onCmd(cmd);
    tv.respond({formatStreams: [progressive]});
    tv.press(19);
    assert.equal(tv.remote.getState().paused, true);
    tv.remote.onCmd({action: 'tube_step', position: 1, queueId: 'q1'});
    tv.respond({formatStreams: [progressive]});
    assert.equal(tv.remote.getState().paused, true);
    tv.press(427);
    const block = tv.requests.at(-1);
    assert.equal(block.body.method, 'TubeHaus.GetQueueBlock');
    // Resume while the next block is being fetched, then pause again.
    const queueSession = tv.remote.getState().tubeQueueSession;
    tv.remote.onCmd({action: 'key', code: 415, queueSession});
    assert.equal(tv.reports.at(-1).tubeQueuePaused, false);
    tv.remote.onCmd({action: 'key', code: 19, queueSession});
    assert.equal(tv.reports.at(-1).tubeQueuePaused, true);
    tv.respond({result: {...cmd, queueStart: 2, continuation: true, items: [items[0]]}}, block);
    assert.equal(tv.requests.at(-1), block);
    assert.equal(tv.remote.getState().position, 2);
    assert.equal(tv.remote.getState().paused, true);
    tv.press(415);
    assert.equal(tv.remote.getState().paused, false);
});


test('a matching remote queue continuation keeps the current pause', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'music', queueId: 'q1', queueStart: 0,
        queueSize: 2, position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({adaptiveFormats: [audio]});
    tv.press(19);
    tv.remote.onCmd({...cmd, queueStart: 1, items: [items[1]], continuation: true});
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.remote.getState().paused, true);
    assert.equal(tv.remote.getState().position, 1);
});


test('TV remote can check the bridge without saving settings or starting a stream', () => {
    const tv = screen({loadPage: true});
    const saved = tv.storage.get('tubeBridge');
    tv.press(404);
    tv.nodes.get('bridgeAddress').value = 'http://test-bridge.invalid:58081';
    tv.press(40);
    tv.press(40);
    tv.press(13);
    const check = tv.requests.at(-1);
    assert.equal(check.x.method, 'GET');
    assert.match(check.x.url, /test-bridge\.invalid:58081\/fictional-code\/check$/);
    tv.respond({tubeBridge: 1, upstream: 'ready'}, check);
    assert.match(tv.nodes.get('setupStatus').textContent, /Most i účet TubeHaus odpovídají/);
    assert.equal(tv.nodes.get('setup').style.display, 'block');
    assert.equal(tv.storage.get('tubeBridge'), saved);
    assert.equal(tv.played.length, 0);
    assert.equal(tv.avAccesses(), 0);
});

test('TV bridge check distinguishes account and pairing failures and ignores replies after closing', () => {
    const tv = screen();
    tv.press(404);
    const check = () => {
        tv.nodes.get('probeBridge').onclick();
        return tv.requests.at(-1);
    };
    tv.respond({tubeBridge: 1, upstream: 'account'}, check());
    assert.match(tv.nodes.get('setupStatus').textContent, /TubeHaus nepotvrdil účet/);
    const denied = check();
    denied.x.status = 403;
    denied.x.responseText = '{}';
    denied.x.onload();
    assert.match(tv.nodes.get('setupStatus').textContent, /IP televizoru a párovací klíč/);
    const legacy = check();
    legacy.x.status = 404;
    legacy.x.responseText = '{}';
    legacy.x.onload();
    assert.match(tv.nodes.get('setupStatus').textContent, /aktualizuj most ZMRD-TV/);
    const silent = check();
    tv.flush(5500);
    assert.equal(silent.x.aborted, true);
    assert.match(tv.nodes.get('setupStatus').textContent, /Most neodpovídá/);
    const stale = check();
    const late = stale.x.onload;
    tv.press(10009);
    assert.equal(stale.x.aborted, true);
    tv.press(404);
    stale.x.status = 200;
    stale.x.responseText = JSON.stringify({tubeBridge: 1, upstream: 'ready'});
    late();
    assert.equal(tv.nodes.get('setupStatus').textContent, '');
});

test('Android selections arriving during bridge setup are delivered after closing it', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 7, cmds: []});
    tv.flush(80);
    const pending = tv.requests.at(-1);
    const delayed = pending.x.onload;
    tv.press(404);
    assert.equal(tv.nodes.get('setup').style.display, 'block');
    assert.equal(pending.x.aborted, true);
    pending.x.status = 200;
    pending.x.responseText = JSON.stringify({seq: 8, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    delayed();
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 0);
    tv.flush(80);
    assert.equal(tv.requests.at(-1), pending, 'polling is paused while setup is open');
    tv.press(10009);
    tv.flush(80);
    const resumed = tv.requests.at(-1);
    assert.match(resumed.x.url, /\/cast\/wait\?since=7&music=1&compact=1$/);
    tv.respond({seq: 8, cmds: [{cmd: {type: 'play', id: items[0].id}}]}, resumed);
    assert.match(tv.requests.at(-1).x.url, /\/api\/v1\/videos\/abcdefghi01\?/);
});

test('saving the same bridge keeps the receiver cursor; changing it resets the cursor', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 17, cmds: []});
    tv.flush(80);
    tv.press(404);
    tv.nodes.get('apply').onclick();
    tv.flush(80);
    assert.match(tv.requests.at(-1).x.url, /\/cast\/wait\?since=17&music=1&compact=1$/);
    tv.press(404);
    tv.nodes.get('bridgeAddress').value = 'http://different.invalid:58081';
    tv.nodes.get('apply').onclick();
    tv.flush(80);
    assert.match(tv.requests.at(-1).x.url, /different\.invalid:58081.*\/cast\/wait\?since=-1&music=1&compact=1$/);
});


test('changing Android bridge does not wait for the old bridge to acknowledge its state', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const old = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.match(old.x.url, /bridge\.invalid/);
    tv.press(413);
    tv.press(404);
    tv.nodes.get('bridgeAddress').value = 'http://different.invalid:58081';
    tv.nodes.get('apply').onclick();
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[1].id, t: 12}}]}, poll);
    const report = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.notEqual(report, old);
    assert.match(report.x.url, /different\.invalid/);
    assert.equal(report.body.v, items[1].id);
    assert.equal(report.body.pos, 12000);
    tv.respond({}, old);
    const cleared = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.match(cleared.x.url, /bridge\.invalid/);
    assert.deepEqual(cleared.body, {});
    tv.respond({}, cleared);
    tv.respond({}, report);
    assert.equal(tv.requests.filter(r => r.x.url.endsWith('/cast/state')).length, 3);
});

test('Yatse receives loading state immediately between TubeHaus tracks and after a new selection', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    assert.equal(tv.reports.at(-1).playing, false);
    assert.equal(tv.reports.at(-1).item, null);
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.reports.at(-1).item.title, 'One');

    tv.remote.onCmd({action: 'tube_step', delta: 1});
    const pending = tv.requests.at(-1), late = pending.x.onload;
    assert.equal(tv.reports.at(-1).playing, false);
    assert.equal(tv.reports.at(-1).item, null);
    assert.equal(tv.reports.at(-1).position, 1);
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    const fresh = tv.requests.at(-1);
    pending.x.status = 200;
    pending.x.responseText = JSON.stringify({adaptiveFormats: [audio]});
    late();
    assert.equal(tv.reports.at(-1).mediaType, 'video');
    assert.equal(tv.reports.at(-1).playing, false);
    tv.respond({formatStreams: [progressive]}, fresh);
    assert.equal(tv.reports.at(-1).item.title, 'One');
    assert.equal(tv.reports.at(-1).playing, true);
});

test('Yatse receives the resolved duration before AVPlay starts even when the title is unchanged', () => {
    const tv = screen({deferPrepare: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'music', position: 0,
        items: [{...items[0], duration: 30}, {...items[0], title: 'Repeat'}, items[1]]});
    assert.equal(tv.reports.at(-1).tubeLoadingItem.duration, 30);
    tv.respond({adaptiveFormats: [audio], title: 'One', lengthSeconds: 140});
    const loading = tv.reports.at(-1);
    assert.equal(loading.playing, false);
    assert.equal(loading.tubeLoadingItem.duration, 140);
    assert.deepEqual(Array.from(loading.tubeQueueBlock.rows, row => [row[1], row[4]]),
        [['One', 140], ['Repeat', 140], ['Two', 180]]);
    assert.equal(tv.playCalls.length, 0);
});

test('a shared URL starts TubeHaus audio or video at the supplied position across page handoff', () => {
    for (const kind of ['music', 'video']) {
        const cmd = {action: 'tube_play', kind, position: 0, items: [{id: items[0].id, title: 'TubeHaus'}],
            shareStart: 25};
        for (const source of ['tube', 'iptv']) {
            const tv = screen(source === 'iptv' ? {launch: {from: 'iptv', cmd}} : {});
            if (source === 'tube') tv.remote.onCmd(cmd);
            const metadata = tv.requests.findLast(req => req.x.url.includes('/videos/abcdefghi01?'));
            assert.ok(metadata);
            tv.respond({adaptiveFormats: [audio, separateVideo], lengthSeconds: 100}, metadata);
            assert.match(tv.played.at(-1), /\?start=25$/);
            assert.equal(tv.remote.getState().mediaType, kind === 'music' ? 'audio' : 'video');
        }
    }
});

test('Yatse sees the new Android title and artwork before AVPlay starts, then clears them on Stop', () => {
    const tv = screen({deferPrepare: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    assert.equal(tv.remote.getState().item, null);
    assert.equal(tv.remote.getState().tubeLoadingItem.title, 'One');
    tv.respond({adaptiveFormats: [audio]});
    tv.prepareCallbacks[0]();
    tv.flush(0);
    assert.equal(tv.remote.getState().item.title, 'One');
    assert.equal(tv.remote.getState().tubeLoadingItem, null);

    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: 'abcdefghi03'}}]}, poll);
    assert.equal(tv.remote.getState().mediaType, 'video');
    assert.equal(tv.remote.getState().item, null);
    assert.equal(tv.remote.getState().tubeLoadingItem, null, 'do not report the previous title while the new one is unknown');

    const metadata = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/abcdefghi03'));
    tv.respond({formatStreams: [progressive], title: 'Klip z telefonu', author: 'Interpret', lengthSeconds: 55}, metadata);
    const loading = tv.reports.at(-1);
    assert.equal(loading.playing, false);
    assert.equal(loading.item, null);
    assert.equal(loading.tubeLoadingItem.title, 'Klip z telefonu');
    assert.equal(loading.tubeLoadingItem.artist[0], 'Interpret');
    assert.equal(loading.tubeLoadingItem.duration, 55);
    assert.match(loading.tubeLoadingItem.thumb, /abcdefghi03/);
    assert.equal(tv.playCalls.length, 1, 'the new item is still preparing');

    tv.press(413);
    tv.prepareCallbacks[1]();
    tv.flush(0);
    const stopped = tv.reports.at(-1);
    assert.equal(stopped.playing, false);
    assert.equal(stopped.item, null);
    assert.equal(stopped.tubeLoadingItem, null);
    assert.equal(tv.playCalls.length, 1);
});

test('Yatse is notified while a queue block loads and remains stopped after cancellation', () => {
    const tv = screen();
    const cmd = {action: 'tube_play', kind: 'music', queueId: 'q1', queueStart: 0, queueSize: 2,
        position: 0, items: [items[0]]};
    tv.remote.onCmd(cmd);
    tv.respond({adaptiveFormats: [audio]});
    assert.equal(tv.reports.at(-1).playing, true);
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    const request = tv.requests.at(-1), delayed = request.x.onload;
    assert.equal(tv.reports.at(-1).playing, false);
    assert.equal(tv.reports.at(-1).item, null);
    tv.press(413);
    request.x.status = 200;
    request.x.responseText = JSON.stringify({result: {...cmd, continuation: true, queueStart: 1, items: [items[1]]}});
    delayed();
    assert.equal(tv.reports.at(-1).playing, false);
    assert.equal(tv.reports.at(-1).item, null);
});


test('a sustained AVPlay buffering event resumes the same Android audio at its last confirmed position', () => {
    const tv = screen();
    const metadata = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    const reports = () => tv.requests.filter(r => r.x.url.endsWith('/cast/state'));
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'music', queue: items.map(item => item.id), index: 0, t: 15}}]});
    tv.respond({}, reports().at(-1));
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100}, metadata().at(-1));
    tv.respond({}, reports().at(-1));
    tv.progress(20000);
    tv.setPlayerTime(20000);
    tv.bufferingStart();
    assert.match(tv.nodes.get('hudStatus').textContent, /Načítám další data/);
    tv.progress(20000); // A repeated clock tick does not mean playback has resumed.
    tv.flush(20000);
    assert.match(tv.nodes.get('hudStatus').textContent, /Obnovuji přehrávání/);
    assert.equal(reports().at(-1).body.pos, 35000);
    assert.equal(reports().at(-1).body.ended, false);
    tv.flush(1000);
    assert.equal(metadata().length, 2);
    assert.match(metadata().at(-1).x.url, /videos\/abcdefghi01\?/);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100}, metadata().at(-1));
    assert.match(tv.played.at(-1), /audio\.ts\?start=35$/);

    tv.progress(2000);
    tv.bufferingStart();
    tv.flush(20000);
    tv.flush(1000);
    assert.equal(metadata().length, 2, 'a second sustained stall stops instead of restarting again');
    assert.equal(tv.remote.getState().playing, false);
    assert.match(tv.nodes.get('status').textContent, /Stream přestal posílat data/);
});

test('a silent Samsung playback stall refreshes the same joined stream after clock progress stops', () => {
    const tv = screen();
    const metadata = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    tv.progress(19500);
    tv.progress(20000);
    tv.setPlayerTime(20000);
    tv.advance(25000);
    tv.progress(20000); // Identical notifications do not count as progress.
    tv.flush(25000);
    assert.match(tv.nodes.get('hudStatus').textContent, /Obnovuji přehrávání/);
    tv.flush(1000);
    assert.equal(metadata().length, 2);
    assert.match(metadata().at(-1).x.url, /videos\/abcdefghi01\?/);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100}, metadata().at(-1));
    assert.match(tv.played.at(-1), /audio\.ts\?start=20$/);
    tv.progress(1000);
    tv.progress(2000);
    tv.setPlayerTime(2000);
    tv.advance(25000);
    tv.flush(25000);
    tv.flush(1000);
    assert.equal(metadata().length, 2, 'a second immediate stall does not retry again');
    assert.equal(tv.remote.getState().playing, false);
});

test('quiet AVPlay callbacks do not restart a moving clock, a paused stream or a pending seek', () => {
    const tv = screen({deferSeek: true});
    const metadata = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive], lengthSeconds: 180});
    tv.progress(19500);
    tv.progress(20000);
    tv.setPlayerTime(45000);
    tv.advance(25000);
    tv.flush(25000);
    tv.flush(1000);
    assert.equal(metadata().length, 1, 'native clock advances despite silent callbacks');
    tv.press(19);
    tv.advance(25000);
    tv.flush(25000);
    assert.equal(tv.remote.getState().paused, true);
    tv.press(415);
    tv.press(39);
    tv.flush(250);
    assert.deepEqual(tv.seeks, [60000]);
    tv.advance(25000);
    tv.flush(25000);
    assert.equal(tv.remote.getState().seekPending, true);
    tv.press(413);
    tv.flush(1000);
    tv.flush(25000);
    assert.equal(metadata().length, 1);
    assert.equal(tv.remote.getState().playing, false);
});

test('normal buffering, pause and Stop do not trigger a playback restart', () => {
    for (const recover of [tv => tv.bufferingComplete(), tv => tv.progress(21000)]) {
        const tv = screen();
        tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
        tv.respond({formatStreams: [progressive], lengthSeconds: 100});
        tv.progress(20000);
        tv.bufferingStart();
        recover(tv);
        tv.flush(0);
        tv.flush(20000);
        tv.flush(1000);
        assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
        assert.match(tv.nodes.get('hudStatus').textContent, /Přehrává se/);
    }

    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    tv.progress(20000);
    tv.bufferingStart();
    tv.press(19);
    tv.flush(20000);
    tv.flush(1000);
    assert.equal(tv.remote.getState().paused, true);
    tv.press(415);
    assert.match(tv.nodes.get('hudStatus').textContent, /Načítám další data/);
    tv.press(413);
    tv.flush(20000);
    tv.flush(1000);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    assert.equal(tv.remote.getState().playing, false);
});

test('a premature EOF refreshes the same video once and resumes from the confirmed position', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    tv.progress(45000);
    tv.setPlayerTime(46000);
    tv.complete();
    assert.match(tv.nodes.get('hudStatus').textContent, /Obnovuji přehrávání/);
    tv.flush(1000);
    assert.match(tv.requests.at(-1).x.url, /videos\/abcdefghi01\?/);
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    assert.deepEqual(tv.seeks, [46000]);
    tv.progress(52000);
    tv.complete();
    tv.flush(1000);
    assert.equal(tv.remote.getState().playing, false);
    assert.match(tv.nodes.get('status').textContent, /před koncem/);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 2);
});

test('a premature EOF resumes Android audio without marking the song ended', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 5, cmds: [{cmd: {type: 'music', queue: items.map(track => track.id), index: 0, t: 15}}]});
    const metadata = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    const firstReport = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    tv.respond({}, firstReport);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100}, metadata);
    const readyReport = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    tv.respond({}, readyReport);
    tv.progress(20000);
    tv.setPlayerTime(20000);
    tv.complete();
    const report = tv.requests.findLast(r => r.x.url.endsWith('/cast/state')).body;
    assert.equal(report.v, items[0].id);
    assert.equal(report.pos, 35000);
    assert.equal(report.ended, false);
    tv.flush(1000);
    const retry = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    assert.match(retry.x.url, /videos\/abcdefghi01\?/);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100}, retry);
    assert.match(tv.played.at(-1), /audio\.ts\?start=35$/);
    assert.equal(tv.remote.getState().mediaType, 'audio');
});

test('EOF near the end or with unknown duration still advances the queue', () => {
    for (const length of [100, 0]) {
        const tv = screen();
        tv.remote.onCmd({action: 'tube_play', kind: 'music', items: items.map(track => ({...track, duration: 0})), position: 0});
        tv.respond({adaptiveFormats: [audio], lengthSeconds: length});
        tv.progress(length ? 97500 : 10000);
        tv.complete();
        assert.match(tv.requests.at(-1).x.url, /videos\/abcdefghi02\?/);
    }
});

test('an interrupted clip refreshes its stream once and resumes at the confirmed position', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    tv.progress(45000);
    tv.failPlayback();
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.nodes.get('browser').style.display, 'none');
    tv.flush(1000);
    assert.match(tv.requests.at(-1).x.url, /\/videos\/abcdefghi01\?/);
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    assert.deepEqual(tv.seeks, [45000]);
    assert.equal(tv.remote.getState().item.title, 'One');
    tv.progress(46000);
    tv.failPlayback();
    tv.flush(1000);
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.nodes.get('browser').style.display, 'block');
    assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi01?')).length, 2);
});

test('an interrupted audio stream uses the absolute joined position and Stop cancels recovery', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 5, cmds: [{cmd: {type: 'music', queue: [items[0].id], index: 0, t: 15}}]});
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.respond({}, tv.requests.findLast(r => r.x.url.endsWith('/cast/state')));
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100}, media);
    assert.match(tv.played.at(-1), /\/audio\.ts\?start=15$/);
    const report = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    tv.respond({}, report);
    tv.progress(20000);
    tv.failPlayback();
    const buffering = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(buffering.body.pos, 35000);
    assert.equal(buffering.body.playing, false);
    tv.press(19);
    tv.flush(1000);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    assert.match(tv.played.at(-1), /\/audio\.ts\?start=35$/);
    assert.equal(tv.remote.getState().paused, true);

    const next = screen();
    next.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    next.respond({formatStreams: [progressive]});
    next.progress(20000);
    next.failPlayback();
    next.press(413);
    next.flush(1000);
    assert.equal(next.requests.filter(r => r.x.url.includes('/videos/abcdefghi01?')).length, 1);
    assert.equal(next.remote.getState().playing, false);
});

test('a playback error before any progress ends without retrying the same stream', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive]});
    tv.failPlayback();
    tv.flush(1000);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi01?')).length, 1);
    assert.equal(tv.remote.getState().playing, false);
});

test('a startup error tries the next format while retaining an Android seek and pause', () => {
    for (const kind of ['music', 'video']) {
        const tv = screen({deferSeek: true});
        const lower = {...progressive, url: '/media/dddddddddddddddddddddddd'};
        tv.setPlayerTime(0);
        tv.flush(80);
        const selection = kind === 'music' ?
            {type: 'music', queue: [items[0].id], index: 0, t: 25, paused: true} :
            {type: 'play', id: items[0].id, t: 25};
        const cmds = [{cmd: selection}];
        if (kind === 'video') cmds.push({cmd: {type: 'pause'}});
        tv.respond({seq: 1, cmds});
        const lookup = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
        tv.respond(kind === 'music' ? {adaptiveFormats: [audio, alternateAudio], lengthSeconds: 100} :
            {formatStreams: [progressive, lower], lengthSeconds: 100}, lookup);
        assert.equal(tv.remote.getState().paused, true);
        tv.failPlayback();
        const paths = kind === 'music' ? [audio.url + '/audio.ts', alternateAudio.url + '/audio.ts'] :
            [progressive.url, lower.url];
        assert.deepEqual(tv.played.map(url => new URL(url).pathname), paths.map(path => '/fictional-code' + path));
        assert.equal(tv.remote.getState().time, 25);
        assert.equal(tv.remote.getState().paused, true);
        assert.equal(tv.remote.getState().playing, true);
        assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
        if (kind === 'music') assert.ok(tv.played.every(url => new URL(url).searchParams.get('start') === '25'));
        else {
            assert.deepEqual(tv.seeks, [25000, 25000]);
            tv.seekCallbacks[0]();
            assert.equal(tv.remote.getState().time, 25);
            assert.equal(tv.remote.getState().paused, true);
        }
    }
});

test('an established playback error retains the original recovery path', () => {
    const tv = screen();
    const lower = {...progressive, url: '/media/dddddddddddddddddddddddd'};
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive, lower], lengthSeconds: 100});
    tv.progress(45000);
    tv.failPlayback();
    assert.equal(tv.played.length, 1);
    tv.flush(1000);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 2);
});

test('a late error without progress does not restart an old format', () => {
    const tv = screen();
    const lower = {...progressive, url: '/media/dddddddddddddddddddddddd'};
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive, lower], lengthSeconds: 100});
    tv.advance(11000);
    tv.failPlayback();
    assert.equal(tv.played.length, 1);
    assert.equal(tv.remote.getState().playing, false);
});

test('a failed startup alternative does not refetch fresh metadata or loop', () => {
    const tv = screen();
    const lower = {...progressive, url: '/media/dddddddddddddddddddddddd'};
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive, lower], lengthSeconds: 100});
    tv.failNextPreparation();
    tv.failPlayback();
    tv.flush(0);
    tv.flush(1000);
    assert.equal(tv.played.length, 2);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    assert.equal(tv.remote.getState().playing, false);
});

test('startup fallback ignores the native clock from a previous video', () => {
    const tv = screen();
    const lower = {...progressive, url: '/media/dddddddddddddddddddddddd'};
    tv.setPlayerTime(50000);
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive, lower], lengthSeconds: 100});
    tv.failPlayback();
    assert.equal(tv.played.length, 2);
    assert.deepEqual(tv.seeks, []);
    assert.equal(tv.remote.getState().playing, true);
});

test('Stop and a newer selection cancel a pending startup format retry', () => {
    for (const stop of [true, false]) {
        const tv = screen();
        const lower = {...progressive, url: '/media/dddddddddddddddddddddddd'};
        const play = {action: 'tube_play', kind: 'video', items, position: 0};
        tv.remote.onCmd(play);
        tv.respond({formatStreams: [progressive, lower]});
        tv.failPlaybackDeferred();
        if (stop) tv.press(413);
        else tv.remote.onCmd({...play, position: 1});
        tv.flush(0);
        assert.equal(tv.played.length, 1);
        if (stop) assert.equal(tv.remote.getState().playing, false);
        else {
            const lookup = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
            tv.respond({formatStreams: [progressive]}, lookup);
            assert.equal(tv.remote.getState().item.title, 'Two');
        }
    }
});


test('a newer selection cancels recovery; a stable stream can recover from a later outage', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive]});
    tv.progress(10000);
    tv.failPlayback();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 1});
    const second = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
    tv.flush(1000);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi01?')).length, 1);
    tv.respond({formatStreams: [progressive]}, second);
    assert.equal(tv.remote.getState().item.title, 'Two');

    tv.progress(10000);
    tv.failPlayback();
    tv.flush(1000);
    tv.respond({formatStreams: [progressive]});
    // AVPlay resumed this direct MP4 at the previous 10-second checkpoint.
    tv.setPlayerTime(11000);
    tv.progress(11000);
    tv.advance(61000);
    tv.setPlayerTime(12000);
    tv.progress(12000);
    tv.failPlayback();
    tv.flush(1000);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi02?')).length, 3);
    tv.press(413);
});


test('a seek during recovery becomes the new resume position for video', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    tv.progress(45000);
    tv.failPlayback();
    tv.press(39);
    tv.flush(250);
    tv.press(19);
    tv.flush(1000);
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    assert.deepEqual(tv.seeks, [60000]);
    assert.equal(tv.remote.getState().paused, true);
});

test('a seek queued just before recovery fires is not discarded for joined audio', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items, position: 0});
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    tv.progress(30000);
    tv.failPlayback();
    tv.advance(800);
    tv.press(39);
    tv.flush(1000);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    assert.match(tv.played.at(-1), /\/audio\.ts\?start=45$/);
    tv.flush(250);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi01?')).length, 2);
});


test('an Android seek during recovery updates the phone and resumes from that position', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 5, cmds: [{cmd: {type: 'music', queue: [items[0].id], index: 0}}]});
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.respond({}, tv.requests.findLast(r => r.x.url.endsWith('/cast/state')));
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100}, media);
    tv.respond({}, tv.requests.findLast(r => r.x.url.endsWith('/cast/state')));
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.progress(30000);
    tv.failPlayback();
    tv.respond({}, tv.requests.findLast(r => r.x.url.endsWith('/cast/state')));
    tv.respond({seq: 6, cmds: [{cmd: {type: 'seek', to: 70}}]}, poll);
    tv.flush(250);
    const report = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(report.body.pos, 70000);
    assert.equal(report.body.playing, false);
    tv.flush(1000);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    assert.match(tv.played.at(-1), /\/audio\.ts\?start=70$/);
});

test('an interruption preserves an unfinished video seek', () => {
    const tv = screen({deferSeek: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    tv.progress(45000);
    tv.remote.onCmd({action: 'seek_sec', sec: 60});
    tv.flush(250);
    tv.failPlayback();
    assert.equal(tv.remote.getState().time, 60);
    tv.flush(1000);
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    assert.deepEqual(tv.seeks, [60000, 60000]);
});

test('an end event during a backward seek resumes that item instead of advancing the queue', () => {
    for (const [kind, active, progress] of [
        ['video', false, true], ['video', true, true], ['video', true, false], ['music', false, true],
    ]) {
        const tv = screen({deferSeek: true});
        const metadata = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
        const formats = kind === 'video' ? {formatStreams: [progressive]} : {adaptiveFormats: [audio]};
        tv.remote.onCmd({action: 'tube_play', kind, items, position: 0});
        tv.respond({...formats, lengthSeconds: 100}, metadata().at(-1));
        tv.setPlayerTime(95000);
        if (progress) tv.progress(95000);
        tv.remote.onCmd({action: 'seek_sec', sec: 20});
        if (active) tv.flush(250);
        tv.complete();
        assert.equal(metadata().length, 1, `${kind}: do not start the next item`);
        assert.equal(tv.remote.getState().time, 20);
        tv.flush(1000);
        assert.equal(metadata().length, 2);
        assert.match(metadata().at(-1).x.url, /videos\/abcdefghi01\?/);
        tv.respond({...formats, lengthSeconds: 100}, metadata().at(-1));
        if (kind === 'video') assert.equal(tv.seeks.at(-1), 20000);
        else assert.match(tv.played.at(-1), /audio\.ts\?start=20$/);
    }
});

test('the TV remote can seek backward at the end without skipping to the next item', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    tv.setPlayerTime(95000);
    tv.progress(95000);
    tv.press(37);
    tv.complete();
    assert.equal(tv.remote.getState().time, 80);
    tv.flush(1000);
    assert.match(tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')).x.url, /videos\/abcdefghi01\?/);
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    assert.equal(tv.seeks.at(-1), 80000);
});

test('recovery starts from the position AVPlay acknowledged even before the next clock event', () => {
    for (const [from, target] of [[15, 60], [80, 20]]) {
        const tv = readyAndroidVideo({deferSeek: true});
        tv.setPlayerTime(from * 1000);
        tv.progress(from * 1000);
        tv.remote.onCmd({action: 'seek_sec', sec: target});
        tv.flush(250);
        assert.deepEqual(tv.seeks, [target * 1000]);
        tv.setPlayerTime(target * 1000);
        tv.seekCallbacks.shift()();
        tv.failPlayback();
        assert.equal(tv.remote.getState().time, target);
        tv.flush(1000);
        const metadata = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
        assert.match(metadata.x.url, /videos\/abcdefghi01\?/);
        tv.respond({formatStreams: [progressive], lengthSeconds: 100}, metadata);
        assert.deepEqual(tv.seeks, [target * 1000, target * 1000]);
    }
});

test('a rejected Android video seek starts a joined stream at the latest pending target', () => {
    const tv = screen({deferSeek: true});
    const poll = () => tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]}, poll());
    tv.respond({formatStreams: [progressive], adaptiveFormats: [audio, separateVideo], lengthSeconds: 100},
        tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')));
    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'seek', to: 50}}, {cmd: {type: 'pause'}}]}, poll());
    tv.flush(250);
    tv.flush(80);
    tv.respond({seq: 3, cmds: [{cmd: {type: 'seek', to: 65}}]}, poll());
    tv.seekFailures[0]();
    assert.equal(tv.played.length, 1, 'do not restart AVPlay in its seek callback');
    tv.flush(0);
    tv.flush(250);
    assert.match(tv.played[1], /join\/.*\/stream\.ts\?start=65$/);
    assert.equal(tv.remote.getState().paused, true);
    assert.deepEqual(tv.seeks, [50000]);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
});

test('a rejected seek refreshes expired source URLs and still prefers the joined video', () => {
    const tv = screen({deferSeek: true});
    const metadata = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
    const info = {formatStreams: [progressive], adaptiveFormats: [audio, separateVideo], lengthSeconds: 100};
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond(info);
    tv.advance(91000);
    tv.remote.onCmd({action: 'seek_sec', sec: 60});
    tv.flush(250);
    tv.seekFailures[0]();
    tv.flush(0);
    assert.equal(metadata().length, 2);
    tv.respond(info, metadata()[1]);
    assert.match(tv.played[1], /join\/.*\/stream\.ts\?start=60$/);
    assert.deepEqual(tv.seeks, [60000]);
});

test('a joined seek fallback does not replace the faster direct format for the next play', () => {
    for (const [expired, rejectJoined] of [[false, false], [true, false], [false, true], [true, true]]) {
        const tv = screen({deferSeek: true});
        const metadata = () => tv.requests.filter(r => r.x.url.includes('/api/v1/videos/'));
        const info = {formatStreams: [progressive], adaptiveFormats: [audio, alternateAudio, separateVideo], lengthSeconds: 100};
        const play = {action: 'tube_play', kind: 'video', items, position: 0};
        tv.remote.onCmd(play);
        tv.respond(info, metadata().at(-1));
        assert.match(tv.played[0], /\/media\/cccccccccccccccccccccccc$/);
        if (expired) tv.advance(91000);
        tv.remote.onCmd({action: 'seek_sec', sec: 60});
        tv.flush(250);
        if (rejectJoined) tv.failNextPreparation();
        tv.seekFailures[0]();
        tv.flush(0);
        if (expired) tv.respond(info, metadata().at(-1));
        assert.match(tv.played[1], /\/join\/.*\/stream\.ts\?start=60$/);
        if (rejectJoined) {
            tv.flush(0);
            assert.match(tv.played[2], /\/join\/.*eeeeeeeeeeeeeeeeeeeeeeee\/stream\.ts\?start=60$/);
        }
        const requestsBeforeReplay = metadata().length;
        tv.remote.onCmd(play);
        assert.match(tv.played.at(-1), /\/media\/cccccccccccccccccccccccc$/);
        assert.equal(metadata().length, requestsBeforeReplay, 'the next play uses cached direct metadata');
    }
});

test('a direct format rejected during preparation stays on its working fallback', () => {
    const tv = screen({rejectFirstFormat: true});
    const play = {action: 'tube_play', kind: 'video', items, position: 0};
    tv.remote.onCmd(play);
    tv.respond({formatStreams: [progressive], adaptiveFormats: [audio, separateVideo]});
    tv.flush(0);
    assert.match(tv.played[1], /\/join\//);
    tv.remote.onCmd(play);
    assert.match(tv.played.at(-1), /\/join\//);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
});

test('Stop cancels the joined fallback queued by a rejected seek', () => {
    const tv = screen({deferSeek: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive], adaptiveFormats: [audio, separateVideo]});
    tv.remote.onCmd({action: 'seek_sec', sec: 60});
    tv.flush(250);
    tv.seekFailures[0]();
    tv.press(413);
    tv.flush(0);
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.played.length, 1);
});

test('invalid native time preserves the last confirmed position in Android and Yatse', () => {
    const tv = readyAndroidVideo();
    tv.setPlayerTime(25000);
    tv.progress(25000);
    tv.setPlayerTime(NaN);
    assert.equal(tv.remote.getState().time, 25);
    tv.press(19);
    const report = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(report.body.pos, 25000);
    assert.equal(report.body.playing, false);
});

test('an interruption preserves the newest queued seek while an earlier video seek is pending', () => {
    const tv = screen({deferSeek: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items, position: 0});
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    tv.progress(45000);
    tv.remote.onCmd({action: 'seek_sec', sec: 60});
    tv.flush(250);
    tv.remote.onCmd({action: 'seek_sec', sec: 75});
    tv.press(19);
    tv.failPlayback();
    assert.equal(tv.remote.getState().time, 75);
    tv.seekCallbacks[0]();
    tv.flush(250);
    tv.flush(1000);
    tv.respond({formatStreams: [progressive], lengthSeconds: 100});
    assert.deepEqual(tv.seeks, [60000, 75000]);
    assert.equal(tv.remote.getState().paused, true);
});

test('Android receives the requested position if audio fails before the seek is applied', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'music', queue: [items[0].id], index: 0}}]});
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.respond({}, tv.requests.findLast(r => r.x.url.endsWith('/cast/state')));
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100}, media);
    tv.respond({}, tv.requests.findLast(r => r.x.url.endsWith('/cast/state')));
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.progress(30000);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'seek', to: 70}}]}, poll);
    const seeking = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(seeking.body.pos, 70000);
    assert.equal(seeking.body.playing, true);
    tv.failPlayback();
    tv.respond({}, seeking);
    const report = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(report.body.pos, 70000);
    assert.equal(report.body.playing, false);
    tv.flush(1000);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    assert.match(tv.played.at(-1), /\/audio\.ts\?start=70$/);
});

test('Android cast polling restarts after the TV cannot construct a request', () => {
    const tv = screen();
    tv.failNextRequest();
    tv.flush(80);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/cast/wait?')).length, 0);
    tv.flush(0);
    tv.flush(500);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    assert.ok(poll);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id, t: 18}}]}, poll);
    assert.ok(tv.requests.some(r => r.x.url.includes('/api/v1/videos/abcdefghi01')));
});

test('joined video opens at the latest seek queued while metadata loads', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [
        {cmd: {type: 'play', id: items[0].id, t: 10}},
        {cmd: {type: 'seek', to: 40}},
        {cmd: {type: 'seek', d: 5}},
    ]});
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.respond({adaptiveFormats: [audio, separateVideo], lengthSeconds: 100}, media);
    assert.equal(tv.played.length, 1);
    assert.match(tv.played[0], /\/join\/.*\?start=45$/);
    tv.flush(250);
    assert.equal(tv.played.length, 1);
});

test('TubeHaus clips a stale Android resume position to the actual media duration', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id, t: 250}}]});
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.respond({adaptiveFormats: [audio, separateVideo], lengthSeconds: 45}, media);
    assert.match(tv.played.at(-1), /\/join\/.*\?start=44$/);
});

test('TubeHaus accepts width-by-height metadata and keeps the old TV video limits', () => {
    const ctx = vm.createContext({});
    load(ctx, 'tube-media.js');
    const direct = {...progressive, resolution: '1280×720', qualityLabel: '720p'};
    const tooFast = {...progressive, url: separateVideo.url, resolution: '1920x1080', qualityLabel: '1080p60'};
    const tooTall = {...progressive, resolution: '2560x1440', qualityLabel: '1080p'};
    assert.equal(ctx.tubeMedia.selectFormat({formatStreams: [tooFast, tooTall, direct]}, 'video').path, direct.url);
    assert.equal(ctx.tubeMedia.selectFormat({formatStreams: [tooFast, tooTall]}, 'video'), null);
    const tooWide = {...progressive, url: separateVideo.url, resolution: '2560x1080'};
    const hiddenWidth = {...progressive, url: separateVideo.url, size: '2560x1080', qualityLabel: '1080p'};
    const hiddenFps = {...progressive, url: separateVideo.url, resolution: '1080p60', qualityLabel: '1080p'};
    const sizeOnly = {...direct, resolution: undefined, qualityLabel: undefined, size: '1280x720'};
    for (const unsupported of [tooWide, hiddenWidth, hiddenFps]) {
        assert.equal(ctx.tubeMedia.selectFormat({formatStreams: [unsupported]}, 'video'), null);
        assert.equal(ctx.tubeMedia.selectFormat({formatStreams: [unsupported, sizeOnly]}, 'video').path, sizeOnly.url);
    }
    // Audio extraction does not ask AVPlay to decode the source video.
    const audioOnly = ctx.tubeMedia.selectFormat({formatStreams: [tooWide], audioFromVideo: true}, 'music');
    assert.equal(audioOnly.path, tooWide.url + '/audio.ts');
});

test('a silent AVPlay preparation tries the next format and disregards late success', () => {
    const tv = screen({deferPrepare: true});
    const lower = {...progressive, url: '/media/dddddddddddddddddddddddd', qualityLabel: '360p', itag: 18};
    tv.remote.onCmd({action: 'tube_play', kind: 'video', position: 0, items});
    const status = () => tv.nodes.get('hudStatus').textContent;
    assert.equal(status(), 'Videoklip · Načítám stream');
    tv.respond({formatStreams: [progressive, lower]});
    assert.equal(tv.played.length, 1);
    assert.equal(status(), 'Videoklip · Připravuji přehrávač TV');
    tv.flush(15000);
    assert.ok(tv.played[1].endsWith(lower.url));
    assert.equal(status(), 'Videoklip · Zkouším jiný formát');
    tv.prepareCallbacks[0]();
    tv.flush(0);
    assert.deepEqual(tv.playCalls, []);
    tv.prepareCallbacks[1]();
    tv.flush(0);
    assert.deepEqual(tv.playCalls, [{url: tv.played[1], preparing: false}]);
    assert.equal(status(), 'Videoklip · Přehrává se');
});

test('Stop cancels the AVPlay fallback deadline during preparation', () => {
    const tv = screen({deferPrepare: true});
    tv.remote.onCmd({action: 'tube_play', kind: 'music', position: 0, items});
    tv.respond({adaptiveFormats: [audio, alternateAudio]});
    tv.press(413);
    tv.flush(15000);
    tv.flush(0);
    assert.equal(tv.played.length, 1);
    assert.equal(tv.remote.getState().playing, false);
});

test('TubeHaus tries a lower-resolution direct clip before muxing and keeps the resume point', () => {
    const tv = screen({rejectFirstFormat: true});
    const lower = {...progressive, url: '/media/dddddddddddddddddddddddd', qualityLabel: '360p', itag: 18};
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id, t: 25}}]});
    const meta = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.respond({formatStreams: [lower, progressive, {...lower, url: progressive.url}],
        adaptiveFormats: [audio, separateVideo], lengthSeconds: 100}, meta);
    assert.equal(tv.played.length, 1);
    tv.flush(0);
    assert.deepEqual(tv.played.map(url => new URL(url).pathname), [progressive, lower].map(f => '/fictional-code' + f.url));
    assert.deepEqual(tv.seeks, [25000]);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    assert.equal(tv.remote.getState().playing, true);
});

test('TubeHaus tries the joined video after AVPlay rejects the direct format', () => {
    const tv = screen({rejectFirstFormat: true});
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id, t: 25}}]});
    const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.respond({formatStreams: [progressive], adaptiveFormats: [audio, separateVideo], lengthSeconds: 100}, media);
    tv.flush(0);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/api/v1/videos/')).length, 1);
    assert.equal(tv.played.length, 2);
    assert.ok(tv.played[0].endsWith(progressive.url));
    assert.match(tv.played[1], /\/join\/.*\?start=25$/);
    assert.equal(tv.remote.getState().playing, true);
});

test('TubeHaus repeat-one loops a track and repeat-all wraps across queue blocks', () => {
    const tv = screen();
    const block = {action: 'tube_play', kind: 'music', position: 0, queueId: 'repeat-q',
        queueStart: 2, queueSize: 3, items: [items[1]]};
    tv.remote.onCmd(block);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    const {tubeQueueSession} = tv.remote.getState();
    assert.equal(tv.remote.getState().tubeCanRepeat, true);
    tv.remote.onCmd({action: 'tube_repeat', mode: 'cycle'});
    assert.equal(tv.remote.getState().tubeRepeat, 'all');
    tv.remote.onCmd({action: 'tube_repeat', mode: 'cycle'});
    assert.equal(tv.remote.getState().tubeRepeat, 'one');
    tv.complete();
    assert.equal(tv.remote.getState().position, 2);
    assert.equal(tv.played.length, 2);
    tv.remote.onCmd({action: 'tube_repeat', mode: 'all'});
    tv.complete();
    const fetch = tv.requests.at(-1);
    assert.equal(fetch.body.method, 'TubeHaus.GetQueueBlock');
    assert.equal(fetch.body.params.position, 0);
    tv.respond({result: {...block, continuation: true, queueStart: 0, items: [items[0]]}}, fetch);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    assert.equal(tv.remote.getState().position, 0);
    assert.equal(tv.remote.getState().tubeRepeat, 'all');
    assert.equal(tv.remote.getState().tubeQueueSession, tubeQueueSession);
});

test('queue-scoped modes survive Next while the next track buffers and stop at a new queue', () => {
    const tv = screen();
    const start = {action: 'tube_play', position: 0, kind: 'music', items};
    tv.remote.onCmd(start);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    const {tubeQueueSession: queueSession, playSession} = tv.remote.getState();
    assert.match(queueSession, /^queue-\d+-\d+$/);
    tv.remote.onCmd({action: 'tube_step', delta: 1});
    assert.equal(tv.remote.getState().playing, false);
    assert.equal(tv.remote.getState().tubeQueueSession, queueSession);
    tv.remote.onCmd({action: 'tube_repeat', mode: 'one', queueSession});
    tv.remote.onCmd({action: 'tube_shuffle', mode: true, queueSession});
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    assert.notEqual(tv.remote.getState().playSession, playSession);
    assert.equal(tv.remote.getState().position, 1);
    assert.equal(tv.remote.getState().tubeRepeat, 'one');
    assert.equal(tv.remote.getState().tubeShuffled, true);

    tv.remote.onCmd(start);
    assert.notEqual(tv.remote.getState().tubeQueueSession, queueSession);
    tv.remote.onCmd({action: 'tube_repeat', mode: 'all', queueSession});
    tv.remote.onCmd({action: 'tube_shuffle', mode: true, queueSession});
    assert.equal(tv.remote.getState().tubeRepeat, 'off');
    assert.equal(tv.remote.getState().tubeShuffled, false);
});

test('queue-scoped Next survives track loading but cannot skip a replacement queue', () => {
    const tv = screen();
    const queue = [...items, {id: 'abcdefghi03', title: 'Three'}];
    const start = {action: 'tube_play', position: 0, kind: 'music', items: queue};
    tv.remote.onCmd(start);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    const {tubeQueueSession: oldSession} = tv.remote.getState();
    tv.remote.onCmd({action: 'tube_step', delta: 1, queueSession: oldSession});
    tv.remote.onCmd({action: 'tube_step', delta: 1, queueSession: oldSession});
    assert.equal(tv.remote.getState().position, 2);

    tv.remote.onCmd(start);
    assert.notEqual(tv.remote.getState().tubeQueueSession, oldSession);
    const currentRequest = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/'));
    tv.remote.onCmd({action: 'tube_step', delta: 1, queueSession: oldSession});
    assert.equal(tv.remote.getState().position, 0);
    assert.equal(tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')), currentRequest);
});

test('Yatse queue commands do not cross between Android music selections', () => {
    const tv = screen();
    const ids = [items[0].id, items[1].id, 'abcdefghi03'];
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'music', queue: ids, index: 0}}]});
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100},
        tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')));
    const {tubeQueueSession: oldSession} = tv.remote.getState();
    assert.match(oldSession, /^queue-\d+-\d+$/);
    tv.remote.onCmd({action: 'tube_step', delta: 1, queueSession: oldSession});
    tv.remote.onCmd({action: 'tube_step', delta: 1, queueSession: oldSession});
    assert.equal(tv.remote.getState().position, 2);

    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'music', queue: ids, index: 0}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    assert.notEqual(tv.remote.getState().tubeQueueSession, oldSession);
    tv.remote.onCmd({action: 'tube_step', delta: 1, queueSession: oldSession});
    assert.equal(tv.remote.getState().position, 0);
    assert.equal(tv.remote.getState().tubeCanRepeat, false);
    assert.equal(tv.remote.getState().tubeCanShuffle, false);
});

test('Android cast does not inherit Yatse repeat mode', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', position: 0, kind: 'video', items: [items[0]]});
    tv.respond({formatStreams: [progressive]});
    tv.remote.onCmd({action: 'tube_repeat', mode: 'one'});
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[1].id}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    tv.respond({formatStreams: [progressive]}, tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')));
    assert.equal(tv.remote.getState().tubeCanRepeat, false);
    assert.equal(tv.remote.getState().tubeRepeat, 'off');
    tv.complete();
    assert.equal(tv.remote.getState().playing, false);
});

test('TubeHaus shuffle traverses blocks while explicit Yatse positions keep their original meaning', () => {
    const tv = screen({random: () => 0});
    const block = {action: 'tube_play', kind: 'music', position: 0, queueId: 'shuffle-q',
        queueStart: 0, queueSize: 3, items: items.slice(0, 1)};
    tv.remote.onCmd(block);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    assert.equal(tv.remote.getState().tubeCanShuffle, true);
    tv.remote.onCmd({action: 'tube_shuffle', mode: 'toggle'});
    assert.equal(tv.remote.getState().tubeShuffled, true);
    assert.equal(tv.remote.getState().position, 0);
    assert.equal(tv.played.length, 1);
    tv.complete();
    const randomBlock = tv.requests.at(-1);
    assert.equal(randomBlock.body.params.position, 2);
    tv.respond({result: {...block, queueStart: 2, continuation: true, items: items.slice(1)}}, randomBlock);
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    assert.equal(tv.remote.getState().position, 2);
    assert.equal(tv.remote.getState().tubeShuffled, true);

    tv.remote.onCmd({action: 'tube_step', position: 1, queueId: block.queueId});
    const selectedBlock = tv.requests.at(-1);
    assert.equal(selectedBlock.body.params.position, 1);
    tv.respond({result: {...block, queueStart: 1, continuation: true, items: [items[0]]}}, selectedBlock);
    assert.equal(tv.requests.at(-1), selectedBlock);
    assert.equal(tv.remote.getState().position, 1);
    tv.remote.onCmd({action: 'tube_shuffle', mode: false});
    assert.equal(tv.remote.getState().tubeShuffled, false);
    tv.complete();
    assert.equal(tv.requests.at(-1).body.params.position, 2, 'normal order resumes after turning shuffle off');
});

test('the Samsung remote changes TubeHaus shuffle and repeat and the HUD reflects both modes', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', position: 0, kind: 'music', items});
    tv.respond({adaptiveFormats: [audio], lengthSeconds: 100});
    tv.press(404);
    tv.press(405);
    assert.equal(tv.remote.getState().tubeShuffled, true);
    assert.equal(tv.remote.getState().tubeRepeat, 'all');
    const hint = () => tv.nodes.get('hudQueueModes').textContent;
    assert.match(hint(), /Pořadí: náhodné/);
    assert.match(hint(), /Opakování: celá fronta/);
    tv.press(405);
    assert.match(hint(), /Opakování: jedna položka/);
    tv.remote.onCmd({action: 'tube_shuffle', mode: false});
    assert.match(hint(), /Pořadí: podle seznamu/);
});

function readyAndroidVideo(options = {}) {
    const tv = screen(options);
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const loading = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    const media = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi01?'));
    tv.respond({}, loading);
    tv.respond({title: 'Clip', formatStreams: [progressive], lengthSeconds: 100}, media);
    const ready = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    tv.respond({}, ready);
    return tv;
}

test('TubeHaus exposes the active queue block to the TV bridge in playback order', () => {
    const tv = screen();
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items: [items[1], items[0], items[1]], position: 1});
    const {tubeQueueBlock: block} = tv.remote.getState();
    assert.equal(block.size, 3);
    assert.equal(block.start, 0);
    assert.deepEqual(Array.from(block.rows, row => row[0]), [items[1].id, items[0].id, items[1].id]);
    tv.press(413);
    assert.equal(tv.remote.getState().tubeQueueBlock, null);
});

test('Android receives the current TubeHaus position immediately when the TV reconnects', () => {
    const tv = readyAndroidVideo();
    const reports = () => tv.requests.filter(r => r.x.url.endsWith('/cast/state'));
    const mediaCount = tv.played.length, count = reports().length;
    tv.setPlayerTime(27000);
    tv.disconnect();
    tv.reconnect();
    assert.equal(reports().length, count + 1);
    const current = reports().at(-1);
    assert.deepEqual([current.body.v, current.body.pos, current.body.playing], [items[0].id, 27000, true]);
    assert.equal(tv.played.length, mediaCount, 'status recovery does not reload the video');
    tv.respond({}, current);

    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    assert.match(poll.x.url, /since=1&/);
    tv.respond({seq: 1, cmds: []}, poll);
    assert.equal(reports().length, count + 1, 'an ordinary empty reply does not send another status');

    tv.press(413);
    const stopped = reports().at(-1);
    assert.deepEqual(stopped.body, {});
    tv.respond({}, stopped);
    tv.reconnect();
    assert.equal(reports().at(-1), stopped, 'idle recovery does not replay playback or Stop');
});

test('a recovering Android bridge queues the current pause behind an in-flight state report', () => {
    const tv = readyAndroidVideo();
    const reports = () => tv.requests.filter(r => r.x.url.endsWith('/cast/state'));
    const poll = () => tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.flush(80);
    tv.press(19);
    const outstanding = reports().at(-1), count = reports().length;
    assert.equal(outstanding.body.playing, false);
    poll().x.status = 503;
    poll().x.onload();
    tv.setPlayerTime(17000);
    tv.flush(500);
    tv.respond({seq: 1, cmds: []}, poll());
    assert.equal(reports().length, count, 'hold the fresh status until the old POST completes');
    tv.respond({}, outstanding);
    assert.equal(reports().length, count + 1);
    const current = reports().at(-1).body;
    assert.deepEqual([current.v, current.pos, current.playing], [items[0].id, 17000, false]);
});

test('Android bridge recovery republishes playback even when the reply contains a no-op', () => {
    for (const seq of [1, 2]) {
        const tv = readyAndroidVideo();
        const poll = () => tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
        const reports = () => tv.requests.filter(r => r.x.url.endsWith('/cast/state'));
        const count = reports().length, streams = tv.played.length;
        tv.flush(80);
        poll().x.status = 503;
        poll().x.onload();
        tv.setPlayerTime(17000);
        tv.flush(500);
        tv.respond({seq, cmds: [{cmd: {type: 'next'}}]}, poll());
        assert.equal(reports().length, count + 1);
        assert.equal(reports().at(-1).body.pos, 17000);
        assert.equal(tv.played.length, streams);
    }
});

test('Android selection defers an older Yatse command until the server confirms its intent', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const registered = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    const media = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi01?'));
    assert.match(registered.body.intent, /^\d+-\d+$/);
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items: [items[1]], position: 0,
        intentVersion: 5, tvLocalIntent: ''});
    assert.equal(media.x.aborted, undefined);
    assert.equal(tv.requests.filter(r => r.x.url.endsWith('/tv/intent/validate')).length, 0);
    tv.respond({ok: true}, registered);
    const check = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent/validate'));
    assert.equal(check.body.intent, registered.body.intent);
    assert.equal(check.body.version, 5);
    tv.respond({ok: false}, check);
    assert.equal(media.x.aborted, undefined);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi02?')).length, 0);
});

test('a newer Yatse choice is accepted after the Android intent is acknowledged', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const registered = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    const media = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi01?'));
    tv.respond({ok: true}, registered);
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items: [items[1]], position: 0,
        intentVersion: 7, tvLocalIntent: ''});
    const check = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent/validate'));
    tv.respond({ok: true}, check);
    assert.equal(media.x.aborted, true);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi02?')).length, 1);
});

test('a later Android choice cancels an outstanding Yatse intent verification', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const firstIntent = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    tv.respond({ok: true}, firstIntent);
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items: [items[0]], position: 0,
        intentVersion: 7, tvLocalIntent: ''});
    const check = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent/validate'));
    const late = check.x.onload;
    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'play', id: items[1].id}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    const newer = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
    assert.equal(check.x.aborted, true);
    check.x.status = 200;
    check.x.responseText = '{"ok":true}';
    late();
    assert.equal(newer.x.aborted, undefined);
    assert.equal(tv.remote.getState().mediaType, 'video');
});

test('a delayed Yatse verification cannot undo a newer accepted Yatse selection', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const registration = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    tv.respond({ok: true, epoch: 'server-a'}, registration);
    tv.remote.onCmd({action: 'tube_play', kind: 'music', items: [items[0]], position: 0,
        intentVersion: 7, intentEpoch: 'server-a', tvLocalIntent: ''});
    const check = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent/validate'));
    const late = check.x.onload;
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items: [items[1]], position: 0,
        intentVersion: 8, intentEpoch: 'server-a', tvLocalIntent: registration.body.intent});
    const newer = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
    assert.equal(check.x.aborted, true);
    check.x.status = 200;
    check.x.responseText = '{"ok":true}';
    late();
    assert.equal(newer.x.aborted, undefined);
    assert.equal(tv.remote.getState().mediaType, 'video');
});

test('Stop and hiding the TV screen cancel a Yatse verification without starting its item', () => {
    const command = {action: 'tube_play', kind: 'video', items: [items[1]], position: 0,
        intentVersion: 7, intentEpoch: 'server-a', tvLocalIntent: ''};
    for (const [cancel, beforeRegistration] of [
        [tv => tv.press(413), false], [tv => tv.hide(), false], [tv => tv.press(413), true],
        [tv => {
            tv.flush(80);
            tv.respond({seq: 2, cmds: [{cmd: {type: 'stop'}}]},
                tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
        }, false],
    ]) {
        const tv = screen();
        tv.flush(80);
        tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
        const registration = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
        if (!beforeRegistration) tv.respond({ok: true, epoch: 'server-a'}, registration);
        tv.remote.onCmd(command);
        const check = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent/validate'));
        const late = check?.x.onload;
        cancel(tv);
        if (beforeRegistration) {
            assert.equal(check, undefined);
            tv.respond({ok: true, epoch: 'server-a'}, registration);
            assert.ok(!tv.requests.some(r => r.x.url.endsWith('/tv/intent/validate')));
        } else {
            assert.equal(check.x.aborted, true);
            check.x.status = 200;
            check.x.responseText = '{"ok":true}';
            late();
        }
        assert.ok(!tv.requests.some(r => r.x.url.includes('/videos/abcdefghi02?')));
    }
});

test('a silent Yatse intent verification expires and a newer choice remains usable', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const registration = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    tv.respond({ok: true, epoch: 'server-a'}, registration);
    const command = {action: 'tube_play', kind: 'video', items: [items[1]], position: 0,
        intentVersion: 7, intentEpoch: 'server-a', tvLocalIntent: ''};
    tv.remote.onCmd(command);
    const check = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent/validate'));
    const late = check.x.onload;
    tv.flush(5000);
    assert.equal(check.x.aborted, true);
    check.x.status = 200;
    check.x.responseText = '{"ok":true}';
    late();
    const requested = () => tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi02?')).length;
    assert.equal(requested(), 0);
    tv.remote.onCmd({...command, intentVersion: 8, tvLocalIntent: registration.body.intent});
    assert.equal(requested(), 1);
});

test('a Yatse selection works after the server restarts following an acknowledged Android cast', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const registration = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    const media = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi01?'));
    tv.respond({ok: true, epoch: 'server-a'}, registration);
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items: [items[1]], position: 0,
        intentVersion: 1, intentEpoch: 'server-b', tvLocalIntent: ''});
    assert.equal(media.x.aborted, true);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi02?')).length, 1);
});

test('a failed Android intent notification is retried for a later Yatse command', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const first = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    first.x.status = 503;
    first.x.responseText = '{}';
    first.x.onload();
    tv.remote.onCmd({action: 'tube_play', kind: 'video', items: [items[1]], position: 0,
        intentVersion: 7, intentEpoch: 'server-a', tvLocalIntent: ''});
    const retry = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    assert.notEqual(retry, first);
    assert.equal(retry.body.intent, first.body.intent);
    tv.respond({ok: true, epoch: 'server-a'}, retry);
    const check = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent/validate'));
    tv.respond({ok: true}, check);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi02?')).length, 1);
});

test('rapid Android selections report the latest intent after an earlier notification completes', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]});
    const first = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'play', id: items[1].id}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    tv.respond({ok: true, epoch: 'server-a'}, first);
    const second = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    assert.notEqual(second.body.intent, first.body.intent);
    assert.match(second.body.intent, /-2$/);
});

test('TV selection waits for an earlier Android intent and can be cancelled with Stop', () => {
    for (const cancel of [false, true]) {
        const tv = screen();
        tv.respond({result: {files: [{label: 'Skladba', filetype: 'file',
            file: 'tizen://tube/music/likes/play/abcdefghi01'}]}});
        tv.flush(80);
        tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[1].id}}]},
            tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
        const intent = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
        tv.press(413);
        tv.press(13);
        const opens = () => tv.requests.filter(r => r.body && r.body.method === 'Player.Open');
        assert.equal(opens().length, 0);
        if (cancel) tv.press(413);
        tv.respond({ok: true, epoch: 'server-a'}, intent);
        assert.equal(opens().length, cancel ? 0 : 1);
        if (!cancel) assert.equal(opens()[0].body.params.item.file, 'tizen://tube/music/likes/play/abcdefghi01');
    }
});

test('TV selection proceeds when Android intent notification is unsupported', () => {
    const tv = screen();
    tv.respond({result: {files: [{label: 'Skladba', filetype: 'file',
        file: 'tizen://tube/music/likes/play/abcdefghi01'}]}});
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[1].id}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    const intent = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    tv.press(413);
    tv.press(13);
    assert.equal(tv.requests.filter(r => r.body && r.body.method === 'Player.Open').length, 0);
    intent.x.status = 404;
    intent.x.responseText = '{}';
    intent.x.onload();
    assert.equal(tv.requests.filter(r => r.body && r.body.method === 'Player.Open').length, 1);
});

test('a silent Android intent does not block a TV selection or revive it after Stop', () => {
    for (const stopped of [false, true]) {
        const tv = screen();
        tv.respond({result: {files: [{label: 'Skladba', filetype: 'file',
            file: 'tizen://tube/music/likes/play/abcdefghi01'}]}});
        tv.flush(80);
        tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[1].id}}]},
            tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
        const intent = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
        const late = intent.x.onload;
        tv.press(413);
        tv.press(13);
        if (stopped) tv.press(413);
        const opens = () => tv.requests.filter(r => r.body && r.body.method === 'Player.Open');
        assert.equal(opens().length, 0);
        tv.flush(5000);
        assert.equal(intent.x.aborted, true);
        assert.equal(opens().length, stopped ? 0 : 1);
        intent.x.status = 200;
        intent.x.responseText = JSON.stringify({ok: true, epoch: 'old'});
        late();
        assert.equal(opens().length, stopped ? 0 : 1);
    }
});

test('only the latest TV selection is sent after an Android notification', () => {
    const tv = screen();
    tv.respond({result: {files: [
        {label: 'First', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi01'},
        {label: 'Second', filetype: 'file', file: 'tizen://tube/music/likes/play/abcdefghi02'},
    ]}});
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[1].id}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    const intent = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    tv.press(413);
    tv.press(13);
    tv.press(40);
    tv.press(13);
    tv.respond({ok: true, epoch: 'server-a'}, intent);
    const opens = tv.requests.filter(r => r.body && r.body.method === 'Player.Open');
    assert.equal(opens.length, 1);
    assert.equal(opens[0].body.params.item.file, 'tizen://tube/music/likes/play/abcdefghi02');
});

test('a newer Android selection cancels a TV selection waiting for notification', () => {
    const tv = screen();
    tv.respond({result: {files: [{label: 'Skladba', filetype: 'file',
        file: 'tizen://tube/music/likes/play/abcdefghi01'}]}});
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    const intent = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    tv.press(413);
    tv.press(13);
    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'play', id: items[1].id}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    tv.respond({ok: true, epoch: 'server-a'}, intent);
    const nextIntent = tv.requests.findLast(r => r.x.url.endsWith('/tv/intent'));
    tv.respond({ok: true, epoch: 'server-a'}, nextIntent);
    assert.equal(tv.requests.filter(r => r.body && r.body.method === 'Player.Open').length, 0);
    assert.equal(tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi02?')).length, 1);
});

test('a TV seek immediately reports the requested position to Android and Yatse', () => {
    const tv = readyAndroidVideo({deferSeek: true});
    tv.press(39);
    assert.equal(tv.remote.getState().time, 45);
    assert.equal(tv.remote.getState().seekPending, true);
    const seeking = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(seeking.body.pos, 45000);
    assert.equal(seeking.body.playing, true);
    tv.flush(250);
    assert.deepEqual(tv.seeks, [45000]);
    tv.press(19);
    tv.respond({}, seeking);
    const paused = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(paused.body.pos, 45000);
    assert.equal(paused.body.playing, false);
    tv.respond({}, paused);
    tv.setPlayerTime(45000);
    tv.seekCallbacks[0]();
    const completed = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(completed.body.pos, 45000);
    assert.equal(completed.body.playing, false);
    assert.equal(tv.remote.getState().seekPending, false);
});

test('an Android seek near the end survives EOF and keeps the phone pause state', () => {
    const tv = readyAndroidVideo({deferSeek: true});
    const reports = () => tv.requests.filter(r => r.x.url.endsWith('/cast/state'));
    const media = () => tv.requests.filter(r => r.x.url.includes('/videos/abcdefghi01?'));
    tv.setPlayerTime(95000);
    tv.progress(95000);
    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'seek', to: 20}}, {cmd: {type: 'pause'}}]},
        tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    const seekReport = reports().at(-1);
    tv.flush(250);
    tv.complete();
    tv.respond({}, seekReport);
    assert.equal(reports().at(-1).body.pos, 20000);
    assert.equal(reports().at(-1).body.ended, false);
    assert.equal(reports().at(-1).body.playing, false);
    tv.flush(1000);
    assert.equal(media().length, 2);
    tv.respond({formatStreams: [progressive], lengthSeconds: 100}, media().at(-1));
    assert.equal(tv.seeks.at(-1), 20000);
    assert.equal(tv.remote.getState().paused, true);
});

test('invalid Android seeks cannot erase the latest valid playback position', () => {
    const tv = readyAndroidVideo();
    const poll = () => tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.flush(80);
    tv.respond({seq: 2, cmds: [{cmd: {type: 'seek', to: 40}},
        {cmd: {type: 'seek', to: 'not-a-position'}}, {cmd: {type: 'seek', d: 'Infinity'}},
        {cmd: {type: 'seek'}}]}, poll());
    assert.equal(tv.remote.getState().time, 40);
    tv.flush(250);
    assert.deepEqual(tv.seeks, [40000]);
    tv.flush(80);
    tv.respond({seq: 3, cmds: [{cmd: {type: 'seek', to: '45'}}]}, poll());
    tv.flush(250);
    assert.deepEqual(tv.seeks, [40000, 45000], 'a numeric string remains supported');
});

test('invalid Android seeks after a selection do not replace its start time', () => {
    const tv = screen();
    tv.flush(80);
    tv.respond({seq: 1, cmds: [{cmd: {type: 'play', id: items[0].id, t: 23}},
        {cmd: {type: 'seek', to: ''}}, {cmd: {type: 'seek', to: false}},
        {cmd: {type: 'seek', d: 'Infinity'}}]}, tv.requests.findLast(r => r.x.url.includes('/cast/wait?')));
    assert.equal(tv.remote.getState().time, 23);
    tv.respond({formatStreams: [progressive], lengthSeconds: 100},
        tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/')));
    assert.deepEqual(tv.seeks, [23000]);
});

test('rapid Android seeks coalesce reports while retaining the latest position', () => {
    const tv = readyAndroidVideo();
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    const before = tv.requests.filter(r => r.x.url.endsWith('/cast/state')).length;
    tv.respond({seq: 2, cmds: [{cmd: {type: 'seek', to: 70}}, {cmd: {type: 'seek', d: 10}}]}, poll);
    const first = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(first.body.pos, 70000);
    assert.equal(tv.remote.getState().time, 80);
    assert.equal(tv.requests.filter(r => r.x.url.endsWith('/cast/state')).length, before + 1);
    tv.respond({}, first);
    const latest = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(latest.body.pos, 80000);
    tv.flush(250);
    assert.deepEqual(tv.seeks, [80000]);
});

test('a completed TubeHaus seek holds the requested time until fresh AVPlay time arrives', () => {
    const tv = readyAndroidVideo({deferSeek: true});
    tv.press(39);
    const pending = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    tv.respond({}, pending);
    tv.flush(250);
    tv.seekCallbacks[0](); // Simulate AVPlay reporting its unchanged position after completion.
    const completed = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(completed.body.pos, 45000);
    assert.equal(tv.remote.getState().time, 45);
    assert.equal(tv.remote.getState().seekPending, false);
    tv.progress(31000); // A queued pre-seek notification must not confirm the old clock.
    assert.equal(tv.remote.getState().time, 45);
    tv.progress(46000);
    assert.equal(tv.remote.getState().time, 46, 'a fresh notification also supersedes the stale getter');
    tv.respond({}, completed);
    tv.setPlayerTime(44000);
    tv.press(19);
    assert.equal(tv.remote.getState().time, 44);
    assert.equal(tv.requests.findLast(r => r.x.url.endsWith('/cast/state')).body.pos, 44000);
});

test('a TubeHaus seek clock hold expires or serves as the resume point on stream failure', () => {
    for (const outcome of ['expiry', 'failure', 'eof']) {
        const tv = readyAndroidVideo({deferSeek: true});
        tv.setPlayerTime(95000);
        tv.progress(95000);
        tv.remote.onCmd({action: 'seek_sec', sec: 20});
        tv.flush(250);
        tv.seekCallbacks[0]();
        assert.equal(tv.remote.getState().time, 20);
        if (outcome === 'expiry') {
            tv.advance(1500);
            assert.equal(tv.remote.getState().time, 95, 'an unchanged clock corrects the display after the grace period');
        } else {
            if (outcome === 'eof') tv.complete();
            else tv.failPlayback();
            assert.equal(tv.remote.getState().time, 20);
            tv.flush(1000);
            const media = tv.requests.findLast(r => r.x.url.includes('/api/v1/videos/abcdefghi01?'));
            tv.respond({formatStreams: [progressive], lengthSeconds: 100}, media);
            assert.deepEqual(tv.seeks, [20000, 20000], 'resume the same item after a stale failure or EOF');
        }
    }
});

test('a new Android selection supersedes an outstanding seek report and timer', () => {
    const tv = readyAndroidVideo();
    tv.press(39);
    const oldReport = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(oldReport.body.pos, 45000);
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.respond({seq: 2, cmds: [{cmd: {type: 'play', id: items[1].id, t: 12}}]}, poll);
    const media = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
    tv.respond({}, oldReport);
    const loading = tv.requests.findLast(r => r.x.url.endsWith('/cast/state'));
    assert.equal(loading.body.v, items[1].id);
    assert.equal(loading.body.pos, 12000);
    tv.flush(250);
    assert.deepEqual(tv.seeks, []);
    tv.respond({}, loading);
    tv.respond({title: 'New clip', formatStreams: [progressive], lengthSeconds: 100}, media);
    assert.deepEqual(tv.seeks, [12000]);
});

test('a silent Android state report yields to the latest clip and a late reply is ignored', () => {
    const tv = readyAndroidVideo();
    const reports = () => tv.requests.filter(r => r.x.url.endsWith('/cast/state'));
    tv.press(39);
    const stalled = reports().at(-1), late = stalled.x.onload;
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.respond({seq: 2, cmds: [{cmd: {type: 'play', id: items[1].id, t: 12}}]}, poll);
    const media = tv.requests.findLast(r => r.x.url.includes('/videos/abcdefghi02?'));
    tv.respond({title: 'New clip', formatStreams: [progressive], lengthSeconds: 100}, media);
    assert.equal(reports().at(-1), stalled);

    tv.flush(9000);
    assert.equal(stalled.x.aborted, true);
    const newest = reports().at(-1);
    assert.equal(newest.body.v, items[1].id);
    assert.equal(newest.body.title, 'New clip');
    stalled.x.status = 200;
    stalled.x.responseText = '{}';
    late();
    tv.press(19);
    assert.equal(reports().at(-1), newest, 'the newer report remains in flight');
    tv.respond({}, newest);
    assert.equal(reports().at(-1).body.playing, false);
});

test('TubeHaus retries the last Android state once after a transient bridge failure', () => {
    for (const ended of [false, true]) {
        const tv = readyAndroidVideo();
        const reports = () => tv.requests.filter(r => r.x.url.endsWith('/cast/state'));
        if (ended) tv.complete();
        else tv.press(413);
        const final = reports().at(-1);
        if (ended) {
            assert.equal(final.body.ended, true);
            assert.equal(final.body.v, items[0].id);
            assert.equal(final.body.playing, false);
        } else assert.deepEqual(final.body, {});
        const count = reports().length;
        final.x.status = 503;
        final.x.onload();
        assert.equal(reports().length, count);
        tv.flush(500);
        const retry = reports().at(-1);
        assert.equal(reports().length, count + 1);
        assert.deepEqual(retry.body, final.body);
        retry.x.ontimeout();
        tv.flush(500);
        assert.equal(reports().length, count + 1);
    }
});

test('a silent Stop report retries once even if the original callback runs late', () => {
    const tv = readyAndroidVideo();
    const reports = () => tv.requests.filter(r => r.x.url.endsWith('/cast/state'));
    tv.press(413);
    const final = reports().at(-1), late = final.x.onload, count = reports().length;
    tv.flush(9000);
    assert.equal(final.x.aborted, true);
    final.x.status = 200;
    final.x.responseText = '{}';
    late();
    tv.flush(500);
    assert.equal(reports().length, count + 1);
    assert.deepEqual(reports().at(-1).body, {});
    tv.flush(9000);
    tv.flush(500);
    assert.equal(reports().length, count + 1);
});

test('a replacement Android clip cancels the scheduled retry of the old Stop report', () => {
    const tv = readyAndroidVideo();
    const reports = () => tv.requests.filter(r => r.x.url.endsWith('/cast/state'));
    tv.press(413);
    reports().at(-1).x.onerror();
    tv.flush(80);
    const poll = tv.requests.findLast(r => r.x.url.includes('/cast/wait?'));
    tv.respond({seq: 2, cmds: [{cmd: {type: 'play', id: items[1].id}}]}, poll);
    const newClip = reports().at(-1);
    assert.equal(newClip.body.v, items[1].id);
    tv.respond({}, newClip);
    const count = reports().length;
    tv.flush(500);
    assert.equal(reports().length, count);
});
