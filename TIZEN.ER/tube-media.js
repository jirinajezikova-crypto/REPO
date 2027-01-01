'use strict';
var tubeMedia = (function () {
    function selectFormat(info, kind) {
        var audio, video, progressive, progressiveAudio;
        function height(f) {
            var size = String(f.resolution || '').trim();
            var dimensions = /^\d+\s*[x×]\s*(\d+)$/i.exec(size);
            var label = /^(\d+)(?:p(?:\d+)?)?$/i.exec(size);
            if (dimensions) return +dimensions[1];
            if (label) return +label[1];
            return parseInt(f.qualityLabel, 10) || 0;
        }
        function frameRate(f) {
            var label = /p(\d+)$/i.exec(String(f.qualityLabel || f.resolution || '').trim());
            return Math.max(Number(f.fps) || 0, label ? +label[1] : 0) || 30;
        }
        function better(a, b) { return !a || height(b) > height(a) ? b : a; }
        var adaptive = Array.isArray(info.adaptiveFormats) ? info.adaptiveFormats : [];
        var regular = Array.isArray(info.formatStreams) ? info.formatStreams : [];
        adaptive.concat(regular).forEach(function (f) {
            if (!f || !/^\/media\/[A-Za-z0-9_-]{24}$/.test(f.url || '')) return;
            var type = f.type || '', h = height(f);
            if (/^audio\/mp4/i.test(type) && /mp4a\.40\.2/i.test(type) && (!audio || +f.itag === 140)) audio = f;
            if (/^video\/mp4/i.test(type) && /avc1/i.test(type) && h > 0 && h <= 1080 && frameRate(f) <= 30) {
                if (/mp4a/i.test(type) || +f.itag === 18 || +f.itag === 22) progressive = better(progressive, f);
                else video = better(video, f);
            }
        });
        if (kind === 'music') {
            if (!audio && info.audioFromVideo === true) regular.forEach(function (f) {
                if (!f || !/^\/media\/[A-Za-z0-9_-]{24}$/.test(f.url || '') ||
                    !/^video\/mp4/i.test(f.type || '') || !/mp4a\.40\.2(?:[,\s";]|$)/i.test(f.type || '')) return;
                if (!progressiveAudio) { progressiveAudio = f; return; }
                var oldRate = Number(progressiveAudio.bitrate), newRate = Number(f.bitrate);
                if (oldRate > 0 && newRate > 0) {
                    if (newRate < oldRate) progressiveAudio = f;
                } else if (height(f) > 0 && height(progressiveAudio) > 0 && height(f) < height(progressiveAudio)) progressiveAudio = f;
            });
            var music = audio || progressiveAudio;
            return music ? { path: music.url + '/audio.ts', joined: true } : null;
        }
        var joined = audio && video ? {
            path: '/join/' + video.url.slice(7) + '/' + audio.url.slice(7) + '/stream.ts', joined: true
        } : null;
        if (progressive) return { path: progressive.url, joined: false, fallback: joined };
        return joined;
    }

    function bridgeBase(address, code) {
        address = String(address || '').trim().replace(/\/+$/, '');
        if (!/^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::\d{1,5})?$/.test(address) ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(code || '')) return '';
        return address + '/' + code;
    }

    return { selectFormat: selectFormat, bridgeBase: bridgeBase };
}());
