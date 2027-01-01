'use strict';importScripts('common.js','device.js');
const D=chrome.declarativeNetRequest;
const deviceSettings={mode:'browser',endpoint:''};
const stateDefaults={until:0,online:false,checked:0,fallback:true,keepGoogleResults:false,destination:BASE,
 device:deviceSettings,deviceProfiles:{}};
const devicePage=()=>chrome.runtime.getURL('device-send.html');
const pendingDevice=new Map();
const googlePreviews=new Map();
const googleLinkIntents=new Map();

function isEnabled(s){
 return !(s.until===-1||s.until>Date.now())&&(s.device.mode!=='browser'||!s.fallback||s.online);
}
const cond={resourceTypes:['main_frame'],isUrlFilterCaseSensitive:true};
const rules=[]; let rid=1;
const domains=['youtube.com','www.youtube.com','m.youtube.com'];
const clean=['si','pp','feature','gclid','fbclid','ab_channel','source_ve_path','embeds_referring_euri','embeds_referring_origin','sqp','rs','c','ved','ei','usg','utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
for(const suffix of ['?yt=','&yt=','?yt|','&yt|','?yt&','&yt&']) rules.push({id:rid++,priority:10,action:{type:'allow'},condition:{...cond,requestDomains:hosts,urlFilter:suffix}});
for(const host of domains) for(const scheme of ['http','https']) for(const path of ['/|','/?','/watch|','/watch?','/playlist|','/playlist?','/results|','/results?','/shorts/','/channel/','/user/','/c/','/@',...['trending','subscriptions','history','library'].flatMap(x=>['/feed/'+x+'|','/feed/'+x+'?'])]) rules.push({id:rid++,priority:1,action:{type:'redirect',redirect:{transform:{scheme:'https',host:'yt.south-fork.uk',queryTransform:{removeParams:clean}}}},condition:{...cond,urlFilter:'|'+scheme+'://'+host+path}});
rules.push({id:rid++,priority:1,action:{type:'redirect',redirect:{transform:{scheme:'https',host:new URL(BASE).hostname,path:'/feed/music',query:'',fragment:''}}},condition:{...cond,requestDomains:['music.youtube.com']}});
// Split short links and YouTube paths so Chrome compiles small expressions.
const videoPaths=[
 String.raw`youtu\.be/`,
 String.raw`(?:www\.|m\.)?youtube\.com/(?:live|embed|v)/`,
 String.raw`www\.youtube-nocookie\.com/embed/`
];
const videoQuery=String.raw`\?((?:(?:t|start|list|index|si)=[^&#]+&)*(?:t|start|list|index|si)=[^&#]+)$`;
const directVideoPatterns=videoPaths.flatMap(path=>{
 const base='^https?://'+path+'([A-Za-z0-9_-]{11})/?';
 return [{pattern:base+'$',suffix:String.raw`/watch?v=\1`},
         {pattern:base+videoQuery,suffix:String.raw`/watch?v=\1&\2`}];
});
let supportedDirectVideoPatterns;
function checkDirectVideoPatterns(){
 // A rejected fast path is still handled after navigation by convert().
 if(!supportedDirectVideoPatterns)supportedDirectVideoPatterns=Promise.all(
  directVideoPatterns.map(async ({pattern}, index)=>{
   try{
    const result=await D.isRegexSupported({regex:pattern,isCaseSensitive:true,requireCapturing:true});
    return result.isSupported===true?index:-1;
   }catch{return -1;}
  })
 );
 return supportedDirectVideoPatterns;
}
async function rulesFor(destination){
 const target=new URL(destination);
 const ordinary=rules.map(rule=>{
  const transform=rule.action.redirect?.transform;
  return transform?{...rule,action:{type:'redirect',redirect:{transform:{...transform,scheme:target.protocol.slice(0,-1),host:target.hostname,port:target.port}}}}:rule;
 });
 const indices=await checkDirectVideoPatterns();
 return ordinary.concat(indices.filter(index=>index!==-1).map(index=>{
  const {pattern,suffix}=directVideoPatterns[index];
  return {id:rid+index,priority:2,
   action:{type:'redirect',redirect:{regexSubstitution:destination+suffix}},
   condition:{...cond,requestDomains:hosts,regexFilter:pattern}};
 }));
}
let queue=Promise.resolve();function serial(fn){const p=queue.then(fn);queue=p.catch(console.error);return p;}
async function probe(base){try{const r=await fetch(base+'/api/p/health',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(1800)});const d=await r.json();return r.ok&&d&&typeof d==='object'&&!Array.isArray(d)&&d.ok!==false&&!['error','unhealthy','down','fail'].includes(String(d.status).toLowerCase());}catch{return false;}}
// Unknown after a worker restart: reconcile persistent Chrome rules once.
let appliedDestination;
async function applyRoutingRules(destination){
 if(appliedDestination===destination)return;
 const existing=await D.getDynamicRules();
 if(existing.length||destination!==null){
  const addRules=destination===null?[]:await rulesFor(destination);
  await D.updateDynamicRules({removeRuleIds:existing.map(rule=>rule.id),addRules});
 }
 appliedDestination=destination;
}
async function sync(check=false, failedOrigin=null){
 const s=await chrome.storage.local.get(stateDefaults);
 const checkNeeded=check||!s.checked;
 if(checkNeeded){
  const candidates=(s.fallback?destinations:[BASE]).filter(base=>base!==failedOrigin);
  const results=await Promise.all(candidates.map(probe));
  s.destination=candidates[results.indexOf(true)]||BASE;
  s.online=results.includes(true);
  s.checked=Date.now();
 }
 const enabled=isEnabled(s);
 await applyRoutingRules(enabled&&s.device.mode==='browser'?s.destination:null);
 if(checkNeeded)await chrome.storage.local.set({online:s.online,checked:s.checked,destination:s.destination});
 await chrome.action.setBadgeText({text:enabled?'ON':s.until===-1||s.until>Date.now()?'OFF':'ERR'});
 return {...s,enabled};
}
async function readState(){
 const s=await chrome.storage.local.get(stateDefaults);
 const deviceProfiles={...s.deviceProfiles};
 // Keep the previously selected endpoint when upgrading from a single saved target.
 if(s.device.mode!=='browser'&&s.device.endpoint&&!deviceProfiles[s.device.mode])
  deviceProfiles[s.device.mode]=s.device.endpoint;
 return {...s,deviceProfiles,enabled:isEnabled(s)};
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
const sendMenuModes={'send-link-kodi':'kodi','send-link-tv':'tv'};
const linkPatterns=[
 '*://*.youtube.com/*','*://youtu.be/*','*://www.youtube-nocookie.com/*',
 ...destinations.map(base=>{const url=new URL(base);return url.protocol+'//'+url.hostname+'/*';}),
 ...googleSearchHosts.map(host=>'https://'+host+'/url*')
];
chrome.runtime.onInstalled.addListener(()=>{
 chrome.contextMenus.removeAll(()=>{
  chrome.contextMenus.create({id:'original',title:'ZMRD|HAUS – otevřít originál na YouTube',contexts:['link','page']});
  for(const [id,mode] of Object.entries(sendMenuModes)){
   chrome.contextMenus.create({id,title:mode==='kodi'?'Poslat odkaz do Kodi':'Poslat odkaz na Samsung',
    contexts:['link'],targetUrlPatterns:linkPatterns});
  }
 });
 boot().catch(console.error);
});
chrome.runtime.onStartup.addListener(()=>boot().catch(console.error));chrome.alarms.onAlarm.addListener(alarm=>{
 if(alarm.name==='health')refresh(true).catch(console.error);
 if(alarm.name===resumeAlarm)serial(async()=>{
  const state=await readState();
  // A queued alarm from an earlier pause cannot override a newer mode.
  if(state.until>0&&state.until<=Date.now())await sync(false);
 }).catch(console.error);
});
chrome.contextMenus.onClicked.addListener(info=>{
 if(info.menuItemId==='original'){
  const url=convert(info.linkUrl||info.pageUrl,true);
  if(url)chrome.tabs.create({url}).catch(console.error);
  return;
 }
 if(!Object.hasOwn(sendMenuModes,info.menuItemId)||!info.linkUrl)return;
 sendContextLink(sendMenuModes[info.menuItemId],info.linkUrl).catch(error=>{
  const query=new URLSearchParams({notice:'Odeslání se nepodařilo: '+error.message});
  chrome.tabs.create({url:devicePage()+'?'+query}).catch(console.error);
 });
});
chrome.runtime.onMessage.addListener((m,s,reply)=>{(async()=>{if(m.type==='state')return readState();if(m.type==='kodiControl')return controlKodi(m,s);if(m.type==='googleLink')return sendGoogleLink(m,s);if(m.type==='deviceSettings')return saveDevice(m,s);if(m.type==='routeTarget')return setRouteTarget(m,s);if(m.type==='deviceProbe')return probeDevice(m,s);if(m.type==='deviceDispatch')return dispatchDevice(m,s);if(m.type==='deviceSendNow')return sendDeviceNow(m,s);if(m.type==='probe')return refresh(true);if(m.type==='mode')return setMode(m.until);if(m.type==='fallback')return serial(async()=>{await chrome.storage.local.set({fallback:!!m.value});return sync(true);});if(m.type==='tab'){const tabId=m.tabId??s.tab?.id;if(!Number.isInteger(tabId)||tabId<0)throw Error('Chybí panel');const id=100000+tabId;const old=await D.getSessionRules();const active=old.some(r=>r.id===id);if(!m.read)await D.updateSessionRules({removeRuleIds:[id],addRules:active?[]:[{id,priority:20,action:{type:'allow'},condition:{tabIds:[tabId],resourceTypes:['main_frame'],requestDomains:hosts}}]});return {bypass:m.read?active:!active};}if(m.type==='spa'){const tabId=s.tab?.id;if(!Number.isInteger(tabId))return;const state=await readState();const bypass=(await D.getSessionRules()).some(r=>r.id===100000+tabId);const current=await chrome.tabs.get(tabId);if(state.enabled&&state.device.mode==='browser'&&!bypass&&current.url===m.url&&!new URL(m.url).searchParams.has('yt')){const u=convert(m.url,false,0,state.destination);if(u&&u!==m.url)await chrome.tabs.update(tabId,{url:u});}return {};}})().then(reply,e=>reply({error:String(e)}));return true;});
chrome.tabs.onRemoved.addListener(id=>D.updateSessionRules({removeRuleIds:[100000+id]}).catch(console.error));
function saveDevice(message,sender){
 if(sender.url!==chrome.runtime.getURL('popup.html'))throw Error('Nastavení je dostupné jen z nabídky doplňku.');
 const mode=message.mode;
 if(!['browser','kodi','tv'].includes(mode))throw Error('Neplatný cíl přehrávání.');
 return serial(async()=>{
  let device=deviceSettings;
  if(mode!=='browser'){
   const {endpoint,permission}=deviceEndpoint(message.endpoint);
   if(!await chrome.permissions.contains({origins:[permission]}))throw Error('Přístup k zařízení nebyl povolen.');
   device={mode,endpoint};
  }
  const previous=await readState();
  const profiles=previous.deviceProfiles;
  const {deviceCredentials,credentialsByTarget}=await chrome.storage.session.get({
   deviceCredentials:{},credentialsByTarget:{}
  });
  if(previous.device.mode!=='browser'&&(deviceCredentials.user||deviceCredentials.password)){
   credentialsByTarget[previous.device.mode]={endpoint:previous.device.endpoint,...deviceCredentials};
  }
  if(mode!=='browser'){
   if(profiles[mode]!==device.endpoint||message.clearCredentials)delete credentialsByTarget[mode];
   if(!message.clearCredentials&&(message.user||message.password)){
    credentialsByTarget[mode]={endpoint:device.endpoint,user:String(message.user||''),
     password:String(message.password||'')};
   }
   profiles[mode]=device.endpoint;
  }
  await chrome.storage.session.set({credentialsByTarget,deviceCredentials:{}});
  const active=message.profileOnly&&previous.device.mode!==mode?previous.device:device;
  await chrome.storage.local.set({device:active,deviceProfiles:profiles});
  return sync(false);
 });
}

function setRouteTarget(message,sender){
 if(sender.url!==chrome.runtime.getURL('popup.html'))throw Error('Cíl lze změnit jen z nabídky doplňku.');
 const mode=message.mode;
 if(!['browser','kodi','tv'].includes(mode))throw Error('Neplatný cíl přehrávání.');
 return serial(async()=>{
  const state=await readState();
  const endpoint=state.deviceProfiles[mode]||'';
  if(mode!=='browser'){
   if(!endpoint)throw Error('Nejdřív ulož adresu zařízení.');
   if(!await chrome.permissions.contains({origins:[deviceEndpoint(endpoint).permission]}))
    throw Error('Chrome nemá přístup k cíli. Povol přístup v nastavení zařízení.');
  }
  await chrome.storage.local.set({device:{mode,endpoint},deviceProfiles:state.deviceProfiles});
  return sync(false);
 });
}

async function credentialsFor(device, active){
 const {deviceCredentials,credentialsByTarget}=await chrome.storage.session.get({
  deviceCredentials:{},credentialsByTarget:{}
 });
 const saved=credentialsByTarget[device.mode];
 if(saved?.endpoint===device.endpoint)return saved;
 return device.mode===active.mode&&device.endpoint===active.endpoint?deviceCredentials:{};
}

async function probeDevice(message,sender){
 if(sender.url!==chrome.runtime.getURL('popup.html'))throw Error('Test je dostupný jen z nabídky doplňku.');
 if(!['kodi','tv'].includes(message.mode))throw Error('Vyber zařízení.');
 const device={mode:message.mode,endpoint:deviceEndpoint(message.endpoint).endpoint};
 const credentials=message.clearCredentials?{}:message.user||message.password?
  {user:String(message.user||''),password:String(message.password||'')}:
  await credentialsFor(device,(await readState()).device);
 await pingDevice(device,credentials);
 if(device.mode==='tv')return {ok:true,tvConnected:await tvConnection(device,credentials)};
 await checkKodiAddon(device,credentials);
 return {ok:true};
}

const deviceSends=new Map();
function queueDeviceSend(device, playback, validate){
 const key=device.endpoint;
 const previous=deviceSends.get(key);
 const current={};
 const isLatest=()=>deviceSends.get(key)===current;
 const send=(previous?.done||Promise.resolve()).then(async()=>{
  const state=await readState();
  if(!isLatest()||!await validate(state)||!isLatest())
   throw Error('Odeslání bylo nahrazeno novějším výběrem nebo změnou nastavení.');
  const credentials=await credentialsFor(device,state.device);
  if(!isLatest())throw Error('Odeslání bylo nahrazeno novějším výběrem.');
  await openOnDevice(device,playback,credentials);
  if(device.mode==='kodi')await chrome.storage.session.set({
   kodiLastDispatch:{endpoint:device.endpoint,at:Date.now()}
  }).catch(()=>{});
  return 'Příkaz byl přijat: '+(device.mode==='kodi'?'Kodi':'Samsung TV')+'.';
 });
 const cleanup=()=>{if(isLatest())deviceSends.delete(key);};
 current.done=send.then(cleanup,cleanup);
 deviceSends.set(key,current);
 return send;
}

async function dispatchDevice(message,sender){
 const tabId=sender.tab?.id;
 const pending=pendingDevice.get(tabId);
 if(!pending||pending.ticket!==message.ticket||sender.url?.split('#')[0]!==devicePage())
  return {message:'Tento odkaz již není připravený k odeslání.'};
 pendingDevice.delete(tabId);
 const fallbackLink=pending.browserLink;
 try{
  const result=await queueDeviceSend(pending,pending.playback,async state=>{
   if(!state.enabled||state.device.mode!==pending.mode||state.device.endpoint!==pending.endpoint)return false;
   const tab=await chrome.tabs.get(tabId);
   const landing=devicePage()+'#'+pending.ticket;
   return tab.url===landing&&(!tab.pendingUrl||tab.pendingUrl===landing);
  });
  return {message:result,fallbackLink};
 }catch(error){return {message:'Odeslání se nepodařilo: '+error.message,fallbackLink};}
}

async function sendContextLink(mode,raw){
 const state=await readState();
 const endpoint=state.deviceProfiles[mode];
 if(!endpoint)throw Error('Nejdřív ulož adresu zařízení v nabídce doplňku.');
 const playback=deviceMedia(searchResultLink(raw),mode,{manual:true});
 if(!playback)throw Error('Odkaz nevede na podporované video, skladbu nebo playlist.');
 await queueDeviceSend({mode,endpoint},playback,current=>current.deviceProfiles[mode]===endpoint);
}

async function sendDeviceNow(message,sender){
 if(sender.url!==chrome.runtime.getURL('popup.html'))throw Error('Odeslání je dostupné jen z nabídky doplňku.');
 const {mode,url,time,tabId}=message;
 if(!['kodi','tv'].includes(mode)||!Number.isInteger(tabId)||tabId<0)throw Error('Vyber zařízení a otevři video.');
 const endpoint=(await readState()).deviceProfiles[mode];
 if(!endpoint)throw Error('Nejdřív ulož adresu zařízení.');
 const playback=deviceMedia(googlePreviewLink(url)||url,mode,{manual:true,time});
 if(!playback)throw Error('Na této stránce není podporovaná skladba, klip nebo playlist.');
 const result=await queueDeviceSend({mode,endpoint},playback,async state=>{
  const tab=await chrome.tabs.get(tabId);
  return tab.active&&tab.url===url&&state.deviceProfiles[mode]===endpoint;
 });
 return {message:result};
}

let kodiSelection;
async function controlKodi(message,sender){
 if(sender.url!==chrome.runtime.getURL('popup.html'))throw Error('Ovládání je dostupné jen z nabídky doplňku.');
 const state=await readState();
 const endpoint=state.deviceProfiles.kodi;
 if(!endpoint)throw Error('Nejdřív ulož adresu Kodi.');
 const device={mode:'kodi',endpoint};
 const credentials=await credentialsFor(device,state.device);
 const call=(method,params)=>deviceRpc(device,method,params,credentials);
 const {action,value,token}=message;
 if(action==='volume'&&Number.isInteger(value)&&value>=0&&value<=100)
  return {volume:await call('Application.SetVolume',{volume:value})};
 if(action==='mute'&&typeof value==='boolean')
  return {muted:await call('Application.SetMute',{mute:value})};
 if(['playPause','previous','next'].includes(action)){
  const playerid=await kodiPlayer(device,credentials);
  if(playerid===null)throw Error('Kodi nic nepřehrává.');
  if(action==='playPause')return call('Player.PlayPause',{playerid,play:'toggle'});
  return call('Player.GoTo',{playerid,to:action});
 }
 if(action==='seek'){
  const selection=kodiSelection;
  if(!selection||selection.endpoint!==endpoint||selection.token!==token||
     !Number.isInteger(value)||value<0||value>=selection.duration)throw Error('Obnov časovou osu Kodi.');
  const playerid=await kodiPlayer(device,credentials);
  if(playerid!==selection.playerid||await kodiPlayingFile(device,credentials,playerid)!==selection.file)
   throw Error('Kodi už přehrává jinou položku.');
  const result=await call('Player.Seek',{playerid,value:{time:kodiTime(value)}});
  return {time:kodiSeconds(result.time)};
 }
 if(action!=='state')throw Error('Neplatný příkaz Kodi.');
 const [audio,playerid]=await Promise.all([
  call('Application.GetProperties',{properties:['volume','muted']}),kodiPlayer(device,credentials)
 ]);
 let player=null;
 if(playerid!==null){
  const [timing,file]=await Promise.all([
   call('Player.GetProperties',{playerid,properties:['time','totaltime','canseek','speed']}).catch(()=>null),
   kodiPlayingFile(device,credentials,playerid).catch(()=>'')
  ]);
  const timeKnown=!!(timing?.time&&timing?.totaltime);
  const duration=kodiSeconds(timing?.totaltime);
  const seekable=timeKnown&&timing.canseek===true&&duration>0&&!!file;
  const previous=kodiSelection;
  kodiSelection=seekable?{endpoint,playerid,file,duration,
   token:previous?.endpoint===endpoint&&previous.playerid===playerid&&previous.file===file?
    previous.token:crypto.randomUUID()}:null;
  player={time:kodiSeconds(timing?.time),duration,timeKnown,
   speed:Number.isFinite(timing?.speed)?timing.speed:null,token:kodiSelection?.token||''};
 }else kodiSelection=null;
 return {volume:audio.volume,muted:audio.muted,player};
}

async function googleFrameUrl(d){
 const frame=await chrome.webNavigation.getFrame({tabId:d.tabId,frameId:0,
  ...(d.documentId?{documentId:d.documentId}:{})});
 return frame?.documentLifecycle==='active'?frame.url:'';
}

async function sendFromGoogle(d,state,playback,preview,isCurrent=()=>true){
 try{
  if(!isCurrent())return {handled:true};
  await queueDeviceSend(state.device,playback,async latest=>{
   if(!isCurrent()||!latest.enabled||(!preview&&!latest.keepGoogleResults)||latest.device.mode!==state.device.mode||
      latest.device.endpoint!==state.device.endpoint||
      (await D.getSessionRules()).some(r=>r.id===100000+d.tabId))return false;
   return await googleFrameUrl(d)===d.url&&isCurrent();
  });
  if(isCurrent())await chrome.storage.session.remove('googleSendError').catch(()=>{});
  return {handled:true};
 }catch(error){
  if(!isCurrent())return {handled:true};
  const message='Odeslání se nepodařilo: '+error.message;
  await chrome.storage.session.set({googleSendError:message}).catch(()=>{});
  return {handled:true,notice:message};
 }
}

async function sendGoogleLink(message,sender){
 if(sender.frameId!==0||!Number.isInteger(sender.tab?.id)||!isGoogleResults(new URL(sender.url)))return {handled:false};
 const url=googlePreviewLink(message.url)||searchResultLink(message.url);
 if(!deviceMedia(url,'kodi')&&!deviceMedia(url,'tv'))return {handled:false};
 const tabId=sender.tab.id, intent={};
 googleLinkIntents.set(tabId,intent);
 const current=()=>googleLinkIntents.get(tabId)===intent;
 try{
  const state=await readState();
  if(!current())return {handled:true};
  if(!state.keepGoogleResults||!state.enabled||state.device.mode==='browser'||
     (await D.getSessionRules()).some(r=>r.id===100000+tabId))return {handled:false};
  if(!current())return {handled:true};
  const playback=deviceMedia(url,state.device.mode);
  if(!playback)return {handled:false};
  return await sendFromGoogle({tabId,documentId:sender.documentId,url:sender.url},state,playback,false,current);
 }finally{
  if(current())googleLinkIntents.delete(tabId);
 }
}

function handleNavigation(d, early){
 if(d.frameId!==0)return;
 const preview=googlePreviewLink(d.url);
 if(preview&&(early||d.transitionQualifiers?.includes('forward_back')||
             d.documentLifecycle&&d.documentLifecycle!=='active'))return;
 const mediaUrl=preview||searchResultLink(d.url);
 if(!mediaUrl)return;
 let url;
 try{url=new URL(mediaUrl)}catch{return;}
 const wrapped=mediaUrl!==d.url;
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password||
   (!hosts.includes(url.hostname)&&!destinations.includes(url.origin))||url.searchParams.has('yt'))return;
 (async()=>{
  const state=await readState();
  if(!state.enabled||((early||(wrapped&&!preview))&&state.device.mode==='browser')||
    (await D.getSessionRules()).some(r=>r.id===100000+d.tabId))return;
  const tab=await chrome.tabs.get(d.tabId);
  let currentUrl=tab.url;
  if(preview&&!currentUrl&&!tab.pendingUrl){
   // The Tabs API hides Google URLs without a host grant. Check the main
   // document reported by webNavigation without adding another permission.
   currentUrl=await googleFrameUrl(d);
  }
  // Early navigation can be replaced only if Chrome still reports this exact pending URL.
  if(early?tab.pendingUrl!==d.url:currentUrl!==d.url||tab.pendingUrl&&tab.pendingUrl!==d.url)return;
  if(state.device.mode!=='browser'){
   const playback=deviceMedia(mediaUrl,state.device.mode);
   if(playback){
    if(preview){
     const previous=googlePreviews.get(d.tabId);
     if(previous?.url===d.url&&Date.now()-previous.at<1500)return;
     googlePreviews.set(d.tabId,{url:d.url,at:Date.now()});
     return sendFromGoogle(d,state,playback,true);
    }
    if(pendingDevice.get(d.tabId)?.url===d.url)return;
    const ticket=crypto.randomUUID();
    const browserLink=new URL(hosts.includes(url.hostname)?mediaUrl:convert(mediaUrl,true));
    browserLink.searchParams.set('yt','1');
    pendingDevice.set(d.tabId,{ticket,url:d.url,playback,browserLink:browserLink.href,...state.device});
    try{await chrome.tabs.update(d.tabId,{url:devicePage()+'#'+ticket});}
    catch(error){if(pendingDevice.get(d.tabId)?.ticket===ticket)pendingDevice.delete(d.tabId);throw error;}
    return;
   }
   if(early||wrapped)return;
   // Browsing/search links continue to use the normal website redirect.
   if(!state.fallback||state.online){
    const target=convert(d.url,false,0,state.destination);
    if(target&&target!==d.url&&hosts.includes(url.hostname))await chrome.tabs.update(d.tabId,{url:target});
   }
   return;
  }
  if(!hosts.includes(url.hostname))return;
  const target=convert(mediaUrl,false,0,state.destination);
  if(target)await chrome.tabs.update(d.tabId,{url:target});
 })().catch(console.error);
}
chrome.tabs.onRemoved.addListener(id=>{pendingDevice.delete(id);googlePreviews.delete(id);googleLinkIntents.delete(id);});
chrome.webNavigation.onHistoryStateUpdated.addListener(handleNavigation);
chrome.webNavigation.onCommitted.addListener(handleNavigation);
chrome.webNavigation.onBeforeNavigate.addListener(d=>handleNavigation(d,true));
chrome.webNavigation.onReferenceFragmentUpdated.addListener(d=>{
 if(d.url.includes('#sv='))handleNavigation(d,false);
},{url:googleSearchHosts.map(host=>({hostEquals:host,pathEquals:'/search',schemes:['https']}))});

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
