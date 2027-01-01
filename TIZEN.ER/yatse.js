'use strict';
var yatse = (function () {
    var folded = {
        a: /[áàäâãå]/g, c: /[čç]/g, d: /[ď]/g, e: /[éěèëê]/g, i: /[íìïî]/g,
        l: /[ľĺ]/g, n: /[ňñ]/g, o: /[óôöòõ]/g, r: /[řŕ]/g, s: /[š]/g,
        t: /[ť]/g, u: /[úůüùû]/g, y: /[ý]/g, z: /[ž]/g
    };
    var extras = /\b(?:trailer|teaser|ukazka|upoutavka|recenze|review|sample|featurette|behind the scenes)\b/;

    function normalize(title) {
        var text = String(title || '').toLowerCase(), key;
        for (key in folded) text = text.replace(folded[key], key);
        return text.replace(/[^a-z0-9]+/g, ' ').trim();
    }

    var episodePattern = /(?:^|[^a-z0-9])(?:s(\d{1,2})[. _-]*e(\d{1,3})|(\d{1,2})x(\d{1,3}))(?=$|[^a-z0-9]|e\d)/i;
    function hasEpisodeMarker(title) {
        return episodePattern.test(String(title || ''));
    }

    function episodeInfo(title) {
        title = String(title || '');
        var match = episodePattern.exec(title);
        if (!match) return null;
        var tail = title.slice(match.index + match[0].length);
        if (/^(?:[. _-]*e\d|[. _]*(?:[-+\/\u2013\u2014&,;]|(?:a|and|to|az|a\u017e)(?=\s))\s*(?:s\d+e|e)?\d{1,3}(?=$|[^a-z0-9]))/i.test(tail) ||
            /(?:^|[^a-z0-9])(?:s\d{1,2}[. _-]*e\d{1,3}|\d{1,2}x\d{1,3})(?=$|[^a-z0-9])/i.test(tail)) return null;
        return {season: Number(match[1] || match[3]), episode: Number(match[2] || match[4])};
    }

    function episodeMatch(title, season, episode) {
        var found = episodeInfo(title);
        return !!found && found.season === season && found.episode === episode;
    }


    function playbackLanguage(tags) {
        if (!/\b(?:cz|cze|ces|cesky|ceske|ceska|czech)\b/.test(tags)) return 0;
        if (/\b(?:cz|cze|ces|cesky|ceske|ceska|czech) (?:dabing|dab|dubbing)\b/.test(tags)) return 9;
        if (/\b(?:titulky|tit|subs?)\b/.test(tags)) return 3;
        return /\b(?:dabing|dab|dubbing)\b/.test(tags) ? 9 : 6;
    }

    function rankSearchRows(rows, media, year) {
        var titles = media ? [media.title || media.n, media.altTitle || media.alt, media.origTitle].map(normalize) : [];
        var exactEpisode = media && media.isSeries && media.episode;
        return rows.map(function (row, index) {
            var title = normalize(row.title), tags = title, start = 0;
            titles.forEach(function (name) {
                if (name && name.length > start && (title === name || title.indexOf(name + ' ') === 0))
                    start = name.length;
            });
            if (start) tags = title.slice(start);
            var score = (year && (' ' + tags + ' ').indexOf(' ' + year + ' ') >= 0 ? 20 : 0) +
                playbackLanguage(tags) + (row.duration > 2400 ? 2 : 0) - (extras.test(tags) ? 15 : 0);
            return {row: row, index: index, score: score,
                exact: exactEpisode && canAutoplay(media, row) ? 1 : 0};
        }).sort(function (a, b) {
            return b.exact - a.exact || b.score - a.score || a.index - b.index;
        }).map(function (result) { return result.row; });
    }

    function canAutoplay(media, row) {
        var title = normalize(row.title), titles = [normalize(media.title), normalize(media.altTitle)];
        if (media.isSeries) {
            return !!media.episode && episodeMatch(row.title, media.season, media.episode) &&
                titles.some(function (name) {
                    if (!name || title.indexOf(name + ' ') !== 0) return false;
                    var suffix = title.slice(name.length + 1);
                    if (extras.test(suffix)) return false;
                    var part = /^(?:((?:19|20)\d{2}) )?(?:s\d{1,2} ?e\d{1,3}|\d{1,2}x\d{1,3})(?: |$)/.exec(suffix);
                    return !!part && (!media.year || !part[1] || String(media.year) === part[1]);
                });
        }
        return titles.some(function (name) {
            if (!name || title.indexOf(name) !== 0) return false;
            var rest = title.slice(name.length);
            if (rest && rest.charAt(0) !== ' ') return false;
            if (extras.test(rest)) return false;
            var tags = rest.trim().replace(/\b(?:cesky|ceske|ceska|czech) (dabing|dab|titulky|tit)\b/g, 'cz $1')
                .split(' '), listedYear = /^(?:19|20)\d{2}$/.test(tags[0]) ? tags.shift() : '';
            if (media.year && listedYear && String(media.year) !== listedYear) return false;
            return tags.every(function (tag) {
                return !tag || /^(?:cz|sk|en|eng|cze|ces|dabing|dab|titulky|tit|uhd|hd|fhd|[1-9]\d{2,3}p|[48]k|hevc|x26[45]|h26[45]|web|dl|webrip|bluray|rip|bdrip|hdr|aac|mp4|mkv)$/.test(tag);
            });
        });
    }

    function mode() {
        try { return localStorage.getItem('yatsePlayback') === 'auto' ? 'auto' : 'search'; }
        catch (e) { return 'search'; }
    }

    function toggleMode() {
        try { localStorage.setItem('yatsePlayback', mode() === 'search' ? 'auto' : 'search'); }
        catch (e) {}
    }

    return { hasEpisodeMarker: hasEpisodeMarker, episodeInfo: episodeInfo, episodeMatch: episodeMatch, canAutoplay: canAutoplay, rankSearchRows: rankSearchRows, mode: mode, toggleMode: toggleMode };
}());
