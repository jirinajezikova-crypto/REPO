'use strict';
function $(s){return document.querySelector(s)}
function node(parent,tag,text,cls){var n=document.createElement(tag);n.className=cls||'';n.textContent=text||'';parent.appendChild(n);return n}
function time(t){var d=new Date(t*1000);return ('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2)}
var root='https://iptv-org.github.io/iptv/',lanPl=(typeof LAN_EPG_BASE==='string'&&LAN_EPG_BASE?LAN_EPG_BASE+'/ces.m3u':'');
var urls=lanPl?[lanPl,root+'languages/ces.m3u',root+'languages/slk.m3u',root+'countries/cz.m3u',root+'countries/sk.m3u']:[root+'languages/ces.m3u',root+'languages/slk.m3u',root+'countries/cz.m3u',root+'countries/sk.m3u'];
var names=lanPl?['Vše CZ (LAN)','Čeština','Slovenština','Česko','Slovensko']:['Čeština','Slovenština','Česko','Slovensko'];
var novaEnabled=!load('iptv.nova.disabled',false);
var source=load('source',urls[0]),cached=load('cache',null),favorites=load('iptv.fav',[]),all=[],groups=[],group=0,rows=[],pos=0,playing=false,dialog=$('#dialog'),menu='',request=null,refresh='',playlistRetry=0,nt,ot,jump='',jt;
if(!Array.isArray(favorites))favorites=[];
var favoriteCounts=Object.create(null);
function indexFavorites(){
    favoriteCounts=Object.create(null);
    favorites.forEach(function(key){if(typeof key==='string')favoriteCounts[key]=(favoriteCounts[key]||0)+1})
}
indexFavorites();
var baseRows=[],mergeDirty=false,pendingNovaGroup=false,novaFavMigrated=load('iptv.nova.favMigrated',false)===true;
var iptvScrobbleEnabled=load('iptvScrobble',false)===true;
var rebufferOptions=[6,10,'tv',4],iptvRebuffer=load('iptv.rebuffer.seconds',6);
if(rebufferOptions.indexOf(iptvRebuffer)<0)iptvRebuffer=6;
var pendingTune='',pendingLiveReturn=null,sourceFallback=false,requestUrl='',playlistMaxAge=21600000;
var playlistRamChecked=Number(load('playlistChecked',0)),pendingPlaylistSave=null,playlistSaveTimer=0;
var parsedCacheRef=null,parsedCacheRows=null,persistedPlaylist=cached;
var playlistParseTimer=0,playlistRequestTimer=0;
var channelStep=-1,channelStepTimer=0,channelsByGroup=Object.create(null);
var labels={General:'Všeobecné',Movies:'Filmy',Kids:'Dětské',Documentary:'Dokumenty',Music:'Hudba',News:'Zprávy',Sports:'Sport',Travel:'Cestování',Undefined:'Ostatní',Cooking:'Vaření',Entertainment:'Zábava',Religious:'Náboženství',Legislative:'Politika',Outdoor:'Příroda'};
function playlistParser(){
    var v=null,a=[];
    return {rows:a,line:function(raw){
        var l=raw.trim();if(!l)return;
        if(l.indexOf('#EXTINF:')===0){
            var attrs={},re=/([\w-]+)="([^"]*)"/g,m;while((m=re.exec(l)))attrs[m[1]]=m[2];
            var id=attrs['tvg-id']||'',g=(attrs['group-title']||'Undefined').split(';')[0];
            var name=l.replace(/"[^"]*"/g,'').split(',').slice(1).join(',').replace(/ \(Czech Republic\)| \(\d+[pi]\)/g,'').replace(/^CT(\d)/,'ČT$1').replace(/^CT Sport/,'ČT sport').replace(/^CT Decko/,'ČT :D').replace(/^Ocko/,'Óčko');
            v={id:id,name:name||attrs['tvg-name']||id,logo:attrs['tvg-logo'],artGroup:g,g:Object.prototype.hasOwnProperty.call(labels,g)?labels[g]:g,ua:attrs['http-user-agent']};return}
            if(/^https?:\/\//i.test(l)){
                if(!v)v={name:'Stanice '+(a.length+1),id:'',g:'Ostatní'};
                if(!v.name)v.name='Stanice '+(a.length+1);v.url=l;v.key=v.id||l;v.epg=mapping[v.id.split('@')[0]]||v.id||v.name;v.num=a.length+1;a.push(v);v=null
            }
    }}
}
function parse(s){
    var parser=playlistParser(),cursor=0,end;
    while(cursor<s.length&&parser.rows.length<5000){
        end=s.indexOf('\n',cursor);if(end<0)end=s.length;
        parser.line(s.slice(cursor,end));cursor=end+1
    }
    return parser.rows
}
function cachedPlaylistRows(url){
    if(!cached||cached.url!==url||typeof cached.s!=='string')return [];
    if(parsedCacheRef!==cached){parsedCacheRef=cached;parsedCacheRows=parse(cached.s)}
    return parsedCacheRows
}
function parsePlaylistResponse(text,x,done){
    if(text.length<65536)return done(parse(text));
    var parser=playlistParser(),cursor=0;
    function step(){
        playlistParseTimer=0;
        if(request!==x)return;
        var limit=Math.min(cursor+32768,text.length),lines=0,end;
        while(cursor<text.length&&cursor<limit&&lines<200&&parser.rows.length<5000){
            end=text.indexOf('\n',cursor);if(end<0)end=text.length;
            parser.line(text.slice(cursor,end));cursor=end+1;lines++
        }
        if(cursor<text.length&&parser.rows.length<5000){playlistParseTimer=setTimeout(step,8);return}
        done(parser.rows)
    }
    step()
}
function showLabel(x){return x?x[2]+(x[3]?' '+x[3]:''):''}
function notice(s){clearTimeout(nt);$('#notice').textContent=s;$('#notice').style.display='block';nt=setTimeout(function(){$('#notice').style.display='none'},3500)}
function current(){return rows[pos]}
function fav(v){return !!favoriteCounts[v.key]}
function statusBar(){$('#clock').textContent=time(Date.now()/1000);$('#state').textContent=(names[urls.indexOf(source)]||'Vlastní playlist')+'   ·   '+all.length+' stanic   ·   '+refresh+'   ·   '+(epgStatus||'EPG z paměti')}
function panel(){
    var p=$('article'),v=current(),now=Date.now()/1000;p.innerHTML='';
    if(!v){node(p,'p','').innerHTML='<b class="keycap">[ <b class="kyellow">OBLÍBENÉ</b> ]</b>　Přidat stanici';return}
    node(p,'h2',v.name);node(p,'small',v.g+(/hevc|4k/i.test(v.url+v.name)?'   ·   HEVC / UHD':''));
    var a=epgProgsInWin(v,now,Infinity,4),c=a[0];node(p,'label','PRÁVĚ BĚŽÍ');
    if(c&&c[0]<=now){var tp=node(p,'p',c[2]);if(c[3])node(tp,'span',c[3],'epBadge');node(p,'small',time(c[0])+' – '+time(c[1]));node(node(p,'div','','track'),'div').style.width=100*(now-c[0])/(c[1]-c[0])+'%';a.shift()}
    else node(p,'p','Program není k dispozici');
    if(a.length)node(p,'label','NÁSLEDUJE');
    a.slice(0,3).forEach(function(x){line(p,x)})
}
function line(p,x){var l=node(p,'div','','line');node(l,'span',time(x[0]));l.appendChild(document.createTextNode(showLabel(x)))}
var signs={CT1:'ČT1',CT2:'ČT2',CT24:'ČT24',CTDecko:'ČT :D',CTSport:'ČT S',CNNPrimaNews:'CNN',Prima:'Prima',PrimaCool:'COOL',PrimaMax:'MAX',PrimaLove:'LOVE',PrimaKrimi:'KRIMI',PrimaZoom:'ZOOM',PrimaStar:'STAR',PrimaShow:'SHOW',HBO:'HBO',HBO2:'HBO2',HBO3:'HBO3',Ocko:'Óčko',OckoGold:'GOLD',OckoStar:'STAR',OckoExpres:'EXP',OckoBlack:'BLACK',Sport1:'SP1',Sport2:'SP2',Cinemax:'CMX',Cinemax2:'CMX2',Eurosport1:'ES1',Eurosport2:'ES2',DisneyChannel:'Disney',NationalGeographic:'NAT G',AnimalPlanet:'AP',TelevizeSeznam:'SZ TV',CartoonNetworkCEE:'CN',AXNCEE:'AXN',TVNoe:'NOE',PolarTV:'Polar',TVBarrandov:'BAR',Nickelodeon:'Nick'};
function badge(v){
    var k=v.id.split('.')[0],a=Object.prototype.hasOwnProperty.call(signs,k)?signs[k]:v.name;
    if(!a||a.length>6||!/^[a-zA-Z0-9À-ž +:.]+$/.test(a))a='TV';
    return a
}
var iptvArtGroups={documentary:1,entertainment:1,general:1,kids:1,movies:1,music:1,
    news:1,public:1,religious:1,sports:1};
