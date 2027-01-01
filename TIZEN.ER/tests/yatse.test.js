'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function storage() {
    const data = new Map();
    return {
        getItem: key => data.get(key) || null,
        setItem: (key, value) => data.set(key, value),
        removeItem: key => data.delete(key),
    };
}

function loadScript(script, context) {
    if (script === 'trakt.js' && context.LAN_YATSE_PREVIEW === undefined) context.LAN_YATSE_PREVIEW = true;
    vm.runInContext(fs.readFileSync(require.resolve('../' + script), 'utf8'), context);
}

test('first match is opt-in and saved across page loads', () => {
    const localStorage = storage();
    let context = vm.createContext({localStorage});
    loadScript('yatse.js', context);
    assert.equal(context.yatse.mode(), 'search');
    context.yatse.toggleMode();
    context = vm.createContext({localStorage});
    loadScript('yatse.js', context);
    assert.equal(context.yatse.mode(), 'auto');
});

test('auto play requires the title plus the exact episode, including specials', () => {
    const ctx = vm.createContext({});
    loadScript('yatse.js', ctx);
    const show = {title: 'Příběh', altTitle: 'A Story', isSeries: true, season: 2, episode: 1};
    for (const title of ['Pribeh S02E01 - 1080p', 'A.Story.2x01.720p']) {
        assert.equal(ctx.yatse.canAutoplay(show, {title}), true, title);
    }
    for (const title of ['A Story S01E01', 'A Story S02E10', 'A Story S02E01E02',
        'A Story S02E01-E03', 'Other story S02E01', 'A Story S02E01 Trailer', 'A Story S02']) {
        assert.equal(ctx.yatse.canAutoplay(show, {title}), false, title);
    }
    assert.equal(ctx.yatse.canAutoplay({...show, season: 0}, {title: 'Příběh S00E01'}), true);
});

test('autoplay accepts titles containing trailer or review but rejects actual extras', () => {
    const ctx = vm.createContext({});
    loadScript('yatse.js', ctx);
    const show = {title: 'Trailer Park Boys', isSeries: true, season: 2, episode: 1};
    assert.equal(ctx.yatse.canAutoplay(show, {title: 'Trailer Park Boys S02E01 CZ 1080p'}), true);
    assert.equal(ctx.yatse.canAutoplay(show, {title: 'Trailer Park Boys S02E02 CZ 1080p'}), false);
    assert.equal(ctx.yatse.canAutoplay(show, {title: 'Trailer Park Boys S02E01 Trailer'}), false);
    assert.equal(ctx.yatse.canAutoplay(show, {title: 'Trailer Park Boys S02E01E02 CZ'}), false);
    const movie = {title: 'Review', year: '2020', isSeries: false};
    assert.equal(ctx.yatse.canAutoplay(movie, {title: 'Review 2020 CZ 1080p'}), true);
    assert.equal(ctx.yatse.canAutoplay(movie, {title: 'Review 2020 trailer'}), false);
    assert.equal(ctx.yatse.canAutoplay(movie, {title: 'Review 2021 CZ 1080p'}), false);
});

test('slash and typographic dashes do not turn double episodes into exact matches', () => {
    const ctx = vm.createContext({});
    loadScript('yatse.js', ctx);
    const show = {title: 'Series', isSeries: true, season: 2, episode: 1};
    for (const title of ['Series S02E01/E02', 'Series S02E01 / 02', 'Series S02E01–E02',
        'Series S02E01 — 02', 'Series 2x01/02']) {
        assert.equal(ctx.yatse.episodeInfo(title), null, title);
        assert.equal(ctx.yatse.canAutoplay(show, {title}), false, title);
    }
    for (const title of ['Series S02E01 / CZ 1080p', 'Series S02E01 — CZ dabing',
        'Series S02E01 / 1080p']) {
        assert.equal(ctx.yatse.canAutoplay(show, {title}), true, title);
    }
});

test('conjunctions and punctuation do not turn combined episodes into exact matches', () => {
    const ctx=vm.createContext({});
    loadScript('yatse.js',ctx);
    const show={title:'Series',isSeries:true,season:2,episode:1};
    for(const title of ['Series S02E01 & E02', 'Series S02E01, E02', 'Series S02E01; 02',
        'Series S02E01 a E02', 'Series S02E01 až E02', 'Series S02E01 and E02',
        'Series S02E01 to E02', 'Series 2x01 & 02']) {
        assert.equal(ctx.yatse.episodeInfo(title),null,title);
        assert.equal(ctx.yatse.canAutoplay(show,{title}),false,title);
    }
    for(const title of ['Series S02E01, CZ 720p', 'Series S02E01 & CZ 1080p',
        'Series S02E01 a 1080p', 'Series S02E01 — CZ dabing']) {
        assert.equal(ctx.yatse.episodeMatch(title,2,1),true,title);
        assert.equal(ctx.yatse.canAutoplay(show,{title}),true,title);
    }
});

test('shared episode results put matching titles before other shows with Czech dubbing', () => {
    const ctx = vm.createContext({});
    loadScript('yatse.js', ctx);
    const media = {title: 'Příběh', altTitle: 'A Story', year: 2020, isSeries: true, season: 2, episode: 1};
    const rows = ['Other Story S02E01 CZ dabing', 'A Story 2021 S02E01 CZ dabing',
        'A Story S02E01', 'Příběh S02E01 CZ dabing'].map(title => ({title}));
    const sorted = ctx.yatse.rankSearchRows(rows, media, '');
    assert.deepEqual(Array.from(sorted, row => row.title), [rows[3].title, rows[2].title, rows[0].title, rows[1].title]);
});

test('a remake, sequel and trailer are not selected for the original movie', () => {
    const ctx = vm.createContext({});
    loadScript('yatse.js', ctx);
    const movie = {title: 'Příběh', altTitle: 'A Story', year: '2008'};
    assert.equal(ctx.yatse.canAutoplay(movie, {title: 'A.Story.2008.1080p.CZ'}), true);
    assert.equal(ctx.yatse.canAutoplay(movie, {title: 'A Story 2008 Český dabing'}), true);
    for (const title of ['A Story 2009', 'A Story 2 2008', 'A Story trailer']) {
        assert.equal(ctx.yatse.canAutoplay(movie, {title}), false);
    }
});

test('Trakt recognizes explicit season-zero specials without guessing missing episodes', () => {
    const ctx = vm.createContext({localStorage: storage()});
    loadScript('trakt.js', ctx);
    for (const title of ['Series S00E01', 'Series 0x01']) {
        const parsed = ctx.trakt.parseTitle(title);
        assert.equal(parsed.isSeries, true, title);
        assert.equal(parsed.season, 0);
        assert.equal(parsed.episode, 1);
    }
    assert.equal(ctx.trakt.parseTitle('Series S02E01').isSeries, true);
    assert.equal(ctx.trakt.parseTitle('A movie 2020').isSeries, false);
    assert.equal(ctx.trakt.parseTitle('Series S00E00').isSeries, false);
    let missing;
    ctx.trakt.resolveMedia({title: 'Series', isSeries: true, episode: 1, traktIds: {trakt: 42}},
        value => { missing = value; });
    assert.equal(missing.season, null);
});

test('Trakt scrobbles season-zero episodes and rejects missing or invalid numbers', () => {
    const localStorage = storage(), requests = [];
    localStorage.setItem('traktAuth', JSON.stringify({access_token: 'fixture', created_at: Math.floor(Date.now() / 1000), expires_in: 86400}));
    function Xhr() {
        this.open = (method, url) => { this.method = method; this.url = url; };
        this.setRequestHeader = () => {};
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
    }
    const ctx = vm.createContext({localStorage, XMLHttpRequest: Xhr});
    loadScript('trakt.js', ctx);
    const special = {traktType: 'show', traktIds: {trakt: 42}, season: 0, episode: 1};
    let result;
    ctx.trakt.scrobble('start', special, 25, ok => { result = ok; });
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, /\/scrobble\/start$/);
    assert.equal(requests[0].body.episode.season, 0);
    assert.equal(requests[0].body.episode.number, 1);
    requests[0].status = 200;
    requests[0].responseText = '{}';
    requests[0].onload();
    assert.equal(result, true);
    ctx.trakt.scrobble('pause', {...special, season: '0', episode: '01'}, 25, () => {});
    assert.equal(requests[1].body.episode.season, 0);
    assert.equal(requests[1].body.episode.number, 1);
    for (const bad of [undefined, null, '', -1, 'bad']) {
        let accepted;
        ctx.trakt.scrobble('pause', {...special, season: bad}, 25, ok => { accepted = ok; });
        assert.equal(accepted, false, String(bad));
    }
    for (const bad of [undefined, null, 0, -1, 'bad']) {
        let accepted;
        ctx.trakt.scrobble('pause', {...special, episode: bad}, 25, ok => { accepted = ok; });
        assert.equal(accepted, false, String(bad));
    }
    assert.equal(requests.length, 2);
});

test('Trakt show lookup and cache retain explicit special numbers without inventing a season', () => {
    const requests = [];
    function Xhr() {
        this.open = (method, url) => { this.method = method; this.url = url; };
        this.setRequestHeader = () => {};
        this.send = () => requests.push(this);
    }
    const ctx = vm.createContext({localStorage: storage(), XMLHttpRequest: Xhr});
    loadScript('trakt.js', ctx);
    let found;
    ctx.trakt.resolveMedia({title: 'Series', isSeries: true, season: 0, episode: 1}, result => { found = result; });
    assert.match(requests[0].url, /\/search\/show\?query=Series/);
    requests[0].status = 200;
    requests[0].responseText = JSON.stringify([{type: 'show', score: 1, show: {title: 'Series', ids: {trakt: 42}}}]);
    requests[0].onload();
    assert.equal(found.traktType, 'show');
    assert.equal(found.season, 0);
    assert.equal(found.episode, 1);
    let missing;
    ctx.trakt.resolveMedia({title: 'Series', isSeries: true, episode: 1}, result => { missing = result; });
    assert.equal(missing.season, null);
    assert.equal(ctx.trakt.hasEpisode(missing), false);
    assert.equal(requests.length, 1);
});

function scrobbleFixture(timers = {clearTimeout() {}}) {
    const localStorage = storage(), requests = [];
    localStorage.setItem('traktAuth', JSON.stringify({access_token: 'fixture', created_at: Math.floor(Date.now() / 1000), expires_in: 86400}));
    function Xhr() {
        this.headers = {};
        this.open = (method, url) => { this.method = method; this.url = url; };
        this.setRequestHeader = (key, value) => { this.headers[key] = value; };
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
        this.abort = () => { this.aborted = true; };
    }
    const ctx = vm.createContext({localStorage, XMLHttpRequest: Xhr, ...timers});
    loadScript('trakt.js', ctx);
    return {trakt: ctx.trakt, localStorage, requests, finish(request, status, data = {}) {
        request.status = status;
        request.responseText = JSON.stringify(data);
        request.onload();
    }};
}

