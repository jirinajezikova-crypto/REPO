'use strict';
var tubeMedia = (function () {
    function selectFormat(info, kind) {
        var audio, alternateAudio, video, lowerVideo, alternateVideo, progressive, progressiveAudio;
        var directFormats = [];
        var aacLc = /mp4a\.40\.2(?:[,\s";]|$)/i;
        function dimensions(value) {
            return /^(\d+)\s*[x×]\s*(\d+)$/i.exec(String(value || '').trim());
        }
        function height(f) {
            var size = dimensions(f.resolution) || dimensions(f.size);
            var label = /^(\d+)(?:p(?:\d+)?)?$/i.exec(String(f.resolution || '').trim());
            if (size) return +size[2];
            if (label) return +label[1];
            return parseInt(f.qualityLabel, 10) || 0;
        }
        function labelFrameRate(value) {
            var label = /p(\d+)$/i.exec(String(value || '').trim());
            return label ? +label[1] : 0;
        }
        function fitsVideo(f, h) {
            var resolution = dimensions(f.resolution), size = dimensions(f.size);
            var fps = Math.max(Number(f.fps) || 0, labelFrameRate(f.qualityLabel), labelFrameRate(f.resolution)) || 30;
            return h > 0 && h <= 1080 && fps <= 30 &&
                (!resolution || (+resolution[1] <= 1920 && +resolution[2] <= 1080)) &&
                (!size || (+size[1] <= 1920 && +size[2] <= 1080));
        }
        function better(a, b) { return !a || height(b) > height(a) ? b : a; }
        var adaptive = Array.isArray(info.adaptiveFormats) ? info.adaptiveFormats : [];
        var regular = Array.isArray(info.formatStreams) ? info.formatStreams : [];
        adaptive.concat(regular).forEach(function (f) {
            if (!f || !/^\/media\/[A-Za-z0-9_-]{24}$/.test(f.url || '')) return;
            var type = f.type || '', h = height(f);
            if (/^audio\/mp4\b/i.test(type) && aacLc.test(type)) {
                if (!audio) audio = f;
                else if (f.url !== audio.url) {
                    if (+f.itag === 140 && +audio.itag !== 140) { alternateAudio = audio; audio = f; }
                    else if (!alternateAudio) alternateAudio = f;
                }
            }
            if (/^video\/mp4/i.test(type) && /avc1/i.test(type) && fitsVideo(f, h)) {
                if (/mp4a/i.test(type) || +f.itag === 18 || +f.itag === 22) {
                    progressive = better(progressive, f);
                    if (kind !== 'music') directFormats.push(f);
                } else if (!video) video = f;
                else if (f.url !== video.url) {
                    if (h > height(video)) { lowerVideo = video; video = f; alternateVideo = null; }
                    else if (h < height(video)) lowerVideo = better(lowerVideo, f);
                    else if (!alternateVideo) alternateVideo = f;
                }
            }
        });
        if (kind === 'music') {
            if (info.audioFromVideo === true) regular.forEach(function (f) {
                if (!f || !/^\/media\/[A-Za-z0-9_-]{24}$/.test(f.url || '') ||
                    !/^video\/mp4\b/i.test(f.type || '') || !aacLc.test(f.type || '')) return;
                if (!progressiveAudio) { progressiveAudio = f; return; }
                var oldRate = Number(progressiveAudio.bitrate), newRate = Number(f.bitrate);
                if (oldRate > 0 && newRate > 0) {
                    if (newRate < oldRate) progressiveAudio = f;
                } else if (height(f) > 0 && height(progressiveAudio) > 0 && height(f) < height(progressiveAudio)) progressiveAudio = f;
            });
            var fallback = null;
            if (progressiveAudio && (!audio || audio.url !== progressiveAudio.url) &&
                (!alternateAudio || alternateAudio.url !== progressiveAudio.url)) fallback = audioStream(progressiveAudio, null);
            if (alternateAudio) fallback = audioStream(alternateAudio, fallback);
            return audio ? audioStream(audio, fallback) : fallback;
        }
        var joined = null;
        if (audio && video) {
            // Retry one distinct join with compatible tracks; keep the preferred pair first.
            var backupJoin = lowerVideo || alternateVideo || alternateAudio ?
                joinedStream(lowerVideo || alternateVideo || video, alternateAudio || audio, null) : null;
            joined = joinedStream(video, audio, backupJoin);
        }
        if (progressive) {
            var lower, alternate;
            directFormats.forEach(function (format) {
                if (format.url !== progressive.url && height(format) < height(progressive)) lower = better(lower, format);
                else if (format.url !== progressive.url && height(format) === height(progressive) && !alternate) alternate = format;
            });
            var replacement = lower || alternate;
            var backup = replacement ? { path: replacement.url, joined: false, fallback: joined } : joined;
            return { path: progressive.url, joined: false, fallback: backup };
        }
        return joined;
    }

    function joinedStream(video, audio, fallback) {
        return { path: '/join/' + video.url.slice(7) + '/' + audio.url.slice(7) + '/stream.ts',
            joined: true, fallback: fallback };
    }

    function audioStream(format, fallback) {
        return { path: format.url + '/audio.ts', joined: true, fallback: fallback };
    }

    function bridgeBase(address, code) {
        address = String(address || '').trim().replace(/\/+$/, '');
        if (!/^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::\d{1,5})?$/.test(address) ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(code || '')) return '';
        return address + '/' + code;
    }

    function watchCastWake(onWake) {
        // A normal long poll can last 30 seconds; a gap between timer ticks is
        // what distinguishes standby from an idle, healthy connection.
        var lastTick = Date.now(), cancelled = false;
        var timer = setTimeout(tick, 4000);
        function tick() {
            if (cancelled) return;
            var now = Date.now(), gap = now - lastTick;
            lastTick = now;
            if (gap >= 10000) onWake();
            else timer = setTimeout(tick, 4000);
        }
        return function () {
            cancelled = true;
            clearTimeout(timer);
        };
    }

    return { selectFormat: selectFormat, bridgeBase: bridgeBase, watchCastWake: watchCastWake };
}());
