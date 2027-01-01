'use strict';importScripts('common.js');
const D=chrome.declarativeNetRequest;
const cond={resourceTypes:['main_frame'],isUrlFilterCaseSensitive:true};
const rules=[]; let rid=1;
const domains=['youtube.com','www.youtube.com','m.youtube.com'];
const clean=['si','pp','feature','gclid','fbclid','ab_channel','source_ve_path','embeds_referring_euri','embeds_referring_origin','sqp','rs','c','ved','ei','usg','utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
for(const suffix of ['?yt=','&yt=','?yt|','&yt|','?yt&','&yt&']) rules.push({id:rid++,priority:10,action:{type:'allow'},condition:{...cond,requestDomains:hosts,urlFilter:suffix}});
for(const host of domains) for(const scheme of ['http','https']) for(const path of ['/|','/?','/watch|','/watch?','/playlist|','/playlist?','/results|','/results?','/shorts/','/channel/','/user/','/c/','/@',...['trending','subscriptions','history','library'].flatMap(x=>['/feed/'+x+'|','/feed/'+x+'?'])]) rules.push({id:rid++,priority:1,action:{type:'redirect',redirect:{transform:{scheme:'https',host:'yt.south-fork.uk',queryTransform:{removeParams:clean}}}},condition:{...cond,urlFilter:'|'+scheme+'://'+host+path}});
rules.push({id:rid++,priority:1,action:{type:'redirect',redirect:{transform:{scheme:'https',host:new URL(BASE).hostname,path:'/feed/music',query:'',fragment:''}}},condition:{...cond,requestDomains:['music.youtube.com']}});
// Fast path for unambiguous video links. Navigation handling still covers
// uncommon query parameters and strips any conflicting video ID.
const videoLink = String.raw`^https?://(youtu\.be/|((www\.|m\.)?youtube\.com|www\.youtube-nocookie\.com)/(live|embed|v)/)([A-Za-z0-9_-]{11})/?`;
const videoParam = '(t|start|list|index|si)=[A-Za-z0-9_+.%:-]+';
function directVideoRules(destination){
 return [
  {pattern: videoLink + '$', suffix: String.raw`/watch?v=\5`},
  {pattern: videoLink + String.raw`\?(` + videoParam + '(&' + videoParam + ')*)$',
   suffix: String.raw`/watch?v=\5&\6`}
 ].map(({pattern,suffix}, index)=>({
  id:rid+index,priority:2,
  action:{type:'redirect',redirect:{regexSubstitution:destination+suffix}},
  condition:{...cond,requestDomains:hosts,regexFilter:pattern}
 }));
}
function rulesFor(destination){
 const target=new URL(destination);
 return rules.map(rule=>{
  const transform=rule.action.redirect?.transform;
  return transform?{...rule,action:{type:'redirect',redirect:{transform:{...transform,scheme:target.protocol.slice(0,-1),host:target.hostname,port:target.port}}}}:rule;
 }).concat(directVideoRules(destination));
}
let queue=Promise.resolve();function serial(fn){const p=queue.then(fn);queue=p.catch(console.error);return p;}
async function probe(base){try{const r=await fetch(base+'/api/p/health',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(1800)});const d=await r.json();return r.ok&&d&&typeof d==='object'&&!Array.isArray(d)&&d.ok!==false&&!['error','unhealthy','down','fail'].includes(String(d.status).toLowerCase());}catch{return false;}}
async function sync(check=false, failedOrigin=null){const s=await chrome.storage.local.get({until:0,online:false,checked:0,fallback:true,destination:BASE});if(check||!s.checked){const candidates=(s.fallback?destinations:[BASE]).filter(base=>base!==failedOrigin);
 const results=await Promise.all(candidates.map(probe));
 s.destination=candidates[results.indexOf(true)]||BASE;s.online=results.includes(true);s.checked=Date.now();await chrome.storage.local.set({online:s.online,checked:s.checked,destination:s.destination});}const enabled=!(s.until===-1||s.until>Date.now())&&(!s.fallback||s.online);const existing=await D.getDynamicRules();await D.updateDynamicRules({removeRuleIds:existing.map(r=>r.id),addRules:enabled?rulesFor(s.destination):[]});await chrome.action.setBadgeText({text:enabled?'ON':s.until===-1||s.until>Date.now()?'OFF':'ERR'});return {...s,enabled};}
