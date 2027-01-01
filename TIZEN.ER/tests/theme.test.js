'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

function stylesheet(name) {
    return fs.readFileSync(require.resolve('../' + name), 'utf8').split('<style>')[1].split('</style>')[0];
}

function rule(css, selector) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = css.match(new RegExp(escaped + '\\s*\\{([^}]*)\\}'));
    assert.ok(match, 'missing style: ' + selector);
    return Object.fromEntries(match[1].split(';').filter(Boolean).map(pair => {
        const at = pair.indexOf(':');
        return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()];
    }));
}

function rgb(hex) {
    assert.match(hex, /^#[0-9a-f]{6}$/i);
    return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}

function contrast(first, second) {
    function luminance(hex) {
        const values = rgb(hex).map(value => {
            value /= 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
    }
    const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
}

test('section focus colors are distinct and retain readable contrast', () => {
    const iptv = rule(stylesheet('index.html'), '.selected');
    const play = rule(stylesheet('play.html'), 'button:focus');
    const music = rule(stylesheet('tube.html'), '#rows .active');
    const video = rule(stylesheet('tube.html'), 'body.tube-video nav .active,body.tube-video #rows .active');
    for (const entry of [iptv, play, music, video])
        assert.ok(contrast(entry.background, entry.color) >= 4.5, 'selected text remains readable');
    assert.equal(new Set([iptv.background, play.background, music.background, video.background]).size, 4);
    const [ir, ig, ib] = rgb(iptv.background), [pr, pg, pb] = rgb(play.background);
    const [mr, mg, mb] = rgb(music.background), [vr, vg, vb] = rgb(video.background);
    assert.ok(ig > ir && ig > ib, 'IPTV uses lime green');
    assert.ok(pr > pg && pg > pb, 'PLAY uses orange');
    assert.ok(mr > mg && mb > mg, 'music uses a rose red');
    assert.ok(vr > vg && vr > vb, 'video uses red');
});

test('TV sections use the requested names in their navigation and headers', () => {
    const tube = fs.readFileSync(require.resolve('../tube.html'), 'utf8');
    const iptv = fs.readFileSync(require.resolve('../index.html'), 'utf8');
    const play = fs.readFileSync(require.resolve('../play.html'), 'utf8');
    assert.match(tube, /id="music">TUBE\|HAUS MUSIC</);
    assert.match(tube, /id="video">TUBE\|HAUS VIDEO</);
    assert.match(iptv, /IPTV<em>\.ER<\/em>/);
    assert.match(play, /PLAY<span>\.ER<\/span>/);
});

test('the TubeHaus zero shortcut is shown in PLAY.ER and TubeHaus footers', () => {
    const play = fs.readFileSync(require.resolve('../play.html'), 'utf8');
    const tube = fs.readFileSync(require.resolve('../tube.html'), 'utf8');
    assert.match(play, /\[ 0 \]<\/b> TUBE\|HAUS/);
    assert.match(tube, /\[0\] ZPĚT DO IPTV \/ PLAY/);
    assert.match(tube, /\[ 0 \] IPTV \/ PLAY/);
});

test('main TV footers align navigation left and colored controls right', () => {
    const shared=fs.readFileSync(require.resolve('../screen.css'),'utf8');
    assert.match(shared, /\.modeHints\s*\{[^}]*flex-wrap:wrap/);
    assert.match(shared, /\.modeHints \.hintRight\s*\{[^}]*margin-left:auto;text-align:right/);
    for (const name of ['index.html','play.html','tube.html']) {
        const html=fs.readFileSync(require.resolve('../'+name),'utf8');
        assert.match(html, /<link rel="stylesheet" href="screen.css">/);
        assert.match(html, /<footer class="modeHints screenFooter"><span class="hintLeft">[^]*?<\/span><span class="hintRight">/);
    }
});
