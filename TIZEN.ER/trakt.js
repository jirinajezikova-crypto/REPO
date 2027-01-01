'use strict';
// Trakt.tv API v2 + LAN Proxy + Device OAuth + QR + Remote Bridge (ES5 for Tizen 2.3)
var TRAKT_CLIENT_ID = 'gU_-4K9PZ16ucM0hDbXa_y_Yy9wWPLI8xL7rUync24o';
var TRAKT_CLIENT_SECRET = '';
var TRAKT_REDIRECT_URI = 'http://localhost';
var TRAKT_LAN_PROXY = '';

var trakt = (function () {
    var API_URL = 'https://api.trakt.tv';
    var AUTH_URL = 'https://auth.trakt.tv';
    var ALT_REDIRECT = 'urn:ietf:wg:oauth:2.0:oob';
    var DEFAULT_LAN = 'http://192.168.200.100:58082';
    var authGeneration = 0;
    var authSyncSession = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2), authSyncSeq = 0;
    try {
        var authSyncOrder = JSON.parse(sessionStorage.getItem('traktSyncOrder') || '{}');
        if (authSyncOrder && typeof authSyncOrder.session === 'string' && /^[a-z0-9-]{1,48}$/.test(authSyncOrder.session) &&
            typeof authSyncOrder.seq === 'number' && authSyncOrder.seq >= 0 &&
            authSyncOrder.seq < 9007199254740990 && Math.floor(authSyncOrder.seq) === authSyncOrder.seq) {
            authSyncSession = authSyncOrder.session;
            authSyncSeq = authSyncOrder.seq;
        }
    } catch (e) {}

    function getLanBase() {
        var b = (typeof LAN_EPG_BASE === 'string' && LAN_EPG_BASE) ? LAN_EPG_BASE : DEFAULT_LAN;
        return b.replace(/\/+$/, '');
    }

    function readJson(k, def) {
        try {
            var s = localStorage.getItem(k);
            return s ? (JSON.parse(s) || def) : def;
        } catch (e) {
            return def;
        }
    }
    function writeJson(k, v) {
        try {
            if (v === null || v === undefined) localStorage.removeItem(k);
            else localStorage.setItem(k, JSON.stringify(v));
            return true;
        } catch (e) {
            return false;
        }
    }
    function extend(a, b) {
        var o = {}, k;
        for (k in a) if (Object.prototype.hasOwnProperty.call(a, k)) o[k] = a[k];
        for (k in b) if (Object.prototype.hasOwnProperty.call(b, k)) o[k] = b[k];
        return o;
    }

    function getAppCfg() {
        var saved = readJson('traktApp', {});
        var lan = getLanBase();
        var defaultProxy = lan ? (lan + '/trakt') : '';
        return {
            clientId: (saved.clientId || TRAKT_CLIENT_ID || '').trim(),
             clientSecret: (saved.clientSecret || TRAKT_CLIENT_SECRET || '').trim(),
             redirectUri: (saved.redirectUri || TRAKT_REDIRECT_URI || 'http://localhost').trim(),
             proxyBase: (saved.proxyBase || TRAKT_LAN_PROXY || defaultProxy).trim().replace(/\/+$/, '')
        };
    }
    function saveAppCfg(cfg) {
        var cur = readJson('traktApp', {});
        if (cfg.clientId !== undefined) cur.clientId = String(cfg.clientId || '').trim();
        if (cfg.clientSecret !== undefined) cur.clientSecret = String(cfg.clientSecret || '').trim();
        if (cfg.redirectUri !== undefined) cur.redirectUri = String(cfg.redirectUri || 'http://localhost').trim();
            if (cfg.proxyBase !== undefined) cur.proxyBase = String(cfg.proxyBase || '').trim().replace(/\/+$/, '');
            writeJson('traktApp', cur);
    }

    function loadLanConfig(cb) {
        var cfg = getAppCfg();
        syncSessionToServer();
        if (cfg.clientId) return cb(cfg);
        var base = getLanBase();
        if (!base) return cb(cfg);
        try {
            var x = new XMLHttpRequest();
            x.open('GET', base + '/trakt-config.json', true);
            try { x.timeout = 4000; } catch (e) {}
            x.onload = x.onerror = x.ontimeout = function () {
                if (x.status === 200 && x.responseText) {
                    try {
                        var j = JSON.parse(x.responseText);
                        if (j && j.client_id) {
                            saveAppCfg({
                                clientId: j.client_id || '',
                                clientSecret: j.client_secret || '',
                                redirectUri: j.redirect_uri || cfg.redirectUri,
                                proxyBase: j.proxy_base || cfg.proxyBase
                            });
                        }
                    } catch (e2) {}
                }
                cb(getAppCfg());
            };
            x.send();
        } catch (e) {
            cb(cfg);
        }
    }

    function getAuth() {
        return readJson('traktAuth', null);
    }
    function setAuth(a, sameSession) {
        if (!sameSession) authGeneration++;
        writeJson('traktAuth', a);
        if (!sameSession) {
            clearTraktListCache();
            cancelScrobbles();
        }
        syncSessionToServer(a);
    }
    function isSignedIn() {
        var a = getAuth();
        return !!(a && a.access_token);
    }
    function hasKeys() {
        var c = getAppCfg();
        return !!c.clientId;
    }

    var syncedOnce = false;
    function syncSessionToServer(authObj) {
        var base = getLanBase();
        if (!base) return;
        var a = authObj !== undefined ? authObj : getAuth();
        if (authObj === undefined && syncedOnce) return;
        syncedOnce = true;
        if ((!a || !a.access_token) && authObj !== null) return;
        var cfg = getAppCfg();
        try {
            var x = new XMLHttpRequest();
            authSyncSeq++;
            try { sessionStorage.setItem('traktSyncOrder', JSON.stringify({session: authSyncSession, seq: authSyncSeq})); } catch (orderError) {}
            x.open('POST', base + '/trakt/session?sync=' + encodeURIComponent(authSyncSession) + '&seq=' + authSyncSeq, true);
            x.setRequestHeader('Content-Type', 'application/json');
            try { x.timeout = 4000; } catch (e) {}
            if (!a || !a.access_token) {
                x.send('');
                return;
            }
            x.send(JSON.stringify({
                access_token: a.access_token,
                refresh_token: a.refresh_token || '',
                expires_in: a.expires_in || 86400,
                created_at: a.created_at || Math.floor(Date.now() / 1000),
                                  client_id: cfg.clientId,
                                  client_secret: cfg.clientSecret || '',
                                  redirect_uri: cfg.redirectUri || 'http://localhost',
                                  username: a.username || '',
                                  name: a.name || ''
            }));
        } catch (e) {}
    }

    var refreshing = null;
    var lanDisabled = false;

    function rawRequest(opts, cb) {
        var cfg = getAppCfg();
        if (!cfg.clientId) return cb({ status: 0, error: 'Chybí Trakt Client ID' }, null);
        var kind = opts.kind || 'api';
        var method = opts.method || 'GET';
        var path = opts.path || '/';
        var body = opts.body ? JSON.stringify(opts.body) : null;
        var needAuth = !!opts.auth;
        var token = opts.token || (getAuth() && getAuth().access_token) || '';

        function send(directOnly) {
            if (opts.cancelled && opts.cancelled()) return cb({ status: 0, error: 'Zrušeno' }, null);
            var viaProxy = !directOnly && !lanDisabled && !!cfg.proxyBase;
            var url = (viaProxy ? cfg.proxyBase + '/' + kind : (kind === 'auth' ? AUTH_URL : API_URL)) + path;
            var x;
            try {
                x = new XMLHttpRequest();
                x.open(method, url, true);
                try { x.timeout = opts.timeout || 15000; } catch (e) {}
                x.setRequestHeader('Content-Type', 'application/json');
                x.setRequestHeader('trakt-api-version', '2');
                x.setRequestHeader('trakt-api-key', cfg.clientId);
                if (token && (needAuth || opts.optionalAuth)) {
                    x.setRequestHeader('Authorization', 'Bearer ' + token);
                }
                x.onerror = x.ontimeout = function () {
                    if (opts.cancelled && opts.cancelled()) return cb({ status: 0, error: 'Zrušeno' }, null);
                    if (viaProxy) {
                        if (!opts.keepLan) lanDisabled = true;
                        return send(true);
                    }
                    cb({ status: 0, error: 'Síťová chyba spojení' }, null);
                };
                x.onload = function () {
                    if (viaProxy && x.status === 404 && url.indexOf('/trakt/') >= 0) {
                        if (!opts.keepLan) lanDisabled = true;
                        return send(true);
                    }
                    var data = null;
                    if (x.responseText) {
                        try { data = JSON.parse(x.responseText); } catch (e) { data = x.responseText; }
                    }
                    cb(null, { status: x.status, data: data });
                };
                if (opts.onRequest) opts.onRequest(x);
                x.send(body);
            } catch (e) {
                cb({ status: 0, error: 'Požadavek selhal' }, null);
            }
        }
        send(false);
    }

    function refreshToken(cb) {
        if (refreshing && refreshing.generation === authGeneration) {
            refreshing.callbacks.push(cb);
            return;
        }
        var generation = authGeneration;
        var batch = {generation: generation, callbacks: [cb]};
        refreshing = batch;

        function finish(ok, err) {
            if (refreshing === batch) refreshing = null;
            var q = batch.callbacks;
            batch.callbacks = [];
            for (var i = 0; i < q.length; i++) {
                try { q[i](ok, err); } catch (e) {}
            }
        }

        var auth = getAuth();
        var cfg = getAppCfg();
        if (!auth || !auth.refresh_token || !cfg.clientId) {
            return finish(false, 'Chybí refresh token');
        }

        function attempt(redir, canRetryAlt) {
            rawRequest({
                kind: 'auth',
                method: 'POST',
                path: '/oauth/token',
                body: (function () {
                    var b = {
                        refresh_token: auth.refresh_token,
                        client_id: cfg.clientId,
                        redirect_uri: redir,
                        grant_type: 'refresh_token'
                    };
                    if (cfg.clientSecret) b.client_secret = cfg.clientSecret;
                    return b;
                }())
            }, function (netErr, res) {
                if (generation !== authGeneration) return finish(false, 'Přihlášení se změnilo');
                if (netErr) return finish(false, netErr.error);
                if (res.status === 200 && res.data && res.data.access_token) {
                    var nextAuth = extend(auth, {
                        access_token: res.data.access_token,
                        refresh_token: res.data.refresh_token || auth.refresh_token,
                        expires_in: res.data.expires_in || 86400,
                        created_at: res.data.created_at || Math.floor(Date.now() / 1000)
                    });
                    setAuth(nextAuth, true);
                    if (redir !== cfg.redirectUri) saveAppCfg({ redirectUri: redir });
                    return finish(true, null);
                }
                if (res.status === 400 && canRetryAlt) {
                    var alt = redir === ALT_REDIRECT ? 'http://localhost' : ALT_REDIRECT;
                    return attempt(alt, false);
                }
                if (res.status === 400 || res.status === 401) {
                    setAuth(null);
                }
                finish(false, 'HTTP ' + res.status);
            });
        }
        attempt(cfg.redirectUri || 'http://localhost', true);
    }

    function ensureToken(cb) {
        var auth = getAuth();
        if (!auth || !auth.access_token) return cb(false);
        var now = Math.floor(Date.now() / 1000);
        var exp = (auth.created_at || 0) + (auth.expires_in || 86400);
        if (now >= exp - 600) {
            return refreshToken(function (ok) { cb(ok); });
        }
        cb(true);
    }

    function api(method, path, body, opts, cb) {
        if (typeof opts === 'function') { cb = opts; opts = {}; }
        opts = opts || {};
        var requireAuth = opts.auth !== false;
        var generation = authGeneration, sessionBound = requireAuth || (!!opts.optionalAuth && isSignedIn());
        function cancelled() {
            return (sessionBound && generation !== authGeneration) || (opts.cancelled && opts.cancelled());
        }
        function exec() {
            if (cancelled()) return cb({ status: 0, error: 'Zrušeno' }, null);
            rawRequest({
                kind: 'api',
                method: method,
                path: path,
                body: body,
                auth: requireAuth,
                optionalAuth: !!opts.optionalAuth,
                keepLan: opts.keepLan,
                onRequest: opts.onRequest,
                timeout: opts.timeout || 15000,
                cancelled: cancelled
            }, function (netErr, res) {
                if (cancelled()) return cb({ status: 0, error: 'Zrušeno' }, null);
                if (netErr) return cb(netErr, null);
                if (res.status === 401 && !opts._retried && getAuth() && getAuth().refresh_token) {
                    return refreshToken(function (ok) {
                        if (!ok) return cb({ status: 401, error: 'Vypršelo přihlášení Trakt.tv' }, null);
                        opts._retried = true;
                        exec();
                    });
                }
                if (res.status >= 200 && res.status < 300) {
                    return cb(null, res.data, res.status);
                }
                cb({ status: res.status, error: 'Trakt HTTP ' + res.status, data: res.data }, null);
            });
        }
        if (requireAuth || (opts.optionalAuth && isSignedIn())) {
            ensureToken(function (ok) {
                if (cancelled()) return cb({ status: 0, error: 'Zrušeno' }, null);
                if (requireAuth && !ok) return cb({ status: 401, error: 'Trakt.tv není přihlášen' }, null);
                exec();
            });
        } else {
            exec();
        }
    }

    // ---- Device Code Flow ----
    var pollTimer = 0;
    var activeFlow = 0;

    function stopDeviceAuth() {
        activeFlow++;
        clearTimeout(pollTimer);
        pollTimer = 0;
    }

    function startDeviceAuth(onCode, onDone) {
        stopDeviceAuth();
        var flowId = activeFlow;
        loadLanConfig(function (cfg) {
            if (flowId !== activeFlow) return;
            if (!cfg.clientId) return onDone(false, 'Nejprve vyplň Client ID.');
            rawRequest({
                kind: 'auth',
                method: 'POST',
                path: '/oauth/device/code',
                body: { client_id: cfg.clientId }
            }, function (netErr, res) {
                if (flowId !== activeFlow) return;
                if (netErr || !res || res.status !== 200 || !res.data || !res.data.device_code) {
                    return onDone(false, netErr ? netErr.error : 'Nepodařilo se získat kód (HTTP ' + (res ? res.status : 0) + ')');
                }
                var d = res.data;
                var intervalMs = Math.max(3, Number(d.interval) || 5) * 1000;
                var expiresAt = Date.now() + (Number(d.expires_in) || 600) * 1000;
                onCode(d, expiresAt);

                function poll() {
                    if (flowId !== activeFlow) return;
                    if (Date.now() >= expiresAt) {
                        return onDone(false, 'Platnost kódu vypršela. Zkus nový kód.');
                    }
                    rawRequest({
                        kind: 'auth',
                        method: 'POST',
                        path: '/oauth/device/token',
                        body: (function () {
                            var b = { code: d.device_code, client_id: cfg.clientId };
                            if (cfg.clientSecret) b.client_secret = cfg.clientSecret;
                            return b;
                        }())
                    }, function (pErr, pRes) {
                        if (flowId !== activeFlow) return;
                        if (pErr) {
                            pollTimer = setTimeout(poll, intervalMs);
                            return;
                        }
                        if (pRes.status === 200 && pRes.data && pRes.data.access_token) {
                            var authObj = {
                                access_token: pRes.data.access_token,
                                refresh_token: pRes.data.refresh_token || '',
                                expires_in: pRes.data.expires_in || 86400,
                                created_at: pRes.data.created_at || Math.floor(Date.now() / 1000),
                               username: '',
                               name: ''
                            };
                            setAuth(authObj);
                            var loginGeneration = authGeneration;
                            api('GET', '/users/settings', null, { auth: true }, function (_uErr, uData) {
                                if (loginGeneration !== authGeneration) return;
                                if (uData && uData.user) {
                                    authObj.username = uData.user.username || '';
                                    authObj.name = uData.user.name || '';
                                    setAuth(authObj, true);
                                }
                                onDone(true, authObj);
                            });
                            return;
                        }
                        if (pRes.status === 400) {
                            pollTimer = setTimeout(poll, intervalMs);
                            return;
                        }
                        if (pRes.status === 429) {
                            intervalMs = Math.min(30000, intervalMs + 5000);
                            pollTimer = setTimeout(poll, intervalMs);
                            return;
                        }
                        if (pRes.status === 418) return onDone(false, 'Přihlášení bylo na telefonu zamítnuto.');
                        if (pRes.status === 410 || pRes.status === 404 || pRes.status === 409) return onDone(false, 'Kód vypršel nebo byl již použit.');
                        pollTimer = setTimeout(poll, intervalMs);
                    });
                }
                pollTimer = setTimeout(poll, intervalMs);
            });
        });
    }

    function signOut(cb) {
        stopDeviceAuth();
        var auth = getAuth();
        var cfg = getAppCfg();
        if (auth && auth.access_token && cfg.clientId) {
            var revBody = { token: auth.access_token, client_id: cfg.clientId };
            if (cfg.clientSecret) revBody.client_secret = cfg.clientSecret;
            rawRequest({ kind: 'auth', method: 'POST', path: '/oauth/revoke', body: revBody }, function () {});
        }
        setAuth(null);
        if (cb) cb();
    }

    // ---- RAM-only list cache (prevents Tizen 2.3 localStorage/OOM freeze) ----
    var memLists = {};
    var memTrans = {};
    for (var kIdx = 5; kIdx <= 8; kIdx++) {
        try { localStorage.removeItem('traktList' + kIdx); } catch (re) {}
    }

    function clearTraktListCache() {
        memLists = {};
    }

    var GENRE_CS = {
        'action': 'Akční', 'adventure': 'Dobrodružný', 'animation': 'Animovaný', 'anime': 'Anime',
        'comedy': 'Komedie', 'crime': 'Krimi', 'documentary': 'Dokumentární', 'drama': 'Drama',
        'family': 'Rodinný', 'fantasy': 'Fantasy', 'history': 'Historický', 'horror': 'Horor',
        'music': 'Hudební', 'musical': 'Muzikál', 'mystery': 'Mysteriózní', 'romance': 'Romantický',
        'science-fiction': 'Sci-Fi', 'sci-fi': 'Sci-Fi', 'sport': 'Sportovní', 'sports': 'Sportovní',
        'thriller': 'Thriller', 'war': 'Válečný', 'western': 'Western', 'biography': 'Životopisný'
    };

    function mapGenres(arr) {
        if (!arr || !arr.length) return '';
        var out = [];
        for (var i = 0; i < arr.length && out.length < 3; i++) {
            var g = String(arr[i]).toLowerCase();
            out.push(GENRE_CS[g] || (g.charAt(0).toUpperCase() + g.slice(1)));
        }
        return out.join(', ');
    }

    function cleanIds(ids) {
        var out = {};
        if (!ids) return out;
        if (ids.trakt) out.trakt = ids.trakt;
        if (ids.slug) out.slug = ids.slug;
        if (ids.imdb) out.imdb = ids.imdb;
        if (ids.tmdb) out.tmdb = ids.tmdb;
        if (ids.tvdb) out.tvdb = ids.tvdb;
        return out;
    }

    function artworkUrl(value) {
        if (typeof value !== 'string') return '';
        var url = value.trim().replace(/^\/\//, '');
        if (/^[a-z0-9.-]+\.[a-z]{2,}\//i.test(url)) url = 'https://' + url;
        return /^https?:\/\/[a-z0-9.-]+\/[^\s]+$/i.test(url) ? url : '';
    }

    function readArtwork(media) {
        var images = media && media.images;
        function image(name) {
            var value = images && images[name];
            if (Array.isArray(value)) {
                for (var i = 0; i < value.length; i++) {
                    var url = artworkUrl(value[i]);
                    if (url) return url;
                }
                return '';
            }
            if (value && typeof value === 'object') {
                return artworkUrl(value.medium) || artworkUrl(value.thumb) || artworkUrl(value.full);
            }
            return artworkUrl(value);
        }
        return {poster: image('poster'), fanart: image('fanart')};
    }

    function normalizeItem(type, media, extra) {
        extra = extra || {};
        var ids = cleanIds(media.ids);
        var key = '/trakt/' + type + '/' + (ids.trakt || ids.slug || encodeURIComponent(media.title || 'x'));
        var trans = memTrans[key];
        var csTitle = extra.csTitle || (trans && trans.title) || '';
        var overview = (trans && trans.overview) || media.overview || '';
        var art = readArtwork(media);
        return {
            u: key,
             n: csTitle || media.title || 'Neznámý titul',
             origTitle: media.title || '',
             csTitle: csTitle,
             alt: media.title || '',
             y: media.year ? String(media.year) : '',
             r: media.rating ? Math.round(media.rating * 10) + '%' : '',
             g: mapGenres(media.genres),
             i: '',
             poster: art.poster,
             fanart: art.fanart,
             c: overview ? (overview.length > 200 ? overview.slice(0, 197).replace(/\s+\S*$/, '') + '…' : overview) : '',
             overview: overview,
             series: type === 'show',
             traktType: type,
             traktIds: ids,
             season: extra.season || 0,
             seasonKnown: extra.season != null && extra.season !== '',
             episode: extra.episode || 0,
             epTitle: extra.epTitle || '',
             progress: extra.progress || 0,
             playbackId: extra.playbackId || 0,
             isNextEp: !!extra.isNextEp,
             listedAt: extra.listedAt || ''
        };
    }

    function getArtwork(item, cb, cancelled) {
        var ids = (item && item.traktIds) || {}, id = ids.trakt || ids.slug, current = null, stopped = false;
        function cancel() {
            stopped = true;
            if (!current) return;
            current.onload = current.onerror = current.ontimeout = null;
            try { current.abort(); } catch (e) {}
            current = null;
        }
        function isCancelled() { return stopped || (cancelled && cancelled()); }
        if (!id || (item.traktType !== 'movie' && item.traktType !== 'show')) {
            cb(null);
            return cancel;
        }
        var path = '/' + (item.traktType === 'show' ? 'shows' : 'movies') + '/' + encodeURIComponent(id);
        api('GET', path + '?extended=images', null, {
            auth: false, timeout: 8000, keepLan: true, cancelled: isCancelled,
            onRequest: function (request) { current = request; }
        }, function (err, data) {
            current = null;
            if (stopped) return;
            if (err) return cb(null);
            var art = readArtwork(data);
            cb(art.poster || art.fanart ? art : null);
        });
        return cancel;
    }

    function getCzTranslation(item, cb) {
        if (!item || !item.traktIds || !item.traktType) return cb(null);
        if (item.csTitle && item.overview) return cb({ title: item.csTitle, overview: item.overview });
        if (memTrans[item.u]) return cb(memTrans[item.u]);
        var id = item.traktIds.slug || item.traktIds.trakt;
        if (!id) return cb(null);
        var endpoint = '/' + (item.traktType === 'show' ? 'shows' : 'movies') + '/' + encodeURIComponent(id) + '/translations/cs';
        api('GET', endpoint, null, { auth: false }, function (err, data) {
            if (err || !data || !data.length) return cb(null);
            var t = data[0];
            var res = {
                title: (t.title || '').trim(),
            overview: (t.overview || '').replace(/\s+/g, ' ').trim()
            };
            if (res.overview.length > 200) res.overview = res.overview.slice(0, 197).replace(/\s+\S*$/, '') + '…';
            memTrans[item.u] = res;
            cb(res);
        });
    }

    function getShowNextEpisode(showId, cb) {
        if (!isSignedIn() || !showId) return cb(null);
        api('GET', '/shows/' + encodeURIComponent(showId) + '/progress/watched?hidden=false&specials=false&count_specials=false', null, { auth: true }, function (err, data) {
            if (err || !data || !data.next_episode) return cb(null);
            cb(data.next_episode);
        });
    }

    function changedListSession() {
        return {status: 401, error: 'Přihlášení k Trakt.tv se změnilo'};
    }

    function validListRows(data) {
        return Array.isArray(data) && data.every(function (row) {
            return row && typeof row === 'object' && !Array.isArray(row);
        });
    }

    function listResponseError(err, data) {
        return err || (validListRows(data) ? null : {status: 502, error: 'Neplatná odpověď Trakt.tv'});
    }

    function loadViaLanServer(tab, force, cb) {
        var generation = authGeneration;
        function done(handled, err, items) {
            if (generation !== authGeneration) return cb(true, changedListSession(), []);
            cb(handled, err, items);
        }
        var base = getLanBase();
        if (!base || lanDisabled) return done(false, null, null);
        syncSessionToServer();
        try {
            var x = new XMLHttpRequest();
            x.open('GET', base + '/trakt/list?tab=' + tab + '&force=' + (force ? '1' : '0'), true);
            try { x.timeout = 20000; } catch (e) {}
            x.onerror = x.ontimeout = function () {
                done(false, { status: 0, error: 'Server nedostupný' }, null);
            };
            x.onload = function () {
                if (x.status === 404) return done(false, null, null);
                var data = null;
                try { data = JSON.parse(x.responseText); } catch (e) {}
                if (x.status === 200 && validListRows(data)) {
                    return done(true, null, data);
                }
                if (x.status === 401) {
                    return done(true, { status: 401, error: (data && data.error) || 'Přihlas se k Trakt.tv' }, []);
                }
                done(false, { status: x.status, error: 'Trakt HTTP ' + x.status }, null);
            };
            x.send();
        } catch (e) {
            done(false, null, null);
        }
    }

    function memValid(tab, ttlSec) {
        var c = memLists[tab];
        if (!c || !c.items) return null;
        if ((Date.now() - c.at) / 1000 > ttlSec) return null;
        return c.items;
    }

    function finishDirectList(tab, error, items, cb) {
        if (error) {
            var previous = memValid(tab, 3600);
            if (previous && error.status !== 401 && error.status !== 403) return cb(null, previous);
            return items.length ? cb(null, items) : cb(error, []);
        }
        memLists[tab] = { at: Date.now(), items: items };
        cb(null, items);
    }

    function loadInProgress(force, cb) {
        if (!isSignedIn()) return cb({ status: 401, error: 'Přihlas se k Trakt.tv' }, []);
        if (!force) {
            var m = memValid(5, 90);
            if (m) return cb(null, m);
        }
        var generation = authGeneration;
        loadViaLanServer(5, force, function (handled, err, items) {
            if (handled) {
                if (!err) memLists[5] = { at: Date.now(), items: items };
                return cb(err, items || []);
            }
            var doneCount = 0, pbMovies = [], pbEps = [], firstErr = null;
            function finish() {
                if (++doneCount < 2) return;
                if (generation !== authGeneration) return cb(changedListSession(), []);
                var out = [];
                for (var i = 0; i < pbMovies.length; i++) {
                    if (pbMovies[i].movie) out.push(normalizeItem('movie', pbMovies[i].movie, {
                        progress: Math.round(pbMovies[i].progress || 0),
                                                                  playbackId: pbMovies[i].id || 0,
                                                                  listedAt: pbMovies[i].paused_at || ''
                    }));
                }
                for (var j = 0; j < pbEps.length; j++) {
                    var pe = pbEps[j];
                    if (pe.show && pe.episode) out.push(normalizeItem('show', pe.show, {
                        season: pe.episode.season,
                        episode: pe.episode.number,
                        epTitle: pe.episode.title || '',
                        progress: Math.round(pe.progress || 0),
                                                                      playbackId: pe.id || 0,
                                                                      listedAt: pe.paused_at || ''
                    }));
                }
                out.sort(function (a, b) { return String(b.listedAt).localeCompare(String(a.listedAt)); });
                finishDirectList(5, firstErr, out, cb);
            }
            api('GET', '/sync/playback/movies?limit=25', null, { auth: true }, function (e, d) {
                e = listResponseError(e, d); if (e) firstErr = firstErr || e; else if (d && d.length) pbMovies = d;
                finish();
            });
            api('GET', '/sync/playback/episodes?limit=25', null, { auth: true }, function (e, d) {
                e = listResponseError(e, d); if (e) firstErr = firstErr || e; else if (d && d.length) pbEps = d;
                finish();
            });
        });
    }

    function loadCombinedUserList(tab, pathMovies, pathShows, force, cb) {
        if (!isSignedIn()) return cb({ status: 401, error: 'Přihlas se k Trakt.tv' }, []);
        if (!force) {
            var m = memValid(tab, 180);
            if (m) return cb(null, m);
        }
        var generation = authGeneration;
        loadViaLanServer(tab, force, function (handled, err, items) {
            if (handled) {
                if (!err) memLists[tab] = { at: Date.now(), items: items };
                return cb(err, items || []);
            }
            var done = 0, movies = [], shows = [], firstErr = null;
            function finish() {
                if (++done < 2) return;
                if (generation !== authGeneration) return cb(changedListSession(), []);
                var out = [];
                for (var i = 0; i < movies.length; i++) if (movies[i].movie) out.push(normalizeItem('movie', movies[i].movie, { listedAt: movies[i].listed_at || '' }));
                for (var j = 0; j < shows.length; j++) if (shows[j].show) out.push(normalizeItem('show', shows[j].show, { listedAt: shows[j].listed_at || '' }));
                out.sort(function (a, b) { return String(b.listedAt).localeCompare(String(a.listedAt)); });
                finishDirectList(tab, firstErr, out, cb);
            }
            api('GET', pathMovies, null, { auth: true }, function (e, d) { e = listResponseError(e, d); if (e) firstErr = firstErr || e; else if (d && d.length) movies = d; finish(); });
            api('GET', pathShows, null, { auth: true }, function (e, d) { e = listResponseError(e, d); if (e) firstErr = firstErr || e; else if (d && d.length) shows = d; finish(); });
        });
    }

    function loadFavorites(force, cb) {
        loadCombinedUserList(6, '/sync/favorites/movies?page=1&limit=40', '/sync/favorites/shows?page=1&limit=40', force, cb);
    }

    function loadWatchlist(force, cb) {
        loadCombinedUserList(7, '/sync/watchlist/movies?page=1&limit=40', '/sync/watchlist/shows?page=1&limit=40', force, cb);
    }

    function shuffle(arr) {
        for (var i = arr.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
        }
        return arr;
    }

    function loadRecommended(force, cb) {
        if (!hasKeys()) return cb({ status: 0, error: 'Chybí Trakt API klíče' }, []);
        if (!force) {
            var m = memValid(8, 300);
            if (m) return cb(null, m);
        }
        var generation = authGeneration;
        loadViaLanServer(8, force, function (handled, err, items) {
            if (handled) {
                if (!err) memLists[8] = { at: Date.now(), items: items };
                return cb(err, items || []);
            }
            var signed = isSignedIn(), pg = 1 + Math.floor(Math.random() * 4), need = signed ? 4 : 2, done = 0, buckets = [], firstErr = null;
            function pushItems(type, arr, unwrapKey) {
                if (!arr || !arr.length) return;
                for (var i = 0; i < arr.length; i++) {
                    var med = unwrapKey ? arr[i][unwrapKey] : arr[i];
                    if (med && med.ids) buckets.push(normalizeItem(type, med));
                }
            }
            function finish() {
                if (++done < need) return;
                if (generation !== authGeneration) return cb(changedListSession(), []);
                var seen = {}, out = [];
                shuffle(buckets);
                for (var i = 0; i < buckets.length; i++) {
                    var k = buckets[i].u;
                    if (!seen[k]) { seen[k] = 1; out.push(buckets[i]); }
                }
                out = out.slice(0, 50);
                finishDirectList(8, firstErr, out, cb);
            }
            if (signed) {
                api('GET', '/recommendations/movies?limit=20', null, { auth: true }, function (e, d) { e = listResponseError(e, d); if (e) firstErr = firstErr || e; else pushItems('movie', d, null); finish(); });
                api('GET', '/recommendations/shows?limit=20', null, { auth: true }, function (e, d) { e = listResponseError(e, d); if (e) firstErr = firstErr || e; else pushItems('show', d, null); finish(); });
            }
            api('GET', '/movies/trending?page=' + pg + '&limit=15', null, { auth: false }, function (e, d) { e = listResponseError(e, d); if (e) firstErr = firstErr || e; else pushItems('movie', d, 'movie'); finish(); });
            api('GET', '/shows/trending?page=' + pg + '&limit=15', null, { auth: false }, function (e, d) { e = listResponseError(e, d); if (e) firstErr = firstErr || e; else pushItems('show', d, 'show'); finish(); });
        });
    }

    // ---- Mutations (Favorites / Watchlist) ----
    function buildSyncPayload(item) {
        var ids = item.traktIds || {};
        var entry = { ids: cleanIds(ids) };
        if (!entry.ids.trakt && !entry.ids.imdb && !entry.ids.tmdb) {
            entry.title = item.origTitle || item.alt || item.n;
            if (item.y) entry.year = parseInt(item.y, 10) || undefined;
        }
        return item.traktType === 'show' || item.series ? { shows: [entry] } : { movies: [entry] };
    }

    function toggleFavorite(item, add, cb) {
        var generation = authGeneration;
        resolveMedia({
            title: item.origTitle || item.n,
            altTitle: item.alt || '',
            year: item.y || '',
            isSeries: !!(item.series || item.traktType === 'show'),
                     traktIds: item.traktIds
        }, function (resolved, lookupError) {
            if (generation !== authGeneration) return cb({ error: 'Zrušeno' });
            if (lookupError) return cb(lookupError);
            if (!resolved || !resolved.traktIds) return cb({ error: 'Titul se nepodařilo najít na Trakt.tv' });
            item.traktIds = resolved.traktIds;
            item.traktType = resolved.traktType;
            api('POST', add ? '/sync/favorites' : '/sync/favorites/remove', buildSyncPayload(item), { auth: true }, function (err) {
                if (!err) delete memLists[6];
                cb(err);
            });
        });
    }

    function toggleWatchlist(item, add, cb) {
        var generation = authGeneration;
        var knownIds = item.traktIds && (item.traktIds.trakt || item.traktIds.imdb || item.traktIds.tmdb);
        var expectedType = item.series || item.traktType === 'show' ? 'show' : 'movie';
        var expectedYear = parseInt(item.y, 10) || 0;
        resolveMedia({
            title: item.origTitle || item.n,
            altTitle: item.alt || '',
            year: item.y || '',
            isSeries: !!(item.series || item.traktType === 'show'),
                     traktIds: item.traktIds
        }, function (resolved, lookupError) {
            if (generation !== authGeneration) return cb({ error: 'Zrušeno' });
            if (lookupError) return cb(lookupError);
            if (!resolved || !resolved.traktIds) return cb({ error: 'Titul se nepodařilo najít na Trakt.tv' });
            if (!knownIds && (resolved.traktType !== expectedType ||
                (expectedYear && resolved.year && Math.abs(expectedYear - resolved.year) > 1)))
                return cb({ error: 'Nalezený titul neodpovídá typu nebo roku.' });
            item.traktIds = resolved.traktIds;
            item.traktType = resolved.traktType;
            api('POST', add ? '/sync/watchlist' : '/sync/watchlist/remove', buildSyncPayload(item), { auth: true }, function (err, data) {
                var missing = data && data.not_found;
                if (!err && missing && ((Array.isArray(missing.movies) && missing.movies.length) ||
                    (Array.isArray(missing.shows) && missing.shows.length))) err = {error:'Titul Trakt.tv nepřijal.'};
                if (!err) delete memLists[7];
                cb(err);
            });
        });
    }

    // ---- Search / Resolve / Scrobble ----
    function parseTitle(raw) {
        var s = String(raw || '').replace(/\.(mp4|mkv|avi|mov|wmv)$/i, '').replace(/[_]+/g, ' ').trim();
        var season = 0, episode = 0, year = '';
        var epM = /\bS(\d{1,2})\s*E(\d{1,3})\b/i.exec(s) || /\b(\d{1,2})x(\d{1,3})\b/i.exec(s);
        if (epM) {
            season = parseInt(epM[1], 10) || 0;
            episode = parseInt(epM[2], 10) || 0;
            s = s.slice(0, epM.index) + ' ' + s.slice(epM.index + epM[0].length);
        }
        var yrM = /[\[(](19\d{2}|20[0-3]\d)[\])]|(?:^|\s)(19\d{2}|20[0-3]\d)(?=\s|$)/.exec(s);
        if (yrM) {
            year = yrM[1] || yrM[2] || '';
            s = s.slice(0, yrM.index) + ' ' + s.slice(yrM.index + yrM[0].length);
        }
        s = s.replace(/\b(cz|sk|dabing|titulky|tit|dab|hd|fhd|uhd|4k|1080p|720p|480p|hevc|x264|x265|h264|h265|webrip|bluray|dvdrip|tvrip)\b/gi, ' ')
        .replace(/\s*\([^)]*\)\s*/g, ' ')
.replace(/\s*\[[^\]]*\]\s*/g, ' ')
.replace(/[\s–-]+$/g, '')
.replace(/\s+/g, ' ').trim();
return { title: s, year: year, season: season, episode: episode, isSeries: !!(epM && episode) };
    }

    function episodePart(value, min) {
        if (typeof value === 'string') {
            if (!/^\d+$/.test(value)) return false;
        } else if (typeof value !== 'number') return false;
        var number = Number(value);
        return isFinite(number) && number >= min && Math.floor(number) === number;
    }

    function hasEpisode(media) {
        return !!media && episodePart(media.season, 0) && episodePart(media.episode, 1);
    }

    var memResolve = {};
    function resolveMedia(info, cb) {
        if (!info) return cb(null);
        if (info.traktIds && (info.traktIds.trakt || info.traktIds.imdb || info.traktIds.tmdb)) {
            return cb({
                traktType: info.isSeries ? 'show' : 'movie',
                traktIds: cleanIds(info.traktIds),
                      title: info.title || info.altTitle || '',
                      year: info.year ? parseInt(info.year, 10) || 0 : 0,
                      season: info.season == null ? null : info.season,
                      episode: info.episode || 0
            });
        }
        if (!hasKeys()) return cb(null);
        var qTitle = (info.altTitle || info.title || '').trim();
        if (!qTitle || qTitle.length < 2) return cb(null);
        var kindParam = info.isSeries === true ? 'show' : (info.isSeries === false ? 'movie' : 'movie,show');
        var cacheKey = kindParam + '|' + qTitle.toLowerCase() + '|' + (info.year || '');
        if (memResolve[cacheKey]) {
            var hit = memResolve[cacheKey];
            if (!hit.traktIds) return cb(null);
            return cb({
                traktType: hit.traktType,
                traktIds: hit.traktIds,
                title: hit.title,
                year: hit.year,
                season: info.season == null ? null : info.season,
                episode: info.episode || 0
            });
        }

        function doSearch(q, allowFallback) {
            var url = '/search/' + kindParam + '?query=' + encodeURIComponent(q) + '&limit=8';
            api('GET', url, null, { auth: false }, function (err, data) {
                if (err) return cb(null, err);
                if (!Array.isArray(data)) return cb(null, { status: 0, error: 'Neplatná odpověď Trakt.tv' });
                if (!data.length) {
                    if (allowFallback && info.title && info.altTitle && q === info.altTitle) {
                        return doSearch(info.title, false);
                    }
                    memResolve[cacheKey] = { traktIds: null };
                    return cb(null);
                }
                var best = null, bestScore = -999;
                var wantY = info.year ? parseInt(info.year, 10) : 0;
                for (var i = 0; i < data.length; i++) {
                    var row = data[i], m = row.movie || row.show;
                    if (!m || !m.ids) continue;
                    var sc = (row.score || 0) * 0.1;
                    if (wantY && m.year) {
                        if (m.year === wantY) sc += 50;
                        else if (Math.abs(m.year - wantY) <= 1) sc += 20;
                        else sc -= 20;
                    }
                    if (info.isSeries === true && row.type === 'show') sc += 30;
                    if (info.isSeries === false && row.type === 'movie') sc += 30;
                    if (m.title && m.title.toLowerCase() === q.toLowerCase()) sc += 25;
                    if (sc > bestScore) { bestScore = sc; best = row; }
                }
                if (!best) return cb(null);
                var obj = best.movie || best.show;
                var resolved = {
                    traktType: best.type === 'show' ? 'show' : 'movie',
                    traktIds: cleanIds(obj.ids),
                title: obj.title || q,
                year: obj.year || 0
                };
                memResolve[cacheKey] = resolved;
                resolved.season = info.season == null ? null : info.season;
                resolved.episode = info.episode || 0;
                cb(resolved);
            });
        }
        doSearch(qTitle, true);
    }

    var lastScrobble = null, scrobblePending = [];

    function finishScrobble(sent, ok) {
        if (!sent.pending) return;
        sent.pending = false;
        var index = scrobblePending.indexOf(sent);
        if (index >= 0) scrobblePending.splice(index, 1);
        sent.at = Date.now();
        if (!ok && lastScrobble === sent) lastScrobble = null;
        if (ok && (sent.action === 'pause' || sent.action === 'stop')) delete memLists[5];
        var callbacks = sent.callbacks;
        sent.callbacks = [];
        callbacks.forEach(function (done) { try { done(ok); } catch (e) {} });
    }

    // Navigation aborts XHR on some TVs. Give pending playback updates a brief
    // chance to finish, without making the next screen depend on Trakt.
    function afterScrobbles(done) {
        if (!scrobblePending.length) return done();
        var timer = setTimeout(finish, 750);
        function finish() {
            if (!done) return;
            var next = done;
            done = null;
            clearTimeout(timer);
            next();
        }
        function waitForBatch() {
            if (!done) return;
            var pending = scrobblePending.slice(), remaining = pending.length;
            if (!remaining) return finish();
            pending.forEach(function (sent) {
                sent.callbacks.push(function () { if (--remaining === 0) waitForBatch(); });
            });
        }
        waitForBatch();
    }

    function cancelScrobbles() {
        var cancelled = scrobblePending;
        scrobblePending = [];
        lastScrobble = null;
        cancelled.forEach(function (sent) { finishScrobble(sent, false); });
    }

    function scrobble(action, media, progress, cb) {
        if (!isSignedIn() || !media || !media.traktIds) {
            if (cb) cb(false);
            return;
        }
        var pct = Math.max(0, Math.min(100, Math.round((Number(progress) || 0) * 10) / 10));
        var ids = cleanIds(media.traktIds);
        var payload = { progress: pct };
        if (media.traktType === 'show') {
            if (!hasEpisode(media)) { if (cb) cb(false); return; }
            payload.show = { ids: ids };
            payload.episode = { season: Number(media.season), number: Number(media.episode) };
        } else {
            payload.movie = { ids: ids };
        }
        var sig = JSON.stringify([action, media.traktType, ids, payload.episode || null, Math.round(pct)]);
        if (lastScrobble && sig === lastScrobble.sig &&
            (lastScrobble.pending || Date.now() - lastScrobble.at < 10000)) {
            if (cb && lastScrobble.pending) lastScrobble.callbacks.push(cb);
            else if (cb) cb(true);
            return;
        }
        var sent = {sig: sig, action: action, pending: true, at: 0, callbacks: cb ? [cb] : []};
        var generation = authGeneration;
        lastScrobble = sent;
        scrobblePending.push(sent);
        api('POST', '/scrobble/' + action, payload, {
            auth: true, cancelled: function () { return !sent.pending || generation !== authGeneration; }
        }, function (err) { finishScrobble(sent, !err); });
    }

    // ---- TV Remote & Yatse Bridge ----

    var remRunning = false, remPollXhr = null, remPollDeadline = 0, remNextTimer = 0, remStateTimer = 0, remSeq = -1, remOpts = null;
    var remStateXhr = null, remStatePending = false, remStateDeadline = 0, remOnline = null, remLifecycle = null, remPageHidden = false;
    var remStateRetry = 0, remStateFailures = 0;
    var remStateSession = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    var remStateSeq = 0;
    var remAudioSeq = 0;
    var remEpoch = '';
    try {
        var report = JSON.parse(sessionStorage.getItem('yatseStateOrder') || '{}');
        if (report && typeof report.session === 'string' && typeof report.seq === 'number') {
            remStateSession = report.session;
            remStateSeq = report.seq;
        }
    } catch (e) {}
    try {
        var cursor = JSON.parse(sessionStorage.getItem('yatseCursor') || '{}');
        if (cursor && typeof cursor.seq === 'number') {
            remSeq = cursor.seq;
            remEpoch = cursor.epoch || '';
            remAudioSeq = cursor.audioSeq || 0;
        }
    } catch (e) {}

    function saveRemoteCursor() {
        try {
            sessionStorage.setItem('yatseCursor', JSON.stringify({seq: remSeq, epoch: remEpoch, audioSeq: remAudioSeq}));
        } catch (e) {}
    }

    function applyRemoteAudio(cmd) {
        try {
            var audio = window.tizen.tvaudiocontrol;
            if (cmd.action === 'volume') audio.setVolume(cmd.volume);
            else audio.setMute(cmd.muted);
        } finally {
            // Report what the TV actually applied, including when an API call failed.
            remAudioSeq = cmd.seq;
            saveRemoteCursor();
            pushState();
        }
    }

    function isRemoteAudio(cmd) { return cmd && (cmd.action === 'volume' || cmd.action === 'mute'); }

    function releaseRemotePoll(request, abort) {
        if (remPollXhr !== request) return false;
        remPollXhr = null;
        clearTimeout(remPollDeadline);
        remPollDeadline = 0;
        request.onload = request.onerror = request.ontimeout = null;
        if (abort) try { request.abort(); } catch (e) {}
        return true;
    }

    function releaseRemoteState(request, abort) {
        if (remStateXhr !== request) return false;
        remStateXhr = null;
        clearTimeout(remStateDeadline);
        remStateDeadline = 0;
        request.onload = request.onerror = request.ontimeout = null;
        if (abort) try { request.abort(); } catch (e) {}
        return true;
    }

    function resetRemoteStateTransport() {
        clearTimeout(remStateRetry);
        remStateRetry = remStateFailures = 0;
        remStatePending = false;
        if (remStateXhr) releaseRemoteState(remStateXhr, true);
    }

    function resetRemoteTransport() {
        clearTimeout(remNextTimer);
        remNextTimer = 0;
        if (remPollXhr) releaseRemotePoll(remPollXhr, true);
        resetRemoteStateTransport();
    }

    function remoteHidden() {
        return remPageHidden || (typeof document !== 'undefined' && !!document.hidden);
    }

    function suspendRemoteTransport() {
        clearInterval(remStateTimer);
        remStateTimer = 0;
        resetRemoteTransport();
    }

    function stopRemote() {
        remRunning = false;
        if (remOnline && typeof window !== 'undefined' && typeof window.removeEventListener === 'function')
            window.removeEventListener('online', remOnline);
        if (remLifecycle) {
            if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                window.removeEventListener('pagehide', remLifecycle.hide, true);
                window.removeEventListener('pageshow', remLifecycle.show);
            }
            if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function')
                document.removeEventListener('visibilitychange', remLifecycle.visibility);
        }
        remLifecycle = null;
        remOnline = null;
        suspendRemoteTransport();
    }

    function retryRemoteState() {
        if (!remRunning || remoteHidden() || remStateRetry) return;
        remStatePending = false;
        remStateFailures = Math.min(remStateFailures + 1, 3);
        var delay = remStateFailures === 1 ? 500 : remStateFailures === 2 ? 1500 : 3000;
        remStateRetry = setTimeout(function () {
            remStateRetry = 0;
            pushState();
        }, delay);
    }

    function pushState() {
        if (!remRunning || remoteHidden() || !remOpts || !remOpts.getState || remStateRetry) return;
        var base = getLanBase();
        if (!base) return;
        if (remStateXhr) {
            remStatePending = true;
            return;
        }
        var x;
        try {
            var st = remOpts.getState();
            try { st.novaEnabled = JSON.parse(localStorage.getItem('iptv.nova.disabled') || 'false') !== true; }
            catch (novaError) { st.novaEnabled = false; }
            try {
                var audio = window.tizen.tvaudiocontrol, hasAudioState = false;
                try { st.volume = audio.getVolume(); hasAudioState = true; } catch (volumeError) {}
                try { st.muted = audio.isMute(); hasAudioState = true; } catch (muteError) {}
                if (hasAudioState) {
                    st.audioSeq = remAudioSeq;
                    if (remEpoch) st.epoch = remEpoch;
                }
            } catch (audioError) {}
            if (st.playSession || st.tubeQueueSession || st.playLoadingSession) {
                st.commandSeq = remSeq;
                if (remEpoch) st.epoch = remEpoch;
            }
            st.stateSession = remStateSession;
            st.stateSeq = ++remStateSeq;
            try {
                sessionStorage.setItem('yatseStateOrder', JSON.stringify({session: remStateSession, seq: remStateSeq}));
            } catch (e) {}
            x = remStateXhr = new XMLHttpRequest();
            x.open('POST', base + '/tv/state', true);
            x.setRequestHeader('Content-Type', 'application/json');
            try { x.timeout = 4000; } catch (e) {}
            var finish = function (ok, abort) {
                if (!releaseRemoteState(x, abort)) return;
                if (!ok) return retryRemoteState();
                remStateFailures = 0;
                if (!remStatePending) return;
                remStatePending = false;
                pushState();
            };
            x.onload = function () { finish(x.status >= 200 && x.status < 300); };
            x.onerror = function () { finish(false, false); };
            x.ontimeout = function () { finish(false, true); };
            // The TV's WebKit can leave a POST open even after its XHR timeout.
            remStateDeadline = setTimeout(function () { finish(false, true); }, 5000);
            x.send(JSON.stringify(st));
        } catch (e) {
            if (x) releaseRemoteState(x, true);
            retryRemoteState();
        }
    }

    function routeRemoteText(cmd) {
        if (cmd.inputText !== true || (cmd.action !== 'search' && cmd.action !== 'tube_search')) return cmd;
        var text = cmd.action === 'tube_search' ? cmd.query : cmd.title;
        if (typeof text !== 'string' || !remOpts.getState) return cmd;
        var state = remOpts.getState();
        if (!state) return cmd;
        if (state.page === 'tube') return extend(cmd, {action: 'tube_search', query: text});
        if (state.page === 'iptv' || state.page === 'play') {
            return extend(cmd, {action: 'search', title: text, isSeries: false});
        }
        return cmd;
    }

    function remoteTargetMatches(cmd) {
        if (typeof cmd.playerId === 'undefined' && !cmd.queueSession && !cmd.playSession &&
            !cmd.playLoadingSession && !cmd.openTicket) return true;
        var state = remOpts.getState && remOpts.getState();
        return state && (!cmd.openTicket || state.page === 'tube') &&
            (!cmd.playLoadingSession || state.page === 'play') &&
            (!cmd.playSession || cmd.playSession === state.playSession) &&
            (!cmd.queueSession || cmd.queueSession === state.tubeQueueSession) &&
            (typeof cmd.playerId === 'undefined' || cmd.playerId === (state.page === 'tube' && state.mediaType === 'audio' ? 0 : 1));
    }

    function isAbsoluteQueueJump(cmd) {
        return cmd && cmd.action === 'tube_step' && typeof cmd.position === 'number' &&
            cmd.position >= 0 && Math.floor(cmd.position) === cmd.position &&
            !!cmd.queueId && !!cmd.queueSession && !cmd.playSession && !cmd.playLoadingSession &&
            !cmd.openTicket && typeof cmd.intentVersion === 'undefined';
    }

    function sameAbsoluteQueueJump(first, next) {
        return isAbsoluteQueueJump(next) && first.queueId === next.queueId &&
            first.queueSession === next.queueSession && first.playerId === next.playerId;
    }

    function queueJumpRunEnd(cmds, index) {
        var first = cmds[index];
        if (!isAbsoluteQueueJump(first) || !sameAbsoluteQueueJump(first, cmds[index + 1])) return index;
        var state = remOpts.getState && remOpts.getState();
        var size = state && state.tubeQueueBlock ? state.tubeQueueBlock.size : 0;
        if (!state || state.page !== 'tube' || state.queueId !== first.queueId ||
            state.tubeQueueSession !== first.queueSession || !(first.position < size)) return index;
        while (sameAbsoluteQueueJump(first, cmds[index + 1]) && cmds[index + 1].position < size) index++;
        return index;
    }

    function startRemote(opts) {
        stopRemote();
        var base = getLanBase();
        if (!base) return;
        if (opts.syncTrakt !== false) syncSessionToServer();
        // A browser viewing the same UI is not a second receiver for the living-room TV.
        if (!(typeof LAN_YATSE_PREVIEW !== 'undefined' && LAN_YATSE_PREVIEW === true) &&
            !(typeof window !== 'undefined' && window.tizen && window.tizen.application &&
                typeof window.tizen.application.getCurrentApplication === 'function')) return;
        remOpts = opts;
        remRunning = true;
        remPageHidden = false;
        var pollWasDown = false, lastHeartbeat = 0;

        function poll() {
            remNextTimer = 0;
            if (!remRunning || remoteHidden()) return;
            var x;
            try {
                x = remPollXhr = new XMLHttpRequest();
                x.open('GET', base + '/tv/poll?since=' + remSeq + '&epoch=' + encodeURIComponent(remEpoch) +
                    '&stateSession=' + encodeURIComponent(remStateSession), true);
            } catch (e) {
                remPollXhr = null;
                pollWasDown = true;
                remNextTimer = setTimeout(poll, 3000);
                return;
            }
            var pollTimeout = 20000;
            try { x.timeout = pollTimeout; } catch (e) {}
            function pollFailed(delay, abort) {
                if (!remRunning || !releaseRemotePoll(x, abort)) return;
                pollWasDown = true;
                remNextTimer = setTimeout(poll, delay);
            }
            x.onerror = function () { pollFailed(2000, false); };
            x.ontimeout = function () { pollFailed(2000, true); };
            x.onload = function () {
                if (!remRunning || !releaseRemotePoll(x, false)) return;
                if (x.status === 200 && x.responseText) {
                    try {
                        var res = JSON.parse(x.responseText);
                        var reconnecting = res && res.epoch && (remSeq < 0 || res.epoch !== remEpoch);
                        // The server normally sends only newer commands. Validate and filter the
                        // batch before coalescing it so repeated replies cannot replay Stop.
                        if (!res || typeof res.seq !== 'number' || res.seq < 0 || res.seq > 9007199254740991 ||
                            Math.floor(res.seq) !== res.seq || !Array.isArray(res.cmds) ||
                            (!reconnecting && res.seq < remSeq)) throw new Error('Invalid poll response');
                        var last = reconnecting ? -1 : remSeq, fresh = [];
                        if (reconnecting && typeof res.baseline === 'number') {
                            if (res.baseline < 0 || res.baseline > res.seq || Math.floor(res.baseline) !== res.baseline)
                                throw new Error('Invalid poll baseline');
                            last = res.baseline;
                        }
                        var previousCommandSeq = -1;
                        for (var n = 0; n < res.cmds.length; n++) {
                            var candidate = res.cmds[n];
                            if (!candidate || typeof candidate.seq !== 'number' || candidate.seq < 0 ||
                                candidate.seq > res.seq || Math.floor(candidate.seq) !== candidate.seq ||
                                candidate.seq < previousCommandSeq)
                                throw new Error('Invalid command sequence');
                            previousCommandSeq = candidate.seq;
                            if (candidate.seq > last) {
                                fresh.push(candidate);
                                last = candidate.seq;
                            }
                        }
                        res.cmds = fresh;
                        var epochChanged = res.epoch && res.epoch !== remEpoch;
                        var serverRestarted = remEpoch && epochChanged;
                        if (epochChanged) {
                            remEpoch = res.epoch;
                            remAudioSeq = 0;
                        }
                        var audioBaseline = reconnecting && (!res.cmds || !res.cmds.length) ? res.seq :
                            reconnecting ? res.baseline : null;
                        if (typeof audioBaseline === 'number' && audioBaseline >= 0 && audioBaseline <= res.seq &&
                            Math.floor(audioBaseline) === audioBaseline) remAudioSeq = audioBaseline;
                        else audioBaseline = null;
                        var recovered = pollWasDown || serverRestarted;
                        if (recovered) {
                            pollWasDown = false;
                            // Drop a pre-recovery report before a command can publish fresh state.
                            resetRemoteStateTransport();
                        }
                        if (res && res.cmds && res.cmds.length && remOpts && remOpts.onCmd) {
                            for (var i = 0; i < res.cmds.length; i++) {
                                var cmd = res.cmds[i];
                                // Audio commands contain absolute values. Apply only the last one in a run of the same action.
                                while (isRemoteAudio(cmd) && res.cmds[i + 1] && res.cmds[i + 1].action === cmd.action) {
                                    cmd = res.cmds[++i];
                                }
                                // Consecutive station selections supersede each other. Keep other
                                // commands as barriers, including Stop and screen navigation.
                                while (cmd && cmd.action === 'tune' && typeof cmd.key === 'string' && cmd.key &&
                                    !cmd.queueSession && !cmd.playSession && typeof cmd.playerId === 'undefined' &&
                                    res.cmds[i + 1] && res.cmds[i + 1].action === 'tune' &&
                                    typeof res.cmds[i + 1].key === 'string' && res.cmds[i + 1].key &&
                                    !res.cmds[i + 1].queueSession && !res.cmds[i + 1].playSession &&
                                    typeof res.cmds[i + 1].playerId === 'undefined') {
                                    cmd = res.cmds[++i];
                                }
                                // Adjacent absolute jumps within the same live queue replace each
                                // other. Relative jumps and other controls still run in order.
                                i = queueJumpRunEnd(res.cmds, i);
                                cmd = res.cmds[i];
                                remSeq = cmd.seq;
                                saveRemoteCursor();
                                try {
                                    if (isRemoteAudio(cmd)) applyRemoteAudio(cmd);
                                    else if (remoteTargetMatches(cmd)) remOpts.onCmd(routeRemoteText(cmd));
                                } catch (ce) {}
                                if (!remRunning) break;
                            }
                        }
                        if (remRunning && res && typeof res.seq === 'number') {
                            remSeq = res.seq;
                            saveRemoteCursor();
                            if (recovered || audioBaseline !== null) pushState();
                        }
                    } catch (e) {
                        // A malformed successful reply must not cause a tight retry loop.
                        pollWasDown = true;
                        if (remRunning) remNextTimer = setTimeout(poll, 3000);
                        return;
                    }
                    if (remRunning) remNextTimer = setTimeout(poll, 80);
                } else {
                    pollWasDown = true;
                    remNextTimer = setTimeout(poll, 3000);
                }
            };
            // Older WebKit may leave an XHR active without firing its timeout callback.
            remPollDeadline = setTimeout(function () { pollFailed(2000, true); }, pollTimeout + 1000);
            try { x.send(); } catch (e) { pollFailed(3000, true); }
        }
        function reconnect() {
            if (!remRunning || remOnline !== reconnect) return;
            restartTransport();
        }
        function heartbeat() {
            if (!remRunning || remLifecycle !== lifecycle || remoteHidden()) return;
            var now = Date.now(), gap = now - lastHeartbeat;
            lastHeartbeat = now;
            // Some TVs resume their timers without an online or visibility event. Replace the
            // old requests before their timeouts and backoff delay the first remote command.
            if (gap >= 10000) restartTransport();
            else pushState();
        }
        function restartTransport() {
            if (!remRunning || remoteHidden()) return;
            suspendRemoteTransport();
            pollWasDown = false;
            // Keep the acknowledged command cursor and the monotonic state revision.
            pushState();
            lastHeartbeat = Date.now();
            remStateTimer = setInterval(heartbeat, 3000);
            poll();
        }
        function resumeTransport() {
            if (remRunning && !remoteHidden() && !remPollXhr && !remNextTimer) restartTransport();
        }
        var lifecycle = remLifecycle = {
            hide: function () { if (remRunning && remLifecycle === lifecycle) { remPageHidden = true; suspendRemoteTransport(); } },
            show: function () { if (remRunning && remLifecycle === lifecycle) { remPageHidden = false; resumeTransport(); } },
            visibility: function () {
                if (!remRunning || remLifecycle !== lifecycle) return;
                if (remoteHidden()) suspendRemoteTransport(); else resumeTransport();
            }
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            remOnline = reconnect;
            window.addEventListener('online', remOnline);
            // Mark the page inactive before its playback teardown can report idle.
            window.addEventListener('pagehide', remLifecycle.hide, true);
            window.addEventListener('pageshow', remLifecycle.show);
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function')
            document.addEventListener('visibilitychange', remLifecycle.visibility);
        restartTransport();
    }

    // ---- Pure ES5 QR Code Encoder (Versions 1..6, Byte mode, ECC-L) ----
    var QR_PARAMS = [
        null,
        [1, 26, 19, 7, 1, 19, 0, 0],
        [2, 44, 34, 10, 1, 34, 0, 0],
        [3, 70, 55, 15, 1, 55, 0, 0],
        [4, 100, 80, 20, 1, 80, 0, 0],
        [5, 134, 108, 26, 1, 108, 0, 0],
        [6, 172, 136, 18, 2, 68, 0, 0]
    ];
    var ALIGN_POS = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];
    var GF_EXP = [], GF_LOG = [];
    (function () {
        var v = 1, i;
        for (i = 0; i < 255; i++) {
            GF_EXP[i] = v; GF_LOG[v] = i;
            v <<= 1; if (v & 0x100) v ^= 0x11d;
        }
        for (i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
    })();
        function gfMul(a, b) { return (!a || !b) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]; }
        function rsEncode(data, ecLen) {
            var g = [1], i, j;
            for (i = 0; i < ecLen; i++) {
                var ng = [];
                for (j = 0; j <= g.length; j++) ng[j] = 0;
                var root = GF_EXP[i];
                for (j = 0; j < g.length; j++) {
                    ng[j] ^= g[j];
                    ng[j + 1] ^= gfMul(g[j], root);
                }
                g = ng;
            }
            var res = data.slice();
            for (i = 0; i < ecLen; i++) res.push(0);
            for (i = 0; i < data.length; i++) {
                var coef = res[i];
                if (coef) for (j = 0; j < g.length; j++) res[i + j] ^= gfMul(g[j], coef);
            }
            return res.slice(data.length);
        }
        function encodeQr(text) {
            var raw = [], s = unescape(encodeURIComponent(String(text || ''))), i, j, k;
            for (i = 0; i < s.length; i++) raw.push(s.charCodeAt(i) & 255);
            var ver = 0;
            for (i = 1; i <= 6; i++) {
                if (raw.length <= Math.floor((QR_PARAMS[i][2] * 8 - 12) / 8)) { ver = i; break; }
            }
            if (!ver) return null;
            var p = QR_PARAMS[ver], dataCw = p[2], ecCw = p[3], nb1 = p[4], d1 = p[5], nb2 = p[6], d2 = p[7];
            var bits = [];
            function pushBits(val, len) { for (var b = len - 1; b >= 0; b--) bits.push((val >> b) & 1); }
            pushBits(4, 4);
            pushBits(raw.length, 8);
            for (i = 0; i < raw.length; i++) pushBits(raw[i], 8);
            var term = Math.min(4, dataCw * 8 - bits.length);
            pushBits(0, term);
            while (bits.length % 8 !== 0) bits.push(0);
            var cw = [];
            for (i = 0; i < bits.length; i += 8) {
                var bt = 0;
                for (j = 0; j < 8; j++) bt = (bt << 1) | bits[i + j];
                cw.push(bt);
            }
            var pad = [0xec, 0x11], pi = 0;
            while (cw.length < dataCw) { cw.push(pad[pi]); pi ^= 1; }
            var blocks = [], ecs = [], off = 0;
            for (i = 0; i < nb1; i++) { var b1 = cw.slice(off, off + d1); off += d1; blocks.push(b1); ecs.push(rsEncode(b1, ecCw)); }
            for (i = 0; i < nb2; i++) { var b2 = cw.slice(off, off + d2); off += d2; blocks.push(b2); ecs.push(rsEncode(b2, ecCw)); }
            var finalCw = [], maxD = Math.max(d1, d2);
            for (i = 0; i < maxD; i++) for (j = 0; j < blocks.length; j++) if (i < blocks[j].length) finalCw.push(blocks[j][i]);
            for (i = 0; i < ecCw; i++) for (j = 0; j < ecs.length; j++) finalCw.push(ecs[j][i]);

            var size = ver * 4 + 17, mat = [], func = [], r, c;
            for (r = 0; r < size; r++) {
                mat[r] = []; func[r] = [];
                for (c = 0; c < size; c++) { mat[r][c] = -1; func[r][c] = false; }
            }
            function setFunc(rr, cc, val) {
                if (rr >= 0 && rr < size && cc >= 0 && cc < size) { mat[rr][cc] = val ? 1 : 0; func[rr][cc] = true; }
            }
            function placeFinder(r0, c0) {
                for (var dr = -1; dr <= 7; dr++) for (var dc = -1; dc <= 7; dc++) {
                    var rr = r0 + dr, cc = c0 + dc;
                    if (rr >= 0 && rr < size && cc >= 0 && cc < size) {
                        var inOut = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
                        var val = inOut && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
                        setFunc(rr, cc, val);
                    }
                }
            }
            placeFinder(0, 0); placeFinder(0, size - 7); placeFinder(size - 7, 0);
            var apos = ALIGN_POS[ver];
            for (i = 0; i < apos.length; i++) for (j = 0; j < apos.length; j++) {
                var ar = apos[i], ac = apos[j];
                if (func[ar][ac]) continue;
                for (var dr = -2; dr <= 2; dr++) for (var dc = -2; dc <= 2; dc++) {
                    setFunc(ar + dr, ac + dc, Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0));
                }
            }
            for (i = 8; i < size - 8; i++) {
                if (!func[6][i]) setFunc(6, i, i % 2 === 0);
                if (!func[i][6]) setFunc(i, 6, i % 2 === 0);
            }
            setFunc(4 * ver + 9, 8, true);
            for (i = 0; i < 9; i++) { if (!func[8][i]) setFunc(8, i, false); if (!func[i][8]) setFunc(i, 8, false); }
            for (i = 0; i < 8; i++) { if (!func[8][size - 1 - i]) setFunc(8, size - 1 - i, false); if (!func[size - 1 - i][8]) setFunc(size - 1 - i, 8, false); }

            var dataBits = [];
            for (i = 0; i < finalCw.length; i++) for (k = 7; k >= 0; k--) dataBits.push((finalCw[i] >> k) & 1);
            var bi = 0, up = true, col = size - 1;
            while (col > 0) {
                if (col === 6) col--;
                for (var step = 0; step < size; step++) {
                    r = up ? (size - 1 - step) : step;
                    for (var dc2 = 0; dc2 >= -1; dc2--) {
                        c = col + dc2;
                        if (!func[r][c]) { mat[r][c] = bi < dataBits.length ? dataBits[bi++] : 0; }
                    }
                }
                up = !up; col -= 2;
            }
            function evalPen(m) {
                var pen = 0, run, dark = 0;
                for (r = 0; r < size; r++) {
                    run = 1;
                    for (c = 1; c < size; c++) { if (m[r][c] === m[r][c - 1]) run++; else { if (run >= 5) pen += 3 + (run - 5); run = 1; } }
                    if (run >= 5) pen += 3 + (run - 5);
                }
                for (c = 0; c < size; c++) {
                    run = 1;
                    for (r = 1; r < size; r++) { if (m[r][c] === m[r - 1][c]) run++; else { if (run >= 5) pen += 3 + (run - 5); run = 1; } }
                    if (run >= 5) pen += 3 + (run - 5);
                }
                for (r = 0; r < size - 1; r++) for (c = 0; c < size - 1; c++) {
                    var sum = m[r][c] + m[r][c + 1] + m[r + 1][c] + m[r + 1][c + 1];
                    if (sum === 0 || sum === 4) pen += 3;
                }
                for (r = 0; r < size; r++) for (c = 0; c < size; c++) dark += m[r][c];
                var pct = dark * 100 / (size * size);
                pen += Math.floor(Math.abs(pct - 50) / 5) * 10;
                return pen;
            }
            function applyFormat(m, maskId) {
                var fd = (1 << 3) | maskId, d = fd << 10, gen = 0x537;
                for (k = 14; k >= 10; k--) if ((d >> k) & 1) d ^= gen << (k - 10);
                var fmt = ((fd << 10) | d) ^ 0x5412;
                var c1 = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
                var c2 = [[size-1,8],[size-2,8],[size-3,8],[size-4,8],[size-5,8],[size-6,8],[size-7,8],[8,size-8],[8,size-7],[8,size-6],[8,size-5],[8,size-4],[8,size-3],[8,size-2],[8,size-1]];
                for (i = 0; i < 15; i++) {
                    var bit = (fmt >> (14 - i)) & 1;
                    m[c1[i][0]][c1[i][1]] = bit;
                    m[c2[i][0]][c2[i][1]] = bit;
                }
            }
            var bestPen = 1e9, bestM = null;
            for (var mid = 0; mid < 8; mid++) {
                var m = [];
                for (r = 0; r < size; r++) {
                    m[r] = mat[r].slice();
                    for (c = 0; c < size; c++) if (!func[r][c]) {
                        var inv = false;
                        if (mid === 0) inv = (r + c) % 2 === 0;
                        else if (mid === 1) inv = r % 2 === 0;
                        else if (mid === 2) inv = c % 3 === 0;
                        else if (mid === 3) inv = (r + c) % 3 === 0;
                        else if (mid === 4) inv = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
                        else if (mid === 5) inv = ((r * c) % 2 + (r * c) % 3) === 0;
                        else if (mid === 6) inv = (((r * c) % 2 + (r * c) % 3) % 2) === 0;
                        else inv = (((r + c) % 2 + (r * c) % 3) % 2) === 0;
                        if (inv) m[r][c] ^= 1;
                    }
                }
                applyFormat(m, mid);
                var pen = evalPen(m);
                if (pen < bestPen) { bestPen = pen; bestM = m; }
            }
            return bestM;
        }

        function drawQr(canvas, text) {
            if (!canvas || !canvas.getContext) return false;
            var m = encodeQr(text);
            if (!m) return false;
            var sz = m.length, quiet = 3, scale = Math.max(3, Math.floor(canvas.width / (sz + quiet * 2)));
            var px = (sz + quiet * 2) * scale;
            canvas.width = px; canvas.height = px;
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, px, px);
            ctx.fillStyle = '#000000';
            for (var r = 0; r < sz; r++) {
                for (var c = 0; c < sz; c++) {
                    if (m[r][c]) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
                }
            }
            return true;
        }

        function syncCsfd(payload) {
            var base = getLanBase();
            if (!base || !payload) return;
            try {
                var x = new XMLHttpRequest();
                x.open('POST', base + '/csfd/sync', true);
                x.setRequestHeader('Content-Type', 'application/json');
                try { x.timeout = 8000; } catch (e) {}
                x.send(JSON.stringify(payload));
            } catch (e) {}
        }

        function syncLocalCsfd() {
            if (typeof libraryData === 'undefined') return;
            var charts = libraryData.slice(0, 4).map(function (seed, index) {
                var saved = readJson('chart' + index, []);
                return Array.isArray(saved) && saved.length >= 50 ? saved : seed;
            });
            var favs = readJson('csfdFav', []);
            syncCsfd({ charts: charts, favs: Array.isArray(favs) ? favs.filter(function (v) {
                return v && typeof v.n === 'string' && /^\/film\//.test(v.u);
            }) : [] });
        }

        return {
            getAppCfg: getAppCfg,
            getLanBase: getLanBase,
            saveAppCfg: saveAppCfg,
            loadLanConfig: loadLanConfig,
            getAuth: getAuth,
            isSignedIn: isSignedIn,
            hasKeys: hasKeys,
            startDeviceAuth: startDeviceAuth,
            stopDeviceAuth: stopDeviceAuth,
            signOut: signOut,
            clearCache: clearTraktListCache,
            loadInProgress: loadInProgress,
            loadFavorites: loadFavorites,
            loadWatchlist: loadWatchlist,
            loadRecommended: loadRecommended,
            toggleFavorite: toggleFavorite,
            toggleWatchlist: toggleWatchlist,
            getCzTranslation: getCzTranslation,
            getArtwork: getArtwork,
            getShowNextEpisode: getShowNextEpisode,
            parseTitle: parseTitle,
            hasEpisode: hasEpisode,
            resolveMedia: resolveMedia,
            scrobble: scrobble,
            afterScrobbles: afterScrobbles,
            startRemote: startRemote,
            stopRemote: stopRemote,
            pushState: pushState,
            encodeQr: encodeQr,
            drawQr: drawQr,
            syncCsfd: syncCsfd,
            syncLocalCsfd: syncLocalCsfd
        };
}());
