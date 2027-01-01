'use strict';

const redirectorPopup = (() => {
    const $ = id => document.getElementById(id);
    const routeLabels = {browser:'[ CHROME ]',kodi:'[ KODI ]',tv:'[ SAMSUNG ]'};
    const route = $('route-target');
    const automatic = $('auto-route');
    let tab;
    let updatingRoute = false;

    async function send(message) {
        const reply = await chrome.runtime.sendMessage(message);
        if (reply?.error) throw Error(reply.error);
        return reply;
    }

    async function show(state) {
        const mode = state.device.mode;
        const paused = state.until > Date.now();
        const active = !paused && state.until !== -1;
        const profiles = state.deviceProfiles || {};
        for (const option of route.options) {
            option.disabled = option.value !== 'browser' && option.value !== mode && !profiles[option.value];
        }
        route.value = mode;
        automatic.checked = active;
        automatic.disabled = route.disabled = updatingRoute;
        $('route-label').textContent = routeLabels[mode];
        $('fallback').checked = state.fallback;
        if (paused) {
            const until = new Date(state.until).toLocaleTimeString('cs-CZ',{hour:'2-digit',minute:'2-digit'});
            $('status').textContent = 'Ⅱ PAUZA DO ' + until;
        } else if (!active) $('status').textContent = 'AUTOMATIKA VYPNUTÁ';
        else if (!state.enabled) $('status').textContent = 'SERVER NEDOSTUPNÝ';
        else $('status').textContent = mode !== 'browser' ? '▶ ' + routeLabels[mode] + ' · AUTOMATICKY'
            : '▶ [ CHROME ] · ' + new URL(state.destination).host;
        $('status').parentElement.classList.toggle('error', active && !state.enabled);
        $('route-hint').textContent = mode === 'browser'
            ? 'Podporované odkazy se otevřou v TubeHaus. Kodi a Samsung přidáš v nastavení zařízení.'
            : 'Po zapnutí stačí kliknout na podporovaný odkaz. Příkaz se odešle na ' +
                (mode === 'kodi' ? 'Kodi.' : 'Samsung TV.');
        if (Number.isInteger(tab?.id)) {
            const bypass = await send({type:'tab',tabId:tab.id,read:true});
            $('tab').textContent = bypass.bypass ? 'Zrušit vynechání panelu' : 'Vynechat tento panel';
        }
    }

    function showError(error) {
        $('status').textContent = error.message;
        $('status').parentElement.classList.add('error');
    }

    async function updateRoute(message) {
        updatingRoute = true;
        route.disabled = automatic.disabled = true;
        try {
            await send(message);
            updatingRoute = false;
            await show(await send({type:'state'}));
        } catch (error) {
            updatingRoute = false;
            try { await show(await send({type:'state'})); } catch {}
            showError(error);
        } finally {
            route.disabled = automatic.disabled = false;
        }
    }

    async function target() {
        if (!Number.isInteger(tab?.id)) throw Error('Otevři podporované video nebo skladbu.');
        const current=await chrome.tabs.get(tab.id);
        let time=0;
        try { time=(await chrome.tabs.sendMessage(tab.id,{type:'time'})).time; } catch {}
        const url=convert(current.url,destinations.includes(new URL(current.url).origin),time,
            (await send({type:'state'})).destination);
        if (!url) throw Error('Tuto stránku nelze převést.');
        return url;
    }

    function bind(id, handler) {
        $(id).addEventListener('click', () => Promise.resolve().then(handler).catch(showError));
    }

    async function init() {
        $('extension-version').textContent = ' · ' + chrome.runtime.getManifest().version;
        [tab]=await chrome.tabs.query({active:true,currentWindow:true});
        await show(await send({type:'state'}));
        route.addEventListener('change',()=>updateRoute({type:'routeTarget',mode:route.value}));
        automatic.addEventListener('change',()=>updateRoute({type:'mode',until:automatic.checked?0:-1}));
        bind('switch',async()=>chrome.tabs.update(tab.id,{url:await target()}));
        bind('new',async()=>chrome.tabs.create({url:await target()}));
        bind('copy',async()=>{
            await navigator.clipboard.writeText(await target());
            $('status').textContent='Odkaz zkopírován.';
        });
        bind('tab',async()=>{
            await send({type:'tab',tabId:tab?.id});
            await show(await send({type:'state'}));
        });
        bind('pause',()=>updateRoute({type:'mode',until:Date.now()+300000}));
        bind('probe',async()=>show(await send({type:'probe'})));
        $('fallback').addEventListener('change',async()=>{
            try{await show(await send({type:'fallback',value:$('fallback').checked}));}
            catch(error){showError(error);}
        });
    }

    init().catch(showError);
    return {send,show};
})();