async function readState(){
 const s=await chrome.storage.local.get({until:0,online:false,checked:0,fallback:true,destination:BASE});
 return {...s,enabled:!(s.until===-1||s.until>Date.now())&&(!s.fallback||s.online)};
}
function refresh(check){return serial(()=>sync(check));}
const resumeAlarm='resume-redirects';
async function scheduleResume(until){
 if(until>Date.now())await chrome.alarms.create(resumeAlarm,{when:until});
 else await chrome.alarms.clear(resumeAlarm);
}
function setMode(until){
 if(!Number.isSafeInteger(until)||until< -1)throw Error('Neplatná doba pozastavení');
 return serial(async()=>{
  await chrome.storage.local.set({until});
  await scheduleResume(until);
  return sync(false);
 });
}
function boot(){
 return serial(async()=>{
  await chrome.alarms.create('health',{periodInMinutes:1});
  await scheduleResume((await readState()).until);
  return sync(true);
 });
}
chrome.runtime.onInstalled.addListener(()=>{chrome.contextMenus.removeAll(()=>{chrome.contextMenus.create({id:'original',title:'ZMRD|HAUS – otevřít originál na YouTube',contexts:['link','page']});});boot().catch(console.error);});chrome.runtime.onStartup.addListener(()=>boot().catch(console.error));chrome.alarms.onAlarm.addListener(alarm=>{
 if(alarm.name==='health')refresh(true).catch(console.error);
 if(alarm.name===resumeAlarm)serial(async()=>{
  const state=await readState();
  // A queued alarm from an earlier pause cannot override a newer mode.
  if(state.until>0&&state.until<=Date.now())await sync(false);
 }).catch(console.error);
});
chrome.contextMenus.onClicked.addListener((i)=>{if(i.menuItemId==='original'){const u=convert(i.linkUrl||i.pageUrl,true);if(u)chrome.tabs.create({url:u});}});
chrome.runtime.onMessage.addListener((m,s,reply)=>{(async()=>{if(m.type==='state')return readState();if(m.type==='probe')return refresh(true);if(m.type==='mode')return setMode(m.until);if(m.type==='fallback')return serial(async()=>{await chrome.storage.local.set({fallback:!!m.value});return sync(true);});if(m.type==='tab'){const tabId=m.tabId??s.tab?.id;if(!Number.isInteger(tabId)||tabId<0)throw Error('Chybí panel');const id=100000+tabId;const old=await D.getSessionRules();const active=old.some(r=>r.id===id);if(!m.read)await D.updateSessionRules({removeRuleIds:[id],addRules:active?[]:[{id,priority:20,action:{type:'allow'},condition:{tabIds:[tabId],resourceTypes:['main_frame'],requestDomains:hosts}}]});return {bypass:m.read?active:!active};}if(m.type==='spa'){const tabId=s.tab?.id;if(!Number.isInteger(tabId))return;const state=await readState();const bypass=(await D.getSessionRules()).some(r=>r.id===100000+tabId);const current=await chrome.tabs.get(tabId);if(state.enabled&&!bypass&&current.url===m.url&&!new URL(m.url).searchParams.has('yt')){const u=convert(m.url,false,0,state.destination);if(u&&u!==m.url)await chrome.tabs.update(tabId,{url:u});}return {};}})().then(reply,e=>reply({error:String(e)}));return true;});
chrome.tabs.onRemoved.addListener(id=>D.updateSessionRules({removeRuleIds:[100000+id]}).catch(console.error));
function handleNavigation(d){if(d.frameId===0&&hosts.includes(new URL(d.url).hostname)){(async()=>{const state=await readState();const bypass=(await D.getSessionRules()).some(r=>r.id===100000+d.tabId);const t=await chrome.tabs.get(d.tabId);if(state.enabled&&!bypass&&t.url===d.url&&!new URL(d.url).searchParams.has('yt')){const u=convert(d.url,false,0,state.destination);if(u)await chrome.tabs.update(d.tabId,{url:u});}})().catch(console.error);}}
chrome.webNavigation.onHistoryStateUpdated.addListener(handleNavigation);
chrome.webNavigation.onCommitted.addListener(handleNavigation);

// Retry once against the newly selected healthy destination.
const recentRetries=new Map();
chrome.tabs.onRemoved.addListener(id=>recentRetries.delete(id));
chrome.webNavigation.onErrorOccurred.addListener(d=>{
 if(d.frameId!==0||d.error==='net::ERR_ABORTED')return;
 const failed=new URL(d.url).origin;
 if(recentRetries.get(d.tabId)>Date.now())return;
 if(!destinations.includes(failed))return;
 (async()=>{
  const previous=await chrome.storage.local.get({fallback:true,destination:BASE,until:0});
  if(!previous.fallback||previous.destination!==failed||previous.until===-1||previous.until>Date.now())return;
  const state=await serial(async()=>{
   const latest=await readState();
   // An earlier failure handler may already have changed the global routing.
   return latest.enabled&&latest.destination===failed?sync(true,failed):latest;
  });
  const next=state.enabled&&state.destination!==failed?convert(d.url,false,0,state.destination):null;
  const tab=await chrome.tabs.get(d.tabId);
  if(next&&(tab.url===d.url||tab.pendingUrl===d.url)){recentRetries.set(d.tabId,Date.now()+10000);await chrome.tabs.update(d.tabId,{url:next});}
 })().catch(console.error);
});
