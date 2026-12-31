'use strict';
var tubeMedia = (function () {
    function selectFormat(info, kind) {
        var audio, video, progressive;
        function height(f) { return parseInt(f.resolution || f.qualityLabel, 10) || 0; }
        function better(a, b) { return !a || height(b) > height(a) ? b : a; }
        var adaptive = Array.isArray(info.adaptiveFormats) ? info.adaptiveFormats : [];
        var regular = Array.isArray(info.formatStreams) ? info.formatStreams : [];
        adaptive.concat(regular).forEach(function (f) {
            if (!f || !/^\/media\/[A-Za-z0-9_-]{24}$/.test(f.url || '')) return;
            var type = f.type || '', h = height(f);
            if (/^audio\/mp4/i.test(type) && /mp4a\.40\.2/i.test(type) && (!audio || +f.itag === 140)) audio = f;
            if (/^video\/mp4/i.test(type) && /avc1/i.test(type) && h > 0 && h <= 1080 && (+f.fps || 30) <= 30) {
                if (/mp4a/i.test(type) || +f.itag === 18 || +f.itag === 22) progressive = better(progressive, f);
                else video = better(video, f);
            }
        });
        if (kind === 'music') return audio ? { path: audio.url + '/audio.ts', joined: true } : null;
        if (progressive) return { path: progressive.url, joined: false };
        if (audio && video) return { path: '/join/' + video.url.slice(7) + '/' + audio.url.slice(7) + '/stream.ts', joined: true };
        return null;
    }

    function bridgeBase(address, code) {
        address = String(address || '').trim().replace(/\/+$/, '');
        if (!/^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::\d{1,5})?$/.test(address) ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(code || '')) return '';
        return address + '/' + code;
    }

    return { selectFormat: selectFormat, bridgeBase: bridgeBase };
}());
