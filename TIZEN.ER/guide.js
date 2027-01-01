'use strict';
function load(k,v){try{var s=localStorage.getItem(k);if(s===null)return v;var p=JSON.parse(s);return typeof v==='boolean'&&typeof p==='boolean'?p:(p||v)}catch(e){return v}}
function save(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch(e){return false}}
var diaMap={'\u00e1':'a','\u00e4':'a','\u010d':'c','\u010f':'d','\u00e9':'e','\u011b':'e','\u00ed':'i','\u013a':'l','\u013e':'l','\u0148':'n','\u00f3':'o','\u00f4':'o','\u00f6':'o','\u0159':'r','\u0161':'s','\u0165':'t','\u00fa':'u','\u016f':'u','\u00fc':'u','\u00fd':'y','\u017e':'z'};
function normKey(s){
    s=String(s||'').toLowerCase();
    var out='';
    for(var i=0;i<s.length;i++){
        var c=s.charAt(i);c=diaMap[c]||c;
        if((c>='a'&&c<='z')||(c>='0'&&c<='9'))out+=c;
    }
    return out;
}
function unxml(s){
    return String(s||'')
    .replace(/&quot;/g,'"')
    .replace(/&apos;/g,"'")
    .replace(/&lt;/g,'<')
    .replace(/&gt;/g,'>')
    .replace(/&#(\d+);/g,function(_,x){return String.fromCharCode(+x)})
    .replace(/&#x([0-9a-f]+);/gi,function(_,x){return String.fromCharCode(parseInt(x,16))})
    .replace(/&amp;/g,'&');
}
function stripChBase(s){
    return unxml(s).split('@')[0].replace(/\.(cz|sk)$/i,'');
}
function stripSuffix(s){
    return unxml(s).replace(/\s+(?:fhd|uhd|hd|sd|hevc|4k|cz|sk|czechia|czech\s+republic|czech)$/i,'').trim();
}
function guideHost(url){
    if(LAN_EPG_BASE&&url.indexOf(LAN_EPG_BASE)===0)return 'LAN';
    if(url.indexOf('iptv-epg.org')>=0)return 'iptv-epg';
    if(url.indexOf('epgshare01.online')>=0)return 'epgshare01';
    return 'EPG';
}
if(typeof mapping==='object'&&mapping){
    if(!mapping['NationalGeographic.cz'])mapping['NationalGeographic.cz']='National.Geographic.cz';
    if(!mapping['RetroMusicTV.cz'])mapping['RetroMusicTV.cz']='Retro.Music.TV.cz';
    if(!mapping['TVPaprika.cz'])mapping['TVPaprika.cz']='TV.Paprika.cz';
    if(!mapping['SlagerMuzika.cz'])mapping['SlagerMuzika.cz']='\u0160l\u00e1gr.Muzika.cz';
    if(!mapping['SlagerOriginal.cz'])mapping['SlagerOriginal.cz']='\u0160l\u00e1gr.Origin\u00e1l.cz';
    if(mapping['TheFishingHuntingChannel.hu']==='Fishing.&amp;.Hunting.cz')mapping['TheFishingHuntingChannel.hu']='Fishing.&.Hunting.cz';
    mapping['AMCEurope.uk']='AMC.cz';
    mapping['ArenaSport1.sk']='Arena.Sport.1.HD.sk';
    mapping['AXNBlack.us']='AXN.Black.cz';
    mapping['AXNWhite.us']='AXN.White.cz';
    mapping['CanalPlusActionEurope.nl']='Canal+.Action.cz';
    mapping['CanalPlusCesko.cz']='Canal+.cz';
    mapping['CanalPlusSport1.cz']='Canal+.Sport.cz';
    mapping['DisneyChannel.hu']='Disney.Channel.cz';
    mapping['InvestigationDiscovery.cz']='ID.cz';
    mapping['JimJam.hu']='Jim.Jam.cz';
    mapping['MinimaxCEE.cz']='Minimax.cz';
    mapping['ViasatEpicDrama.uk']='Epic.Drama.cz';
    mapping['YachtingTV.cz']='Yachting.TV.cz';
}
var guide=load('epg',seed),epgAliases=load('epgAliases',{}),guideNorm={},busy=false,retryAfter=0,epgStatus='';
function rebuildIndex(){
    guideNorm={};
    if(!guide||typeof guide!=='object')return;
    Object.keys(guide).forEach(function(k){
        var arr=guide[k];
        if(!arr||!arr.length)return;
        var nk=normKey(unxml(k));
        if(nk&&!guideNorm[nk])guideNorm[nk]=arr;
        var nb=normKey(stripChBase(k));
        if(nb&&!guideNorm[nb])guideNorm[nb]=arr;
    });
}
rebuildIndex();
function epgPrograms(v){
    if(!v||!guide)return [];
    var epgKey=v.epg||'';
    var cand=[epgKey,unxml(epgKey),epgKey.replace(/&/g,'&amp;'),v.id,v.id?v.id.split('@')[0]:'',epgAliases[v.key],epgAliases[epgKey],epgAliases[normKey(v.name)],epgAliases[normKey(stripSuffix(v.name))]];
    for(var i=0;i<cand.length;i++){
        if(cand[i]&&guide[cand[i]])return guide[cand[i]];
    }
    var n1=normKey(unxml(epgKey)),n1b=normKey(stripChBase(epgKey)),n2=v.id?normKey(stripChBase(v.id)):'',n3=normKey(v.name),n3s=normKey(stripSuffix(v.name));
    if(n1&&guideNorm[n1])return guideNorm[n1];
    if(n1b&&guideNorm[n1b])return guideNorm[n1b];
    if(n2&&guideNorm[n2])return guideNorm[n2];
    if(n3&&guideNorm[n3])return guideNorm[n3];
    if(n3s&&guideNorm[n3s])return guideNorm[n3s];
    return [];
}
function hasFuturePrograms(){
    var now=Date.now()/1000,keys=Object.keys(guide||{});
    for(var i=0;i<keys.length;i++){
        var a=guide[keys[i]];
        if(a&&a.length&&a[a.length-1][1]>now)return true;
    }
    return false;
}
function stamp(s){
    var m=/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2}):?(\d{2}))?/.exec(String(s||'').trim());
    if(!m)return NaN;
    var z=m[7]?(+m[8]*60+ +m[9])*(m[7]==='-'?-1:1):0;
    return Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6])/1000-z*60;
}
function utf8Decoder(){
    var carry=[];
    return function(bytes,isLast){
        var b;
        if(carry.length){
            b=new Uint8Array(carry.length+bytes.length);
            for(var ci=0;ci<carry.length;ci++)b[ci]=carry[ci];
            b.set(bytes,carry.length);
            carry=[];
        }else{
            b=bytes;
        }
        var out=[],i=0,len=b.length;
        while(i<len){
            var c=b[i];
            if(c<128){out.push(c);i++;}
            else if(c>=192&&c<224){
                if(i+1>=len){if(!isLast){for(var r1=i;r1<len;r1++)carry.push(b[r1]);break}out.push(65533);i++;}
                else{out.push(((c&31)<<6)|(b[i+1]&63));i+=2;}
            }else if(c>=224&&c<240){
                if(i+2>=len){if(!isLast){for(var r2=i;r2<len;r2++)carry.push(b[r2]);break}out.push(65533);i++;}
                else{out.push(((c&15)<<12)|((b[i+1]&63)<<6)|(b[i+2]&63));i+=3;}
            }else if(c>=240&&c<248){
                if(i+3>=len){if(!isLast){for(var r3=i;r3<len;r3++)carry.push(b[r3]);break}out.push(65533);i++;}
                else{
                    var cp=((c&7)<<18)|((b[i+1]&63)<<12)|((b[i+2]&63)<<6)|(b[i+3]&63);
                    cp-=65536;out.push(55296|(cp>>10),56320|(cp&1023));i+=4;
                }
            }else{out.push(65533);i++;}
        }
        var res='';
        for(var k=0;k<out.length;k+=8192)res+=String.fromCharCode.apply(null,out.slice(k,k+8192));
        return res;
    };
}
function getGuideUrls(){
    var isSk=typeof source==='string'&&/(?:slk\.m3u|countries\/sk\.m3u)/i.test(source);
    var list=isSk
    ?['https://iptv-epg.org/files/epg-sk.xml.gz','https://epgshare01.online/epgshare01/epg_ripper_SK1.xml.gz','https://epgshare01.online/epgshare01/epg_ripper_CZ1.xml.gz']
    :['https://iptv-epg.org/files/epg-cz.xml.gz','https://epgshare01.online/epgshare01/epg_ripper_CZ1.xml.gz'];
    if(LAN_EPG_BASE)list.unshift(LAN_EPG_BASE+(isSk?'/epg-sk.json':'/epg.json'));
    var custom=load('epgCustom','');
    if(typeof custom==='string'&&/^https?:\/\//i.test(custom.trim())){
        custom=custom.trim();
        var existing=list.indexOf(custom);if(existing>=0)list.splice(existing,1);
        list.unshift(custom)
    }
    return list;
}
function trimDb(db,maxEnd){
    var out={},keys=Object.keys(db);
    for(var i=0;i<keys.length;i++){
        var a=db[keys[i]],sub=[];
        for(var j=0;j<a.length;j++){if(a[j][0]<=maxEnd)sub.push(a[j]);}
        if(sub.length)out[keys[i]]=sub;
    }
    return out;
}
var pendingGuideSave=null,guideSaveTimer=0,guideRamChecked=0,guideRamUrl='',guideRamVersion='',guideRamSaved=false;
var cancelGuideUpdate=null,deferGuideForPlayback=null;
function pauseExternalGuide(){
    if(deferGuideForPlayback)deferGuideForPlayback()
}
function persistGuide(snapshot){
    var data=snapshot.data,now=snapshot.at/1000;
    var saved=save('epg',data)||save('epg',trimDb(data,now+64800))||save('epg',trimDb(data,now+28800))||save('epg',trimDb(data,now+14400))||save('epg',trimDb(data,now+7200));
    if(!saved){
        try{localStorage.removeItem('epg');}catch(e){}
        saved=save('epg',trimDb(data,now+28800))||save('epg',trimDb(data,now+14400));
    }
    if(saved){save('checked',snapshot.at);save('epgUrl',snapshot.url);save('epgAliases',snapshot.aliases)}
    return saved
}
function acceptGuide(data,aliases,url,version){
    guide=data;epgAliases=aliases;rebuildIndex();
    var snapshot={data:data,aliases:aliases,url:url,at:Date.now()};
    // Storage may only fit a trimmed guide. The version applies to the full RAM snapshot.
    guideRamChecked=snapshot.at;guideRamUrl=url;guideRamVersion=version||'';guideRamSaved=false;
    clearTimeout(guideSaveTimer);guideSaveTimer=0;
    if(typeof playing!=='undefined'&&playing){pendingGuideSave=snapshot;return false}
    pendingGuideSave=null;
    guideRamSaved=persistGuide(snapshot);
    return guideRamSaved
}
function scheduleGuideSave(){
    if(!pendingGuideSave||guideSaveTimer)return;
    guideSaveTimer=setTimeout(function(){
        guideSaveTimer=0;
        if(!pendingGuideSave||(typeof playing!=='undefined'&&playing)||(typeof swapping!=='undefined'&&swapping))return;
        var snapshot=pendingGuideSave;pendingGuideSave=null;
        if(persistGuide(snapshot)&&guide===snapshot.data){
            guideRamSaved=true;
            epgStatus=epgStatus.replace(', jen RAM','');
            if(typeof statusBar==='function')statusBar()
        }
    },2000)
}
function parseGuideJSON(text,active,done){
    var begin=0,end=text.length;
    function whitespace(c){return c===' '||c==='\t'||c==='\r'||c==='\n'}
    while(begin<end&&whitespace(text.charAt(begin)))begin++;
    while(end>begin&&whitespace(text.charAt(end-1)))end--;
    if(text.length<65536||text.charAt(begin)!=='{'||text.charAt(end-1)!=='}'){
        var parsed;
        try{parsed=JSON.parse(text)}catch(e){return done(true)}
        return done(false,parsed)
    }
    var result={},i=begin+1,limitEnd=end-1,part=i,depth=0,inString=false,escaped=false,parts=0;
    function add(stop){
        var member=JSON.parse('{'+text.slice(part,stop)+'}'),keys=Object.keys(member);
        if(keys.length!==1)throw Error('invalid member');
        Object.defineProperty(result,keys[0],{value:member[keys[0]],writable:true,enumerable:true,configurable:true});
        parts++
    }
    function step(){
        if(!active())return;
        try{
            var limit=Math.min(i+32768,limitEnd),c;
            for(;i<limit;i++){
                c=text.charAt(i);
                if(inString){
                    if(escaped)escaped=false;
                    else if(c==='\\')escaped=true;
                    else if(c==='"')inString=false
                }else if(c==='"')inString=true;
                else if(c==='{'||c==='[')depth++;
                else if(c==='}'||c===']'){if(--depth<0)throw Error('invalid nesting')}
                else if(c===','&&depth===0){add(i);part=i+1}
            }
            if(i<limitEnd){setTimeout(step,8);return}
            if(inString||depth!==0)throw Error('incomplete JSON');
            if(parts||text.slice(part,limitEnd).trim())add(limitEnd)
        }catch(e){return done(true)}
        done(false,result)
    }
    step()
}
function updateGuide(force){
    if(busy){if(!force||!cancelGuideUpdate)return;cancelGuideUpdate()}
    var urls=getGuideUrls();
    var checked=guideRamChecked||Number(load('checked',0))||0,lastUrl=guideRamUrl||load('epgUrl','');
    var age=Date.now()-checked,knownSrc=urls.indexOf(lastUrl)>=0;
    if(!force&&Date.now()<retryAfter)return;
    if(!force&&knownSrc&&age>=0&&age<14400000&&hasFuturePrograms())return;
    var priorStatus=epgStatus;
    busy=true;epgStatus='EPG se na\u010d\u00edt\u00e1\u2026';if(typeof statusBar==='function')statusBar();
    var activeReq=null,requestTimer=0,urlIndex=0,lastReason='',cancelled=false;
    function cleanupReq(x){
        if(!x)return;
        if(activeReq===x){
            clearTimeout(requestTimer);requestTimer=0;activeReq=null
        }
        x.onload=x.onerror=x.ontimeout=null;
        try{if(x.readyState&&x.readyState<4)x.abort();}catch(e){}
    }
    cancelGuideUpdate=function(){cancelled=true;cleanupReq(activeReq);busy=false;cancelGuideUpdate=deferGuideForPlayback=null};
    function defer(){
        cancelGuideUpdate();
        epgStatus=priorStatus;
        if(typeof statusBar==='function')statusBar()
    }
    function finish(ok,reason,srcName,ramOnly,unchanged){
        if(cancelled)return;
        busy=false;cancelGuideUpdate=deferGuideForPlayback=null;
        retryAfter=Date.now()+(ok?1800000:(hasFuturePrograms()?1800000:300000));
        var count=Object.keys(guide||{}).length;
        if(ok){
            epgStatus='EPG: '+(srcName||'ok')+' ('+count+' stanic'+(ramOnly?', jen RAM':'')+')';
        }else{
            epgStatus='EPG nedostupn\u00e9'+(reason?' ('+reason+')':'');
        }
        if(typeof statusBar==='function')statusBar();
        if(!unchanged&&typeof panel==='function')panel();
        if(ok&&!unchanged&&typeof renderEpg==='function')renderEpg();
        if(force&&typeof notice==='function'){
            notice(unchanged?'TV program se nezm\u011bnil.':ok?'TV program aktualizov\u00e1n ('+srcName+', '+count+' stanic'+(ramOnly?', jen v RAM':'')+')':'TV program se nepoda\u0159ilo na\u010d\u00edst'+(reason?': '+reason:''));
        }
    }
    function tryNext(reason){
        if(reason)lastReason=reason;
        if(urlIndex>=urls.length)return finish(false,lastReason);
        var url=urls[urlIndex++],srcTag=guideHost(url),isJson=/\.json(?:[?#]|$)/i.test(url);
        // Allow automatic refresh from our compact LAN feed. Public guides can be large XML/gzip files.
        var isLan=LAN_EPG_BASE&&(url===LAN_EPG_BASE+'/epg.json'||url===LAN_EPG_BASE+'/epg-sk.json');
        var versionPattern=/^[0-9a-f]{64}$/;
        var versionSent=isLan&&url===guideRamUrl&&guideRamVersion&&hasFuturePrograms()?guideRamVersion:'';
        var autoExternal=!force&&!isLan;
        if(autoExternal&&typeof playing!=='undefined'&&playing)return defer();
        deferGuideForPlayback=autoExternal?defer:null;
        var x,ended=false,timeoutMs=isJson?15000:90000;
        try{x=activeReq=new XMLHttpRequest()}catch(e){return tryNext(srcTag+': s\u00ed\u0165 nedostupn\u00e1')}
        var bytes=null,inf=null,plainDecode=null;
        function failUrl(why){
            if(ended||activeReq!==x)return;
            ended=true;
            cleanupReq(x);
            bytes=null;inf=null;plainDecode=null;
            tryNext(srcTag+': '+why);
        }
        epgStatus='EPG: '+srcTag+' ('+urlIndex+'/'+urls.length+')\u2026';
        if(typeof statusBar==='function')statusBar();
        x.onerror=function(){failUrl('s\u00ed\u0165/TLS')};
        x.ontimeout=function(){failUrl('\u010dasov\u00fd limit')};
        x.onload=function(){
            if(ended||activeReq!==x)return;
            clearTimeout(requestTimer);requestTimer=0;
            x.onload=x.onerror=x.ontimeout=null;
            if(isJson){
                var version='';
                if(isLan)try{version=x.getResponseHeader('X-Guide-Version')||''}catch(e){}
                if(!versionPattern.test(version))version='';
                if(x.status===204&&versionSent&&version===versionSent){
                    if(!hasFuturePrograms())return failUrl('program vypr\u0161el');
                    guideRamChecked=Date.now();
                    if(pendingGuideSave)pendingGuideSave.at=guideRamChecked;
                    ended=true;cleanupReq(x);
                    return finish(true,'',srcTag,!guideRamSaved,true)
                }
                if(x.status!==200||!x.responseText)return failUrl(x.status?'HTTP '+x.status:'pr\u00e1zdn\u00e1 odpov\u011b\u010f');
                return parseGuideJSON(x.responseText,function(){return !cancelled&&!ended&&activeReq===x},function(error,data){
                    if(error)return failUrl('neplatn\u00fd JSON');
                    if(!data||typeof data!=='object')return failUrl('pr\u00e1zdn\u00fd JSON');
                    var jk=Object.keys(data);
                    if(jk.length<3)return failUrl('pr\u00e1zdn\u00e9 EPG ('+jk.length+' stanic)');
                    var jSaved=acceptGuide(data,{},url,version);
                    ended=true;cleanupReq(x);
                    finish(true,'',srcTag,!jSaved)
                });
            }
            if(x.status!==200||!x.response)return failUrl(x.status?'HTTP '+x.status:'pr\u00e1zdn\u00e1 odpov\u011b\u010f');
            if(x.response.byteLength>70000000)return failUrl('p\u0159\u00edli\u0161 velk\u00fd soubor');
            bytes=new Uint8Array(x.response);
            if(!bytes.length)return failUrl('pr\u00e1zdn\u00e1 data');
            var isGz=bytes.length>=2&&bytes[0]===0x1f&&bytes[1]===0x8b;
            var block=0,tail='',seenProg=false,db={},aliases={},wantedExact={},wantedNorm={},wantedNames={},now=Date.now()/1000,limit=0;
            function addWanted(raw){
                if(!raw)return;
                var u=unxml(raw);
                wantedExact[raw]=1;wantedExact[u]=1;
                var n=normKey(u);if(n&&n.length>=2)wantedNorm[n]=1;
                var nb=normKey(stripChBase(u));if(nb&&nb.length>=2)wantedNorm[nb]=1;
            }
            Object.keys(mapping||{}).forEach(function(k){
                addWanted(k);
                addWanted(mapping[k]);
            });
            if(typeof all!=='undefined'&&all&&all.length){
                for(var ai=0;ai<all.length;ai++){
                    var st=all[ai];
                    if(st.epg)addWanted(st.epg);
                    if(st.id)addWanted(st.id.split('@')[0]);
                    if(st.name){
                        var nn=normKey(st.name);
                        if(nn&&nn.length>=2)wantedNames[nn]=st.key||st.epg||st.name;
                        var nns=normKey(stripSuffix(st.name));
                        if(nns&&nns.length>=3)wantedNames[nns]=st.key||st.epg||st.name;
                    }
                }
            }
            function parse(s){
                limit+=s.length;if(limit>250000000)throw Error('limit');
                var buf=tail+s;
                if(!seenProg){
                    var pStart=buf.indexOf('<programme');
                    var chArea=pStart>=0?buf.slice(0,pStart):buf;
                    var ca=chArea.split('</channel>');
                    var chTail=ca.pop();
                    for(var ci=0;ci<ca.length;ci++){
                        var cmTag=/<channel\b[^>]*\bid\s*=\s*(["'])(.*?)\1/i.exec(ca[ci]);
                        if(!cmTag)continue;
                        var cid=unxml(cmTag[2]),nCid=normKey(cid),nCidBase=normKey(stripChBase(cid));
                        if(wantedExact[cid]||wantedExact[cmTag[2]]||(nCid&&wantedNorm[nCid])||(nCidBase&&wantedNorm[nCidBase])){
                            wantedExact[cid]=1;
                            continue;
                        }
                        var dnRe=/<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi,dnm;
                        while((dnm=dnRe.exec(ca[ci]))){
                            var dn=unxml(dnm[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1')).trim();
                            var nDn=normKey(dn),nDnS=normKey(stripSuffix(dn));
                            if(nDn&&wantedNames[nDn]){
                                wantedExact[cid]=1;
                                if(!aliases[nDn])aliases[nDn]=cid;
                                break;
                            }
                            if(nDnS&&nDnS.length>=3&&wantedNames[nDnS]){
                                wantedExact[cid]=1;
                                if(!aliases[nDnS])aliases[nDnS]=cid;
                                break;
                            }
                        }
                    }
                    if(pStart<0){tail=chTail.slice(-32768);return;}
                    seenProg=true;
                    buf=buf.slice(pStart);
                }
                var a=buf.split('</programme>');
                tail=a.pop();
                if(tail.length>131072){
                    var lp=tail.lastIndexOf('<programme');
                    tail=lp>=0?tail.slice(lp):tail.slice(-32768);
                }
                for(var i=0;i<a.length;i++){
                    var blk=a[i],pIdx=blk.indexOf('<programme');
                    if(pIdx<0)continue;
                    var gt=blk.indexOf('>',pIdx);
                    if(gt<0)continue;
                    var openTag=blk.slice(pIdx,gt+1);
                    var cm=/\bchannel\s*=\s*(["'])(.*?)\1/i.exec(openTag);
                    if(!cm)continue;
                    var rawCh=cm[2],ch=unxml(rawCh);
                    if(!wantedExact[ch]&&!wantedExact[rawCh]){
                        var nCh=normKey(ch),nChB=normKey(stripChBase(ch));
                        if((nCh&&wantedNorm[nCh])||(nChB&&nChB.length>=2&&wantedNorm[nChB]))wantedExact[ch]=1;
                        else continue;
                    }
                    var sm=/\bstart\s*=\s*(["'])(.*?)\1/i.exec(openTag);
                    var em=/\bstop\s*=\s*(["'])(.*?)\1/i.exec(openTag);
                    if(!sm||!em)continue;
                    var start=stamp(sm[2]),stop=stamp(em[2]);
                    if(!isFinite(start)||!isFinite(stop)||stop<=now-300||start>now+129600)continue;
                    var t=/<title[^>]*>([\s\S]*?)<\/title>/i.exec(blk.slice(gt+1));
                    if(t){
                        var title=unxml(t[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]+>/g,'')).replace(/\s+/g,' ').trim();
                        if(title)(db[ch]||(db[ch]=[])).push([start,stop,title]);
                    }
                }
            }
            try{
                if(isGz){
                    inf=new pako.Inflate({chunkSize:16384,to:'string'});
                    inf.onData=parse;
                }else{
                    plainDecode=utf8Decoder();
                }
            }catch(e){
                return failUrl('init: '+(e&&e.message?e.message:e));
            }
            function step(){
                try{
                    if(ended||cancelled)return;
                    var isPlaying=typeof playing!=='undefined'&&playing;
                    var chunkLen=isPlaying?16384:32768;
                    var end=Math.min(block+chunkLen,bytes.length),last=end===bytes.length;
                    if(isGz){
                        if(!inf.push(bytes.subarray(block,end),last)||inf.err)return failUrl('chyba gzip'+(inf.msg?': '+inf.msg:''));
                    }else{
                        parse(plainDecode(bytes.subarray(block,end),last));
                    }
                    block=end;
                    if(!last){setTimeout(step,isPlaying?200:8);return}
                    if(isGz&&!inf.ended)return failUrl('ne\u00fapln\u00fd archiv');
                    bytes=null;inf=null;plainDecode=null;
                    var chKeys=Object.keys(db);
                    if(chKeys.length<3)return failUrl('pr\u00e1zdn\u00e9 EPG ('+chKeys.length+' stanic)');
                    chKeys.forEach(function(k){
                        var arr=db[k];
                        arr.sort(function(a,b){return a[0]-b[0]});
                        var clean=[];
                        for(var j=0;j<arr.length;j++){
                            if(!clean.length||clean[clean.length-1][0]!==arr[j][0]||clean[clean.length-1][2]!==arr[j][2])clean.push(arr[j]);
                        }
                        db[k]=clean;
                    });
                    var saved=acceptGuide(db,aliases,url);
                    ended=true;cleanupReq(x);
                    finish(true,'',srcTag,!saved);
                }catch(e){
                    failUrl(e&&e.message==='limit'?'limit velikosti':'chyba: '+(e&&e.message?e.message:e));
                }
            }
            step();
        };
        // Some older WebKit requests stay pending without calling ontimeout.
        requestTimer=setTimeout(function(){failUrl('\u010dasov\u00fd limit')},timeoutMs+1000);
        try{x.open('GET',url+(versionSent?'?version='+versionSent:''),true);if(!isJson)x.responseType='arraybuffer';x.timeout=timeoutMs;x.send()}catch(e){failUrl('s\u00ed\u0165 nedostupn\u00e1')}
    }
    tryNext('');
}
