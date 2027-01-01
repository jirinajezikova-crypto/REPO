import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const root = new URL('../ZMRD-HAUS-Connect/', import.meta.url);
const source = (await readFile(new URL('panel.js', root), 'utf8')).replace(/^import .*;\n/gm, '');
const asModule = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const common = await import(asModule(await readFile(new URL('common.js', root), 'utf8')));
const picker = await import(asModule(await readFile(new URL('connect-devices.js', root), 'utf8')));
const tick = () => new Promise(resolve => setImmediate(resolve));

function panel({scan, transfer, status, overview, remove, switchAccount} = {}) {
  const nodes = new Map(), calls = [], intervals = [];
  let now = 0, storageChanged;
  class Element {
    constructor(id = '') { this.id=id; this.children=[]; this.dataset={}; this.style={}; this.classList={toggle(){},contains(){return false;},add(){},remove(){}};
      this.open = id === 'connectBox'; this.hidden=false; this.disabled=false; this.textContent=''; this._value='';
      this.parentElement={classList:{toggle(){}}}; this.listeners={}; }
    get value() { return this._value; }
    set value(v) { this._value=String(v); }
    replaceChildren(...items) { this.children=items; this._value=items[0]?.value || ''; }
    append(...items) { this.children.push(...items); }
    appendChild(item) { this.append(item); return item; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    dispatch(type) { for (const fn of this.listeners[type] || []) fn(); }
    removeAttribute() {} setAttribute() {} querySelector() { return new Element(); }
    focus() {} blur() {} after() {} remove() {}
  }
  class Option { constructor(label, value) { this.text=label; this.value=String(value); } }
  const document = {hidden:false, body:new Element('body'), activeElement:null,
    getElementById(id) { if (!nodes.has(id)) nodes.set(id,new Element(id)); return nodes.get(id); },
    createElement() { return new Element(); }, createTextNode(text) { return {textContent:String(text)}; },
    querySelectorAll() { return []; }};
  const view = {active:'user',localName:'[ CHROME ] :: LOCAL',accounts:[{user:'user'}],
    devices:[{id:'manual-kodi',name:'[ KODI ] :: SERVER'}],target:'',player:{},fx:common.settings()};
  const found = [{id:'tube-server',name:'[ TUBE.ER ] :: SERVER'},
    {id:'android-123',name:'PHONE'}, {id:'zmrdSamsungJ6200',name:'TV',kind:'tv'}];
  const chrome = {runtime:{getManifest:()=>({version:'0.4.73'}),connect:undefined,
    async sendMessage(msg) { calls.push(msg); let value;
      if (msg.action==='overview') value=overview ? await overview(view) : view;
      else if (msg.action==='androidDevices') value=scan ? await scan() : found;
      else if (msg.action==='androidStatus') value=status ? await status(msg) : null;
      else if (msg.action==='androidTransfer') value=transfer ? await transfer(msg) : {id:'abcdefghij1',index:0,size:1,position:0,duration:100,playing:true,ended:false};
      else if (msg.action==='tvCommand') value={};
      else if (msg.action==='kodiConnect') value={...view,target:msg.id};
      else if (msg.action==='kodiRemove') value=remove ? await remove(msg,view) : view;
      else if (msg.action==='switch') value=await switchAccount(msg,view,changes=>storageChanged(changes,'session'));
      else throw Error('Unexpected: '+msg.action);
      return {ok:true,value}; }}, permissions:{request:async()=>true},
    storage:{local:{get:async()=>({}),set:async()=>{}},onChanged:{addListener(fn){storageChanged=fn;}}}};
  const context = {document,chrome,Option,URL,console,confirm:()=>true,
    performance:{now:()=>now},setInterval:fn=>{intervals.push(fn);return intervals.length;},
    setTimeout:()=>1,clearTimeout(){},globalThis:null,...common,...picker,
    deviceURL:x=>x,receiverPort:'receiver'};
  context.globalThis=context;
  context.addEventListener=()=>{};
  vm.runInNewContext(source + '\nglobalThis.__render = render;',context,{filename:'panel.js'});
  return {nodes,calls,view,found,document,advance:ms=>{now+=ms;for(const fn of intervals) fn();},
    sessionChange:changes=>storageChanged(changes,'session'),
    redraw:(v=view)=>context.__render(v),node:id=>document.getElementById(id)};
}

test('Connect picker routes TubeHaus, Samsung and manual Kodi to their correct actions', async () => {
  const p=panel();
  for (let i=0;i<8;i++) await tick();
  const select=p.node('devices');
  assert.deepEqual(select.children.map(x=>x.value), ['', 'kodi:manual-kodi', 'cast:tube-server', 'cast:android-123', 'tv:zmrdSamsungJ6200']);
  select.value='cast:tube-server'; select.onchange();
  assert.equal(p.node('androidBox').hidden,false);
  assert.equal(p.node('tvBox').hidden,true);
  p.node('androidBox').open=false;
  p.redraw();
  assert.equal(p.node('androidBox').open,false);
  await p.node('attach').onclick();
  assert.equal(p.node('androidBox').open,true);
  await p.node('transfer').onclick();
  assert.ok(p.calls.some(x=>x.action==='androidTransfer' && x.id==='tube-server'));
  assert.ok(!p.calls.some(x=>x.action==='kodiConnect'));
  select.value='tv:zmrdSamsungJ6200'; select.onchange();
  assert.equal(p.node('androidBox').hidden,true);
  assert.equal(p.node('tvBox').hidden,false);
  await p.node('transfer').onclick();
  assert.ok(p.calls.some(x=>x.action==='tvCommand' && x.command==='play'));
  select.value='kodi:manual-kodi'; select.onchange();
  await p.node('attach').onclick();
  assert.ok(p.calls.some(x=>x.action==='kodiConnect' && x.id==='manual-kodi' && x.transfer===false));
});

test('both extension surfaces expose one visible device selector', async () => {
  for (const name of ['panel.html','popup.html']) {
    const html=await readFile(new URL(name,root),'utf8');
    assert.match(html, /id="devices"/);
    assert.match(html, /id="androidDevices" hidden/);
    assert.match(html, /id="androidBox" hidden/);
    assert.match(html, /id="tvBox" hidden/);
  }
});

test('changing devices during discovery preserves the choice and releases the scan button', async () => {
  let resolveScan, scans=0;
  const found=[{id:'tube-server',name:'SERVER'}];
  const p=panel({scan:()=>++scans === 1 ? Promise.resolve(found) : new Promise(resolve=>{resolveScan=resolve;})});
  for (let i=0;i<8;i++) await tick();
  const select=p.node('devices');
  select.value='cast:tube-server'; select.onchange();
  p.node('androidScan').onclick();
  await tick();
  assert.equal(p.node('androidScan').disabled,true);
  select.value='kodi:manual-kodi'; select.onchange();
  resolveScan([...found, {id:'new-phone',name:'NOVÝ TELEFON'}]);
  for (let i=0;i<4;i++) await tick();
  assert.equal(select.value,'kodi:manual-kodi');
  assert.ok(select.children.some(x=>x.value==='cast:new-phone'));
  assert.equal(p.node('discoveryStatus').textContent,'Nalezeno zařízení TubeHaus: 2');
  assert.equal(p.node('androidScan').disabled,false);
  assert.equal(p.node('deviceRemove').disabled,false);
});

test('discovery errors remain visible after switching devices', async () => {
  let rejectScan, scans=0;
  const found=[{id:'tube-server',name:'SERVER'}];
  const p=panel({scan:()=>++scans === 1 ? Promise.resolve(found) : new Promise((_,reject)=>{rejectScan=reject;})});
  for (let i=0;i<8;i++) await tick();
  const select=p.node('devices');
  select.value='cast:tube-server'; select.onchange();
  p.node('androidScan').onclick();
  await tick();
  select.value='kodi:manual-kodi'; select.onchange();
  rejectScan(Error('Katalog nedostupný'));
  for (let i=0;i<4;i++) await tick();
  assert.equal(select.value,'kodi:manual-kodi');
  assert.equal(p.node('discoveryStatus').textContent,'Katalog nedostupný');
  assert.equal(p.node('androidScan').disabled,false);
});

test('a discovery failure leaves Chrome and manually added Kodi usable', async () => {
  const p=panel({scan:()=>Promise.reject(Error('Katalog nedostupný'))});
  for (let i=0;i<8;i++) await tick();
  assert.deepEqual(p.node('devices').children.map(x=>x.value), ['', 'kodi:manual-kodi']);
  assert.equal(p.node('discoveryStatus').textContent,'Katalog nedostupný');
  assert.equal(p.node('androidScan').disabled,false);
  p.node('devices').value='kodi:manual-kodi';
  p.node('devices').onchange();
  await p.node('attach').onclick();
  assert.ok(p.calls.some(x=>x.action==='kodiConnect' && x.id==='manual-kodi'));
});

test('a delayed discovery result from the previous account is discarded', async () => {
  const pending=[];
  const p=panel({scan:()=>new Promise(resolve=>pending.push(resolve))});
  for (let i=0;i<8;i++) await tick();
  assert.equal(pending.length,1);
  p.redraw({...p.view, active:'other', accounts:[{user:'other'}]});
  for (let i=0;i<3;i++) await tick();
  assert.equal(pending.length,2);
  pending[0]([{id:'old-device',name:'Old'}]);
  pending[1]([{id:'new-device',name:'New'}]);
  for (let i=0;i<6;i++) await tick();
  const values=p.node('devices').children.map(x=>x.value);
  assert.ok(values.includes('cast:new-device'));
  assert.ok(!values.includes('cast:old-device'));
  assert.equal(p.node('androidScan').disabled,false);
});

test('visible Connect refreshes devices at a bounded interval and stops while hidden', async () => {
  let scans=0;
  const p=panel({scan:async()=>++scans === 1 ? [] : [{id:'new-phone',name:'PHONE'}]});
  for (let i=0;i<8;i++) await tick();
  assert.equal(scans,1);
  p.advance(59000);
  for (let i=0;i<4;i++) await tick();
  assert.equal(scans,1);
  p.advance(1000);
  for (let i=0;i<4;i++) await tick();
  assert.equal(scans,2);
  assert.ok(p.node('devices').children.some(x=>x.value==='cast:new-phone'));
  p.document.hidden=true;
  p.advance(60000);
  for (let i=0;i<4;i++) await tick();
  assert.equal(scans,2);
  p.document.hidden=false;
  p.node('connectBox').open=false;
  p.advance(2000);
  for (let i=0;i<4;i++) await tick();
  assert.equal(scans,2);
  p.node('connectBox').open=true;
  p.node('connectBox').dispatch('toggle');
  for (let i=0;i<4;i++) await tick();
  assert.equal(scans,3);
});

test('a refresh does not block transfer and defers device removal until the command finishes', async () => {
  let scans=0, resolveScan, resolveTransfer;
  const p=panel({scan:()=>++scans === 1 ? Promise.resolve([{id:'tube-server',name:'SERVER'}]) :
    new Promise(resolve=>{resolveScan=resolve;}),
    transfer:()=>new Promise(resolve=>{resolveTransfer=resolve;})});
  for (let i=0;i<8;i++) await tick();
  const select=p.node('devices');
  select.value='cast:tube-server'; select.onchange();
  p.advance(60000);
  await tick();
  assert.equal(p.node('transfer').disabled,false);
  const transferring=p.node('transfer').onclick();
  await tick();
  assert.ok(p.calls.some(x=>x.action==='androidTransfer' && x.id==='tube-server'));
  resolveScan([{id:'new-phone',name:'PHONE'}]);
  for (let i=0;i<4;i++) await tick();
  assert.equal(select.value,'cast:tube-server');
  resolveTransfer({id:'abcdefghij1',index:0,size:1,position:0,duration:100,playing:true,ended:false});
  await transferring;
  for (let i=0;i<4;i++) await tick();
  assert.ok(select.children.some(x=>x.value==='cast:new-phone'));
  assert.ok(!select.children.some(x=>x.value==='cast:tube-server'));
  assert.equal(p.node('androidScan').disabled,false);
});

test('failed automatic discovery retries at a bounded interval and keeps existing devices', async () => {
  let scans=0;
  const p=panel({scan:async()=>{
    if (++scans === 2) throw Error('TubeHaus nedostupný');
    return [{id:'tube-server',name:'SERVER'}];
  }});
  for (let i=0;i<8;i++) await tick();
  p.advance(60000);
  for (let i=0;i<4;i++) await tick();
  assert.equal(p.node('discoveryStatus').textContent,'TubeHaus nedostupný');
  assert.ok(p.node('devices').children.some(x=>x.value==='cast:tube-server'));
  p.advance(59000);
  for (let i=0;i<4;i++) await tick();
  assert.equal(scans,2);
  p.advance(1000);
  for (let i=0;i<4;i++) await tick();
  assert.equal(scans,3);
});

test('a deferred scan and command cannot restore devices from the previous account', async () => {
  const pending=[];
  let scans=0, resolveTransfer;
  const p=panel({scan:()=>++scans === 1 ? Promise.resolve([{id:'tube-server',name:'SERVER'}]) :
    new Promise(resolve=>pending.push(resolve)),
    transfer:()=>new Promise(resolve=>{resolveTransfer=resolve;})});
  for (let i=0;i<8;i++) await tick();
  p.node('devices').value='cast:tube-server'; p.node('devices').onchange();
  p.advance(60000);
  await tick();
  const transferring=p.node('transfer').onclick();
  await tick();
  pending[0]([{id:'old-device',name:'OLD'}]);
  await tick();
  p.redraw({...p.view, active:'other', accounts:[{user:'other'}]});
  for (let i=0;i<3;i++) await tick();
  pending[1]([{id:'new-device',name:'NEW'}]);
  resolveTransfer({id:'abcdefghij1',index:0,size:1,position:0,duration:100,playing:true,ended:false});
  await transferring;
  for (let i=0;i<4;i++) await tick();
  const values=p.node('devices').children.map(x=>x.value);
  assert.ok(values.includes('cast:new-device'));
  assert.ok(!values.includes('cast:old-device'));
  assert.equal(p.node('androidScan').disabled,false);
});

test('a removed device cannot repopulate its status after a late response', async () => {
  let resolveStatus, scans=0;
  const p=panel({scan:async()=>++scans === 1 ? [{id:'tube-server',name:'SERVER'}] : [],
    status:()=>new Promise(resolve=>{resolveStatus=resolve;})});
  for (let i=0;i<8;i++) await tick();
  p.node('devices').value='cast:tube-server'; p.node('devices').onchange();
  await tick();
  p.advance(60000);
  for (let i=0;i<4;i++) await tick();
  resolveStatus({id:'abcdefghij1',title:'OLD',index:0,size:1,position:0,duration:100,playing:true,ended:false});
  for (let i=0;i<4;i++) await tick();
  assert.ok(!p.node('androidStatus').textContent.includes('OLD'));
  assert.equal(p.node('androidBox').hidden,true);
});

test('an account storage change hides stale content and waits for its new overview before discovery', async () => {
  let scans=0, waitOverview=false, resolveOverview;
  const p=panel({scan:async()=>[{id:++scans===1?'old-device':'new-device',name:'DEVICE'}],
    overview:view=>waitOverview ? new Promise(resolve=>{resolveOverview=resolve;}) : view});
  for (let i=0;i<8;i++) await tick();
  assert.equal(scans,1);
  waitOverview=true;
  p.sessionChange({active:{oldValue:'user',newValue:'other'}});
  for (let i=0;i<4;i++) await tick();
  assert.equal(p.node('content').hidden,true);
  assert.equal(scans,1);
  p.advance(60000);
  await tick();
  assert.equal(scans,1);
  resolveOverview({...p.view,active:'other',accounts:[{user:'other'}]});
  for (let i=0;i<6;i++) await tick();
  assert.equal(p.node('content').hidden,false);
  assert.equal(scans,2);
  const values=p.node('devices').children.map(x=>x.value);
  assert.ok(values.includes('cast:new-device'));
  assert.ok(!values.includes('cast:old-device'));
});

test('an old overview already in flight cannot delay refreshing the new account', async () => {
  let requests=0, scans=0, resolveOld;
  const p=panel({scan:async()=>[{id:++scans===1?'old-device':'new-device',name:'DEVICE'}],
    overview:view=>++requests===2 ? new Promise(resolve=>{resolveOld=resolve;}) :
      requests===1 ? view : {...view,active:'other',accounts:[{user:'other'}]}});
  for (let i=0;i<8;i++) await tick();
  p.advance(2000);
  await tick();
  p.sessionChange({active:{oldValue:'user',newValue:'other'}});
  await tick();
  assert.equal(scans,1);
  resolveOld(p.view);
  for (let i=0;i<8;i++) await tick();
  assert.equal(requests,3);
  assert.equal(scans,2);
  assert.equal(p.node('accountLabel').textContent,'other');
});

test('an account change during a receiver command refreshes when the command completes', async () => {
  let resolveTransfer, scans=0, other=false;
  const p=panel({scan:async()=>[{id:++scans===1?'old-device':'new-device',name:'DEVICE'}],
    transfer:()=>new Promise(resolve=>{resolveTransfer=resolve;}),
    overview:view=>other ? {...view,active:'other',accounts:[{user:'other'}]} : view});
  for (let i=0;i<8;i++) await tick();
  p.node('devices').value='cast:old-device'; p.node('devices').onchange();
  const transferring=p.node('transfer').onclick();
  await tick();
  other=true;
  p.sessionChange({active:{oldValue:'user',newValue:'other'}});
  await tick();
  assert.equal(scans,1);
  assert.equal(p.node('content').hidden,true);
  resolveTransfer({id:'abcdefghij1',index:0,size:1,position:0,duration:100,playing:true,ended:false});
  await transferring;
  for (let i=0;i<8;i++) await tick();
  assert.equal(scans,2);
  assert.equal(p.node('accountLabel').textContent,'other');
  assert.equal(p.node('content').hidden,false);
});

test('a new epoch for the same account refreshes its receiver list', async () => {
  let scans=0;
  const p=panel({scan:async()=>[{id:++scans===1?'old-device':'new-device',name:'DEVICE'}]});
  for (let i=0;i<8;i++) await tick();
  p.sessionChange({epoch:{oldValue:'one',newValue:'two'}});
  for (let i=0;i<8;i++) await tick();
  const values=p.node('devices').children.map(x=>x.value);
  assert.equal(scans,2);
  assert.ok(values.includes('cast:new-device'));
  assert.ok(!values.includes('cast:old-device'));
});

test('a failed account overview keeps stale content hidden until retry succeeds', async () => {
  let scans=0, other=false, fail=false;
  const p=panel({scan:async()=>[{id:++scans===1?'old-device':'new-device',name:'DEVICE'}],
    overview:view=>{if(fail) throw Error('Nepodařilo se načíst účet');
      return other ? {...view,active:'other',accounts:[{user:'other'}]} : view;}});
  for (let i=0;i<8;i++) await tick();
  other=true; fail=true;
  p.sessionChange({active:{oldValue:'user',newValue:'other'}});
  for (let i=0;i<6;i++) await tick();
  assert.equal(p.node('content').hidden,true);
  assert.equal(scans,1);
  assert.equal(p.node('status').textContent,'Nepodařilo se načíst účet');
  fail=false;
  p.advance(2000);
  for (let i=0;i<8;i++) await tick();
  assert.equal(p.node('content').hidden,false);
  assert.equal(p.node('accountLabel').textContent,'other');
  assert.equal(scans,2);
});

test('a stale direct action cannot replace the confirmed account after a storage change', async () => {
  let resolveRemove, other=false;
  const p=panel({remove:(_msg,view)=>new Promise(resolve=>{resolveRemove=()=>resolve(view);}),
    overview:view=>other ? {...view,active:'other',accounts:[{user:'other'}]} : view});
  for (let i=0;i<8;i++) await tick();
  p.node('devices').value='kodi:manual-kodi'; p.node('devices').onchange();
  const removing=p.node('deviceRemove').onclick();
  await tick();
  other=true;
  p.sessionChange({active:{oldValue:'user',newValue:'other'}});
  await tick();
  resolveRemove();
  await removing;
  for (let i=0;i<8;i++) await tick();
  assert.equal(p.node('accountLabel').textContent,'other');
  assert.equal(p.node('content').hidden,false);
});

test('switching accounts from this panel completes after its own session event', async () => {
  let other=false, scans=0;
  const p=panel({scan:async()=>[{id:++scans===1?'old-device':'new-device',name:'DEVICE'}],
    switchAccount:async (_msg,view,changed)=>{
      other=true;
      changed({active:{oldValue:'user',newValue:'other'},epoch:{oldValue:'one',newValue:'two'}});
      return {...view,active:'other',accounts:[{user:'other'}]};
    },overview:view=>other ? {...view,active:'other',accounts:[{user:'other'}]} : view});
  for (let i=0;i<8;i++) await tick();
  p.node('accounts').value='other';
  p.node('accounts').onchange();
  for (let i=0;i<12;i++) await tick();
  assert.equal(p.node('accountLabel').textContent,'other');
  assert.equal(p.node('content').hidden,false);
  assert.equal(scans,2);
  assert.ok(p.node('devices').children.some(x=>x.value==='cast:new-device'));
});
