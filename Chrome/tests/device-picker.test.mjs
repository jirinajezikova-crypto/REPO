import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const root = new URL('../ZMRD-HAUS-Connect/', import.meta.url);
const asModule = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const picker = await import(asModule(await readFile(new URL('connect-devices.js', root), 'utf8')));
const common = asModule(await readFile(new URL('common.js', root), 'utf8'));
const androidCode = (await readFile(new URL('android-connect.js', root), 'utf8')).replace("'./common.js'", JSON.stringify(common));
const android = await import(asModule(androidCode));

test('one picker distinguishes local Chrome, manually added Kodi, TubeHaus and Samsung', () => {
  const entries = picker.deviceEntries('[ CHROME ] :: A', [{id:'same',name:'SERVER'}], [
    {id:'same',name:'SERVER',kind:'receiver'}, {id:android.samsungCastId,name:'TV',kind:'tv'},
  ]);
  assert.deepEqual(entries.map(x => x.value), ['', 'kodi:same', 'cast:same', 'tv:zmrdSamsungJ6200']);
  assert.equal(entries[1].label, 'SERVER · Kodi');
  assert.match(entries[2].label, /TubeHaus/);
  assert.deepEqual(picker.parseDevice(entries[1].value), {kind:'kodi',id:'same'});
  assert.deepEqual(picker.parseDevice(entries[2].value), {kind:'receiver',id:'same'});
  assert.equal(picker.parseDevice('cast:')['kind'], 'invalid');
});

test('discovery excludes only this Chrome receiver and keeps other compatible devices', async () => {
  const rows = [
    {id:'chrome-self',name:'[ CHROME ] :: SELF',mine:true,remote:true,music:true},
    {id:'chrome-peer',name:'[ CHROME ] :: PEER',mine:true,remote:true,music:true},
    {id:'tube-server',name:'[ TUBE.ER ] :: SERVER',mine:true,remote:true,music:true},
    {id:'tube-server',name:'Duplicate advertisement',mine:true,remote:true,music:true},
    {id:android.samsungCastId,name:'Samsung',mine:true,remote:true,music:true,tv:true},
    {id:'other-user',name:'Other',mine:false,remote:true,music:true},
  ];
  const result = await android.receivers(async () => ({devices:rows}), {selfId:'chrome-self',includeSamsung:true});
  assert.deepEqual(result.map(x => x.id), ['chrome-peer','tube-server',android.samsungCastId]);
  assert.equal(result.at(-1).kind, 'tv');
  assert.deepEqual((await android.receivers(async () => ({devices:rows}))).map(x => x.id),
    ['chrome-self','chrome-peer','tube-server']);
});
