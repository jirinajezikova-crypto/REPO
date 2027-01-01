'use strict';
const BASE='https://yt.south-fork.uk', YT='https://www.youtube.com';
const LAN='http://192.168.200.100:58080', FALLBACK='https://tube.haus';
const destinations=[BASE,LAN,FALLBACK];
const hosts=['youtube.com','www.youtube.com','m.youtube.com','youtu.be','music.youtube.com','www.youtube-nocookie.com'];
const route=/^(?:\/|\/watch|\/shorts\/[\w-]{11}|\/playlist|\/results|\/feed\/(?:trending|subscriptions|history|library|music)|\/(?:channel|user|c)\/[^/]+(?:\/(?:featured|videos|shorts|streams|playlists))?|\/@[^/]+(?:\/(?:featured|videos|shorts|streams|playlists))?)$/;
function convert(raw, original=false, time=0, destination=BASE){try{
 const u=new URL(raw); if(!['http:','https:'].includes(u.protocol)||(!hosts.includes(u.hostname)&&!destinations.includes(u.origin)))return null;
 if(u.hostname==='music.youtube.com'&&!original)return destination+'/feed/music';
 let path=u.pathname.replace(/\/$/,'')||'/'; const m=/^\/(?:live|embed)\/([\w-]{11})$/.exec(path);
 if(u.hostname==='youtu.be'||m){const id=m?m[1]:path.slice(1);if(!/^[\w-]{11}$/.test(id))return null;path='/watch';u.searchParams.set('v',id);}
 if(!route.test(path)||path==='/watch'&&!/^[\w-]{11}$/.test(u.searchParams.get('v')||'')||path==='/playlist'&&!u.searchParams.has('list'))return null;
 for(const k of [...u.searchParams.keys()])if(/^utm_/i.test(k)||/^(si|pp|feature|gclid|fbclid|ab_channel|source_ve_path|embeds_referring_euri|embeds_referring_origin|sqp|rs|c|ved|ei|usg|yt)$/i.test(k))u.searchParams.delete(k);
 if(time>=1&&Number.isFinite(time)&&(/\/(watch|shorts)/.test(path))) {u.searchParams.delete('start');u.searchParams.set('t',Math.floor(time)+'s');}
 if(original)u.searchParams.set('yt','1');return (original?YT:destination)+path+u.search+u.hash;
}catch{return null;}}
