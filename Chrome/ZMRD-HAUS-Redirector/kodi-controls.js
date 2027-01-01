'use strict';

(() => {
    const $ = id => document.getElementById(id);
    const controls = $('kodi-controls');
    const volume = $('kodi-volume'), mute = $('kodi-mute'), slider = $('kodi-seek');
    const previous = $('kodi-previous'), playPause = $('kodi-play-pause'), next = $('kodi-next');
    const status = $('kodi-control-status');
    let poll = 0, autoPoll = 0, revision = 0, busy = false, current = null, editing = null, seekToken = '';
    let userToggled = false, autoOpened = false;
    const send = options => redirectorPopup.send({type:'kodiControl',...options});
    function clock(value) {
        const s = Math.max(0,Math.floor(Number(value)||0));
        const h = Math.floor(s/3600), m = Math.floor(s/60)%60;
        const pad = x => String(x).padStart(2,'0');
        return (h ? h+':'+pad(m) : m)+':'+pad(s%60);
    }
    function timeline(time,duration) {
        $('kodi-seek-time').textContent = clock(time)+' / '+clock(duration);
    }
    function paint() {
        const playback = current?.player;
        volume.disabled = mute.disabled = !current || busy;
        slider.disabled = !playback?.token || busy;
        previous.disabled = playPause.disabled = next.disabled = !playback || busy;
        if (!current) return;
        playPause.textContent = playback?.speed === 0 ? '▶ Přehrát' :
            Number.isFinite(playback?.speed) ? 'Ⅱ Pauza' : '▶ / Ⅱ';
        if (editing !== 'volume') volume.value = current.volume;
        $('kodi-volume-value').textContent = volume.value+' %';
        mute.textContent = current.muted ? 'Zapnout zvuk' : 'Ztlumit';
        mute.setAttribute('aria-pressed',String(current.muted));
        if (editing !== 'seek') {
            slider.max = Math.max(0,Math.ceil(playback?.duration||0)-1);
            slider.value = Math.min(Number(slider.max),Math.floor(playback?.time||0));
            if (playback?.timeKnown === false) $('kodi-seek-time').textContent = '– / –';
            else timeline(playback?.time,playback?.duration);
        }
        status.textContent = !playback ? 'Kodi nic nepřehrává.' :
            playback.timeKnown === false ? 'Čas přehrávání není dostupný.' :
            !playback.token ? 'Přetáčení není dostupné.' : '';
    }
    function schedule() {
        clearTimeout(poll);
        if (controls.open) poll = setTimeout(refresh,2000);
    }
    async function refresh() {
        if (!controls.open || busy) return;
        const id = ++revision;
        try {
            const result = await send({action:'state'});
            if (id !== revision || !controls.open) return;
            current = result;
            paint();
        } catch (error) {
            if (id !== revision || !controls.open) return;
            current = null;
            paint();
            status.textContent = error.message;
        } finally { if (id === revision) schedule(); }
    }
    async function change(action,value) {
        if (busy || !current || (action === 'seek' && !current.player?.token) ||
            (['playPause','previous','next'].includes(action) && !current.player)) return;
        revision++;
        clearTimeout(poll);
        busy = true;
        const token = current.player?.token;
        paint();
        try { await send({action,value,token}); }
        catch (error) {
            busy = false;
            editing = null;
            paint();
            status.textContent = error.message;
            schedule();
            return;
        }
        busy = false;
        editing = null;
        await refresh();
    }
    async function autoDetect(retries, id) {
        if (controls.open || userToggled) return;
        if (id === undefined) id = ++revision;
        if (id !== revision) return;
        try {
            const result = await send({action:'state'});
            if (id !== revision || controls.open || userToggled) return;
            if (result.player) {
                current = result;
                autoOpened = true;
                controls.open = true;
                paint();
            } else if (retries > 0) {
                autoPoll = setTimeout(() => autoDetect(retries-1,id),1000);
            }
        } catch {
            if (id === revision && !controls.open && !userToggled && retries > 0)
                autoPoll = setTimeout(() => autoDetect(retries-1,id),1000);
        }
    }
    controls.addEventListener('toggle',() => {
        clearTimeout(poll);
        clearTimeout(autoPoll);
        if (autoOpened && controls.open) {
            autoOpened = false;
            schedule();
            return;
        }
        autoOpened = false;
        userToggled = true;
        if (controls.open) refresh();
        else revision++;
    });
    document.addEventListener('redirector-kodi-sent',() => {
        clearTimeout(autoPoll);
        if (controls.open) refresh();
        else autoDetect(5);
    });
    (async () => {
        try {
            const state = await redirectorPopup.send({type:'state'});
            const endpoint = state.deviceProfiles?.kodi;
            if (!endpoint || userToggled || controls.open) return;
            const {kodiLastDispatch} = await chrome.storage.session.get({kodiLastDispatch:null});
            const age = Date.now() - Number(kodiLastDispatch?.at);
            if (!userToggled && !controls.open)
                autoDetect(kodiLastDispatch?.endpoint === endpoint && age >= 0 && age < 15000 ? 5 : 0);
        } catch {}
    })();
    volume.addEventListener('input',() => {
        editing = 'volume';
        $('kodi-volume-value').textContent = volume.value+' %';
    });
    volume.addEventListener('change',() => change('volume',Number(volume.value)));
    volume.addEventListener('blur',() => { if (editing === 'volume') editing = null; });
    mute.addEventListener('click',() => change('mute',!current?.muted));
    previous.addEventListener('click',() => change('previous'));
    playPause.addEventListener('click',() => change('playPause'));
    next.addEventListener('click',() => change('next'));
    slider.addEventListener('input',() => {
        if (editing !== 'seek') seekToken = current?.player?.token || '';
        editing = 'seek';
        timeline(Number(slider.value),current?.player?.duration);
    });
    slider.addEventListener('change',() => {
        const valid = seekToken && seekToken === current?.player?.token;
        seekToken = '';
        if (valid) return change('seek',Number(slider.value));
        editing = null;
        paint();
    });
    slider.addEventListener('blur',() => {
        if (editing === 'seek') editing = null;
        seekToken = '';
    });
})();
