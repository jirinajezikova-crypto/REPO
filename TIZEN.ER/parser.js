"use strict";
// Adapted from Croden/TizenPrehrajTo 1.27.1, src/services/prehrajto.ts
function decodeEntities(str) {
    return str
        .replace(/&#(\d+);/g, function (_m, n) { return String.fromCharCode(parseInt(n, 10)); })
        .replace(/&#x([0-9a-f]+);/gi, function (_m, n) { return String.fromCharCode(parseInt(n, 16)); })
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}
function parseSearchResults(html) {
    var at = html.indexOf('snippet-videoListing-videoListingWrapper');
    var part = at >= 0 ? html.slice(at) : html;
    var linkRe = /<a\s[^>]*class="[^"]*\bvideo--link\b[^"]*"[^>]*>/g;
    var hits = [];
    var m;
    while ((m = linkRe.exec(part)))
        hits.push({ tag: m[0], index: m.index });
    var items = [];
    for (var i = 0; i < hits.length; i++) {
        // nadpis hledat jen v úseku do dalšího odkazu
        // Několik náhledů ve vysokém rozlišení posouvá štítky až za 7 kB.
        var start = hits[i].index;
        var end = i + 1 < hits.length ? hits[i + 1].index : part.indexOf('</a>', start);
        var chunk = part.slice(start, end >= 0 ? end : start + 32000);
        var h = chunk.match(/class="[^"]*\bvideo__title\b[^"]*"[^>]*>([^<]*)/);
        var attrTitle = (hits[i].tag.match(/\stitle="([^"]*)"/) || [])[1] || '';
        var href = (hits[i].tag.match(/\shref="([^"]*)"/) || [])[1] || '';
        items.push({
            title: decodeEntities(h && h[1].trim() ? h[1] : attrTitle).replace(/\s+/g, ' ').trim(),
            href: decodeEntities(href), thumb: decodeEntities((chunk.match(/<img[^>]*\ssrc="([^"]+)"/i) || [])[1] || ""),
            duration: parseDuration(chunk),
            bytes: parseBytes(chunk),
            rating: parseRating(chunk),
        });
    }
    return items;
}
// délka videa v sekundách ze štítku "01:32:46" / "45:10"; null = neznámá
function parseDuration(chunk) {
    var m = chunk.match(/video__tag--time[^>]*>\s*([0-9:]+)\s*</);
    if (!m)
        return null;
    var parts = m[1].split(':');
    var sec = 0;
    for (var i = 0; i < parts.length; i++)
        sec = sec * 60 + (parseInt(parts[i], 10) || 0);
    return sec;
}
// hodnocení videa (lajky, záporné = převaha dislike); bez štítku 0.
// Záporná podoba štítku zatím nebyla vidět (anonymně se neukazuje),
// proto se bere číslo se znaménkem a „dislike" v bloku jako záporné.
function parseRating(chunk) {
    var at = chunk.indexOf('video__tag--likes');
    if (at === -1)
        return 0;
    var end = chunk.indexOf('video__tag--size', at);
    if (end === -1)
        end = chunk.indexOf('video__play', at);
    var block = chunk.slice(at, end === -1 ? at + 1500 : end);
    var text = block.replace(/<[^>]*>/g, ' ');
    var m = text.match(/[-\u2212]?\s*\d+/);
    if (!m)
        return 0;
    var n = parseInt(m[0].replace(/[\s\u2212]/g, function (c) { return c === '\u2212' ? '-' : ''; }), 10) || 0;
    if (n > 0 && /dislike/i.test(block))
        n = -n;
    return n;
}
function parseBytes(chunk) {
    var size = /video__tag--size[^>]*>\s*([0-9]+(?:[.,][0-9]+)?)(?:\s|&nbsp;)*(GB|MB|GiB|MiB)/i.exec(chunk);
    if (!size)
        return undefined;
    var unit = /i/i.test(size[2]) ? 1024 : 1000;
    return parseFloat(size[1].replace(',', '.')) * Math.pow(unit, /^g/i.test(size[2]) ? 3 : 2);
}
