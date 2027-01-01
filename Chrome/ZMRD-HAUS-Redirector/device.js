'use strict';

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
    if (url.protocol === 'https:' && /^www\.google\.(com|cz|sk)$/.test(url.hostname) && url.pathname === '/url') {
        return url.searchParams.get('url') || url.searchParams.get('q') || '';
    }
    return raw;
}

function deviceMedia(raw, mode, options = {}) {
    try {
        const source = new URL(raw);
        if (!options.manual && source.searchParams.has('yt')) return null;
        const url = new URL(convert(raw, false, 0, BASE, false) || '');
        const shorts = /^\/shorts\/([A-Za-z0-9_-]{11})$/.exec(url.pathname);
        const id = shorts?.[1] || (url.pathname === '/watch' ? url.searchParams.get('v') : '');
        if (!id && !(mode === 'kodi' && url.pathname === '/playlist' && url.searchParams.get('list'))) return null;
        if (shorts) {
            url.pathname = '/watch';
            url.searchParams.set('v', id);
        }
        if (id && Number.isFinite(options.time) && options.time >= 1 && options.time < 604800) {
            url.searchParams.delete('start');
            url.searchParams.set('t', Math.floor(options.time) + 's');
        }
        if (mode === 'kodi') return url.href;
        const timestamp = url.searchParams.get('t') || url.searchParams.get('start') || '';
        const parts = /^(?:(\d+)h)?(?:(\d+)m)?(\d+)s$|^(\d+)$|^(?:(\d+)h)?(\d+)m$|^(\d+)h$/i.exec(timestamp);
        const seconds = parts ? Number(parts[1] || parts[5] || parts[7] || 0) * 3600 +
            Number(parts[2] || parts[6] || 0) * 60 + Number(parts[3] || parts[4] || 0) : 0;
        const kind = source.hostname === 'music.youtube.com' ? 'music' : 'video';
        return 'tizen://share/tube/' + kind + '/' + id + (seconds > 0 && seconds < 604800 ? '?start=' + seconds : '');
    } catch {
        return null;
    }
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
        throw Error(data?.error?.message || 'Zařízení nepotvrdilo přijetí příkazu.');
    }
    return data.result;
}

async function openOnDevice(settings, file, credentials) {
    const result = await deviceRpc(settings, 'Player.Open', {item: {file}}, credentials);
    if (result !== 'OK') throw Error('Zařízení nepotvrdilo přijetí příkazu.');
}

async function pingDevice(settings, credentials) {
    const result = await deviceRpc(settings, 'JSONRPC.Ping', {}, credentials);
    if (result !== 'pong') throw Error('Na této adrese neodpovídá rozhraní Kodi nebo TIZEN-EPG.');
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
