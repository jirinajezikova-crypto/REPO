'use strict';
async function switchSite(original){const v=document.querySelector('video');const u=convert(location.href,original,v?.currentTime||0,(await chrome.runtime.sendMessage({type:'state'})).destination);if(u)location.assign(u);}
chrome.runtime.onMessage.addListener((m,s,reply)=>{if(m.type==='time'){reply({time:document.querySelector('video')?.currentTime||0});} });
window.addEventListener('keydown',e=>{if(!e.altKey||e.ctrlKey||e.shiftKey||e.metaKey||e.repeat||e.target?.closest?.('input,textarea,select,[contenteditable=true]'))return;const k=e.key.toLowerCase();if(k==='y'&&destinations.includes(location.origin)||k==='t'&&hosts.includes(location.hostname)){e.preventDefault();switchSite(k==='y');}},true);
// Clean tracking parameters on the destination without triggering another network navigation.
if(destinations.includes(location.origin)){const clean=()=>{const u=convert(location.href,false,0,location.origin);if(u&&u!==location.href)history.replaceState(history.state,'',u);};window.addEventListener('DOMContentLoaded',clean,{once:true});}
