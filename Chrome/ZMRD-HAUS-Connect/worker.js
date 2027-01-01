import * as kodi from './kodi.js';
import { BASE, DEFAULT, settings, songs, validId } from './common.js';
import { deviceNameProvider } from './device-name.js';
const apiBase = '/api/p/';
const session = chrome.storage.session,
  local = chrome.storage.local;
const DNR = chrome.declarativeNetRequest;
const deviceName = deviceNameProvider(local, () => crypto.randomUUID());
const accountKey = 'accountsV2',
  guestKey = 'guestAccountsV2';
let tail = Promise.resolve();
function serial(fn) {
  const p = tail.then(fn, fn);
  tail = p.catch(() => {});
  return p;
}
async function data() {
  let [l, s] = await Promise.all([
    local.get(accountKey),
    session.get([guestKey, 'active', 'player', 'epoch', 'connectTarget']),
  ]);
  return {
    permanent: l[accountKey] || {},
    guests: s[guestKey] || {},
    active: s.active || '',
    player: s.player || null,
    epoch: s.epoch || '',
    target: s.connectTarget || '',
  };
}
async function context() {
  const d = await data();
  const a = d.guests[d.active] || d.permanent[d.active];
  if (!a) throw Error('Přihlas se do rozšíření.');
  return { d, a, user: d.active };
}
function condition(path, types) {
  return { urlFilter: '|' + BASE + path, initiatorDomains: [chrome.runtime.id], resourceTypes: types };
}
// Only extension-origin requests to this exact HTTPS origin. Never modify ordinary tabs.
// TubeHaus checks browser metadata on personal API routes; this installed client uses native-app auth.
async function setupRules(token) {
  const base = [
    {
      id: 1,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'cookie', operation: 'remove' },
          { header: 'origin', operation: 'remove' },
          { header: 'sec-fetch-site', operation: 'remove' },
        ],
      },
      condition: condition('/api/p/', ['xmlhttprequest']),
    },
  ];
  if (token) {
    for (const [i, p] of ['/latest_version?', '/companion/', '/videoplayback?', '/vi/'].entries()) {
      base.push({
        id: 10 + i,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'cookie', operation: 'remove' },
            { header: 'authorization', operation: 'set', value: 'Bearer ' + token },
          ],
          responseHeaders: [{ header: 'access-control-allow-origin', operation: 'set', value: '*' }],
        },
        condition: condition(p, ['media', 'image', 'xmlhttprequest']),
      });
    }
  }
  await DNR.updateSessionRules({ removeRuleIds: [1, 10, 11, 12, 13], addRules: base });
}
async function request(path, { auth = '', body, timeout = 25000 } = {}) {
  if (!path.startsWith('/') || path.startsWith('//')) throw Error('Invalid path');
  const h = { Accept: 'application/json' };
  if (auth) h.Authorization = auth;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(BASE + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok) {
    let msg = '';
    try {
      msg = (await r.json()).error || '';
    } catch {}
    throw Error(`HTTP ${r.status}${msg ? ' · ' + msg : ''}`);
  }
  if (!(r.headers.get('content-type') || '').includes('json')) throw Error('Server nevrátil JSON.');
  return r.json();
}
async function authReq(path, body) {
  const { a } = await context();
  return request(path, { auth: 'Bearer ' + a.token, body });
}
async function engineExists() {
  return (
    (
      await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [chrome.runtime.getURL('audio.html')],
      })
    ).length > 0
  );
}
async function engine(msg, create = false) {
  if (!(await engineExists())) {
    if (!create) return null;
    await chrome.offscreen.createDocument({
      url: 'audio.html',
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'Audio-only playback with TubeHaus-compatible equalizer while popup is closed',
    });
  }
  return chrome.runtime.sendMessage({ ...msg, target: 'audio' });
}
async function stopEngine() {
  if (await engineExists()) {
    try {
      await engine({ action: 'stop' });
    } finally {
      await chrome.offscreen.closeDocument().catch(() => {});
    }
  }
}
async function activate(user) {
  const d = await data();
  const a = d.guests[user] || d.permanent[user];
  if (!a) throw Error('Účet není uložen.');
  musicCache = undefined;
  await stopEngine();
  await session.remove(['player', 'connectTarget']);
  await setupRules();
  await session.set({ active: '' });
  const me = await request(apiBase + 'auth/me', { auth: 'Bearer ' + a.token });
  if (me.user !== user) throw Error('Relace vypršela. Přihlas se znovu.');
  await setupRules(a.token);
  await session.set({ active: user, epoch: crypto.randomUUID() });
  return overview();
}
async function saveAccount(user, token, remember) {
  if (
    !/^[a-z0-9_]{3,24}$/.test(user) ||
    !new RegExp('^' + user + '\\.\\d+\\.\\d+\\.[a-f0-9]{64}$').test(token)
  )
    throw Error('Neplatná odpověď přihlášení.');
  const d = await data();
  const prior = d.guests[user] || d.permanent[user];
  delete d.guests[user];
  delete d.permanent[user];
  const a = { token, fx: settings(prior?.fx), guest: !remember };
  (remember ? d.permanent : d.guests)[user] = a;
  await local.set({ [accountKey]: d.permanent });
  await session.set({ [guestKey]: d.guests });
  return activate(user);
}
async function login(username, password, remember) {
  await setupRules((await data()).active ? (await context()).a.token : undefined);
  const basic = 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(username + ':' + password)));
  const me = await request(apiBase + 'auth/me', { auth: basic });
  if (!me.user || me.user !== username.trim().toLowerCase()) throw Error('Nesprávné jméno nebo heslo.');
  const pair = await request(apiBase + 'auth/app/start', { body: { name: await deviceName() } });
  if (!/^[A-Z0-9]{8}$/.test(pair.code)) throw Error('Neplatný párovací kód.');
  await request(apiBase + 'auth/code/allow', { auth: basic, body: { code: pair.code, user: me.user } });
  const result = await request(apiBase + 'auth/app/poll?c=' + encodeURIComponent(pair.code));
  if (result.user !== me.user || !result.token) throw Error('Nepodařilo se získat samostatný token.');
  return saveAccount(result.user, result.token, remember);
}
async function devices() {
  const [l, s] = await Promise.all([local.get('kodiDevices'), session.get('kodiDevices')]);
  return { ...(l.kodiDevices || {}), ...(s.kodiDevices || {}) };
}
async function target(d) {
  return d.target ? (await devices())[d.target] : null;
}
async function overview() {
  const d = await data();
  const a = d.guests[d.active] || d.permanent[d.active];
  const dev = await target(d);
  let state = null,
    fx = settings(a?.fx);
  if (a && dev) {
    try {
      state = await kodi.state(dev);
      fx = { ...fx, volume: state.volume, shuffle: state.shuffle, repeat: state.repeat };
    } catch (e) {
      state = { error: 'Kodi · ' + e.message, queue: [], index: -1 };
    }
  } else if (a) {
    state = (await engine({ action: 'state' }).catch(() => null)) || d.player || null;
  }
  return {
    active: a ? d.active : '',
    localName: await deviceName(),
    accounts: Object.entries({ ...d.permanent, ...d.guests }).map(([user, v]) => ({ user, guest: v.guest })),
    fx,
    player: state,
    target: dev ? d.target : '',
    devices: Object.entries(await devices()).map(([id, v]) => ({
      id,
      name: v.name,
      url: v.url,
      remember: v.remember,
    })),
  };
}
async function saveDevice(m) {
  const url = kodi.deviceURL(m.url),
    name =
      String(m.name || 'Kodi')
        .trim()
        .slice(0, 60) || 'Kodi';
  const d = {
    url,
    name,
    user: String(m.user || ''),
    password: String(m.password || ''),
    remember: !!m.remember,
  };
  const u = new URL(url);
  if (!(await chrome.permissions.contains({ origins: [u.protocol + '//' + u.hostname + '/*'] })))
    throw Error('Chybí oprávnění k adrese Kodi.');
  const check = await kodi.probe(d);
  const id = crypto.randomUUID();
  const store = d.remember ? local : session;
  const v = (await store.get('kodiDevices')).kodiDevices || {};
  v[id] = d;
  await store.set({ kodiDevices: v });
  return { id, ...check };
}
async function removeDevice(id) {
  const d = await data();
  if (d.target === id) await session.remove('connectTarget');
  for (const store of [local, session]) {
    const v = (await store.get('kodiDevices')).kodiDevices || {};
    delete v[id];
    await store.set({ kodiDevices: v });
  }
  return overview();
}
async function stopTransferredKodi(device, original) {
  const now = await kodi.state(device);
  if (now.playerid !== original.playerid || now.index !== original.index ||
      now.queue[now.index]?.id !== original.queue[original.index].id)
    throw Error('Na Kodi se během přenosu změnila skladba.');
  await kodi.call(device,'Player.Stop',{playerid:now.playerid});
}
async function connectDevice(m) {
  const { a, d } = await context();
  const old = await target(d),
    dest = m.id ? (await devices())[m.id] : null;
  if (m.id && !dest) throw Error('Kodi zařízení neexistuje.');
  if (d.target === (m.id || '')) return overview();
  if (m.transfer && old && dest && old.url === dest.url) throw Error('Jde o stejné Kodi zařízení.');
  if (dest && !m.transfer) await kodi.probe(dest);
  if (m.transfer) {
    const p = old ? await kodi.state(old) : (await engine({ action: 'state' }).catch(() => null)) || d.player;
    if (p?.truncated) throw Error('Fronta přesahuje 500 skladeb. Přenos byl zrušen.');
    if (!p?.queue?.length || p.index < 0 || !p.queue.every((x) => validId(x.id)))
      throw Error('Přenos vyžaduje rozpoznanou frontu TUBEHAUS.');
    if (dest) {
      const confirmed = await kodi.start(
        dest,
        p.queue,
        p.index,
        p.position,
        { ...a.fx, shuffle: false, repeat: old ? p.repeat : a.fx.repeat },
        !p.playing,
      );
      if (confirmed.queue[confirmed.index]?.id !== p.queue[p.index].id || confirmed.playing !== p.playing)
        throw Error('Cíl nepotvrdil skladbu nebo stav přehrávání. Zdroj zůstává aktivní.');
      try {
        if (old) await stopTransferredKodi(old, p);
        else if (await engineExists()) {
          const now = await engine({action:'state'});
          if (now?.index !== p.index || now.queue[now.index]?.id !== p.queue[p.index].id)
            throw Error('V Chrome se během přenosu změnila skladba.');
          await stopEngine();
        }
      } catch (e) {
        await kodi.control(dest, 'stop').catch(() => {});
        throw e;
      }
      await session.remove('player');
    } else {
      if (!old) throw Error('Není co přenést.');
      try {
        const result = await engine(
          {
            action: 'playList',
            queue: p.queue,
            index: p.index,
            position: p.position,
            fx: { ...a.fx, shuffle: false, repeat: p.repeat },
            epoch: d.epoch,
            paused: !p.playing,
          },
          true,
        );
        if (result?.error) throw Error(result.error);
        let ready = false;
        for (let i = 0; i < 44; i++) {
          await new Promise((r) => setTimeout(r, 500));
          const v = await engine({ action: 'state' });
          if (v?.error) throw Error(v.error);
          if (
            v?.ready &&
            v.index === p.index &&
            v.queue[v.index]?.id === p.queue[p.index].id &&
            Math.abs(v.position - p.position) <= 4 &&
            v.playing === p.playing
          ) {
            ready = true;
            break;
          }
        }
        if (!ready) {
          await stopEngine();
          throw Error('Místní audio nepotvrdilo spuštění.');
        }
        await stopTransferredKodi(old, p);
      } catch (e) {
        await stopEngine().catch(() => {});
        throw e;
      }
    }
  } else if (dest && !old) {
    await stopEngine();
    await session.remove('player');
  } // detaching does not stop Kodi
  await session.set({ connectTarget: m.id || '' });
  return overview();
}
async function changeFx(patch) {
  const { d, a, user } = await context();
  const dev = await target(d);
  if (dev) {
    for (const key of Object.keys(patch)) {
      if (!['volume', 'shuffle', 'repeat'].includes(key))
        throw Error('Zvukové efekty se v režimu Kodi nastavují přímo v Kodi.');
      await kodi.control(dev, key, patch);
    }
    const st = await kodi.state(dev);
    return { ...settings(a.fx), volume: st.volume, shuffle: st.shuffle, repeat: st.repeat };
  }
  a.fx = settings({ ...a.fx, ...patch });
  if (a.guest) await session.set({ [guestKey]: d.guests });
  else await local.set({ [accountKey]: d.permanent });
  await engine({ action: 'fx', fx: a.fx });
  return a.fx;
}
async function player(action, p = {}) {
  const { a, d } = await context();
  const dev = await target(d);
  if (dev) {
    if (action === 'playList') return kodi.start(dev, p.songs, p.index || 0, 0, a.fx);
    await kodi.control(dev, action, p);
    return null; // The panel refreshes the authoritative state once.
  }
  let saved = d.player;
  if (action === 'playList') {
    const list = songs(p.songs);
    if (!list.length) throw Error('Žádné skladby.');
    return engine({ action, queue: list, index: p.index || 0, fx: a.fx, epoch: d.epoch }, true);
  }
  if (!(await engineExists()) && action !== 'stop') {
    if (!saved?.queue?.length) throw Error('Vyber skladbu.');
    let i = saved.index,
      position = saved.position || 0;
    if (action === 'seek') {
      saved.position = Math.min(saved.duration || 0, Math.max(0, Number(p.position) || 0));
      await session.set({ player: saved });
      return saved;
    }
    if (action === 'next') {
      i = Math.min(saved.queue.length - 1, i + 1);
      position = 0;
    }
    if (action === 'prev') {
      i = position > 3 ? i : Math.max(0, i - 1);
      position = 0;
    }
    if (action === 'jump') {
      i = Math.max(0, Math.min(saved.queue.length - 1, Number(p.index) || 0));
      position = 0;
    }
    return engine(
      { action: 'playList', queue: saved.queue, index: i, position, fx: a.fx, epoch: d.epoch, restore: true,
        originalOrder: saved.originalOrder },
      true,
    );
  }
  const result = await engine({ action, position: p.position, index: p.index });
  if (action === 'stop') await session.remove('player');
  return result || null;
}
const metadataCache = new Map();
async function metadata(ids) {
  const { a, user, d } = await context();
  const list = [...new Set(Array.isArray(ids) ? ids.filter(validId) : [])].slice(0, 6);
  const result = [];
  for (let i = 0; i < list.length; i += 2) {
    await Promise.all(
      list.slice(i, i + 2).map(async (id) => {
        const key = user + ':' + id,
          c = metadataCache.get(key);
        if (c && c.until > Date.now()) {
          if (c.song) result.push(c.song);
          return;
        }
        let song = null;
        try {
          const v = await request(
            '/api/v1/videos/' + id + '?fast=1&fields=videoId,title,author,lengthSeconds',
            { auth: 'Bearer ' + a.token, timeout: 9000 },
          );
          if (v.title && v.title !== id) song = songs([{ ...v, id }])[0];
        } catch {}
        metadataCache.set(key, { song, until: Date.now() + (song ? 1800000 : 60000) });
        if (metadataCache.size > 512) metadataCache.delete(metadataCache.keys().next().value);
        if (song) result.push(song);
      }),
    );
  }
  if ((await data()).epoch !== d.epoch) throw Error('Účet se změnil.');
  return result;
}
// Share the same account snapshot between recent, likes and quick picks.
let musicCache;
async function musicState() {
  const { a, d } = await context();
  if (musicCache?.epoch === d.epoch && musicCache.until > Date.now()) return musicCache.data;
  const data = await request(apiBase + 'yt/mstate', { auth: 'Bearer ' + a.token });
  musicCache = { epoch: d.epoch, data, until: Date.now() + 15000 };
  return data;
}
// Send only video IDs, never media URLs or credentials.
async function tvCommand(command) {
  const base = apiBase+'yt/cast/';
  const devices = (await authReq(base+'devices')).devices || [];
  const tv = devices.find(x=>x.id==='zmrdSamsungJ6200' && x.mine && x.tv && x.remote);
  if (!tv) throw Error('Zapni ZMRD.TV na Samsungu v režimu MOST LAN pod stejným účtem.');
  if (!tv.music) throw Error('Pro hudební frontu aktualizuj TV na 1.0.5 a server.');
  let cmd;
  if (command==='play') {
    const p=(await overview()).player;
    const id=p?.queue?.[p.index]?.id;
    if (!validId(id)) throw Error('Vyber skladbu TUBEHAUS.');
    if (p.truncated || p.queue.length>500 || !p.queue.every(x=>validId(x.id)))
      throw Error('TV vyžaduje nejvýše 500 rozpoznaných skladeb TUBEHAUS.');
    cmd={type:'music',queue:p.queue.map(x=>x.id),index:p.index,
      paused:!p.playing,t:Math.max(0,Math.floor(p.position||0))};
  } else if (['toggle','stop','next','previous'].includes(command)) cmd={type:command};
  else if (command==='back'||command==='forward') cmd={type:'seek',d:command==='back'?-15:15};
  else throw Error('Neznámý povel TV.');
  await authReq(base+'send',{to:tv.id,from:await deviceName(),cmd});
}
async function route(m) {
  switch (m.action) {
    case 'tvCommand':
      return tvCommand(m.command);
    case 'kodiAdd':
      return saveDevice(m);
    case 'kodiRemove':
      return removeDevice(m.id);
    case 'kodiConnect':
      return connectDevice(m);
    case 'overview':
      return overview();
    case 'metadata':
      return metadata(m.ids);
    case 'login':
      return login(String(m.user || ''), String(m.password || ''), !!m.remember);
    case 'switch':
      return activate(m.user);
    case 'remove': {
      const d = await data();
      if (d.active === m.user) {
        await stopEngine();
        await setupRules();
        await session.remove(['active', 'player', 'connectTarget']);
      }
      musicCache = undefined;
      delete d.guests[m.user];
      delete d.permanent[m.user];
      await local.set({ [accountKey]: d.permanent });
      await session.set({ [guestKey]: d.guests });
      return overview();
    }
    case 'library': {
      const v = await authReq(apiBase + 'yt/lib');
      return Object.entries(v.playlists || {})
        .filter(([id]) => /^HP[\w-]+$/.test(id))
        .map(([id, p]) => ({ id, title: String(p.title || id).normalize('NFKC'), count: p.count ?? null }));
    }
    case 'playlist': {
      if (!/^HP[\w-]+$/.test(m.id)) throw Error('Neplatný playlist.');
      const p = await authReq(apiBase + 'yt/pl?id=' + encodeURIComponent(m.id));
      return { title: String(p.title || '').normalize('NFKC'), songs: songs(p.items) };
    }
    case 'search': {
      const d = await authReq(
        apiBase +
          'yt/music/search?' +
          new URLSearchParams({ q: String(m.q || '').slice(0, 150), hl: 'cs', region: 'CZ' }),
      );
      return songs(d.songs);
    }
    case 'recent':
    case 'quick':
    case 'likes': {
      const d = await musicState();
      if (m.action === 'likes') return songs(d.likes);
      const recent = songs(d.recent);
      if (m.action === 'recent' || !recent.length) return recent;
      const seed = recent[0].id;
      const mix = await authReq(
        apiBase +
          'yt/music/mix?' +
          new URLSearchParams({ v: seed, list: 'RDAMVM' + seed, hl: 'cs', region: 'CZ' }),
      );
      return songs(mix.songs)
        .filter((song) => song.id !== seed)
        .slice(0, 20);
    }
    case 'like': {
      const list = songs([m.song]);
      if (!list.length) throw Error('Neplatná skladba.');
      musicCache = undefined;
      return authReq(
        apiBase + 'yt/mstate',
        m.drop ? { k: 'likes', drop: list[0].id } : { k: 'likes', item: list[0] },
      );
    }
    case 'fx':
      return changeFx(m.patch);
    case 'playList':
    case 'toggle':
    case 'next':
    case 'prev':
    case 'seek':
    case 'jump':
    case 'stop':
      return player(m.action, m);
    default:
      throw Error('Neznámý příkaz.');
  }
}
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (s.id !== chrome.runtime.id || m?.target !== 'worker') return false;
  if (m.action === 'metadata') {
    metadata(m.ids).then(
      (value) => reply({ ok: true, value }),
      (e) => reply({ ok: false, error: String(e.message) }),
    );
    return true;
  }
  if (m.action === 'checkpoint') {
    if (s.url !== chrome.runtime.getURL('audio.html')) return false;
    serial(async () => {
      const d = await data();
      if (d.active && !d.target && d.epoch === m.epoch) {
        if (m.state?.queue?.length) await session.set({ player: m.state });
        else await session.remove('player');
      }
    }).then(
      () => reply({ ok: true }),
      () => reply({ ok: false }),
    );
    return true;
  }
  if (m.action === 'trackInfo') {
    if (s.url !== chrome.runtime.getURL('audio.html')) return false; // async to avoid worker/audio RPC deadlock
    (async () => {
      const { a, d } = await context();
      if (d.epoch !== m.epoch) throw Error('Account changed');
      if (!validId(m.id)) throw Error('Invalid ID');
      return request('/api/v1/videos/' + m.id + '?fast=1', { auth: 'Bearer ' + a.token });
    })().then(
      (v) => reply({ ok: true, value: { loudnessDb: v.loudnessDb } }),
      (e) => reply({ ok: false, error: String(e.message) }),
    );
    return true;
  }
  serial(() => route(m)).then(
    (value) => reply({ ok: true, value }),
    (e) => reply({ ok: false, error: String(e?.message || e) }),
  );
  return true;
});