test('a failed or malformed Trakt search can be retried while empty results remain cached', () => {
    for (const [status, data] of [[503, {}], [200, {unexpected: true}]]) {
        const fx = scrobbleFixture(), info = {title: 'Fixture', isSeries: false};
        let first, error, second;
        fx.trakt.resolveMedia(info, (result, err) => { first = result; error = err; });
        fx.finish(fx.requests[0], status, data);
        assert.equal(first, null);
        assert.ok(error);
        fx.trakt.resolveMedia(info, result => { second = result; });
        assert.equal(fx.requests.length, 2);
        fx.finish(fx.requests[1], 200, [{type: 'movie', movie: {title: 'Fixture', ids: {trakt: 42}}}]);
        assert.equal(second.traktIds.trakt, 42);
    }
    const fx = scrobbleFixture(), info = {title: 'Missing', isSeries: false};
    let result = 'pending', error = 'pending';
    fx.trakt.resolveMedia(info, (value, err) => { result = value; error = err; });
    fx.finish(fx.requests[0], 200, []);
    assert.equal(result, null);
    assert.equal(error, undefined);
    fx.trakt.resolveMedia(info, () => {});
    assert.equal(fx.requests.length, 1);
});

test('an alternate-title miss still falls back to the original title', () => {
    const fx = scrobbleFixture();
    let result;
    fx.trakt.resolveMedia({title: 'Original', altTitle: 'Alternate', isSeries: false}, value => { result = value; });
    assert.match(fx.requests[0].url, /query=Alternate/);
    fx.finish(fx.requests[0], 200, []);
    assert.match(fx.requests[1].url, /query=Original/);
    fx.finish(fx.requests[1], 200, [{type: 'movie', movie: {title: 'Original', ids: {trakt: 42}}}]);
    assert.equal(result.traktIds.trakt, 42);
});

test('watchlist and favorite report a Trakt outage and allow the next attempt', () => {
    for (const method of ['toggleWatchlist', 'toggleFavorite']) {
        const fx = scrobbleFixture(), item = {n: 'Fixture', y: '2020'};
        let error = null;
        fx.trakt[method](item, true, result => { error = result; });
        fx.finish(fx.requests[0], 503);
        assert.equal(error.status, 503);
        assert.equal(fx.requests.length, 1);
        fx.trakt[method](item, true, () => {});
        fx.finish(fx.requests[1], 200, [{type: 'movie', movie: {title: 'Fixture', year: 2020, ids: {trakt: 42}}}]);
        assert.match(fx.requests[2].url, /\/sync\/(watchlist|favorites)$/);
    }
});

test('a delayed title lookup cannot write a watchlist or favorite after sign out', () => {
    for (const method of ['toggleWatchlist','toggleFavorite']) {
        const fx=scrobbleFixture(); let result;
        fx.trakt[method]({n:'Fixture Movie',y:'2020'},true,err=>{result=err;});
        const lookup=fx.requests[0];
        fx.trakt.signOut();
        fx.localStorage.setItem('traktAuth',JSON.stringify({access_token:'other-fixture',created_at:Math.floor(Date.now()/1000),expires_in:86400}));
        fx.finish(lookup,200,[{type:'movie',score:100,movie:{title:'Fixture Movie',year:2020,ids:{trakt:42}}}]);
        assert.ok(result && result.error);
        assert.equal(fx.requests.filter(r=>/\/sync\/(watchlist|favorites)/.test(r.url)).length,0);
    }
});

test('a title rejected by Trakt is not reported as added to the watchlist', () => {
    const fx=scrobbleFixture(); let result;
    fx.trakt.toggleWatchlist({n:'Fixture',traktIds:{trakt:42}},true,err=>{result=err;});
    fx.finish(fx.requests[0],200,{not_found:{movies:[{ids:{trakt:42}}]}});
    assert.ok(result && result.error);
});

test('watchlist addition sends the correct movie or show identifier', () => {
    for (const series of [false,true]) {
        const fx=scrobbleFixture(); let result='pending';
        fx.trakt.toggleWatchlist({n:'Fixture',series,traktIds:{trakt:42}},true,err=>{result=err;});
        const req=fx.requests[0], kind=series?'shows':'movies';
        assert.match(req.url,/\/sync\/watchlist$/);
        assert.equal(req.body[kind][0].ids.trakt,42);
        fx.finish(req,201,{added:{[kind]:1},not_found:{movies:[],shows:[]}});
        assert.equal(result,null);
    }
});

test('watchlist lookup rejects a different year or media type before writing', () => {
    for (const candidate of [
        {type:'movie',movie:{title:'Film',year:2000,ids:{trakt:1}}},
        {type:'show',show:{title:'Film',year:2020,ids:{trakt:2}}},
    ]) {
        const fx=scrobbleFixture(); let result;
        fx.trakt.toggleWatchlist({n:'Film',y:'2020',series:false},true,err=>{result=err;});
        fx.finish(fx.requests[0],200,[candidate]);
        assert.ok(result && result.error);
        assert.equal(fx.requests.filter(r=>/\/sync\/watchlist/.test(r.url)).length,0);
    }
});

test('watchlist accepts a translated title with matching year and type', () => {
    const fx=scrobbleFixture(); let result='pending';
    fx.trakt.toggleWatchlist({n:'Český název',y:'2020',series:false},true,err=>{result=err;});
    fx.finish(fx.requests[0],200,[{type:'movie',movie:{title:'Original Title',year:2020,ids:{trakt:42}}}]);
    assert.equal(fx.requests[1].body.movies[0].ids.trakt,42);
    fx.finish(fx.requests[1],201,{added:{movies:1}});
    assert.equal(result,null);
});

test('watchlist allows one-year differences, missing years and established IDs', () => {
    for (const year of [2019,0]) {
        const fx=scrobbleFixture();
        fx.trakt.toggleWatchlist({n:'Film',y:'2020'},true,()=>{});
        fx.finish(fx.requests[0],200,[{type:'movie',movie:{title:'Film',year,ids:{trakt:42}}}]);
        assert.match(fx.requests[1].url,/\/sync\/watchlist$/);
    }
    const fx=scrobbleFixture();
    fx.trakt.toggleWatchlist({n:'Film',y:'2020',traktIds:{trakt:42}},true,()=>{});
    assert.match(fx.requests[0].url,/\/sync\/watchlist$/);
});

test('failed scrobbles can be retried without a false success', () => {
    const fx = scrobbleFixture(), media = {traktType: 'movie', traktIds: {trakt: 42}};
    let first, second;
    fx.trakt.scrobble('start', media, 20, ok => { first = ok; });
    fx.finish(fx.requests[0], 503);
    assert.equal(first, false);
    fx.trakt.scrobble('start', media, 20, ok => { second = ok; });
    assert.equal(fx.requests.length, 2);
    assert.equal(second, undefined);
    fx.finish(fx.requests[1], 201);
    assert.equal(second, true);
    let duplicate;
    fx.trakt.scrobble('start', media, 20, ok => { duplicate = ok; });
    assert.equal(duplicate, true);
    assert.equal(fx.requests.length, 2);
});

test('identical in-flight scrobbles share the actual response', () => {
    const fx = scrobbleFixture(), media = {traktType: 'movie', traktIds: {trakt: 42}}, results = [];
    fx.trakt.scrobble('start', media, 20, ok => results.push(ok));
    fx.trakt.scrobble('start', media, 20, ok => results.push(ok));
    assert.equal(fx.requests.length, 1);
    assert.deepEqual(results, []);
    fx.finish(fx.requests[0], 503);
    assert.deepEqual(results, [false, false]);
});

test('different TMDB-only titles are not treated as duplicate scrobbles', () => {
    const fx = scrobbleFixture();
    fx.trakt.scrobble('start', {traktType: 'movie', traktIds: {tmdb: 123}}, 20);
    fx.finish(fx.requests[0], 200);
    fx.trakt.scrobble('start', {traktType: 'movie', traktIds: {tmdb: 456}}, 20);
    assert.equal(fx.requests.length, 2);
    assert.equal(fx.requests[1].body.movie.ids.tmdb, 456);
});

test('a late failure cannot erase a newer scrobble after pause and resume', () => {
    const fx = scrobbleFixture(), media = {traktType: 'movie', traktIds: {trakt: 42}}, results = [];
    fx.trakt.scrobble('start', media, 20, ok => results.push(['first', ok]));
    fx.trakt.scrobble('pause', media, 20, ok => results.push(['pause', ok]));
    fx.trakt.scrobble('start', media, 20, ok => results.push(['last', ok]));
    assert.equal(fx.requests.length, 3);
    fx.finish(fx.requests[2], 200);
    fx.finish(fx.requests[0], 503);
    let duplicate;
    fx.trakt.scrobble('start', media, 20, ok => { duplicate = ok; });
    assert.equal(duplicate, true);
    assert.equal(fx.requests.length, 3);
    assert.deepEqual(results, [['last', true], ['first', false]]);
});

test('signing out cancels old scrobble callbacks and isolates the new account', () => {
    const fx = scrobbleFixture(), oldMedia = {traktType: 'movie', traktIds: {trakt: 42}}, results = [];
    fx.trakt.scrobble('start', oldMedia, 20, ok => results.push(['old start', ok]));
    fx.trakt.scrobble('stop', oldMedia, 90, ok => results.push(['old stop', ok]));
    const oldRequest = fx.requests[0], oldStop = fx.requests[1];
    fx.trakt.signOut();
    assert.deepEqual(results, [['old start', false], ['old stop', false]]);
    fx.localStorage.setItem('traktAuth', JSON.stringify({access_token: 'new-fixture', refresh_token: 'new-refresh', created_at: Math.floor(Date.now() / 1000), expires_in: 86400}));
    fx.trakt.scrobble('start', oldMedia, 20, ok => results.push(['new start', ok]));
    const newRequest = fx.requests.findLast(r => r.url.endsWith('/scrobble/start'));
    assert.ok(newRequest);
    assert.notEqual(newRequest, oldRequest);
    assert.equal(newRequest.headers.Authorization, 'Bearer new-fixture');
    const requestCount = fx.requests.length;
    fx.finish(oldRequest, 401);
    oldStop.onerror();
    assert.equal(fx.requests.length, requestCount, 'old request must not retry with the new account');
    fx.finish(newRequest, 200);
    assert.deepEqual(results, [['old start', false], ['old stop', false], ['new start', true]]);
    assert.equal(fx.requests.filter(r => r.url.endsWith('/oauth/token')).length, 0);
});

test('a late token refresh cannot restore an account after sign out', () => {
    const fx = scrobbleFixture(), results = [];
    fx.localStorage.setItem('traktAuth', JSON.stringify({access_token: 'old-fixture', refresh_token: 'old-refresh', created_at: 1, expires_in: 1}));
    fx.trakt.scrobble('start', {traktType: 'movie', traktIds: {trakt: 42}}, 20, ok => results.push(ok));
    const refresh = fx.requests.find(r => r.url.endsWith('/oauth/token'));
    assert.ok(refresh);
    fx.trakt.signOut();
    fx.localStorage.setItem('traktAuth', JSON.stringify({access_token: 'new-fixture', created_at: Math.floor(Date.now() / 1000), expires_in: 86400}));
    fx.finish(refresh, 200, {access_token: 'refreshed-old', refresh_token: 'old-refresh'});
    assert.equal(JSON.parse(fx.localStorage.getItem('traktAuth')).access_token, 'new-fixture');
    assert.deepEqual(results, [false]);
    assert.equal(fx.requests.filter(r => r.url.endsWith('/scrobble/start')).length, 0);
});

