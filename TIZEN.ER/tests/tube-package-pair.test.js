'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const test = require('node:test');
const vm = require('node:vm');

test('a personalized widget restores pairing and receives a phone selection', () => {
    const root = path.resolve(__dirname, '../..');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tizen-pair-test-'));
    try {
        const widget = execFileSync('python3', [path.join(root, 'tools/build_wgt.py'), '--out-dir', dir], {encoding:'utf8'}).trim();
        const config = path.join(dir, 'bridge.json'), output = path.join(dir, 'private.wgt');
        fs.writeFileSync(config, JSON.stringify({key:'fixture-key', account:['fixture-user','fixture-password']}));
        execFileSync('python3', [path.join(root, 'tools/pair_tubehaus.py'), '--widget', widget, '--config', config,
            '--out', output, '--address', 'http://bridge.invalid:58081']);
        const extract = 'import sys,zipfile,pathlib\nwith zipfile.ZipFile(sys.argv[1]) as z:\n for n in ("tube-media.js","tube-pair.js","tube-wake.js"):\n  pathlib.Path(sys.argv[2],n).write_bytes(z.read(n))';
        execFileSync('python3', ['-c', extract, output, dir]);
        const storage = new Map(), timers = new Map(), pending = [], handoffs = [];
        let nextTimer = 0;
        const listeners = {addEventListener() {}, removeEventListener() {}};
        const context = vm.createContext({
            document: {...listeners, hidden:false}, window: listeners,
            localStorage: {getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value)},
            setTimeout(fn, ms) { timers.set(++nextTimer, {fn, ms}); return nextTimer; },
            clearTimeout(id) { timers.delete(id); },
            XMLHttpRequest: function () {
                this.open = (_method, url) => { this.url = url; };
                this.send = () => pending.push(this);
                this.abort = () => {};
            },
        });
        for (const name of ['tube-media.js', 'tube-pair.js']) vm.runInContext(fs.readFileSync(path.join(dir, name), 'utf8'), context);
        storage.delete('tubeBridge');
        vm.runInContext(fs.readFileSync(path.join(dir, 'tube-pair.js'), 'utf8'), context);
        vm.runInContext(fs.readFileSync(path.join(dir, 'tube-wake.js'), 'utf8'), context);
        context.tubeWake.start(value => { handoffs.push(value); return true; });
        const scheduled = [...timers].find(([, timer]) => timer.ms === 80);
        assert.ok(scheduled, 'the restored pairing starts the phone listener');
        timers.delete(scheduled[0]);
        scheduled[1].fn();
        assert.equal(pending.length, 1);
        assert.equal(pending[0].url, 'http://bridge.invalid:58081/fixture-key/cast/wait?since=-1&music=1&compact=1');
        pending[0].status = 200;
        pending[0].responseText = JSON.stringify({seq:1, cmds:[{cmd:{type:'play', id:'abcdefghi01'}}]});
        pending[0].onload();
        assert.equal(handoffs.length, 1);
        assert.equal(handoffs[0].events[0].cmd.id, 'abcdefghi01');
    } finally {
        fs.rmSync(dir, {recursive:true, force:true});
    }
});
