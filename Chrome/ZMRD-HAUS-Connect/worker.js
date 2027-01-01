import * as kodi from './kodi.js';
import * as android from './android-connect.js';
import { receiverPort, runReceiver } from './chrome-receiver.js';
import { createMetadataReader } from './metadata.js';
import { BASE, DEFAULT, settings, songs, validId, playerOverview, musicArtPath } from './common.js';
import { deviceNameProvider } from './device-name.js';
const apiBase = '/api/p/';
const session = chrome.storage.session,
  local = chrome.storage.local;
const DNR = chrome.declarativeNetRequest;
const deviceName = deviceNameProvider(local, () => crypto.randomUUID());
const accountKey = 'accountsV2',
  guestKey = 'guestAccountsV2';
let tail = Promise.resolve(), stateChangesPending = 0;
const overviewReads = new Map();
const catalogReads = new Map();
const metadataReads = new Map();
const sharedCatalogReads = new Map();
const catalogPreviews = new Map();
const searchPreviews = new Map();
const previewTtl = 60000, previewTextLimit = 160000, previewEntries = 7;
const searchPreviewTtl = 20000, searchPreviewTextLimit = 80000, searchPreviewEntries = 4;
const catalogActions = new Set(['library', 'playlist', 'search', 'recent', 'quick', 'likes']);
const accountActions = new Set(['login', 'switch', 'remove']);
let catalogController = new AbortController(), accountChangesPending = 0;
let musicCache, musicWrite = Promise.resolve();
let panelQueue, panelPlayer, playlistWarm;
let androidHandoff, androidDevices;
const androidControls = new Map();
const receivingPanels = new Set();
let receiverRun;
const playbackActions = new Set(['playList', 'toggle', 'next', 'prev', 'seek', 'jump', 'stop',
  'kodiConnect', 'kodiRemove']);

function serial(fn, changesState = true) {
  if (changesState) {
    stateChangesPending++;
    // Cancel reads at admission, even if another command is already queued.
    // Commands themselves keep their original ordering and are never cancelled.
    for (const {controller} of overviewReads.values()) controller.abort();
    overviewReads.clear();
  }
  const p = tail.then(fn, fn).finally(() => {
    if (changesState) stateChangesPending--;
  });
  tail = p.catch(() => {});
  return p;
}

function readOverview(summary) {
  if (stateChangesPending) return Promise.resolve(null);
  const existing = overviewReads.get(summary);
  if (existing) return existing.promise;
  const controller = new AbortController(), {signal} = controller;
  const cancelled = new Promise(resolve => signal.addEventListener('abort', () => resolve(null), {once: true}));
  const promise = Promise.race([cancelled, overview({summary, signal})]).finally(() => {
    if (overviewReads.get(summary)?.controller === controller) overviewReads.delete(summary);
  });
  overviewReads.set(summary, {controller, promise});
  return promise;
}

function savedPlayer(record) {
  const {player, playerCursor:cursor} = record;
  return cursor?.queueRevision && cursor.queueRevision === player?.queueRevision
    ? {...player, ...cursor} : player || null;
}

async function data({includePlayer = true, includeDevices = false} = {}) {
  const keys = [guestKey, 'active', 'epoch', 'connectTarget'];
  if (includePlayer) keys.push('player', 'playerCursor');
  if (includeDevices) keys.push('kodiDevices');
  const [l, s] = await Promise.all([
    local.get(includeDevices ? [accountKey, 'kodiDevices'] : accountKey), session.get(keys),
  ]);
  return {
    permanent: l[accountKey] || {},
    guests: s[guestKey] || {},
    active: s.active || '',
    player: includePlayer ? savedPlayer(s) : null,
    epoch: s.epoch || '',
    target: s.connectTarget || '',
    ...(includeDevices && { devices: { ...(l.kodiDevices || {}), ...(s.kodiDevices || {}) } }),
  };
}
function playerCursor(state, queueRevision) {
  const cursor = playerOverview(state);
  if (!Array.isArray(state.queue) && !Number.isSafeInteger(state.queueSize)) {
    // 0.4.25 audio can write a position without the compact track fields.
    // Leave the summary incomplete so overview falls back to the saved queue.
    delete cursor.track;
    delete cursor.queueSize;
  }
  return {queueRevision, ...cursor};
}

function cachedPanelQueue(d) {
  return panelQueue?.active === d.active && panelQueue.epoch === d.epoch && panelQueue.target === d.target
    ? panelQueue : null;
}

function sameQueue(a, b) {
  return a === b || (a.length === b.length && a.every((track, i) => {
    const other = b[i];
    return track?.id === other?.id && track?.title === other?.title
      && track?.artist === other?.artist && track?.len === other?.len && track?.art === other?.art;
  }));
}

function rememberPanelQueue(d, state, previous) {
  if (!Array.isArray(state?.queue)) {
    panelQueue = undefined;
    return state;
  }
  const queue = state.queue;
  const token = previous && sameQueue(previous.queue, queue) ? previous.token : crypto.randomUUID();
  panelQueue = {active:d.active, epoch:d.epoch, target:d.target, queue, token,
    audioRevision:!d.target && state.queueRevision || ''};
  return {...state, queueToken:token};
}

function panelOverview(view, knownQueueToken) {
  const player = view?.player;
  if (!player?.queueToken || player.queueToken !== knownQueueToken) return view;
  const {queue, ...state} = player;
  return {...view, player:{...state, ...playerOverview(player)}};
}

