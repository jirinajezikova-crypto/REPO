'use strict';
(function () {
    var d = document, w = window, av = null, avObject = null, avScript = null, avWait = 0;
    function el(id) { return d.getElementById(id); }
    function put(id, value) {
        var node = el(id), label = value || '';
        if (node.textContent !== label) node.textContent = label;
    }
    function show(id, value) { el(id).style.display = value ? 'block' : 'none'; }
    function read(key, fallback) {
        try { return JSON.parse(localStorage.getItem(key) || 'null') || fallback; }
        catch (e) { return fallback; }
    }
    // Browsing and local playback are independent of the Kodi/Trakt runtime.
    var remote = typeof trakt === 'object' && trakt && typeof trakt.startRemote === 'function' &&
        typeof trakt.stopRemote === 'function' && typeof trakt.pushState === 'function' ? trakt : {
            startRemote: function () {}, stopRemote: function () {}, pushState: function () {}
        };
    var lan = typeof LAN_EPG_BASE === 'string' ? LAN_EPG_BASE.replace(/\/+$/, '') :
        typeof remote.getLanBase === 'function' ? remote.getLanBase() : '';
    var root = 'tizen://dir/tube/', bridgeRoot = 'tizen://dir/tube-bridge/', idPattern = /^[A-Za-z0-9_-]{11}$/;
    var cfg = read('tubeBridge', {}), launch = read('tubeLaunch', {}), returnTo = launch.from === 'play' ? 'play' : 'iptv';
    try { localStorage.removeItem('tubeLaunch'); } catch (e) {}
    var launchCast = launch.cast && typeof launch.cast.at === 'number' && Date.now() >= launch.cast.at &&
        Date.now() - launch.cast.at < 30000 && typeof launch.cast.seq === 'number' &&
        launch.cast.seq >= 0 && launch.cast.seq <= 9007199254740991 && Math.floor(launch.cast.seq) === launch.cast.seq &&
        Array.isArray(launch.cast.events) && launch.cast.events.length <= 128 ? launch.cast : null;
    var launchPending = !!(launch.cmd || launchCast);
    var kind = launch.cmd && launch.cmd.kind === 'video' ? 'video' : 'music';
    var deferCatalog = !!(launchCast || (launch.cmd && launch.cmd.action === 'tube_play'));
    var playbackKind = kind;
    var folders = [], rows = [], pointer = 0, directory = root + kind, generation = 0, rpcId = 0;
    var modeViews = {}, requestedPointer = 0, requestedFile = '';
    var listRequest = null, listTimer = 0, listStart = 0, rowsAt = null, rowStart = 0, rowTotal = 0;
    var queueNavigation = false, pendingMoves = [];
    var neighborPage = null, listFallback = null;
    var epgRecovery = null, epgRecoveryTimer = 0, epgRetryAt = 0, EPG_RETRY_MS = 30000;
    var slots = [], paintedRows = null, paintedStart = -1, paintedPointer = -1, previewTimer = 0, listMetadataDirty = false;
    var titleTimer = 0, titleDeadline = 0, titleRequest = null, titleDisabled = false;
    var titleCache = Object.create(null), titleOrder = [], titleRetries = Object.create(null), titleRetryOrder = [];
    var openTicket = '', openFile = '', openCounter = 0, localOpenRequest = null, localOpenTimer = 0;
    var openOnBridge = false;
    var PAGE_ROWS = 7, CATALOG_PAGE_ROWS = 28, CATALOG_RESPONSE_LIMIT = 160000;
    var RETURN_CACHE_MS = 30000, STALE_VIEW_MS = 300000;
    var queue = [], position = -1, playing = false, ready = false, paused = false, wantPause = false;
    var queueRepeat = 'off', shuffleOrder = null, queueGeneration = 0;
    var queueId = '', queueStart = 0, queueSize = 0, queueBlockSize = 0, queueBridge = '';
    var queueOrigin = '', queueOrder = '';
    var queuePrefetch = null, streamPrefetch = null, playbackPrefetchTimer = 0;
    var blockPending = false, blockTarget = -1, blockRequested = -1, blockSeek = 0;
    var tubeBootAt = Date.now();
    var serial = 0, request = null, timeout = 0, prepareLimit = 0, source = null, offset = 0, duration = 0, streamCache = [];
    var streamLookupTimer = 0;
    var bufferTimer = 0, bufferRecovery = null, BUFFER_STALL_MS = 20000;
    var clockTimer = 0, clockRecovery = null, clockAdvancedAt = 0, CLOCK_STALL_MS = 25000;
    var STREAM_CACHE_LIMIT = 8, STREAM_CACHE_MS = 90000;
    var seekTimer = 0, seekTarget = null, activeSeek = null, seekLimit = 0, confirmedPosition = null;
    var reportedPosition = null, seekClockHold = null, SEEK_CLOCK_GRACE_MS = 1500;
    var settings = false, searching = false, pending = null, leaving = false, hudTimer = 0, browserStatus = '';
    var detailOpen = false, loadingStatus = '';
    var bridgeProbe = null, probeDeadline = 0;
    var castRequest = null, castTimer = 0, castDeadline = 0,
        castCursor = launchCast && tubeMedia.bridgeBase(cfg.address, cfg.code) ? launchCast.seq : -1,
        castPlaying = false, castPageHidden = false;
    var castPollFailures = 0, castUiStatus = '', castCompact = true, castLegacySince = 0, castWakeWatch = null;
    var castLabels = {unpaired: 'Telefon: nastav most', connecting: 'Telefon: ověřuji příjem',
        ready: 'Telefon: příjem připraven', retry: 'Telefon: obnovuji příjem',
        denied: 'Telefon: přístup odmítnut', unavailable: 'Telefon: příjem nedostupný'};
    var castReports = Object.create(null), castReportedAt = 0, castReportVersion = 0;
    var localIntent = null, localIntentCounter = 0, intentRequest = null, intentAck = '', intentAckEpoch = '', intentWaiters = [];
    var intentDeadline = 0;
    var remoteIntentEpoch = '', remoteIntentVersion = 0;
    var remoteIntentCheck = null, remoteIntentDeadline = 0;
    var address = lan.replace(/:\d+\/?$/, '').replace(/\/+$/, '') + ':58081';

    function xhr(method, url, body, limit, cb, maxChars) {
        var x;
        function finish(data, timedOut, oversized) {
            if (!x.onload) return;
            var status = timedOut ? 0 : x.status;
            if (timedOut || oversized) abortRequest(x);
            else x.onload = x.onerror = x.ontimeout = x.onprogress = null;
            cb(data, status);
        }
        try {
            x = new XMLHttpRequest();
            x.open(method, url, true);
            x.timeout = limit;
            if (body) x.setRequestHeader('Content-Type', 'application/json');
            x.onload = function () {
                var value = null;
                try {
                    var raw = x.responseText;
                    if (!maxChars || raw.length <= maxChars) value = JSON.parse(raw);
                } catch (e) {}
                finish(value);
            };
            x.onerror = function () { finish(null); };
            x.ontimeout = function () { finish(null, true); };
            if (maxChars) x.onprogress = function (event) {
                if (event && typeof event.loaded === 'number' && event.loaded <= maxChars) return;
                var length;
                try { length = x.responseText.length; } catch (e) { return; }
                if (length > maxChars) finish(null, false, true);
            };
            x.send(body ? JSON.stringify(body) : null);
        } catch (e) {
            // Keep a unique, cancellable handle even when the TV cannot create XHR.
            if (!x) x = {status: 0, abort: function () {}};
            x.onload = x.onerror = x.ontimeout = function () { finish(null); };
            setTimeout(function () { if (x.onerror) x.onerror(); }, 0);
        }
        return x;
    }

    function rpc(method, params, done, maxChars) {
        return xhr('POST', lan + '/jsonrpc', {jsonrpc: '2.0', id: ++rpcId, method: method, params: params}, 15000,
            function (res, status) { done(res && !res.error ? res.result : null, status, res && res.error); }, maxChars);
    }

    function lostCatalogConnection(status) {
        return status === 0 || status === 502 || status === 503 || status === 504;
    }

    function registerLocalIntent() {
        if (!lan || !localIntent || intentRequest || leaving) return;
        var token = localIntent, waitMs = 4000;
        var active = xhr('POST', lan + '/tv/intent', {intent: token}, waitMs, completeIntent);
        intentRequest = active;
        intentDeadline = setTimeout(function () {
            if (intentRequest !== active) return;
            abortRequest(active);
            completeIntent(null, 0);
        }, waitMs + 1000);

        function completeIntent(reply, status) {
            if (intentRequest !== active) return;
            clearTimeout(intentDeadline);
            intentDeadline = 0;
            intentRequest = null;
            if (token !== localIntent) return registerLocalIntent();
            intentAck = status === 200 && reply && reply.ok === true ? token : '';
            intentAckEpoch = intentAck && typeof reply.epoch === 'string' ? reply.epoch : '';
            var callbacks = intentWaiters;
            intentWaiters = [];
            callbacks.forEach(function (callback) { callback(!!intentAck); });
        }
    }

    function cancelRemoteVerification() {
        clearTimeout(remoteIntentDeadline);
        remoteIntentDeadline = 0;
        if (remoteIntentCheck) abortRequest(remoteIntentCheck);
        remoteIntentCheck = null;
        intentWaiters = [];
    }

    function markLocalIntent() {
        cancelRemoteVerification();
        localIntent = tubeBootAt + '-' + (++localIntentCounter);
        intentAck = '';
        intentAckEpoch = '';
        registerLocalIntent();
    }

    function verifyRemoteIntent(cmd) {
        var token = localIntent, epoch = typeof cmd.intentEpoch === 'string' ? cmd.intentEpoch : '';
        function current() {
            return token === localIntent && !leaving && !d.hidden && !castPageHidden &&
                epoch === remoteIntentEpoch && cmd.intentVersion === remoteIntentVersion;
        }
        function verify() {
            if (!current() || remoteIntentCheck) return;
            var waitMs = 4000;
            var active = xhr('POST', lan + '/tv/intent/validate',
                {intent: token, version: cmd.intentVersion, epoch: epoch}, waitMs, completeVerification);
            remoteIntentCheck = active;
            // Some TV engines never call the native XHR timeout handler.
            remoteIntentDeadline = setTimeout(function () {
                if (remoteIntentCheck === active) cancelRemoteVerification();
            }, waitMs + 1000);

            function completeVerification(reply, status) {
                if (remoteIntentCheck !== active) return;
                remoteIntentCheck = null;
                clearTimeout(remoteIntentDeadline);
                remoteIntentDeadline = 0;
                if (current() && status === 200 && reply && reply.ok === true) onCommand(cmd, true);
            }
        }
        if (intentAck === token) verify();
        else { intentWaiters.push(function (ok) { if (ok) verify(); }); registerLocalIntent(); }
    }

    function paintTheme(mode) {
        var theme = mode === 'video' ? 'tube-video' : 'tube-music';
        if (d.body.className !== theme) d.body.className = theme;
        var label = mode === 'video' ? 'TUBE|HAUS VIDEO' : 'TUBE|HAUS MUSIC';
        put('sectionName', label);
        put('detailMode', label);
    }

    function rowAt(index) { return rows[index - rowStart]; }

    function draw() {
        if (!playing) paintTheme(kind);
        el('music').className = kind === 'music' ? 'active' : '';
        el('video').className = kind === 'video' ? 'active' : '';
        var start = Math.floor(pointer / PAGE_ROWS) * PAGE_ROWS;
        var selectionChanged = paintedRows !== rows || paintedPointer !== pointer;
        if (!slots.length) {
            for (var i = 0; i < PAGE_ROWS; i++) {
                var line = d.createElement('div');
                var mark = d.createElement('span');
                var name = d.createElement('span');
                var artist = d.createElement('span');
                var length = d.createElement('span');
                line.className = 'row';
                mark.className = 'rowMark';
                name.className = 'rowTitle';
                artist.className = 'rowArtist';
                length.className = 'rowLength';
                line.appendChild(mark);
                line.appendChild(name);
                line.appendChild(artist);
                line.appendChild(length);
                line.onclick = function () { pointer = this.rowIndex; select(); };
                el('rows').appendChild(line);
                slots.push({line: line, mark: mark, name: name, artist: artist, length: length});
            }
        }
        if (paintedRows !== rows || paintedStart !== start) {
            slots.forEach(function (slot, i) {
                var index = start + i, row = rowAt(index);
                slot.line.style.display = row ? 'block' : 'none';
                slot.line.className = index === pointer ? 'row active' : 'row';
                slot.line.rowIndex = index;
                if (!row) return;
                var directoryRow = row.filetype === 'directory';
                var artists = !directoryRow && row.artist;
                if (Array.isArray(artists)) artists = artists.filter(Boolean).join(' / ');
                slot.mark.textContent = directoryRow ? '›' : String(index + 1);
                slot.name.textContent = row.label || row.title || '';
                slot.artist.textContent = typeof artists === 'string' ? artists : '';
                slot.name.className = slot.artist.textContent ? 'rowTitle paired' : 'rowTitle';
                slot.length.textContent = !directoryRow && row.duration > 0 ? clock(row.duration) : '';
            });
        } else if (paintedPointer !== pointer) {
            slots[paintedPointer - start].line.className = 'row';
            slots[pointer - start].line.className = 'row active';
        }
        paintedRows = rows;
        paintedStart = start;
        paintedPointer = pointer;
        if (selectionChanged) {
            put('status', openTicket && rowAt(pointer) && rowAt(pointer).file === openFile ?
                'Načítám přehrávání…' : browserStatus);
            updateBrowsePreview(rowAt(pointer));
        }
        put('listPosition', rows.length ? String(pointer + 1) + ' / ' + String(rowTotal) : '');
    }

    function browseArtworkVisible() {
        return !leaving && !playing && !settings && !searching && !detailOpen && !d.hidden && !castPageHidden;
    }

    function suspendBrowseArtwork() {
        clearTimeout(previewTimer);
        previewTimer = 0;
        cancelArtwork('browseImage');
    }

    function restoreVisibleArtwork() {
        if (detailOpen) paintDetail();
        else if (browseArtworkVisible()) updateBrowsePreview(rowAt(pointer));
    }

    function updateBrowsePreview(row) {
        clearTimeout(previewTimer);
        cancelTitleLookup();
        var artist = row && row.artist, media = row && mediaParts(row);
        var missingTitle = media && (row.label || row.title) === media[3];
        var title = missingTitle && streamLabel(row.title);
        if (missingTitle && (!title || title === media[3])) title = titleCache[media[3]];
        if (title) {
            applyBrowseTitle(media[3], title);
            return;
        }
        if (Array.isArray(artist)) artist = artist.filter(Boolean).join(' / ');
        put('browseTitle', row && (row.label || row.title) || 'Vyber položku');
        put('browseMeta', typeof artist === 'string' && artist ? artist : row && row.filetype === 'directory' ? 'Seznam' : '');
        put('browseArtLabel', row && row.filetype === 'directory' ? 'SEZNAM' : kind === 'video' ? 'VIDEO' : 'HUDBA');
        var image = el('browseImage');
        image.style.display = 'none';
        if (!row) return paintArtwork('browseImage', '');
        var id = row.filetype === 'directory' ? row.coverId : media && media[3];
        if (browseArtworkVisible()) {
            cancelArtwork('browseImage', id);
            // Load only the settled selection, not every thumbnail while scrolling.
            previewTimer = setTimeout(function () {
                previewTimer = 0;
                if (row !== rowAt(pointer) || !browseArtworkVisible()) return;
                paintArtwork('browseImage', id);
                image.style.display = 'block';
            }, 180);
        } else suspendBrowseArtwork();
        if (missingTitle) scheduleBrowseTitle(row, media[3]);
    }

    function cancelTitleLookup() {
        clearTimeout(titleTimer);
        clearTimeout(titleDeadline);
        titleTimer = titleDeadline = 0;
        if (titleRequest) abortRequest(titleRequest);
        titleRequest = null;
    }

    function applyBrowseTitle(id, title) {
        var changed = false;
        rows.forEach(function (item) {
            var media = mediaParts(item);
            if (!media || media[3] !== id || (item.label || item.title) !== id) return;
            var ownTitle = streamLabel(item.title);
            item.label = ownTitle && ownTitle !== id ? ownTitle : title;
            if (item.title === id) item.title = title;
            changed = true;
        });
        if (!changed) return;
        paintedRows = null;
        draw();
        if (detailOpen) paintDetail();
    }

    function scheduleBrowseTitle(row, id) {
        var base = tubeMedia.bridgeBase(cfg.address, cfg.code);
        if (!base || titleDisabled || openTicket || Date.now() < (titleRetries[id] || 0)) return;
        titleTimer = setTimeout(function () {
            titleTimer = 0;
            if (row !== rowAt(pointer) || openTicket || leaving || playing || settings || searching || d.hidden || castPageHidden) return;
            var active = xhr('GET', base + '/tv/title?id=' + encodeURIComponent(id), null, 6000, completeTitle, 2048);
            titleRequest = active;
            titleDeadline = setTimeout(function () {
                if (titleRequest !== active) return;
                abortRequest(active);
                completeTitle(null, 0);
            }, 7000);
            function completeTitle(data, status) {
                if (titleRequest !== active) return;
                clearTimeout(titleDeadline);
                titleDeadline = 0;
                titleRequest = null;
                if (status === 404) { titleDisabled = true; return; }
                var title = status === 200 && data && data.id === id ? streamLabel(data.title) : '';
                if (!title || title === id) {
                    var previous = titleRetryOrder.indexOf(id);
                    if (previous >= 0) titleRetryOrder.splice(previous, 1);
                    titleRetryOrder.push(id);
                    titleRetries[id] = Date.now() + 30000;
                    if (titleRetryOrder.length > 128) delete titleRetries[titleRetryOrder.shift()];
                    return;
                }
                if (!titleCache[id]) titleOrder.push(id);
                titleCache[id] = title;
                if (titleOrder.length > 128) delete titleCache[titleOrder.shift()];
                if (row === rowAt(pointer) && !leaving && !playing && !settings && !searching && !d.hidden && !castPageHidden)
                    applyBrowseTitle(id, title);
            }
        }, 650);
    }

    function cancelBrowse() {
        cancelEpgRecovery();
        clearTimeout(listTimer);
        listTimer = 0;
        if (!listRequest) return;
        listRequest.onload = listRequest.onerror = listRequest.ontimeout = listRequest.onprogress = null;
        try { listRequest.abort(); } catch (e) {}
        listRequest = null;
    }

    function bridgeCatalogPath(path) {
        if (!/^tizen:\/\/dir\/tube\/(?:music|video)(?:\/(?:playlist\/[\w-]{1,128}|likes|recent|feed|trending|search\?q=[^#]+))?$/.test(path))
            return '';
        return bridgeRoot + path.slice(root.length);
    }

    function isBridgeCatalog(path) { return path.indexOf(bridgeRoot) === 0; }

    function catalogPage(res) {
        var files = res.files, limits = res.limits;
        if (limits == null) return {files: files, start: 0, total: files.length};
        if (typeof limits !== 'object' || Array.isArray(limits) ||
            typeof limits.start !== 'number' || typeof limits.total !== 'number' ||
            limits.start < 0 || limits.total > 9007199254740991 ||
            Math.floor(limits.start) !== limits.start || Math.floor(limits.total) !== limits.total ||
            limits.start + files.length > limits.total || limits.end !== limits.start + files.length ||
            (!files.length && limits.start < limits.total)) return null;
        return {files: files, start: limits.start, total: limits.total};
    }

    function cancelEpgRecovery() {
        clearTimeout(epgRecoveryTimer);
        epgRecoveryTimer = 0;
        if (epgRecovery) abortRequest(epgRecovery);
        epgRecovery = null;
    }

    function canRecoverEpg() {
        return lan && directory === bridgeRoot + kind && !folders.length && !listRequest &&
            !playing && !settings && !searching && !detailOpen && !openTicket && !leaving && !d.hidden && !castPageHidden;
    }

    function recoverEpgCatalog() {
        var wait = epgRetryAt - Date.now();
        if (!canRecoverEpg() || epgRecovery || (wait > 0 && wait <= EPG_RETRY_MS)) return;
        epgRetryAt = Date.now() + EPG_RETRY_MS;
        // Bridge and EPG can use different accounts. Rejoin only at the root, without the bridge selection.
        var path = root + kind;
        var pendingRecovery = rpc('Files.GetDirectory', {media: kind === 'music' ? 'music' : 'video',
            directory: path, tizenCompact: true, limits: {start: 0, end: CATALOG_PAGE_ROWS}}, function (res, status) {
            if (epgRecovery !== pendingRecovery) return;
            epgRecovery = null;
            cancelEpgRecovery();
            if (!canRecoverEpg() || status !== 200 || !res || res.tizenCatalog === 'disabled' ||
                !Array.isArray(res.files) || !res.files.length || res.files.length > CATALOG_PAGE_ROWS ||
                !res.files.every(function (row) {
                    return row && row.filetype === 'directory' && typeof row.file === 'string' &&
                        row.file.indexOf(path + '/') === 0;
                })) return;
            var page = catalogPage(res);
            if (!page || page.start !== 0) return;
            epgRetryAt = 0;
            cancelTitleLookup();
            generation++;
            neighborPage = null;
            directory = path;
            requestedPointer = 0;
            requestedFile = '';
            showRows(page.files, 0, Date.now(), 0, page.total);
        }, CATALOG_RESPONSE_LIMIT);
        epgRecovery = pendingRecovery;
        epgRecoveryTimer = setTimeout(cancelEpgRecovery, 8000);
    }

    function browse(path, selected, saved, paging, reopenDetail) {
        cancelTitleLookup();
        deferCatalog = false;
        var samePageSource = directory === path, now = Date.now();
        var visible = samePageSource && rowsAt !== null && rows.length ? viewState() : null;
        var old = samePageSource && paging ? neighborPage : null;
        var oldAge = old ? now - old.at : -1;
        var remembered = oldAge >= 0 && oldAge < RETURN_CACHE_MS && selected >= old.start &&
            selected < old.start + old.rows.length ? old : null;
        var savedHere = saved && saved.path === path ? saved : null;
        var lastView = savedHere && savedHere.at !== null ? savedHere :
            visible || old || (savedHere && savedHere.fallback) || (samePageSource ? listFallback : null);
        neighborPage = samePageSource && paging ? visible || (remembered ? null : old) : null;
        var token = ++generation, usingBridge = isBridgeCatalog(path), base = tubeMedia.bridgeBase(cfg.address, cfg.code);
        var bridgeEndpoint = '', bridgeFocused = false;
        function browseOnBridge() {
            var alternative = !usingBridge && base && bridgeCatalogPath(path);
            if (!alternative) return false;
            var wasQueuing = queueNavigation;
            var moves = pendingMoves.slice();
            epgRetryAt = Date.now() + EPG_RETRY_MS;
            browse(alternative, requestedPointer, null, paging, reopenDetail);
            if (listRequest && wasQueuing) { queueNavigation = true; pendingMoves = moves; }
            return true;
        }
        closeDetail();
        cancelLocalOpen();
        cancelBrowse();
        directory = path;
        requestedPointer = selected;
        requestedFile = savedHere && savedHere.file || '';
        // Queue navigation until the first page establishes the list bounds.
        queueNavigation = !paging || !!(savedHere && (savedHere.at !== null || requestedFile));
        pendingMoves = [];
        listFallback = lastView;
        var age = savedHere && savedHere.at !== null ? now - savedHere.at : -1;
        if (remembered) return displayPage(remembered.rows, selected, remembered.at, remembered.start, remembered.total);
        if (age >= 0 && age < RETURN_CACHE_MS) return displayPage(savedHere.rows, selected, savedHere.at, savedHere.start, savedHere.total);

        if (!usingBridge && !lan) {
            if (browseOnBridge()) return;
            showRows([], 0, null, 0, 0, 'Server TIZEN-EPG není nastaven. [ ZPĚT / 0 ] NÁVRAT');
            return;
        }
        if (usingBridge && !base) return showRows([], 0, null, 0, 0, 'Nastav spárovaný most TubeHaus.');
        rows = [];
        rowsAt = null;
        if (!paging) rowTotal = 0;
        pointer = selected;
        listStart = Math.floor(selected / CATALOG_PAGE_ROWS) * CATALOG_PAGE_ROWS;
        browserStatus = 'Načítám TubeHaus…';
        put('status', browserStatus);
        draw();
        var params = {media: kind === 'music' ? 'music' : 'video', directory: path, tizenCompact: true,
            limits: {start: listStart, end: listStart + CATALOG_PAGE_ROWS}};
        if (requestedFile) params.tizenFocus = requestedFile;
        function catalogFailure() {
            var staleAge = lastView && lastView.at !== null ? Date.now() - lastView.at : -1;
            if (lastView && lastView.rows && lastView.rows.length && staleAge >= 0 && staleAge < STALE_VIEW_MS) {
                neighborPage = null;
                var wanted = applyPendingMoves(lastView.pointer, lastView.start, lastView.start + lastView.rows.length - 1);
                return displayPage(lastView.rows, wanted, lastView.at, lastView.start, lastView.total,
                    'Katalog neodpovídá · poslední načtený seznam');
            }
            if (!browseOnBridge()) displayPage([], requestedPointer, null, 0, 0);
        }
        listTimer = setTimeout(function () {
            if (token !== generation) return;
            generation++;
            cancelBrowse();
            catalogFailure();
        }, 15500);
        function displayPage(files, wanted, loadedAt, start, total, message) {
            showRows(files, wanted, loadedAt, start, total, message);
            if (reopenDetail && rowAt(pointer)) {
                detailOpen = true;
                paintDetail();
                show('itemDetail', true);
            }
            if (usingBridge && !paging) recoverEpgCatalog();
        }
        function catalogRefused(message) {
            neighborPage = null;
            showRows([], requestedPointer, null, 0, 0, message);
        }
        function showPage(res, status) {
            if (token !== generation) return;
            if (usingBridge && bridgeFocused && status === 400) {
                // Older bridges reject the optional focus parameter.
                bridgeFocused = false;
                listRequest = xhr('GET', bridgeEndpoint, null, 15000, showPage, CATALOG_RESPONSE_LIMIT);
                return;
            }
            clearTimeout(listTimer);
            listTimer = 0;
            listRequest = null;
            if (usingBridge && status === 404)
                return catalogRefused('Most nepodporuje přímé procházení. Aktualizuj ZMRD-TV.');
            if (res && res.tizenCatalog === 'disabled') {
                if (browseOnBridge()) return;
                return catalogRefused('TubeHaus není nastavený na serveru EPG. [ OK ] ZKUSIT ZNOVU');
            }
            if (!res || !Array.isArray(res.files)) return lostCatalogConnection(status) ? catalogFailure() : catalogRefused();
            var page = catalogPage(res);
            if (!page) return catalogFailure();
            var files = page.files, start = page.start, total = page.total, wanted = requestedPointer;
            if (neighborPage && neighborPage.total !== total) neighborPage = null;
            if (!files.length && total > 0 && wanted >= total) {
                wanted = applyPendingMoves(total - 1, 0, total - 1);
                rowTotal = total;
                return browse(path, wanted, null, true, reopenDetail);
            }
            if (requestedFile) files.some(function (row, i) {
                if (row && row.file === requestedFile) { wanted = start + i; return true; }
                return false;
            });
            if (files.length) {
                var moved = pendingMoves.length > 0;
                wanted = applyPendingMoves(Math.max(0, Math.min(wanted, total - 1)), 0, total - 1);
                if (wanted < start || wanted >= start + files.length) {
                    if (!moved) return catalogFailure();
                    // Keep the resolved page if the requested neighboring page fails.
                    listFallback = {rows: files, at: Date.now(), start: start, total: total,
                        pointer: Math.max(start, Math.min(wanted, start + files.length - 1))};
                    rowTotal = total;
                    return browse(path, wanted, null, true, reopenDetail);
                }
            }
            displayPage(files, wanted, Date.now(), start, total);
        }
        if (usingBridge) {
            bridgeEndpoint = base + '/tv/catalog?view=' + encodeURIComponent(path) + '&start=' + listStart;
            var focusedEndpoint = requestedFile ? bridgeEndpoint + '&focus=' + encodeURIComponent(requestedFile) : '';
            bridgeFocused = !!focusedEndpoint && focusedEndpoint.length <= 1800;
            listRequest = xhr('GET', bridgeFocused ? focusedEndpoint : bridgeEndpoint, null, 15000, showPage, CATALOG_RESPONSE_LIMIT);
        } else listRequest = rpc('Files.GetDirectory', params, showPage, CATALOG_RESPONSE_LIMIT);
    }

    function resumeCatalog() {
        if (deferCatalog && !playing && !settings && !leaving && !d.hidden && !castPageHidden) browse(directory, 0);
    }

    function showRows(result, selected, loadedAt, start, total, message) {
        queueNavigation = false;
        pendingMoves = [];
        listFallback = null;
        rows = result;
        rowsAt = loadedAt;
        rowStart = start || 0;
        rowTotal = total || 0;
        pointer = rows.length ? Math.max(rowStart, Math.min(selected, rowStart + rows.length - 1)) : 0;
        var title = folders.length ? folders[folders.length - 1].title : 'Seznamy TubeHaus';
        if (message) browserStatus = message;
        else if (rowsAt === null) browserStatus = 'Katalog TubeHaus neodpovídá. [ OK ] ZKUSIT ZNOVU';
        else if (!rows.length) browserStatus = directory.indexOf('/search?') !== -1 ? title + ' · Žádné položky.' : 'Žádné položky.';
        else browserStatus = isBridgeCatalog(directory) ? title + ' · Most TV' : title;
        put('status', browserStatus);
        draw();
    }

    function viewState() {
        return {path: directory, rows: rows, at: rowsAt, start: rowStart, total: rowTotal,
            fallback: listFallback,
            pointer: rowsAt === null ? requestedPointer : pointer,
            file: rowsAt === null ? requestedFile : rowAt(pointer) && rowAt(pointer).file || ''};
    }

    function applyPendingMoves(index, low, high) {
        pendingMoves.forEach(function (delta) { index = Math.max(low, Math.min(high, index + delta)); });
        pendingMoves = [];
        queueNavigation = false;
        return index;
    }

    function movePointer(delta, detail) {
        cancelEpgRecovery();
        if (listRequest && queueNavigation) {
            var last = pendingMoves.length - 1;
            if (last >= 0 && (pendingMoves[last] > 0) === (delta > 0)) pendingMoves[last] += delta;
            else pendingMoves.push(delta);
            return;
        }
        if (!rowTotal) return;
        var next = Math.max(0, Math.min(rowTotal - 1, (listRequest ? requestedPointer : pointer) + delta));
        var start = Math.floor(next / CATALOG_PAGE_ROWS) * CATALOG_PAGE_ROWS;
        if (listRequest && start === listStart) { requestedPointer = next; return; }
        if (!rowAt(next)) return browse(directory, next, null, true, detail);
        pointer = next;
        draw();
        if (detail) paintDetail();
    }

    function discardViewRows(view) {
        view.rows = null;
        view.at = null;
        view.fallback = null;
    }

    function rememberFolder(title) {
        // Keep only the most recent parent in memory, rather than all opened lists.
        if (folders.length) discardViewRows(folders[folders.length - 1]);
        var parent = viewState();
        parent.title = title;
        folders.push(parent);
    }

    function switchKind(next) {
        discardInitialLaunch();
        var sourceRoot = isBridgeCatalog(directory) ? bridgeRoot : root;
        if (next === kind) {
            folders = [];
            return browse(sourceRoot + kind, 0);
        }
        var view = viewState();
        // Store the inactive mode's current list, not copies of its parent lists.
        folders.forEach(discardViewRows);
        view.folders = folders;
        modeViews[kind] = view;
        kind = next;
        var saved = modeViews[kind];
        delete modeViews[kind];
        folders = saved ? saved.folders : [];
        browse(saved ? saved.path : sourceRoot + kind, saved ? saved.pointer : 0, saved);
    }

    function playableFolder(row) {
        if (!row || row.filetype !== 'directory' || typeof row.file !== 'string') return false;
        if (isBridgeCatalog(row.file)) return /^tizen:\/\/dir\/tube-bridge\/(?:music\/(?:playlist\/[\w-]{1,128}|likes|recent)|video\/(?:playlist\/[\w-]{1,128}|feed|trending))$/.test(row.file);
        return /^tizen:\/\/dir\/tube\/(?:music\/(?:(?:playlist|mix|album|artist|chart)\/[\w-]{1,128}|likes|recent|recommended)|video\/(?:(?:playlist|chart)\/[\w-]{1,128}|feed|trending))\/?$/.test(row.file);
    }

    function mediaParts(row) {
        return row && row.filetype !== 'directory' && typeof row.file === 'string' &&
            /^tizen:\/\/tube\/((music|video)\/(?:(?:playlist|mix|album|artist|chart)\/[\w-]{1,128}|likes|recent|feed|trending|search))\/play\/([A-Za-z0-9_-]{11})(?:\/[0-9]{1,6})?(\?[^#]*)?$/.exec(row.file);
    }

    function playFromLoadedPage(file) {
        // The full queue normally comes from EPG. During a transport failure,
        // only play known tracks from the current page of the same collection.
        if (leaving || playing || settings || d.hidden || castPageHidden || !tubeMedia.bridgeBase(cfg.address, cfg.code)) return false;
        var selected = rowAt(pointer), group = mediaParts(selected), items = [], start = -1;
        if (!group || group[2] !== kind || selected.file !== file) return false;
        rows.forEach(function (row, index) {
            var track = mediaParts(row);
            if (!track || track[1] !== group[1] || track[4] !== group[4]) return;
            if (index + rowStart === pointer) start = items.length;
            items.push({id: track[3], title: streamLabel(row.title || row.label) || 'TubeHaus',
                artist: streamLabel(Array.isArray(row.artist) ? row.artist.join(' / ') : row.artist),
                duration: mediaDuration(row.duration)});
        });
        if (start < 0 || items.length > CATALOG_PAGE_ROWS) return false;
        cancelLocalOpen();
        markLocalIntent();
        playCommand({kind: kind, items: items, position: start});
        return true;
    }

    function bridgeQueueReply(cmd, mode) {
        return cmd && cmd.kind === mode && Array.isArray(cmd.items) && cmd.items[cmd.position] &&
            cmd.items.length <= 50 && (cmd.queueId === '' || /^[A-Za-z0-9_-]{24}$/.test(cmd.queueId)) &&
            cmd.queueBlockSize === 50 && typeof cmd.queueStart === 'number' && cmd.queueStart >= 0 &&
            cmd.queueStart % 50 === 0 && typeof cmd.queueSize === 'number' && cmd.queueSize <= 10000 &&
            Math.floor(cmd.queueSize) === cmd.queueSize &&
            cmd.items.length === Math.min(50, cmd.queueSize - cmd.queueStart) &&
            (!!cmd.queueId === (cmd.queueSize > 50));
    }

    function openBridgeQueue(file, isFolder, fallbackView) {
        var base = tubeMedia.bridgeBase(cfg.address, cfg.code), token = generation;
        var transferLimit = fallbackView ? 5000 : 12000;
        if (!base) return put('status', 'Nastav spárovaný most TubeHaus.');
        cancelLocalOpen();
        var ticket = tubeBootAt + '-' + (++openCounter);
        openTicket = ticket;
        openFile = file;
        openOnBridge = true;
        put('status', 'Načítám přehrávání…');
        var url = base + '/tv/queue?view=' + encodeURIComponent(fallbackView || (isFolder ? file : directory)) +
            '&file=' + encodeURIComponent(isFolder ? '' : file);
        function complete(cmd, status) {
            if (openTicket !== ticket || token !== generation) return;
            cancelLocalOpen();
            if (playing || settings || searching || d.hidden || castPageHidden || leaving) return;
            if (status === 200 && bridgeQueueReply(cmd, kind) && cmd.continuation === false &&
                (isFolder ? cmd.queueStart === 0 && cmd.position === 0 :
                    cmd.items[cmd.position].id === mediaParts({file: file})[3])) {
                markLocalIntent();
                if (playCommand(cmd, false, false, false, base)) return;
            }
            // A loaded EPG page remains playable if the bridge lacks this playlist or its catalog times out.
            if (!isFolder && (status === 404 || (fallbackView && (status === 409 || lostCatalogConnection(status)))) &&
                playFromLoadedPage(file)) return;
            put('status', status === 409 ? 'Položka už v seznamu není nebo je seznam prázdný.' :
                status === 404 ? 'Pro přehrání celého seznamu aktualizuj most TubeHaus.' :
                status === 401 || status === 403 ? 'Most TV odmítl spojení. Zkontroluj IP televizoru a párovací klíč.' :
                'Frontu z mostu TubeHaus nelze načíst. [ PLAY ] ZKUSIT ZNOVU');
        }
        localOpenRequest = xhr('GET', url, null, transferLimit, complete, CATALOG_RESPONSE_LIMIT);
        localOpenTimer = setTimeout(function () { complete(null, 0); }, transferLimit + (fallbackView ? 500 : 1000));
    }

    function openWithoutEpg(file) {
        if (leaving || d.hidden || castPageHidden) return false;
        var selected = rowAt(pointer), track = mediaParts(selected);
        // Saved playlist IDs and track occurrences match between both catalog formats.
        // Other collections can differ by account or catalog source.
        if (track && selected.file === file && directory === root + track[1] &&
            track[1].indexOf(kind + '/playlist/') === 0 && tubeMedia.bridgeBase(cfg.address, cfg.code)) {
            openBridgeQueue(file, false, bridgeCatalogPath(directory));
            return true;
        }
        return playFromLoadedPage(file);
    }

    function select(playFolder) {
        cancelEpgRecovery();
        var row = rowAt(pointer);
        if (!row) {
            if (!listRequest) browse(directory, requestedPointer, {path: directory, at: null, file: requestedFile});
            return;
        }
        cancelTitleLookup();
        if (row.filetype === 'directory' && !(playFolder && playableFolder(row))) {
            rememberFolder(row.label);
            browse(row.file, 0);
        } else {
            var token = generation, file = row.file;
            if (typeof file !== 'string' || !file || (openTicket && openFile === file)) return;
            if (isBridgeCatalog(directory)) {
                if (row.filetype !== 'directory' && !mediaParts(row)) return put('status', 'Položku nelze otevřít.');
                return openBridgeQueue(file, row.filetype === 'directory');
            }
            cancelLocalOpen();
            var ticket = tubeBootAt + '-' + (++openCounter);
            openTicket = ticket;
            openFile = file;
            put('status', 'Načítám přehrávání…');
            var failOpen = function (message) {
                if (openTicket !== ticket) return;
                cancelLocalOpen();
                if (token === generation && !playing && rowAt(pointer) && rowAt(pointer).file === file)
                    put('status', message);
            };
            var timedOut = function () {
                if (openTicket === ticket && localOpenRequest && openWithoutEpg(file)) return;
                failOpen('Přehrávání se nepodařilo potvrdit. [ PLAY ] ZKUSIT ZNOVU');
            };
            localOpenTimer = setTimeout(timedOut, 20000);
            var sendOpen = function () {
                if (openTicket !== ticket || leaving) return;
                localOpenRequest = rpc('Player.Open', {item: {file: file}, tizenOpenTicket: ticket}, function (ok, status) {
                    if (openTicket !== ticket) return;
                    localOpenRequest = null;
                    if (!ok) {
                        if (lostCatalogConnection(status) && openWithoutEpg(file)) return;
                        return failOpen('Položku nelze otevřít.');
                    }
                    // RPC success only queues playback; wait for its matching TV command.
                    clearTimeout(localOpenTimer);
                    localOpenTimer = setTimeout(timedOut, 15000);
                });
            };
            if (intentRequest) intentWaiters.push(sendOpen);
            else sendOpen();
        }
    }

    function closeDetail(restorePreview) {
        if (detailOpen) cancelArtwork('detailArtImage');
        detailOpen = false;
        show('itemDetail', false);
        if (restorePreview) restoreVisibleArtwork();
    }

    function paintDetail() {
        var row = rowAt(pointer), artist = row && row.artist, meta = [];
        if (!row) return closeDetail();
        var media = mediaParts(row);
        put('detailArtLabel', row.filetype === 'directory' ? 'SLOŽKA' : kind === 'video' ? 'VIDEO' : 'HUDBA');
        if (!d.hidden && !castPageHidden && !leaving)
            paintArtwork('detailArtImage', row.filetype === 'directory' ? row.coverId : media && media[3]);
        if (Array.isArray(artist)) artist = artist.filter(Boolean).join(' / ');
        if (typeof artist === 'string' && artist) meta.push(artist);
        if (row.filetype !== 'directory' && row.duration > 0) meta.push(clock(row.duration));
        put('detailTitle', row.label || row.title || '');
        put('detailMeta', meta.join(' · '));
        put('detailPosition', String(pointer + 1) + ' / ' + String(rowTotal));
        el('detailPlayHint').style.display = playableFolder(row) ? 'inline' : 'none';
    }

    function cancelLocalOpen() {
        openTicket = '';
        openFile = '';
        openOnBridge = false;
        clearTimeout(localOpenTimer);
        localOpenTimer = 0;
        if (localOpenRequest) abortRequest(localOpenRequest);
        localOpenRequest = null;
    }

    function openSetup() {
        discardInitialLaunch();
        cancelEpgRecovery();
        cancelTitleLookup();
        suspendBrowseArtwork();
        if (openOnBridge) cancelLocalOpen();
        settings = true;
        pauseCastPoll();
        el('bridgeAddress').value = cfg.address || address;
        el('bridgeCode').value = cfg.code || '';
        put('setupStatus', '');
        show('browser', false);
        show('setup', true);
        el('bridgeCode').focus();
    }

    function openSearch() {
        discardInitialLaunch();
        cancelEpgRecovery();
        cancelTitleLookup();
        suspendBrowseArtwork();
        if (openOnBridge) cancelLocalOpen();
        searching = true;
        show('browser', false);
        show('searchPanel', true);
        put('searchTitle', 'Hledat · ' + (kind === 'music' ? 'Hudba' : 'Videoklipy'));
        el('query').focus();
    }

    function closeSearch() {
        searching = false;
        el('query').blur();
        show('searchPanel', false);
        show('browser', !playing && !settings);
        if (!playing && !settings) updateBrowsePreview(rowAt(pointer));
    }

    function search(query) {
        query = String(query || '').trim().slice(0, 100);
        if (!query) return;
        discardInitialLaunch();
        closeDetail();
        if (playing) stop('', false, true);
        if (settings) closeSetup();
        if (searching) closeSearch();
        var path = (isBridgeCatalog(directory) ? bridgeRoot : root) + kind + '/search?q=' + encodeURIComponent(query);
        if (listRequest && directory === path) return;
        var title = 'Výsledky: ' + query;
        if (directory.indexOf('/search?') !== -1 && folders.length) folders[folders.length - 1].title = title;
        else rememberFolder(title);
        browse(path, 0);
    }

    el('find').onsubmit = function (e) {
        e.preventDefault();
        search(el('query').value);
    };

    function cancelBridgeProbe() {
        clearTimeout(probeDeadline);
        probeDeadline = 0;
        if (bridgeProbe) abortRequest(bridgeProbe);
        bridgeProbe = null;
    }

    function clearProbeStatus() {
        cancelBridgeProbe();
        put('setupStatus', '');
    }

    el('bridgeAddress').oninput = el('bridgeCode').oninput = clearProbeStatus;
    el('probeBridge').onclick = function () {
        cancelBridgeProbe();
        var base = tubeMedia.bridgeBase(el('bridgeAddress').value.trim(), el('bridgeCode').value.trim());
        if (!base) return put('setupStatus', 'Zkontroluj adresu a párovací klíč.');
        put('setupStatus', 'Kontroluji spojení s mostem…');
        var waitMs = 5000, active = xhr('GET', base + '/check', null, waitMs, done, 1024);
        bridgeProbe = active;
        probeDeadline = setTimeout(function () {
            if (bridgeProbe !== active) return;
            abortRequest(active);
            done(null, 0);
        }, waitMs + 500);

        function done(result, status) {
            if (bridgeProbe !== active) return;
            clearTimeout(probeDeadline);
            probeDeadline = 0;
            bridgeProbe = null;
            if (!settings) return;
            var message;
            if (!status) message = 'Most neodpovídá. Ověř adresu a domácí síť.';
            else if (status === 403 || status === 401) message = 'Most odmítl přístup. Ověř IP televizoru a párovací klíč.';
            else if (status === 404) message = 'Kontrola není dostupná. Ověř adresu nebo aktualizuj most ZMRD-TV.';
            else if (status === 200 && result && result.tubeBridge === 1) {
                if (result.upstream === 'ready') message = 'Most i účet TubeHaus odpovídají.';
                else if (result.upstream === 'account') message = 'Most odpovídá. TubeHaus nepotvrdil účet z konfigurace mostu.';
                else message = 'Most odpovídá, ale server TubeHaus je nedostupný.';
            } else message = 'Most nevrátil výsledek kontroly.';
            put('setupStatus', message);
        }
    };

    function closeSetup() {
        cancelBridgeProbe();
        settings = false;
        show('setup', false);
        show('browser', !playing);
        if (!playing) updateBrowsePreview(rowAt(pointer));
        startCastPoll();
    }

    el('apply').onclick = function () {
        var next = {address: el('bridgeAddress').value.trim(), code: el('bridgeCode').value.trim()};
        if (!tubeMedia.bridgeBase(next.address, next.code)) return put('setupStatus', 'Zkontroluj adresu a párovací klíč.');
        try { localStorage.setItem('tubeBridge', JSON.stringify(next)); }
        catch (e) { return put('setupStatus', 'Nastavení nelze uložit.'); }
        var resetBridgeCatalog = false, bridgeChanged = cfg.address !== next.address || cfg.code !== next.code;
        if (bridgeChanged) {
            cancelTitleLookup();
            titleCache = Object.create(null); titleRetries = Object.create(null); titleOrder = []; titleRetryOrder = []; titleDisabled = false;
            neighborPage = null;
            resetBridgeCatalog = isBridgeCatalog(directory);
            Object.keys(modeViews).forEach(function (mode) {
                var view = modeViews[mode];
                if (isBridgeCatalog(view.path) || view.folders.some(function (parent) { return isBridgeCatalog(parent.path); }))
                    delete modeViews[mode];
            });
            stopCastPoll();
            endCast(false);
            streamCache = [];
        }
        cfg = next;
        el('bridgeCode').value = '';
        closeSetup();
        if (resetBridgeCatalog) {
            folders = [];
            browse(root + kind, 0);
        }
        if (pending) {
            var cmd = pending;
            pending = null;
            playCommand(cmd);
        } else if (bridgeChanged && !resetBridgeCatalog && rowsAt === null && !listRequest) {
            browse(directory, requestedPointer);
        }
    };

    function removeAvScript(script) {
        if (!script || avScript !== script) return;
        avScript = null;
        script.onerror = null;
        if (script.parentNode) script.parentNode.removeChild(script);
    }

    function loadAvScript() {
        if (avScript) return;
        var script = d.createElement('script');
        script.async = true;
        script.src = '$WEBAPIS/webapis/webapis.js';
        script.onerror = function () { removeAvScript(script); };
        avScript = script;
        try { d.head.appendChild(script); }
        catch (e) { script.onerror(); }
    }

    function stopBufferWatch() {
        clearTimeout(bufferTimer);
        bufferTimer = 0;
    }

    function isBufferingUnpaused() {
        return bufferRecovery && ready && !paused && activeSeek === null && seekTarget === null;
    }

    function playbackClock() {
        return w.performance && typeof w.performance.now === 'function' ? w.performance.now() : Date.now();
    }

    function stopClockWatch() {
        clearTimeout(clockTimer);
        clockTimer = 0;
    }

    function watchClock(advanced) {
        if (!clockRecovery || !ready || paused || bufferRecovery || activeSeek !== null || seekTarget !== null)
            return stopClockWatch();
        if (advanced || !clockTimer) clockAdvancedAt = playbackClock();
        if (!clockTimer) clockTimer = setTimeout(checkClock, CLOCK_STALL_MS);

        function checkClock() {
            clockTimer = 0;
            if (!clockRecovery || !ready || paused || bufferRecovery || activeSeek !== null || seekTarget !== null) return;
            var now = playbackClock(), elapsed = now - clockAdvancedAt;
            if (elapsed >= 0 && elapsed < CLOCK_STALL_MS) {
                clockTimer = setTimeout(checkClock, CLOCK_STALL_MS - elapsed);
                return;
            }
            // Some TV engines stop notifying while their native clock carries on.
            var measured = nativePosition();
            if (elapsed < 0 || measured === null || measured > confirmedPosition) {
                if (measured !== null && measured > confirmedPosition) reportedPosition = confirmedPosition = measured;
                watchClock(true);
                return;
            }
            clockRecovery();
        }
    }

    function watchBuffering() {
        watchClock(false);
        if (!isBufferingUnpaused()) return stopBufferWatch();
        if (!bufferTimer) bufferTimer = setTimeout(function () {
            bufferTimer = 0;
            if (isBufferingUnpaused()) bufferRecovery();
        }, BUFFER_STALL_MS);
    }

    function clearPlayer() {
        cancelTitleLookup();
        serial++;
        suspendBrowseArtwork();
        cancelPlaybackPrefetch();
        stopBufferWatch();
        stopClockWatch();
        bufferRecovery = clockRecovery = null;
        blockPending = false;
        blockTarget = -1;
        blockRequested = -1;
        blockSeek = 0;
        clearTimeout(timeout);
        clearTimeout(prepareLimit);
        clearTimeout(streamLookupTimer);
        streamLookupTimer = 0;
        clearTimeout(hudTimer);
        clearTimeout(seekTimer);
        clearTimeout(seekLimit);
        clearTimeout(avWait);
        seekTimer = 0;
        seekTarget = activeSeek = null;
        seekClockHold = null;
        if (request) {
            request.onload = request.onerror = request.ontimeout = null;
            try { request.abort(); } catch (e) {}
            request = null;
        }
        if (av && source) {
            try { av.stop(); } catch (e) {}
            try { av.close(); } catch (e) {}
        }
        ready = false;
        confirmedPosition = null;
        reportedPosition = null;
        source = null;
        if (avObject) avObject.style.display = 'none';
        show('stage', false);
        show('hud', false);
    }

    function stop(message, ended, skipCatalog) {
        endCast(ended === true);
        clearPlayer();
        cancelArtwork('cover');
        playing = false;
        paintTheme(kind);
        paused = false;
        position = -1;
        show('browser', !settings);
        if (!settings && !leaving) {
            if (listMetadataDirty) {
                listMetadataDirty = false;
                paintedRows = null;
                draw();
            } else updateBrowsePreview(rowAt(pointer));
        }
        put('status', message || browserStatus);
        remote.pushState();
        // Leave a failed launch visible. OK or a mode change can load the catalog on demand.
        if (!message && !skipCatalog) resumeCatalog();
    }

    function nativePosition() {
        if (!ready || !av) return null;
        try {
            var ms = av.getCurrentTime();
            return typeof ms === 'number' && isFinite(ms) && ms >= 0 ? offset + ms / 1000 : null;
        } catch (e) { return null; }
    }

    function waitingForSeekClock(position, notification) {
        if (!seekClockHold) return false;
        var elapsed = playbackClock() - seekClockHold.at;
        if (elapsed < 0 || elapsed >= SEEK_CLOCK_GRACE_MS) {
            seekClockHold = null;
            return false;
        }
        if (position !== null && Math.abs(position - seekClockHold.target) <= 2) {
            // The callback can advance before getCurrentTime() catches up.
            if (notification) seekClockHold.observed = position;
            else seekClockHold = null;
            return false;
        }
        return true;
    }

    function currentTime() {
        if (!ready) return offset;
        var position = nativePosition(), afterSeek = seekClockHold;
        if (waitingForSeekClock(position)) return afterSeek.observed === null ? afterSeek.target : afterSeek.observed;
        if (position !== null) {
            reportedPosition = position;
            if (afterSeek) confirmedPosition = position;
        }
        return reportedPosition === null ? offset : reportedPosition;
    }

    function clock(sec) {
        sec = Math.floor(sec || 0);
        var minutes = Math.floor(sec / 60), seconds = ('0' + (sec % 60)).slice(-2);
        if (minutes < 60) return minutes + ':' + seconds;
        return Math.floor(minutes / 60) + ':' + ('0' + (minutes % 60)).slice(-2) + ':' + seconds;
    }

    function paintPlayer() {
        var row = queue[position];
        if (!row || !playing) return;
        var mode = playbackKind === 'music' ? 'Hudba' : 'Videoklip';
        var status = blockPending ? 'Načítám další část fronty' :
            !ready ? loadingStatus : (seekTarget !== null || activeSeek !== null) ? 'Posun' :
            paused ? 'Pozastaveno' : bufferRecovery ? 'Načítám další data' : 'Přehrává se';
        put('hudStatus', mode + ' · ' + status);
        var repeatLabel = queueRepeat === 'one' ? 'jedna položka' : queueRepeat === 'all' ? 'celá fronta' : 'vypnuto';
        put('hudQueueModes', castPlaying ? '' : (canShuffle() ?
            '[ ZELENÉ ] Pořadí: ' + (shuffleOrder ? 'náhodné' : 'podle seznamu') + '　 ' : '') +
            '[ ŽLUTÉ ] Opakování: ' + repeatLabel);
        show('hudQueueModes', !castPlaying);
        put('hudPosition', queueSize > 1 ? (blockPending ? blockTarget + 1 : queueStart + position + 1) + ' / ' + queueSize : '');
        put('now', row.title);
        var time = requestedTime(), length = blockPending ? 0 : duration;
        put('time', clock(time) + (length ? ' / ' + clock(length) : ''));
        var progress = el('progress'), percent = length ? Math.min(100, Math.floor(time * 100 / length)) : 0;
        if (progress.value !== percent) progress.value = percent;
    }

    function setLoadingStatus(status) {
        if (loadingStatus === status) return;
        loadingStatus = status;
        paintPlayer();
    }

    function reveal() {
        show('hud', true);
        paintPlayer();
        clearTimeout(hudTimer);
        if (playbackKind === 'video' && ready && !paused && !bufferRecovery) hudTimer = setTimeout(function () { show('hud', false); }, 5000);
    }

    function setPaused(value) {
        wantPause = value;
        if (!ready || !av) {
            if (playing) remote.pushState();
            return;
        }
        try {
            if (wantPause !== paused) {
                if (wantPause) av.pause();
                else av.play();
                paused = wantPause;
            }
        } catch (e) {
            // Toggle again from the applied state if AVPlay rejected the command.
            wantPause = paused;
        }
        watchBuffering();
        reveal();
        remote.pushState();
        reportCast(false);
    }

    function tubeThumbnail(id) {
        return 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg';
    }

    function cancelArtwork(name, keep) {
        var slot = el(name);
        if (slot && slot.artworkCancel && slot.artworkId !== keep) slot.artworkCancel();
    }

    function paintArtwork(name, id) {
        var slot = el(name), key = typeof id === 'string' && idPattern.test(id) ? id : '';
        var failedAge = slot.artworkFailedAt == null ? null : Date.now() - slot.artworkFailedAt;
        if (slot.artworkId === key && (failedAge === null || (failedAge >= 0 && failedAge < 30000))) return;
        if (slot.artworkCancel) slot.artworkCancel();
        slot.artworkId = key;
        slot.artworkFailedAt = null;
        slot.artworkCancel = null;
        slot.innerHTML = '';
        if (!key) return;
        var image = d.createElement('img'), active = true, deadline;
        image.alt = '';
        image.style.display = 'none';
        function finish(clearSource) {
            active = false;
            clearTimeout(deadline);
            slot.artworkCancel = null;
            image.onload = image.onerror = null;
            if (clearSource) image.removeAttribute('src');
        }
        function fail() {
            if (!active || slot.artworkId !== key) return;
            finish(true);
            slot.artworkFailedAt = Date.now();
        }
        slot.artworkCancel = function () {
            if (!active) return;
            finish(true);
            slot.artworkId = null;
        };
        image.onload = function () {
            if (!active || slot.artworkId !== key) return;
            finish(false);
            image.style.display = 'block';
        };
        image.onerror = fail;
        slot.appendChild(image);
        deadline = setTimeout(fail, 7000);
        image.src = tubeThumbnail(key);
    }

    function streamLabel(value) {
        return typeof value === 'string' ? value.trim().slice(0, 200) : '';
    }

    function mediaDuration(value) {
        var seconds = Number(value);
        return isFinite(seconds) && seconds > 0 ? seconds : 0;
    }

    function forgetStream(id, streamKind) {
        streamCache = streamCache.filter(function (item) { return item.id !== id || item.kind !== streamKind; });
    }

    function findStream(id, streamKind) {
        var now = Date.now(), found = null;
        streamCache = streamCache.filter(function (item) { return now >= item.at && now - item.at < STREAM_CACHE_MS; });
        for (var i = 0; i < streamCache.length; i++) {
            if (streamCache[i].id === id && streamCache[i].kind === streamKind) {
                found = streamCache.splice(i, 1)[0];
                streamCache.unshift(found);
                break;
            }
        }
        return found;
    }

    function rememberStream(item) {
        forgetStream(item.id, item.kind);
        streamCache.unshift(item);
        if (streamCache.length > STREAM_CACHE_LIMIT) streamCache.pop();
    }

    function joinedStream(format) {
        while (format && !format.joined) format = format.fallback;
        return format;
    }

    function streamInfoUrl(base, id) {
        return base + '/api/v1/videos/' + id + '?local=true&fast=1';
    }

    function streamEntry(info, status, row, mode) {
        var format = status === 200 && info ? tubeMedia.selectFormat(info, mode) : null;
        if (!format) return null;
        return {id: row.id, kind: mode, at: Date.now(), format: format,
            length: mediaDuration(info.lengthSeconds),
            title: streamLabel(info.title), artist: streamLabel(info.author)};
    }

    function begin(index, start, pause, refreshStream, retryCount, preferJoined, retryFormat, fallbackWasCached) {
        cancelEpgRecovery();
        var row = queue[index], base = tubeMedia.bridgeBase(cfg.address, cfg.code), streamKind = playbackKind;
        var entry = row && !refreshStream ? findStream(row.id, streamKind) : null;
        var preloaded = row && base && !entry && !refreshStream && !preferJoined ?
            takeStreamPrefetch(row.id, streamKind, base) : null;
        clearPlayer();
        if (!row || !idPattern.test(row.id) || !base) return stop('Přehrávání vyžaduje spárovaný most a platnou položku.');
        var token = serial, retry = retryCount || 0, healthySince = null, readyAt = null;
        var avChecks = 0;
        var openingFormat = entry && (retryFormat || (preferJoined ? joinedStream(entry.format) : entry.format));
        if (entry && !openingFormat) entry = null;
        var cached = retryFormat ? !!fallbackWasCached : !!entry;
        position = index;
        duration = mediaDuration(row.duration);
        offset = start;
        playing = true;
        paintTheme(playbackKind);
        paused = false;
        wantPause = pause;
        loadingStatus = 'Načítám stream';
        show('browser', false);
        show('stage', true);
        if (entry) applyMetadata(entry);
        else {
            put('title', row.title);
            put('artist', row.artist);
        }
        paintArtwork('cover', row.id);
        reveal();
        remote.pushState();
        reportCast(false, true);
        function applyMetadata(meta) {
            var changed = !!meta.length && meta.length !== duration;
            if (meta.length) duration = meta.length;
            if (kind === streamKind) rows.forEach(function (item) {
                var media = mediaParts(item), label = item && streamLabel(item.label || item.title);
                if (!media || media[2] !== streamKind || media[3] !== row.id) return;
                if ((!label || label === row.id || label === 'TubeHaus') && meta.title && meta.title !== row.id) {
                    item.label = meta.title;
                    listMetadataDirty = true;
                }
                var hasListArtist = Array.isArray(item.artist) ? item.artist.some(function (value) { return !!streamLabel(value); }) :
                    !!streamLabel(item.artist);
                if (!hasListArtist && meta.artist) {
                    item.artist = [meta.artist];
                    listMetadataDirty = true;
                }
            });
            if (castPlaying) {
                changed = changed || !!(meta.title && row.title !== meta.title || meta.artist && row.artist !== meta.artist);
                row.title = meta.title || row.title;
                row.artist = meta.artist || row.artist;
                row.castTitleKnown = row.castTitleKnown || !!meta.title;
            } else {
                var title = streamLabel(row.title);
                if ((!title || title === row.id || title === 'TubeHaus') && meta.title && meta.title !== row.id && row.title !== meta.title) {
                    row.title = meta.title;
                    changed = true;
                }
                var hasArtist = Array.isArray(row.artist) ? row.artist.some(function (value) { return !!streamLabel(value); }) :
                    !!streamLabel(row.artist);
                if (!hasArtist && meta.artist) {
                    row.artist = meta.artist;
                    changed = true;
                }
            }
            // Repeated queue occurrences keep their position and any explicit labels.
            queue.forEach(function (item) {
                if (item.id !== row.id) return;
                if (meta.length && mediaDuration(item.duration) !== meta.length) {
                    item.duration = meta.length;
                    changed = true;
                }
                if (item === row) return;
                var label = streamLabel(item.title), artist = item.artist;
                if ((!label || label === row.id || label === 'TubeHaus') && meta.title && meta.title !== row.id) {
                    item.title = meta.title;
                    if (castPlaying) item.castTitleKnown = true;
                    changed = true;
                }
                var hasArtist = Array.isArray(artist) ? artist.some(function (value) { return !!streamLabel(value); }) :
                    !!streamLabel(artist);
                if (!hasArtist && meta.artist) {
                    item.artist = meta.artist;
                    changed = true;
                }
            });
            if (changed) reportedQueue = null;
            put('title', row.title);
            put('artist', row.artist);
            return changed;
        }
        function fail(status, message) {
            if (token !== serial) return;
            forgetStream(row.id, streamKind);
            var denied = status === 401 || status === 403;
            if (cached && !ready && !denied) return begin(index, offset, wantPause, true, retry, preferJoined);
            var seekPosition = seekTarget !== null || activeSeek !== null || seekClockHold;
            if (!denied && ready && (confirmedPosition !== null || seekPosition) && !retry) {
                var resume = Math.max(0, Math.floor(seekPosition ? requestedTime() : confirmedPosition));
                if (duration) resume = Math.min(resume, Math.max(0, duration - 1));
                clearPlayer();
                offset = resume;
                loadingStatus = 'Obnovuji přehrávání';
                var retryToken = serial;
                show('stage', true);
                reveal();
                remote.pushState();
                reportCast(false, true);
                timeout = setTimeout(function () {
                    if (retryToken === serial && playing) begin(index, requestedTime(), wantPause, true, 1, preferJoined);
                }, 1000);
                return;
            }
            stop(denied ? 'Most TV odmítl spojení. Zkontroluj IP televizoru a párovací klíč.' :
                message || 'Stream není dostupný nebo nemá podporovaný formát.');
        }
        timeout = setTimeout(fail, 45000);
        function openStream(format, length, backup) {
            if (token !== serial) return;
            // Keep the Samsung library out of the catalog until a stream is ready to open.
            if (!av) {
                try { var api = w.webapis; av = api && api.avplay; } catch (e) {}
                if (!av) {
                    if (!avChecks) loadAvScript();
                    if (!avScript) return stop('Samsung AVPlay není dostupný: knihovna se nenačetla. [ ZPĚT / 0 ] NÁVRAT');
                    if (++avChecks >= 16) {
                        // Some TVs never signal a script error or expose AVPlay. Let the next Play retry.
                        removeAvScript(avScript);
                        return stop('Samsung AVPlay není dostupný: knihovna neodpověděla. [ ZPĚT / 0 ] NÁVRAT');
                    }
                    setLoadingStatus('Čekám na přehrávač TV');
                    avWait = setTimeout(function () { openStream(format, length, backup); }, 250);
                    return;
                }
            }
            source = format;
            setLoadingStatus(backup ? 'Zkouším jiný formát' : 'Připravuji přehrávač TV');
            function currentFormat() { return token === serial && source === format; }
            function handleFormatFailure() {
                if (!currentFormat()) return;
                clearTimeout(prepareLimit);
                var elapsed = readyAt === null ? -1 : playbackClock() - readyAt;
                if (ready && confirmedPosition === null && format.fallback && elapsed >= 0 && elapsed < 10000) {
                    // AVPlay can accept a format and reject it immediately after play().
                    // Keep the requested position and pause while invalidating old callbacks.
                    // The native clock can still belong to the previous item before progress.
                    var requested = seekTarget !== null ? seekTarget : activeSeek !== null ? activeSeek :
                        seekClockHold ? seekClockHold.target : format.joined ? offset : start;
                    var resume = Math.max(0, Math.floor(requested));
                    if (entry && !preferJoined) entry.format = format.fallback;
                    return begin(index, resume, wantPause, false, retry, preferJoined, format.fallback, cached);
                }
                if (ready || !format.fallback) return fail();
                source = null;
                try { av.stop(); } catch (e) {}
                try { av.close(); } catch (e) {}
                if (entry && !preferJoined) entry.format = format.fallback;
                openStream(format.fallback, length, true);
            }
            function streamFailed() {
                // Never close or reopen the native player inside its own callback.
                setTimeout(handleFormatFailure, 0);
            }
            function applyOpeningSeek() {
                if (seekTarget !== null) {
                    offset = Math.floor(seekTarget);
                    seekTarget = null;
                    clearTimeout(seekTimer);
                    seekTimer = 0;
                }
                if (duration) offset = Math.min(offset, Math.max(0, Math.floor(duration - 1)));
            }
            duration = length || duration;
            applyOpeningSeek();
            var openedAt = offset;
            function showBufferStatus() {
                // Leave AVPlay's callback before reading the native clock to paint the HUD.
                setTimeout(function () {
                    if (currentFormat() && ready) reveal();
                }, 0);
            }
            function bufferEnd() {
                if (!currentFormat() || !bufferRecovery) return;
                bufferRecovery = null;
                stopBufferWatch();
                watchClock(false);
                showBufferStatus();
            }
            try {
                if (!avObject) {
                    var object = d.createElement('object');
                    object.id = 'avplayer';
                    object.type = 'application/avplayer';
                    object.style.display = 'none';
                    el('avHost').appendChild(object);
                    avObject = object;
                }
                av.open(base + source.path + (source.joined ? '?start=' + offset : ''));
                if (playbackKind === 'video') {
                    av.setDisplayRect(0, 0, 1920, 1080);
                    avObject.style.display = 'block';
                }
                av.setListener({
                    onbufferingstart: function () {
                        if (!currentFormat() || !ready || bufferRecovery) return;
                        bufferRecovery = function () { fail(0, 'Stream přestal posílat data.'); };
                        watchBuffering();
                        showBufferStatus();
                    },
                    onbufferingcomplete: bufferEnd,
                    onstreamcompleted: function () {
                        if (!ready) return streamFailed();
                        setTimeout(function () {
                            if (!currentFormat()) return;
                            // EOF can race with a seek away from the end. Preserve the
                            // user's requested position instead of advancing the queue.
                            if (seekTarget !== null || activeSeek !== null)
                                return fail(0, 'Přehrávání se přerušilo během posunu.');
                            if (seekClockHold) {
                                currentTime();
                                if (seekClockHold && seekClockHold.observed === null)
                                    return fail(0, 'Přehrávání se přerušilo po posunu.');
                            }
                            // A closed socket can look like EOF to AVPlay. Require progress and
                            // a large gap to the expected end before treating it as a dropout.
                            if (duration && confirmedPosition !== null) {
                                var clockPosition = currentTime();
                                var confirmed = isFinite(clockPosition) ? Math.max(confirmedPosition, clockPosition) : confirmedPosition;
                                var endTolerance = Math.max(8, Math.min(20, duration / 10));
                                if (duration - confirmed > endTolerance) {
                                    confirmedPosition = confirmed;
                                    return fail(0, 'Přehrávání se přerušilo před koncem.');
                                }
                            }
                            step(1, true);
                        }, 0);
                    },
                    onerror: streamFailed,
                    oncurrentplaytime: function (ms) {
                        if (!currentFormat() || !ready || !(ms > 0) || !isFinite(ms)) return;
                        var current = offset + ms / 1000, now = Date.now();
                        // A late clock notification can still belong to the position before the seek.
                        if (waitingForSeekClock(current, true)) return;
                        if (bufferRecovery && (confirmedPosition === null || current > confirmedPosition)) bufferEnd();
                        if (healthySince === null || confirmedPosition === null || current < confirmedPosition) healthySince = now;
                        else if (current > confirmedPosition && retry && now - healthySince >= 60000) retry = 0;
                        var advanced = confirmedPosition !== null && current > confirmedPosition;
                        reportedPosition = confirmedPosition = current;
                        if (advanced) {
                            if (!clockRecovery) clockRecovery = function () {
                                if (currentFormat()) fail(0, 'Čas přehrávání se zastavil.');
                            };
                            watchClock(true);
                        }
                        schedulePlaybackPrefetch(token);
                    }
                });
                if (format.fallback) prepareLimit = setTimeout(function () {
                    if (!ready) handleFormatFailure();
                }, 15000);
                av.prepareAsync(function () {
                    // Leave the Samsung callback before calling play, pause or seek.
                    setTimeout(function () {
                        if (!currentFormat() || ready) return;
                        clearTimeout(prepareLimit);
                        // A seek can arrive between opening the stream and preparing AVPlay.
                        applyOpeningSeek();
                        if (format.joined && offset !== openedAt) return begin(index, offset, wantPause, false, retry, preferJoined);
                        try {
                            av.play();
                            var initialPosition = source.joined ? 0 : offset;
                            if (!source.joined) offset = 0;
                            clearTimeout(timeout);
                            ready = true;
                            readyAt = playbackClock();
                            // AVPlay seeks asynchronously. Keep the requested start visible and
                            // serialize later seeks until this first one completes or times out.
                            if (initialPosition) activeSeek = initialPosition;
                            show('stage', playbackKind === 'music');
                            setPaused(wantPause);
                            if (initialPosition) seek(initialPosition);
                        } catch (e) { streamFailed(); }
                    }, 0);
                }, streamFailed);
            } catch (e) { streamFailed(); }
        }
        if (entry) return openStream(openingFormat, entry.length);
        var lookupMs = 18000, lookup;
        function startLookup() {
            lookup = xhr('GET', streamInfoUrl(base, row.id), null, lookupMs,
                function (info, status) { completeLookup(info, status, false); });
            request = lookup;
            streamLookupTimer = setTimeout(function () {
                if (request === lookup && token === serial)
                    fail(0, 'Most TubeHaus neodpovídá. [ PLAY ] ZKUSIT ZNOVU');
            }, lookupMs + 1000);
        }
        function completeLookup(info, status, speculative) {
            if (token !== serial || request !== lookup) return;
            clearTimeout(streamLookupTimer);
            streamLookupTimer = 0;
            request = null;
            entry = streamEntry(info, status, row, streamKind);
            if (!entry && speculative) return startLookup();
            if (!entry && status === 200 && playbackKind === 'music' &&
                adjacentPosition(queueStart + position, 1, false) >= 0)
                return step(1, false, true);
            var format = entry && (preferJoined ? joinedStream(entry.format) : entry.format);
            if (!entry || !format) return fail(status, preferJoined ? 'Náhradní stream pro posun není dostupný.' : '');
            // A prefetched address may have expired; a rejected open gets one fresh lookup.
            cached = speculative;
            rememberStream(entry);
            var metadataChanged = applyMetadata(entry);
            if (metadataChanged || (castPlaying && row.castTitleKnown)) {
                paintPlayer();
                remote.pushState();
            }
            openStream(format, entry.length);
        }
        if (!preloaded) startLookup();
        else {
            lookup = request = preloaded.request;
            preloaded.promote = function (info, status) { completeLookup(info, status, true); };
            streamLookupTimer = setTimeout(function () {
                if (token !== serial || request !== lookup) return;
                abortRequest(lookup);
                completeLookup(null, 0, true);
            }, 8000);
        }
    }

    function bridgeBlockUrl(base, target) {
        return base + '/tv/queue?token=' + encodeURIComponent(queueId) + '&position=' + target;
    }

    function validBridgeBlock(next, status, target) {
        return status === 200 && bridgeQueueReply(next, playbackKind) && next.queueId === queueId &&
            next.queueSize === queueSize && next.continuation === true && next.queueStart + next.position === target;
    }

    function cancelPlaybackPrefetch() {
        clearTimeout(playbackPrefetchTimer);
        playbackPrefetchTimer = 0;
        [queuePrefetch, streamPrefetch].forEach(function (pending) {
            if (!pending) return;
            clearTimeout(pending.deadline);
            if (pending.request) abortRequest(pending.request);
        });
        queuePrefetch = streamPrefetch = null;
    }

    function preloadStreamInfo(row, token) {
        var mode = playbackKind, base = tubeMedia.bridgeBase(cfg.address, cfg.code);
        if (!base || !idPattern.test(row.id)) return;
        var pending = {id: row.id, kind: mode, base: base, request: null, deadline: 0};
        streamPrefetch = pending;
        if (findStream(row.id, mode)) return;
        pending.request = xhr('GET', streamInfoUrl(base, row.id), null, 7000, function (info, status) {
            clearTimeout(pending.deadline);
            pending.request = null;
            if (pending.promote) return pending.promote(info, status);
            if (token !== serial || streamPrefetch !== pending) return;
            var entry = streamEntry(info, status, row, mode);
            if (entry) rememberStream(entry);
        }, CATALOG_RESPONSE_LIMIT);
        pending.deadline = setTimeout(function () {
            if (streamPrefetch !== pending || !pending.request) return;
            abortRequest(pending.request);
            pending.request = null;
        }, 8000);
    }

    function takeStreamPrefetch(id, mode, base) {
        var pending = streamPrefetch;
        if (!pending || !pending.request || pending.id !== id || pending.kind !== mode || pending.base !== base) return null;
        clearTimeout(pending.deadline);
        streamPrefetch = null;
        return pending;
    }

    function schedulePlaybackPrefetch(token) {
        // Prepare at most one next item or bridge queue block without opening a second stream.
        if (!ready || paused || wantPause || shuffleOrder ||
            queueRepeat === 'one' || bufferRecovery || activeSeek !== null || seekTarget !== null || !duration ||
            confirmedPosition === null || duration - confirmedPosition > 12 || confirmedPosition > duration ||
            queuePrefetch || streamPrefetch || playbackPrefetchTimer) return;
        var target = adjacentPosition(queueStart + position, 1, queueRepeat === 'all');
        var row = target >= 0 && queue[target - queueStart];
        if (target < 0 || (row ? duration < 30 : !queueBridge || !queueId)) return;
        playbackPrefetchTimer = setTimeout(function () {
            playbackPrefetchTimer = 0;
            if (token !== serial || !ready || paused || wantPause || bufferRecovery || shuffleOrder ||
                queueRepeat === 'one' || activeSeek !== null || seekTarget !== null ||
                adjacentPosition(queueStart + position, 1, queueRepeat === 'all') !== target) return;
            if (row) return preloadStreamInfo(row, token);
            var pending = {target: target, id: queueId, base: queueBridge, deadline: 0, request: null, next: null};
            queuePrefetch = pending;
            pending.request = xhr('GET', bridgeBlockUrl(queueBridge, target), null, 7000, function (next, status) {
                clearTimeout(pending.deadline);
                pending.request = null;
                if (pending.promote) return pending.promote(next, status);
                if (queuePrefetch !== pending || token !== serial) return;
                if (validBridgeBlock(next, status, target)) {
                    pending.next = next;
                    pending.at = Date.now();
                }
            }, CATALOG_RESPONSE_LIMIT);
            pending.deadline = setTimeout(function () {
                if (queuePrefetch !== pending || !pending.request) return;
                abortRequest(pending.request);
                pending.request = null;
            }, 8000);
        }, 0);
    }

    function takeQueuePrefetch(target) {
        var pending = queuePrefetch, age = pending && pending.next ? Date.now() - pending.at : -1;
        if (!pending || pending.id !== queueId || pending.base !== queueBridge || !queueBlockSize ||
            Math.floor(target / queueBlockSize) !== Math.floor(pending.target / queueBlockSize) ||
            (!pending.request && (age < 0 || age >= 30000))) return null;
        clearTimeout(pending.deadline);
        queuePrefetch = null;
        return pending;
    }

    function loadQueueBlock(target) {
        if (!queueId || typeof target !== 'number' || !isFinite(target) || Math.floor(target) !== target ||
            target < 0 || target >= queueSize) return;
        if (blockPending && request && (target === blockRequested || (queueBlockSize &&
            Math.floor(target / queueBlockSize) === Math.floor(blockRequested / queueBlockSize)))) {
            if (target === blockTarget) return;
            blockTarget = target;
            blockSeek = 0;
            remote.pushState();
            return reveal();
        }
        var pendingSeek = blockPending && target === blockTarget ? blockSeek : 0;
        var preloaded = takeQueuePrefetch(target);
        clearPlayer();
        blockPending = true;
        blockRequested = blockTarget = target;
        blockSeek = pendingSeek;
        var token = serial;
        remote.pushState();
        reveal();
        var base = queueBridge;
        function bridgeRequest(url, done) {
            request = xhr('GET', url, null, 8000, done, CATALOG_RESPONSE_LIMIT);
            retryDeadline(done, 9000);
        }
        function retryDeadline(done, ms) {
            timeout = setTimeout(function () {
                if (token !== serial) return;
                abortRequest(request);
                done(null, 0);
            }, ms);
        }
        function fetchFromBridge(at) {
            var paired = tubeMedia.bridgeBase(cfg.address, cfg.code);
            if (!queueOrigin || !queueOrder || !paired) return false;
            blockRequested = at;
            var url = paired + '/tv/queue/resume?view=' + encodeURIComponent(queueOrigin) +
                '&position=' + at + '&order=' + queueOrder;
            bridgeRequest(url, function (next, status) {
                if (token !== serial) return;
                request = null;
                clearTimeout(timeout);
                if (status === 200 && bridgeQueueReply(next, playbackKind) && next.queueId &&
                    next.continuation === false && next.queueSize === queueSize && next.queueStart + next.position === at) {
                    var desired = blockTarget, index = desired - next.queueStart;
                    if (next.items[index]) {
                        next.position = index;
                        next.continuation = true;
                        if (playCommand(next, false, wantPause, false, paired, blockSeek)) return;
                    } else {
                        // A newer jump crossed a bridge block while the verified snapshot was opening.
                        queueBridge = paired;
                        queueId = next.queueId;
                        queueBlockSize = next.queueBlockSize;
                        return loadQueueBlock(desired);
                    }
                }
                stop(status === 409 ? 'Playlist se změnil. Otevři ho znovu.' :
                    'Další část fronty z mostu TubeHaus nelze načíst.');
            });
            return true;
        }
        function complete(next, status, error) {
            if (token !== serial) return;
            request = null;
            clearTimeout(timeout);
            if ((!base || validBridgeBlock(next, status, target)) &&
                next && next.continuation === true && next.queueId === queueId &&
                next.queueStart + next.position === target && Array.isArray(next.items) && next.items[next.position]) {
                var index = blockTarget - next.queueStart;
                if (next.items[index]) {
                    next.position = index;
                    if (playCommand(next, false, wantPause, false, null, blockSeek)) return;
                }
            }
            var expired = base ? status === 410 :
                status === 200 && error && error.code === -32602 && error.data && error.data.reason === 'queue_expired';
            if ((expired || (!base && lostCatalogConnection(status))) && fetchFromBridge(blockTarget)) return;
            if (blockTarget !== target) return loadQueueBlock(blockTarget);
            stop(expired ? 'Platnost fronty vypršela. Vyber položku znovu.' : 'Další část fronty nelze načíst.');
        }
        if (base) {
            var usePreloaded = function (next, status) {
                if (token !== serial) return;
                if (validBridgeBlock(next, status, preloaded.target) && next.items[target - next.queueStart]) {
                    next.position = target - next.queueStart;
                    return complete(next, status);
                }
                clearTimeout(timeout);
                if (status === 410) return complete(null, status);
                // A speculative read cannot replace the normal attempt if the network briefly failed.
                bridgeRequest(bridgeBlockUrl(base, target), complete);
            };
            if (!preloaded) bridgeRequest(bridgeBlockUrl(base, target), complete);
            else if (preloaded.next) usePreloaded(preloaded.next, 200);
            else {
                preloaded.promote = usePreloaded;
                request = preloaded.request;
                retryDeadline(usePreloaded, 8000);
            }
        } else {
            request = rpc('TubeHaus.GetQueueBlock', {queueId: queueId, position: target}, complete);
            retryDeadline(complete, 15500);
        }
    }

    function canShuffle() {
        return playing && !castPlaying && queueSize > 1 && queueSize <= 10000 && Math.floor(queueSize) === queueSize;
    }

    function setRepeat(mode) {
        if (!playing || castPlaying) return;
        if (mode === 'cycle') mode = queueRepeat === 'off' ? 'all' : queueRepeat === 'all' ? 'one' : 'off';
        if (mode !== 'off' && mode !== 'all' && mode !== 'one') return;
        queueRepeat = mode;
        remote.pushState();
        reveal();
    }

    function setShuffle(enable) {
        if (!canShuffle()) return;
        if (enable === 'toggle') enable = !shuffleOrder;
        if (typeof enable !== 'boolean' || enable === !!shuffleOrder) return;
        if (enable) {
            var current = blockPending ? blockTarget : queueStart + position;
            shuffleOrder = [current];
            for (var i = 0; i < queueSize; i++) if (i !== current) shuffleOrder.push(i);
            for (var j = shuffleOrder.length - 1; j > 1; j--) {
                var k = 1 + Math.floor(Math.random() * j), swap = shuffleOrder[j];
                shuffleOrder[j] = shuffleOrder[k];
                shuffleOrder[k] = swap;
            }
        } else shuffleOrder = null;
        remote.pushState();
        reveal();
    }

    function adjacentPosition(current, delta, wrap) {
        var index = shuffleOrder ? shuffleOrder.indexOf(current) : current;
        if (index < 0 || (delta !== 1 && delta !== -1)) return -1;
        var target = index + delta;
        if (wrap && queueSize) {
            if (target >= queueSize) target = 0;
            else if (target < 0) target = queueSize - 1;
        }
        if (target < 0 || target >= queueSize) return -1;
        return shuffleOrder ? shuffleOrder[target] : target;
    }

    function step(delta, end, noWrap) {
        var wrap = !noWrap && !castPlaying && queueRepeat === 'all';
        if (blockPending) {
            if (end || (delta !== 1 && delta !== -1)) return;
            var pendingTarget = adjacentPosition(blockTarget, delta, wrap);
            if (pendingTarget < 0) return;
            var pendingIndex = pendingTarget - queueStart;
            if (queue[pendingIndex]) return begin(pendingIndex, 0, wantPause);
            blockTarget = pendingTarget;
            blockSeek = 0;
            remote.pushState();
            return reveal();
        }
        if (end && !castPlaying && queueRepeat === 'one') return begin(position, 0, false);
        var target = adjacentPosition(queueStart + position, delta, wrap);
        var newPosition = target - queueStart;
        if (target >= 0 && queue[newPosition]) return begin(newPosition, 0, end ? false : wantPause);
        if (queueId && target >= 0) {
            if (end) wantPause = false;
            return loadQueueBlock(target);
        }
        if (end) stop('Konec seznamu.', true);
    }

    function seek(seconds) {
        if (!playing || blockPending) return;
        var target = Math.max(0, Math.floor(seconds || 0));
        if (duration) target = Math.min(target, Math.max(0, duration - 1));
        if (!ready && (!source || !source.joined)) {
            // Stream resolution or AVPlay preparation can finish using the new position.
            offset = target;
            remote.pushState();
            reportCast(false, true);
            return;
        }
        if (ready && source && !source.joined) {
            var token = serial, finished = false;
            activeSeek = target;
            var done = function (applied, rejected) {
                if (finished || token !== serial) return;
                finished = true;
                clearTimeout(seekLimit);
                activeSeek = null;
                if (rejected && joinedStream(source)) {
                    // Let the bridge apply the seek when AVPlay rejects it on the direct MP4.
                    if (seekTarget === null) seekTarget = target;
                    clearTimeout(seekTimer);
                    seekTimer = setTimeout(function () {
                        if (token === serial) begin(position, Math.floor(seekTarget), wantPause, false, 0, true);
                    }, 0);
                    return;
                }
                if (applied) {
                    // Keep the accepted target until the clock catches up, including for recovery.
                    seekClockHold = {target: target, at: playbackClock(), observed: null};
                    currentTime();
                }
                if (seekTarget !== null && !seekTimer) {
                    // A second seek must not call into AVPlay from its native callback.
                    seekTimer = setTimeout(function () {
                        if (token !== serial) return;
                        seekTimer = 0;
                        commitSeek();
                    }, 0);
                    return;
                }
                watchBuffering();
                reveal();
                remote.pushState();
                reportCast(false);
            };
            var rejected = function () { done(false, true); };
            seekLimit = setTimeout(function () { done(false); }, 7500);
            try { av.seekTo(target * 1000, function () { done(true); }, rejected); }
            catch (e) { rejected(); }
        } else begin(position, target, wantPause, false, 0, playbackKind === 'video' && source && source.joined);
    }

    function requestedTime() {
        return blockPending ? blockSeek : seekTarget !== null ? seekTarget : activeSeek !== null ? activeSeek : currentTime();
    }

    function commitSeek() {
        if (activeSeek !== null || seekTarget === null) return;
        var target = seekTarget;
        seekTarget = null;
        seek(target);
    }

    function seekNumber(value) {
        if ((typeof value !== 'number' && typeof value !== 'string') ||
            (typeof value === 'string' && !value.trim())) return null;
        var numeric = Number(value);
        return isFinite(numeric) ? numeric : null;
    }

    function queueSeek(value, relative) {
        if (!playing) return;
        var delta = seekNumber(value);
        if (delta === null) return;
        if (blockPending) {
            var next = (relative ? blockSeek : 0) + delta;
            if (!isFinite(next)) return;
            blockSeek = Math.floor(Math.min(604799, Math.max(0, next)));
            remote.pushState();
            return reveal();
        }
        var target = (relative ? requestedTime() : 0) + delta;
        if (!isFinite(target)) return;
        seekTarget = Math.max(0, target);
        if (duration) seekTarget = Math.min(seekTarget, Math.max(0, duration - 1));
        watchBuffering();
        clearTimeout(seekTimer);
        seekTimer = setTimeout(function () {
            seekTimer = 0;
            commitSeek();
        }, 250);
        remote.pushState();
        reportCast(false, true);
        reveal();
    }

    function playCommand(cmd, fromCast, keepPaused, stopImmediately, bridge, initialStart) {
        if (!Array.isArray(cmd.items) || cmd.items.length > 500 || !cmd.items[cmd.position] ||
            !cmd.items.every(function (row) { return row && idPattern.test(row.id); }) ||
            (cmd.kind !== 'music' && cmd.kind !== 'video')) return;
        if (cmd.continuation && (!playing || (cmd.queueId !== queueId && !bridge))) return;
        cancelTitleLookup();
        closeDetail();
        if (fromCast === true) { cancelLocalOpen(); markLocalIntent(); }
        if (cmd.continuation && typeof keepPaused !== 'boolean') keepPaused = wantPause;
        if (searching) closeSearch();
        if (!tubeMedia.bridgeBase(cfg.address, cfg.code)) {
            pending = cmd;
            if (!settings) openSetup();
            return;
        }
        if (settings) closeSetup();
        if (fromCast !== true) endCast(false);
        if (!fromCast && cmd.kind !== kind) switchKind(cmd.kind);
        playbackKind = cmd.kind;
        if (!cmd.continuation) {
            queueGeneration++;
            queueRepeat = 'off';
            shuffleOrder = null;
            queueBridge = bridge || '';
            var playlistPrefix = (bridge ? bridgeRoot : root) + cmd.kind + '/playlist/';
            var origin = typeof cmd.queueOrigin === 'string' && cmd.queueOrigin.indexOf(playlistPrefix) === 0 &&
                /^[A-Za-z0-9_-]{1,128}$/.test(cmd.queueOrigin.slice(playlistPrefix.length)) ?
                (bridge ? cmd.queueOrigin : bridgeCatalogPath(cmd.queueOrigin)) : '';
            queueOrder = origin && typeof cmd.queueOrder === 'string' && /^[0-9a-f]{64}$/.test(cmd.queueOrder) ? cmd.queueOrder : '';
            queueOrigin = queueOrder ? origin : '';
            queueBlockSize = 0;
        }
        if (bridge) queueBridge = bridge;
        queue = cmd.items;
        queueId = typeof cmd.queueId === 'string' ? cmd.queueId : '';
        queueStart = queueId && typeof cmd.queueStart === 'number' ? cmd.queueStart : 0;
        queueSize = queueId && typeof cmd.queueSize === 'number' ? cmd.queueSize : queue.length;
        if (queueId && typeof cmd.queueBlockSize === 'number' && cmd.queueBlockSize >= 1 &&
            cmd.queueBlockSize <= 500 && Math.floor(cmd.queueBlockSize) === cmd.queueBlockSize) queueBlockSize = cmd.queueBlockSize;
        castPlaying = fromCast === true;
        if (stopImmediately) {
            stop('');
            return true;
        }
        var shareStart = !cmd.continuation && typeof cmd.shareStart === 'number' &&
            cmd.shareStart >= 0 && cmd.shareStart < 604800 ? Math.floor(cmd.shareStart) : 0;
        begin(cmd.position, castPlaying ? cmd.start : initialStart || shareStart, castPlaying ? cmd.paused : !!keepPaused);
        return true;
    }

    function leave(page, cmd) {
        if (leaving) return;
        leaving = true;
        cancelBridgeProbe();
        clearTimeout(intentDeadline);
        intentDeadline = 0;
        if (intentRequest) abortRequest(intentRequest);
        intentRequest = null;
        cancelRemoteVerification();
        closeDetail();
        cancelLocalOpen();
        stopCastPoll();
        endCast(false);
        generation++;
        cancelBrowse();
        remote.stopRemote();
        clearPlayer();
        cancelArtwork('cover');
        var dest = page === 'play' ? 'play.html' : 'index.html';
        if (cmd && (cmd.action === 'tune' || cmd.action === 'search' || cmd.action === 'play_url')) {
            var key = cmd.action === 'tune' ? 'remoteTune' : 'remoteLaunch';
            try { localStorage.setItem(key, JSON.stringify(cmd)); }
            catch (e) {}
            dest += '#remote=1';
        }
        location.replace(dest);
    }

    function sendCastState(base, state, retried) {
        if (!base) return;
        var report = castReports[base];
        if (report) {
            if (!report.retryTimer) {
                report.pending = state;
                return;
            }
            clearTimeout(report.retryTimer);
        }
        var timeoutMs = 8000, completed = false;
        report = castReports[base] = {pending: null, retryTimer: 0};
        var active = xhr('POST', base + '/cast/state', state, timeoutMs, completeReport);
        // Older WebKit can keep an XHR open without invoking its timeout handler.
        var deadline = setTimeout(function () {
            if (castReports[base] !== report) return;
            abortRequest(active);
            completeReport(null, 0);
        }, timeoutMs + 1000);

        function completeReport(reply, status) {
            if (completed || castReports[base] !== report) return;
            completed = true;
            clearTimeout(deadline);
            var next = report.pending;
            delete castReports[base];
            if (next !== null) return sendCastState(base, next);
            // The periodic report stops after playback ends, so give the final state one retry.
            if (!retried && !leaving && (!status || status >= 500) && (!state.v || state.ended)) {
                castReports[base] = report;
                report.retryTimer = setTimeout(function () {
                    if (castReports[base] !== report) return;
                    delete castReports[base];
                    if (!leaving && base === tubeMedia.bridgeBase(cfg.address, cfg.code))
                        sendCastState(base, state, true);
                }, 500);
            }
        }
    }

    function reportCast(ended, allowLoading) {
        var row = queue[position];
        if (!castPlaying || !row || (!ready && !ended && !allowLoading)) return;
        castReportedAt = Date.now();
        castReportVersion++;
        sendCastState(tubeMedia.bridgeBase(cfg.address, cfg.code), {
            v: row.id, title: row.title, pos: Math.round(requestedTime() * 1000),
            len: Math.round(duration * 1000), playing: ready && !paused && !ended, ended: ended
        });
    }

    function endCast(ended) {
        if (!castPlaying) return;
        if (ended) reportCast(true);
        else sendCastState(tubeMedia.bridgeBase(cfg.address, cfg.code), {});
        castPlaying = false;
    }

    function castSelection(cmd) {
        if (!cmd || (cmd.type !== 'music' && cmd.type !== 'play')) return null;
        var music = cmd.type === 'music';
        var ids = music ? cmd.queue : [cmd.id];
        var index = music ? cmd.index : 0;
        if (!Array.isArray(ids) || !ids.length || ids.length > 500 ||
            typeof index !== 'number' || !ids[index] ||
            !ids.every(function (id) { return typeof id === 'string' && idPattern.test(id); })) return null;
        return {kind: music ? 'music' : 'video', position: index,
            start: Math.max(0, Math.min(604799, Math.floor(Number(cmd.t) || 0))),
            paused: music && !!cmd.paused,
            items: ids.map(function (id) { return {id: id, title: 'TubeHaus'}; })};
    }

    function isCastStep(type) { return type === 'next' || type === 'previous'; }

    function castStep(index, length, type) {
        var next = index + (type === 'next' ? 1 : -1);
        return next >= 0 && next < length ? next : index;
    }

    function castType(event) { return event && event.cmd && event.cmd.type; }

    function castStartAfterSeek(start, cmd) {
        var relative = cmd.to == null, value = seekNumber(relative ? cmd.d : cmd.to);
        if (value === null) return start;
        var target = (relative ? start : 0) + value;
        return isFinite(target) ? Math.max(0, target) : start;
    }

    function castStartSeconds(start) { return Math.min(604799, Math.floor(start)); }

    function applyCastBatch(events) {
        if (settings) return;
        var i, selection, type, next;
        // A new selection replaces the player, so only controls after the final selection apply to it.
        for (i = events.length - 1; i >= 0; i--) {
            selection = castSelection(events[i] && events[i].cmd);
            if (selection) {
                // Apply controls before opening even a cached stream. A later track change resets the seek.
                for (i++; i < events.length; i++) {
                    type = castType(events[i]);
                    if (type === 'stop') return playCommand(selection, true, false, true);
                    if (isCastStep(type)) {
                        next = castStep(selection.position, selection.items.length, type);
                        if (next !== selection.position) selection.start = 0;
                        selection.position = next;
                    } else if (type === 'pause' || type === 'resume' || type === 'toggle') {
                        selection.paused = type === 'pause' || (type === 'toggle' && !selection.paused);
                    } else if (type === 'seek') {
                        selection.start = castStartAfterSeek(selection.start, events[i].cmd);
                    }
                }
                selection.start = castStartSeconds(selection.start);
                return playCommand(selection, true);
            }
        }
        if (!castPlaying) return;
        if (events.some(function (event) { return castType(event) === 'stop'; })) {
            cancelRemoteVerification();
            return stop('');
        }
        var target = position, start = 0, pause = wantPause, moved = false;
        for (i = 0; i < events.length; i++) {
            type = castType(events[i]);
            if (isCastStep(type)) {
                next = castStep(target, queue.length, type);
                if (next !== target) {
                    moved = true;
                    start = 0;
                    target = next;
                }
            } else if (type === 'pause' || type === 'resume' || type === 'toggle') {
                pause = type === 'pause' || (type === 'toggle' && !pause);
            } else if (type === 'seek' && moved) {
                start = castStartAfterSeek(start, events[i].cmd);
            }
        }
        // If the batch changes tracks, apply its final intent without waking the old player.
        if (moved) return begin(target, castStartSeconds(start), pause);
        // Keep seeks in order for the current item, but avoid transient native play/pause calls.
        if (pause !== wantPause) setPaused(pause);
        for (i = 0; i < events.length; i++) {
            if (castType(events[i]) === 'seek') {
                var cmd = events[i].cmd;
                queueSeek(cmd.to == null ? cmd.d : cmd.to, cmd.to == null);
            }
        }
    }

    function setCastStatus(state) {
        if (castUiStatus === state) return;
        castUiStatus = state;
        el('castStatus').className = 'cast-' + state;
        put('castStatus', castLabels[state]);
    }

    function pollCast() {
        castTimer = 0;
        var base = tubeMedia.bridgeBase(cfg.address, cfg.code);
        if (castRequest || !base || leaving || d.hidden || castPageHidden || settings) return;
        var waitMs = 35000, since = castCursor, started = Date.now();
        if (!castCompact && (started < castLegacySince || started - castLegacySince >= 60000)) castCompact = true;
        var requestedCompact = castCompact;
        var active = xhr('GET', base + '/cast/wait?since=' + since + '&music=1' +
            (requestedCompact ? '&compact=1' : ''), null, waitMs,
            completeCastPoll, CATALOG_RESPONSE_LIMIT);
        castRequest = active;
        // A stalled WebKit request can outlive its own timeout callback.
        castDeadline = setTimeout(function () {
            if (castRequest !== active) return;
            abortRequest(active);
            completeCastPoll(null, 0);
        }, waitMs + 1000);
        castWakeWatch = tubeMedia.watchCastWake(reconnectCast);

        function completeCastPoll(reply, status) {
            if (castRequest !== active) return;
            clearCastDeadline();
            castRequest = null;
            if (status === 404 && requestedCompact) {
                castCompact = false;
                castLegacySince = Date.now();
                setCastStatus('retry');
                if (!leaving && !d.hidden && !castPageHidden && !settings) castTimer = setTimeout(pollCast, 80);
                return;
            }
            var valid = status === 200 && reply && typeof reply.seq === 'number' &&
                reply.seq >= 0 && reply.seq <= 9007199254740991 && Math.floor(reply.seq) === reply.seq &&
                Array.isArray(reply.cmds);
            if (valid) {
                var recovering = castPollFailures > 0 || castUiStatus === 'retry';
                castPollFailures = 0;
                if (reply.seq < since) {
                    // TubeHaus is using a new command sequence. Register without replaying the old batch.
                    castCursor = -1;
                    setCastStatus('retry');
                } else {
                    setCastStatus('ready');
                    var reportVersion = castReportVersion;
                    if (reply.seq > since) {
                        castCursor = reply.seq;
                        applyCastBatch(reply.cmds);
                    }
                    // A duplicate or no-op command did not publish playback after reconnecting.
                    if (recovering && castReportVersion === reportVersion) reportCast(false, true);
                }
            }
            // A proxy may return an empty long poll immediately instead of waiting.
            var elapsed = Math.max(0, Date.now() - started);
            var delay = valid && since >= 0 && reply.seq === since ? Math.max(80, 1000 - elapsed) : 80;
            if (!valid) {
                if (!status || status >= 500) {
                    setCastStatus('retry');
                    castPollFailures = Math.min(3, castPollFailures + 1);
                    delay = castPollFailures === 1 ? 500 : castPollFailures === 2 ? 1500 : 5000;
                } else {
                    setCastStatus(status === 401 || status === 403 ? 'denied' : 'unavailable');
                    castPollFailures = 3;
                    delay = 5000;
                }
            }
            if (!leaving && !d.hidden && !castPageHidden && !settings) castTimer = setTimeout(pollCast, delay);
        }
    }

    function abortRequest(active) {
        active.onload = active.onerror = active.ontimeout = active.onprogress = null;
        try { active.abort(); } catch (e) {}
    }

    function clearCastDeadline() {
        clearTimeout(castDeadline);
        castDeadline = 0;
        if (castWakeWatch) castWakeWatch();
        castWakeWatch = null;
    }

    function pauseCastPoll() {
        clearTimeout(castTimer);
        castTimer = 0;
        clearCastDeadline();
        if (!castRequest) return;
        abortRequest(castRequest);
        castRequest = null;
    }

    function stopCastPoll() {
        pauseCastPoll();
        castCursor = -1;
        castPollFailures = 0;
        castCompact = true;
        castLegacySince = 0;
    }

    function startCastPoll() {
        if (castTimer || castRequest || settings || leaving || d.hidden || castPageHidden) return;
        if (!tubeMedia.bridgeBase(cfg.address, cfg.code)) return setCastStatus('unpaired');
        setCastStatus('connecting');
        castTimer = setTimeout(pollCast, 80);
    }

    function reconnectCast() {
        if (leaving || d.hidden || castPageHidden || settings) return;
        applyInitialLaunch();
        if (leaving || d.hidden || castPageHidden || settings) return;
        resumeCatalog();
        // Replace a long poll on the former connection; keep the last consumed command.
        pauseCastPoll();
        castPollFailures = 0;
        castCompact = true;
        startCastPoll();
        // Refresh an active cast without letting a newer POST overtake one already in flight.
        reportCast(false, true);
    }

    if (typeof w.addEventListener === 'function') {
        w.addEventListener('online', reconnectCast);
        w.addEventListener('offline', function () {
            if (!leaving && !d.hidden && !castPageHidden && !settings && tubeMedia.bridgeBase(cfg.address, cfg.code))
                setCastStatus('retry');
        });
        w.addEventListener('pagehide', function () {
            castPageHidden = true;
            if (!leaving) suspendTube();
        });
        w.addEventListener('pageshow', function () {
            var wasHidden = castPageHidden;
            castPageHidden = false;
            if ((wasHidden || launchPending) && !leaving && !d.hidden) {
                applyInitialLaunch();
                resumeCatalog();
                startCastPoll();
                restoreVisibleArtwork();
            }
        });
    }

    function key(code) {
        var back = code === 27 || code === 10009 || code === 461;
        var playKey = code === 415 || code === 10252;
        if (code === 413) cancelRemoteVerification();
        if (launchPending && (code === 13 || playKey)) return applyInitialLaunch();
        if (launchPending && [27,37,38,39,40,48,403,404,406,413,427,428,457,461,10009].indexOf(code) !== -1) {
            discardInitialLaunch();
            if ([38,40,413,427,428,457].indexOf(code) !== -1) resumeCatalog();
        }
        if (!settings && !searching && code === 48) return leave(returnTo);
        if (!settings && !searching && playing && code === 403) {
            var nextKind = playbackKind === 'music' ? 'video' : 'music';
            stop('', false, true);
            return switchKind(nextKind);
        }
        if (detailOpen) {
            if (code === 413) { closeDetail(); return key(code); }
            if (back || code === 457) return closeDetail(true);
            if (code === 13 || playKey) { closeDetail(); return select(playKey); }
            if (code === 38 || code === 40) return movePointer(code === 38 ? -1 : 1, true);
            return;
        }
        if (searching) {
            if (back) closeSearch();
            else if (code === 13 || code === 65376) search(el('query').value);
            return;
        }
        if (settings) {
            if (back) { pending = null; closeSetup(); return resumeCatalog(); }
            var controls = [el('bridgeAddress'), el('bridgeCode'), el('apply'), el('probeBridge')];
            if (code === 38 || code === 40) controls[(controls.indexOf(d.activeElement) +
                (code === 38 ? controls.length - 1 : 1)) % controls.length].focus();
            if (code === 13 && (d.activeElement === el('apply') || d.activeElement === el('probeBridge'))) d.activeElement.click();
            return;
        }
        if (playing) {
            if (back) { cancelRemoteVerification(); return stop(''); }
            if (code === 413) return stop('');
            if (code === 19 || code === 415 || code === 13 || code === 10252) return setPaused(code === 19 || (code !== 415 && !wantPause));
            if (code === 37 || code === 39 || code === 412 || code === 417) return queueSeek(code === 37 || code === 412 ? -15 : 15, true);
            if (code === 38 || code === 40 || code === 427 || code === 428) return step(code === 38 || code === 428 ? -1 : 1, false);
            if (code === 404) return setShuffle('toggle');
            if (code === 405) return setRepeat('cycle');
            if (code === 457) return reveal();
            return;
        }
        if (back) {
            if (!folders.length) return leave(returnTo);
            var previous = folders.pop();
            return browse(previous.path, previous.pointer, previous);
        }
        if (code === 413 && openTicket) {
            cancelLocalOpen();
            put('status', browserStatus);
            return;
        }
        if (code === 403 || code === 37 || code === 39) return switchKind(kind === 'music' ? 'video' : 'music');
        if (code === 404) return openSetup();
        if (code === 406) return openSearch();
        if (code === 457 && rowAt(pointer)) {
            cancelEpgRecovery(); suspendBrowseArtwork(); detailOpen = true; paintDetail(); return show('itemDetail', true);
        }
        if (code === 13 || playKey) return select(playKey);
        if (code === 38 || code === 40 || code === 427 || code === 428) {
            return movePointer(code === 38 ? -1 : code === 40 ? 1 : code === 427 ? PAGE_ROWS : -PAGE_ROWS, false);
        }
    }

    function playSession() { return playing && ready ? 'tube-' + tubeBootAt + '-' + serial : ''; }
    function queueSession() { return playing ? 'queue-' + tubeBootAt + '-' + queueGeneration : ''; }

    function onCommand(cmd, verified) {
        if (!cmd || (cmd.playSession && cmd.playSession !== playSession()) ||
            (cmd.queueSession && cmd.queueSession !== queueSession())) return;
        if (typeof cmd.intentVersion === 'number') {
            var epoch = typeof cmd.intentEpoch === 'string' ? cmd.intentEpoch : '';
            if (!verified && epoch !== remoteIntentEpoch) {
                cancelRemoteVerification();
                remoteIntentEpoch = epoch;
                remoteIntentVersion = 0;
            }
            if (epoch !== remoteIntentEpoch || cmd.intentVersion < remoteIntentVersion) return;
            if (cmd.intentVersion > remoteIntentVersion) cancelRemoteVerification();
            remoteIntentVersion = cmd.intentVersion;
        }
        if (!verified && localIntent !== null && typeof cmd.intentVersion === 'number' &&
            typeof cmd.tvLocalIntent === 'string' && cmd.tvLocalIntent !== localIntent &&
            !(intentAck === localIntent && intentAckEpoch && cmd.intentEpoch && intentAckEpoch !== cmd.intentEpoch))
            return verifyRemoteIntent(cmd);
        if (cmd.action === 'key') return key(cmd.code);
        if (cmd.action === 'tube_play') {
            if (cmd.openTicket && cmd.openTicket !== openTicket) return;
            if (!cmd.continuation) cancelLocalOpen();
            var started = playCommand(cmd);
            if (started || pending === cmd) discardInitialLaunch();
            return started;
        }
        if (cmd.action === 'tube_search') return search(cmd.query);
        if (cmd.action === 'tube_shuffle') return setShuffle(cmd.mode);
        if (cmd.action === 'tube_repeat') return setRepeat(cmd.mode);
        if (cmd.action === 'tube_step' && playing) {
            if (typeof cmd.position === 'number') {
                if (cmd.queueId && cmd.queueId !== queueId) return;
                var index = cmd.position - (cmd.queueId || queueBridge ? queueStart : 0);
                if (queue[index]) return begin(index, 0, wantPause);
                if (cmd.queueId || queueBridge) return loadQueueBlock(cmd.position);
                return;
            }
            return step(cmd.delta, false);
        }
        if (cmd.action === 'seek_pct' && playing && !blockPending) return queueSeek(duration * cmd.pct / 100, false);
        if (cmd.action === 'seek_sec' && playing) return queueSeek(cmd.sec, false);
        if (cmd.action === 'seek_delta' && playing) return queueSeek(cmd.sec, true);
        if (cmd.action === 'tune') return leave('iptv', cmd);
        if (cmd.action === 'search' || cmd.action === 'play_url') return leave('play', cmd);
        if (cmd.action === 'nav' && cmd.target === 'toggle_tube') return leave(returnTo);
        if (cmd.action === 'nav' && (cmd.target === 'play' || cmd.target === 'iptv')) return leave(cmd.target);
        if (cmd.action === 'nav' && cmd.target === 'tube') {
            if (playing || settings || searching) return;
            if (launchPending) { discardInitialLaunch(); resumeCatalog(); }
            var nextKind = cmd.kind === 'video' ? 'video' : 'music';
            if ((cmd.kind === 'music' || cmd.kind === 'video') && nextKind === kind) return recoverEpgCatalog();
            switchKind(nextKind);
            remote.pushState();
            return;
        }
        if (cmd.action === 'notice' && !playing) put('status', cmd.text);
    }

    var trackKeys = Object.create(null);
    d.addEventListener('keydown', function (e) {
        var code = e.keyCode;
        if (settings && d.activeElement && d.activeElement.tagName === 'INPUT' && [27,38,40,461,10009].indexOf(code) === -1) return;
        if (searching && [13,27,461,10009,65376].indexOf(code) === -1) return;
        e.preventDefault();
        if (trackKeys[code]) {
            if (playing && !settings && !searching && !detailOpen && !e.repeat) step(trackKeys[code], false);
            return;
        }
        if (!e.repeat || [37,38,39,40,427,428].indexOf(code) !== -1) key(code);
    });
    function suspendTube() {
        cancelEpgRecovery();
        cancelTitleLookup();
        suspendBrowseArtwork();
        if (detailOpen) cancelArtwork('detailArtImage');
        cancelRemoteVerification();
        // Suspend the request without discarding the last acknowledged command.
        pauseCastPoll();
        if (playing) stop('');
        else if (openTicket) {
            cancelLocalOpen();
            put('status', browserStatus);
        }
    }
    d.addEventListener('visibilitychange', function () {
        if (d.hidden) suspendTube();
        else { applyInitialLaunch(); resumeCatalog(); startCastPoll(); restoreVisibleArtwork(); }
    });
    el('music').onclick = function () { switchKind('music'); };
    el('video').onclick = function () { switchKind('video'); };
    setInterval(function () {
        // Some TVs update visibility without dispatching the corresponding event.
        if (launchPending && !d.hidden && !castPageHidden) {
            applyInitialLaunch();
            resumeCatalog();
            startCastPoll();
        }
        paintPlayer();
        if (castPlaying && Date.now() - castReportedAt >= 4000) reportCast(false);
    }, 1000);
    var reportedQueue = null, reportedRows;
    function queueRowForYatse(entry) {
        var title = typeof entry.title === 'string' ? entry.title.slice(0, 120) : '';
        return [entry.id, castPlaying && title === 'TubeHaus' && !entry.castTitleKnown ? '' : title,
            typeof entry.artist === 'string' ? entry.artist.slice(0, 100) : '',
            entry.libraryId || 0, mediaDuration(entry.duration)];
    }
    function queueBlockForYatse() {
        if (reportedQueue !== queue) {
            reportedQueue = queue;
            reportedRows = queue.map(queueRowForYatse);
        }
        // Stream metadata can improve the current row without replacing the queue.
        if (queue[position]) reportedRows[position] = queueRowForYatse(queue[position]);
        return {start: queueStart, size: queueSize, rows: reportedRows};
    }
    var remoteOptions = {syncTrakt: false, onCmd: onCommand, getState: function () {
        var row = queue[position];
        var loading = playing && !ready && !blockPending && row &&
            (castPlaying ? row.castTitleKnown : !!streamLabel(row.title));
        var item = row && (ready || loading) ? {
            type: playbackKind === 'music' ? 'song' : 'musicvideo', id: row.libraryId || 0, title: row.title,
            artist: row.artist ? [row.artist] : [], thumb: row.thumb || tubeThumbnail(row.id), duration: duration
        } : null;
        var session = queueSession();
        return {page: 'tube', mediaType: (playing ? playbackKind : kind) === 'music' ? 'audio' : 'video', playing: ready && playing,
            paused: paused, playSession: playSession(), time: Math.round(requestedTime()),
            position: blockPending ? blockTarget : position < 0 ? position : position + queueStart,
            seekPending: seekTarget !== null || activeSeek !== null,
            queueId: playing && !queueBridge ? queueId : '', tubeQueueJump: true, tubeQueueSession: session,
            tubeQueueBlock: session ? queueBlockForYatse() : null,
            tubeQueuePaused: session ? (ready ? paused : wantPause) : null,
            tubeCanShuffle: canShuffle(), tubeShuffled: canShuffle() && !!shuffleOrder,
            tubeCanRepeat: playing && !castPlaying, tubeRepeat: playing && !castPlaying ? queueRepeat : 'off', duration: blockPending ? 0 : duration,
            title: ready && item ? item.title : '', item: ready ? item : null,
            tubeLoadingItem: loading ? item : null, show: '', channel: '', channelKey: ''};
    }};
    if (!deferCatalog) browse(directory, 0);
    if (w.tubeBootReady) w.tubeBootReady();
    // Let the initial catalog render and keep Back usable before calling into Samsung's native API.
    setTimeout(function () {
        if (leaving) return;
        ['0','ColorF0Red','ColorF1Green','ColorF2Yellow','ColorF3Blue','ChannelUp','ChannelDown','MediaPlay','MediaPause',
            'MediaPlayPause','MediaStop','MediaRewind','MediaFastForward','Info'].forEach(function (name) {
            try { w.tizen.tvinputdevice.registerKey(name); } catch (e) {}
        });
        // These keys vary by model; use the codes reported by the TV.
        ['MediaTrackNext', 'MediaTrackPrevious'].forEach(function (name, index) {
            try {
                var input = w.tizen.tvinputdevice, supported = input.getKey(name);
                var code = supported && supported.code;
                if (typeof code !== 'number' || !(code > 0) || code % 1 !== 0 ||
                    [19,27,13,37,38,39,40,48,403,404,405,406,412,413,415,417,427,428,457,461,10009,10252,65376].indexOf(code) !== -1 ||
                    trackKeys[code]) return;
                input.registerKey(name);
                trackKeys[code] = index ? -1 : 1;
            } catch (e) {}
        });
    }, 40);
    try { remote.startRemote(remoteOptions); } catch (e) {}
    function discardInitialLaunch() {
        if (!launchPending) return;
        launchPending = false;
        launch.cmd = null;
        launchCast = null;
        startCastPoll();
    }
    function applyInitialLaunch() {
        if (!launchPending || leaving || d.hidden || castPageHidden) return;
        launchPending = false;
        var now = Date.now();
        if (launch.cmd && now >= tubeBootAt && now - tubeBootAt < 30000) onCommand(launch.cmd);
        if (!leaving && launchCast && tubeMedia.bridgeBase(cfg.address, cfg.code)) {
            castCursor = Math.max(castCursor, launchCast.seq);
            if (now >= launchCast.at && now - launchCast.at < 30000) applyCastBatch(launchCast.events);
        }
        launch.cmd = null;
        launchCast = null;
    }
    applyInitialLaunch();
    resumeCatalog();
    startCastPoll();
}());
