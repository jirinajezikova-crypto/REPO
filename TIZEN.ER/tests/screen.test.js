'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function screen(width, height, legacyViewport = false) {
    const style = {}, listeners = {};
    const window = {innerWidth: legacyViewport ? 0 : width, innerHeight: legacyViewport ? 0 : height,
        addEventListener(name, fn) { listeners[name] = fn; }};
    const document = {documentElement: {clientWidth: width, clientHeight: height},
        getElementById(id) { assert.equal(id, 'tvCanvas'); return {style}; }};
    vm.runInNewContext(fs.readFileSync(require.resolve('../screen.js'), 'utf8'), {window, document});
    return {style, document, window, listeners};
}

function fitted(style) {
    const scale = style.transform === 'none' ? 1 : Number(style.transform.slice(6, -1));
    return {left: parseFloat(style.left), top: parseFloat(style.top), width: 1280 * scale, height: 720 * scale};
}

test('the TV canvas covers 16:9 viewports and stays within narrower or wider viewports', () => {
    for (const [width, height, left, top, fittedWidth, fittedHeight] of [
        [1280, 720, 0, 0, 1280, 720],
        [1920, 1080, 0, 0, 1920, 1080],
        [960, 540, 0, 0, 960, 540],
        [1024, 768, 0, 96, 1024, 576],
        [1440, 720, 80, 0, 1280, 720],
    ]) {
        const {style} = screen(width, height, width === 1280);
        assert.deepEqual(fitted(style), {left, top, width: fittedWidth, height: fittedHeight});
        assert.equal(style.webkitTransform, style.transform);
    }
    const unusual = fitted(screen(1980, 1024).style);
    assert.ok(Math.abs(unusual.height - 1024) < 0.01);
    assert.ok(Math.abs(unusual.width / unusual.height - 16 / 9) < 0.001);
    assert.ok(Math.abs(unusual.left * 2 + unusual.width - 1980) < 0.01);
});

test('opening the TV keyboard does not shrink the menus; actual viewport changes are applied', () => {
    const {style, document, window, listeners} = screen(1920, 1080);
    document.activeElement = {tagName: 'INPUT'};
    window.innerHeight = 620;
    listeners.resize();
    assert.equal(fitted(style).height, 1080);
    window.innerHeight = 1080;
    document.activeElement = {tagName: 'BUTTON'};
    listeners.resize();
    assert.equal(fitted(style).height, 1080);

    window.innerWidth = 1280;
    window.innerHeight = 720;
    listeners.pageshow();
    assert.deepEqual(fitted(style), {left: 0, top: 0, width: 1280, height: 720});
});
