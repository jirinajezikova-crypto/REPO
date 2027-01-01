'use strict';
(function () {
    var w = window, d = document;
    function el(s) { return d.querySelector(s); }
    var bar = el('section'), input = el('input'), tabs = bar.children, list = el('#list'), msg = el('#status'), choices = el('#choices'), vid = el('video'), obj = el('object'), hud = el('#hud'), av = w.webapis && w.webapis.avplay;
    var rows = [], pos = 0, mode = 'Hledání', query = '', page = 1, next = false, pending = null, playing = false, nativePlayer = false, serial = 0, timer = 0;
    function read(key) { try {
        return JSON.parse(localStorage.getItem(key) || '[]');
    }
    catch (e) {
        return [];
    } }
    function save(key, a) { try {
        localStorage.setItem(key, JSON.stringify(a.slice(0, 100)));
    }
    catch (e) {
        msg.textContent = 'Úložiště není dostupné.';
    } }
    function without(key, v) { return read(key).filter(function (a) { return a.href !== v.href; }); }
    function favorite(v) { return read('fav').some(function (a) { return a.href === v.href; }); }
    var netTimer=0,netAuthTimer=0,netId=0,launchTimer=0,remoteSearch=null,nowPlaying=null,nowPlayingSource=null,activePlaySession='',startupPaused=false,loadCounter=0;
    var PREHRAJTO_ATTEMPT_MS=10000,PREHRAJTO_DEADLINE_MS=12500;
    var searchReturn = null, pendingPlayDetail = false;
    var pendingRemote = null, pendingRemoteAt = 0, pendingRemoteTimer = 0, playbackPageHidden = false;
    function clearAutoLoading(remote,keepToken){
        if(!remote)return false;
        var wasPending=remote.autoPending;
        remote.autoPending=false;
        remote.startupSeeks=null;
        if(!keepToken){remote.autoplay=false;remote.loadSession='';}
        return wasPending;
    }
    function endAutoLoading(remote,keepToken){
        if(clearAutoLoading(remote,keepToken)&&typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
    }
    function autoPaused(fallback){
        return remoteSearch&&remoteSearch.autoPending?!!remoteSearch.paused:fallback;
    }
    function queueAutoSearchJump(delta){
        var steps=remoteSearch.startupSeeks;
        if(!steps){
            steps=[];
            var pct=Number(remoteSearch.progress);
            if(pct>2&&pct<95)steps.push({kind:'pct',value:pct/100});
            remoteSearch.startupSeeks=steps;
        }
        var last=steps[steps.length-1];
        if(last&&last.kind==='delta'&&last.value*delta>=0)last.value+=delta;
        else steps.push({kind:'delta',value:delta});
    }
    function clearNetworkTimers(){
        clearTimeout(netTimer);netTimer=0;
        clearTimeout(netAuthTimer);netAuthTimer=0;
    }
    function cancel(){
        netId++;clearNetworkTimers();var x=pending;pending=null;pendingPlayDetail=false;
        if(x)try{x.abort();}catch(e){}
    }
    function isLocalPath(path){return typeof path==='string'&&/^\/(?!\/)/.test(path)&&!/\\/.test(path)}
    function get(path,done,onMissing,onError,forPlayback){
        cancel();
        if(!isLocalPath(path)){msg.textContent='Neplatný odkaz.';endAutoLoading(remoteSearch,false);return;}
        pendingPlayDetail=!!forPlayback;
        var id=netId;
        function error(text){
            if(netId!==id)return;
            cancel();
            if(onError && onError(text))return;
            endAutoLoading(remoteSearch,false);msg.textContent=text+'   ·   [ INFO ] ÚČET    [ MODRÉ ] KATALOG';
            if(!rows.length)tabs[1].focus();
        }
        function send(auth){
            var x;
            function fail(){
                if(id!==netId||pending!==x)return;
                if(auth){
                    // Some Tizen engines signal timeout without closing the request.
                    clearTimeout(netAuthTimer);netAuthTimer=0;
                    pending=null;
                    try{x.abort();}catch(e){}
                    send(false);
                    return;
                }
                error('Spojení HTTPS selhalo. Zkontroluj síť a datum TV.');
            }
            try{
                x=pending=new XMLHttpRequest();
                x.open('GET','https://prehrajto.cz'+path,true);
                if(auth)x.withCredentials=true;
                try{x.timeout=PREHRAJTO_ATTEMPT_MS;}catch(e){}
                x.onerror=x.onabort=x.ontimeout=fail;
                x.onload=function(){
                    if(id!==netId||x!==pending)return;
                    if(!x.status||((x.status===401||x.status===403)&&auth))return fail();
                    if(onMissing&&(x.status===404||x.status===410)){
                        pending=null;pendingPlayDetail=false;clearNetworkTimers();
                        return onMissing();
                    }
                    if(x.status!==200)return error(x.status===429?'Limit Přehraj.to. Zkus to za minutu.':'Přehraj.to · HTTP '+x.status);
                    pending=null;pendingPlayDetail=false;clearNetworkTimers();
                    try{done(x.responseText);}catch(e){error('Odpověď Přehraj.to nelze přečíst.');}
                };
                // If WebKit never emits a timeout, still leave time for the anonymous attempt.
                if(auth)netAuthTimer=setTimeout(fail,PREHRAJTO_ATTEMPT_MS);
                x.send();
            }catch(e){if(!x)error('Síť není dostupná.');else fail();}
        }
        msg.textContent='Načítám…   [ ZPĚT ] ZRUŠIT    [ INFO ] ÚČET';
        netTimer=setTimeout(function(){error('Přehraj.to neodpovídá.');},PREHRAJTO_DEADLINE_MS);
        send(signedIn);
    }
    function time(t) { return Math.floor(t / 60) + ':' + ('0' + Math.floor(t % 60)).slice(-2); }
    function draw() {
        el('#empty').style.display = rows.length ? 'none' : 'block';
        choices.innerHTML = '';
        bar.style.display = '';
        list.innerHTML = '';
        pos = Math.max(0, Math.min(rows.length - 1, pos));
        msg.textContent = mode + (mode === 'Hledání' && query ? ' „' + query + '“ · strana ' + page : '') + (rows.length ? '　' + (pos + 1) + ' / ' + rows.length : ' · žádné položky');
        var start = Math.floor(pos / 5) * 5;
        rows.slice(start, start + 5).forEach(function (v, i) {
            var b = d.createElement('button'), img = d.createElement('img'), t = d.createElement('small');
            b.className = 'item';
            var thumb = d.createElement('span');
            thumb.className = 'thumb';
            thumb.textContent = 'PLAY.ER';
            img.onerror = function () { if (img.parentNode)
                img.parentNode.replaceChild(thumb, img); };
                if (/^https:\/\/thumb\.prehrajto\.cz\//i.test(v.thumb))
                    img.src = v.thumb;
            t.textContent = v.duration ? time(v.duration) : '';
            b.appendChild(t);
            b.appendChild(img.hasAttribute("src") ? img : thumb);
            b.appendChild(d.createTextNode((favorite(v) ? '★  ' : '') + v.title));
            b.onclick = function () { pos = start + i; detail(); };
            list.appendChild(b);
        });
        if (rows.length)
            list.children[pos - start].focus();
        else
            tabs[1].focus();
    }
    var searchPageScanLimit = 2;
    function rememberAutomaticResults(remote) {
        if (remote && remote.autoplay && rows.length && !remote.manualResults) {
            remote.manualResults = { rows: rows, query: query, page: page, next: next };
        }
    }

    function restoreAutomaticResults(remote) {
        var saved = remote && remote.manualResults;
        if (!saved) return false;
        remote.manualResults = null;
        rows = saved.rows;
        input.value = query = saved.query;
        page = saved.page;
        next = saved.next;
        pos = 0;
        endAutoLoading(remote,false);
        draw();
        return true;
    }

    function rememberSearchReturn() {
        if (searchReturn) return;
        searchReturn = {catalog: inCat, rows: rows, pos: pos, mode: mode, query: query, page: page, next: next,
            input: input.value, fromCat: fromCat, selected: selected, year: year, fallbacks: fallbacks,
            season: season, episode: episode, tvTitle: tvTitle, resume: pendingResumePct};
    }

    function restoreSearchReturn() {
        var saved = searchReturn;
        if (!saved) return false;
        searchReturn = null;
        cancel();
        endAutoLoading(remoteSearch,false);
        remoteSearch = null;
        rows = saved.rows; pos = saved.pos; mode = saved.mode; query = saved.query; page = saved.page; next = saved.next;
        input.value = saved.input; fromCat = saved.fromCat; selected = saved.selected; year = saved.year;
        fallbacks = saved.fallbacks; season = saved.season; episode = saved.episode;
        tvTitle = saved.tvTitle; pendingResumePct = saved.resume;
        if (saved.catalog) showCat();
        else draw();
        return true;
    }

    function search(n, auto, scanEpisode) {
        var q = input.value.trim();
        if (!q) {
            input.focus();
            endAutoLoading(remoteSearch,false);
            msg.textContent = 'Zadej název videa.';
            return;
        }
        if (!auto) {
            searchReturn=null;
            endAutoLoading(remoteSearch,false);
            remoteSearch=null;tvTitle='';leaveCat();
            fromCat = false;
            pendingResumePct = 0;
            year = '';
            fallbacks = [];
        }
        var remote = auto ? remoteSearch : null;
        var tryOtherTitle = auto && (!remote || !remote.episode || scanEpisode);
        el('#empty').style.display = 'none';
        get('/hledej/' + encodeURIComponent(q) + (n > 1 ? '?videoListing-visualPaginator-page=' + n : ''), function (html) {
            if (html.indexOf('snippet-videoListing-videoListingWrapper') < 0 && !/video--link/.test(html)) {
                if (tryOtherTitle && fallbacks.length) {
                    input.value = fallbacks.shift();
                    search(1, true, scanEpisode);
                    return;
                }
                if (restoreAutomaticResults(remote)) return;
                endAutoLoading(remote,false);
                msg.textContent = 'Web nevrátil seznam videí. Zkus to později.';
                return;
            }
            query = q;
            mode = 'Hledání';
            page = n;
            next = /rel="next"/.test(html);
            rows = parseSearchResults(html);
            if (remote && remote.episode) {
                rows = rows.filter(function (row) {
                    return yatse.episodeMatch(row.title, remote.season, remote.episode);
                });
            }
            var hasCandidate = rows.length > 0;
            if (remote && remote.autoplay && (!remote.isSeries || (remote.episode && scanEpisode))) {
                hasCandidate = rows.some(function (row) {
                    return isLocalPath(row.href) && yatse.canAutoplay(remote, row);
                });
            }
            if (!hasCandidate && remote && next && n < searchPageScanLimit &&
                ((remote.episode && scanEpisode) || (remote.autoplay && !remote.isSeries))) {
                rememberAutomaticResults(remote);
                search(n + 1, true, scanEpisode);
                return;
            }
            if (!hasCandidate && tryOtherTitle && fallbacks.length) {
                rememberAutomaticResults(remote);
                input.value = fallbacks.shift();
                search(1, true, scanEpisode);
                return;
            }
            if ((!rows.length || (remote && !remote.isSeries && !hasCandidate)) &&
                restoreAutomaticResults(remote)) return;
            if (remote) remote.manualResults = null;
            if (auto && selected && n === 1) {
                var hits = read('recentMatches').filter(function (x) { return x.u !== selected.u; });
                hits.unshift({ u: selected.u, q: q, count: rows.length, when: Date.now() });
                save('recentMatches', hits);
            }
            if (auto) rows = yatse.rankSearchRows(rows, remote || selected, year);
            pos = 0;
            if (remote && remote.autoplay && tryAutoplay(remote)) return;
            endAutoLoading(remote,false);
            draw();
            if (!rows.length && auto)
                msg.textContent = remote && remote.episode ? 'Přesný díl se nenašel. Uprav název a zkus hledat znovu.' :
                    'Bez výsledků. Uprav název nebo otevři katalog.';
            if (!rows.length && remote && remote.episode && next)
                msg.textContent = 'Na této straně není přesný díl. [ CH + ] DALŠÍ STRANA';
        }, null, function (reason) {
            if (!restoreAutomaticResults(remote)) return false;
            msg.textContent = reason + ' · Předchozí výsledky jsou stále k dispozici.';
            return true;
        });
    }
    function local(key) { searchReturn = null; endAutoLoading(remoteSearch,false); remoteSearch = null; leaveCat(); fromCat = false; pendingResumePct = 0; cancel(); rows = read(key); mode = key === 'fav' ? 'Oblíbené' : 'Historie'; pos = 0; draw(); }
    function openAccount(){
        if(playing||modal||traktUI.visible())return;
        if(pending){cancel();endAutoLoading(remoteSearch,false);msg.textContent='Načítání zrušeno. Stiskni Hledat pro nový pokus.';}
        ptLogin.open();
    }
    el('#account').onclick=tabs[4].onclick=openAccount;
    tabs[1].onclick = function () { search(1); };
    tabs[2].onclick = function () {
        if (inCat && ci === 4 && typeof trakt !== 'undefined' && trakt.isSignedIn()) { ci = 6; cp = 0; }
        else { ci = 4; cp = 0; }
        showCat();
    };
    tabs[3].onclick = function () { local('hist'); };

    // ---- Trakt UI Modal ----
    var traktStateEl = el('#traktState');
    function paintTraktHeader() {
        if (!traktStateEl || typeof trakt === 'undefined') return;
        if (trakt.isSignedIn()) {
            var a = trakt.getAuth();
            traktStateEl.textContent = 'Trakt · ' + (a && a.username ? '@' + a.username : 'Přihlášeno');
            traktStateEl.style.color = '#7bf6d7';
        } else {
            traktStateEl.textContent = trakt.hasKeys() ? 'Trakt · Nepřihlášeno' : 'Trakt · Nastavit';
            traktStateEl.style.color = '#a6bacf';
        }
    }

    var traktUI = (function () {
        var box = el('#traktBox'), stEl = el('#traktStatus'), bodyEl = el('#traktBody'), btnsEl = el('#traktBtns');
        var opened = false, prevFocus = null, viewMode = 'main', cdTimer = 0, expiresAt = 0, focusIdx = 0;

        function controls() { return box.querySelectorAll('input,button'); }
        function setFocus(i) {
            var c = controls();
            if (!c.length) return;
            focusIdx = Math.max(0, Math.min(c.length - 1, i));
            c[focusIdx].focus();
        }
        function addBtn(txt, fn) {
            var b = d.createElement('button');
            b.textContent = txt;
            b.onclick = fn;
            btnsEl.appendChild(b);
            return b;
        }
        function clearCd() { clearInterval(cdTimer); cdTimer = 0; }

        function renderKeys() {
            clearCd();
            if (typeof trakt !== 'undefined') trakt.stopDeviceAuth();
            viewMode = 'keys';
            var cfg = trakt.getAppCfg();
            stEl.textContent = 'API klíče aplikace Trakt.tv (trakt.tv/oauth/applications)';
            bodyEl.innerHTML =
            '<label for="trCid">Client ID</label><input id="trCid" maxlength="128" autocomplete="off">' +
            '<label for="trSec">Client Secret (volitelné – u nových PKCE aplikací nech prázdné)</label><input id="trSec" maxlength="128" autocomplete="off">' +
            '<label for="trRed">Redirect URI (výchozí http://localhost nebo urn:ietf:wg:oauth:2.0:oob)</label><input id="trRed" maxlength="128" autocomplete="off">' +
            '<label for="trProx">LAN Proxy URL (volitelné pro starší TV, např. http://192.168.200.100:58082/trakt)</label><input id="trProx" maxlength="200" autocomplete="off">';
            el('#trCid').value = cfg.clientId;
            el('#trSec').value = cfg.clientSecret;
            el('#trRed').value = cfg.redirectUri || 'http://localhost';
            el('#trProx').value = cfg.proxyBase || '';
            btnsEl.innerHTML = '';
            addBtn('Uložit a přihlásit telefonem', function () {
                var cid = el('#trCid').value.trim(), sec = el('#trSec').value.trim();
                var red = el('#trRed').value.trim() || 'http://localhost', prox = el('#trProx').value.trim();
                if (!cid) { stEl.textContent = 'Vyplň Client ID.'; return; }
                trakt.saveAppCfg({ clientId: cid, clientSecret: sec, redirectUri: red, proxyBase: prox });
                paintTraktHeader();
                renderMain();
            });
            addBtn('Zpět', function () { renderMain(); });
            addBtn('Zavřít', close);
            setFocus(0);
        }

        function renderSignedIn() {
            clearCd();
            viewMode = 'signed';
            var a = trakt.getAuth() || {};
            var cfg = trakt.getAppCfg();
            stEl.textContent = 'Připojeno k Trakt.tv' + (a.username ? ' (@' + a.username + ')' : '');
            bodyEl.innerHTML =
            '<div style="font-size:21px;line-height:1.6;color:#e3edf6">' +
            '<div>Uživatel: <b style="color:#7bf6d7">' + (a.name || a.username || 'Trakt účet') + '</b></div>' +
            '<div>Scrobbling v PLAY.ER: <b style="color:#52e393">Aktivní</b> (automatické ukládání rozkoukaných filmů a dílů)</div>' +
            '<div>Seznamy v Katalogu: <b style="color:#ff9b43">Rozkoukáno · Oblíbené · Watchlist · Doporučené</b></div>' +
            '<div style="font-size:16px;color:#9eb3c7;margin-top:10px">' + (cfg.proxyBase ? 'Proxy: ' + cfg.proxyBase : 'Přímé HTTPS spojení (api.trakt.tv)') + '</div>' +
            '</div>';
            btnsEl.innerHTML = '';
            addBtn('Obnovit Trakt seznamy', function () {
                trakt.clearCache();
                traktLoaded = {};
                close();
                if (inCat && ci >= 5) loadTraktTab(ci, true);
                else { ci = 5; cp = 0; showCat(); }
            });
            addBtn('API klíče', renderKeys);
            addBtn('Odhlásit se', function () {
                trakt.signOut(function () {
                    resetTraktTabs();
                    paintTraktHeader();
                    if (inCat && ci >= 5) showCat();
                    renderMain();
                });
            });
            addBtn('Zavřít', close);
            setFocus(0);
        }

        function renderDeviceFlow() {
            clearCd();
            viewMode = 'device';
            stEl.textContent = 'Generuji jednorázový kód pro telefon…';
            bodyEl.innerHTML =
            '<div id="traktQrWrap"><canvas id="traktQr" width="190" height="190"></canvas></div>' +
            '<div id="traktCodePane">' +
            '<div class="tStep">1. Naskenuj QR kód telefonem nebo otevři:</div>' +
            '<div class="tUrl" id="trUrlTxt">auth.trakt.tv/activate</div>' +
            '<div class="tStep">2. Na telefonu potvrď tento kód:</div>' +
            '<div class="tCode" id="trUserCode">--------</div>' +
            '<div class="tTimer" id="trTimerTxt">Připravuji spojení s Trakt.tv…</div>' +
            '</div>';
            btnsEl.innerHTML = '';
            addBtn('Nový kód', renderDeviceFlow);
            addBtn('API klíče', renderKeys);
            addBtn('Zavřít', close);
            setFocus(0);

            trakt.startDeviceAuth(function (d, expAt) {
                if (!opened || viewMode !== 'device') return;
                expiresAt = expAt;
                var url = d.verification_url || 'https://auth.trakt.tv/activate';
                el('#trUrlTxt').textContent = url.replace(/^https?:\/\//i, '');
                el('#trUserCode').textContent = d.user_code || '----';
                stEl.textContent = 'Čekám na potvrzení přihlášení na telefonu…';
                trakt.drawQr(el('#traktQr'), url);
                clearCd();
                function updTimer() {
                    var rem = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
                    var tEl = el('#trTimerTxt');
                    if (tEl) tEl.textContent = 'Platnost kódu: ' + Math.floor(rem / 60) + ':' + ('0' + (rem % 60)).slice(-2) + '   ·   Kontroluji automaticky…';
                }
                updTimer();
                cdTimer = setInterval(updTimer, 1000);
            }, function (ok, res) {
                clearCd();
                if (!opened) return;
                if (ok) {
                    paintTraktHeader();
                    resetTraktTabs();
                    hint('Trakt.tv připojen' + (res && res.username ? ' (@' + res.username + ')' : ''));
                    if (inCat && ci >= 5) loadTraktTab(ci, true);
                    renderSignedIn();
                } else {
                    stEl.textContent = String(res || 'Přihlášení se nezdařilo.');
                    var tEl = el('#trTimerTxt');
                    if (tEl) tEl.textContent = 'Zkus „Nový kód“ nebo zkontroluj „API klíče“.';
                }
            });
        }

        function renderMain() {
            if (trakt.isSignedIn()) return renderSignedIn();
            trakt.loadLanConfig(function (cfg) {
                if (!opened) return;
                if (!cfg.clientId) return renderKeys();
                renderDeviceFlow();
            });
        }

        function open() {
            if (opened || playing || modal) return;
            opened = true;
            prevFocus = d.activeElement;
            box.style.display = 'block';
            renderMain();
        }
        function close() {
            if (!opened) return;
            opened = false;
            clearCd();
            if (typeof trakt !== 'undefined') trakt.stopDeviceAuth();
            box.style.display = 'none';
            if (prevFocus && d.body.contains(prevFocus)) prevFocus.focus();
            else if (inCat) {
                var bt = titles.children[cp % 7];
                if (bt) bt.focus();
                else tabs[6].focus();
            } else tabs[5].focus();
        }
        function key(e) {
            if (!opened) return false;
            var k = e.keyCode, f = d.activeElement, c = controls();
            var idx = Array.prototype.indexOf.call(c, f);
            if (idx < 0) idx = focusIdx;
            if (k === 27 || k === 10009 || k === 461 || k === 65385) { close(); e.preventDefault(); return true; }
            if (viewMode === 'keys') {
                var isInput = f && f.tagName === 'INPUT';
                if (k === 38) { setFocus(idx - 1); e.preventDefault(); return true; }
                if (k === 40 || k === 65376) { setFocus(idx + 1); e.preventDefault(); return true; }
                if (isInput) return true;
                if (k === 37 || k === 39) { setFocus(idx + (k === 37 ? -1 : 1)); e.preventDefault(); return true; }
                if (k === 13 && !e.repeat) { c[idx].click(); e.preventDefault(); return true; }
                e.preventDefault(); return true;
            }
            if (k === 37 || k === 38) { setFocus(idx - 1); e.preventDefault(); return true; }
            if (k === 39 || k === 40) { setFocus(idx + 1); e.preventDefault(); return true; }
            if (k === 13 && !e.repeat && c[idx]) { c[idx].click(); e.preventDefault(); return true; }
            e.preventDefault();
            return true;
        }
        return { open: open, close: close, key: key, visible: function () { return opened; } };
    }());
    if (traktStateEl) traktStateEl.onclick = function () { if (!playing && !modal) traktUI.open(); };
    tabs[5].onclick = function () { if (!playing && !modal) traktUI.open(); };

    function favKey(v){var m=/^\/film\/(\d+)/.exec(v.u);return m?m[1]:v.u;}
    function storedTitle(v){return db[4].some(function(t){return favKey(t)===favKey(v);});}
    function series(v){
        if (v && typeof v.series === 'boolean') return v.series;
        return ci===4 ? !!v.series : (ci < 4 ? ci%2===1 : false);
    }
    function hasSeriesEpisode(v){
        return series(v) && v.seasonKnown !== false && typeof trakt !== 'undefined' && trakt.hasEpisode(v);
    }
    var watchPending = null, watchRevision = 0;
    function addToWatchlist() {
        var v = inCat && db[ci][cp];
        if (!v || watchPending) return;
        if (typeof trakt === 'undefined' || !trakt.isSignedIn()) {
            hint('Pro Watchlist se nejprve připoj k Trakt.tv.');
            return traktUI.open();
        }
        if (ci === 7) return hint('Titul už je ve Watchlistu.');
        var item = JSON.parse(JSON.stringify(v)), ticket = watchPending = {};
        item.series = series(v);
        hint('Přidávám do Trakt Watchlistu…');
        trakt.toggleWatchlist(item, true, function (err) {
            if (watchPending !== ticket) return;
            watchPending = null;
            if (err) return hint(err.error || 'Chyba Trakt.tv');
            watchRevision++;
            traktLoading[7] = false;
            traktLoaded[7] = false;
            db[7] = [];
            if (inCat && ci === 7 && !modal && !traktUI.visible()) showCat();
            hint('Přidáno do Trakt Watchlistu');
        });
    }
    function toggle(){
        var v=inCat?db[ci][cp]:(fromCat?selected:null);
        if(!v){hint('Žluté tlačítko ukládá tituly z katalogu.');return;}
        if (ci >= 5 || (v.u && v.u.indexOf('/trakt/') === 0)) {
            if (typeof trakt === 'undefined' || !trakt.isSignedIn()) {
                hint('Pro správu Trakt seznamů se nejprve připoj k Trakt.tv.');
                traktUI.open();
                return;
            }
            if (ci === 7) {
                if (watchPending) return;
                var list = db[7], ticket = watchPending = {};
                hint('Odebírám z Trakt Watchlistu…');
                trakt.toggleWatchlist(v, false, function (err) {
                    if (watchPending !== ticket) return;
                    watchPending = null;
                    if (err) return hint(err.error || 'Chyba Trakt.tv');
                    var selected = inCat && ci === 7 ? db[7][cp] : null;
                    watchRevision++;
                    traktLoading[7] = false;
                    if (db[7] === list) {
                        var index = list.indexOf(v);
                        if (index >= 0) list.splice(index, 1);
                        if (selected && selected !== v && list.indexOf(selected) >= 0) cp = list.indexOf(selected);
                        else if (inCat && ci === 7) cp = Math.max(0, Math.min(cp, list.length - 1));
                    } else {
                        db[7] = [];
                        traktLoaded[7] = false;
                    }
                    if (inCat && ci === 7 && !modal && !traktUI.visible()) showCat();
                    hint('Odebráno z Trakt Watchlistu');
                });
                return;
            }
            var inTrFav = (ci === 6) || db[6].some(function (t) { return t.u === v.u; });
            hint(inTrFav ? 'Odebírám z Trakt Oblíbených…' : 'Ukládám do Trakt Oblíbených…');
            trakt.toggleFavorite(v, !inTrFav, function (err) {
                if (err) return hint(err.error || 'Chyba Trakt.tv');
                if (inTrFav) {
                    db[6] = db[6].filter(function (t) { return t.u !== v.u; });
                    if (ci === 6) { cp = Math.max(0, Math.min(cp, db[6].length - 1)); showCat(); }
                    hint('Odebráno z Trakt Oblíbených');
                } else {
                    var cpItem = JSON.parse(JSON.stringify(v));
                    db[6].unshift(cpItem);
                    hint('★ Přidáno do Trakt Oblíbených');
                }
            });
            return;
        }
        var exists=storedTitle(v),out=db[4].filter(function(t){return favKey(t)!==favKey(v);});
        if(!exists){
            if(out.length>=200){hint('V oblíbených je už 200 titulů. Nejprve některý odeber.');return;}
            var copy=JSON.parse(JSON.stringify(v));copy.series=series(v);out.unshift(copy);
        }
        try{localStorage.setItem('csfdFav',JSON.stringify(out));}catch(e){hint('Oblíbené nelze uložit. Zkontroluj místo v TV.');return;}
        db[4]=out;
        if (typeof trakt !== 'undefined' && trakt.syncCsfd) {
            trakt.syncCsfd({ favs: db[4] });
        }
        if(ci===4)cp=Math.max(0,Math.min(cp,out.length-1));
        if(inCat)showCat();
        if (typeof trakt !== 'undefined' && trakt.isSignedIn()) {
            trakt.toggleFavorite(v, !exists, function () {});
        }
        hint(exists?'Odebráno z oblíbených':'★  Přidáno do oblíbených');
    }
    function tryAutoplay(remote) {
        remote.autoplay = false;
        var candidates = [], paths = [];
        for (var i = 0; i < rows.length && candidates.length < 3; i++) {
            var path = rows[i].href;
            if (isLocalPath(path) && paths.indexOf(path) < 0 && yatse.canAutoplay(remote, rows[i])) {
                candidates.push(i);
                paths.push(path);
            }
        }
        if (!candidates.length) return false;

        function attempt(index, paused, seeks) {
            pos = candidates[index];
            draw();
            // Skip confirmed missing details or details without a compatible stream.
            detail(index + 1 < candidates.length ? function (nextPaused, nextSeeks) { attempt(index + 1, nextPaused, nextSeeks); } : null, true, paused, seeks);
        }
        attempt(0);
        return true;
    }
    function detail(onUnavailable, automatic, initialPaused, initialSeeks) {
        var v = rows[pos];
        if (!v)
            return;
        get(v.href, function (html) {
            var re = /videos\.push\(\s*\{\s*src:\s*"([^"]+)"[^}]*?label:\s*['"]([0-9]+)p/gi, m, urls = {};
            while ((m = re.exec(html))) {
                var url = m[1].replace(/\\\//g, '/');
                if (/^https:\/\/([\w-]+\.)+(premiumcdn\.net|prehrajto\.cz)\//i.test(url) && +m[2] <= maxP)
                    urls[m[2]] = url;
            }
            if (!Object.keys(urls).length) {
                if (onUnavailable) return onUnavailable(autoPaused(initialPaused), initialSeeks);
                endAutoLoading(remoteSearch,false);
                msg.textContent = 'Chybí podporované MP4 do ' + maxP + 'p. Zkus jinou verzi nebo změň limit.';
                return;
            }
            var best = Object.keys(urls).sort(function (a, b) { return +b - +a; })[0];
            if (remoteSearch) {
                pendingResumePct = remoteSearch.progress > 0 && yatse.canAutoplay(remoteSearch, v) ? remoteSearch.progress : 0;
            } else if (pendingResumePct) {
                var target = fromCat && selected && {
                    title: selected.csTitle || selected.n,
                    altTitle: selected.origTitle || selected.alt,
                    year: selected.y,
                    isSeries: series(selected), season: Number(season), episode: Number(episode)
                };
                var matches = target && yatse.canAutoplay(target, v);
                if (!matches && target && selected.alt && selected.alt !== target.altTitle) {
                    target.altTitle = selected.alt;
                    matches = yatse.canAutoplay(target, v);
                }
                if (!matches) pendingResumePct = 0;
            }
            var seeks=automatic&&remoteSearch&&remoteSearch.autoPending&&remoteSearch.startupSeeks || initialSeeks;
            play(urls[best], automatic, onUnavailable, autoPaused(initialPaused), seeks);
        }, onUnavailable ? function () { onUnavailable(autoPaused(initialPaused), initialSeeks); } : null, null, true);
    }
    function hint(s) { hud.textContent = s; hud.style.display = 'block'; clearTimeout(timer); timer = w.setTimeout(function () { hud.style.display = 'none'; }, 2700); }
    var panel=el('#transport'), buttons=el('#actions').children,rail=el('#rail'),visible=false,ready=false,focusIndex=-1,clockTimer,hideTimer,seekTimer,seekLimit,goal=-1,busySeek=false,seekId=0;
    function stamp(t){
        t=Math.max(0,Math.floor(t)||0);
        function digits(n){return n<10?'0'+n:String(n)}
        return (t>=3600?Math.floor(t/3600)+':':'')+digits(Math.floor(t/60)%60)+':'+digits(t%60)
    }
    var lastTime=0,lastLen=0,scrobbleMedia=null,scrobbleBeat=0,scrobbleRetry=0,pendingResumePct=0,resumeTimer=0,scheduledResumePct=0;
    var lastPaused=false, nativeSeekClock=null, SEEK_CLOCK_GRACE_MS=1500;
    var deferredSeeks=[], deferredSeekTimer=0;
    var bufferWait=null, bufferTimer=0, BUFFER_WAIT_MS=20000;
    function cancelBufferTimer(){
        clearTimeout(bufferTimer);
        bufferTimer=0;
    }
    function clearBufferWait(){
        cancelBufferTimer();
        bufferWait=null;
    }
    function bufferPosition(){
        try {
            var value=nativePlayer?av.getCurrentTime():vid.currentTime;
            if(typeof value!=='number'||!isFinite(value)||value<0)return null;
            return nativePlayer?value/1000:value;
        } catch(e) { return null }
    }
    function bufferPaused(){
        if(lastPauseRequest&&Date.now()-lastPauseRequest.at<1500)return lastPauseRequest.paused;
        return playbackPaused()
    }
    function advancingBuffer(wait, position){
        if(typeof position!=='number'||!isFinite(position)||position<0)return false;
        if(wait.position===null)wait.position=position;
        return position-wait.position>=0.5
    }
    function armBufferTimer(){
        var wait=bufferWait;
        if(!wait||bufferTimer||bufferPaused())return;
        var deadline=setTimeout(function(){
            if(wait!==bufferWait||deadline!==bufferTimer)return;
            bufferTimer=0;
            if(bufferPaused())return;
            var position=bufferPosition();
            var advanced=advancingBuffer(wait,position);
            clearBufferWait();
            if(!advanced)wait.recover(wait.seek!==null?wait.seek:position>0?position:wait.resume);
        },BUFFER_WAIT_MS);
        bufferTimer=deadline;
    }
    function watchBuffer(recover){
        if(!ready||bufferWait)return;
        var position=bufferPosition();
        bufferWait={position:position,resume:position>0?position:lastTime,seek:null,recover:recover};
        armBufferTimer();
    }
    function playbackPaused(){
        try{
            if(nativePlayer){
                var state=av.getState();
                // A failed read or an intermediate state does not confirm Resume.
                if(state==='PAUSED'||state==='PLAYING')lastPaused=state==='PAUSED';
            }else if(typeof vid.paused==='boolean')lastPaused=vid.paused;
        }catch(e){}
        return lastPaused
    }
    function values(){
        // An engine can still expose the previous source's clock until the new one is ready.
        if(!ready)return {t:lastTime,len:lastLen,paused:startupPaused};
        var t=lastTime,len=0,clockRead=false;
        try{
            var sample=nativePlayer?av.getCurrentTime():vid.currentTime;
            if(typeof sample==='number'&&isFinite(sample)){
                t=Math.max(0,nativePlayer?sample/1000:sample);clockRead=true;
            }
        }catch(e){}
        try{len=nativePlayer?av.getDuration()/1000:vid.duration}catch(e){}
        len=isFinite(len)?Math.max(0,len):0;
        // With no duration, a zero clock can be a transient AVPlay sample.
        if(clockRead&&(t>0||len>0))lastTime=t;
        if(len>0)lastLen=len;
        // A seek may be acknowledged before AVPlay starts reporting its new clock.
        if(nativeSeekClock){
            var wait=Date.now()-nativeSeekClock.at;
            if(wait<0||wait>=SEEK_CLOCK_GRACE_MS||(clockRead&&Math.abs(t-nativeSeekClock.target)<=2))nativeSeekClock=null;
            else t=nativeSeekClock.target;
        }
        return {t:t,len:len,paused:playbackPaused()}
    }
    function currentPct(){
        var a=values();
        var t=a.len>0?a.t:lastTime, len=a.len>0?a.len:lastLen;
        if(!len) return 0;
        return Math.max(0,Math.min(100,t*100/len));
    }
    function paint(){
        if(!visible)return;
        var a=values(),t=goal>=0?goal:a.t;
        el('#elapsed').textContent=stamp(t);el('#duration').textContent=a.len?stamp(a.len):'--:--';
        el('#fill').style.width=(a.len?Math.min(100,t*100/a.len):0)+'%';
        el('#remaining').textContent=a.len?'Zbývá '+stamp(a.len-t):'';
        buttons[2].textContent=a.paused?'▶　Pokračovat':'Ⅱ　Pauza';
        panel.className=focusIndex<0?'timelineFocus':'';
        for(var i=0;i<buttons.length;i++)buttons[i].className=focusIndex===i?'active':'';
        el('#tip').innerHTML=focusIndex<0
        ?'<span class="hintLeft"><b class="keycap">[ ← → ]</b> ±60 S　 <b class="keycap">[ OK ]</b> PAUZA　 <b class="keycap">[ ↓ ]</b> TLAČÍTKA　 <b class="keycap">[ 0 ]</b> TUBE|HAUS　 <b class="keycap">[ ZPĚT ]</b> UKONČIT</span><span class="hintRight"><b class="keycap">[ <b class="kyellow">ŽLUTÉ</b> ]</b> STOPY</span>'
        :'<span class="hintLeft"><b class="keycap">[ ← → ]</b> VÝBĚR　 <b class="keycap">[ OK ]</b> POTVRDIT　 <b class="keycap">[ ↑ ]</b> ČASOVÁ OSA　 <b class="keycap">[ 0 ]</b> TUBE|HAUS　 <b class="keycap">[ ZPĚT ]</b> UKONČIT</span><span class="hintRight"><b class="keycap">[ <b class="kyellow">ŽLUTÉ</b> ]</b> STOPY</span>';
    }
    function hidePanel(){visible=false;focusIndex=-1;panel.className='';clearInterval(clockTimer);clearTimeout(hideTimer);panel.style.display='none'}
    function reveal(){
        if(!playing||!ready||trackPanelOpen)return;
        if(!visible){visible=true;panel.style.display='block';clockTimer=w.setInterval(paint,500)}
        paint();clearTimeout(hideTimer);
        hideTimer=w.setTimeout(function auto(){if(!playing)return;if(values().paused||busySeek||goal>=0){hideTimer=w.setTimeout(auto,1000);return}hidePanel()},5000)
    }
    function resetPanel(){
        clearBufferWait();
        nativeSeekClock=null;
        closeTrackPanel();hidePanel();recentTrackSelection={};lastPauseRequest=null;ready=false;goal=-1;busySeek=false;seekId++;clearTimeout(seekTimer);clearTimeout(seekLimit);clearTimeout(timer);clearTimeout(resumeTimer);clearTimeout(deferredSeekTimer);scheduledResumePct=0;hud.style.display='none'
    }
    function queueSeekCommit(delay){
        clearTimeout(seekTimer);
        seekTimer=w.setTimeout(function(){seekTimer=0;commitSeek()},delay)
    }
    function commitSeek(){
        if(!playing||!ready||goal<0||busySeek)return;
        var target=goal,token=++seekId;busySeek=true;
        function done(error){
            if(token!==seekId)return;
            seekId++;clearTimeout(seekLimit);busySeek=false;
            if(!error&&nativePlayer)nativeSeekClock={target:target,at:Date.now()};
            if(!error&&bufferWait){
                bufferWait.position=null;
                bufferWait.seek=target;
            }
            // Let AVPlay leave its callback before sending a newer queued target.
            if(goal!==target){queueSeekCommit(0);return}
            goal=-1;
            if(error){
                hint('Posun se nezdařil.');
            }
            else {
                var a=values(), paused=lastPauseRequest&&Date.now()-lastPauseRequest.at<1500
                    ?lastPauseRequest.paused:a.paused;
                if(scrobbleMedia&&a.len>0&&typeof trakt!=='undefined')trakt.scrobble(paused?'pause':'start',scrobbleMedia,target*100/a.len);
            }
            if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
            reveal()
        }
        try{
            if(nativePlayer){seekLimit=w.setTimeout(function(){done(true)},7500);av.seekTo(Math.round(target*1000),function(){done(false)},function(){done(true)})}
            else{vid.currentTime=target;done(false)}
        }catch(e){done(true)}
    }
    function queueDeferredSeek(kind,value){
        value=Number(value);
        if(!isFinite(value))return;
        if(kind==='pct')value=Math.max(0,Math.min(1,value));
        if(kind!=='delta')deferredSeeks=[];
        var last=deferredSeeks[deferredSeeks.length-1];
        if(kind==='delta'&&last&&last.kind==='delta'&&last.value*value>=0)last.value+=value;
        else deferredSeeks.push({kind:kind,value:value});
        clearTimeout(resumeTimer);resumeTimer=0;scheduledResumePct=0;
        if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
    }
    function deferredSeekTarget(a){
        // An explicit target can be reported before preparation; bounds and percentages need a real duration.
        if(!a.len&&(!deferredSeeks.length||deferredSeeks[0].kind!=='sec'))return a.t;
        var target=a.t, limit=a.len?Math.max(0,a.len-1):Infinity;
        deferredSeeks.forEach(function(step){
            if(step.kind==='pct')target=step.value*a.len;
            else if(step.kind==='sec')target=step.value;
            else target+=step.value;
            target=Math.max(0,Math.min(limit,target));
        });
        return target;
    }
    function applyDeferredSeek(id,attempts){
        if(!playing||id!==serial||!deferredSeeks.length)return;
        clearTimeout(deferredSeekTimer);deferredSeekTimer=0;
        var a=values();
        if(!a.len){
            if(attempts<12)deferredSeekTimer=w.setTimeout(function(){applyDeferredSeek(id,attempts+1)},600);
            else {
                deferredSeeks=[];hint('Délka videa zatím není známá.');
                if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
            }
            return;
        }
        var target=deferredSeekTarget(a);
        deferredSeeks=[];
        scheduleSeek(target,a.len);
        if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
    }
    function scheduleSeek(target,length){
        clearTimeout(resumeTimer);resumeTimer=0;scheduledResumePct=0;
        goal=Math.max(0,Math.min(Math.max(0,length-1),target));
        queueSeekCommit(240);reveal()
    }
    function seek(delta,ratio){
        if(deferredSeeks.length){
            queueDeferredSeek(typeof ratio==='number'?'pct':'delta',typeof ratio==='number'?ratio:delta);
            applyDeferredSeek(serial,0);return;
        }
        var a=values();
        if(!a.len){hint('Délka videa zatím není známá.');return}
        scheduleSeek(typeof ratio==='number'?ratio*a.len:(goal<0?a.t:goal)+delta,a.len);
    }
    var lastPauseRequest = null;
    function transportKey(k, scoped){
        if(k===413)return stop();
        if(!ready){
            if(k===19||k===415||k===10252||k===13){
                startupPaused=k===19?true:k===415?false:!startupPaused;
                if(remoteSearch&&remoteSearch.autoPending)remoteSearch.paused=startupPaused;
                if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
            } else if(k===37||k===39||k===412||k===417||k===427||k===428){
                queueDeferredSeek('delta',k===427?300:k===428?-300:(k===37||k===412?-60:60));
            }
            return;
        }
        if(k===405||(k===13&&focusIndex===6))return openTrackPanel();
        if(k===40)focusIndex=focusIndex<0?2:focusIndex;
        else if(k===38)focusIndex=-1;
        else if((k===37||k===39)&&focusIndex>=0)focusIndex=Math.max(0,Math.min(buttons.length-1,focusIndex+(k===37?-1:1)));
        else if(k===37||k===39||k===412||k===417)return seek(k===37||k===412?-60:60);
        else if(k===427||k===428)return seek(k===427?300:-300);
        else if(k===13&&focusIndex===0)return seek(-300);
        else if(k===13&&focusIndex===1)return seek(-60);
        else if(k===13&&focusIndex===3)return seek(60);
        else if(k===13&&focusIndex===4)return seek(300);
        else if(k===13&&focusIndex===5)return stop();
        else if(k===13||k===10252||k===415||k===19){
            try{var p=nativePlayer?av:vid,paused=values().paused;
                if(scoped&&lastPauseRequest&&Date.now()-lastPauseRequest.at<1500)paused=lastPauseRequest.paused;
                if(k===19? !paused : k===415?false:!paused){
                    p.pause();
                    lastPauseRequest={paused:true,at:Date.now()};
                    cancelBufferTimer();
                    if(scrobbleMedia&&typeof trakt!=='undefined')trakt.scrobble('pause',scrobbleMedia,currentPct());
                }
                else if(paused&&k!==19){
                    var result=p.play();
                    lastPauseRequest={paused:false,at:Date.now()};
                    armBufferTimer();
                    if(result&&result.catch)result.catch(function(){hint('Přehrávání nelze obnovit.')});
                    if(scrobbleMedia&&typeof trakt!=='undefined')trakt.scrobble('start',scrobbleMedia,currentPct());
                }
                if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
            }catch(e){hint('Ovládání není dostupné.')}
        }
        reveal()
    }
    rail.onclick=function(e){var r=rail.getBoundingClientRect();if(ready&&r.width)seek(0,(e.clientX-r.left)/r.width)};
    Array.prototype.forEach.call(buttons,function(b,i){b.onclick=function(){focusIndex=i;transportKey(13)}});

    var subtitleBox = el('#subtitle'), subtitleTimer = 0, subtitleEnabled = false, selectedSubtitle = -1;
    function clearSubtitle() {
        clearTimeout(subtitleTimer);
        subtitleBox.textContent = '';
        subtitleBox.style.display = 'none';
    }
    var trackLanguageAliases = {
        cze:'cs', ces:'cs', cz:'cs', czech:'cs', 'čeština':'cs', cestina:'cs', 'česky':'cs', cesky:'cs',
        slo:'sk', slk:'sk', slovak:'sk', eng:'en', english:'en',
        ger:'de', deu:'de', german:'de', pol:'pl', polish:'pl',
        hun:'hu', ukr:'uk', rus:'ru', fra:'fr', fre:'fr', spa:'es', ita:'it'
    };
    var trackLanguageNames = {
        cs:'Čeština', sk:'Slovenština', en:'Angličtina', de:'Němčina', pl:'Polština',
        hu:'Maďarština', uk:'Ukrajinština', ru:'Ruština', fr:'Francouzština',
        es:'Španělština', it:'Italština', und:'Neurčený jazyk', mul:'Více jazyků', zxx:'Bez jazyka'
    };

    function trackLanguageCode(language) {
        var key = String(language || 'und').trim().toLowerCase().split(/[-_]/)[0] || 'und';
        return Object.prototype.hasOwnProperty.call(trackLanguageAliases, key) ? trackLanguageAliases[key] : key;
    }

    function trackLanguageName(language) {
        var key = trackLanguageCode(language);
        return Object.prototype.hasOwnProperty.call(trackLanguageNames, key) ? trackLanguageNames[key] : language;
    }

    function playbackTracks() {
        var state = {audiostreams: [], subtitles: [], currentaudiostream: {}, currentsubtitle: {}, subtitleenabled: false};
        if (!playing || !ready || !nativePlayer) return state;
        var current = [], all;
        try { all = av.getTotalTrackInfo(); } catch (e) { return state; }
        if (!Array.isArray(all)) return state;
        // Selection can be temporarily unavailable even while the inventory is ready.
        try {
            var reported = av.getCurrentStreamInfo();
            if (Array.isArray(reported)) current = reported;
        } catch (e) {}
        try {
            all.forEach(function (track) {
                if (!track || typeof track.index !== 'number' || track.index < 0 || track.index % 1 !== 0) return;
                var isAudio = track.type === 'AUDIO';
                if (!isAudio && track.type !== 'TEXT') return;
                var extraInfo;
                try { extraInfo = JSON.parse(track.extra_info) || {}; }
                catch (e) { extraInfo = {}; }
                var language = String(extraInfo.language || extraInfo.track_lang || '').trim();
                var info = { index: track.index, name: trackLanguageName(language), language: language,
                             codec: String(extraInfo.fourCC || '').trim() };
                if (isAudio) {
                    info.channels = Number(extraInfo.channels) || 0;
                    info.samplerate = Number(extraInfo.sample_rate) || 0;
                    state.audiostreams.push(info);
                } else state.subtitles.push(info);
                var active = current.some(function (item) { return item && item.index === track.index && item.type === track.type; });
                if (isAudio && active) state.currentaudiostream = info;
                if (!isAudio && (selectedSubtitle < 0 ? active : track.index === selectedSubtitle)) state.currentsubtitle = info;
            });
            state.subtitleenabled = subtitleEnabled && state.subtitles.length > 0;
        } catch (e) {}
        return state;
    }
    var recentTrackSelection = {};
    function playSession() { return playing ? activePlaySession : ''; }
    function trackSession() { return playing && ready && nativePlayer ? bootAt + '-' + serial : ''; }

    function selectTrack(kind, index) {
        av.setSelectTrack(kind === 'audio' ? 'AUDIO' : 'TEXT', index);
        // Some players still report the previous stream immediately after accepting a new one.
        recentTrackSelection[kind] = {index: index, at: Date.now()};
    }

    function adjacentTrack(kind, step) {
        var tracks = playbackTracks(), audio = kind === 'audio';
        var list = audio ? tracks.audiostreams : tracks.subtitles;
        if (!list.length) return -1;
        var current = audio ? tracks.currentaudiostream : tracks.currentsubtitle;
        var recent = recentTrackSelection[kind];
        var indices = list.map(function (item) { return item.index; });
        var active = recent && Date.now() - recent.at < 1500 && indices.indexOf(recent.index) >= 0 ?
            recent.index : current.index;
        var i = indices.indexOf(active);
        return i < 0 ? indices[0] : indices[(i + (step === 'next' ? 1 : -1) + indices.length) % indices.length];
    }

    function preferCzechAudio() {
        var tracks = playbackTracks();
        if (trackLanguageCode(tracks.currentaudiostream.language) === 'cs') return;
        for (var i = 0; i < tracks.audiostreams.length; i++) {
            var track = tracks.audiostreams[i];
            if (trackLanguageCode(track.language) !== 'cs') continue;
            try { selectTrack('audio', track.index); }
            catch (e) { /* Keep the player's default when track switching is unavailable. */ }
            return;
        }
    }
    var trackPanel = el('#trackPanel'), trackRows = el('#trackRows'), trackHelp = el('#trackHelp');
    var trackPanelOpen = false, trackFocus = 0, trackOptions = [], trackPageSize = 7;
    var trackHelpText = '[ ↑ ↓ ] VÝBĚR　 [ OK ] POUŽÍT　 [ CH ± ] STRÁNKA　 [ ZPĚT ] ZAVŘÍT';

    function paintTrackPanel() {
        var tracks = playbackTracks(), options = [];
        function add(type, items, current, enabled) {
            items.forEach(function (track, i) {
                var label = (type === 'audio' ? 'Zvuk' : 'Titulky') + ' ' + (i + 1);
                label += ' · ' + track.name;
                if (type === 'audio' && track.codec) label += ' · ' + track.codec.toUpperCase();
                if (type === 'audio' && track.channels > 0) label += ' · ' + track.channels + ' kan.';
                options.push({label: label, active: enabled && current.index === track.index,
                    command: {kind: type, index: track.index, enabled: true}});
            });
        }
        add('audio', tracks.audiostreams, tracks.currentaudiostream, true);
        if (tracks.subtitles.length) {
            options.push({label: 'Titulky · Vypnuto', active: !tracks.subtitleenabled,
                command: {kind: 'subtitle', enabled: false}});
            add('subtitle', tracks.subtitles, tracks.currentsubtitle, tracks.subtitleenabled);
        }
        if (!options.length) return false;
        trackOptions = options;
        trackFocus = Math.max(0, Math.min(trackFocus, options.length - 1));
        var start = Math.floor(trackFocus / trackPageSize) * trackPageSize;
        trackRows.innerHTML = '';
        options.slice(start, start + trackPageSize).forEach(function (item, index) {
            var b = d.createElement('button'), i = start + index;
            b.textContent = item.label + (item.active ? '  ✓' : '');
            b.className = trackFocus === i ? 'active' : '';
            b.onclick = function () { trackFocus = i; setPlaybackTrack(item.command); };
            trackRows.appendChild(b);
        });
        trackHelp.textContent = trackHelpText;
        return true;
    }

    function openTrackPanel() {
        trackFocus = 0;
        if (!paintTrackPanel()) {
            reveal();
            hint('Video nezpřístupňuje zvukové ani titulkové stopy.');
            return;
        }
        hidePanel();
        trackPanelOpen = true;
        trackPanel.style.display = 'block';
    }

    function closeTrackPanel() {
        trackPanelOpen = false;
        trackPanel.style.display = 'none';
        trackRows.innerHTML = '';
        trackOptions = [];
    }

    function trackPanelKey(k, repeat) {
        if (k === 413) return stop();
        if (k === 27 || k === 10009 || k === 461 || (k === 405 && !repeat)) {
            closeTrackPanel();
            return reveal();
        }
        if (k === 13 && !repeat && trackOptions[trackFocus]) return setPlaybackTrack(trackOptions[trackFocus].command);
        if (k === 38 || k === 40 || k === 427 || k === 428) {
            trackFocus += k === 38 ? -1 : k === 40 ? 1 : k === 427 ? trackPageSize : -trackPageSize;
            paintTrackPanel();
        }
    }

    function setPlaybackTrack(cmd) {
        if (!playing || !ready || !nativePlayer || (cmd.trackSession && cmd.trackSession !== trackSession())) return;
        var audio = cmd.kind === 'audio';
        var relative = cmd.step === 'next' || cmd.step === 'previous';
        var index = relative ? adjacentTrack(cmd.kind, cmd.step) : cmd.index;
        if (relative && index < 0) return;
        if (!audio && cmd.enabled === true && typeof index === 'undefined') {
            var tracks = playbackTracks();
            if (!tracks.subtitles.length) return;
            if (typeof tracks.currentsubtitle.index === 'undefined') index = tracks.subtitles[0].index;
        }
        try {
            if (index >= 0) {
                selectTrack(cmd.kind, index);
                if (!audio) {
                    selectedSubtitle = index;
                    clearSubtitle();
                }
            }
            if (!audio && typeof cmd.enabled === 'boolean') {
                av.setSilentSubtitle(!cmd.enabled);
                subtitleEnabled = cmd.enabled;
                if (!subtitleEnabled) clearSubtitle();
            }
        } catch (e) {
            if (trackPanelOpen) trackHelp.textContent = 'Tuto stopu teď nelze přepnout.';
            else hint('Tuto stopu teď nelze přepnout.');
            return;
        }
        if (trackPanelOpen) paintTrackPanel();
        if (typeof trakt !== 'undefined' && trakt.pushState) trakt.pushState();
    }

    function playbackCatalogSource(row) {
        var source = fromCat && selected;
        if (!source) return null;
        var ep = series(source) && yatse.episodeInfo(row.title);
        if (series(source) && (!ep || !ep.episode)) return null;
        var target = {
            title: source.csTitle || source.n, altTitle: source.origTitle || source.alt,
            year: source.y, isSeries: series(source),
            season: ep ? ep.season : 0, episode: ep ? ep.episode : 0
        };
        if (yatse.canAutoplay(target, row)) return source;
        if (source.alt && source.alt !== target.altTitle) {
            target.altTitle = source.alt;
            if (yatse.canAutoplay(target, row)) return source;
        }
        return null;
    }

    function playbackItem(row, source) {
        var poster = source && (source.poster || source.i || findLocalPoster(source));
        if (poster && poster.charAt(0) === '/' && poster.charAt(1) !== '/') poster = 'https://image.pmgstatic.com' + poster;
        var parsed = typeof trakt !== 'undefined' && trakt.parseTitle(row.title);
        var ep = yatse.episodeInfo(row.title);
        var isSeries = source ? series(source) : !!(ep || (parsed && parsed.isSeries));
        var sn = ep ? ep.season : 0, en = ep ? ep.episode : 0;
        var remoteMatch = source && remoteSearch && (!isSeries ||
            (remoteSearch.season === sn && remoteSearch.episode === en && en > 0));
        var unknown = (yatse.hasEpisodeMarker(row.title) && (!ep || !ep.episode)) ||
            (!source && fromCat && selected && series(selected) && !ep);
        return {
            id: (remoteMatch && remoteSearch.id) || 0,
            type: unknown ? 'unknown' : (isSeries && en ? 'episode' : (isSeries ? 'unknown' : 'movie')),
            title: (remoteMatch && remoteSearch.epTitle) || (source && !isSeries && source.n) || row.title,
            showtitle: isSeries && ((source && source.n) || (parsed && parsed.title)) || '',
            season: sn, episode: en, year: source ? source.y : (parsed && parsed.year),
            originaltitle: (source && (source.origTitle || source.alt)) || '',
            plot: (source && (source.c || source.overview)) || '',
            genre: source && typeof source.g === 'string' ? source.g.split(',').map(function (genre) { return genre.trim(); }).filter(Boolean) : [],
            rating: source && source.r || '',
            poster: poster || '', fanart: (source && source.fanart) || poster || '', thumb: row.thumb || ''
        };
    }

    function startScrobbling(id){
        scrobbleMedia=null;
        clearInterval(scrobbleBeat);
        clearTimeout(scrobbleRetry);scrobbleRetry=0;
        if(typeof trakt==='undefined'||!trakt.isSignedIn())return;
        var info=null, row=rows[pos], verify=!!(fromCat&&selected&&!nowPlayingSource);
        var rowEpisode=row&&yatse.episodeInfo(row.title);
        if(row&&yatse.hasEpisodeMarker(row.title)&&(!rowEpisode||!rowEpisode.episode))return;
        if(nowPlayingSource){
            var source=nowPlayingSource;
            info={
                title:source.origTitle||source.n,
                altTitle:source.alt||source.origTitle||'',
                year:source.y||'',
                isSeries:series(source),
                season:series(source)?nowPlaying.season:0,
                episode:series(source)?nowPlaying.episode:0,
                traktIds:source.traktIds||null
            };
        }else{
            var raw=(row&&row.title)||tvTitle||query||'';
            var pt=trakt.parseTitle(raw);
            if(pt.title)info=pt;
        }
        if(!info || (info.isSeries && !info.episode))return;
        if(verify && (!row || (selected && series(selected) && !yatse.episodeInfo(row.title))))return;
        function lookup(){
            if(id!==serial||!playing||!trakt.isSignedIn())return;
            trakt.resolveMedia(info,function(resolved,err){
                if(id!==serial||!playing||!trakt.isSignedIn())return;
                if(err){scrobbleRetry=w.setTimeout(function(){scrobbleRetry=0;lookup();},30000);return;}
                if(!resolved)return;
                if(resolved.traktType==='show'&&!trakt.hasEpisode(resolved))return;
                if(verify && !yatse.canAutoplay({title:resolved.title, year:resolved.year,
                    isSeries:resolved.traktType==='show', season:Number(info.season), episode:Number(info.episode)}, row))return;
                scrobbleMedia=resolved;
                // AVPlay can still report PLAYING just after accepting Pause.
                var paused=lastPauseRequest&&Date.now()-lastPauseRequest.at<1500
                    ?lastPauseRequest.paused:values().paused;
                trakt.scrobble(paused?'pause':'start',scrobbleMedia,currentPct());
                scrobbleBeat=w.setInterval(function(){
                    if(!playing||id!==serial||!scrobbleMedia)return;
                    var a=values();
                    if(!a.paused&&a.len>0)trakt.scrobble('start',scrobbleMedia,a.t*100/a.len);
                },300000);
            });
        }
        lookup();
    }

    function beginPanel(id, automatic){
        ready=true;
        endAutoLoading(remoteSearch,true);
        if(automatic&&nativePlayer)preferCzechAudio();
        clearTimeout(timer);hud.style.display='none';el('#movieName').textContent=rows[pos].title;reveal();
        startScrobbling(id);
        if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
        var pct=pendingResumePct;
        pendingResumePct=0;
        if(remoteSearch&&pct>0)remoteSearch.progress=0;
        if(pct>2&&pct<95){
            var attempts=0;
            scheduledResumePct=pct;
            resumeTimer=w.setTimeout(function tryResume(){
                if(!playing||id!==serial)return;
                var a=values();
                if(!a.len){if(++attempts<12)resumeTimer=w.setTimeout(tryResume,600);else scheduledResumePct=0;return;}
                scheduledResumePct=0;resumeTimer=0;
                var tgt=Math.max(0,Math.min(a.len-5,Math.round(a.len*pct/100)));
                if(tgt>10){
                    hint('Obnovuji z Trakt.tv ('+pct+' %)');
                    goal=tgt;commitSeek();
                }
            },1000);
        }
        if(deferredSeeks.length){
            clearTimeout(resumeTimer);resumeTimer=0;scheduledResumePct=0;
            applyDeferredSeek(id,0);
        }
    }

    function resetHtmlVideo() {
        vid.onplaying = vid.onerror = vid.onended = vid.onwaiting = vid.onstalled = vid.ontimeupdate = null;
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
    }
    function teardownPlayback(completed, keepLoading, finalPosition) {
        var finalPct=completed?100:typeof finalPosition==='number'&&lastLen>0
            ?Math.max(0,Math.min(100,finalPosition*100/lastLen)):currentPct();
        clearInterval(scrobbleBeat);scrobbleBeat=0;
        clearTimeout(scrobbleRetry);scrobbleRetry=0;
        if(scrobbleMedia&&typeof trakt!=='undefined'){
            trakt.scrobble('stop',scrobbleMedia,finalPct);
            scrobbleMedia=null;
        }
        lastTime=0;lastLen=0;
        lastPaused=false;
        clearTimeout(launchTimer);resetPanel();
        ++serial;
        playing = false;
        if(!keepLoading)clearAutoLoading(remoteSearch,false);
        activePlaySession = '';
        startupPaused = false;
        deferredSeeks = [];
        nowPlaying = null;
        nowPlayingSource = null;
        pendingResumePct = 0;
        subtitleEnabled = false;
        selectedSubtitle = -1;
        clearSubtitle();
        try {
            if (nativePlayer)
                av.stop();
        }
        catch (e) { }
        try {
            if (nativePlayer)
                av.close();
        }
        catch (e) { }
        nativePlayer = false;
        resetHtmlVideo();
        vid.style.display = obj.style.display = hud.style.display = 'none';
        el('main').style.display = '';
        d.body.style.background = '';
    }
    function stop(reason, completed, keepLoading, finalPosition) {
        teardownPlayback(completed, keepLoading, finalPosition);
        draw();
        if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
        if (reason)
            msg.textContent = reason;
    }
    function play(url, automatic, onStartupFailure, initialPaused, initialSeeks) {
        if (pending) cancel();
        playing = true;
        startupPaused = initialPaused === true;
        deferredSeeks = initialSeeks || [];
        nowPlayingSource = playbackCatalogSource(rows[pos]);
        nowPlaying = playbackItem(rows[pos], nowPlayingSource);
        lastTime=0;lastLen=0;
        lastPaused=false;
        var id = ++serial, startedOnce = false, htmlRetried = false;
        activePlaySession = 'play-' + bootAt + '-' + id;
        if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
        function armLaunchTimeout() {
            clearTimeout(launchTimer);
            launchTimer = setTimeout(function () {
                if (id === serial && playing && !ready) playbackFailed('Video se nespustilo. Zkus jinou verzi.');
            }, 20000);
        }
        el('main').style.display = 'none';
        d.body.style.background = 'transparent';
        function started() { if (id !== serial)
            return;
            startedOnce=true;clearTimeout(launchTimer);
            if(startupPaused){
                try { (nativePlayer?av:vid).pause(); lastPauseRequest={paused:true,at:Date.now()}; }
                catch(e) { startupPaused=false; }
            }
            var v = rows[pos], a = without('hist', v); a.unshift(v); save('hist', a); beginPanel(id, automatic); }
            function ended() {
                if (id !== serial) return;
                if (!startedOnce) return playbackFailed('Video skončilo před spuštěním. Zkus jinou verzi.');
                var position, length;
                try { position = nativePlayer ? av.getCurrentTime() / 1000 : vid.currentTime; } catch (e) {}
                try { length = nativePlayer ? av.getDuration() / 1000 : vid.duration; } catch (e) {}
                if (!(length > 0 && isFinite(length))) length = lastLen;
                // Some engines reset the clock at EOF. Treat only a positive
                // current sample well before a known end as an interruption.
                if (position > 0 && isFinite(position) && length > 0 &&
                    length - position > Math.max(8, Math.min(20, length / 10))) {
                    if (nativePlayer) return fallback(position);
                    return playbackFailed('Přehrávání se přerušilo před koncem.');
                }
                stop('', true);
            }
                function playbackFailed(message, finalPosition) {
                    if (id !== serial) return;
                    var next = !startedOnce && onStartupFailure;
                    var resume = pendingResumePct, paused = startupPaused, seeks = deferredSeeks;
                    if(next&&remoteSearch&&remoteSearch.autoPending){
                        remoteSearch.paused=paused;
                        remoteSearch.startupSeeks=seeks.length?seeks:null;
                    }
                    stop(message,false,!!next,finalPosition);
                    if (next) {
                        pendingResumePct = resume;
                        next(paused, seeks);
                    }
                }
                function fallback(endPosition, retryHtml) {
                    if (id !== serial)
                        return;
                    var resumeAt = null;
                    if (startedOnce) {
                        resumeAt = lastTime;
                        startupPaused = bufferPaused();
                        var seekAge = nativeSeekClock ? Date.now() - nativeSeekClock.at : -1;
                        if (seekAge >= 0 && seekAge < SEEK_CLOCK_GRACE_MS) resumeAt = values().t;
                        else if (typeof endPosition === 'number' && isFinite(endPosition) && endPosition >= 0)
                            resumeAt = endPosition;
                        else {
                            var sample = bufferPosition();
                            if (sample > 0) resumeAt = sample;
                        }
                        lastTime = resumeAt;
                        if(scheduledResumePct)pendingResumePct=scheduledResumePct;
                        if(goal>=0&&!deferredSeeks.length)deferredSeeks=[{kind:'sec',value:goal}];
                    }
                    var htmlId = id = ++serial;
                    resetPanel();
                    if (startedOnce) {
                        hint(retryHtml ? 'Obnovuji přehrávání…' : 'Přepínám na záložní přehrávač…');
                        armLaunchTimeout();
                    }
                    if (nativePlayer) {
                        nativePlayer = false;
                        try {
                            av.close();
                        }
                        catch (e) { }
                    }
                    subtitleEnabled = false;
                    selectedSubtitle = -1;
                    clearSubtitle();
                    if (retryHtml) resetHtmlVideo();
                    obj.style.display = 'none';
                    vid.style.display = 'block';
                    function htmlAttemptActive() { return htmlId === serial && playing && !nativePlayer; }
                    function htmlStall(position) {
                        if (!htmlAttemptActive()) return;
                        if (htmlRetried) return playbackFailed('Přehrávání se nepodařilo obnovit.', position);
                        htmlRetried = true;
                        fallback(position, true);
                    }
                    vid.onwaiting = vid.onstalled = function () {
                        if (htmlAttemptActive()) watchBuffer(htmlStall);
                    };
                    vid.ontimeupdate = function () {
                        if (htmlAttemptActive() && bufferWait && advancingBuffer(bufferWait, bufferPosition()))
                            clearBufferWait();
                    };
                    vid.onended = function () { if (htmlAttemptActive()) ended(); };
                    vid.onplaying = function () {
                        if (!htmlAttemptActive()) return;
                        clearBufferWait();
                        if (ready) return reveal();
                        if (resumeAt !== null) {
                            try {
                                var length = vid.duration;
                                vid.currentTime = isFinite(length) && length > 0
                                    ? Math.min(resumeAt, Math.max(0, length - 1)) : resumeAt;
                            } catch (e) {}
                            resumeAt = null;
                        }
                        started();
                    };
                    vid.onerror = function () {
                        if (htmlAttemptActive())
                            playbackFailed('Přehrávání selhalo. Vyzkoušej jinou kvalitu. Kód ' + (vid.error ? vid.error.code : '–'));
                    };
                    vid.src = url;
                    try {
                        var p = vid.play();
                        if (p && p.catch) p.catch(function () {
                            if (htmlAttemptActive()) playbackFailed('TV nedokázala spustit video.');
                        });
                    } catch (e) { playbackFailed('TV nedokázala spustit video.'); }
                }
                hint('Spouštím přehrávání…');
                armLaunchTimeout();
                if (!av)
                    return fallback();
        var nativeId = id;
        function nativeAttemptActive() { return nativeId === serial && nativePlayer; }
        function afterNativeCallback(fn) {
            return function () {
                if (!nativeAttemptActive()) return;
                // Leave AVPlay's callback before calling play, stop or close.
                setTimeout(function () { if (nativeAttemptActive()) fn(); }, 0);
            };
        }
        var nativeFallback = afterNativeCallback(fallback);
        try {
            nativePlayer = true;
            obj.style.display = 'block';
            av.open(url);
            av.setDisplayRect(0, 0, 1920, 1080);
            av.setListener({
                onstreamcompleted: afterNativeCallback(ended),
                onerror: nativeFallback,
                onbufferingstart: afterNativeCallback(function () { watchBuffer(fallback); }),
                onbufferingcomplete: afterNativeCallback(clearBufferWait),
                oncurrentplaytime: function (ms) {
                    if (nativeAttemptActive() && bufferWait && typeof ms === 'number' && advancingBuffer(bufferWait, ms / 1000))
                        clearBufferWait();
                },
                onsubtitlechange: function (duration, text, type) {
                    if (!nativeAttemptActive() || !subtitleEnabled || String(type) === '1') return;
                    clearSubtitle();
                    if (!text) return;
                    subtitleBox.textContent = text;
                    subtitleBox.style.display = 'block';
                    subtitleTimer = setTimeout(clearSubtitle, Number(duration) || 3000);
                }
            });
            av.prepareAsync(afterNativeCallback(function () {
                if (startedOnce) return;
                try {
                    av.play();
                    started();
                } catch (e) {
                    fallback();
                }
            }), nativeFallback);
        }
        catch (e) {
            fallback();
        }
    }
    function back() {
        if (playing)
            return stop();
        if (pending) {
            cancel();
            if (restoreAutomaticResults(remoteSearch) || (!rows.length && restoreSearchReturn())) return;
            endAutoLoading(remoteSearch,false);
            if(tvTitle&&fromCat&&!rows.length)return returnTV();
            if (fromCat && !rows.length)
                showCat();
            else
                draw();
            return;
        }
        if (searchReturn && !choices.children.length) return restoreSearchReturn();
        if(tvTitle&&fromCat&&!choices.children.length)return returnTV();
        if (fromCat && !choices.children.length) {
            showCat();
            return;
        }
        if (choices.children.length) {
            draw();
            return;
        }
        if (d.activeElement !== input && Array.prototype.indexOf.call(tabs,d.activeElement)<0) {
            tabs[1].focus();
            return;
        }
        try {
            returnTV();
        }
        catch (e) {
            input.blur();
        }
    }

    function handleKey(k, repeat, e, loadingScope) {
        var f = d.activeElement, i = Array.prototype.indexOf.call(tabs, f);
        var ev = e || { keyCode: k, repeat: !!repeat, preventDefault: function () {} };
        if(leaving){ev.preventDefault();return;}
        if(ptLogin.key(ev))return;
        if(traktUI.key(ev))return;
        if(pendingRemote&&!d.hidden&&!playbackPageHidden&&[19,415,10252,412,417].indexOf(k)!==-1)resumePendingRemote();
        if(pendingRemote&&[13,27,37,38,39,40,48,403,413,427,428,461,10009].indexOf(k)!==-1)discardPendingRemote();
        if(k===48&&!repeat&&!modal&&(playing||!f||f.tagName!=='INPUT')){ev.preventDefault();return openTube();}
        if(!playing&&remoteSearch&&remoteSearch.autoPending&&(k===19||k===415||k===10252)){
            ev.preventDefault();
            remoteSearch.paused=k===19?true:k===415?false:!remoteSearch.paused;
            if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
            return;
        }
        if(!playing&&remoteSearch&&remoteSearch.autoPending&&(e||loadingScope)&&(k===412||k===417||k===427||k===428)){
            ev.preventDefault();
            queueAutoSearchJump(k===427?300:k===428?-300:k===412?-60:60);
            return;
        }
        if(!playing&&pending&&k===413){
            ev.preventDefault();cancel();
            if(restoreAutomaticResults(remoteSearch)||(!rows.length&&restoreSearchReturn()))return;
            if(remoteSearch)remoteSearch.autoplay=false;
            endAutoLoading(remoteSearch,false);
            draw();msg.textContent='Načítání zrušeno.';
            return
        }
        if(!playing&&!modal&&inCat&&i<0&&(k===405||k===70||k===406)&&repeat){ev.preventDefault();return;}
        if(!playing&&k===457&&!modal){ev.preventDefault();openAccount();return;}
        if(!playing&&!modal&&pending&&[37,38,39,40,406].indexOf(k)>=0){
            cancel();endAutoLoading(remoteSearch,false);msg.textContent='Načítání zrušeno.';if(i<0){tabs[1].focus();i=1;f=tabs[1];}
        }
        if(!playing&&!modal&&!pending&&!inCat&&i<0&&k===38&&pos===0){ev.preventDefault();tabs[1].focus();return;}
        if(!playing&&!modal&&i>=1&&k===13){ev.preventDefault();if(!repeat)tabs[i].click();return;}
        if(!playing&&!modal&&!pending&&!inCat&&i<0&&k===13&&rows.length){ev.preventDefault();if(!repeat)detail();return;}
        if (k===403){ev.preventDefault();if(!repeat&&Date.now()-bootAt>500)returnTV();return}
        if (trackPanelOpen) {
            ev.preventDefault();
            return trackPanelKey(k, repeat);
        }
        if (!playing && !pending && !choices.children.length && catKey(k, f, i)) {
            ev.preventDefault();
            return;
        }
        if (k === 10009 || k === 27 || k === 461) {
            ev.preventDefault();
            back();
            return;
        }
        if (playing) { ev.preventDefault(); if(!repeat||k!==13)transportKey(k); return; }
        if (pending) {
            ev.preventDefault();
            return;
        }
        if (choices.children.length) {
            if (k === 37 || k === 39) {
                ev.preventDefault();
                var b = k === 37 ? f && f.previousElementSibling : f && f.nextElementSibling;
                if (b && b.tagName === 'BUTTON')
                    b.focus();
            }
            return;
        }
        if(i===0&&k===65376){ev.preventDefault();search(1);return;}
        if (i === 0 && k === 13) {
            ev.preventDefault();
            search(1);
            return;
        }
        if (i === 0 && k !== 40 && !(k === 39 && input.selectionStart === input.value.length))
            return;
        if (inCat && i >= 0 && (k === 405 || k === 70 || k === 427 || k === 428))
            return;
        if (k === 405 || k === 70) {
            ev.preventDefault();
            if(!repeat)toggle();
            return;
        }
        if (k === 427 || k === 428) {
            ev.preventDefault();
            if (mode === 'Hledání' && query && ((k === 427 && next) || (k === 428 && page > 1))) {
                input.value = query;
                search(page + (k === 427 ? 1 : -1),fromCat);
            }
            return;
        }
        if (k < 37 || k > 40)
            return;
        ev.preventDefault();
        if (i >= 0) {
            if (k === 40 && rows.length)
                draw();
            else if (k === 37 || k === 39)
                tabs[Math.max(0, Math.min(tabs.length - 1, i + (k === 37 ? -1 : 1)))].focus();
            return;
        }
        if (k === 38 && pos === 0) {
            input.focus();
            return;
        }
        pos += k === 38 ? -1 : k === 40 ? 1 : k === 37 ? -5 : 5;
        draw();
    }

    d.addEventListener('keydown', function (e) { handleKey(e.keyCode, e.repeat, e); });
    ['MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop', 'MediaFastForward', 'MediaRewind', 'ChannelUp', 'ChannelDown', 'ColorF2Yellow', 'ColorF3Blue', 'ColorF0Red','ColorF1Green','Info'].forEach(function (k) { try {
        w.tizen.tvinputdevice.registerKey(k);
    }
    catch (e) { } });
    function suspendPlayback() {
        if (playing) stop();
        else if ((remoteSearch && remoteSearch.autoPending) || pendingPlayDetail) {
            var automatic = remoteSearch && remoteSearch.autoPending;
            cancel();
            endAutoLoading(remoteSearch, false);
            msg.textContent = automatic ? 'Automatické přehrávání bylo přerušeno.' : 'Načítání přehrávání bylo přerušeno.';
        }
    }
    d.addEventListener('visibilitychange', function () { if (d.hidden) suspendPlayback(); else resumePendingRemote(); });
    if (w.addEventListener) {
        w.addEventListener('pagehide', function () { playbackPageHidden = true; suspendPlayback(); });
        w.addEventListener('pageshow', function () { playbackPageHidden = false; resumePendingRemote(); });
    }
    var bootAt = Date.now();
    var db = w.libraryData.slice(0, 4).concat([[], [], [], [], []]);
    var ci = 0, cp = 0, inCat = false, fromCat = false, season = 1, episode = 1, part = 0, modal = '', maxP = 1080, extra = null, delay = 0, selected = null, year = '', fallbacks = [], normalFooter = el('footer').innerHTML;
    var cat = el('#catalog'), titles = el('#titles'), pop = el('#pop'), summary = el('#summary'), limit = el('#limit');
    var catCounter = null, detailRevision = 0, detailArtRequest = null, detailArtImage = null, CAT_PAGE_SIZE = 7;
    var traktLoading = {}, traktErr = {}, traktLoaded = {};
    var TAB_NAMES = ['Nejlepší filmy', 'Nejlepší seriály', 'Populární filmy', 'Populární seriály', '★ Moje oblíbené', 'Trakt: Rozkoukáno', 'Trakt: Oblíbené', 'Trakt: Watchlist', 'Trakt: Doporučené'];
    try {
        var stored = Number(localStorage.getItem('limit'));
        if ([360, 480, 540, 720, 1080].indexOf(stored) >= 0)
            maxP = stored;
    }
    catch (e) { }
    function setLimit() { try {
        localStorage.setItem('limit', String(maxP));
    }
    catch (e) { } }
    setLimit();
    function add(n, tag, text, id) { var a = d.createElement(tag); a.textContent = text; if (id)
        a.id = id; n.appendChild(a); return a; }
        function quiet() { detailRevision++; clearTimeout(delay);
            if (detailArtRequest) { detailArtRequest(); detailArtRequest = null; }
            if (detailArtImage) {
                var img = detailArtImage;
                detailArtImage = null;
                img.onload = img.onerror = null;
                try { img.removeAttribute('src'); } catch (e) { try { img.src = ''; } catch (ignored) {} }
            }
            if (extra) {
            extra.onload = extra.onerror = null;
            extra.abort();
            extra = null;
        } }
        function leaveCat() { quiet(); cat.style.display = 'none'; inCat = false; msg.style.display = ''; list.style.display = ''; el('footer').innerHTML = normalFooter; }
        function findLocalPoster(v) {
            if (!v) return '';
            var t1 = (v.n || '').toLowerCase(), t2 = (v.origTitle || '').toLowerCase();
            for (var m = 0; m < 4; m++) for (var l = 0; l < db[m].length; l++) {
                var it = db[m][l];
                if (v.y && it.y && it.y !== v.y) continue;
                var nm = (it.n || '').toLowerCase();
                if ((t1 && nm === t1) || (t2 && nm === t2)) return it.i || '';
            }
            return '';
        }
        function details() {
            quiet();
            var revision = detailRevision;
            var v = db[ci][cp];
            if (!v) return;
            summary.innerHTML = '';
            var cover = add(summary, 'div', 'PLAY.ER', 'cover'), info = add(summary, 'div', '', 'meta');
            var h2 = add(info, 'h2', v.n);
            var origLine = (v.origTitle && v.origTitle !== v.n) ? ('   ·   ' + v.origTitle) : '';
            var score = add(info, 'span', (v.r ? '★ ' + v.r + '   ·   ' : '') + v.y + origLine);
            var epLabel = hasSeriesEpisode(v) ? ('   ·   S' + pad(v.season) + 'E' + pad(v.episode) + (v.epTitle ? ' — ' + v.epTitle : '')) : '';
            add(info, 'div', (v.g || (v.series ? 'Seriál' : 'Film')) + epLabel);
            var plotText = v.c ? ((ci < 5 && !v.traktIds) ? 'Tvůrci a obsazení  ·  ' + v.c : v.c) : (v.g || '');
            var plot = add(summary, 'div', plotText, 'plot');
            var hit = read('recentMatches').filter(function (x) { return x.u === v.u && Date.now() - x.when < 86400000; })[0];
            var action = add(summary, 'strong', '');
            if (ci === 5 && hasSeriesEpisode(v)) {
                action.innerHTML = '<b class="keycap">[ <b class="kwhite">OK</b> ]</b> POKRAČOVAT S' + pad(v.season) + 'E' + pad(v.episode) + (v.progress ? ' (' + v.progress + ' %)' : '');
            } else if (ci === 5 && v.progress) {
                action.innerHTML = '<b class="keycap">[ <b class="kwhite">OK</b> ]</b> POKRAČOVAT (' + v.progress + ' %)';
            } else {
                action.innerHTML = '<b class="keycap">[ <b class="kwhite">OK</b> ]</b> ' + (series(v) ? 'VYBRAT ŘADU A DÍL' : 'VYHLEDAT TITUL');
            }
            if (hit) action.appendChild(d.createTextNode('   ·   Poslední hledání: ' + hit.count));

            function update(a) {
                if (a.plot) plot.textContent = a.plot;
                if (a.rating && !v.r) score.textContent = '★ ' + a.rating + '   ·   ' + v.y;
                if (a.alt) v.alt = a.alt;
            }
            var cache = read('plots'), old = cache.filter(function (a) { return a.u === v.u; })[0];
            if (old) update(old);

            delay = w.setTimeout(function () {
                var csfdImg = v.i || findLocalPoster(v);
                var localArt = csfdImg ? 'https://image.pmgstatic.com' + csfdImg : '';
                var tried = [];
                function stillSelected() {
                    return revision === detailRevision && inCat && db[ci][cp] === v;
                }
                function showArt(urls, missing) {
                    if (!stillSelected()) return;
                    var url = urls.shift();
                    while (urls.length && (!url || tried.indexOf(url) !== -1)) url = urls.shift();
                    if (!url || tried.indexOf(url) !== -1) {
                        if (missing) missing();
                        return;
                    }
                    tried.push(url);
                    var img = new Image();
                    detailArtImage = img;
                    img.onload = function () {
                        if (detailArtImage === img) detailArtImage = null;
                        if (!stillSelected()) return;
                        cover.innerHTML = '';
                        cover.appendChild(img);
                    };
                    img.onerror = function () {
                        if (detailArtImage === img) detailArtImage = null;
                        showArt(urls, missing);
                    };
                    img.src = url;
                }
                showArt([localArt, v.poster, v.fanart], function () {
                    if (!v.traktIds || typeof trakt === 'undefined' || typeof trakt.getArtwork !== 'function') return;
                    detailArtRequest = trakt.getArtwork(v, function (art) {
                        if (!art || !stillSelected()) return;
                        v.poster = art.poster || v.poster;
                        v.fanart = art.fanart || v.fanart;
                        showArt([art.poster, art.fanart]);
                    }, function () { return !stillSelected(); });
                });
                if (v.traktIds && typeof trakt !== 'undefined') {
                    trakt.getCzTranslation(v, function (tr) {
                        if (!tr || revision !== detailRevision || !inCat || db[ci][cp] !== v) return;
                        if (tr.title && tr.title !== v.n) {
                            v.csTitle = tr.title;
                            v.n = tr.title;
                            h2.textContent = tr.title;
                            score.textContent = (v.r ? '★ ' + v.r + '   ·   ' : '') + v.y + (v.origTitle && v.origTitle !== tr.title ? '   ·   ' + v.origTitle : '');
                            var curBtn = titles.children[cp % CAT_PAGE_SIZE];
                            if (curBtn && curBtn.lastChild && curBtn.lastChild.nodeType === 3) {
                                curBtn.lastChild.nodeValue = (cp + 1) + '.  ' + tr.title;
                            }
                        }
                        if (tr.overview) {
                            v.c = tr.overview;
                            plot.textContent = tr.overview;
                        }
                    });
                    return;
                }
                if (old || (v.u && v.u.indexOf('/film/') !== 0))
                    return;
                var x = extra = new XMLHttpRequest();
                try {
                    x.open('GET', 'https://www.csfd.cz' + v.u, true);
                    x.timeout = 9000;
                    x.onload = function () {
                        if (x !== extra || x.status !== 200)
                            return;
                        extra = null;
                        var html = x.responseText, desc = /<div class="plot-(?:full hidden|preview)">\s*<p>([\s\S]*?)(?:<em|<\/p>)/.exec(html), rate = /class="film-rating-average">\s*(\d+%)/.exec(html), orig = /class="flag" title="(?:USA|Velká Británie)"[^>]*>\s*([^<\n]+)/.exec(html);
                        var s = desc ? decodeEntities(desc[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() : '';
                        var data = { u: v.u, plot: s.length > 208 ? s.slice(0, 205).replace(/\s+\S*$/, '') + '…' : s, rating: rate ? rate[1] : '', alt: orig ? decodeEntities(orig[1].trim()) : '' };
                        if (s || rate || orig) {
                            cache.unshift(data);
                            save('plots', cache);
                            update(data);
                        }
                    };
                    x.send();
                }
                catch (e) { }
            }, 650);
        }

        function resetTraktTabs() {
            watchPending = null;
            watchRevision++;
            traktLoading = {};
            traktLoaded = {};
            traktErr = {};
            for(var tab=5;tab<=8;tab++)db[tab]=[];
        }

        function loadTraktTab(tabIdx, force) {
            if (typeof trakt === 'undefined') return;
            if (traktLoading[tabIdx]) return;
            if (tabIdx !== 8 && !trakt.isSignedIn()) {
                traktErr[tabIdx] = 'Pro zobrazení tohoto seznamu připoj svůj účet Trakt.tv telefonem.';
                if (inCat && ci === tabIdx) showCat();
                return;
            }
            if (tabIdx === 8 && !trakt.hasKeys()) {
                traktErr[tabIdx] = 'Pro zobrazení doporučení zadej Trakt API klíče nebo se přihlas.';
                if (inCat && ci === tabIdx) showCat();
                return;
            }
            traktLoading[tabIdx] = true;
            if (force) traktLoaded[tabIdx] = false;
            traktErr[tabIdx] = '';
            if (inCat && ci === tabIdx) showCat();
            var fn = tabIdx === 5 ? trakt.loadInProgress : (tabIdx === 6 ? trakt.loadFavorites : (tabIdx === 7 ? trakt.loadWatchlist : trakt.loadRecommended));
            var loading = traktLoading, requestedWatchRevision = watchRevision;
            fn(!!force, function (err, items) {
                if (loading !== traktLoading || (tabIdx === 7 && requestedWatchRevision !== watchRevision)) return;
                traktLoading[tabIdx] = false;
                traktLoaded[tabIdx] = true;
                if (err && (!items || !items.length)) {
                    traktErr[tabIdx] = err.error || 'Nepodařilo se načíst seznam z Trakt.tv.';
                } else {
                    traktErr[tabIdx] = '';
                    db[tabIdx] = items || [];
                }
                if (inCat && ci === tabIdx && !modal && !traktUI.visible()) {
                    if (force) cp = 0;
                    showCat();
                }
            });
        }

        function showCat() {
            searchReturn = null;
            cancel();
            endAutoLoading(remoteSearch,false);
            if (ci >= 5 && !db[ci].length && !traktLoading[ci] && !traktErr[ci] && !traktLoaded[ci]) {
                loadTraktTab(ci, false);
            }
            cp=Math.max(0,Math.min(cp,db[ci].length-1));
            tvTitle='';clearTimeout(waiting);inCat = true;
            fromCat = false;
            bar.style.display = '';
            cat.style.display = 'block';
            msg.style.display = list.style.display = el('#empty').style.display = 'none';
            choices.innerHTML = '';
            titles.innerHTML = '';
            var favWord = ci === 7 ? 'ODEBRAT Z WATCHLISTU' : '★ OBLÍBENÉ';
            var footerHtml='<span class="hintLeft"><b class="keycap">[ ← → ]</b> SEZNAM　 <b class="keycap">[ ↑ ↓ ]</b> TITUL　 <b class="keycap">[ OK ]</b> VYBRAT　 <b class="keycap">[ 0 ]</b> TUBE|HAUS　 <b class="keycap">[ INFO ]</b> ÚČET　 <b class="keycap">[ ZPĚT ]</b> MENU</span><span class="hintRight"><b class="keycap">[ <b class="kred">IPTV.ER</b> ]</b>';
            if(ci!==4||read('fav').length)footerHtml+='　<b class="keycap">[ <b class="kgreen">'+(ci===4?'STARÁ VIDEA':'OBNOVIT')+'</b> ]</b>';
            footerHtml+='　<b class="keycap">[ <b class="kyellow">'+favWord+'</b> ]</b>　<b class="keycap">[ <b class="kblue">WATCHLIST</b> ]</b></span>';
            el('footer').innerHTML=footerHtml;
            var a = db[ci], nav = el('#types');
            nav.innerHTML = '';
            catCounter = add(nav, 'small', catCount());
            var tabStart = Math.max(0, Math.min(ci - 2, TAB_NAMES.length - 5));
            if (tabStart > 0) add(nav, 'b', '‹').onclick = function () { ci = Math.max(0, ci - 1); cp = 0; showCat(); };
            TAB_NAMES.slice(tabStart, tabStart + 5).forEach(function (n, offsetIdx) {
                var idx = tabStart + offsetIdx;
                var t = add(nav, 'b', n);
                if (idx === ci) t.className = idx >= 5 ? 'traktOn' : 'on';
                t.onclick = function () { ci = idx; cp = 0; showCat(); };
            });
            if (tabStart + 5 < TAB_NAMES.length) add(nav, 'b', '›').onclick = function () { ci = Math.min(TAB_NAMES.length - 1, ci + 1); cp = 0; showCat(); };

            if (ci >= 5 && !a.length) {
                quiet(); summary.innerHTML = '';
                add(summary, 'h2', TAB_NAMES[ci]);
                if (traktLoading[ci]) {
                    add(summary, 'p', 'Načítám data z Trakt.tv…');
                    var waitBtn = add(titles, 'button', 'Načítám z Trakt.tv…');
                    waitBtn.className = 'nofav';
                    waitBtn.focus();
                    return;
                }
                if ((ci !== 8 && !trakt.isSignedIn()) || (ci === 8 && !trakt.hasKeys())) {
                    add(summary, 'p', traktErr[ci] || 'Připoj Trakt.tv účet pomocí QR kódu v telefonu. Všechny oblíbené položky z telefonu pak uvidíš přímo zde.');
                    var conn = add(titles, 'button', 'Připojit Trakt.tv telefonem (QR / kód)');
                    conn.className = 'nofav';
                    conn.onclick = function () { traktUI.open(); };
                    conn.focus();
                    return;
                }
                add(summary, 'p', traktErr[ci] || 'V tomto seznamu zatím nic není. Přidej si filmy nebo seriály na Trakt.tv v telefonu nebo stiskni zelené tlačítko pro obnovení.');
                var ref = add(titles, 'button', traktErr[ci] ? 'Zkusit znovu načíst z Trakt.tv' : 'Obnovit seznam z Trakt.tv');
                ref.className = 'nofav';
                ref.onclick = function () { loadTraktTab(ci, true); };
                ref.focus();
                return;
            }
            if(!a.length){
                quiet();summary.innerHTML='';add(summary,'h2','Moje oblíbené');add(summary,'p','Vyber v katalogu ČSFD film nebo seriál a stiskni žluté tlačítko. Titul se uloží přímo v TV.');
                if(read('fav').length)add(summary,'p','[ ZELENÉ ] Původní uložená videa');
                var empty=add(titles,'button','Otevřít katalog ČSFD');empty.className='nofav';empty.onclick=function(){ci=0;cp=0;showCat();};empty.focus();return;
            }
            var start = Math.floor(cp / CAT_PAGE_SIZE) * CAT_PAGE_SIZE;
            a.slice(start, start + CAT_PAGE_SIZE).forEach(function (v, i) {
                var b = add(titles, 'button', '');
                if(ci < 5 && storedTitle(v))b.className='star';
                var tagTxt = '';
                if (ci === 5) {
                    if (hasSeriesEpisode(v)) tagTxt = 'S' + pad(v.season) + 'E' + pad(v.episode) + (v.progress ? ' · ' + v.progress + '%' : ' · Další');
                    else if (v.progress) tagTxt = v.progress + '% · ' + v.y;
                    else tagTxt = v.y;
                } else {
                    tagTxt = (series(v) ? 'Seriál · ' : '') + v.y;
                }
                add(b, 'small', tagTxt);
                b.appendChild(d.createTextNode((start + i + 1) + '.  ' + v.n));
                b.onclick = function () {
                    if (cp !== start + i) moveCat(start + i);
                    else pick();
                };
            });
            focusCat();
        }
        function catCount() {
            var total = db[ci].length;
            return (ci >= 5 ? 'Trakt' : 'ČSFD') + '   ·   ' + (total ? cp + 1 : 0) + ' / ' + total;
        }
        function focusCat() {
            catCounter.textContent = catCount();
            titles.children[cp % CAT_PAGE_SIZE].focus();
            details();
        }
        function moveCat(next) {
            var old = cp;
            cp = Math.max(0, Math.min(next, db[ci].length - 1));
            if (cp === old) return;
            if (Math.floor(old / CAT_PAGE_SIZE) === Math.floor(cp / CAT_PAGE_SIZE)) focusCat();
            else showCat();
        }
        function pad(n) { return (n < 10 ? '0' : '') + n; }
        function closePop() { pop.style.display = 'none'; pop.innerHTML = ''; var was = modal; modal = ''; if (was === 'limit')
            limit.focus();
            else if (titles.children[cp % CAT_PAGE_SIZE])
                titles.children[cp % CAT_PAGE_SIZE].focus();
            else tabs[6].focus(); }
            function limitMenu() {
                modal = 'limit';
                pop.innerHTML = '';
                pop.style.display = 'block';
                add(pop, 'h2', 'Maximální rozlišení');
                [360, 480, 540, 720, 1080].forEach(function (n) { var b = add(pop, 'button', n + 'p'); b.onclick = function () { maxP = n; setLimit(); closePop(); }; if (n === maxP)
                b.focus(); });
                add(pop, 'p', 'Přehrávání začne v nejvyšší dostupné kvalitě do zvoleného limitu.');
                var modeButton = add(pop, 'button', '');
                function paintMode() {
                    modeButton.textContent = 'Yatse: ' + (yatse.mode() === 'auto' ? 'Spustit první shodu' : 'Zobrazit výsledky hledání');
                }
                modeButton.onclick = function () { yatse.toggleMode(); paintMode(); };
                paintMode();
                add(pop, 'p', 'Díl seriálu se spustí automaticky jen při shodě názvu, řady a dílu.');
                add(pop, 'button', 'TUBE|HAUS MUSIC / TUBE|HAUS VIDEO').onclick = function () { openTube(); };
            }
            function episodeMenu() {
                modal = 'episode';
                pop.innerHTML = '';
                pop.style.display = 'block';
                add(pop, 'h2', selected.n);
                ['Řada  ' + pad(season), 'Díl  ' + pad(episode), 'Vyhledat', 'Celý seriál'].forEach(function (t, i) { var b = add(pop, 'button', t); b.onclick = function () { if (i < 2) {
                    part = i;
                    if (i === 0) {
                        season++;
                        episode = 1;
                    }
                    else
                        episode++;
                    episodeMenu();
                }
                else {
                    closePop();
                    lookup(i === 2);
                } }; if (i === part)
                b.focus(); });
                add(pop, 'p', '').innerHTML='<b class="keycap">[ <b class="kwhite">← →</b> ]</b> VÝBĚR POLE　 <b class="keycap">[ <b class="kwhite">↑ ↓</b> ]</b> ZMĚNA ČÍSLA　 <b class="keycap">[ <b class="kwhite">OK</b> ]</b> POTVRDIT';
            }
            function pick() {
                var v = db[ci][cp];
                if(!v){ci=0;cp=0;showCat();return;}
                selected = v;
                if (ci === 5 && hasSeriesEpisode(v)) {
                    season = v.season;
                    episode = v.episode;
                    pendingResumePct = v.progress || 0;
                    lookup(true);
                    return;
                }
                pendingResumePct = (ci === 5 && !series(v) && v.progress) ? v.progress : 0;
                if (series(v)) {
                    season = episode = 1;
                    var a = read('episodes').filter(function (x) { return x.u === v.u; })[0];
                    if (a) {
                        season = a.s;
                        episode = a.e;
                    }
                    part = 2;
                    episodeMenu();
                    if (!a && v.traktIds && v.traktIds.trakt && typeof trakt !== 'undefined' && trakt.isSignedIn()) {
                        trakt.getShowNextEpisode(v.traktIds.trakt, function (ne) {
                            if (modal === 'episode' && selected === v && ne && trakt.hasEpisode({season: ne.season, episode: ne.number})) {
                                season = ne.season;
                                episode = ne.number;
                                episodeMenu();
                            }
                        });
                    }
                }
                else
                    lookup(false);
            }
            function lookup(ep) {
                remoteSearch = null;
                var v = selected, tag = ep ? ' S' + pad(season) + 'E' + pad(episode) : '';
                var primaryTitle = v.csTitle || v.n;
                if(v.fromShare && ep){
                    var shareAuto=!!v.allowAutoplay && yatse.mode()==='auto';
                    remoteSearch={title:primaryTitle,altTitle:v.alt||'',year:v.y||'',isSeries:true,
                        season:season,episode:episode,autoplay:shareAuto,autoPending:shareAuto,paused:false,
                        loadSession:shareAuto?'load-'+bootAt+'-'+(++loadCounter):''};
                }
                year = series(v) ? '' : v.y;
                fallbacks = [];
                if (ep) {
                    var a = read('episodes').filter(function (x) { return x.u !== v.u; });
                    a.unshift({ u: v.u, s: season, e: episode });
                    save('episodes', a);
                    fallbacks.push(primaryTitle + ' ' + season + 'x' + pad(episode));
                }
                if (v.origTitle && v.origTitle !== primaryTitle) {
                    fallbacks.push(v.origTitle + tag);
                    if (ep) fallbacks.push(v.origTitle + ' ' + season + 'x' + pad(episode));
                }
                if (v.alt && v.alt !== primaryTitle && v.alt !== v.origTitle)
                    fallbacks.push(v.alt + tag);
                if (!ep && primaryTitle.indexOf(':') > 0)
                    fallbacks.push(primaryTitle.split(':')[0]);
                leaveCat();
                fromCat = true;
                rows = [];
                list.innerHTML = '';
                input.value = primaryTitle + tag;
                tabs[1].focus();
                search(1, true, !!(v.fromShare && ep));
            }
            function catKey(k, f, i) {
                if (modal) {
                    if (k === 27 || k === 10009 || k === 461) {
                        var returning = modal === 'episode' && selected && selected.fromShare;
                        closePop();
                        if (returning) restoreSearchReturn();
                        return true;
                    }
                    if (k === 13) {
                        f.click();
                        return true;
                    }
                    if (modal === 'episode') {
                        if (k === 37 || k === 39)
                            part = (part + (k === 37 ? 3 : 1)) % 4;
                        if (k === 38 || k === 40) {
                            var inc = k === 38 ? 1 : -1;
                            if (part === 0) {
                                season = Math.max(0, Math.min(99, season + inc));
                                episode = 1;
                            }
                            else {
                                episode = Math.max(1, Math.min(999, episode + inc));
                                part = 1;
                            }
                        }
                        episodeMenu();
                    }
                    else if (k === 37 || k === 39) {
                        var a = pop.querySelectorAll('button'), j = Array.prototype.indexOf.call(a, f);
                        a[Math.max(0, Math.min(a.length - 1, j + (k === 37 ? -1 : 1)))].focus();
                    }
                    return true;
                }
                if (k === 406 && inCat && i < 0 && db[ci][cp]) {
                    addToWatchlist();
                    return true;
                }
                if (k === 406) {
                    if(ci===4){ci=0;cp=0;}showCat();
                    return true;
                }
                if(inCat&&i<0&&(k===405||k===70)){toggle();return true;}
                if (inCat && k === 404) {
                    if(ci===4){if(read('fav').length)local('fav');else hint('Žlutým tlačítkem přidáš nebo odebereš titul.');return true;}
                    if(ci>=5){loadTraktTab(ci,true);return true;}
                    refreshList();
                    return true;
                }
                if (!inCat)
                    return false;
                if (k === 27 || k === 10009 || k === 461) {
                    if (i < 0) {
                        tabs[6].focus();
                    }
                    else {
                        try {
                            returnTV();
                        }
                        catch (e) { }
                    }
                    return true;
                }
                if (i >= 0) {
                    if (k === 40) {
                        var bt = titles.children[cp % CAT_PAGE_SIZE] || titles.children[0];
                        if (bt) bt.focus();
                        return true;
                    }
                    return false;
                }
                if (k === 13) {
                    if (ci >= 5 && !db[ci].length && f && f.onclick) { f.click(); return true; }
                    pick();
                    return true;
                }
                if (k === 37 || k === 39) {
                    ci = (ci + (k === 37 ? (TAB_NAMES.length - 1) : 1)) % TAB_NAMES.length;
                    cp = 0;
                    showCat();
                    return true;
                }
                if (k === 38 && cp === 0) {
                    tabs[6].focus();
                    return true;
                }
                if (k === 38 || k === 40 || k === 427 || k === 428) {
                    if (db[ci].length) {
                        moveCat(cp + (k === 38 ? -1 : k === 40 ? 1 : k === 427 ? CAT_PAGE_SIZE : -CAT_PAGE_SIZE));
                    }
                }
                return true;
            }
            var chartRefreshes = {};
            function refreshList() {
                var which = ci, base = 'https://www.csfd.cz/zebricky/' + (ci % 2 ? 'serialy' : 'filmy') + '/' + (ci < 2 ? 'nejlepsi' : 'nejoblibenejsi') + '/', out = [];
                if (chartRefreshes[which]) chartRefreshes[which]();
                var request = null, deadline = 0;
                chartRefreshes[which] = cancelChart;
                function clearRequest(abort) {
                    clearTimeout(deadline);
                    var x = request;
                    request = null;
                    if (!x) return;
                    x.onload = x.onerror = x.ontimeout = null;
                    if (abort) try { x.abort(); } catch (e) {}
                }
                function cancelChart() {
                    clearRequest(true);
                    if (chartRefreshes[which] === cancelChart) delete chartRefreshes[which];
                }
                function stillShowingChart() {
                    return inCat && which === ci && !modal && !ptLogin.visible() && !traktUI.visible() && !playing;
                }
                hint('Obnovuji žebříček ČSFD…');
                function fail() {
                    if (chartRefreshes[which] !== cancelChart) return;
                    cancelChart();
                    if (stillShowingChart()) hint('ČSFD se nepodařilo načíst. Ponechán uložený žebříček.');
                }
                function fetchPage(n) {
                    try {
                        var x = request = new XMLHttpRequest();
                        x.open('GET', base + (n ? '?from=100' : ''), true);
                        x.timeout = 14000;
                        var failRequest = function () { if (request === x) fail(); };
                        x.onerror = x.ontimeout = failRequest;
                        x.onload = function () {
                            if (request !== x) return;
                            clearRequest(false);
                            if (x.status !== 200)
                                return fail();
                            var a = x.responseText.split('<article id="highlight-').slice(1);
                            if (a.length < 20)
                                return fail();
                            a.forEach(function (text) {
                                var b = text.split('</article>')[0];
                                function part(re) { var m = re.exec(b); return m ? decodeEntities(m[1].trim()) : ''; }
                                var u = part(/href="(\/film\/[^"]+\/prehled\/)"/), name = part(/title="([^"]+)"/);
                                if (!u || !name || out.some(function (t) { return t.u === u; }))
                                    return;
                                    out.push({ u: u, n: name, y: part(/class="info">\((\d{4})/), r: part(/rating-average [^"]+">([\d.,]+%)/), g: part(/class="bullet"><\/span>([^<]+)/), i: part(/image\.pmgstatic\.com(\/cache\/resized\/w180h255\/[^ "]+)/), c: part(/href="\/tvurce\/[^"]+">([^<]+)/) });
                            });
                                    if (which < 2 && !n)
                                        return fetchPage(1);
                            if (out.length < 50)
                                return fail();
                            cancelChart();
                            db[which] = out;
                            try {
                                localStorage.setItem('chart' + which, JSON.stringify(out));
                            }
                            catch (e) { }
                            if (typeof trakt !== 'undefined' && trakt.syncCsfd) {
                                trakt.syncCsfd({ charts: db.slice(0, 4) });
                            }
                            if (stillShowingChart()) {
                                cp = 0;
                                showCat();
                                hint('Žebříček aktualizován · ' + out.length + ' titulů');
                            }
                        };
                        deadline = setTimeout(failRequest, 15000);
                        x.send();
                    }
                    catch (e) {
                        fail();
                    }
                }
                fetchPage(0);
            }

            var leaving = false, stopTubeWake = null;
            function leavePlaybackPage(url) {
                leaving = true;
                if (stopTubeWake) stopTubeWake();
                Object.keys(chartRefreshes).forEach(function (which) { chartRefreshes[which](); });
                function navigate() { location.replace(url); }
                if (typeof trakt !== 'undefined' && trakt.afterScrobbles) trakt.afterScrobbles(navigate);
                else navigate();
            }

            // ---- Remote & Yatse Share Handler ----
            function openTube(cmd, cast) {
                if (leaving) return false;
                try { localStorage.setItem('tubeLaunch', JSON.stringify({from:'play', cmd:cmd||null, cast:cast||null})); }
                catch (e) { hint('TubeHaus nelze otevřít: úložiště TV není dostupné.'); return false; }
                trakt.stopRemote();
                trakt.stopDeviceAuth();
                ptLogin.stop();
                clearTimeout(waiting);
                cancel();
                quiet();
                if(playing)stop();
                leavePlaybackPage('tube.html');
                return true;
            }
            if (typeof tubeWake !== 'undefined')
                stopTubeWake = tubeWake.start(function (cast) { return openTube(null, cast); });

            function discardPendingRemote() {
                pendingRemote = null;
                clearTimeout(pendingRemoteTimer);
                pendingRemoteTimer = 0;
            }
            function resumePendingRemote() {
                if (!pendingRemote) return;
                var age = Date.now() - pendingRemoteAt;
                if (leaving || age < 0 || age >= 30000) return discardPendingRemote();
                if (d.hidden || playbackPageHidden) return;
                var cmd = pendingRemote;
                discardPendingRemote();
                runRemoteCmd(cmd);
            }
            function watchPendingRemote() {
                if (!pendingRemote || pendingRemoteTimer) return;
                pendingRemoteTimer = setTimeout(function () {
                    pendingRemoteTimer = 0;
                    resumePendingRemote();
                    watchPendingRemote();
                }, 1000);
            }

            function runRemoteCmd(cmd) {
                if (leaving || !cmd || !cmd.action) return;
                if (cmd.playSession && cmd.playSession !== playSession()) return;
                if (cmd.playLoadingSession && (!remoteSearch || cmd.playLoadingSession !== remoteSearch.loadSession ||
                    (!remoteSearch.autoPending && !playing))) return;
                if (pendingRemote && pendingRemote.action === 'play_url' && !d.hidden && !playbackPageHidden &&
                    (cmd.action === 'seek_pct' || cmd.action === 'seek_sec' || cmd.action === 'seek_delta') &&
                    isFinite(Number(cmd.action === 'seek_pct' ? cmd.pct : cmd.sec))) resumePendingRemote();
                if (pendingRemote && (cmd.action === 'search' || cmd.action === 'play_url' || cmd.action === 'tune' ||
                    cmd.action === 'tube_play' || cmd.action === 'nav' || (cmd.action === 'key' && cmd.code === 413)))
                    discardPendingRemote();
                if (cmd.action === 'nav' && cmd.target === 'toggle_tube') return openTube();
                if (cmd.action === 'tube_play' || (cmd.action === 'nav' && cmd.target === 'tube')) return openTube(cmd);
                if (cmd.action === 'key') {
                    var wasPlaying = playing;
                    if (playing && (cmd.playSession || cmd.playLoadingSession) && (cmd.code === 19 || cmd.code === 415)) transportKey(cmd.code, true);
                    else handleKey(cmd.code, false, null, !!cmd.playLoadingSession);
                    // Stop already reported the transition, or navigation is closing the bridge.
                    if (wasPlaying && !playing) return;
                    if (typeof trakt !== 'undefined' && trakt.pushState) trakt.pushState();
                    return;
                }
                if (cmd.action === 'track') return setPlaybackTrack(cmd);
                if (cmd.action === 'notice' && cmd.text) {
                    hint(cmd.text);
                    return;
                }
                if (cmd.action === 'nav' && cmd.target === 'iptv') {
                    return returnTV();
                }
                if (cmd.action === 'tune' && cmd.key) {
                    try { localStorage.setItem('remoteTune', JSON.stringify(cmd)); } catch (e) {}
                    if (typeof trakt !== 'undefined' && trakt.stopRemote) trakt.stopRemote();
                    ptLogin.stop();
                    cancel();
                    if (playing) stop();
                    leavePlaybackPage('index.html#remote=1');
                    return;
                }
                if (playing && (cmd.action === 'seek_pct' || cmd.action === 'seek_sec' || cmd.action === 'seek_delta')) {
                    var kind = cmd.action === 'seek_pct' ? 'pct' : (cmd.action === 'seek_sec' ? 'sec' : 'delta');
                    var value = Number(kind === 'pct' ? cmd.pct : cmd.sec);
                    if (!isFinite(value)) return;
                    if (kind === 'pct') value = Math.max(0, Math.min(1, value / 100));
                    var a = ready && !deferredSeeks.length ? values() : null;
                    if (a && a.len > 0) {
                        scheduleSeek(kind === 'pct' ? value * a.len :
                            kind === 'sec' ? value : (goal < 0 ? a.t : goal) + value, a.len);
                    } else {
                        queueDeferredSeek(kind, value);
                        if (ready) applyDeferredSeek(serial,0);
                    }
                    return;
                }
                if (cmd.action === 'play_url' && cmd.url) {
                    // The replacement publishes its own state in this command. Do not announce an intermediate Stop.
                    if (playing) teardownPlayback(false, false);
                    if (ptLogin.visible()) ptLogin.stop();
                    if (traktUI.visible()) traktUI.close();
                    if (modal) closePop();
                    leaveCat();
                    fromCat = false;
                    searchReturn = null;
                    remoteSearch = null;
                    rows = [{ title: cmd.title || 'Stream', href: cmd.url, thumb: '' }];
                    pos = 0;
                    play(cmd.url);
                    return;
                }
                if (cmd.action === 'search' && cmd.title) {
                    if (playing) stop();
                    if (traktUI.visible()) traktUI.close();
                    if (modal) closePop();
                    rememberSearchReturn();
                    leaveCat();
                    tvTitle = '';
                    el('#empty').style.display = 'none';
                    fromCat = true;
                    pendingResumePct = 0;
                    var isSer = !!cmd.isSeries;
                    var hasEp = isSer && trakt.hasEpisode(cmd);
                    var autoStart = !!cmd.allowAutoplay && yatse.mode() === 'auto' && (!isSer || hasEp);
                    season = hasEp ? Number(cmd.season) || 0 : 1;
                    episode = hasEp ? Number(cmd.episode) : 1;
                    remoteSearch = {
                        title: cmd.title, altTitle: cmd.altTitle, year: cmd.year, isSeries: isSer,
                        season: hasEp ? season : 0, episode: hasEp ? episode : 0,
                        id: cmd.id, epTitle: cmd.epTitle,
                        progress: Number(cmd.progress) || 0,
                        autoplay: autoStart, autoPending: autoStart, paused: false,
                        loadSession: autoStart ? 'load-' + bootAt + '-' + (++loadCounter) : ''
                    };
                    var tag = hasEp ? (' S' + pad(season) + 'E' + pad(episode)) : '';
                    selected = {
                        u: '/remote/' + Date.now(),
                                      n: cmd.title,
                                      origTitle: cmd.altTitle || cmd.title,
                                      alt: cmd.altTitle || '',
                                      y: cmd.year || '',
                                      series: isSer,
                                      c: cmd.plot || '',
                                      g: Array.isArray(cmd.genre) ? cmd.genre.join(', ') : '',
                                      r: cmd.rating || '',
                                      poster: cmd.poster || '',
                                      fanart: cmd.fanart || '',
                                      traktIds: cmd.traktIds || null
                    };
                    if(isSer && !hasEp && cmd.chooseEpisode === true){
                        cancel();
                        endAutoLoading(remoteSearch,false);
                        remoteSearch=null;
                        selected.fromShare=true;
                        selected.allowAutoplay=!!cmd.allowAutoplay;
                        season=typeof cmd.season==='number' && cmd.season>=0 && cmd.season<=99 && Math.floor(cmd.season)===cmd.season ? cmd.season : 1;
                        episode=1;part=2;
                        rows=[];list.innerHTML=choices.innerHTML='';
                        episodeMenu();
                        if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
                        return;
                    }
                    year = isSer ? '' : (cmd.year || '');
                    fallbacks = [];
                    if (hasEp) fallbacks.push(cmd.title + ' ' + season + 'x' + pad(episode));
                    if (cmd.altTitle && cmd.altTitle !== cmd.title) {
                        fallbacks.push(cmd.altTitle + tag);
                        if (hasEp) fallbacks.push(cmd.altTitle + ' ' + season + 'x' + pad(episode));
                    }
                    if (!hasEp && cmd.title.indexOf(':') > 0) fallbacks.push(cmd.title.split(':')[0]);
                    rows = [];
                    pos = 0;
                    query = '';
                    page = 1;
                    next = false;
                    list.innerHTML = choices.innerHTML = '';
                    input.value = cmd.title + tag;
                    msg.textContent = 'Načítám z telefonu…';
                    tabs[1].focus();
                    search(1, true, hasEp);
                    if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
                }
            }

            for (var z = 0; z < 4; z++) {
                var saved = read('chart' + z);
                if (saved.length >= 50)
                    db[z] = saved;
            }
            db[4]=read('csfdFav').filter(function(v){return v&&typeof v.n==='string'&&/^\/film\//.test(v.u);});
            if (typeof trakt !== 'undefined' && trakt.syncLocalCsfd) setTimeout(trakt.syncLocalCsfd, 1200);
            tabs[6].onclick = function(){if(ci===4){ci=0;cp=0;}showCat();};
            limit.onclick = limitMenu;
            paintTraktHeader();
            var incoming=location.hash.match(/^#(live|list|trakt|remote)=(.*)$/),tvTitle='',waiting=0;
            function returnTV(){
                if(leaving)return;
                ptLogin.stop();
                if(typeof trakt!=='undefined'){trakt.stopDeviceAuth();if(trakt.stopRemote)trakt.stopRemote();}
                clearTimeout(waiting);cancel();quiet();
                if(playing)stop();
                leavePlaybackPage('index.html'+(incoming&&incoming[1]==='live'?'#live':'#list'));
            }
            el('#tvSwitch').onclick=returnTV;
            if(incoming&&incoming[1]!=='trakt'&&incoming[1]!=='remote')try{tvTitle=decodeURIComponent(incoming[2]).trim().slice(0,100)}catch(e){}
            ptLogin.start();

            if (typeof trakt !== 'undefined' && trakt.startRemote) {
                trakt.startRemote({
                    getState: function () {
                        var a = playing ? values() : { t: 0, len: 0, paused: false };
                        var reportedLength = a.len || (playing ? lastLen : 0);
                        var reportedTime = a.len || a.t > 0 ? a.t : (playing ? lastTime : 0);
                        var loading = !playing && remoteSearch && remoteSearch.autoPending;
                        return {
                            page: 'play',
                            playing: playing,
                            paused: loading ? !!remoteSearch.paused : (playing && !ready ? startupPaused :
                                (playing && lastPauseRequest && Date.now()-lastPauseRequest.at<1500 ? lastPauseRequest.paused : a.paused)),
                            title: (nowPlaying && nowPlaying.title) || (loading ? remoteSearch.title : ''),
                            item: nowPlaying,
                            tracks: playbackTracks(),
                            trackSession: trackSession(),
                            playSession: playSession(),
                            playLoadingSession: loading ? remoteSearch.loadSession : '',
                            playLoadingPaused: loading ? !!remoteSearch.paused : null,
                            seekPending: goal >= 0 || busySeek || deferredSeeks.length > 0,
                                  show: nowPlaying ? nowPlaying.showtitle || '' : ((selected && selected.n) || ''),
                                  time: Math.round(deferredSeeks.length ?
                                      deferredSeekTarget({t:reportedTime,len:reportedLength}) : reportedTime),
                                  duration: Math.round(reportedLength),
                                  channel: '',
                                  channelKey: ''
                        };
                    },
                    onCmd: runRemoteCmd
                });
            }

            if (incoming && incoming[1] === 'remote') {
                try {
                    pendingRemote = JSON.parse(localStorage.getItem('remoteLaunch') || 'null');
                    localStorage.removeItem('remoteLaunch');
                } catch (e) {}
            }

            if (pendingRemote) {
                pendingRemoteAt = Date.now();
                if (d.hidden || playbackPageHidden) { showCat(); watchPendingRemote(); }
                else resumePendingRemote();
            } else if(incoming&&incoming[1]==='trakt'){
                showCat();
                traktUI.open();
            } else if(!tvTitle)showCat();
            else{
                leaveCat();el('#empty').style.display='none';fromCat=true;
                var cleaned=tvTitle.replace(/\s*\((?:\d{1,4}(?:\/\d+)?|repríza|opakování|premiéra)\)\s*$/i,'').trim()||tvTitle;
                var noEp=cleaned.replace(/\s+S\d{1,2}E\d{1,3}$/i,'').trim();
                var noRoman=noEp.replace(/\s+[IVXLCDM]{1,5}\.?$/,'').trim();
                var dashBase=noEp.split(/\s+[–-]\s+/)[0].trim();
                input.value=cleaned;msg.textContent='Načítám pořad z IPTV.ER…';tabs[1].focus();
                if(noEp&&noEp!==cleaned)fallbacks.push(noEp);
                if(noRoman&&noRoman!==noEp&&fallbacks.indexOf(noRoman)<0)fallbacks.push(noRoman);
                if(noEp.indexOf(':')>1&&fallbacks.indexOf(noEp.split(':')[0].trim())<0)fallbacks.push(noEp.split(':')[0].trim());
                if(dashBase&&dashBase!==noEp&&fallbacks.indexOf(dashBase)<0)fallbacks.push(dashBase);
                if(cleaned!==tvTitle&&fallbacks.indexOf(tvTitle)<0)fallbacks.push(tvTitle);
                for(var m=0;m<4;m++)for(var l=0;l<db[m].length;l++){
                    if((db[m][l].n.toLowerCase()===noEp.toLowerCase()||(noRoman&&db[m][l].n.toLowerCase()===noRoman.toLowerCase()))&&!selected){selected=db[m][l];ci=m;cp=l;if(m%2===0)year=selected.y}
                }
                search(1,true);
            }
})();