async function savedOverview(d, summary, previous) {
  const keys = ['active', 'epoch', 'connectTarget', 'playerCursor'];
  const current = s => s.active === d.active && (s.epoch || '') === d.epoch
    && (s.connectTarget || '') === d.target;
  if (summary || previous?.audioRevision) {
    const s = await session.get(keys);
    if (!current(s)) return null;
    const cursor = s.playerCursor;
    if (Number.isSafeInteger(cursor?.queueSize)) {
      if (summary) return playerOverview(cursor);
      if (previous.audioRevision === cursor.queueRevision && previous.queue.length === cursor.queueSize)
        return {...cursor, queue:previous.queue};
    }
  }
  const s = await session.get([...keys, 'player']);
  if (!current(s)) return null;
  const player = savedPlayer(s);
  return summary ? playerOverview(player) : player;
}
function clearPlayer(...otherKeys) {
  return session.remove(['player', 'playerCursor', ...otherKeys]);
}
async function storeCheckpoint(m) {
  const scope = await session.get(['active', 'connectTarget', 'epoch', 'playerCursor']);
  if (!scope.active || scope.connectTarget || scope.epoch !== m.epoch || !m.state)
    return {ok:false};
  const state = m.state, revision = typeof m.queueRevision === 'string' ? m.queueRevision : '';
  if (Array.isArray(state.queue)) {
    if (!state.queue.length) await clearPlayer();
    else if (revision) await session.set({
      player: {...state, queueRevision:revision}, playerCursor:playerCursor(state, revision),
    });
    else await session.set({ player:state, playerCursor:null }); // Older audio document.
  } else {
    if (!revision || scope.playerCursor?.queueRevision !== revision) return {ok:false, needsQueue:true};
    await session.set({ playerCursor:playerCursor(state, revision) });
  }
  return {ok:true, queueRevision:revision};
}
async function context(options) {
  const d = await data(options);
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
    for (const [i, p] of ['/latest_version?', '/companion/', '/videoplayback?', '/vi/', musicArtPath].entries()) {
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
        condition: condition(p, p === musicArtPath ? ['image'] : ['media', 'image', 'xmlhttprequest']),
      });
    }
  }
  await DNR.updateSessionRules({ removeRuleIds: [1, 10, 11, 12, 13, 14], addRules: base });
}
async function request(path, { auth = '', body, timeout = 25000, signal } = {}) {
  if (!path.startsWith('/') || path.startsWith('//')) throw Error('Invalid path');
  const h = { Accept: 'application/json' };
  if (auth) h.Authorization = auth;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  signal?.throwIfAborted();
  const deadline = AbortSignal.timeout(timeout);
  const r = await fetch(BASE + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
  });
  if (!r.ok) {
    let msg = '';
    try {
      msg = (await r.json()).error || '';
    } catch {}
    const error = Error(`HTTP ${r.status}${msg ? ' · ' + msg : ''}`);
    error.status = r.status;
    throw error;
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
async function prepareEngine() {
  if (await engineExists()) return false;
  await chrome.offscreen.createDocument({
    url: 'audio.html',
    reasons: ['AUDIO_PLAYBACK'],
    justification: 'Audio-only playback with TubeHaus-compatible equalizer while popup is closed',
  });
  return true;
}
async function engine(msg, create = false, signal) {
  if (create) await prepareEngine();
  else if (!(await engineExists())) return null;
  signal?.throwIfAborted();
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
  await stopEngine();
  await clearPlayer('connectTarget');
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
function panelPlayerHint(d) {
  return panelPlayer?.active === d.active && panelPlayer.epoch === d.epoch && panelPlayer.target === d.target
    ? panelPlayer.playerid : undefined;
}
function rememberPanelPlayer(d, state) {
  const id = state?.playerid;
  panelPlayer = Number.isInteger(id) && id >= 0
    ? {active:d.active, epoch:d.epoch, target:d.target, playerid:id} : undefined;
}
async function overview({summary = false, signal, playerHint, receivedQueue} = {}) {
  const [d, knownDevices] = await Promise.all([data({includePlayer:false}), devices()]);
  signal?.throwIfAborted();
  const a = d.guests[d.active] || d.permanent[d.active];
  const dev = d.target ? knownDevices[d.target] : null;
  // Commands still request fresh state. Local handoff may reuse the exact
  // queue already delivered to audio, but only after checking its revision.
  const pollingQueue = !!signal && !summary;
  const knownHandoff = !summary && !d.target && receivedQueue?.active === d.active
    && receivedQueue.epoch === d.epoch ? receivedQueue : null;
  const previous = pollingQueue ? cachedPanelQueue(d) : knownHandoff;
  const conditionalQueue = pollingQueue || !!knownHandoff;
  let state = null,
    fx = settings(a?.fx);
  if (a && dev) {
    try {
      // Use the last confirmed ID only to start read-only queries together.
      // Kodi still lists the active audio player and verifies the hint.
      const hint = playerHint ?? (signal ? panelPlayerHint(d) : undefined);
      state = await (summary ? kodi.overviewState(dev, signal, hint)
        : signal ? kodi.queueState(dev, signal, {hint}) : kodi.state(dev, signal, hint));
      fx = { ...fx, volume: state.volume, shuffle: state.shuffle, repeat: state.repeat };
    } catch (e) {
      state = { error: 'Kodi · ' + e.message, queue: [], index: -1 };
    }
  } else if (a) {
    let live = await engine({action:'state', summary, ...(conditionalQueue && {
      panelQueue:true, knownQueueRevision:previous?.audioRevision,
    })}).catch(() => null);
    signal?.throwIfAborted();
    if (conditionalQueue && live && !Array.isArray(live.queue)) {
      if (previous?.audioRevision && live.queueRevision === previous.audioRevision
          && live.queueSize === previous.queue.length) {
        live = {...live, queue:previous.queue};
      } else {
        live = await engine({action:'state', panelQueue:true}).catch(() => null);
        signal?.throwIfAborted();
        if (!Array.isArray(live?.queue)) live = null;
      }
    }
    // Older audio documents still send the full queue: trim it before
    // returning to a closed popup or side panel.
    state = live ? (summary ? playerOverview(live) : live)
      : await savedOverview(d, summary, pollingQueue ? previous : null);
  }
  signal?.throwIfAborted();
  rememberPanelPlayer(d, a && dev ? state : null);
  if (pollingQueue) state = rememberPanelQueue(d, state, previous);
  const localName = await deviceName();
  signal?.throwIfAborted();
  return {
    active: a ? d.active : '',
    localName,
    accounts: Object.entries({ ...d.permanent, ...d.guests }).map(([user, v]) => ({ user, guest: v.guest })),
    fx,
    player: state,
    target: dev ? d.target : '',
    devices: Object.entries(knownDevices).map(([id, v]) => ({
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
function sameTransferredTrack(now, original, track) {
  return now && now.index === original.index && track?.id === original.queue[original.index].id
    && now.playing === original.playing && Number.isFinite(now.position) && now.position >= 0;
}
function samePausedPosition(now, original) {
  return original.playing || Math.abs(now.position - original.position) <= 1;
}
async function readTransferredKodi(device, original) {
  const now = await kodi.playback(device, original.playerid);
  if (!sameTransferredTrack(now, original, now?.track)
      || now.playerid !== original.playerid || now.playlistid !== original.playlistid)
    throw Error('Na Kodi se během přenosu změnilo přehrávání.');
  return now;
}
async function stopTransferredKodi(device, original) {
  const now = await readTransferredKodi(device, original);
  if (!samePausedPosition(now, original))
    throw Error('Na Kodi se během přenosu změnil čas pozastavené skladby.');
  await kodi.call(device,'Player.Stop',{playerid:now.playerid});
}
async function readTransferredChrome(original) {
  const compact = typeof original.handoffRevision === 'string';
  const now = await engine(compact ? {action:'state', handoff:'summary'} : {action:'state'});
  const track = compact ? {id:now?.trackId} : now?.queue?.[now.index];
  if (!sameTransferredTrack(now, original, track)
      || (compact && now.handoffRevision !== original.handoffRevision))
    throw Error('V Chrome se během přenosu změnilo přehrávání.');
  return now;
}
async function stopTransferredChrome(original, position, signal) {
  signal?.throwIfAborted();
  if (typeof original.handoffRevision === 'string') {
    const result = await engine({action:'stopHandoff', expected:{
      handoffRevision: original.handoffRevision,
      trackId: original.queue[original.index].id,
      index: original.index, playing: original.playing, position,
    }}, false, signal);
    if (result === null) return; // The offscreen document already closed.
    if (result?.positionChanged)
      throw Error('V Chrome se během přenosu změnil čas pozastavené skladby.');
    if (result?.stopped !== true)
      throw Error('V Chrome se během přenosu změnilo přehrávání.');
    await chrome.offscreen.closeDocument().catch(() => {});
  } else if (await engineExists()) {
    // An older audio document ignores the handoff option on the initial
    // state read. Keep its original confirmation and stop protocol.
    const now = await readTransferredChrome(original);
    if (!samePausedPosition(now, {...original, position}))
      throw Error('V Chrome se během přenosu změnil čas pozastavené skladby.');
    signal?.throwIfAborted();
    await stopEngine();
  }
}
const refreshPositionAfterMs = 750;
const earlyPositionMaxAgeMs = 200;

async function connectDevice(m) {
  const { a, d } = await context({includePlayer:false, includeDevices:true});
  const summary = m.summary === true;
  const old = d.target ? d.devices[d.target] : null,
    dest = m.id ? d.devices[m.id] : null;
  let playerHint, receivedQueue;
  if (m.id && !dest) throw Error('Kodi zařízení neexistuje.');
  if (d.target === (m.id || '')) return overview({summary});
  if (m.transfer && old && dest && old.url === dest.url) throw Error('Jde o stejné Kodi zařízení.');
  if (dest && !m.transfer) await kodi.probe(dest);
  if (m.transfer) {
    // Open an idle document during the source read. It must not load media
    // until the complete source validates, and only this transfer may use it.
    const preparing = old && !dest ? prepareEngine().then(
      created => ({created}), error => ({error}),
    ) : null;
    let p, liveSource = !!old;
    try {
      if (old) {
        p = await kodi.transferState(old);
      } else {
        const live = await engine({action:'state', handoff:'full'}).catch(() => null);
        liveSource = !!live;
        // A live transfer uses the offscreen document's queue. Read the
        // saved checkpoint only when that document is already unavailable.
        p = live || await savedOverview(d, false);
      }
      if (p?.truncated) throw Error('Fronta přesahuje 500 skladeb. Přenos byl zrušen.');
      if (!p?.queue?.length || !Number.isInteger(p.index) || !p.queue[p.index]
          || !p.queue.every((x) => validId(x.id)))
        throw Error('Přenos vyžaduje rozpoznanou frontu TUBEHAUS.');
    } catch (error) {
      if (preparing && (await preparing).created) await chrome.offscreen.closeDocument().catch(() => {});
      throw error;
    }
    let position = p.position;
    const sampledAt = performance.now();
    let preview, previews = 0;
    const readSourcePosition = async () => {
      const now = old ? await readTransferredKodi(old, p) : await readTransferredChrome(p);
      return now.position;
    };
    // Fast handoffs keep the original sample. For a slow handoff, use the
    // source's real position rather than extrapolating its playback clock.
    const fresh = sample => sample && performance.now() - sample.at <= earlyPositionMaxAgeMs;
    const positionSource = {
      needsRefresh: () => liveSource && performance.now() - sampledAt >= refreshPositionAfterMs,
      prepare() {
        // A cold player can outlive the first sample. Allow one more read
        // after it expires, but never overlap two speculative source reads.
        if (previews >= 2 || (preview && (!preview.sample || fresh(preview.sample)))) return;
        previews++;
        const pending = preview = {used:false};
        pending.result = readSourcePosition().then(
          value => pending.sample = {value, at:performance.now()}, () => null,
        );
      },
      ready() {
        const pending = preview;
        if (!pending || pending.used || !fresh(pending.sample)) return;
        return () => {
          if (pending !== preview || pending.used || !fresh(pending.sample)) return;
          pending.used = true;
          return position = pending.sample.value;
        };
      },
      async read() {
        const pending = preview;
        if (pending && !pending.used) {
          pending.used = true;
          const sample = await pending.result;
          if (fresh(sample)) return position = sample.value;
        }
        return position = await readSourcePosition();
      },
    };
    if (dest) {
      const confirmed = await kodi.start(
        dest,
        p.queue,
        p.index,
        p.position,
        { ...a.fx, shuffle: false, repeat: old ? p.repeat : a.fx.repeat },
        !p.playing,
        positionSource,
      );
      if (confirmed.queue[confirmed.index]?.id !== p.queue[p.index].id || confirmed.playing !== p.playing)
        throw Error('Cíl nepotvrdil skladbu nebo stav přehrávání. Zdroj zůstává aktivní.');
      try {
        if (old) await stopTransferredKodi(old, {...p, position});
        else await stopTransferredChrome(p, position);
      } catch (e) {
        await stopTransferredKodi(dest, confirmed).catch(() => {});
        throw e;
      }
      await clearPlayer();
      playerHint = confirmed.playerid;
    } else {
      if (!old) throw Error('Není co přenést.');
      let earlyPosition, earlySettled = false, warmToken;
      // If Chrome's document is slow to open, start the required source check
      // while it is still opening. No media is sent until both are ready.
      const refresh = setTimeout(() => {
        earlyPosition = readSourcePosition().then(
          value => ({value, at:performance.now()}), () => null,
        ).finally(() => { earlySettled = true; });
      }, Math.max(0, sampledAt + refreshPositionAfterMs - performance.now()));
      const prepared = await preparing.finally(() => clearTimeout(refresh));
      if (prepared?.error) throw prepared.error;
      const prepareAudio = () => {
        if (warmToken) return;
        warmToken = crypto.randomUUID();
        Promise.resolve().then(() => chrome.runtime.sendMessage({target:'audio', action:'prepareHandoffAudio',
          token:warmToken, id:p.queue[p.index].id, epoch:d.epoch})).catch(() => {});
      };
      try {
        if (positionSource.needsRefresh()) {
          if (earlyPosition && !earlySettled) prepareAudio();
          const sample = await earlyPosition;
          if (sample && performance.now() - sample.at <= earlyPositionMaxAgeMs) {
            position = sample.value;
          } else {
            prepareAudio();
            await positionSource.read();
          }
        }
      } catch (error) {
        if (prepared?.created) await chrome.offscreen.closeDocument().catch(() => {});
        else if (warmToken) await engine({action:'discardHandoffAudio', token:warmToken}).catch(() => {});
        throw error;
      }
      try {
        const queue = summary ? p.queue : songs(p.queue);
        const result = await engine(
          {
            action: 'playList',
            queue,
            index: p.index,
            position,
            fx: { ...a.fx, shuffle: false, repeat: p.repeat },
            epoch: d.epoch,
            paused: !p.playing,
            confirm: 'summary',
            ...(!summary && {queueReceipt:true}),
            ...(warmToken && {warmToken}),
          },
          true,
        );
        // An older audio document may still answer with its full queue.
        const trackId = result?.trackId ?? result?.queue?.[result.index]?.id;
        if (
          !result?.ready || result.error || result.index !== p.index
          || trackId !== p.queue[p.index].id || !Number.isFinite(result.position)
          || Math.abs(result.position - position) > 4 || result.playing !== p.playing
        ) throw Error(result?.error || 'Místní audio nepotvrdilo spuštění.');
        await stopTransferredKodi(old, {...p, position});
        if (!summary && typeof result.receivedQueueRevision === 'string' && result.receivedQueueRevision)
          receivedQueue = {active:d.active, epoch:d.epoch, audioRevision:result.receivedQueueRevision, queue};
      } catch (e) {
        await stopEngine().catch(() => {});
        throw e;
      }
    }
  } else if (dest && !old) {
    await stopEngine();
    await clearPlayer();
  } // detaching does not stop Kodi
  await session.set({ connectTarget: m.id || '' });
  return overview({summary, playerHint, receivedQueue});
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
    // The panel can read back Kodi's settings without holding the command queue.
    return {overview: true};
  }
  a.fx = settings({ ...a.fx, ...patch });
  if (a.guest) await session.set({ [guestKey]: d.guests });
  else await local.set({ [accountKey]: d.permanent });
  await engine({ action: 'fx', fx: a.fx });
  return a.fx;
}
async function player(action, p = {}) {
  const { a, d } = await context({includePlayer:false, includeDevices:true});
  const dev = d.target ? d.devices[d.target] : null;
  if (dev) {
    if (action === 'playList') {
      const playing = await kodi.start(dev, p.songs, p.index || 0, 0, a.fx);
      rememberPanelPlayer(d, playing);
      return playing;
    }
    await kodi.control(dev, action, p);
    return null; // The panel refreshes the authoritative state once.
  }
  if (action === 'playList') {
    const list = songs(p.songs);
    if (!list.length) throw Error('Žádné skladby.');
    return engine({ action, queue: list, index: p.index || 0, fx: a.fx, epoch: d.epoch }, true);
  }
  if (action !== 'stop' && !(await engineExists())) {
    const saved = await savedOverview(d, false);
    if (!saved?.queue?.length) throw Error('Vyber skladbu.');
    let i = saved.index,
      position = saved.position || 0;
    if (action === 'seek') {
      saved.position = Math.min(saved.duration || 0, Math.max(0, Number(p.position) || 0));
      if (saved.queueRevision) await session.set({playerCursor:playerCursor(saved, saved.queueRevision)});
      else await session.set({ player: saved, playerCursor:null });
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
  if (action === 'stop') await clearPlayer();
  return result || null;
}
const readMetadata = createMetadataReader();
// Playback metadata has its own slots so an open library cannot delay it.
const readPlaybackMetadata = createMetadataReader();
const playbackInfoReads = new Map(), cancelledPlaybackInfo = new Set();

async function readTrackMetadata(id, auth, signal, timeout) {
  const v = await request('/api/v1/videos/' + id + '?fast=1&fields=videoId,title,author,lengthSeconds,loudnessDb',
    {auth, signal, timeout});
  if (!v || (v.videoId !== undefined && v.videoId !== id)) return null;
  const song = songs([{...v,id}])[0];
  const db = typeof v.loudnessDb === 'number' || (typeof v.loudnessDb === 'string' && v.loudnessDb.trim())
    ? Number(v.loudnessDb) : NaN;
  return {song, loudnessDb:Number.isFinite(db) ? db : null};
}

const hasTrackTitle = info => info && info.song.title !== info.song.id;

async function trackInfo(id, epoch, subscriber) {
  if (!validId(id)) throw Error('Invalid ID');
  if (accountChangesPending) throw Error('Account changed');
  const accountSignal = catalogController.signal;
  const signal = subscriber ? AbortSignal.any([accountSignal, subscriber]) : accountSignal;
  const {a, d, user} = await context({includePlayer:false});
  if (subscriber?.aborted) return {};
  if (signal.aborted || d.epoch !== epoch) throw Error('Account changed');
  const [info] = await readPlaybackMetadata(epoch, [id], (_, requestSignal) =>
    readTrackMetadata(id, 'Bearer ' + a.token, AbortSignal.any([accountSignal, requestSignal])), signal, key => {
    const known = readMetadata.peek(epoch, key);
    return Number.isFinite(known?.loudnessDb) ? known : null;
  });
  const current = await session.get(['active','epoch']);
  if (subscriber?.aborted) return {};
  if (signal.aborted || current.epoch !== epoch || current.active !== user) throw Error('Account changed');
  if (!info) return {};
  const {song, loudnessDb} = info;
  return {title:song.title.slice(0, 300), artist:song.artist.slice(0, 200),
    len:Math.min(86400, song.len), loudnessDb};
}

function playbackInfoKey(m, sender) {
  if (typeof m.requestId !== 'string' || !/^[\w:-]{1,64}$/.test(m.requestId)) return '';
  return JSON.stringify([sender.documentId ?? '', m.requestId]);
}

async function playbackInfo(m, sender) {
  const key = playbackInfoKey(m, sender);
  if (!key) return trackInfo(m.id, m.epoch);
  if (cancelledPlaybackInfo.delete(key)) return {};
  const controller = new AbortController();
  playbackInfoReads.set(key, controller);
  try {
    return await trackInfo(m.id, m.epoch, controller.signal);
  } finally {
    if (playbackInfoReads.get(key) === controller) playbackInfoReads.delete(key);
  }
}

function cancelPlaybackInfo(m, sender) {
  const key = playbackInfoKey(m, sender);
  if (!key) return;
  const controller = playbackInfoReads.get(key);
  if (controller) controller.abort();
  else {
    // Delivery can race the lookup while the extension worker wakes up.
    cancelledPlaybackInfo.add(key);
    if (cancelledPlaybackInfo.size > 64) cancelledPlaybackInfo.delete(cancelledPlaybackInfo.values().next().value);
  }
}

function cancelViewMetadata(documentId) {
  const reads = metadataReads.get(documentId);
  if (!reads) return;
  metadataReads.delete(documentId);
  for (const controller of reads) controller.abort();
}

async function viewMetadata(ids, documentId) {
  if (!documentId) return metadata(ids);
  const controller = new AbortController();
  let reads = metadataReads.get(documentId);
  if (!reads) metadataReads.set(documentId, reads = new Set());
  reads.add(controller);
  try {
    return await metadata(ids, controller.signal);
  } finally {
    reads.delete(controller);
    if (!reads.size && metadataReads.get(documentId) === reads) metadataReads.delete(documentId);
  }
}

async function metadata(ids, viewSignal) {
  if (accountChangesPending) return null;
  const accountSignal = catalogController.signal;
  const signal = viewSignal ? AbortSignal.any([accountSignal, viewSignal]) : accountSignal;
  const captured = await context({includePlayer:false}).catch(error => {
    if (signal.aborted) return null;
    throw error;
  });
  if (!captured || signal.aborted) return null;
  const {a, d, user} = captured;
  const list = [...new Set(Array.isArray(ids) ? ids.filter(validId) : [])].slice(0, 6);
  async function current() {
    const state = await session.get(['active', 'epoch']);
    return !accountSignal.aborted && state.epoch === d.epoch && state.active === user;
  }
  const result = await readMetadata(d.epoch, list, async (id, requestSignal) => {
    if (!(await current())) return null;
    const info = await readTrackMetadata(id, 'Bearer ' + a.token,
      AbortSignal.any([accountSignal, requestSignal]), 9000);
    return hasTrackTitle(info) ? info : null;
  }, signal, id => {
    const known = readPlaybackMetadata.peek(d.epoch, id);
    return hasTrackTitle(known) ? known : null;
  });
  if (signal.aborted) return null;
  if (!(await current())) {
    if (signal.aborted) return null;
    throw Error('Účet se změnil.');
  }
  return result.map(info => info.song);
}
// Share one in-flight read and its short-lived snapshot within the current account.
async function musicState(epoch, read, signal) {
  for (;;) {
    // Preserve read-after-write for favourites without blocking playback controls.
    const write = musicWrite;
    await write;
    signal.throwIfAborted();
    if (write !== musicWrite) continue;
    if (musicCache?.epoch !== epoch || musicCache.until <= Date.now()) {
      const entry = {epoch, until: Infinity};
      musicCache = entry;
      entry.result = read(apiBase + 'yt/mstate').then(data => {
        entry.until = Date.now() + 15000;
        return data;
      }).catch(error => {
        if (musicCache === entry) musicCache = undefined;
        throw error;
      });
    }
    const entry = musicCache;
    const data = await entry.result;
    signal.throwIfAborted();
    if (entry === musicCache) return data;
  }
}

function catalogPreviewKey(kind, id, query) {
  if (kind === 'search' && typeof query === 'string' && query.trim()) return query.slice(0, 150);
  if (kind === 'library') return kind;
  if (kind === 'playlist' && typeof id === 'string' && /^HP[\w-]{1,98}$/.test(id)) return id;
  return '';
}

function rememberCatalogPreview(m, user, epoch, data) {
  const key = catalogPreviewKey(m.action, m.id, m.q);
  if (!key) return;
  const search = m.action === 'search';
  const previews = search ? searchPreviews : catalogPreviews;
  previews.delete(key);
  const rows = m.action === 'playlist' ? data.songs : data;
  if ((search && !rows.length) || rows.length > 500
      || JSON.stringify(data).length > (search ? searchPreviewTextLimit : previewTextLimit)) return;
  previews.set(key, {user, epoch, data, expires:Date.now() + (search ? searchPreviewTtl : previewTtl)});
  if (previews.size > (search ? searchPreviewEntries : previewEntries)) previews.delete(previews.keys().next().value);
}

async function catalogPreview(m) {
  const key = catalogPreviewKey(m.kind, m.id, m.q);
  if (!key || accountChangesPending) return null;
  const {signal} = catalogController;
  const sessionScope = await session.get(['active','epoch']);
  if (signal.aborted) return null;
  const preview = (m.kind === 'search' ? searchPreviews : catalogPreviews).get(key);
  return preview && preview.user === sessionScope.active && preview.epoch === (sessionScope.epoch || '')
      && preview.expires > Date.now()
    ? {data:preview.data, expires:preview.expires} : null;
}

function readCatalog(m, documentId) {
  if (accountChangesPending) return Promise.resolve(null);
  const accountSignal = catalogController.signal;
  const list = m.action === 'search' || m.action === 'library' ? m.action : 'tracks';
  if (list === 'tracks' && documentId) cancelViewMetadata(documentId);
  const key = typeof documentId === 'string' && documentId ? documentId + ':' + list : '';
  const term = m.action === 'search' ? m.q : m.action === 'playlist' ? m.id : '';
  const signature = typeof term === 'string'
    ? JSON.stringify([m.action, m.action === 'search' ? term.slice(0, 150) : term]) : null;
  const previous = key ? catalogReads.get(key) : null;
  if (signature !== null && previous?.signature === signature && !previous.signal.aborted) return previous.promise;
  previous?.controller.abort();

  const controller = key ? new AbortController() : null;
  const signal = controller ? AbortSignal.any([accountSignal, controller.signal]) : accountSignal;
  let cancel;
  const cancelled = new Promise(resolve => {
    cancel = () => resolve(null);
    signal.addEventListener('abort', cancel, {once:true});
  });
  const work = (async () => {
    try {
      const {a, d, user} = await context({includePlayer:false});
      const auth = 'Bearer ' + a.token;
      const shareable = m.action === 'library' || m.action === 'playlist' || m.action === 'search';
      const read = path => shareable
        ? readSharedCatalog(JSON.stringify([user, d.epoch, path]), signal, accountSignal,
            requestSignal => request(path, {auth, signal:requestSignal}))
        : request(path, {auth, signal});
      // Recent, favourite and mix views may all be using this HTTP read.
      // A view can stop waiting for it without aborting another subscriber.
      const shared = path => request(path, {auth, signal:accountSignal});
      signal.throwIfAborted();
      const value = await catalog(m, read, d.epoch, signal, shared);
      signal.throwIfAborted();
      if (shareable) rememberCatalogPreview(m, user, d.epoch, value);
      return value;
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    }
  })();
  const promise = Promise.race([cancelled, work]).finally(() => {
    signal.removeEventListener('abort', cancel);
    if (key && catalogReads.get(key)?.controller === controller) catalogReads.delete(key);
  });
  if (key) catalogReads.set(key, {controller, signal, signature, promise});
  return promise;
}

function readSharedCatalog(key, subscriber, accountSignal, read) {
  subscriber.throwIfAborted();
  let entry = sharedCatalogReads.get(key);
  if (!entry) {
    const controller = new AbortController();
    entry = {controller, subscribers:0};
    sharedCatalogReads.set(key, entry);
    entry.result = Promise.resolve().then(() => read(AbortSignal.any([controller.signal, accountSignal])))
      .finally(() => {
        if (sharedCatalogReads.get(key) === entry) sharedCatalogReads.delete(key);
      });
  }
  entry.subscribers++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (--entry.subscribers === 0 && sharedCatalogReads.get(key) === entry) {
      sharedCatalogReads.delete(key);
      entry.controller.abort();
    }
  };
  subscriber.addEventListener('abort', release, {once:true});
  return entry.result.finally(() => {
    subscriber.removeEventListener('abort', release);
    release();
  });
}

// Preparation never joins the serial playback command queue. Bound it to the
// selected account/device and allow only the newest pending warm request.
function preparePlaylistTrack(m) {
  if (accountChangesPending || !validId(m.id) || typeof m.device !== 'string'
      || !m.device || typeof m.user !== 'string' || !m.user) return Promise.resolve(null);
  const key = JSON.stringify([m.user, m.device, m.id]);
  if (playlistWarm?.key === key && !playlistWarm.signal.aborted) return playlistWarm.promise;
  playlistWarm?.controller.abort();
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, catalogController.signal, AbortSignal.timeout(1500)]);
  const warm = playlistWarm = {key, controller, signal};
  warm.promise = data({includePlayer:false, includeDevices:true}).then(d => {
    if (signal.aborted || d.active !== m.user || d.target !== m.device
        || !(d.guests[d.active] || d.permanent[d.active]) || !d.devices[d.target]) return null;
    return kodi.preparePlaylistTrack(d.devices[d.target], m.id, signal);
  }).then(() => null, () => null).finally(() => {
    if (playlistWarm === warm) playlistWarm = undefined;
  });
  return warm.promise;
}

function command(m) {
  const changesAccount = accountActions.has(m.action);
  if (changesAccount || m.action === 'kodiConnect') endChromeReceiver();
  else if (receiverRun && (playbackActions.has(m.action) ||
      (m.action === 'fx' && Object.hasOwn(m.patch || {}, 'shuffle'))))
    receiverRun.localIntent++;
  if (changesAccount || playbackActions.has(m.action) || (m.action === 'fx' && Object.hasOwn(m.patch || {}, 'shuffle')))
    cancelAndroidHandoff();
  if (m.action === 'kodiConnect' || m.action === 'kodiRemove') playlistWarm?.controller.abort();
  if (changesAccount) {
    accountChangesPending++;
    catalogController.abort();
    catalogController = new AbortController();
    musicCache = undefined;
    catalogPreviews.clear();
    searchPreviews.clear();
  }
  const result = serial(() => route(m));
  if (m.action === 'like') {
    musicCache = undefined;
    musicWrite = result.catch(() => {});
  }
  return changesAccount ? result.finally(() => { accountChangesPending--; }) : result;
}

function tellChromeReceiver(message) {
  for (const port of receivingPanels) {
    try { port.postMessage(message); } catch {}
  }
}

function endChromeReceiver() {
  const active = receiverRun;
  receiverRun = undefined;
  active?.controller.abort();
  const panels = [...receivingPanels];
  receivingPanels.clear();
  for (const port of panels) {
    try { port.disconnect(); } catch {}
  }
}

async function launchChromeReceiver() {
  if (receiverRun || !receivingPanels.size) return;
  const controller = new AbortController(), {signal} = controller;
  const run = receiverRun = {controller, localIntent:0, notice:''};
  const notice = (message) => {
    if (receiverRun === run) {
      run.notice = message;
      tellChromeReceiver({message});
    }
  };
  try {
    const {a, d} = await context({includePlayer:false});
    signal.throwIfAborted();
    if (d.target || accountChangesPending) throw Error('Pro příjem vyber místní přehrávač Chrome.');
    const saved = (await session.get('chromeReceiverIdentity')).chromeReceiverIdentity;
    const key = {active:d.active, epoch:d.epoch};
    const id = saved?.active === key.active && saved.epoch === key.epoch && android.validReceiver(saved.id)
      ? saved.id : 'chrome-' + crypto.randomUUID();
    signal.throwIfAborted();
    if (saved?.id !== id) await session.set({chromeReceiverIdentity:{...key,id}});
    const read = (path, options) => request(path, {...options, auth:'Bearer ' + a.token, signal});
    const current = async () => {
      signal.throwIfAborted();
      const now = await data({includePlayer:false});
      signal.throwIfAborted();
      if (now.active !== key.active || now.epoch !== key.epoch || now.target)
        throw Error('Během příjmu se změnil účet nebo přehrávač.');
    };
    const name = await deviceName();
    signal.throwIfAborted();
    await runReceiver({id, name, signal, read}, {
      notice,
      start: offer => {
        const intent = run.localIntent;
        return serial(async () => {
          await current();
          if (intent !== run.localIntent) return null;
          await prepareEngine();
          await current();
          if (intent !== run.localIntent) return null;
          const ready = chrome.runtime.sendMessage({target:'audio', action:'playList',
            queue:offer.ids.map(id => ({id})), index:offer.index, position:offer.seconds,
            paused:offer.paused, fx:{...a.fx, shuffle:false, repeat:'off', speed:1},
            epoch:d.epoch, confirm:'receiver', receiverToken:offer.token});
          return {ready:ready.then(value => !signal.aborted && intent === run.localIntent ? value : null)};
        }, false);
      },
      state: token => engine({action:'receiverState', receiverToken:token}, false, signal),
      control: (token, cmd) => serial(async () => {
        await current();
        return engine({action:'receiverControl', receiverToken:token, command:cmd}, false, signal);
      }, false),
    });
  } catch (e) {
    if (!signal.aborted) notice(e.message);
  } finally {
    if (receiverRun === run) endChromeReceiver();
  }
}

chrome.runtime.onConnect?.addListener(port => {
  if (port.name !== receiverPort || port.sender?.id !== chrome.runtime.id ||
      !['panel.html','popup.html'].some(page => port.sender.url === chrome.runtime.getURL(page))) return;
  receivingPanels.add(port);
  port.onDisconnect.addListener(() => {
    receivingPanels.delete(port);
    if (!receivingPanels.size) endChromeReceiver();
  });
  if (receiverRun?.notice) tellChromeReceiver({message:receiverRun.notice});
  else launchChromeReceiver();
});

function cancelAndroidHandoff() {
  androidHandoff?.abort(Error('Předání bylo zrušeno změnou účtu nebo přehrávání.'));
}

const sameAndroidAccount = (original, latest) => original.active === latest.active && original.epoch === latest.epoch;
async function androidContext(signal = catalogController.signal, timeout = 5500) {
  signal.throwIfAborted();
  const {a, d} = await context({includePlayer:false, includeDevices:true});
  signal.throwIfAborted();
  const auth = 'Bearer ' + a.token;
  return {d, read:(path, body, additional) => request(path, {
    auth, body, timeout, signal:additional ? AbortSignal.any([signal,additional]) : signal,
  })};
}

async function discoverAndroid(scope) {
  const found = await android.receivers(scope.read, {includeSamsung:true});
  const saved = (await session.get('chromeReceiverIdentity')).chromeReceiverIdentity;
  const selfId = saved?.active === scope.d.active && saved.epoch === scope.d.epoch ? saved.id : '';
  const devices = found.filter(d => d.id !== selfId);
  if (!sameAndroidAccount(scope.d, await data({includePlayer:false})))
    throw Error('Během vyhledávání se změnil účet.');
  androidDevices = {d:{active:scope.d.active, epoch:scope.d.epoch}, devices, expires:performance.now() + 60000};
  return devices;
}

function requireAndroid(scope, id) {
  if (!android.validReceiver(id) || id === android.samsungCastId) throw Error('Vyber přijímač TubeHaus.');
  const cache = androidDevices;
  const check = devices => {
    if (!devices.some(d => d.id === id)) throw Error('Zařízení s podporou hudby není dostupné pod tímto účtem.');
  };
  if (cache && cache.expires > performance.now() && sameAndroidAccount(cache.d, scope.d))
    return check(cache.devices);
  return discoverAndroid(scope).then(check);
}

async function androidStatus(id) {
  const scope = await androidContext();
  await requireAndroid(scope, id);
  return android.receiverState(scope.read, id);
}

async function sendAndroidControl({id, command, position, expected}) {
  const cmd = android.control(command, position);
  if (!android.validReceiver(id)) throw Error('Vyber přijímač TubeHaus.');
  if (androidControls.get(id) && !androidControls.get(id).aborted)
    throw Error('Přijímač ještě nepotvrdil předchozí povel.');
  const signal = AbortSignal.any([catalogController.signal, AbortSignal.timeout(7500)]);
  androidControls.set(id, signal);
  try {
    const scope = await androidContext(signal, 3000);
    await requireAndroid(scope, id);
    const before = await android.receiverReport(scope.read, id);
    if (!before.state || before.state.ended) throw Error('Přijímač už nepřehrává hudební frontu.');
    if (cmd.to !== undefined && !android.sameCursor(before.state,expected))
      throw Error('Přijímač mezitím přešel na jinou skladbu. Zkus posun znovu.');
    if (!sameAndroidAccount(scope.d, await data({includePlayer:false})))
      throw Error('Během ovládání se změnil účet.');
    signal.throwIfAborted();
    if (android.alreadyApplied(cmd,before.state)) return before.state;
    const sentAt = performance.now();
    let receipt;
    try {
      receipt = await android.send(scope.read,id,cmd,before.state,await deviceName());
    } catch (e) {
      if (e.status === 409)
        throw Error('Přijímač mezitím změnil přehrávanou skladbu. Zkus příkaz znovu.');
      throw e;
    }
    const deadline = AbortSignal.timeout(3000);
    const watch = AbortSignal.any([signal,deadline]);
    let state;
    try {
      state = await android.confirmControl(path => scope.read(path,undefined,watch), id,cmd,before,sentAt,watch,
                                           receipt?.ok === true ? receipt.revision : undefined);
    } catch (e) {
      if (deadline.aborted || e.name === 'TimeoutError') throw Error('Přijímač nepotvrdil provedení povelu.');
      throw e;
    }
    if (!sameAndroidAccount(scope.d, await data({includePlayer:false})))
      throw Error('Během ovládání se změnil účet.');
    signal.throwIfAborted();
    return state;
  } finally {
    if (androidControls.get(id) === signal) androidControls.delete(id);
  }
}

async function transferAndroid(id) {
  cancelAndroidHandoff();
  const operation = androidHandoff = new AbortController();
  const deadline = AbortSignal.timeout(28000);
  const signal = AbortSignal.any([operation.signal, deadline]);
  try {
    // The queue read and send are ordered with player commands. The long poll
    // runs outside that queue so the source can be changed while Android loads.
    const transfer = await serial(async () => {
      const scope = await androidContext(signal);
      const {d} = scope;
      const old = d.target ? d.devices[d.target] : null;
      if (d.target && !old) throw Error('Zdrojové Kodi už není dostupné.');
      // A cold receiver lookup and the source snapshot are independent reads.
      // Neither may authorize the send on its own.
      const receiver = requireAndroid(scope, id);
      const [live] = await Promise.all([
        old ? kodi.transferState(old, signal) : engine({action:'state', handoff:'full'}, false, signal),
        receiver,
      ]);
      const p = live || (!old ? await savedOverview(d, false) : null);
      const cmd = android.queueCommand(p);
      const current = await data({includePlayer:false});
      if (!sameAndroidAccount(d, current) || d.target !== current.target)
        throw Error('Během předání se změnil účet nebo zdrojové zařízení.');
      signal.throwIfAborted();
      const sentAt = performance.now();
      const received = await android.send(scope.read, id, cmd, undefined, await deviceName());
      return {scope, old, p, cmd, sentAt, received, live:!!live};
    }, false);
    const {scope, old, p, cmd, sentAt, received, live} = transfer;
    const confirmed = await android.confirm(scope.read, id, received.handoff, cmd, sentAt, signal);
    await serial(async () => {
      signal.throwIfAborted();
      const d = await data({includePlayer:false});
      if (!sameAndroidAccount(scope.d, d) || d.target !== scope.d.target)
        throw Error('Během předání se změnil účet nebo zdrojové zařízení.');
      if (old) {
        const now = await kodi.transferState(old, signal);
        if (!sameTransferredTrack(now, p, now?.track) || now.playerid !== p.playerid
            || now.playlistid !== p.playlistid || !samePausedPosition(now, p)
            || now.queue.length !== cmd.queue.length || !now.queue.every((song, i) => song.id === cmd.queue[i]))
          throw Error('Na Kodi se během přenosu změnila fronta nebo přehrávání.');
        signal.throwIfAborted();
        await kodi.call(old, 'Player.Stop', {playerid:now.playerid}, signal);
      } else {
        if (live) await stopTransferredChrome(p, p.position, signal);
        else if (await engineExists()) throw Error('Mezitím začalo jiné přehrávání v Chrome.');
        await clearPlayer();
      }
    });
    return confirmed;
  } catch (e) {
    if (operation.signal.aborted) throw operation.signal.reason;
    if (deadline.aborted || e.name === 'TimeoutError')
      throw Error('Přijímač nestihl potvrdit převzetí.');
    throw e;
  } finally {
    // A failed prerequisite can leave its companion read in flight.
    operation.abort();
    if (androidHandoff === operation) androidHandoff = undefined;
  }
}

// Send only video IDs, never media URLs or credentials.
async function tvCommand(command) {
  const base = apiBase+'yt/cast/';
  const devices = (await authReq(base+'devices')).devices || [];
  const tv = devices.find(x=>x.id===android.samsungCastId && x.mine && x.tv && x.remote);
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
async function catalog(m, read, epoch, signal, shared) {
  switch (m.action) {
    case 'library': {
      const v = await read(apiBase + 'yt/lib');
      return Object.entries(v.playlists || {})
        .filter(([id]) => /^HP[\w-]+$/.test(id))
        .map(([id, p]) => ({ id, title: String(p.title || id).normalize('NFKC'), count: p.count ?? null }));
    }
    case 'playlist': {
      if (!/^HP[\w-]+$/.test(m.id)) throw Error('Neplatný playlist.');
      const p = await read(apiBase + 'yt/pl?id=' + encodeURIComponent(m.id));
      return { title: String(p.title || '').normalize('NFKC'), songs: songs(p.items) };
    }
    case 'search': {
      const d = await read(
        apiBase +
          'yt/music/search?' +
          new URLSearchParams({ q: String(m.q || '').slice(0, 150), hl: 'cs', region: 'CZ' }),
      );
      return songs(d.songs);
    }
    case 'recent':
    case 'quick':
    case 'likes': {
      const d = await musicState(epoch, shared, signal);
      if (m.action === 'likes') return songs(d.likes);
      const recent = songs(d.recent);
      if (m.action === 'recent' || !recent.length) return recent;
      const seed = recent[0].id;
      const mix = await read(
        apiBase +
          'yt/music/mix?' +
          new URLSearchParams({ v: seed, list: 'RDAMVM' + seed, hl: 'cs', region: 'CZ' }),
      );
      return songs(mix.songs)
        .filter((song) => song.id !== seed)
        .slice(0, 20);
    }
  }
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
    case 'login':
      return login(String(m.user || ''), String(m.password || ''), !!m.remember);
    case 'switch':
      return activate(m.user);
    case 'remove': {
      const d = await data();
      if (d.active === m.user) {
        await stopEngine();
        await setupRules();
        await clearPlayer('active', 'connectTarget');
      }
      delete d.guests[m.user];
      delete d.permanent[m.user];
      await local.set({ [accountKey]: d.permanent });
      await session.set({ [guestKey]: d.guests });
      return overview();
    }
    case 'like': {
      const list = songs([m.song]);
      if (!list.length) throw Error('Neplatná skladba.');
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
    viewMetadata(m.ids, s.documentId).then(
      (value) => reply({ ok: true, value }),
      (e) => reply({ ok: false, error: String(e.message) }),
    );
    return true;
  }
  if (m.action === 'checkpoint') {
    if (s.url !== chrome.runtime.getURL('audio.html')) return false;
    serial(() => storeCheckpoint(m), false).then(reply, () => reply({ok:false}));
    return true;
  }
  if (m.action === 'trackInfo') {
    if (s.url !== chrome.runtime.getURL('audio.html')) return false; // async to avoid worker/audio RPC deadlock
    playbackInfo(m, s).then(
      (value) => reply({ ok: true, value }),
      (e) => reply({ ok: false, error: String(e.message) }),
    );
    return true;
  }
  if (m.action === 'cancelTrackInfo') {
    if (s.url !== chrome.runtime.getURL('audio.html')) return false;
    cancelPlaybackInfo(m, s);
    reply({ok:true});
    return false;
  }
  const work = m.action === 'overview'
    ? readOverview(m.summary === true).then(view => panelOverview(view, m.queueToken))
    : m.action === 'androidDevices' ? androidContext().then(discoverAndroid)
    : m.action === 'androidStatus' ? androidStatus(m.id)
    : m.action === 'androidControl' ? sendAndroidControl(m)
    : m.action === 'androidTransfer' ? transferAndroid(m.id)
    : m.action === 'catalogPreview' ? catalogPreview(m)
    : m.action === 'prepareKodiPlaylistTrack' ? preparePlaylistTrack(m)
    : catalogActions.has(m.action) ? readCatalog(m, s.documentId) : command(m);
  work.then(
    (value) => reply({ ok: true, value }),
    (e) => reply({ ok: false, error: String(e?.message || e) }),
  );
  return true;
});
