'use strict';

const kodiAddon = 'plugin.video.tube_er';
const googleSearchHosts = ['www.google.com', 'www.google.cz', 'www.google.sk'];

function deviceEndpoint(value) {
    const u = new URL(String(value).trim());
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password ||
        u.search || u.hash || !['/', '/jsonrpc'].includes(u.pathname)) {
        throw Error('Zadej adresu Kodi nebo TIZEN-EPG, například http://192.168.1.10:8080');
    }
    return {endpoint: u.origin + '/jsonrpc', permission: u.protocol + '//' + u.hostname + '/*'};
}

function searchResultLink(raw) {
    const url = new URL(raw);
    if (url.protocol === 'https:' && googleSearchHosts.includes(url.hostname) && url.pathname === '/url') {
        return url.searchParams.get('url') || url.searchParams.get('q') || '';
    }
    return raw;
}

function isGoogleResults(url) {
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
        googleSearchHosts.includes(url.hostname) && url.pathname === '/search';
}

function isGoogleVideos(url) {
    return isGoogleResults(url) && (['vids', '7'].includes(url.searchParams.get('udm')) ||
        url.searchParams.get('tbm') === 'vid');
}

function googlePreviewLink(raw) {
    if (typeof raw !== 'string' || !raw.includes('#sv=')) return null;
    try {
        const url = new URL(raw);
        if (!isGoogleVideos(url) ||
            !url.hash.startsWith('#sv=') || url.searchParams.has('yt')) return null;
        const token = new URLSearchParams(url.hash.slice(1)).get('sv') || '';
        if (!/^[A-Za-z0-9_-]{16,512}={0,2}$/.test(token)) return null;
        const bytes = atob(token.replace(/-/g, '+').replace(/_/g, '/'));
        // Recognize the observed Google video preview record only. Its nested
        // record starts with the result key, followed by the YouTube video ID.
        const length = bytes.charCodeAt(3);
        if (!bytes.startsWith('\x08\x05\x12') || !(length < 128) || bytes.length < 4 + length) return null;
        const match = /^\x0a\x08[0-9a-f]{8}\x12\x0b([A-Za-z0-9_-]{11})(?=\x18|$)/i.exec(bytes.slice(4, 4 + length));
        return match ? YT + '/watch?v=' + match[1] : null;
    } catch {
        return null;
    }
}

function kodiTime(seconds) {
    return {hours:Math.floor(seconds/3600),minutes:Math.floor(seconds/60)%60,
        seconds:seconds%60,milliseconds:0};
}

function kodiSeconds(time) {
    return (time?.hours || 0) * 3600 + (time?.minutes || 0) * 60 +
        (time?.seconds || 0) + (time?.milliseconds || 0) / 1000;
}

function deviceMedia(raw, mode, options = {}) {
    try {
        const source = new URL(raw);
        if (!options.manual && source.searchParams.has('yt')) return null;
        const url = new URL(convert(raw, false, 0, BASE, false) || '');
        const shorts = /^\/shorts\/([A-Za-z0-9_-]{11})$/.exec(url.pathname);
        const id = shorts?.[1] || (url.pathname === '/watch' ? url.searchParams.get('v') : '');
        if (!id) {
            const playlistId = url.pathname === '/playlist' && url.searchParams.get('list');
            return mode === 'kodi' && /^[A-Za-z0-9_-]{2,128}$/.test(playlistId || '')
                ? {item:{file:kodiMediaPath({action:'play_playlist',playlistId})}} : null;
        }
        if (id && Number.isFinite(options.time) && options.time >= 1 && options.time < 604800) {
            url.searchParams.delete('start');
            url.searchParams.set('t', Math.floor(options.time) + 's');
        }
        const timestamp = url.searchParams.get('t') || url.searchParams.get('start') || '';
        const parts = /^(?:(\d+)h)?(?:(\d+)m)?(\d+)s$|^(\d+)$|^(?:(\d+)h)?(\d+)m$|^(\d+)h$/i.exec(timestamp);
        const start = parts ? Number(parts[1] || parts[5] || parts[7] || 0) * 3600 +
            Number(parts[2] || parts[6] || 0) * 60 + Number(parts[3] || parts[4] || 0) : 0;
        const seconds = start > 0 && start < 604800 ? start : 0;
        const music = source.hostname === 'music.youtube.com';
        if (mode === 'kodi') {
            const action = music ? 'connect_audio' : 'play';
            const file = kodiMediaPath({action,videoId:id});
            return {item:{file}, ...(seconds ? {options:{resume:kodiTime(seconds)}} : {})};
        }
        const file = 'tizen://share/tube/' + (music ? 'music' : 'video') + '/' + id + (seconds ? '?start=' + seconds : '');
        return {item:{file}};
    } catch {
        return null;
    }
}