test('a late authenticated lookup cannot refresh or retry under a new account', () => {
    const fx = scrobbleFixture();
    let result = 'pending';
    fx.trakt.getShowNextEpisode(42, value => { result = value; });
    const oldRequest = fx.requests.find(r => r.url.includes('/shows/42/progress/watched'));
    assert.ok(oldRequest);
    fx.trakt.signOut();
    fx.localStorage.setItem('traktAuth', JSON.stringify({access_token: 'new-fixture', refresh_token: 'new-refresh', created_at: Math.floor(Date.now() / 1000), expires_in: 86400}));
    fx.finish(oldRequest, 401);
    assert.equal(result, null);
    assert.equal(fx.requests.filter(r => r.url.endsWith('/oauth/token')).length, 0);
    assert.equal(fx.requests.filter(r => r.url.includes('/shows/42/progress/watched')).length, 1);
});

test('refreshing the same Trakt session keeps the waiting scrobble', () => {
    const fx = scrobbleFixture(), results = [];
    fx.localStorage.setItem('traktAuth', JSON.stringify({access_token: 'old-fixture', refresh_token: 'old-refresh', created_at: 1, expires_in: 1}));
    fx.trakt.scrobble('start', {traktType: 'movie', traktIds: {trakt: 42}}, 20, ok => results.push(ok));
    const refresh = fx.requests.find(r => r.url.endsWith('/oauth/token'));
    fx.finish(refresh, 200, {access_token: 'refreshed', refresh_token: 'new-refresh', created_at: Math.floor(Date.now() / 1000), expires_in: 86400});
    const scrobble = fx.requests.find(r => r.url.endsWith('/scrobble/start'));
    assert.ok(scrobble);
    assert.equal(scrobble.headers.Authorization, 'Bearer refreshed');
    fx.finish(scrobble, 200);
    assert.deepEqual(results, [true]);
});

test('concurrent scrobbles in one session share the same token refresh', () => {
    const fx = scrobbleFixture(), results = [];
    fx.localStorage.setItem('traktAuth', JSON.stringify({access_token: 'old-fixture', refresh_token: 'old-refresh', created_at: 1, expires_in: 1}));
    const media = {traktType: 'movie', traktIds: {trakt: 42}};
    fx.trakt.scrobble('start', media, 20, ok => results.push(['start', ok]));
    fx.trakt.scrobble('pause', media, 20, ok => results.push(['pause', ok]));
    const refreshes = fx.requests.filter(r => r.url.endsWith('/oauth/token'));
    assert.equal(refreshes.length, 1);
    fx.finish(refreshes[0], 200, {access_token: 'refreshed', created_at: Math.floor(Date.now() / 1000), expires_in: 86400});
    const scrobbles = fx.requests.filter(r => r.url.includes('/scrobble/'));
    assert.equal(scrobbles.length, 2);
    assert.ok(scrobbles.every(r => r.headers.Authorization === 'Bearer refreshed'));
    scrobbles.forEach(request => fx.finish(request, 200));
    assert.deepEqual(results, [['start', true], ['pause', true]]);
});

test('a new account can refresh while the old account refresh is still pending', () => {
    const fx = scrobbleFixture(), results = [];
    fx.localStorage.setItem('traktAuth', JSON.stringify({access_token: 'old-fixture', refresh_token: 'old-refresh', created_at: 1, expires_in: 1}));
    fx.trakt.scrobble('start', {traktType: 'movie', traktIds: {trakt: 42}}, 20, ok => results.push(['old', ok]));
    const oldRefresh = fx.requests.find(r => r.url.endsWith('/oauth/token'));
    fx.trakt.signOut();
    fx.localStorage.setItem('traktAuth', JSON.stringify({access_token: 'new-fixture', refresh_token: 'new-refresh', created_at: 1, expires_in: 1}));
    fx.trakt.scrobble('start', {traktType: 'movie', traktIds: {trakt: 43}}, 20, ok => results.push(['new', ok]));
    const refreshes = fx.requests.filter(r => r.url.endsWith('/oauth/token'));
    assert.equal(refreshes.length, 2);
    const newRefresh = refreshes[1];
    assert.equal(newRefresh.body.refresh_token, 'new-refresh');
    fx.finish(newRefresh, 200, {access_token: 'new-refreshed', created_at: Math.floor(Date.now() / 1000), expires_in: 86400});
    const scrobble = fx.requests.find(r => r.url.endsWith('/scrobble/start'));
    assert.equal(scrobble.headers.Authorization, 'Bearer new-refreshed');
    fx.finish(oldRefresh, 200, {access_token: 'old-refreshed'});
    assert.equal(JSON.parse(fx.localStorage.getItem('traktAuth')).access_token, 'new-refreshed');
    fx.finish(scrobble, 200);
    assert.deepEqual(results, [['old', false], ['new', true]]);
});

test('Trakt session sync preserves a monotonic identity across TV pages', () => {
    const sessionStorage = storage(), localStorage = storage(), requests = [];
    function Xhr() {
        this.headers = {};
        this.open = (method, url) => { this.method = method; this.url = new URL(url); };
        this.setRequestHeader = (key, value) => { this.headers[key] = value; };
        this.abort = () => {};
        this.send = body => { this.body = body; requests.push(this); };
    }
    const globals = {window: {}, sessionStorage, localStorage, XMLHttpRequest: Xhr,
        setTimeout: () => 1, setInterval: () => 1, clearTimeout() {}, clearInterval() {}};
    localStorage.setItem('traktAuth', JSON.stringify({access_token: 'fixture', created_at: Math.floor(Date.now() / 1000), expires_in: 86400}));
    let ctx = vm.createContext({...globals});
    loadScript('trakt.js', ctx);
    ctx.trakt.startRemote({getState: () => ({page: 'iptv'}), onCmd() {}});
    ctx.trakt.signOut();
    localStorage.setItem('traktAuth', JSON.stringify({access_token: 'new-fixture', created_at: Math.floor(Date.now() / 1000), expires_in: 86400}));
    ctx = vm.createContext({...globals});
    loadScript('trakt.js', ctx);
    ctx.trakt.startRemote({getState: () => ({page: 'play'}), onCmd() {}});
    const syncs = requests.filter(r => r.url.pathname === '/trakt/session');
    assert.equal(syncs.length, 3);
    const identity = syncs[0].url.searchParams.get('sync');
    assert.ok(identity);
    assert.deepEqual(syncs.map(r => r.url.searchParams.get('sync')), [identity, identity, identity]);
    assert.deepEqual(syncs.map(r => Number(r.url.searchParams.get('seq'))), [1, 2, 3]);
});

test('the shared bridge coalesces absolute audio writes while preserving command order even when idle', () => {
    let volume = 32, muted = false;
    const requests = [], audioWrites = [];
    function Xhr() {
        this.open = (method, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.abort = () => {};
        this.send = body => { requests.push({request: this, body: body ? JSON.parse(body) : null}); };
    }
    const ctx = vm.createContext({
        window: {tizen: {tvaudiocontrol: {
            getVolume: () => volume, isMute: () => muted,
            setVolume: value => { volume = value; audioWrites.push(['volume', value]); },
            setMute: value => { muted = value; audioWrites.push(['mute', value]); },
        }}},
        localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout: () => 1, setInterval: () => 1, clearTimeout: () => {}, clearInterval: () => {},
    });
    loadScript('trakt.js', ctx);
    const otherCommands = [];
    ctx.trakt.startRemote({getState: () => ({page: 'iptv', playing: false}), onCmd: cmd => otherCommands.push([cmd.code, volume, muted])});
    const poll = requests.find(x => x.request.url.pathname === '/tv/poll').request;
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 6, cmds: [
        {action: 'volume', volume: 33, seq: 1}, {action: 'volume', volume: 34, seq: 2},
        {action: 'key', code: 457, seq: 3}, {action: 'volume', volume: 35, seq: 4},
        {action: 'mute', muted: false, seq: 5}, {action: 'mute', muted: true, seq: 6},
    ]});
    poll.onload();
    assert.deepEqual(otherCommands, [[457, 34, false]]);
    assert.deepEqual(audioWrites, [['volume', 34], ['volume', 35], ['mute', true]]);
    const reports = () => requests.filter(x => x.request.url.pathname === '/tv/state');
    assert.equal(reports().length, 1);
    reports()[0].request.status = 200;
    reports()[0].request.onload();
    assert.equal(reports().length, 2);
    const {stateSession, stateSeq, ...state} = reports()[1].body;
    assert.equal(stateSession, reports()[0].body.stateSession);
    assert.equal(stateSeq, 2);
    assert.deepEqual(state, {page: 'iptv', playing: false, novaEnabled: true, volume: 35, muted: true, audioSeq: 6});
});

test('audio state reports retain their command sequence when only one TV getter works', () => {
    for (const failing of ['volume', 'muted']) {
        const requests = [];
        let volume = 32, muted = false;
        function Xhr() {
            this.open = (_method, url) => { this.url = new URL(url); };
            this.setRequestHeader = () => {};
            this.abort = () => {};
            this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
        }
        const audio = {
            getVolume() { if (failing === 'volume') throw Error('unsupported'); return volume; },
            isMute() { if (failing === 'muted') throw Error('unsupported'); return muted; },
            setVolume(value) { volume = value; }, setMute(value) { muted = value; },
        };
        const ctx = vm.createContext({window:{tizen:{tvaudiocontrol:audio}},
            sessionStorage:storage(), localStorage:storage(), XMLHttpRequest:Xhr,
            setTimeout:() => 1, setInterval:() => 1, clearTimeout() {}, clearInterval() {}});
        loadScript('trakt.js', ctx);
        ctx.trakt.startRemote({syncTrakt:false, getState:() => ({page:'iptv'}), onCmd() {}});
        const first = requests.find(x => x.url.pathname === '/tv/state');
        const poll = requests.find(x => x.url.pathname === '/tv/poll');
        const cmd = failing === 'volume' ? {action:'mute', muted:true, seq:1} : {action:'volume', volume:45, seq:1};
        poll.status = 200;
        poll.responseText = JSON.stringify({baseline:0, seq:1, epoch:'test-epoch', cmds:[cmd]});
        poll.onload();
        first.status = 200;
        first.onload();
        const last = requests.filter(x => x.url.pathname === '/tv/state').at(-1).body;
        assert.equal(last.audioSeq, 1);
        assert.equal(last.epoch, 'test-epoch');
        if (failing === 'volume') { assert.equal(last.muted, true); assert.equal('volume' in last, false); }
        else { assert.equal(last.volume, 45); assert.equal('muted' in last, false); }
    }
});

