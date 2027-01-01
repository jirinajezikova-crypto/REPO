'use strict';
// Listen for phone selections while IPTV.ER or PLAY.ER is in the foreground.
var tubeWake = (function () {
    var id = /^[A-Za-z0-9_-]{11}$/;
    function selection(cmd) {
        if (!cmd) return false;
        if (cmd.type === 'play') return typeof cmd.id === 'string' && id.test(cmd.id);
        return cmd.type === 'music' && Array.isArray(cmd.queue) && cmd.queue.length > 0 &&
            cmd.queue.length <= 500 && typeof cmd.index === 'number' &&
            Math.floor(cmd.index) === cmd.index && cmd.index >= 0 && cmd.index < cmd.queue.length &&
            cmd.queue.every(function (value) { return typeof value === 'string' && id.test(value); });
    }
    function start(handoff) {
        var cfg;
        try { cfg = JSON.parse(localStorage.getItem('tubeBridge') || '{}'); } catch (e) { cfg = {}; }
        if (!cfg || typeof cfg !== 'object') cfg = {};
        var base = tubeMedia.bridgeBase(cfg.address, cfg.code);
        if (!base) return function () {};
        var cursor = -1, timer = 0, deadline = 0, request = null, stopped = false, failures = 0, pageHidden = false;
        var compact = true, legacySince = 0;
        function pause() {
            clearTimeout(timer);
            clearTimeout(deadline);
            timer = deadline = 0;
            if (request) {
                request.onload = request.onerror = request.ontimeout = null;
                try { request.abort(); } catch (e) {}
                request = null;
            }
        }
        function stop() {
            if (stopped) return;
            stopped = true;
            pause();
            document.removeEventListener('visibilitychange', visibility);
            if (window.removeEventListener) {
                window.removeEventListener('online', online);
                window.removeEventListener('pagehide', pagehide);
                window.removeEventListener('pageshow', pageshow);
            }
        }
        function schedule(delay) {
            if (!stopped && !document.hidden && !pageHidden) timer = setTimeout(poll, delay);
        }
        function retry() {
            failures = Math.min(failures + 1, 3);
            schedule(failures === 1 ? 500 : failures === 2 ? 1500 : 5000);
        }
        function visibility() {
            if (document.hidden) pause();
            else if (!request && !timer) schedule(80);
        }
        function pagehide() {
            pageHidden = true;
            pause();
        }
        function pageshow() {
            pageHidden = false;
            if (!stopped && !document.hidden && !request && !timer) schedule(80);
        }
        function online() {
            if (stopped || document.hidden || pageHidden) return;
            pause();
            failures = 0;
            compact = true;
            schedule(80);
        }
        function poll() {
            timer = 0;
            if (stopped || document.hidden || pageHidden || request) return;
            var x, started = Date.now(), since = cursor;
            if (!compact && (started < legacySince || started - legacySince >= 60000)) compact = true;
            var requestedCompact = compact;
            function done(status) {
                if (request !== x || stopped) return;
                clearTimeout(deadline);
                deadline = 0;
                request = null;
                if (status === 404 && requestedCompact) {
                    compact = false;
                    legacySince = Date.now();
                    return schedule(80);
                }
                var response;
                try {
                    if (status === 200 && x.responseText.length <= 160000) response = JSON.parse(x.responseText);
                } catch (e) {}
                if (!response || typeof response.seq !== 'number' || response.seq < 0 ||
                    response.seq > 9007199254740991 || Math.floor(response.seq) !== response.seq ||
                    !Array.isArray(response.cmds)) return retry();
                if (response.seq < cursor) {
                    failures = 0;
                    cursor = -1;
                    return schedule(80);
                }
                if (response.seq > cursor) {
                    var selected = -1;
                    for (var i = response.cmds.length - 1; i >= 0; i--) {
                        var cmd = response.cmds[i] && response.cmds[i].cmd;
                        if (cmd && cmd.type === 'stop') break;
                        if (selection(cmd)) { selected = i; break; }
                    }
                    if (selected >= 0) {
                        // The player only applies the final selection and subsequent controls.
                        var events = response.cmds.length > 128 ? response.cmds.slice(selected) : response.cmds;
                        if (events.length > 128) return retry();
                        failures = 0;
                        if (handoff({seq: response.seq, events: events, at: Date.now()})) return stop();
                        return schedule(5000);
                    }
                    cursor = response.seq;
                }
                failures = 0;
                // Some proxies answer an empty long poll immediately. Avoid a busy loop.
                var elapsed = Math.max(0, Date.now() - started);
                schedule(response.seq === since && since >= 0 ? Math.max(80, 1000 - elapsed) : 80);
            }
            try {
                x = new XMLHttpRequest();
                request = x;
                x.open('GET', base + '/cast/wait?since=' + since + '&music=1' +
                    (requestedCompact ? '&compact=1' : ''), true);
                x.timeout = 35000;
                x.onload = function () { done(x.status); };
                x.onerror = x.ontimeout = function () { done(0); };
                deadline = setTimeout(function () {
                    if (request !== x) return;
                    try { x.abort(); } catch (e) {}
                    done(0);
                }, 36000);
                x.send();
            } catch (e) {
                if (request === x) request = null;
                clearTimeout(deadline);
                deadline = 0;
                schedule(1000);
            }
        }
        document.addEventListener('visibilitychange', visibility);
        if (window.addEventListener) {
            window.addEventListener('online', online);
            window.addEventListener('pagehide', pagehide);
            window.addEventListener('pageshow', pageshow);
        }
        schedule(80);
        return stop;
    }
    return {start: start};
}());