function kodiMediaPath(params) {
    return 'plugin://' + kodiAddon + '/?' + new URLSearchParams(params);
}

function deviceAuth(credentials = {}) {
    if (!credentials.user && !credentials.password) return {};
    const bytes = new TextEncoder().encode((credentials.user || '') + ':' + (credentials.password || ''));
    return {Authorization: 'Basic ' + btoa(String.fromCharCode(...bytes))};
}

async function deviceRpc(settings, method, params, credentials = {}) {
    const {endpoint, permission} = deviceEndpoint(settings.endpoint);
    if (!await chrome.permissions.contains({origins: [permission]})) {
        throw Error('Chrome nemá přístup k cíli. Povol přístup v nabídce doplňku.');
    }
    const headers = {...deviceAuth(credentials), 'Content-Type': 'application/json'};
    const response = await fetch(endpoint, {
        method: 'POST', headers, credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params})
    });
    if (!response.ok) throw Error('Zařízení odpovědělo HTTP ' + response.status);
    const data = await response.json();
    if (data?.id !== 1 || data.error || !Object.hasOwn(data, 'result')) {
        const error = Error(data?.error?.message || 'Zařízení nepotvrdilo přijetí příkazu.');
        if (data?.id === 1) error.rpcCode = data.error?.code;
        throw error;
    }
    return data.result;
}

async function openOnDevice(settings, playback, credentials) {
    const result = await deviceRpc(settings, 'Player.Open', playback, credentials);
    if (result !== 'OK') throw Error('Zařízení nepotvrdilo přijetí příkazu.');
}

async function pingDevice(settings, credentials) {
    const result = await deviceRpc(settings, 'JSONRPC.Ping', {}, credentials);
    if (result !== 'pong') throw Error('Na této adrese neodpovídá rozhraní Kodi nebo TIZEN-EPG.');
}

async function checkKodiAddon(settings, credentials) {
    const details = await deviceRpc(settings, 'Addons.GetAddonDetails', {
        addonid: kodiAddon, properties: ['enabled']
    }, credentials).catch(error => {
        if (error.rpcCode === -32602) return null;
        throw error;
    });
    if (details?.addon?.addonid !== kodiAddon) throw Error('V Kodi není nainstalovaný doplněk TUBE.ER.');
    if (details.addon.enabled !== true) throw Error('Povol v Kodi doplněk TUBE.ER.');
}

async function kodiPlayer(settings, credentials) {
    const players = await deviceRpc(settings, 'Player.GetActivePlayers', {}, credentials);
    return players.find(player => [0,1].includes(player.playerid) &&
        ['audio','video'].includes(player.type))?.playerid ?? null;
}

async function kodiPlayingFile(settings, credentials, playerid) {
    const {item} = await deviceRpc(settings, 'Player.GetItem', {playerid,properties:['file']}, credentials);
    return typeof item?.file === 'string' ? item.file : '';
}


async function tvConnection(settings, credentials) {
    try {
        const health = new URL('/health', deviceEndpoint(settings.endpoint).endpoint);
        const response = await fetch(health.href, {
            headers: deviceAuth(credentials), credentials: 'omit', redirect: 'error',
            cache: 'no-store', signal: AbortSignal.timeout(2500)
        });
        if (!response.ok) return null;
        const bridge = (await response.json())?.tvBridge;
        return typeof bridge?.connected === 'boolean' ? bridge.connected : null;
    } catch {
        return null;
    }
}