test('a freshly started TV reports its actual audio state from the new server cursor without replaying old commands', () => {
    const requests = [], writes = [];
    function Xhr() {
        this.open = (_method, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
    }
    const ctx = vm.createContext({
        window: {tizen: {tvaudiocontrol: {getVolume: () => 27, isMute: () => true,
            setVolume: v => writes.push(v), setMute: v => writes.push(v)}}},
        sessionStorage: storage(), localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout: () => 1, setInterval: () => 1, clearTimeout() {}, clearInterval() {},
    });
    loadScript('trakt.js', ctx);
    ctx.trakt.startRemote({syncTrakt: false, getState: () => ({page: 'iptv'}), onCmd() {}});
    const initial = requests.find(x => x.url.pathname === '/tv/state');
    const poll = requests.find(x => x.url.pathname === '/tv/poll');
    assert.equal(poll.url.searchParams.get('since'), '-1');
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 17, epoch: 'bridge-epoch', cmds: []});
    poll.onload();
    initial.status = 200;
    initial.onload();
    const state = requests.at(-1).body;
    assert.deepEqual([state.volume, state.muted, state.audioSeq, state.epoch], [27, true, 17, 'bridge-epoch']);
    assert.deepEqual(writes, []);
});

test('the initial Yatse poll names the announced session and acknowledges only the supplied audio baseline', () => {
    const requests = [], delivered = [];
    function Xhr() {
        this.open = (_method, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
    }
    const ctx = vm.createContext({
        window: {tizen: {tvaudiocontrol: {getVolume: () => 42, isMute: () => false}}},
        sessionStorage: storage(), localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout: () => 1, setInterval: () => 1, clearTimeout() {}, clearInterval() {},
    });
    loadScript('trakt.js', ctx);
    ctx.trakt.startRemote({syncTrakt: false, getState: () => ({page: 'iptv', playSession: 'play-1'}),
        onCmd: cmd => delivered.push(cmd.code)});
    const initial = requests.find(x => x.url.pathname === '/tv/state');
    const poll = requests.find(x => x.url.pathname === '/tv/poll');
    assert.equal(poll.url.searchParams.get('stateSession'), initial.body.stateSession);
    poll.status = 200;
    poll.responseText = JSON.stringify({baseline: 9, seq: 10, epoch: 'bridge-epoch', cmds: [{action: 'key', code: 413, seq: 10}]});
    poll.onload();
    initial.status = 200;
    initial.onload();
    const state = requests.at(-1).body;
    assert.deepEqual(delivered, [413]);
    assert.deepEqual([state.audioSeq, state.commandSeq, state.epoch], [9, 10, 'bridge-epoch']);
});

test('page navigation leaves the next command for the new page', () => {
    const sessionStorage = storage();
    const localStorage = storage();
    const requests = [];
    function Xhr() {
        this.open = (method, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.abort = () => {};
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
    }
    const globals = {sessionStorage, localStorage, XMLHttpRequest: Xhr,
        setTimeout: () => 1, setInterval: () => 1, clearTimeout: () => {}, clearInterval: () => {}};
    let ctx = vm.createContext(globals);
    loadScript('trakt.js', ctx);
    const delivered = [];
    ctx.trakt.startRemote({getState: () => ({page: 'iptv'}), onCmd: cmd => {
        delivered.push(cmd.seq);
        ctx.trakt.stopRemote();
    }});
    const poll = requests.find(x => x.url.pathname === '/tv/poll');
    poll.status = 200;
    poll.responseText = JSON.stringify({epoch: 'new', seq: 4, cmds: [
        {action: 'search', title: 'Series', seq: 3}, {action: 'key', code: 415, seq: 4},
    ]});
    poll.onload();
    assert.deepEqual(delivered, [3]);
    const previousReport = requests.find(x => x.url.pathname === '/tv/state');
    assert.equal(previousReport.onload, null);
    ctx = vm.createContext({...globals});
    loadScript('trakt.js', ctx);
    ctx.trakt.startRemote({getState: () => ({page: 'play'}), onCmd: cmd => delivered.push(cmd.seq)});
    const currentReport = requests.filter(x => x.url.pathname === '/tv/state').at(-1);
    assert.equal(currentReport.body.stateSession, previousReport.body.stateSession);
    assert.equal(currentReport.body.stateSeq, previousReport.body.stateSeq + 1);
    const followUp = requests.at(-1);
    assert.equal(followUp.url.searchParams.get('since'), '3');
    assert.equal(followUp.url.searchParams.get('epoch'), 'new');
    followUp.status = 200;
    followUp.responseText = JSON.stringify({epoch: 'new', seq: 4, cmds: [{action: 'key', code: 415, seq: 4}]});
    followUp.onload();
    assert.deepEqual(delivered, [3, 4]);
});

test('consecutive station selections use the last one and respect intervening commands', () => {
    const requests = [], delivered = [];
    function Xhr() {
        this.open = (_, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.send = () => requests.push(this);
    }
    const sessionStorage = storage();
    const ctx = vm.createContext({sessionStorage, localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}});
    loadScript('trakt.js', ctx);
    ctx.trakt.startRemote({getState: () => ({page: 'iptv'}), onCmd: cmd => delivered.push([cmd.seq, cmd.action, cmd.key])});
    const poll = requests.find(x => x.url.pathname === '/tv/poll');
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 7, cmds: [
        {seq: 1, action: 'tune', key: 'First'},
        {seq: 2, action: 'tune', key: 'Second'},
        {seq: 3, action: 'key', code: 413},
        {seq: 4, action: 'tune', key: 'Third'},
        {seq: 5, action: 'tune', key: 'Fourth', source: 'nova'},
        {seq: 6, action: 'tune', key: ''},
        {seq: 7, action: 'tune', key: 'Last'},
    ]});
    poll.onload();
    assert.deepEqual(delivered, [[2, 'tune', 'Second'], [3, 'key', undefined],
        [5, 'tune', 'Fourth'], [6, 'tune', ''], [7, 'tune', 'Last']]);
    ctx.trakt.stopRemote();
    ctx.trakt.startRemote({getState: () => ({page: 'iptv'}), onCmd() {}});
    assert.equal(requests.filter(x => x.url.pathname === '/tv/poll').at(-1).url.searchParams.get('since'), '7');
});

test('station batch survives screen handoff and retains the following Stop', () => {
    const requests = [], delivered = [], sessionStorage = storage(), localStorage = storage();
    function Xhr() {
        this.open = (_, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.abort = () => {};
        this.send = () => requests.push(this);
    }
    const globals = {sessionStorage, localStorage, XMLHttpRequest: Xhr,
        setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}};
    let ctx = vm.createContext(globals);
    loadScript('trakt.js', ctx);
    ctx.trakt.startRemote({getState: () => ({page: 'play'}), onCmd: cmd => {
        delivered.push([cmd.seq, cmd.key, cmd.source]);
        ctx.trakt.stopRemote();
    }});
    let poll = requests.find(x => x.url.pathname === '/tv/poll');
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 3, cmds: [
        {seq: 1, action: 'tune', key: 'First', source: 'lan'},
        {seq: 2, action: 'tune', key: 'Second', source: 'nova'},
        {seq: 3, action: 'key', code: 413},
    ]});
    poll.onload();
    assert.deepEqual(delivered, [[2, 'Second', 'nova']]);
    ctx = vm.createContext(globals);
    loadScript('trakt.js', ctx);
    ctx.trakt.startRemote({getState: () => ({page: 'iptv'}), onCmd: cmd => delivered.push([cmd.seq, cmd.code])});
    poll = requests.filter(x => x.url.pathname === '/tv/poll').at(-1);
    assert.equal(poll.url.searchParams.get('since'), '2');
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 3, cmds: [{seq: 3, action: 'key', code: 413}]});
    poll.onload();
    assert.deepEqual(delivered, [[2, 'Second', 'nova'], [3, 413]]);
});

test('a delayed stop skips another title and IPTV while a plain remote key still works', () => {
    const requests = [], delivered = [], sessionStorage = storage();
    function Xhr() {
        this.open = (_, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.send = () => requests.push(this);
        this.abort = () => {};
    }
    const ctx = vm.createContext({sessionStorage, localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}});
    loadScript('trakt.js', ctx);
    const state = {page: 'play', playing: true, playSession: 'play-100-2'};
    const opts = {syncTrakt: false, getState: () => state, onCmd: cmd => {
        delivered.push(cmd.seq);
        if (cmd.seq === 2) Object.assign(state, {page: 'iptv', playSession: ''});
    }};
    ctx.trakt.startRemote(opts);
    const poll = requests.find(x => x.url.pathname === '/tv/poll');
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 4, cmds: [
        {seq: 1, action: 'key', code: 413, playerId: 1, playSession: 'play-100-1'},
        {seq: 2, action: 'key', code: 413, playSession: 'play-100-2'},
        {seq: 3, action: 'key', code: 413, playSession: 'play-100-2'},
        {seq: 4, action: 'key', code: 413},
    ]});
    poll.onload();
    assert.deepEqual(delivered, [2, 4]);
    ctx.trakt.stopRemote();
    ctx.trakt.startRemote(opts);
    assert.equal(requests.filter(x => x.url.pathname === '/tv/poll').at(-1).url.searchParams.get('since'), '4');
});

test('a Yatse batch uses the last absolute jump in the current TubeHaus queue and keeps other controls in order', () => {
    const requests = [], delivered = [], sessionStorage = storage();
    function Xhr() {
        this.open = (_, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.send = () => requests.push(this);
        this.abort = () => {};
    }
    const ctx = vm.createContext({sessionStorage, localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}});
    loadScript('trakt.js', ctx);
    const state = {page: 'tube', mediaType: 'audio', queueId: 'playlist', tubeQueueSession: 'session',
        tubeQueueBlock: {size: 1500}};
    const opts = {syncTrakt: false, getState: () => state, onCmd: cmd => delivered.push(cmd.seq)};
    ctx.trakt.startRemote(opts);
    const jump = (seq, position, extra = {}) => ({seq, action: 'tube_step', position, queueId: 'playlist',
        queueSession: 'session', playerId: 0, ...extra});
    const poll = requests.find(x => x.url.pathname === '/tv/poll');
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 14, cmds: [
        jump(1, 500), jump(2, 1000), jump(3, 700),
        {seq: 4, action: 'key', code: 19, queueSession: 'session', playerId: 0},
        jump(5, 7),
        {seq: 6, action: 'tube_step', delta: 1, queueSession: 'session', playerId: 0},
        {seq: 7, action: 'tube_step', delta: 1, queueSession: 'session', playerId: 0},
        jump(8, 12), jump(9, 50, {queueSession: 'old-session'}),
        jump(10, 50), jump(11, 50, {playerId: 1}),
        jump(12, 18), jump(13, 1500),
        {seq: 14, action: 'key', code: 413, queueSession: 'session', playerId: 0},
    ]});
    poll.onload();
    assert.deepEqual(delivered, [3, 4, 5, 6, 7, 8, 10, 12, 13, 14]);
    ctx.trakt.stopRemote();
    ctx.trakt.startRemote(opts);
    assert.equal(requests.filter(x => x.url.pathname === '/tv/poll').at(-1).url.searchParams.get('since'), '14');
});