function paintChannelLogo(slot,v){
    var label=v?badge(v):'',url=v?String(v.logo||'').trim():'';
    if(url.indexOf('//')===0)url='https:'+url;
    if(!/^https?:\/\//i.test(url))url='';
    var id=v?v.id.split('@')[0]:'';
    var station=typeof iptvStationArt!=='undefined'&&Object.prototype.hasOwnProperty.call(iptvStationArt,id)?iptvStationArt[id]:'';
    if(station&&/\.svgz?$/i.test(url.split(/[?#]/)[0]))url='';
    var genre=v?String(v.artGroup||'').toLowerCase():'';
    var fallback=v?'iptv-art/'+(Object.prototype.hasOwnProperty.call(iptvArtGroups,genre)?genre:'undefined')+'.png':'';
    if(slot.label.textContent!==label)slot.label.textContent=label;
    slot.label.style.fontSize=label.length>4?'14px':'';
    var failedAge=slot.logoFailedAt==null?null:Date.now()-slot.logoFailedAt;
    if(slot.logoUrl===url&&slot.logoStation===station&&slot.logoFallback===fallback&&
       (failedAge===null||(failedAge>=0&&failedAge<30000)))return;
    if(slot.image)slot.logo.removeChild(slot.image);
    slot.image=null;slot.logoUrl=url;slot.logoStation=station;slot.logoFallback=fallback;slot.logoFailedAt=null;
    slot.label.style.display='';

    function loadLogo(src,spare,category){
        var image=node(slot.logo,'img','','channelLogo');
        image.alt='';image.style.display='none';
        slot.image=image;
        image.onload=function(){
            if(slot.image!==image)return;
            slot.label.style.display='none';
            image.style.display=''
        };
        image.onerror=function(){
            if(slot.image!==image)return;
            if(src===url&&url)slot.logoFailedAt=Date.now();
            slot.logo.removeChild(image);slot.image=null;
            if(spare)loadLogo(spare,category,'')
        };
        image.src=src
    }

    if(url)loadLogo(url,station||fallback,station?fallback:'');
    else if(station)loadLogo(station,fallback,'');
    else if(fallback)loadLogo(fallback,'','')
}

function placeChannelLogo(slot,parent,cls,v){
    if(slot)parent.appendChild(slot.logo);
    else {
        var logo=node(parent,'span','',cls);
        slot={logo:logo,label:node(logo,'span','')}
    }
    paintChannelLogo(slot,v);
    return slot
}
var epgDetailLogo=null,osdLogo=null,epgGridLogos=[];
var channelSlots=[],channelRows=null,channelBase=-1,channelPageSize=7;
function paintChannelRows(force){
    pos=Math.max(0,Math.min(pos,rows.length-1));
    var base=Math.floor(pos/channelPageSize)*channelPageSize, changed=force||channelRows!==rows||channelBase!==base;
    if(!channelSlots.length){
        var list=$('#list');
        for(var i=0;i<channelPageSize;i++){
            var r=node(list,'div','','row'),star=node(r,'b','★'),num=node(r,'small',''),logo=node(r,'span','','logo');
            var title=document.createTextNode('');r.appendChild(title);
            r.onclick=function(){if(rows[this.rowIndex]){pos=this.rowIndex;play()}};
            channelSlots.push({row:r,star:star,num:num,logo:logo,label:node(logo,'span',''),title:title})
        }
    }
    channelSlots.forEach(function(slot,i){
        var index=base+i,v=rows[index];
        if(changed){
            slot.row.style.display=v?'':'none';
            slot.row.rowIndex=v?index:-1;
            paintChannelLogo(slot,v);
            if(v){
                slot.star.style.display=fav(v)?'':'none';
                slot.num.textContent=String(v.num);
                slot.title.nodeValue=v.name
            }
        }
        var cls=v&&index===pos?'row selected':'row';
        if(slot.row.className!==cls)slot.row.className=cls
    });
    channelRows=rows;channelBase=base;
    $('#count').textContent=(rows.length?pos+1:0)+' / '+rows.length;
    return changed
}
function draw(){
    var nav=$('nav');nav.innerHTML='';
    var start=Math.max(0,Math.min(group-2,groups.length-6));groups.slice(start,start+6).forEach(function(g,i){node(nav,'span',g.slice(0,13),start+i===group?'on':'')});
    paintChannelRows(true);panel();statusBar();
    if(menu==='guide')renderEpg(true);
}
function groupRows(g){return !g?all:g===1?all.filter(fav):channelsByGroup[groups[g]]}
function select(g,key){
    group=(g+groups.length)%groups.length;rows=groupRows(group);pos=0;
    if(key)rows.some(function(v,i){if(v.key===key){pos=i;return true}return false});draw()
}
function novaChannels(offset){
    var result=parse(novaPlaylist),updated=favorites.slice(),changed=false;
    result.forEach(function(v,i){
        v.tuneKey=v.key;v.key='nova:'+v.tuneKey;v.tuneSource='nova';v.num=offset+i+1;v.name+=' · NOVA TV';
        if(!novaFavMigrated&&updated.indexOf(v.tuneKey)>=0&&updated.indexOf(v.key)<0){updated.push(v.key);changed=true}
    });
    if(!novaFavMigrated&&result.length&&(!changed||save('iptv.fav',updated))){
        favorites=updated;indexFavorites();if(save('iptv.nova.favMigrated',true))novaFavMigrated=true
    }
    return result
}
function apply(a,url,fallback){
    var keep=source===url,old=keep&&current()?current().key:load('last',''),cat=keep?groups[group]:null;
    // The base list is read-only. Keep its identity so validation can skip rebuilding the screen.
    source=url;sourceFallback=fallback===true;baseRows=a;
    var nova=novaEnabled?novaChannels(baseRows.length):[];
    all=baseRows.concat(nova);groups=['Vše','★ Oblíbené'];channelsByGroup=Object.create(null);
    function addGroup(v){
        var groupRows=channelsByGroup[v.g];
        if(!groupRows){
            if(groups.length>=100||v.g===groups[0]||v.g===groups[1])return;
            groups.push(v.g);
            groupRows=channelsByGroup[v.g]=[]
        }
        groupRows.push(v)
    }
    baseRows.forEach(addGroup);
    if(nova.length){
        if(!channelsByGroup['NOVA TV']){groups.push('NOVA TV');channelsByGroup['NOVA TV']=[]}
        nova.forEach(function(v){channelsByGroup['NOVA TV'].push(v);if(v.g!=='NOVA TV')addGroup(v)})
    }
    select(Math.max(0,groups.indexOf(cat)),old);
    if(!keep&&!playing)setTimeout(function(){updateGuide(false)},400)
}
function hasChannel(list,key){return list.some(function(v){return v.key===key})}
function uniqueChannel(list,key){
    var match=null;
    for(var i=0;i<list.length;i++){
        if(list[i].key!==key)continue;
        if(match)return null;
        match=list[i]
    }
    return match
}
function selectBookmark(bookmark){
    var g=Math.max(0,groups.indexOf(bookmark.group));
    select(hasChannel(groupRows(g),bookmark.key)?g:0,bookmark.key)
}
function playRemoteStation(){
    var v=current(),t=activeIptvTune;
    // Repeating a tune must not tear down the identical stream, even while connecting or retrying.
    if(playing&&v&&t&&t.station.key===v.key&&t.station.url===v.url&&t.station.ua===v.ua&&
        t.source===source&&t.fallback===sourceFallback)return;
    play()
}
function tuneKnown(key,next){
    if(menu)closeMenu(true);
    if(next){cancelListRequest();deferred=null;save('source',next[1]);apply(next[0],next[1],next[2])}
    select(0,key);playRemoteStation()
}
function tuneRemote(key,requestedSource){
    if(typeof key!=='string'||!key)return;
    cancelChannelStep();cancelNumberTune();pendingTune='';pendingLiveReturn=null;pendingNovaGroup=false;
    if(requestedSource==='nova'){
        if(!novaEnabled)return notice('Seznam NOVA TV je vypnutý.');
        var novaKey='nova:'+key;
        if(!hasChannel(all,novaKey)&&mergeDirty){apply(baseRows,source,sourceFallback);mergeDirty=false}
        if(!hasChannel(all,novaKey))return notice('Stanice není v seznamu NOVA TV.');
        cancelListRequest();deferred=null;
        if(menu)closeMenu(true);
        pendingNovaGroup=false;select(0,novaKey);playRemoteStation();return
    }
    if(requestedSource==='lan'){
        if(!lanPl)return notice('Serverový playlist není nastaven.');
        // The completed refresh may be deferred only to preserve the visible list.
        if(deferred&&deferred[1]===lanPl&&!deferred[2]){
            if(hasChannel(deferred[0],key))tuneKnown(key,deferred);
            else notice('Stanice není ve vybraném playlistu.');
            return
        }
        if(source===lanPl&&!sourceFallback&&hasChannel(all,key)){
            cancelListRequest();if(deferred&&deferred[1]!==lanPl)deferred=null;
            tuneKnown(key);return
        }
        var cachedList=cachedPlaylistRows(lanPl);
        if(hasChannel(cachedList,key)){cancelListRequest();tuneKnown(key,[cachedList,lanPl]);return}
        pendingTune=key;notice('Hledám stanici v playlistu…');
        if(!request||requestUrl!==lanPl)fetchList(lanPl,false);return
    }
    if(deferred&&hasChannel(deferred[0],key)){
        tuneKnown(key,deferred);return
    }
    if(hasChannel(all,key)){tuneKnown(key);return}
    pendingTune=key;
    notice('Hledám stanici v playlistu…');
    if(!request)fetchList(source,false);
}
function playlistIsFresh(url){
    if(!cached||cached.url!==url||typeof cached.s!=='string')return false;
    var checked=playlistRamChecked,age=Date.now()-checked;
    return checked>0&&age>=0&&age<playlistMaxAge
}
function persistPlaylist(snapshot){
    if(persistedPlaylist===snapshot.data||save('cache',snapshot.data)){
        persistedPlaylist=snapshot.data;save('playlistChecked',snapshot.at)
    }
}
function rememberPlaylist(url,text,parsed,version){
    cached={url:url,s:text,version:version};
    parsedCacheRef=cached;parsedCacheRows=parsed;
    markPlaylistCurrent()
}
function markPlaylistCurrent(){
    playlistRamChecked=Date.now();
    var snapshot={data:cached,at:playlistRamChecked};
    clearTimeout(playlistSaveTimer);playlistSaveTimer=0;
    if(playing||swapping){pendingPlaylistSave=snapshot;return}
    pendingPlaylistSave=null;persistPlaylist(snapshot)
}
function schedulePlaylistSave(){
    if(!pendingPlaylistSave||playlistSaveTimer)return;
    playlistSaveTimer=setTimeout(function(){
        playlistSaveTimer=0;
        if(!pendingPlaylistSave||playing||swapping)return;
        var snapshot=pendingPlaylistSave;pendingPlaylistSave=null;persistPlaylist(snapshot)
    },2000)
}
function cancelListRequest(){
    clearTimeout(playlistParseTimer);playlistParseTimer=0;
    clearTimeout(playlistRequestTimer);playlistRequestTimer=0;
    if(!request)return;
    var old=request;request=null;
    old.onload=old.onerror=old.ontimeout=null;
    try{old.abort()}catch(e){}
}
function fetchList(url,manual){
    if(url==='builtin:nova'){
        if(!novaEnabled)return;
        cancelListRequest();pendingTune='';pendingLiveReturn=null;
        if(playing||menu)pendingNovaGroup=true;
        else if(groups.indexOf('NOVA TV')>=0)select(groups.indexOf('NOVA TV'));
        return
    }
    if(manual){pendingTune='';pendingLiveReturn=null;pendingNovaGroup=false}
    cancelListRequest();
    var x=null,timeoutMs=20000;
    var versionPattern=/^[0-9a-f]{64}$/;
    var cacheVersion=url===lanPl&&cached&&cached.url===url&&typeof cached.s==='string'&&
        typeof cached.version==='string'&&versionPattern.test(cached.version)?cached.version:'';
    requestUrl=url;refresh='Načítám seznam';statusBar();
    function fail(){
        if(request!==x)return;
        var status=x&&x.status;
        cancelListRequest();
        pendingTune='';pendingLiveReturn=null;playlistRetry=Date.now()+300000;refresh='Uložený seznam';statusBar();
        notice('Playlist se nepodařilo načíst. '+(status?'HTTP '+status:'Zkontroluj připojení nebo HTTPS.'))
    }
    function accept(a,text,version,unchanged){
        if(x!==request)return;
        if(!a.length)return fail();
        request=null;playlistRetry=Date.now()+playlistMaxAge;refresh='Aktuální seznam';
        if(!unchanged||load('source','')!==url)save('source',url);
        if(unchanged)markPlaylistCurrent();else rememberPlaylist(url,text,a,version);
        var tune=pendingTune,resume=pendingLiveReturn;pendingTune='';pendingLiveReturn=null;
        if(tune&&!swapping){
            if(hasChannel(a,tune)){
                tuneKnown(tune,[a,url]);return
            }
            notice('Stanice není ve vybraném playlistu.')
        }
        if(unchanged&&source===url&&!sourceFallback&&a===baseRows){
            deferred=null;statusBar();if(manual)notice('Playlist se nezměnil.');return
        }
        if(playing||menu||jump){deferred=[a,url];if(manual)notice('Playlist aktualizován ('+a.length+' stanic)');return}apply(a,url);
        if(resume&&!swapping&&!document.hidden&&hasChannel(a,resume.key)){selectBookmark(resume);return play()}
        if(manual)notice('Playlist aktualizován ('+a.length+' stanic)')
    }
    try{x=request=new XMLHttpRequest()}catch(e){return fail()}
    x.onerror=x.ontimeout=fail;x.onload=function(){
        if(x!==request)return;
        clearTimeout(playlistRequestTimer);playlistRequestTimer=0;
        x.onload=x.onerror=x.ontimeout=null;
        var version='';
        if(url===lanPl)try{version=x.getResponseHeader('X-Playlist-Version')||''}catch(e){}
        if(x.status===204&&cacheVersion&&version===cacheVersion)return accept(cachedPlaylistRows(url),'',version,true);
        if(x.status!==200||x.responseText.length>6000000||/#EXT-X-(TARGETDURATION|STREAM-INF)/.test(x.responseText))return fail();
        if(!versionPattern.test(version))version='';
        parsePlaylistResponse(x.responseText,x,function(a){accept(a,x.responseText,version,false)})
    };
    // On older WebKit the configured XHR timeout can fail to fire.
    playlistRequestTimer=setTimeout(fail,timeoutMs+1000);
    try{x.open('GET',url+(cacheVersion?'?version='+cacheVersion:''),true);x.timeout=timeoutMs;x.send()}catch(e){fail()}
}
var deferred=null;
function flush(){
    if(menu||playing||jump)return;
    if(deferred){var next=deferred;deferred=null;mergeDirty=false;apply(next[0],next[1],next[2])}
    else if(mergeDirty){mergeDirty=false;apply(baseRows,source,sourceFallback)}
    if(pendingNovaGroup){pendingNovaGroup=false;if(novaEnabled&&groups.indexOf('NOVA TV')>=0)select(groups.indexOf('NOVA TV'))}
}
function closeMenu(holdPlaylist){
    dialog.style.display='none';dialog.innerHTML='';
    $('#epg').style.display='none';$('#epg').innerHTML='';epgView=null;epgRows=[];
    closeEpgAct();
    menu='';if(holdPlaylist!==true)flush()
}
function sources(){
    menu='sources';dialog.innerHTML='';dialog.style.display='block';node(dialog,'h2','Nastavení a playlisty');
    if(novaEnabled)node(dialog,'button','NOVA TV'+(groups[group]==='NOVA TV'?'   ✓':'')).onclick=function(){closeMenu();fetchList('builtin:nova',true)};
    node(dialog,'button','NOVA TV seznam: '+(novaEnabled?'Zapnuto':'Vypnuto')).onclick=function(){
        novaEnabled=!novaEnabled;save('iptv.nova.disabled',!novaEnabled);
        if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState();
        if(!novaEnabled)pendingNovaGroup=false;
        if(playing)mergeDirty=true;else{mergeDirty=false;apply(baseRows,source,sourceFallback)}
        sources()
    };
    names.forEach(function(n,i){var b=node(dialog,'button',n+(source===urls[i]?'   ✓':''));b.onclick=function(){closeMenu();fetchList(urls[i],true)}});
    node(dialog,'button','Obnovit playlist a program').onclick=function(){closeMenu();fetchList(load('source',source),true);updateGuide(true)};
    var trLabel='Trakt.tv scrobbling v IPTV: '+(iptvScrobbleEnabled?'Zapnuto':'Vypnuto');
    node(dialog,'button',trLabel).onclick=function(){iptvScrobbleEnabled=!iptvScrobbleEnabled;save('iptvScrobble',iptvScrobbleEnabled);if(!iptvScrobbleEnabled)finishIptvScrobble(true);sources()};
    node(dialog,'button','Buffer při obnovení: '+(iptvRebuffer==='tv'?'Dle TV':iptvRebuffer+' s')).onclick=function(){
        iptvRebuffer=rebufferOptions[(rebufferOptions.indexOf(iptvRebuffer)+1)%rebufferOptions.length];
        save('iptv.rebuffer.seconds',iptvRebuffer);sources()
    };
    var trUser=(typeof trakt!=='undefined'&&trakt.isSignedIn()&&trakt.getAuth()&&trakt.getAuth().username)?(' (@'+trakt.getAuth().username+')'):' (Nepřihlášeno)';
    node(dialog,'button','Trakt.tv účet'+trUser).onclick=function(){closeMenu();openTraktSetup()};
    node(dialog,'button','Nápověda').onclick=helpTV;
    node(dialog,'button','Přejít do PLAY.ER').onclick=function(){openPlayer('')};
    node(dialog,'button','TUBE|HAUS MUSIC / TUBE|HAUS VIDEO').onclick=function(){openTube()};
    node(dialog,'label','Vlastní URL playlistu (M3U / M3U8)','urlSep');
    var input=node(dialog,'input');input.placeholder=lanPl||urls[0];input.value=load('custom','')||source;
    node(dialog,'button','Uložit a načíst playlist').onclick=function(){var u=input.value.trim();if(!/^https?:\/\//i.test(u))return notice('Zadej adresu začínající http:// nebo https://');save('custom',u);closeMenu();fetchList(u,true)};
    node(dialog,'label','Vlastní URL TV programu (EPG JSON / XML.GZ — prázdné = výchozí)');
    var epgInput=node(dialog,'input');epgInput.placeholder=(typeof LAN_EPG_BASE==='string'&&LAN_EPG_BASE?LAN_EPG_BASE+'/epg.json':'http://IP:58082/epg.json');epgInput.value=load('epgCustom','');
    node(dialog,'button','Uložit a obnovit program').onclick=function(){var u=epgInput.value.trim();if(u&&!/^https?:\/\//i.test(u))return notice('Zadej adresu začínající http:// nebo https:// (nebo nech prázdné)');save('epgCustom',u);save('epgUrl','');retryAfter=0;closeMenu();updateGuide(true)};
    node(dialog,'small','').innerHTML='<b class="keycap">[ <b class="kwhite">↑ ↓</b> ]</b> VÝBĚR　 <b class="keycap">[ <b class="kwhite">OK</b> ]</b> POTVRDIT　 <b class="keycap">[ <b class="kwhite">ZPĚT</b> ]</b> ZAVŘÍT　 ·　 URL pole jsou na konci kvůli klávesnici';
    dialog.querySelectorAll('button')[Math.max(0,urls.indexOf(source))].focus()
}
var av=window.webapis&&window.webapis.avplay,vid=$('video'),obj=$('object'),nativeMode=false,webSourceActive=false,iptvReady=false,seq=0,watch,reconnectTimer,bufferTimer=0;
var activeIptvTune=null,iptvBootAt=Date.now();
function iptvPlaySession(){return playing&&activeIptvTune?activeIptvTune.session:''}
var LIVE_STALL_MS=18000,LIVE_STABLE_MS=60000,LIVE_RETRY_MS=1000;
var osdPinned=false,osdIndex=0,activeShow='',activeEp='',swapping=false,stopTubeWake=null;
function leaveIptvPage(url){
    if(stopTubeWake)stopTubeWake();
    playing=false;
    pendingLiveReturn=null;
    cancelListRequest();
    function navigate(){location.replace(url)}
    if(typeof trakt!=='undefined'&&trakt.afterScrobbles)trakt.afterScrobbles(navigate);
    else navigate()
}
function openPlayer(title,ep){
    if(swapping)return;
    swapping=true;
    if(typeof trakt!=='undefined'&&trakt.stopRemote)trakt.stopRemote();
    var v=current();
    save('tvBookmark',{key:v?v.key:'',group:groups[group]});
    var resume=playing;
    clearTimeout(jt);clearTimeout(ot);
    if(playing)cleanup();
    var q=title||'';
    if(q&&ep&&!/\bS\d{1,2}E\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(q))q+=' '+ep;
    leaveIptvPage('play.html#'+(resume?'live':'list')+'='+encodeURIComponent(q.slice(0,100)))
}
function openTraktSetup(){
    if(swapping)return;
    swapping=true;
    if(typeof trakt!=='undefined'&&trakt.stopRemote)trakt.stopRemote();
    var v=current();
    save('tvBookmark',{key:v?v.key:'',group:groups[group]});
    clearTimeout(jt);clearTimeout(ot);
    if(playing)cleanup();
    leaveIptvPage('play.html#trakt=');
}
function openRemoteInPlayer(cmd){
    if(swapping)return;
    swapping=true;
    if(typeof trakt!=='undefined'&&trakt.stopRemote)trakt.stopRemote();
    var v=current();
    save('tvBookmark',{key:v?v.key:'',group:groups[group]});
    save('remoteLaunch',cmd);
    clearTimeout(jt);clearTimeout(ot);
    if(playing)cleanup();
    leaveIptvPage('play.html#remote=1');
}
function openTube(cmd,cast){
    if(swapping)return false;
    if(!save('tubeLaunch',{from:'iptv',cmd:cmd||null,cast:cast||null})){
        notice('TubeHaus nelze otevřít: úložiště TV není dostupné.');
        return false;
    }
    var v=current();
    save('tvBookmark',{key:v?v.key:'',group:groups[group]});
    swapping=true;
    if(typeof trakt!=='undefined'&&trakt.stopRemote)trakt.stopRemote();
    clearTimeout(jt);clearTimeout(ot);
    if(playing)cleanup();
    leaveIptvPage('tube.html');
    return true;
}
function liveData(station){
    var v=station||current(),now=Date.now()/1000,a=v?epgProgsInWin(v,now,Infinity,2):[];
    var c=a[0]&&a[0][0]<=now&&a[0][1]>now?a.shift():null;
    return {current:c,next:a[0],now:now}
}
function hideOsd(){clearTimeout(ot);osdPinned=false;osdIndex=0;$('#osd').style.display='none'}
function osdAction(i){
    if(i===0)return openPlayer(activeShow,activeEp);
    if(i===1)return schedule();
    if(i===2){toggle();return osd('',true)}
    if(i===3)return stop();
}
function osd(extra,pin){
    clearTimeout(ot);osdPinned=!!pin;
    var v=current(),box=$('#osd'),a=liveData(),c=a.current;
    if(!playing||!v)return;
    activeShow=c?c[2]:'';
    activeEp=c&&c[3]?c[3]:'';
    box.innerHTML='';box.style.display='block';
    var r=node(box,'div','','osdRight');
    node(r,'div',time(a.now),'osdTime');
    var trTag=(iptvScrobble&&iptvScrobble.scrobbled)?'   ·   Trakt ✓':'';
    var st=node(box,'div','','osdStation');
    osdLogo=placeChannelLogo(osdLogo,st,'logo osdLogo',v);
    st.appendChild(document.createTextNode(v.num+'   '+v.name+'    /    '+(extra||'ŽIVĚ')+trTag));
    if(fav(v))node(st,'span','   ★');
    var tt=node(box,'div',c?c[2]:'Program není dostupný','osdTitle');
    if(activeEp)node(tt,'span',activeEp,'epBadge');
    if(c){
        var tr=node(box,'div','','osdTrack');node(tr,'span',time(c[0]));node(tr,'span',time(c[1]),'end');
        node(node(tr,'div','','bar'),'div').style.width=Math.max(0,Math.min(100,(a.now-c[0])/(c[1]-c[0])*100))+'%'
    }
    if(a.next)node(box,'div','Potom   '+time(a.next[0])+'   '+showLabel(a.next),'osdNext');
    if(pin){
        var acts=node(box,'div','','osdActions');
        [c?'PLAY.ER HLEDÁNÍ':'OTEVŘÍT PLAY.ER','PROGRAM',fav(v)?'★ ODEBRAT':'☆ OBLÍBENÉ','■ SEZNAM'].forEach(function(lbl,i){
            var b=node(acts,'button',lbl,osdIndex===i?'active':'');
            b.onclick=function(){osdIndex=i;osdAction(i)};
        });
    }
    node(box,'div','',pin?'osdHelp':'osdHelp modeHints').innerHTML=pin
    ?'<b class="keycap">[ <b class="kwhite">← →</b> ]</b> AKCE　 <b class="kwhite">OK</b> POTVRDIT　 <b class="kwhite">↑ ↓</b> STANICE　 <b class="keycap">[ 0 ]</b> TUBE|HAUS　 <b class="kwhite">ZPĚT</b> SKRÝT'
    :'<span class="hintLeft"><b class="keycap">[ OK ]</b> PANEL　 <b class="keycap">[ ↑ ↓ ]</b> STANICE　 <b class="keycap">[ 0 ]</b> TUBE|HAUS　 <b class="keycap">[ ZPĚT ]</b> SEZNAM</span><span class="hintRight"><b class="keycap">[ <b class="kred">PLAY.ER</b> ]</b>　 <b class="keycap">[ <b class="kyellow">OBLÍBENÉ</b> ]</b>　 <b class="keycap">[ <b class="kblue">PROGRAM</b> ]</b></span>';
    ot=setTimeout(hideOsd,pin?9000:4800)
}

// ---- TV-style EPG Timeline Grid ----
var EPG_WIN = 10800; // 3 hours
var EPG_ROWS = 7;
var epgView = null;
var epgGroup = 0, epgRows = [], epgRow = 0, epgWinStart = 0, epgCursorTime = 0, epgActOpen = false, epgActIdx = 0;

function epgDayLabel(ts){
    var d=new Date(ts*1000), n=new Date();
    var dn=['Ne','Po','Út','St','Čt','Pá','So'][d.getDay()];
    var today0=new Date(n.getFullYear(),n.getMonth(),n.getDate()).getTime()/1000;
    var day0=new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime()/1000;
    var diff=Math.round((day0-today0)/86400);
    if(diff===0)return 'Dnes ('+dn+' '+d.getDate()+'. '+(d.getMonth()+1)+'.)';
    if(diff===1)return 'Zítra ('+dn+' '+d.getDate()+'. '+(d.getMonth()+1)+'.)';
    return dn+' '+d.getDate()+'. '+(d.getMonth()+1)+'.';
}

function epgProgsInWin(v, wStart, wEnd, limit){
    var allP = epgPrograms(v), out = [], first = 0, last = allP.length, i;
    // Verify order once per programme array. Custom guides can contain overlapping
    // entries with unsorted end times; those still use the original full scan.
    if(allP.epgWindowOrdered === undefined){
        var ordered = true;
        for(i=1;i<last;i++){
            if(!(allP[i-1][0]<=allP[i][0] && allP[i-1][1]<=allP[i][1])){
                ordered=false;
                break;
            }
        }
        allP.epgWindowOrdered = ordered;
    }
    if(allP.epgWindowOrdered){
        var hi=last;
        while(first<hi){
            var mid=(first+hi)>>>1;
            if(allP[mid][1]<=wStart)first=mid+1;else hi=mid;
        }
        for(i=first;i<last&&allP[i][0]<wEnd&&(!limit||out.length<limit);i++){
            if(allP[i][1]>wStart)out.push(allP[i]);
        }
    }else{
        for(i=0;i<last&&(!limit||out.length<limit);i++){
            if(allP[i][1]>wStart&&allP[i][0]<wEnd)out.push(allP[i]);
        }
    }
    return out;
}

function epgPickProgram(v, wStart, wEnd, cursorT){
    return epgPickVisible(epgProgsInWin(v, wStart, wEnd), cursorT);
}

function epgPickVisible(vis, cursorT){
    if(!vis.length) return null;
    for(var i=0;i<vis.length;i++){
        if(vis[i][0] <= cursorT && vis[i][1] > cursorT) return vis[i];
    }
    var best = vis[0], bestDist = 1e12;
    for(var j=0;j<vis.length;j++){
        var mid = (vis[j][0] + vis[j][1]) / 2;
        var dist = Math.abs(mid - cursorT);
        if(dist < bestDist){ bestDist = dist; best = vis[j]; }
    }
    return best;
}

function closeEpgAct(){
    epgActOpen = false;
    var box = $('#epgAct');
    if(box){ box.style.display='none'; box.innerHTML=''; }
}

function openEpgAct(){
    if(!epgRows.length) return;
    var v = epgRows[epgRow], now = Date.now()/1000;
    var selP = epgPickProgram(v, epgWinStart, epgWinStart + EPG_WIN, epgCursorTime);
    var isLive = !!(selP && selP[0] <= now && selP[1] > now);
    epgActOpen = true;
    var box = $('#epgAct');
    box.innerHTML = '';
    box.style.display = 'block';
    node(box, 'h3', selP ? showLabel(selP) : v.name);
    node(box, 'p', v.num + '. ' + v.name + (selP ? '   ·   ' + time(selP[0]) + ' – ' + time(selP[1]) : '   ·   Program není k dispozici'));

    var actions = [];
    if(selP && !isLive){
        actions.push({ label: 'Vyhledat v PLAY.ER', fn: function(){ closeEpgAct(); openPlayer(selP[2], selP[3]||''); } });
        actions.push({ label: '▶ Přepnout na stanici ' + v.name, fn: function(){ playEpgStation(); } });
    } else {
        actions.push({ label: '▶ Přepnout na stanici ' + v.name, fn: function(){ playEpgStation(); } });
        if(selP) actions.push({ label: 'Vyhledat v PLAY.ER', fn: function(){ closeEpgAct(); openPlayer(selP[2], selP[3]||''); } });
        else actions.push({ label: 'Otevřít PLAY.ER', fn: function(){ closeEpgAct(); openPlayer(''); } });
    }
    actions.push({ label: fav(v) ? '★ Odebrat z oblíbených' : '☆ Přidat do oblíbených', fn: function(){
        closeEpgAct(); toggleEpgFavorite();
    } });
    actions.push({ label: 'Zavřít', fn: function(){ closeEpgAct(); } });

    epgActIdx = 0;
    actions.forEach(function(act, idx){
        var b = node(box, 'button', act.label);
        b.onclick = act.fn;
        if(idx === 0) b.focus();
    });
}

function renderEpgDetail(det, curCh, selP, now){
    var view = det.epgDetailView;
    if(!view){
        epgDetailLogo=placeChannelLogo(epgDetailLogo,det,'logo epgDetailLogo',curCh);
        var top = node(det, 'div', ''); top.id = 'epgDetTop';
        var name = document.createTextNode('');top.appendChild(name);
        var hours = node(top, 'span', '');
        var title = node(det, 'div', ''); title.id = 'epgDetTitle';
        var sub = node(det, 'div', ''); sub.id = 'epgDetSub';
        var lead = document.createTextNode('');sub.appendChild(lead);
        var bar = node(sub, 'span', ''); bar.id = 'epgDetBar';
        var tail = document.createTextNode('');sub.appendChild(tail);
        view = det.epgDetailView = {top:top,name:name,hours:hours,title:title,lead:lead,bar:bar,
            fill:node(bar,'i'),tail:tail,station:null,programme:undefined,star:false};
    }
    var star = !!curCh && fav(curCh);
    if(view.station !== curCh || view.star !== star){
        paintChannelLogo(epgDetailLogo,curCh);
        epgDetailLogo.logo.style.display = curCh ? '' : 'none';
        view.top.style.display = curCh ? '' : 'none';
        view.name.nodeValue = curCh ? curCh.num + '. ' + curCh.name + (star ? '  ★' : '') + '   ·   ' + curCh.g : '';
        view.station = curCh;
        view.star = star;
    }
    var titleText = !curCh ? 'Žádné stanice v této kategorii' : !selP ? 'Program není k dispozici' : selP[2];
    if(view.programme !== selP || view.titleText !== titleText){
        view.hours.textContent = selP ? time(selP[0]) + ' – ' + time(selP[1]) : '';
        view.title.innerHTML = '';
        view.title.textContent = titleText;
        if(selP && selP[3])node(view.title,'span',selP[3],'epBadge');
        view.programme = selP;
        view.titleText = titleText;
    }
    var live = selP && selP[0] <= now && selP[1] > now;
    var leadText, tailText = '';
    if(live){
        leadText = 'PRÁVĚ BĚŽÍ';
        var width = Math.max(0,Math.min(100,(now-selP[0])/(selP[1]-selP[0])*100))+'%';
        if(view.fill.style.width !== width)view.fill.style.width = width;
        tailText = 'zbývá ' + Math.max(1,Math.round((selP[1]-now)/60)) + ' min';
    } else if(selP && selP[0] > now){
        var waitMin = Math.round((selP[0]-now)/60);
        var waitTxt = waitMin < 60 ? ('za ' + waitMin + ' min') : ('za ' + Math.floor(waitMin/60) + ' h ' + (waitMin%60) + ' min');
        leadText = 'Začíná ' + waitTxt + '   ·   Délka ' + Math.round((selP[1]-selP[0])/60) + ' min';
    } else if(selP)leadText = 'Již odvysíláno';
    else leadText = curCh ? 'Pro tuto stanici nejsou v tomto časovém okně data EPG.' :
        'Stiskni [ ZELENÉ ] pro změnu kategorie nebo [ ZPĚT ] pro zavření.';
    var display = live ? '' : 'none';
    if(view.bar.style.display !== display)view.bar.style.display = display;
    if(view.lead.nodeValue !== leadText)view.lead.nodeValue = leadText;
    if(view.tail.nodeValue !== tailText)view.tail.nodeValue = tailText;
}

function renderEpg(force){
    if(menu !== 'guide') return;
    var now = Date.now()/1000;
    if(!epgWinStart) epgWinStart = Math.floor(now / 1800) * 1800;
    if(!epgCursorTime) epgCursorTime = now;
    epgRow = Math.max(0, Math.min(epgRow, epgRows.length - 1));
    var base = Math.floor(epgRow / EPG_ROWS) * EPG_ROWS;
    var data = typeof guide === 'undefined' ? null : guide;
    if(force || !epgView || epgView.rows !== epgRows || epgView.base !== base || epgView.start !== epgWinStart || epgView.data !== data){
        epgView = buildEpgPage(base, data);
    }
    var view = epgView, slot = view.slots[epgRow - base];
    var program = slot ? epgPickVisible(slot.programs, epgCursorTime) : null;
    var selected = slot ? slot.cells[program ? slot.programs.indexOf(program) : 0] : null;
    if(view.selected && view.selected !== selected) view.selected.el.className = view.selected.cls;
    if(view.active && view.active !== slot) view.active.row.className = 'epgRow';
    if(slot && view.active !== slot) slot.row.className = 'epgRow on';
    if(selected && view.selected !== selected) selected.el.className = selected.cls + ' sel';
    view.selected = selected;
    view.active = slot;
    view.count.textContent = (epgRows.length ? epgRow + 1 : 0) + ' / ' + epgRows.length + ' stanic';
    var second=Math.floor(now);
    if(view.clockAt!==second){
        view.clockAt=second;
        view.clock.textContent=time(now);
        var inWindow=now>=view.start&&now<=view.start+EPG_WIN;
        var left=((now-view.start)/EPG_WIN*100)+'%';
        view.markers.forEach(function(marker){
            marker.style.display=inWindow?'':'none';
            if(inWindow)marker.style.left=left;
        });
        view.slots.forEach(function(row){
            row.cells.forEach(function(cell){
                var p=cell.program;
                if(!p)return;
                var live=p[0]<=now&&p[1]>now;
                var cls='epgProg'+(live?' live':'');
                if(cell.cls!==cls){
                    cell.cls=cls;
                    cell.el.className=cls+(cell===view.selected?' sel':'');
                }
                if(live&&!cell.bar){
                    cell.bar=node(cell.el,'div','','epgPbar');
                    cell.fill=node(cell.bar,'i');
                }
                if(cell.bar){
                    cell.bar.style.display=live?'':'none';
                    if(live)cell.fill.style.width=(Math.max(0,Math.min(100,(now-p[0])/(p[1]-p[0])*100)))+'%';
                }
            });
        });
    }
    renderEpgDetail(view.detail, epgRows[epgRow], program, now);
}

function buildEpgPage(pageBase, data){
    var el = $('#epg'), wStart = epgWinStart, wEnd = wStart + EPG_WIN;
    var view = {rows:epgRows, base:pageBase, start:wStart, data:data, slots:[], markers:[]};
    el.innerHTML = '';
    el.style.display = 'block';

    var head = node(el, 'div', '', ''); head.id = 'epgHead';
    node(head, 'span', 'TV PROGRAM');
    node(head, 'span', groups[epgGroup] || 'Vše', 'epgCat');
    view.count = node(head, 'span', '', 'epgCnt');
    view.clock = node(head, 'span', '', 'epgNowClock');
    node(head, 'span', epgDayLabel(wStart) + '   ·   ' + time(wStart) + ' – ' + time(wEnd), 'epgWin');
    view.detail = epgView && epgView.detail;
    if(view.detail)el.appendChild(view.detail);
    else {view.detail = node(el, 'div', '', '');view.detail.id = 'epgDetail'}

    var axis = node(el, 'div', '', ''); axis.id = 'epgAxis';
    var aLeft = node(axis, 'div', 'STANICE', ''); aLeft.id = 'epgAxisLeft';
    var aRight = node(axis, 'div', '', ''); aRight.id = 'epgAxisRight';
    for(var m = 0; m < 6; m++){
        var tickT = wStart + m * 1800;
        var tk = node(aRight, 'div', time(tickT), 'epgTick');
        tk.style.left = (m * 100 / 6) + '%';
    }
    view.markers.push(node(aRight, 'div', '', 'epgNowDot'));

    var rowsBox = node(el, 'div', '', ''); rowsBox.id = 'epgRows';
    if(epgRows.length){
        epgRows.slice(pageBase, pageBase + EPG_ROWS).forEach(function(v, idx){
            var rIdx = pageBase + idx;
            var rDiv = node(rowsBox, 'div', '', 'epgRow');
            var chDiv = node(rDiv, 'div', '', 'epgCh');
            if(fav(v)) node(chDiv, 'b', '★');
            node(chDiv, 'small', String(v.num));
            epgGridLogos[idx] = placeChannelLogo(epgGridLogos[idx], chDiv, 'logo epgGridLogo', v);
            chDiv.appendChild(document.createTextNode(v.name));
            chDiv.onclick = function(){
                if(epgRow !== rIdx){ epgRow = rIdx; renderEpg(); }
                else { playEpgStation(); }
            };

            var trDiv = node(rDiv, 'div', '', 'epgTrack');
            for(var gl = 1; gl < 6; gl++){
                var lineEl = node(trDiv, 'div', '', 'epgGridLine');
                lineEl.style.left = (gl * 100 / 6) + '%';
            }
            view.markers.push(node(trDiv, 'div', '', 'epgNowDot'));

            var vis = epgProgsInWin(v, wStart, wEnd);
            var slot = {row:rDiv, programs:vis, cells:[]};
            view.slots.push(slot);
            if(!vis.length){
                var emp = node(trDiv, 'div', 'Program není k dispozici', 'epgProg empty');
                slot.cells.push({el:emp, cls:'epgProg empty'});
                emp.style.left = '0%';
                emp.style.width = '100%';
                emp.onclick = function(){ epgRow = rIdx; renderEpg(); openEpgAct(); };
            } else {
                for(var pi = 0; pi < vis.length; pi++){
                    var p = vis[pi];
                    var sClamped = Math.max(p[0], wStart);
                    var eClamped = Math.min(p[1], wEnd);
                    var leftPct = (sClamped - wStart) / EPG_WIN * 100;
                    var widthPct = Math.max(0.5, (eClamped - sClamped) / EPG_WIN * 100);
                    var pDiv = node(trDiv, 'div', '', 'epgProg');
                    slot.cells.push({el:pDiv, cls:'epgProg', program:p});
                    pDiv.style.left = leftPct + '%';
                    pDiv.style.width = widthPct + '%';
                    var prefix = p[0] < wStart ? '◀ ' : '';
                    pDiv.appendChild(document.createTextNode(prefix + showLabel(p)));
                    (function(rowI, prog){
                        pDiv.onclick = function(){
                            epgRow = rowI;
                            epgCursorTime = Math.max(wStart, Math.min(wEnd - 60, (prog[0] + prog[1]) / 2));
                            renderEpg();
                            openEpgAct();
                        };
                    })(rIdx, p);
                }
            }
        });
    }

    var foot = node(el, 'div', '', 'modeHints screenFooter'); foot.id = 'epgFoot';
    foot.innerHTML = '<span class="hintLeft"><span class="hintItem"><b class="keycap">[ ↑ ↓ ]</b> STANICE</span> ' +
        '<span class="hintItem"><b class="keycap">[ ← → ]</b> POŘAD / ČAS</span> <span class="hintItem"><b class="keycap">[ CH ± ]</b> STRÁNKA</span> ' +
        '<span class="hintItem"><b class="keycap">[ OK ]</b> AKCE</span> <span class="hintItem"><b class="keycap">[ ▶ ]</b> SLEDOVAT</span> ' +
        '<span class="hintItem"><b class="keycap">[ ZPĚT ]</b> ZAVŘÍT</span></span><span class="hintRight">' +
        '<b class="keycap hintItem">[ <b class="kred">PLAY.ER</b> ]</b> <b class="keycap hintItem">[ <b class="kgreen">KATEGORIE</b> ]</b> ' +
        '<b class="keycap hintItem">[ <b class="kyellow">OBLÍBENÉ</b> ]</b></span>';
    return view;
}

function epgShift(deltaX){
    if(!epgRows.length){
        var now0 = Date.now()/1000, minW0 = Math.floor(now0 / 1800) * 1800;
        epgWinStart = Math.max(minW0, Math.min(minW0 + 118800, epgWinStart + deltaX * 3600));
        epgCursorTime = epgWinStart + 1800;
        return renderEpg();
    }
    var v = epgRows[epgRow], now = Date.now()/1000;
    var minWin = Math.floor(now / 1800) * 1800;
    var maxWin = minWin + 118800;
    var wStart = epgWinStart, wEnd = wStart + EPG_WIN;
    var slot = epgView && epgView.rows === epgRows && epgView.start === wStart && epgView.slots[epgRow - epgView.base];
    var vis = slot ? slot.programs : epgProgsInWin(v, wStart, wEnd);
    var cur = epgPickVisible(vis, epgCursorTime);
    var idx = -1;
    if(cur){
        for(var i=0;i<vis.length;i++) if(vis[i][0]===cur[0]&&vis[i][2]===cur[2]){ idx=i; break; }
    }
    if(deltaX > 0){
        if(idx >= 0 && idx + 1 < vis.length){
            var nxt = vis[idx + 1];
            epgCursorTime = Math.max(wStart + 60, Math.min(wEnd - 60, (nxt[0] + nxt[1]) / 2));
            if(nxt[0] >= wEnd - 900 && wStart + 3600 <= maxWin){
                epgWinStart += 3600;
                epgCursorTime = Math.max(epgWinStart + 60, nxt[0] + 300);
            }
        } else {
            if(cur && cur[1] > wEnd && wStart + 3600 <= maxWin){
                epgWinStart += 3600;
                epgCursorTime = Math.max(epgWinStart + 60, Math.min(cur[1] - 60, epgWinStart + 1800));
            } else if(wStart + 3600 <= maxWin){
                epgWinStart += 3600;
                var afterVis = epgProgsInWin(v, epgWinStart, epgWinStart + EPG_WIN);
                var found = null;
                for(var j=0;j<afterVis.length;j++){
                    if(!cur || afterVis[j][0] >= cur[1] - 60){ found = afterVis[j]; break; }
                }
                epgCursorTime = found ? Math.max(epgWinStart + 60, Math.min(epgWinStart + EPG_WIN - 60, (found[0]+found[1])/2)) : (epgWinStart + EPG_WIN - 1800);
            }
        }
    } else {
        if(idx > 0){
            var prv = vis[idx - 1];
            epgCursorTime = Math.max(wStart + 60, Math.min(wEnd - 60, (prv[0] + prv[1]) / 2));
            if(prv[1] <= wStart + 900 && wStart - 3600 >= minWin){
                epgWinStart -= 3600;
                epgCursorTime = Math.min(epgWinStart + EPG_WIN - 60, prv[1] - 300);
            }
        } else if(wStart - 3600 >= minWin){
            epgWinStart = Math.max(minWin, wStart - 3600);
            epgCursorTime = epgWinStart + 900;
        } else {
            epgCursorTime = Math.max(now, wStart + 300);
        }
    }
    renderEpg();
}

function schedule(){
    if(!all.length)return;
    cancelChannelStep();cancelNumberTune();hideOsd();
    menu='guide';
    var now=Date.now()/1000;
    epgGroup=group;epgRows=groupRows(epgGroup);
    epgRow=epgRows===rows?pos:Math.max(0,epgRows.indexOf(current()));
    epgWinStart=Math.floor(now/1800)*1800;
    epgCursorTime=now;
    closeEpgAct();
    renderEpg();
}

function helpTV(){
    menu='help';dialog.style.display='block';dialog.innerHTML='';
    node(dialog,'h2','IPTV.ER   /   Ovládání');
    ['<b class="keycap">[ <b class="kwhite">← →</b> ]</b> KATEGORIE     •     <b class="keycap">[ <b class="kwhite">↑ ↓</b> ]</b> STANICE','<b class="keycap">[ <b class="kwhite">OK</b> ]</b>   Spustí stanici. Při sledování připne ovládací panel.','<b class="keycap">[ <b class="kwhite">← → / OK</b> ]</b> v panelu   Hledat v PLAY.ER, program, oblíbené, seznam.','<b class="keycap">[ <b class="kblue">PROGRAM</b> ]</b>   Časová osa TV programu všech stanic','<b class="keycap">[ <b class="kred">PLAY.ER</b> ]</b>   Přepnout na katalog a Trakt.tv seznamy','<b class="keycap">[ 0 ]</b>   Samostatná nula otevře TUBE|HAUS; další číslice vybere stanici.','<b class="keycap">[ <b class="kyellow">OBLÍBENÉ</b> ]</b>   Přidat nebo odebrat stanici (i při sledování)','<b class="keycap">[ <b class="kgreen">MENU</b> ]</b>   Playlisty, vlastní URL, Trakt IPTV scrobbling a nápověda','<b class="keycap">[ <b class="kwhite">ČÍSLA</b> ]</b> VOLBA STANICE     •     <b class="keycap">[ <b class="kwhite">CH ±</b> ]</b> STRÁNKY'].forEach(function(t){node(dialog,'div','','line').innerHTML=t});
    node(dialog,'label','').innerHTML='<b class="keycap">[ <b class="kwhite">OK</b> ]</b>  / <b class="keycap">[ <b class="kwhite">ZPĚT</b> ]</b> ZAVŘÍT'
}

// ---- Optional IPTV Trakt Scrobbling ----
var iptvScrobble = null, iptvBuffering = false;
var IPTV_SKIP_GROUPS = { 'Zprávy':1, 'Sport':1, 'Hudba':1, 'Politika':1, 'Náboženství':1 };

function finishIptvScrobble(disabling){
    var s = iptvScrobble;
    iptvScrobble = null;
    if(!s || (!s.scrobbled && !s.resolving) || !s.media || typeof trakt === 'undefined' || !trakt.isSignedIn()) return;
    var now = Date.now()/1000;
    var dur = Math.max(1, s.progStop - s.progStart);
    var pct = Math.max(0, Math.min(100, (now - s.progStart) / dur * 100));
    var watchedSec = ((s.suspendedAt || Date.now()) - s.startedAt) / 1000;
    var action = disabling ? 'pause' : pct >= 80 ? 'stop' : watchedSec >= 600 ? 'pause' : '';
    if(!action) return;
    if(s.scrobbled) trakt.scrobble(action, s.media, pct);
    else s.finish = {action: action, pct: pct};
}

function suspendIptvScrobble(){
    if(iptvScrobble && !iptvScrobble.suspendedAt)iptvScrobble.suspendedAt=Date.now();
}
function resumeIptvScrobble(){
    if(iptvScrobble && iptvScrobble.suspendedAt){
        iptvScrobble.startedAt+=Math.max(0,Date.now()-iptvScrobble.suspendedAt);
        iptvScrobble.suspendedAt=0;
    }
}
function startIptvScrobble(snap){
    if(!iptvReady||iptvBuffering)return;
    snap.resolving = true;
    var pct = Math.max(0, Math.min(100, (Date.now()/1000 - snap.progStart) / Math.max(1, snap.progStop - snap.progStart) * 100));
    trakt.scrobble('start', snap.media, pct, function(ok){
        snap.resolving = false;
        if(snap.finish){
            var finalUpdate = snap.finish;
            snap.finish = null;
            if(ok) trakt.scrobble(finalUpdate.action, snap.media, finalUpdate.pct);
            return;
        }
        if(!playing || iptvScrobble !== snap) return;
        if(ok){
            snap.scrobbled = true;
            if($('#osd').style.display === 'block') osd('', osdPinned);
        } else snap.retryAt = Date.now() + 30000;
    });
}

function tickIptvScrobble(){
    if(!iptvReady || iptvBuffering || !iptvScrobbleEnabled || typeof trakt === 'undefined' || !trakt.isSignedIn()) return;
    var v = current();
    if(!v || IPTV_SKIP_GROUPS[v.g]) return;
    var a = liveData(), c = a.current;
    if(!c || !c[2] || c[1] <= c[0]){
        if(iptvScrobble) finishIptvScrobble();
        return;
    }
    if(!iptvScrobble || iptvScrobble.key !== v.key || iptvScrobble.progStart !== c[0] || iptvScrobble.title !== c[2]){
        if(iptvScrobble) finishIptvScrobble();
        iptvScrobble = {
            key: v.key, progStart: c[0], progStop: c[1], title: c[2], ep: c[3] || '',
            startedAt: Date.now(), resolving: false, resolved: false, scrobbled: false, media: null
        };
        return;
    }
    var watchedSec = (Date.now() - iptvScrobble.startedAt) / 1000;
    if(watchedSec < 120 || iptvScrobble.scrobbled || iptvScrobble.resolving) return;

    var snap = iptvScrobble;
    if(Date.now() < (snap.retryAt || 0)) return;
    if(snap.resolved){
        if(snap.media) startIptvScrobble(snap);
        return;
    }
    snap.resolving = true;
    var rawQ = snap.title + (snap.ep ? ' ' + snap.ep : '');
    var parsed = trakt.parseTitle(rawQ);
    if(!parsed.title || parsed.title.length < 2){ snap.resolving = false; snap.resolved = true; return; }
    trakt.resolveMedia({
        title: parsed.title,
        year: parsed.year,
        isSeries: parsed.isSeries ? true : undefined,
        season: parsed.season,
        episode: parsed.episode
    }, function(media, err){
        snap.resolving = false;
        if(!playing || iptvScrobble !== snap || !trakt.isSignedIn()) return;
        if(err){ snap.retryAt = Date.now() + 30000; return; }
        snap.resolved = true;
        if(!media) return;
        if(media.traktType === 'show' && !trakt.hasEpisode(media)) return;
        snap.media = media;
        startIptvScrobble(snap);
    });
}

function cleanup(keepScrobble){
    cancelChannelStep();
    if(!keepScrobble){activeIptvTune=null;finishIptvScrobble()}
    else suspendIptvScrobble();
    iptvReady=false;
    iptvBuffering=false;
    hideOsd();++seq;clearTimeout(watch);watch=0;clearTimeout(reconnectTimer);clearTimeout(bufferTimer);bufferTimer=0;
    $('#bufferStatus').style.display='none';
    if(nativeMode){try{av.stop()}catch(e){}try{av.close()}catch(e){}}
    nativeMode=false;
    vid.onerror=vid.onplaying=vid.onended=vid.ontimeupdate=vid.onwaiting=null;
    if(webSourceActive){
        webSourceActive=false;
        try{vid.pause()}catch(e){}
        vid.removeAttribute('src');
        try{vid.load()}catch(e){}
    }
    vid.style.display=obj.style.display=$('#osd').style.display='none'
}
function reportIptvState(){if(typeof trakt!=='undefined'&&trakt.pushState)trakt.pushState()}
function stop(error){cancelNumberTune();cleanup();playing=false;if(document.body)document.body.style.background='';refreshFavoriteSelection();if(typeof scheduleGuideSave==='function')scheduleGuideSave();schedulePlaylistSave();$('main').style.display='block';flush();draw();reportIptvState();if(error)notice(error)}
function liveElapsedClock(){
    var perf=window.performance;
    return perf&&typeof perf.now==='function'?perf.now():Date.now()
}
function useRefreshedLiveStation(){
    var tune=activeIptvTune;
    // Keep the visible playlist and the playback session. Only replace the
    // current station when both versions of the same playlist agree on its ID.
    if(!tune||tune.fallback||!tune.station.id||tune.station.tuneSource==='nova'||
        source!==tune.source||!deferred||deferred[1]!==tune.source||deferred[2])return;
    var key=tune.station.key,updated=uniqueChannel(deferred[0],key);
    if(updated&&uniqueChannel(baseRows,key))tune.station=updated
}
function play(html,retries){
    var continuing=typeof retries==='number'&&!!activeIptvTune;
    var v=continuing?activeIptvTune.station:current();
    if(!v)return;
    if(!continuing){pendingTune='';pendingLiveReturn=null;pendingNovaGroup=false;retries=0}
    cleanup(continuing);
    var token=seq,lastPosition=-1,stableSince=null,lastAdvance=null,announced=false,buffering=false,bufferGrace=true;
    if(!continuing)activeIptvTune={station:v,source:source,fallback:sourceFallback,session:'iptv-'+iptvBootAt+'-'+token};
    playing=true;$('main').style.display='none';
    if(document.body)document.body.style.background='transparent';
    if(typeof pauseExternalGuide==='function')pauseExternalGuide();
    osd(retries?'Obnovuji připojení…':'Připojuji…');
    if(!continuing)reportIptvState();

    function failed(){
        if(token!==seq)return;
        if(channelStep>=0)return commitChannelStep();
        if((lastAdvance!==null||(announced&&buffering))&&!retries){
            cleanup(true);
            var retryToken=seq;
            osd('Obnovuji připojení…');
            reportIptvState();
            reconnectTimer=setTimeout(function(){
                if(retryToken!==seq||!playing||swapping)return;
                if(channelStep>=0)return commitChannelStep();
                useRefreshedLiveStation();
                play(html,1)
            },LIVE_RETRY_MS);
            return;
        }
        if(nativeMode)play(true,retries);
        else stop('Stanici nelze přehrát. Zkus jinou stanici nebo obnov playlist.')
    }
    function readLivePosition(){
        try{
            var measured=nativeMode?av.getCurrentTime():webSourceActive?vid.currentTime:null;
            if(typeof measured==='number'&&isFinite(measured)&&measured>=0)return measured
        }catch(e){}
        return null
    }
    function checkProgress(){
        if(token!==seq)return;
        var remaining=LIVE_STALL_MS-(liveElapsedClock()-lastAdvance);
        if(remaining<=0){
            // Some players keep advancing even when they stop sending time events.
            var measured=readLivePosition();
            if(measured!==null&&measured>lastPosition)progress(measured);
            remaining=LIVE_STALL_MS-(liveElapsedClock()-lastAdvance)
        }
        if(remaining>0)watch=setTimeout(checkProgress,remaining);
        else failed()
    }
    function bufferStart(){
        if(token!==seq)return;
        buffering=true;
        stableSince=null;
        iptvBuffering=true;
        suspendIptvScrobble();
        if(!announced)return;
        if(lastAdvance===null&&!watch){
            var atBufferStart=readLivePosition();
            watch=setTimeout(function(){
                if(token!==seq||!buffering)return;
                var measured=readLivePosition();
                if(atBufferStart!==null&&measured!==null&&measured>atBufferStart)progress(measured);
                else failed()
            },LIVE_STALL_MS)
        }
        if(bufferTimer||$('#bufferStatus').style.display==='block')return;
        bufferTimer=setTimeout(function(){
            bufferTimer=0;
            if(token===seq&&buffering&&playing)$('#bufferStatus').style.display='block'
        },1500)
    }
    function bufferEnd(){
        if(token!==seq)return;
        // AVPlay may report buffering complete before the next playback clock update.
        if(buffering&&lastAdvance!==null&&bufferGrace){lastAdvance=liveElapsedClock();bufferGrace=false}
        if(announced&&lastAdvance===null){clearTimeout(watch);watch=0}
        buffering=false;
        iptvBuffering=false;
        if(iptvReady)resumeIptvScrobble();
        clearTimeout(bufferTimer);bufferTimer=0;$('#bufferStatus').style.display='none'
    }
    function progress(position){
        if(token!==seq||!(position>0)||!isFinite(position)||position===lastPosition)return;
        if(buffering)bufferEnd();
        var firstAdvance=lastAdvance===null,now=liveElapsedClock();
        if(stableSince===null||position<lastPosition||now<lastAdvance)stableSince=now;
        lastPosition=position;lastAdvance=now;bufferGrace=true;
        if(firstAdvance){clearTimeout(watch);watch=setTimeout(checkProgress,LIVE_STALL_MS)}
        // Buffer completions alone do not make an interrupted run stable.
        if(retries&&lastAdvance-stableSince>=LIVE_STABLE_MS)retries=0
    }
    function ready(){
        if(token!==seq||announced)return;
        announced=true;
        iptvReady=true;
        if(!buffering)resumeIptvScrobble();
        // Older TVs may not report a changing clock. In that case, require explicit buffering.
        if(lastAdvance===null){clearTimeout(watch);watch=0}
        if(buffering)bufferStart();
        save('last',v.key);tickIptvScrobble();
        if(!menu)osd();
        reportIptvState()
    }
    watch=setTimeout(failed,15000);
    if(av&&html!==true){
        nativeMode=true;obj.style.display='block';try{
            av.open(v.url);av.setDisplayRect(0,0,1920,1080);
            if(v.ua)try{av.setStreamingProperty('USER_AGENT',v.ua)}catch(e){}
            if(iptvRebuffer!=='tv')try{av.setBufferingParam('PLAYER_BUFFER_FOR_RESUME','PLAYER_BUFFER_SIZE_IN_SECOND',iptvRebuffer)}catch(e){}
            // Do not call play, stop or close while AVPlay is delivering its callback.
            var nativeFailure=function(){setTimeout(failed,0)};
            av.setListener({onerror:nativeFailure,onstreamcompleted:nativeFailure,oncurrentplaytime:progress,
                onbufferingstart:bufferStart,onbufferingcomplete:bufferEnd});
            av.prepareAsync(function(){
                setTimeout(function(){
                    if(token!==seq||announced)return;
                    try{av.play();ready()}catch(e){failed()}
                },0)
            },nativeFailure)
        }catch(e){failed()}
    }else{
        vid.style.display='block';
        vid.onerror=vid.onended=failed;
        vid.onplaying=function(){bufferEnd();ready()};
        vid.onwaiting=bufferStart;
        vid.ontimeupdate=function(){progress(vid.currentTime)};
        webSourceActive=true;
        vid.src=v.url;
        try{var p=vid.play();if(p&&p.catch)p.catch(failed)}catch(e){failed()}
    }
}
function cancelNumberTune(){clearTimeout(jt);jump=''}
function cancelChannelStep(){
    if(channelStep<0)return;
    clearTimeout(channelStepTimer);
    channelStep=-1;
    $('#channelPreview').style.display='none'
}
function commitChannelStep(){
    var target=channelStep;
    cancelChannelStep();
    if(!playing||menu||swapping||!rows[target]||target===pos)return;
    pos=target;
    play()
}
function queueChannelStep(n){
    cancelNumberTune();pendingTune='';
    var next=((channelStep<0?pos:channelStep)+n+rows.length)%rows.length;
    if(next===pos){cancelChannelStep();return true}
    if(channelStep<0)hideOsd();
    channelStep=next;
    var v=rows[next],preview=$('#channelPreview');
    preview.textContent='Přepnout na '+v.num+' · '+v.name;
    preview.style.display='block';
    clearTimeout(channelStepTimer);
    channelStepTimer=setTimeout(commitChannelStep,170);
    return true
}
function move(n){
    if(!rows.length)return;
    if(playing)return queueChannelStep(n);
    pos=(pos+n+rows.length*10)%rows.length;
    if(paintChannelRows(false))statusBar();
    panel()
}
function setFavorite(v){
    if(!v)return;
    var i=favorites.indexOf(v.key);
    if(i>=0){favorites.splice(i,1);if(!--favoriteCounts[v.key])delete favoriteCounts[v.key]}
    else{favorites.push(v.key);favoriteCounts[v.key]=(favoriteCounts[v.key]||0)+1}
    save('iptv.fav',favorites);notice(i<0?'Přidáno do oblíbených':'Odebráno z oblíbených')
}
function refreshFavoriteSelection(){
    if(group!==1)return;
    var selected=current();rows=groupRows(1);
    var index=rows.indexOf(selected);
    pos=index<0?Math.max(0,Math.min(pos,rows.length-1)):index
}
function toggle(){var v=current();if(!v)return;setFavorite(v);if(!playing){refreshFavoriteSelection();draw()}}
function toggleEpgFavorite(){
    if(!epgRows[epgRow])return;
    setFavorite(epgRows[epgRow]);
    if(epgGroup===1)epgRows=groupRows(1);
    if(!playing){refreshFavoriteSelection();draw()}
    else renderEpg()
}

function playEpgStation(){
    if(!epgRows[epgRow])return;
    group=epgGroup;rows=epgRows;pos=epgRow;
    // Keep the guide's list until this station starts; closing normally applies deferred data.
    closeMenu(true);
    play()
}

function handleEpgKey(k, back, repeat){
    if(epgActOpen){
        var btns = $('#epgAct').querySelectorAll('button');
        if(back || k === 406){ closeEpgAct(); return; }
        if(k === 38 || k === 37){ epgActIdx = (epgActIdx - 1 + btns.length) % btns.length; btns[epgActIdx].focus(); return; }
        if(k === 40 || k === 39){ epgActIdx = (epgActIdx + 1) % btns.length; btns[epgActIdx].focus(); return; }
        if(k === 13 && !repeat){ btns[epgActIdx].click(); return; }
        return;
    }
    if(back || k === 406 || k === 458) return closeMenu();
    if(k === 403 && !repeat){
        if(!epgRows.length) return openPlayer('');
        var p = epgPickProgram(epgRows[epgRow], epgWinStart, epgWinStart + EPG_WIN, epgCursorTime);
        return openPlayer(p ? p[2] : '', p && p[3] ? p[3] : '');
    }
    if(k === 415 && !repeat && epgRows.length){
        playEpgStation(); return;
    }
    if(k === 13 && !repeat){ return openEpgAct(); }
    if(k === 405 || k === 89){
        return toggleEpgFavorite();
    }
    if(k === 404 || k === 71){
        epgGroup = (epgGroup + 1) % groups.length;
        epgRows = groupRows(epgGroup); epgRow = 0;
        return renderEpg(true);
    }
    if(k === 48){
        var now = Date.now()/1000;
        epgWinStart = Math.floor(now / 1800) * 1800;
        epgCursorTime = now;
        renderEpg(); return;
    }
    if(k === 38 || k === 40){
        if(epgRows.length){
            epgRow = (epgRow + (k === 38 ? -1 : 1) + epgRows.length) % epgRows.length;
            renderEpg();
        }
        return;
    }
    if(k === 427 || k === 428){
        if(epgRows.length){
            epgRow = (epgRow + (k === 427 ? EPG_ROWS : -EPG_ROWS) + epgRows.length * 10) % epgRows.length;
            renderEpg();
        }
        return;
    }
    if(k === 37 || k === 39){ return epgShift(k === 37 ? -1 : 1); }
    if(k === 412 || k === 417){
        var now2 = Date.now()/1000, minW = Math.floor(now2 / 1800) * 1800;
        epgWinStart = Math.max(minW, Math.min(minW + 118800, epgWinStart + (k === 412 ? -7200 : 7200)));
        epgCursorTime = Math.max(epgWinStart + 60, Math.min(epgWinStart + EPG_WIN - 60, epgCursorTime + (k === 412 ? -7200 : 7200)));
        renderEpg(); return;
    }
}

function handleKey(k, repeat, e){
    var back=k===10009||k===27||k===461;
    pendingLiveReturn=null;
    if(jump==='0'&&(k<48||k>57)&&!back&&k!==413){cancelNumberTune();flush()}
    if(back||k===413){pendingTune='';cancelChannelStep();var hadNumber=!!jump;cancelNumberTune();if(hadNumber)flush()}
    if(k===413&&playing){if(e)e.preventDefault();if(menu)closeMenu(true);return stop()}
    if(menu==='guide'){if(e)e.preventDefault();return handleEpgKey(k,back,repeat)}
    if(k===403&&!repeat){if(e)e.preventDefault();return openPlayer('')}
    if(menu==='sources'){
        if(back||k===65385){if(e)e.preventDefault();closeMenu();return}
        if(k===38||k===40){if(e)e.preventDefault();var a=dialog.querySelectorAll('input,button'),i=Array.prototype.indexOf.call(a,document.activeElement);a[(i+(k===38?-1:1)+a.length)%a.length].focus();return}
        if(k===13&&document.activeElement.tagName==='BUTTON'){if(e)e.preventDefault();document.activeElement.click();return}
        if((k===13||k===65376)&&document.activeElement.tagName==='INPUT'){if(e)e.preventDefault();if(document.activeElement.nextSibling)document.activeElement.nextSibling.click()}return}
        if(e)e.preventDefault();
        if(menu){
            if(back||k===13||k===406)return closeMenu();if(menu==='help')return;return}
            if(back){if(playing){if(osdPinned)return hideOsd();return stop()}if(group)return select(0);try{window.tizen.application.getCurrentApplication().exit()}catch(err){}return}
            if(k>=48&&k<=57){cancelChannelStep();pendingTune='';clearTimeout(jt);jump+=String(k-48);notice(jump==='0'?'0 · TUBE|HAUS / pokračuj číslem stanice':'Stanice '+jump);jt=setTimeout(function(){var digits=jump,n=+digits;jump='';if(digits==='0')return openTube();if(n>0&&n<=all.length){select(0);pos=n-1;play()}else flush()},1050);return}
            if(playing){
                if(k===406||k===458){return schedule()}
                if(k===405||k===89){toggle();if(osdPinned)osd('',true);return}
                if(k===427||k===38)return move(1);
                if(k===428||k===40)return move(-1);
                if(osdPinned){
                    if(k===37||k===39){osdIndex=(osdIndex+(k===37?3:1))%4;return osd('',true)}
                    if(k===13&&!repeat)return osdAction(osdIndex);
                    if(k===457)return hideOsd();
                    return;
                }
                if(k===13||k===457){osdIndex=0;return osd('',true)}
                if(k===39)return move(1);
                if(k===37)return move(-1);
                return osd();
            }
            if(k===37||k===39)return select(group+(k===37?-1:1));
            if(k===38||k===40)return move(k===38?-1:1);
            if(k===427||k===428)return move(k===427?channelPageSize:-channelPageSize);
            if(k===13||k===415)return play();
            if(k===405||k===89)return toggle();
            if(k===404||k===71)return sources();
            if(k===457)return helpTV();if(k===406||k===458||k===66){return schedule()}
            if(k===82)openPlayer('')
}

var channelTrackKeys=Object.create(null);
document.addEventListener('keydown',function(e){
    if(swapping){e.preventDefault();return}
    var channelKey=channelTrackKeys[e.keyCode];
    if(channelKey){
        if(!playing||menu||e.repeat)return;
        return handleKey(channelKey,false,e)
    }
    handleKey(e.keyCode,e.repeat,e)
});
['ChannelUp','ChannelDown','ColorF0Red','ColorF1Green','ColorF2Yellow','ColorF3Blue','Guide','Info','MediaStop','MediaPlay','MediaRewind','MediaFastForward','0','1','2','3','4','5','6','7','8','9'].forEach(function(k){try{window.tizen.tvinputdevice.registerKey(k)}catch(e){}});
['MediaTrackNext','MediaTrackPrevious'].forEach(function(name,index){
    try{
        var input=window.tizen.tvinputdevice,supported=input.getKey(name),code=supported&&supported.code;
        if(typeof code!=='number'||!(code>0)||code%1!==0||(code>=48&&code<=57)||
            [13,27,37,38,39,40,66,71,82,89,403,404,405,406,412,413,415,417,427,428,457,458,461,10009,65376,65385].indexOf(code)!==-1||
            channelTrackKeys[code])return;
        input.registerKey(name);
        channelTrackKeys[code]=index?428:427
    }catch(e){}
});
function suspendIptvPage(){
    var cancelledTune=!!pendingTune,hadNumber=!!jump;
    pendingTune='';pendingLiveReturn=null;
    cancelNumberTune();cancelChannelStep();
    if(playing)stop();
    else{
        if(hadNumber)flush();
        if(cancelledTune)reportIptvState()
    }
}
document.addEventListener('visibilitychange',function(){if(document.hidden)suspendIptvPage()});
if(window.addEventListener)window.addEventListener('pagehide',suspendIptvPage);
var legacyNovaSource=source==='builtin:nova';
if(legacyNovaSource){
    source=cached&&typeof cached.url==='string'&&/^https?:\/\//i.test(cached.url)?cached.url:urls[0];
    save('source',source)
}
var initial=source,initialList=cachedPlaylistRows(source);
if(cached&&cached.url===source&&!initialList.length){cached=null;parsedCacheRef=null;parsedCacheRows=null}
var refreshOnOpen=!initialList.length||!playlistIsFresh(source);
refresh='Uložený seznam';
if(initialList.length)apply(initialList,source);else apply(parse(builtin),urls[0],true);
initialList=null;
$('#brandSwitch').onclick=function(){openPlayer('')};
if(legacyNovaSource&&novaEnabled){
    var oldNovaLast=load('last','');
    if(hasChannel(all,'nova:'+oldNovaLast)){save('last','nova:'+oldNovaLast);select(0,'nova:'+oldNovaLast)}
}
var savedTV=load('tvBookmark',null);
if(savedTV&&legacyNovaSource&&novaEnabled&&hasChannel(all,'nova:'+savedTV.key)){
    savedTV.key='nova:'+savedTV.key;save('tvBookmark',savedTV)
}
if(savedTV)selectBookmark(savedTV);
var remoteTune=location.hash==='#remote=1'?load('remoteTune',null):null;
var liveReturn=location.hash==='#live'&&!document.hidden&&savedTV&&typeof savedTV.key==='string'&&savedTV.key;
var resumeNow=liveReturn&&current()&&current().key===savedTV.key;
if(liveReturn&&!resumeNow&&savedTV.key.indexOf('nova:')!==0){pendingLiveReturn=savedTV;refreshOnOpen=true}
if(refreshOnOpen)fetchList(initial,false);
if(remoteTune){
    save('remoteTune',null);
    tuneRemote(remoteTune.key,remoteTune.source);
}else if(resumeNow)play();
setTimeout(function(){updateGuide(false)},6000);
if(typeof trakt!=='undefined'&&trakt.startRemote){
    setTimeout(trakt.syncLocalCsfd,1200);
    trakt.startRemote({
        getState:function(){
            var tune=playing&&activeIptvTune,v=tune?tune.station:current();
            var a=iptvReady?liveData(v):{current:null,now:Date.now()/1000},c=a.current;
            var fromLan=tune?tune.source===lanPl&&!tune.fallback:source===lanPl&&!sourceFallback;
            var dur=c?Math.max(0,c[1]-c[0]):0,cur=c?Math.max(0,a.now-c[0]):0;
            return {
                page:'iptv',
                playing:iptvReady,
                iptvConnecting:playing&&!iptvReady,
                iptvTunePending:!!pendingTune,
                playSession:iptvPlaySession(),
                paused:false,
                title:(c&&c[2])||(v&&v.name)||'',
                      show:(v&&v.name)||'',
                      time:Math.round(cur),
                      duration:Math.round(dur),
                      channel:(v&&v.name)||'',
                      channelKey:(v&&(v.tuneKey||v.key))||'',
                      channelArtGroup:(v&&v.artGroup)||'',
                      channelSource:v&&v.tuneSource==='nova'?'nova':fromLan?'':'external'
            };
        },
        onCmd:function(cmd){
            if(!cmd||!cmd.action||(cmd.playSession&&cmd.playSession!==iptvPlaySession()))return;
            if(cmd.action==='nav'&&cmd.target==='toggle_tube')return openTube();
            if(cmd.action==='key'){if(handleKey(cmd.code,false,null)!==true)trakt.pushState();return}
            if(cmd.action==='tune'&&cmd.key){
                tuneRemote(cmd.key,cmd.source);
                return;
            }
            if(cmd.action==='search'||cmd.action==='play_url'){return openRemoteInPlayer(cmd)}
            if(cmd.action==='tube_play'||(cmd.action==='nav'&&cmd.target==='tube')){return openTube(cmd)}
            if(cmd.action==='nav'&&cmd.target==='play'){return openPlayer('')}
            if(cmd.action==='notice'&&cmd.text){notice(cmd.text)}
        }
    });
}
setInterval(function(){
    statusBar();panel();
    if(menu==='guide')renderEpg();
    if(playing)tickIptvScrobble();
    if(!playing&&!menu&&!request){
        // The displayed list can be a local fallback while the saved source is offline.
        var selected=load('source',source);
        if(!playlistIsFresh(selected)&&Date.now()>=playlistRetry)fetchList(selected,false);
        else updateGuide(false);
    }
},30000);

if(typeof tubeWake!=='undefined')stopTubeWake=tubeWake.start(function(cast){return openTube(null,cast)});
