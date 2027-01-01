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

function panel({scan} = {}) {
  const nodes = new Map(), calls = [];
  class Element {
    constructor(id = '') { this.id=id; this.children=[]; this.dataset={}; this.style={}; this.classList={toggle(){},contains(){return false;},add(){},remove(){}};
      this.open = id === 'connectBox'; this.hidden=false; this.disabled=false; this.textContent=''; this._value='';
      this.parentElement={classList:{toggle(){}}}; this.listeners={}; }
    get value() { return this._value; }
    set value(v) { this._value=String(v); }
    replaceChildren(...items) { this.children=items; this._value=items[0]?.value || ''; }
    append(...items) { this.children.push(...items); }
    appendChild(item) { this.append(item); return item; }
    addEventListener(type, fn) { this.listeners[type]=fn; }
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
      if (msg.action==='overview') value=view;
      else if (msg.action==='androidDevices') value=scan ? await scan() : found;
      else if (msg.action==='androidStatus') value=null;
      else if (msg.action==='androidTransfer') value={id:'abcdefghij1',index:0,size:1,position:0,duration:100,playing:true,ended:false};
      else if (msg.action==='tvCommand') value={};
      else if (msg.action==='kodiConnect') value={...view,target:msg.id};
      else if (msg.action==='kodiRemove') value=view;
      else throw Error('Unexpected: '+msg.action);
      return {ok:true,value}; }}, permissions:{request:async()=>true},
    storage:{local:{get:async()=>({}),set:async()=>{}},onChanged:{addListener(){}}}};
  const context = {document,chrome,Option,URL,console,confirm:()=>true,setInterval:()=>1,
    setTimeout:()=>1,clearTimeout(){},globalThis:null,...common,...picker,
    deviceURL:x=>x,receiverPort:'receiver'};
  context.globalThis=context;
  context.addEventListener=()=>{};
  vm.runInNewContext(source + '\nglobalThis.__render = render;',context,{filename:'panel.js'});
  return {nodes,calls,view,found,redraw:(v=view)=>context.__render(v),node:id=>document.getElementById(id)};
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