test('playback reports acknowledge the command cursor independently of Samsung TV audio', () => {
    const requests = [];
    function Xhr() {
        this.open = (_method, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
    }
    const ctx = vm.createContext({
        window: {}, sessionStorage: storage(), localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout: () => 1, setInterval: () => 1, clearTimeout() {}, clearInterval() {},
    });
    loadScript('trakt.js', ctx);
    let paused = false;
    ctx.trakt.startRemote({syncTrakt: false, getState: () => ({page: 'tube', playing: true, paused, playSession: 'tube-1'}),
        onCmd() { paused = true; ctx.trakt.pushState(); }});
    const initial = requests.find(x => x.url.pathname === '/tv/state');
    const poll = requests.find(x => x.url.pathname === '/tv/poll');
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 4, epoch: 'fixture', cmds: [{seq: 4, code: 19, action: 'key'}]});
    poll.onload();
    initial.status = 200;
    initial.onload();
    const report = requests.at(-1);
    assert.equal(report.body.commandSeq, 4);
    assert.equal(report.body.epoch, 'fixture');
    assert.equal(report.body.paused, true);
});

test('a loading TubeHaus queue acknowledges only commands addressed to its queue', () => {
    const requests = [], delivered = [];
    function Xhr() {
        this.open = (_, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
    }
    const ctx = vm.createContext({sessionStorage: storage(), localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}});
    loadScript('trakt.js', ctx);
    const state = {page: 'tube', mediaType: 'video', playing: false, tubeQueueSession: 'queue-100-2'};
    ctx.trakt.startRemote({syncTrakt: false, getState: () => ({...state}), onCmd: cmd => {
        delivered.push(cmd.seq);
        state.tubeQueuePaused = true;
        ctx.trakt.pushState();
    }});
    const initial = requests.find(x => x.url.pathname === '/tv/state');
    const poll = requests.find(x => x.url.pathname === '/tv/poll');
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 2, epoch: 'fixture', cmds: [
        {seq: 1, action: 'key', code: 19, playerId: 1, queueSession: 'queue-100-1'},
        {seq: 2, action: 'key', code: 19, playerId: 1, queueSession: 'queue-100-2'},
    ]});
    poll.onload();
    initial.status = 200;
    initial.onload();
    assert.deepEqual(delivered, [2]);
    const report = requests.at(-1).body;
    assert.equal(report.commandSeq, 2);
    assert.equal(report.epoch, 'fixture');
    assert.equal(report.tubeQueuePaused, true);
});

test('screen handoff waits briefly for pending scrobbles and navigates only once', () => {
    const media = {traktType: 'movie', traktIds: {trakt: 42}};
    for (const offline of [false, true]) {
        let deadline, navigations = 0;
        const fx = scrobbleFixture({
            setTimeout(fn, ms) { assert.equal(ms, 750); deadline = fn; return 1; },
            clearTimeout() {},
        });
        fx.trakt.afterScrobbles(() => navigations++);
        assert.equal(navigations, 1, 'no request means no wait');
        fx.trakt.scrobble('start', media, 30);
        fx.trakt.scrobble('stop', media, 51);
        fx.trakt.afterScrobbles(() => navigations++);
        fx.finish(fx.requests[0], 201);
        assert.equal(navigations, 1);
        if (offline) deadline();
        else fx.finish(fx.requests[1], 201);
        assert.equal(navigations, 2);
        if (offline) fx.finish(fx.requests[1], 201);
        else deadline();
        assert.equal(navigations, 2);
    }
});

test('failed requests already sent directly to Trakt are not sent directly again', () => {
    const fx = scrobbleFixture(), media = {traktType: 'movie', traktIds: {trakt: 42}};
    const results = [];
    fx.trakt.scrobble('start', media, 20, ok => results.push(ok));
    assert.notEqual(new URL(fx.requests[0].url).hostname, 'api.trakt.tv');
    fx.requests[0].onerror();
    assert.equal(fx.requests[1].url, 'https://api.trakt.tv/scrobble/start');
    fx.finish(fx.requests[1], 201);
    fx.trakt.scrobble('stop', media, 51, ok => results.push(ok));
    assert.equal(fx.requests[2].url, 'https://api.trakt.tv/scrobble/stop');
    fx.requests[2].ontimeout();
    assert.equal(fx.requests.length, 3);
    assert.deepEqual(results, [true, false]);
});

test('screen handoff includes the final update started by a pending callback', () => {
    let navigations = 0;
    const fx = scrobbleFixture({setTimeout: () => 1, clearTimeout() {}});
    const media = {traktType: 'movie', traktIds: {trakt: 42}};
    fx.trakt.scrobble('start', media, 20, ok => {
        if (ok) fx.trakt.scrobble('pause', media, 51);
    });
    fx.trakt.afterScrobbles(() => navigations++);
    fx.finish(fx.requests[0], 201);
    assert.equal(navigations, 0);
    assert.match(fx.requests[1].url, /\/scrobble\/pause$/);
    fx.finish(fx.requests[1], 201);
    assert.equal(navigations, 1);
});

test('Yatse text follows the receiving screen despite a stale server page report', () => {
    for (const [page, incoming, action, field] of [
        ['tube', {action: 'search', title: 'A&B'}, 'tube_search', 'query'],
        ['play', {action: 'tube_search', query: 'A&B'}, 'search', 'title'],
        ['iptv', {action: 'tube_search', query: 'A&B'}, 'search', 'title'],
    ]) {
        const requests = [], delivered = [];
        function Xhr() {
            this.open = (_, url) => { this.url = url; };
            this.setRequestHeader = () => {};
            this.send = () => requests.push(this);
        }
        const ctx = vm.createContext({sessionStorage: storage(), localStorage: storage(), XMLHttpRequest: Xhr,
            setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}});
        loadScript('trakt.js', ctx);
        ctx.trakt.startRemote({getState: () => ({page}), onCmd: cmd => delivered.push(cmd)});
        const poll = requests.find(x => x.url.includes('/tv/poll?'));
        poll.status = 200;
        poll.responseText = JSON.stringify({seq: 2, cmds: [{...incoming, inputText: true, seq: 1},
            {action: 'search', title: 'Movie', seq: 2}]});
        poll.onload();
        assert.equal(delivered[0].action, action);
        assert.equal(delivered[0][field], 'A&B');
        assert.equal(delivered[1].action, 'search', 'explicit media selection stays a PLAY.ER command');
    }
});

test('a delayed local TubeHaus selection cannot reopen it after leaving its screen', () => {
    for (const page of ['iptv', 'play', 'tube']) {
        const requests = [], delivered = [], sessionStorage = storage();
        function Xhr() {
            this.open = (_, url) => { this.url = new URL(url); };
            this.setRequestHeader = () => {};
            this.send = () => requests.push(this);
        }
        const ctx = vm.createContext({sessionStorage, localStorage: storage(), XMLHttpRequest: Xhr,
            setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}});
        loadScript('trakt.js', ctx);
        ctx.trakt.startRemote({getState: () => ({page}), onCmd: cmd => delivered.push(cmd.seq)});
        const poll = requests.find(x => x.url.pathname === '/tv/poll');
        poll.status = 200;
        poll.responseText = JSON.stringify({seq: 2, cmds: [
            {seq: 1, action: 'tube_play', openTicket: '1700000000000-1'},
            {seq: 2, action: 'tube_play'},
        ]});
        poll.onload();
        assert.deepEqual(delivered, page === 'tube' ? [1, 2] : [2], page);
        ctx.trakt.stopRemote();
        ctx.trakt.startRemote({getState: () => ({page}), onCmd() {}});
        assert.equal(requests.filter(x => x.url.pathname === '/tv/poll').at(-1).url.searchParams.get('since'), '2');
    }
});

test('delayed transport commands only reach the player they were addressed to', () => {
    for (const [page, mediaType, playerId] of [
        ['iptv', 'video', 1], ['play', 'video', 1], ['tube', 'video', 1], ['tube', 'audio', 0],
    ]) {
        const requests = [], delivered = [];
        function Xhr() {
            this.open = (_, url) => { this.url = url; };
            this.setRequestHeader = () => {};
            this.send = () => requests.push(this);
        }
        const ctx = vm.createContext({sessionStorage: storage(), localStorage: storage(), XMLHttpRequest: Xhr,
            setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}});
        loadScript('trakt.js', ctx);
        ctx.trakt.startRemote({getState: () => ({page, mediaType}), onCmd: cmd => delivered.push(cmd.seq)});
        const poll = requests.find(x => x.url.includes('/tv/poll?'));
        poll.status = 200;
        poll.responseText = JSON.stringify({seq: 3, cmds: [
            {seq: 1, action: 'key', code: 413, playerId: 1 - playerId},
            {seq: 2, action: 'key', code: 19, playerId},
            {seq: 3, action: 'key', code: 413},
        ]});
        poll.onload();
        assert.deepEqual(delivered, [2, 3], page + '/' + mediaType);
    }
});

test('Yatse polling recovers after the TV rejects opening a request', () => {
    const requests = [], timers = new Map(), delivered = [];
    let failOpen = true, timerId = 0;
    function Xhr() {
        this.open = (_, url) => {
            this.url = url;
            if (failOpen && url.includes('/tv/poll?')) throw Error('TV network unavailable');
        };
        this.setRequestHeader = () => {};
        this.send = () => requests.push(this);
    }
    const ctx = vm.createContext({
        sessionStorage: storage(), localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout(fn, ms) { timers.set(++timerId, {fn, ms}); return timerId; },
        clearTimeout(id) { timers.delete(id); }, setInterval() {}, clearInterval() {},
    });
    loadScript('trakt.js', ctx);
    ctx.trakt.startRemote({getState: () => ({page: 'iptv'}), onCmd: cmd => delivered.push(cmd.action)});
    assert.equal(requests.filter(x => x.url.includes('/tv/poll?')).length, 0);
    const scheduledRetry = [...timers].find(([, timer]) => timer.ms === 3000);
    assert.ok(scheduledRetry);
    const [id, retry] = scheduledRetry;
    timers.delete(id);
    failOpen = false;
    retry.fn();
    const poll = requests.find(x => x.url.includes('/tv/poll?'));
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 1, cmds: [{action: 'tune', seq: 1}]});
    poll.onload();
    assert.deepEqual(delivered, ['tune']);
    ctx.trakt.stopRemote();
    assert.equal(timers.size, 0);
});

