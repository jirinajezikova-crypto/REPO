'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {screen} = require('./tube-harness');

async function run() {
    const endpoint = process.argv[2];
    assert.match(endpoint, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
    const host = 'http://127.0.0.1/*';
    const context = vm.createContext({
        URL, AbortSignal, fetch,
        chrome: {permissions: {contains: async ({origins}) => {
            assert.deepEqual(Array.from(origins), [host]);
            return true;
        }}}
    });
    const extension = path.join(__dirname, '../../Chrome/ZMRD-HAUS-Redirector');
    for (const file of ['common.js', 'device.js']) {
        vm.runInContext(readFileSync(path.join(extension, file), 'utf8'), context);
    }
    async function read(route, body) {
        const response = await fetch(endpoint + route, body === undefined ? {} : {
            method: 'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
        });
        assert.equal(response.status, 200, route);
        return response.json();
    }
    async function rpc(method, params) {
        const reply = await read('/jsonrpc', {jsonrpc:'2.0',id:1,method,params});
        assert.ok(!reply.error, JSON.stringify(reply));
        return reply.result;
    }

    const formats = [{type:'audio/mp4; codecs="mp4a.40.2"',itag:140,url:'/media/aaaaaaaaaaaaaaaaaaaaaaaa'},
        {type:'video/mp4; codecs="avc1.64001F"',itag:136,qualityLabel:'720p',url:'/media/bbbbbbbbbbbbbbbbbbbbbbbb'}];
    let seq = (await read('/tv/poll?since=-1')).seq;
    let stateSeq = 0;
    async function report(tv) {
        const ack = await read('/tv/state',{
            ...tv.remote.getState(),stateSession:'redirector-wire-tv',stateSeq:++stateSeq
        });
        assert.equal(ack.ok,true);
    }
    for (const [url,kind,deviceId,mediaId,seconds] of [
        ['https://music.youtube.com/watch?v=abcdefghim1&t=17s','music',0,'abcdefghim1',17],
        ['https://youtu.be/abcdefghiv1#t=1m30s','video',1,'abcdefghiv1',90]
    ]) {
        const file = context.deviceMedia(url,'tv');
        await context.openOnDevice({endpoint,mode:'tv'},file);
        const poll = await read('/tv/poll?since='+seq);
        seq = poll.seq;
        assert.equal(poll.cmds.length,1);
        const [cmd] = poll.cmds;
        assert.equal(cmd.action,'tube_play');
        assert.equal(cmd.kind,kind);

        const tv = screen({launch:{from:'iptv',cmd},deferPrepare:true});
        tv.setPlayerTime(0);
        const lookup = tv.requests.find(req => req.x.url.includes('/videos/'+mediaId+'?'));
        assert.ok(lookup);
        const title = kind === 'music' ? 'Fixture song' : 'Fixture video';
        tv.respond({adaptiveFormats:formats,lengthSeconds:120,title,author:'Fixture artist'},lookup);
        assert.equal(tv.remote.getState().playing,false);
        assert.equal(tv.remote.getState().tubeLoadingItem.title,title);
        await report(tv);
        assert.equal((await rpc('Player.GetActivePlayers',{}))[0].playerid,deviceId);
        const coverLabel = kind === 'music' ? 'MusicPlayer.Cover' : 'VideoPlayer.Cover';
        const labels = await rpc('XBMC.GetInfoLabels',{labels:['Player.Title',coverLabel]});
        assert.equal(labels['Player.Title'],title);
        assert.match(labels[coverLabel],new RegExp(mediaId));
        assert.match(tv.played[0],new RegExp((kind==='music'?'audio\\.ts':'stream\\.ts')+'\\?start='+seconds+'$'));
        tv.prepareCallbacks[0]();
        tv.flush(0);
        assert.equal(tv.remote.getState().playing,true);
        assert.equal(tv.remote.getState().time,seconds);
        await report(tv);

        const active = await rpc('Player.GetActivePlayers',{});
        assert.equal(active.length,1);
        assert.equal(active[0].playerid,deviceId);
        const result = await rpc('Player.GetItem',{playerid:deviceId,properties:['title','artist','thumbnail']});
        assert.equal(result.item.title,title);
        assert.match(result.item.thumbnail,new RegExp(mediaId));
        const timeline = await rpc('Player.GetProperties',{
            playerid:deviceId,properties:['time','totaltime']
        });
        assert.equal(timeline.time.minutes*60+timeline.time.seconds,seconds);
        assert.equal(timeline.totaltime.minutes,2);
    }
}

run().catch(error => { console.error(error); process.exitCode=1; });
