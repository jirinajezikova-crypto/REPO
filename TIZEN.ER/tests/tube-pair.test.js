'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const template = fs.readFileSync(require.resolve('../tube-pair.js'), 'utf8');
const media = fs.readFileSync(require.resolve('../tube-media.js'), 'utf8');
const marker = 'var bundled = null;';

function run(storage, bundled, options = {}) {
    const script = template.replace(marker, 'var bundled = ' + JSON.stringify(bundled) + ';');
    const localStorage = {
        getItem(key) { if (options.broken) throw Error('storage unavailable'); return storage.get(key) || null; },
        setItem(key, value) { storage.set(key, value); },
    };
    const context = vm.createContext({localStorage, LAN_EPG_BASE: 'http://epg.invalid:58082'});
    vm.runInContext(media, context);
    vm.runInContext(script, context);
}

test('private widget imports pairing once and respects later manual changes', () => {
    const storage = new Map([['tubeBridge', JSON.stringify({address:'http://old.invalid', code:'old'})]]);
    const pair = {id:'build-1', address:'', code:'fictional-key'};
    run(storage, pair);
    assert.deepEqual(JSON.parse(storage.get('tubeBridge')), {address:'http://epg.invalid:58081', code:'fictional-key'});
    storage.set('tubeBridge', JSON.stringify({address:'http://manual.invalid:58081', code:'manual'}));
    run(storage, pair);
    assert.equal(JSON.parse(storage.get('tubeBridge')).code, 'manual');
    run(storage, {id:'build-2', address:'http://other.invalid:58081', code:'new-key'});
    assert.deepEqual(JSON.parse(storage.get('tubeBridge')), {address:'http://other.invalid:58081', code:'new-key'});
});

test('public widgets, invalid pairing and unavailable storage leave settings intact', () => {
    for (const pairing of [null, {id:'x', address:'http://bad.invalid/path', code:'key'},
        {id:'x', address:'', code:'bad/key'}]) {
        const storage = new Map([['tubeBridge', 'existing']]);
        run(storage, pairing);
        assert.equal(storage.get('tubeBridge'), 'existing');
    }
    assert.doesNotThrow(() => run(new Map(), {id:'x', address:'', code:'key'}, {broken:true}));
});

test('a private widget restores pairing when saved settings are missing or corrupt', () => {
    const pair = {id:'build-1', address:'', code:'fictional-key'};
    for (const saved of [null, '{broken', 'null', JSON.stringify({address:'http://bridge.invalid/path', code:'key'})]) {
        const storage = new Map([['tubeBridgeBundle', pair.id]]);
        if (saved !== null) storage.set('tubeBridge', saved);
        run(storage, pair);
        assert.deepEqual(JSON.parse(storage.get('tubeBridge')), {address:'http://epg.invalid:58081', code:'fictional-key'});
    }
});

test('every section loads pairing after bridge helpers and before the section controller', () => {
    for (const [page, controller] of [['index.html','tube-wake.js'], ['play.html','tube-wake.js'], ['tube.html','tube.js']]) {
        const source = fs.readFileSync(require.resolve('../' + page), 'utf8');
        const mediaIndex = source.indexOf('src="tube-media.js"');
        const pairIndex = source.indexOf('src="tube-pair.js"');
        assert.ok(mediaIndex >= 0 && pairIndex > mediaIndex && source.indexOf('src="' + controller + '"') > pairIndex);
    }
});