test('Yatse recovers a silent poll and ignores a late reply after reopening it', () => {
    const requests = [], timers = new Map(), delivered = [];
    let id = 0;
    function Xhr() {
        this.open = (_, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.send = () => requests.push(this);
        this.abort = () => { this.aborted = true; };
    }
    const ctx = vm.createContext({window: {}, localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout(fn, ms) { timers.set(++id, {fn, ms}); return id; },
        clearTimeout(key) { timers.delete(key); }, setInterval() {}, clearInterval() {}});
    loadScript('trakt.js', ctx);
    const fire = ms => {
        const [key, timer] = [...timers].find(([, t]) => t.ms === ms);
        timers.delete(key);
        timer.fn();
    };
    const polls = () => requests.filter(x => x.url.pathname === '/tv/poll');
    const reply = (x, seq, onload = x.onload) => {
        x.status = 200;
        x.responseText = JSON.stringify({seq, epoch: 'fixture', cmds: [{seq, action: 'tune'}]});
        onload();
    };

    ctx.trakt.startRemote({syncTrakt: false, getState: () => ({page: 'iptv'}), onCmd: cmd => delivered.push(cmd.seq)});
    reply(polls()[0], 7);
    fire(80);
    const stalled = polls()[1];
    const late = stalled.onload;
    fire(21000);
    assert.equal(stalled.aborted, true);
    fire(2000);
    assert.equal(polls()[2].url.searchParams.get('since'), '7');
    reply(stalled, 99, late);
    reply(polls()[2], 8);
    assert.deepEqual(delivered, [7, 8]);
    fire(80);
    ctx.trakt.stopRemote();
    assert.equal(polls()[3].aborted, true);
    assert.equal(timers.size, 0);
});

test('Yatse retries failed state reports with a delay and reports the latest state when polling recovers', () => {
    const requests = [], timers = new Map();
    let timerId = 0, title = 'First';
    function Xhr() {
        this.open = (_method, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.abort = () => {};
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
    }
    const ctx = vm.createContext({window: {}, localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout(fn, ms) { timers.set(++timerId, {fn, ms}); return timerId; },
        clearTimeout(id) { timers.delete(id); }, setInterval: () => 1, clearInterval() {}});
    loadScript('trakt.js', ctx);
    ctx.trakt.startRemote({syncTrakt: false, getState: () => ({page: 'play', title}), onCmd() {}});
    const reports = () => requests.filter(x => x.url.pathname === '/tv/state');
    const latestPoll = () => requests.findLast(x => x.url.pathname === '/tv/poll');
    const fire = ms => {
        const [id, timer] = [...timers].find(([, t]) => t.ms === ms);
        timers.delete(id);
        timer.fn();
    };
    latestPoll().onerror();
    reports()[0].ontimeout();
    title = 'Second';
    ctx.trakt.pushState();
    ctx.trakt.pushState();
    assert.equal(reports().length, 1);
    fire(500);
    assert.equal(reports()[1].body.title, 'Second');
    reports()[1].status = 503;
    reports()[1].onload();
    fire(1500);
    reports()[2].onerror();
    assert.equal([...timers.values()].some(t => t.ms === 3000), true);
    fire(2000);
    title = 'Latest';
    latestPoll().status = 200;
    latestPoll().responseText = JSON.stringify({seq: 4, cmds: []});
    latestPoll().onload();
    assert.equal(reports().length, 4);
    assert.equal(reports()[3].body.title, 'Latest');
    assert.equal([...timers.values()].some(t => t.ms === 3000), false);
    reports()[3].status = 200;
    reports()[3].onload();
    ctx.trakt.pushState();
    reports()[4].onerror();
    assert.equal([...timers.values()].some(t => t.ms === 500), true);
    ctx.trakt.stopRemote();
    assert.equal(timers.size, 0);
});

function recoveryFixture({hidden = false, browser = false, allowPreview = false, playback = {}} = {}) {
    const requests = [], timers = new Map(), intervals = new Map(), listeners = new Set(), delivered = [];
    const windowEvents = {online: listeners}, documentEvents = {}, pageHideCapture = new Set();
    const document = {hidden, addEventListener(name, fn) { documentEvents[name] = fn; },
        removeEventListener(name) { delete documentEvents[name]; }};
    let timerId = 0, title = 'First', now = Date.now();
    class FixtureDate extends Date {
        static now() { return now; }
    }
    const window = {
        tizen: browser ? undefined : {application: {getCurrentApplication() {}}},
        addEventListener(name, fn, capture) {
            if (name === 'pagehide' && capture) pageHideCapture.add(fn);
            else (windowEvents[name] ||= new Set()).add(fn);
        },
        removeEventListener(name, fn, capture) {
            if (name === 'pagehide' && capture) pageHideCapture.delete(fn);
            else windowEvents[name]?.delete(fn);
        },
    };
    function Xhr() {
        this.open = (_method, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.abort = () => { this.aborted = true; };
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
    }
    const ctx = vm.createContext({window, document, LAN_YATSE_PREVIEW: allowPreview, localStorage: storage(),
        sessionStorage: storage(), XMLHttpRequest: Xhr, Date: FixtureDate,
        setTimeout(fn, ms) { timers.set(++timerId, {fn, ms}); return timerId; },
        clearTimeout(id) { timers.delete(id); },
        setInterval(fn, ms) { intervals.set(++timerId, {fn, ms}); return timerId; },
        clearInterval(id) { intervals.delete(id); }});
    loadScript('trakt.js', ctx);
    // The screen installs its playback teardown before the bridge starts.
    window.addEventListener('pagehide', () => ctx.trakt.pushState());
    ctx.trakt.startRemote({syncTrakt: false, getState: () => ({page: 'tube', mediaType: 'audio', title, ...playback}),
        onCmd(cmd) { delivered.push(cmd.seq); }});
    return {
        trakt: ctx.trakt, timers, delivered, listeners,
        states: () => requests.filter(x => x.url.pathname === '/tv/state'),
        polls: () => requests.filter(x => x.url.pathname === '/tv/poll'),
        setTitle(value) { title = value; },
        online() { for (const fn of [...listeners]) fn(); },
        heartbeat(elapsed = 3000) {
            now += elapsed;
            for (const timer of [...intervals.values()]) if (timer.ms === 3000) timer.fn();
        },
        pageHide() { for (const fn of [...pageHideCapture, ...windowEvents.pagehide]) fn(); },
        pageHideHandler() { return [...pageHideCapture][0]; },
        pageShow() { for (const fn of windowEvents.pageshow || []) fn(); },
        hide() { document.hidden = true; documentEvents.visibilitychange?.(); },
        show() { document.hidden = false; documentEvents.visibilitychange?.(); },
        reply(request, body, done = request.onload) {
            request.status = 200;
            request.responseText = JSON.stringify(body);
            done();
        },
        fire(ms) {
            const [id, timer] = [...timers].find(([, t]) => t.ms === ms);
            timers.delete(id);
            timer.fn();
        },
    };
}

test('Chrome preview cannot replace the PLAY.ER playback state on a Samsung TV', () => {
    const tv = recoveryFixture({playback: {page: 'play', playing: true, duration: 120}});
    const preview = recoveryFixture({browser: true, playback: {page: 'play', playing: false, duration: 0}});
    tv.reply(tv.states()[0], {});
    preview.online();
    preview.trakt.pushState();
    preview.heartbeat();
    tv.heartbeat();
    assert.equal(preview.states().length, 0);
    assert.equal(preview.polls().length, 0);
    assert.deepEqual(tv.states().map(s => [s.body.playing, s.body.duration]), [[true, 120], [true, 120]]);
    assert.equal(tv.states()[0].body.stateSession, tv.states()[1].body.stateSession);
    const optedIn = recoveryFixture({browser: true, allowPreview: true});
    assert.equal(optedIn.states().length, 1);
    assert.equal(optedIn.polls().length, 1);
    for (const fx of [tv, preview, optedIn]) fx.trakt.stopRemote();
});

test('hidden TV pages cancel an in-flight report and its pending update or retry', () => {
    const fx = recoveryFixture(), first = fx.states()[0], late = first.onload;
    fx.trakt.pushState();
    fx.hide();
    assert.equal(first.aborted, true);
    fx.reply(first, {}, late);
    fx.online();
    fx.heartbeat();
    fx.trakt.pushState();
    assert.equal(fx.states().length, 1);
    fx.show();
    const failed = fx.states().at(-1);
    assert.equal(fx.states().length, 2);
    failed.onerror();
    const retry = [...fx.timers.values()].find(t => t.ms === 500);
    assert.ok(retry);
    fx.pageHide(); // document.hidden is still false on this path.
    assert.ok(![...fx.timers.values()].includes(retry));
    fx.trakt.pushState();
    fx.heartbeat();
    assert.equal(fx.states().length, 2);
    fx.pageShow();
    assert.equal(fx.states().length, 3);
    assert.equal(fx.states()[2].body.stateSession, first.body.stateSession);
    assert.ok(fx.states()[2].body.stateSeq > failed.body.stateSeq);
    fx.trakt.stopRemote();
});

test('a TV page opened in the background sends its first state only upon becoming visible', () => {
    const fx = recoveryFixture({hidden: true});
    fx.online();
    fx.heartbeat();
    assert.equal(fx.states().length, 0);
    assert.equal(fx.polls().length, 0);
    fx.show();
    assert.equal(fx.states().length, 1);
    assert.equal(fx.polls().length, 1);
    fx.trakt.stopRemote();
});

test('pagehide stops state publication before the playback teardown even while document.hidden is false', () => {
    const fx = recoveryFixture();
    fx.reply(fx.states()[0], {});
    fx.pageHide();
    assert.equal(fx.states().length, 1, 'the departing page published no idle state');
    fx.trakt.stopRemote();
});

test('Yatse suspends hidden-page polling and resumes at the last delivered command', () => {
    const fx = recoveryFixture();
    fx.reply(fx.polls()[0], {seq:7, epoch:'a', cmds:[{seq:7, action:'key', code:19}]});
    fx.fire(80);
    const old = fx.polls().at(-1), late = old.onload;
    fx.pageHide();
    assert.equal(old.aborted, true);
    fx.online();
    assert.equal(fx.polls().length, 2);
    fx.reply(old, {seq:8, epoch:'a', cmds:[{seq:8, action:'key', code:413}]}, late);
    assert.deepEqual(fx.delivered, [7]);
    fx.hide();
    fx.pageShow();
    assert.equal(fx.polls().length, 2);
    fx.show();
    const resumed = fx.polls().at(-1);
    assert.equal(fx.polls().length, 3);
    assert.equal(resumed.url.searchParams.get('since'), '7');
    fx.reply(resumed, {seq:8, epoch:'a', cmds:[{seq:8, action:'key', code:415}]});
    assert.deepEqual(fx.delivered, [7, 8]);
    fx.trakt.stopRemote();
});

test('Yatse publishes fresh playback state immediately when a hidden TV page resumes', () => {
    const fx = recoveryFixture();
    fx.reply(fx.polls()[0], {seq:7, epoch:'a', cmds:[]});
    const old = fx.states().at(-1);
    const late = old.onload;
    fx.hide();
    fx.setTitle('Playing after resume');
    fx.show();
    assert.equal(old.aborted, true);
    const state = fx.states().at(-1);
    assert.equal(state.body.title, 'Playing after resume');
    assert.equal(state.body.stateSession, old.body.stateSession);
    assert.ok(state.body.stateSeq > old.body.stateSeq);
    assert.equal(fx.polls().at(-1).url.searchParams.get('since'), '7');
    const requestCount = fx.states().length;
    fx.pageShow();
    fx.reply(old, {}, late);
    assert.equal(fx.states().length, requestCount, 'duplicate events and stale replies do not restart transport');
    fx.trakt.stopRemote();
});

test('Yatse refreshes stale transport after a silent standby and delivers a new key once', () => {
    const fx = recoveryFixture();
    fx.reply(fx.states()[0], {});
    fx.reply(fx.polls()[0], {seq: 7, epoch: 'fixture-epg', cmds: [{seq: 7, action: 'key', code: 19}]});
    fx.fire(80);
    const stalledPoll = fx.polls().at(-1), oldPollReply = stalledPoll.onload;
    fx.heartbeat();
    const stalledState = fx.states().at(-1), oldStateReply = stalledState.onload;
    assert.equal(fx.polls().length, 2, 'an ordinary heartbeat leaves pending command polling in place');

    fx.setTitle('Playback after wake');
    fx.heartbeat(60000); // A frozen WebKit can resume without online or visibility events.

    assert.equal(stalledPoll.aborted, true);
    assert.equal(stalledState.aborted, true);
    const currentPoll = fx.polls().at(-1), currentState = fx.states().at(-1);
    assert.equal(currentPoll.url.searchParams.get('since'), '7');
    assert.equal(currentPoll.url.searchParams.get('epoch'), 'fixture-epg');
    assert.equal(currentState.body.title, 'Playback after wake');
    assert.equal(currentState.body.stateSession, stalledState.body.stateSession);
    assert.ok(currentState.body.stateSeq > stalledState.body.stateSeq);
    const firstAfterWake = {seq: 8, epoch: 'fixture-epg', cmds: [{seq: 8, action: 'key', code: 415}]};
    fx.reply(stalledState, {}, oldStateReply);
    fx.reply(stalledPoll, firstAfterWake, oldPollReply);
    fx.reply(currentPoll, firstAfterWake);
    assert.deepEqual(fx.delivered, [7, 8]);
    fx.trakt.stopRemote();
});

test('a stale pagehide listener cannot stop a newer Yatse session', () => {
    const fx = recoveryFixture(), oldHide = fx.pageHideHandler();
    fx.trakt.stopRemote();
    fx.trakt.startRemote({syncTrakt:false, getState:() => ({page:'iptv'}), onCmd() {}});
    const active = fx.polls().at(-1);
    oldHide();
    assert.notEqual(active.aborted, true);
    fx.trakt.stopRemote();
});

test('Yatse ignores repeated commands, preserves new ones, and accepts a restarted epoch', () => {
    const fx = recoveryFixture();
    fx.reply(fx.polls()[0], {seq: 7, epoch: 'a', cmds: [{seq: 7, action: 'key', code: 19}]});
    fx.fire(80);
    fx.reply(fx.polls().at(-1), {seq: 8, epoch: 'a', cmds: [
        {seq: 7, action: 'key', code: 413}, {seq: 8, action: 'key', code: 415}]});
    assert.deepEqual(fx.delivered, [7, 8]);
    fx.fire(80);
    fx.reply(fx.polls().at(-1), {seq: 7, epoch: 'a', cmds: [{seq: 7, action: 'key', code: 413}]});
    assert.deepEqual(fx.delivered, [7, 8]);
    fx.fire(3000);
    assert.equal(fx.polls().at(-1).url.searchParams.get('since'), '8');
    fx.reply(fx.polls().at(-1), {seq: 2, epoch: 'b', baseline: 1,
        cmds: [{seq: 1, action: 'key', code: 413}, {seq: 2, action: 'key', code: 415}]});
    assert.deepEqual(fx.delivered, [7, 8, 2]);
    fx.fire(80);
    assert.equal(fx.polls().at(-1).url.searchParams.get('since'), '2');
    assert.equal(fx.polls().at(-1).url.searchParams.get('epoch'), 'b');
    fx.trakt.stopRemote();
});

test('Yatse refreshes a pending TV report when a new server epoch appears without a network error', () => {
    const fx = recoveryFixture();
    fx.reply(fx.polls()[0], {seq: 7, epoch: 'a', cmds: []});
    fx.fire(80);
    const old = fx.states().at(-1), late = old.onload;
    fx.setTitle('Still playing after server restart');
    fx.reply(fx.polls().at(-1), {seq: 0, epoch: 'b', cmds: []});
    assert.equal(old.aborted, true);
    const current = fx.states().at(-1);
    assert.equal(current.body.title, 'Still playing after server restart');
    assert.equal(current.body.stateSession, old.body.stateSession);
    assert.ok(current.body.stateSeq > old.body.stateSeq);
    fx.reply(old, {ok: true}, late);
    assert.equal(fx.states().length, 2);
    fx.fire(80);
    assert.equal(fx.polls().at(-1).url.searchParams.get('epoch'), 'b');
    assert.equal(fx.polls().at(-1).url.searchParams.get('since'), '0');
    fx.trakt.stopRemote();
});

test('Yatse slows down after malformed replies and keeps its acknowledged cursor', () => {
    const fx = recoveryFixture();
    fx.reply(fx.polls()[0], {seq: 7, epoch: 'a', cmds: [{seq: 7, action: 'key', code: 19}]});
    fx.fire(80);
    const broken = fx.polls().at(-1);
    broken.status = 200;
    broken.responseText = '{broken';
    broken.onload();
    assert.equal([...fx.timers.values()].some(timer => timer.ms === 80), false);
    fx.fire(3000);
    assert.equal(fx.polls().at(-1).url.searchParams.get('since'), '7');
    fx.reply(fx.polls().at(-1), {seq: 8, epoch: 'a', cmds: [{seq: 9, action: 'key', code: 413}]});
    assert.deepEqual(fx.delivered, [7]);
    fx.fire(3000);
    assert.equal(fx.polls().at(-1).url.searchParams.get('since'), '7');
    fx.reply(fx.polls().at(-1), {seq: 8, epoch: 'a', cmds: [{seq: 8, action: 'key', code: 415}]});
    assert.deepEqual(fx.delivered, [7, 8]);
    fx.fire(80);
    fx.trakt.stopRemote();
});

test('Yatse retries an out-of-order command batch before acknowledging or applying any command', () => {
    const fx = recoveryFixture();
    fx.reply(fx.polls()[0], {seq:7, epoch:'a', cmds:[{seq:7, action:'key', code:19}]});
    fx.fire(80);
    fx.reply(fx.polls().at(-1), {seq:9, epoch:'a', cmds:[
        {seq:9, action:'key', code:415}, {seq:8, action:'key', code:413},
    ]});
    assert.deepEqual(fx.delivered,[7], 'a malformed batch must not partially execute');
    fx.fire(3000);
    const retry=fx.polls().at(-1);
    assert.equal(retry.url.searchParams.get('since'),'7');
    fx.reply(retry, {seq:9, epoch:'a', cmds:[
        {seq:7, action:'key', code:19}, {seq:8, action:'key', code:413},
        {seq:8, action:'key', code:413}, {seq:9, action:'key', code:415},
    ]});
    assert.deepEqual(fx.delivered,[7,8,9], 'duplicate acknowledgements remain safe');
    fx.fire(80);
    assert.equal(fx.polls().at(-1).url.searchParams.get('since'),'9');
    fx.trakt.stopRemote();
});

test('Yatse retries an overloaded TV poll without losing its command cursor', () => {
    const fx = recoveryFixture();
    fx.reply(fx.polls()[0], {seq: 7, epoch: 'a', cmds: []});
    fx.fire(80);
    const busy = fx.polls().at(-1);
    busy.status = 503;
    busy.responseText = JSON.stringify({error: 'TV command polling busy'});
    busy.onload();
    fx.fire(3000);
    const retry = fx.polls().at(-1);
    assert.equal(retry.url.searchParams.get('since'), '7');
    assert.equal(retry.url.searchParams.get('epoch'), 'a');
    fx.reply(retry, {seq: 8, epoch: 'a', cmds: [{seq: 8, action: 'key', code: 415}]});
    assert.deepEqual(fx.delivered, [8]);
    fx.trakt.stopRemote();
});

test('Yatse aborts timed-out TV requests before opening their replacements', () => {
    const fx = recoveryFixture();
    const state = fx.states()[0], poll = fx.polls()[0];
    const stateLate = state.onload, pollLate = poll.onload;
    state.ontimeout();
    poll.ontimeout();
    assert.equal(state.aborted, true);
    assert.equal(poll.aborted, true);
    fx.setTitle('Latest after timeout');
    fx.fire(500);
    fx.fire(2000);
    assert.equal(fx.states().at(-1).body.title, 'Latest after timeout');
    assert.equal(fx.polls().length, 2);
    fx.reply(state, {ok: true}, stateLate);
    fx.reply(poll, {seq: 7, epoch: 'a', cmds: [{seq: 7, action: 'key', code: 413}]}, pollLate);
    assert.deepEqual(fx.delivered, []);
    assert.equal(fx.states().length, 2);
    fx.trakt.stopRemote();
});

test('Yatse replaces a silent state POST and retries only the latest TV status', () => {
    const fx = recoveryFixture();
    const stalled = fx.states()[0], late = stalled.onload;
    fx.setTitle('New track');
    fx.trakt.pushState();
    assert.equal(fx.states().length, 1);
    fx.fire(5000);
    assert.equal(stalled.aborted, true);
    fx.reply(stalled, {ok: true}, late);
    assert.equal(fx.states().length, 1);
    fx.fire(500);
    const second = fx.states().at(-1);
    assert.equal(fx.states().length, 2);
    assert.equal(second.body.title, 'New track');
    assert.equal(second.body.stateSession, stalled.body.stateSession);
    assert.equal(second.body.stateSeq, stalled.body.stateSeq + 1);
    fx.reply(second, {ok: true});
    assert.equal([...fx.timers.values()].some(timer => timer.ms === 5000), false);
});

test('Yatse replaces a stalled TV report when polling recovers without an online event', () => {
    const fx = recoveryFixture();
    const initial = fx.states()[0], stale = initial.onload;
    fx.reply(fx.polls()[0], {seq: 7, epoch: 'fixture-epg', cmds: []});
    fx.fire(80);
    fx.polls().at(-1).onerror();
    fx.setTitle('New track after recovery');
    fx.fire(2000);
    fx.reply(fx.polls().at(-1), {seq: 8, epoch: 'fixture-epg', cmds: [{seq: 8, action: 'key', code: 415}]});
    assert.equal(initial.aborted, true);
    const current = fx.states().at(-1);
    assert.equal(current.body.title, 'New track after recovery');
    assert.equal(current.body.stateSession, initial.body.stateSession);
    assert.ok(current.body.stateSeq > initial.body.stateSeq);
    assert.deepEqual(fx.delivered, [8]);
    fx.reply(initial, {ok: true}, stale);
    assert.equal(fx.states().length, 2);
    fx.fire(80);
    assert.equal(fx.polls().at(-1).url.searchParams.get('since'), '8');
    fx.trakt.stopRemote();
});

test('Yatse restores polling and state as soon as the TV reconnects without resetting its cursor', () => {
    const fx = recoveryFixture();
    const first = fx.states()[0], lateState = first.onload;
    fx.reply(fx.polls()[0], {seq: 7, epoch: 'fixture-epg', cmds: [{seq: 7, action: 'key', code: 19}]});
    fx.fire(80);
    const stalled = fx.polls().at(-1), latePoll = stalled.onload;
    fx.setTitle('New track');
    fx.online();
    assert.equal(stalled.aborted, true);
    assert.equal(first.aborted, true);
    const resumed = fx.polls().at(-1);
    assert.equal(resumed.url.searchParams.get('since'), '7');
    assert.equal(resumed.url.searchParams.get('epoch'), 'fixture-epg');
    const state = fx.states().at(-1);
    assert.equal(state.body.title, 'New track');
    assert.equal(state.body.stateSession, first.body.stateSession);
    fx.reply(first, {ok: true}, lateState);
    fx.reply(stalled, {seq: 99, epoch: 'fixture-epg', cmds: [{seq: 99, action: 'key', code: 413}]}, latePoll);
    assert.deepEqual(fx.delivered, [7]);
    fx.reply(resumed, {seq: 8, epoch: 'fixture-epg', cmds: [{seq: 8, action: 'key', code: 415}]});
    assert.deepEqual(fx.delivered, [7, 8]);

    fx.trakt.stopRemote();
    assert.equal(fx.listeners.size, 0);
    assert.equal(fx.timers.size, 0);
    fx.online();
    assert.equal(fx.polls().length, 3);
    assert.equal(fx.states().length, 2);
});

test('a delayed LAN list from a signed-out account cannot repopulate recommendations', () => {
    const fx = scrobbleFixture();
    let previous, current;
    fx.trakt.loadRecommended(false, (err, items) => { previous = {err, items}; });
    const old = fx.requests.find(r => r.url.includes('/trakt/list?tab=8'));
    fx.trakt.signOut();
    fx.finish(old, 200, [{n: 'Old account'}]);
    assert.equal(previous.err.status, 401);
    assert.equal(previous.items.length, 0);
    fx.trakt.loadRecommended(false, (err, items) => { current = {err, items}; });
    const fresh = fx.requests.findLast(r => r.url.includes('/trakt/list?tab=8'));
    assert.notEqual(fresh, old);
    fx.finish(fresh, 200, [{n: 'Public recommendation'}]);
    assert.equal(current.items[0].n, 'Public recommendation');
});

test('direct Trakt fallback preserves the complete list after a partial outage', () => {
    const fx = scrobbleFixture();
    const find = part => fx.requests.findLast(r => r.url.includes(part));
    let result;
    const load = () => fx.trakt.loadInProgress(true, (err, items) => { result = {err, items}; });
    load();
    fx.finish(find('/trakt/list?tab=5'), 200, [{n: 'Saved'}]);
    load();
    fx.finish(find('/trakt/list?tab=5'), 503);
    fx.finish(find('/sync/playback/movies'), 200, [{movie: {title: 'Partial', ids: {trakt: 42}}}]);
    fx.finish(find('/sync/playback/episodes'), 503);
    assert.equal(result.err, null);
    assert.equal(result.items[0].n, 'Saved');
    load();
    fx.finish(find('/trakt/list?tab=5'), 404);
    fx.finish(find('/sync/playback/movies'), 200, []);
    fx.finish(find('/sync/playback/episodes'), 200, []);
    assert.equal(result.err, null);
    assert.equal(result.items.length, 0);
});

test('direct Trakt lists keep inline posters and missing art can be looked up by title ID', () => {
    const fx = scrobbleFixture();
    let items, artwork;
    fx.trakt.loadInProgress(false, (err, rows) => { assert.ifError(err); items = rows; });
    const find = part => fx.requests.findLast(r => r.url.includes(part));
    fx.finish(find('/trakt/list?tab=5'), 404);
    fx.finish(find('/sync/playback/movies'), 200, [{movie: {
        title:'Movie', ids:{trakt:7}, images:{poster:['img.example/movie.jpg']},
    }}]);
    fx.finish(find('/sync/playback/episodes'), 200, [{show:{title:'Show',ids:{trakt:8}},
        episode:{season:1,number:1}}]);
    assert.equal(items.find(item => item.traktType === 'movie').poster, 'https://img.example/movie.jpg');
    fx.trakt.getArtwork(items.find(item => item.traktType === 'show'), result => { artwork = result; });
    const lookup = find('/shows/8?extended=images');
    assert.equal(lookup.headers.Authorization, undefined);
    fx.finish(lookup, 200, {images:{poster:{medium:'//img.example/show.jpg'},fanart:['https://img.example/wide.jpg']}});
    assert.equal(artwork.poster, 'https://img.example/show.jpg');
    assert.equal(artwork.fanart, 'https://img.example/wide.jpg');
});

test('missing title artwork does not disable the Trakt list server', () => {
    const fx = scrobbleFixture();
    let artwork;
    fx.trakt.getArtwork({traktType:'movie',traktIds:{trakt:7}}, result => { artwork = result; });
    assert.match(fx.requests[0].url, /\/trakt\/api\/movies\/7\?extended=images$/);
    fx.finish(fx.requests[0], 404);
    assert.equal(fx.requests[1].url, 'https://api.trakt.tv/movies/7?extended=images');
    fx.finish(fx.requests[1], 404);
    assert.equal(artwork, null);
    fx.trakt.loadInProgress(false, () => {});
    assert.ok(fx.requests.some(r => r.url.includes('/trakt/list?tab=5')));
});

test('artwork lookup cancels both proxy and direct requests without processing late replies', () => {
    for (const fallback of [false, true]) {
        const fx = scrobbleFixture();
        let callbacks = 0;
        const cancel = fx.trakt.getArtwork({traktType:'movie',traktIds:{trakt:7}}, () => callbacks++);
        if (fallback) fx.finish(fx.requests[0], 404);
        const pending = fx.requests.at(-1), late = pending.onload;
        cancel();
        assert.equal(pending.aborted, true);
        assert.equal(pending.onload, null);
        pending.status = 200;
        pending.responseText = JSON.stringify({images:{poster:['img.example/late.jpg']}});
        late();
        assert.equal(callbacks, 0);
        assert.equal(fx.requests.length, fallback ? 2 : 1);
    }
});

test('malformed LAN and direct replies cannot replace a complete Trakt list', () => {
    const fx = scrobbleFixture();
    const find = part => fx.requests.findLast(r => r.url.includes(part));
    let result;
    const load = () => fx.trakt.loadInProgress(true, (err, items) => { result = {err, items}; });
    load();
    fx.finish(find('/trakt/list?tab=5'), 200, [{n: 'Saved'}]);
    load();
    fx.finish(find('/trakt/list?tab=5'), 200, {length: 0});
    fx.finish(find('/sync/playback/movies'), 200, [null]);
    fx.finish(find('/sync/playback/episodes'), 200, []);
    assert.equal(result.err, null);
    assert.equal(result.items[0].n, 'Saved');
});

test('a partially completed direct Trakt list is discarded after sign out', () => {
    const fx = scrobbleFixture();
    let result;
    fx.trakt.loadInProgress(false, (err, items) => { result = {err, items}; });
    fx.finish(fx.requests.find(r => r.url.includes('/trakt/list?tab=5')), 404);
    const movies = fx.requests.find(r => r.url.includes('/sync/playback/movies'));
    const episodes = fx.requests.find(r => r.url.includes('/sync/playback/episodes'));
    fx.finish(movies, 200, [{movie: {title: 'Old movie', ids: {trakt: 42}}, progress: 50}]);
    fx.trakt.signOut();
    fx.finish(episodes, 200, []);
    assert.equal(result.err.status, 401);
    assert.equal(result.items.length, 0);
});

test('direct Trakt playback lists distinguish missing seasons from specials', () => {
    const fx = scrobbleFixture();
    let result;
    fx.trakt.loadInProgress(false, (err, items) => { result = {err, items}; });
    fx.finish(fx.requests.find(r => r.url.includes('/trakt/list?tab=5')), 404);
    const movies = fx.requests.find(r => r.url.includes('/sync/playback/movies'));
    const episodes = fx.requests.find(r => r.url.includes('/sync/playback/episodes'));
    fx.finish(movies, 200, []);
    fx.finish(episodes, 200, [
        {show: {title: 'Unknown', ids: {trakt: 1}}, episode: {number: 1}},
        {show: {title: 'Special', ids: {trakt: 2}}, episode: {season: 0, number: 2}},
    ]);
    assert.equal(result.err, null);
    assert.equal(result.items[0].seasonKnown, false);
    assert.equal(result.items[1].seasonKnown, true);
    assert.equal(result.items[1].season, 0);
});

test('episode identity rejects combined episodes and series remakes with another year', () => {
    const ctx = vm.createContext({});
    loadScript('yatse.js', ctx);
    const show = {title: 'Series', isSeries: true, season: 2, episode: 1, year: '2020'};
    assert.equal(ctx.yatse.canAutoplay(show, {title: 'Series 2020 S02E01 1080p'}), true);
    assert.equal(ctx.yatse.canAutoplay(show, {title: 'Series 2021 S02E01 1080p'}), false);
    assert.equal(ctx.yatse.episodeInfo('Series S02E01-E02 1080p'), null);
    assert.equal(ctx.yatse.episodeInfo('Series S02E01E02 1080p'), null);
    assert.equal(ctx.yatse.episodeInfo('Series S00E01').season, 0);
});

test('scoped automatic search controls cannot reach IPTV after a handoff', () => {
    const requests = [], delivered = [];
    function Xhr() {
        this.open = (_method, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
    }
    const ctx = vm.createContext({sessionStorage: storage(), localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}});
    loadScript('trakt.js', ctx);
    const state = {page: 'play', playing: false, playLoadingSession: 'load-100-1', playLoadingPaused: false};
    ctx.trakt.startRemote({syncTrakt: false, getState: () => ({...state}), onCmd: cmd => {
        delivered.push(cmd.seq);
        state.playLoadingPaused = true;
        ctx.trakt.pushState();
    }});
    const initial = requests.find(x => x.url.pathname === '/tv/state');
    const poll = requests.find(x => x.url.pathname === '/tv/poll');
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 2, epoch: 'fixture', cmds: [
        {seq: 1, action: 'key', code: 19, playerId: 1, playLoadingSession: 'load-100-1'},
        {seq: 2, action: 'key', code: 413, playLoadingSession: 'load-100-1'},
    ]});
    state.page = 'iptv';
    poll.onload();
    initial.status = 200;
    initial.onload();
    assert.deepEqual(delivered, []);
});

test('automatic search state acknowledges a scoped pause command', () => {
    const requests = [];
    function Xhr() {
        this.open = (_method, url) => { this.url = new URL(url); };
        this.setRequestHeader = () => {};
        this.send = body => { this.body = body && JSON.parse(body); requests.push(this); };
    }
    const ctx = vm.createContext({sessionStorage: storage(), localStorage: storage(), XMLHttpRequest: Xhr,
        setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}});
    loadScript('trakt.js', ctx);
    const state = {page: 'play', playing: false, playLoadingSession: 'load-100-1', playLoadingPaused: false};
    ctx.trakt.startRemote({syncTrakt: false, getState: () => ({...state}), onCmd() {
        state.playLoadingPaused = true;
        ctx.trakt.pushState();
    }});
    const initial = requests.find(x => x.url.pathname === '/tv/state');
    const poll = requests.find(x => x.url.pathname === '/tv/poll');
    poll.status = 200;
    poll.responseText = JSON.stringify({seq: 4, epoch: 'fixture', cmds: [
        {seq: 4, action: 'key', code: 19, playerId: 1, playLoadingSession: 'load-100-1'},
    ]});
    poll.onload();
    initial.status = 200;
    initial.onload();
    const report = requests.at(-1).body;
    assert.equal(report.commandSeq, 4);
    assert.equal(report.epoch, 'fixture');
    assert.equal(report.playLoadingPaused, true);
});
