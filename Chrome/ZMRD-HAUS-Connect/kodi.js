import { validId, songs, musicArt } from './common.js';
const PREFIX = 'plugin://plugin.video.tube_er/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const seconds = (t) =>
  (t?.hours || 0) * 3600 + (t?.minutes || 0) * 60 + (t?.seconds || 0) + (t?.milliseconds || 0) / 1000;
export function globalTime(v) {
  v = Math.max(0, Math.floor(Number(v) || 0));
  return { hours: Math.floor(v / 3600), minutes: Math.floor(v / 60) % 60, seconds: v % 60, milliseconds: 0 };
}
export function deviceURL(value) {
  const u = new URL(String(value).trim());
  if (
    !['http:', 'https:'].includes(u.protocol) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !['/', '/jsonrpc'].includes(u.pathname)
  )
    throw Error('Zadej HTTP(S) adresu Kodi, např. http://192.168.200.10:8080');
  return u.origin + '/jsonrpc';
}
export function trackUri(s) {
  if (!validId(s.id)) throw Error('Neplatné ID skladby');
  return (
    PREFIX +
    '?' +
    new URLSearchParams({
      action: 'connect_audio',
      videoId: s.id,
      title: s.title.slice(0, 200),
      artist: s.artist.slice(0, 120),
      len: String(Math.round(s.len || 0)),
    })
  );
}
function kodiArtwork(art) {
  for (const value of [art['album.thumb'], art.thumb, art.poster]) {
    if (typeof value !== 'string' || value.length > 2048) continue;
    let raw = value;
    if (value.startsWith('image://')) {
      try {
        raw = decodeURIComponent(value.slice(8).replace(/\/$/, ''));
      } catch {
        continue;
      }
    }
    const cover = musicArt(raw);
    if (cover) return cover;
  }
  return '';
}

export function parseTrack(i) {
  let p, id, filename;
  try {
    const u = new URL(i.file);
    if (u.protocol === 'plugin:' && u.hostname === 'plugin.video.tube_er') {
      p = u.searchParams;
      id = p.get('videoId');
    } else if (['http:', 'https:'].includes(u.protocol)) {
      const audio = u.pathname.match(/\/tubeer-audio\/(\d{5})\/\d+\/[a-f0-9]{64}\/(?:\1-)?([A-Za-z0-9_-]{11})\.m4a$/);
      if (audio) {
        id = audio[2];
        filename = audio[0].split('/').pop();
      }
    }
  } catch {}
  const human = (v) =>
    typeof v === 'string' &&
    v &&
    v !== id &&
    v !== id + '.m4a' && v !== filename &&
    !v.startsWith('plugin://') &&
    !/^https?:\/\//.test(v)
      ? v
      : '';
  const art = validId(id) && i.art ? kodiArtwork(i.art) : '';
  return {
    id: validId(id) ? id : '',
    title:
      human(i.title === id ? '' : i.title) ||
      human(p?.get('title')) ||
      human(i.label) ||
      (validId(id) ? id : 'Neznámá skladba'),
    artist: (Array.isArray(i.artist) ? i.artist.join(', ') : i.artist) || p?.get('artist') || '',
    len: Number(i.duration || p?.get('len')) || 0,
    ...(art && {art}),
  };
}
export function queueDirectory(q, offset = 0, warmIndex = null, ordered = false) {
  return queuePath({tracks: JSON.stringify(q)}, offset, warmIndex, ordered);
}
function queuePath(payload, offset, warmIndex, ordered) {
  return (
    PREFIX +
    '?' +
    new URLSearchParams({
      action: 'connect_queue', offset: String(offset), ...payload,
      ...(warmIndex === null ? {} : { warm: String(warmIndex) }),
      ...(ordered ? { ordered:'1' } : {}),
    })
  );
}
async function request(d, body, timeout, signal) {
  const u = deviceURL(d.url);
  const origin = new URL(u);
  if (!(await chrome.permissions.contains({ origins: [origin.protocol+'//'+origin.hostname+'/*'] })))
    throw Error('V Chrome povol přístup k webu Kodi a znovu načti rozšíření.');
  const headers = { 'Content-Type': 'application/json' };
  if (d.user || d.password)
    headers.Authorization =
      'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(d.user + ':' + d.password)));
  signal?.throwIfAborted();
  const deadline = AbortSignal.timeout(timeout);
  const r = await fetch(u, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
  });
  if (!r.ok) {
    const error = new Error(r.status === 401
      ? 'Kodi HTTP 401: ověř uživatele a heslo webového serveru Kodi a adresu zařízení. Účet TUBEHAUS se zde nepoužívá.'
      : 'Kodi HTTP ' + r.status);
    error.status = r.status;
    throw error;
  }
  return r.json();
}
function result(method, j) {
  if (!j || j.error || !Object.hasOwn(j, 'result')) {
    const error = Error('Kodi ' + method + ': ' + (j?.error?.message || 'neplatná odpověď'));
    error.rpcCode = j?.error?.code;
    throw error;
  }
  return j.result;
}
export async function call(d, method, params = {}, signal) {
  const timeout = method === 'Playlist.Add' && Array.isArray(params.item) ? 45000
    : ['Playlist.Add','Player.Open'].includes(method) ? 20000 : 8000;
  return result(method, await request(d, {jsonrpc: '2.0', id: 1, method, params}, timeout, signal));
}

// Only read queries may use this fallback. A lost response must never
// cause a command that changed playback or queue order to run a second time.
const noBatch = new Map();
async function batchReplies(d, specs, signal) {
  const url = deviceURL(d.url);
  if ((noBatch.get(url) || 0) > Date.now()) return null;
  let replies;
  try {
    replies = await request(d, specs.map(([method, params], i) => (
      {jsonrpc: '2.0', id: i + 1, method, params: params || {}}
    )), 8000, signal);
  } catch (error) {
    if (![400, 405, 415].includes(error.status)) throw error;
  }
  if (Array.isArray(replies)) {
    const indexed = new Map(replies.map(reply => [reply?.id, reply]));
    const ordered = specs.map((_, i) => indexed.get(i + 1));
    if (replies.length !== specs.length || ordered.some(reply => !reply))
      throw Error('Kodi: neúplná odpověď na společné čtení.');
    return ordered;
  }
  if (replies && ![-32700, -32600, -32602].includes(replies.error?.code))
    throw Error('Kodi: neplatná odpověď na společné čtení.');
  noBatch.set(url, Date.now() + 300000);
  if (noBatch.size > 16) noBatch.delete(noBatch.keys().next().value);
  return null;
}

async function readBatch(d, specs, signal) {
  const replies = await batchReplies(d, specs, signal);
  return replies
    ? specs.map(([method], i) => result(method, replies[i]))
    : Promise.all(specs.map(([method, params]) => call(d, method, params, signal)));
}

export async function probe(d) {
  await call(d, 'JSONRPC.Ping');
  return addonDetails(d);
}
const addonQuery = ['Addons.GetAddonDetails', {
  addonid: 'plugin.video.tube_er', properties: ['version', 'enabled'],
}];
async function addonDetails(d, reply) {
  try {
    const a = reply === undefined ? await call(d, ...addonQuery) : result(addonQuery[0], reply);
    return { addon: a?.addon?.version || '', enabled: !!a?.addon?.enabled };
  } catch (error) {
    if (error.status === 401) throw error;
    return { addon: '', enabled: false };
  }
}
async function active(d, signal) {
  const a = await call(d, 'Player.GetActivePlayers', {}, signal);
  return a.find((x) => x.type === 'audio') || null;
}
const musicPlayerId = 0; // Kodi PLAYLIST::Id::TYPE_MUSIC; verified against the active player below.
const musicQueueSize = ['Playlist.GetProperties', {playlistid: 0, properties: ['size']}];
const KODI_FAILED_TO_EXECUTE = -32100;

const canWarmTrack = version => version.localeCompare('11.02.17', undefined, {numeric:true}) >= 0;
function warmTrack(d, id, signal) {
  const directory = PREFIX + '?' + new URLSearchParams({action:'connect_prewarm', videoId:id});
  return call(d, 'Files.GetDirectory', {directory, media:'music'}, signal);
}
export async function preparePlaylistTrack(d, id, signal) {
  if (!validId(id)) return;
  const specs = [addonQuery, ['Player.GetActivePlayers']];
  const [addon, players] = await readBatch(d, specs, signal);
  if (addon.addon?.enabled && canWarmTrack(addon.addon.version || '')
      && !players.some(player => player.type !== 'audio')) {
    await warmTrack(d, id, signal);
  }
}


function playbackDetails(playerid, includeModes = false) {
  const properties = ['time', 'speed', 'position', 'playlistid', 'canseek'];
  if (includeModes) properties.push('shuffled', 'repeat');
  return [
    ['Player.GetProperties', {playerid, properties}],
    ['Player.GetItem', {playerid, properties: ['file']}],
  ];
}

function playbackSnapshot(playerid, props, item) {
  if (!Number.isFinite(props?.speed) || !Number.isInteger(props.playlistid) ||
      (props.playlistid === 0 && !Number.isInteger(props.position)))
    throw Error('Kodi nepotvrdilo platný stav přehrávače.');
  return {
    playerid,
    playlistid: props.playlistid,
    index: props.playlistid === 0 ? props.position : 0,
    track: parseTrack(item?.item || {}),
    position: seconds(props.time),
    playing: props.speed !== 0,
    canseek: !!props.canseek,
  };
}

// Read the active list and tentative audio details together. Never trust the
// hint alone: a different ID or a server without batches uses the actual ID.
export function playback(d, hint = musicPlayerId) {
  return readPlayback(d, hint);
}

async function readPlayback(d, hint, handoff = false) {
  const specs = [['Player.GetActivePlayers'], ...playbackDetails(hint, handoff)];
  const replies = await batchReplies(d, specs);
  const player = replies
    ? result('Player.GetActivePlayers', replies[0]).find(p => p.type === 'audio')
    : await active(d);
  if (!player) return null;
  const playerid = player.playerid;
  try {
    const [props, item] = replies && playerid === hint
      ? specs.slice(1).map(([method], i) => result(method, replies[i + 1]))
      : await readBatch(d, playbackDetails(playerid, handoff));
    const snapshot = playbackSnapshot(playerid, props, item);
    return handoff ? {...snapshot, file:item.item?.file, shuffle:props.shuffled, repeat:props.repeat} : snapshot;
  } catch (error) {
    // An active player can close between its enumeration and metadata reads.
    // This is not confirmation; the caller still keeps or rechecks the source.
    if (error.rpcCode === KODI_FAILED_TO_EXECUTE) return null;
    throw error;
  }
}
function playerState(p, props, app, index, track) {
  return {
    index,
    position: seconds(props.time),
    duration: seconds(props.totaltime) || track?.len || 0,
    playing: !!props.speed,
    playerid: p?.playerid ?? null,
    playlistid: props.playlistid ?? null,
    canseek: !!props.canseek,
    volume: (app.volume || 0) / 100,
    muted: app.muted,
    shuffle: !!props.shuffled,
    repeat: props.repeat || 'off',
    error: '',
  };
}
const playerProperties = ['time', 'totaltime', 'speed', 'position', 'playlistid', 'shuffled', 'repeat', 'canseek'];

export async function overviewState(d, signal, hint) {
  const specs = [
    ['Player.GetActivePlayers'],
    ['Application.GetProperties', {properties: ['volume', 'muted']}],
    musicQueueSize,
  ];
  // After a handoff we have a confirmed destination player to use as a hint.
  // Still read Kodi again and trust the player ID returned by that read.
  const replies = Number.isInteger(hint)
    ? await batchReplies(d, [...specs, overviewProperties(hint), overviewItem(hint)], signal) : null;
  const [players, app, playlist] = replies ? specs.map(([method], i) => result(method, replies[i]))
    : await readBatch(d, specs, signal);
  const p = players.find(x => x.type === 'audio');
  let props = {}, track = null, index = -1;
  let queueSize = Number.isSafeInteger(playlist.size) && playlist.size >= 0 ? playlist.size : 0;
  if (p) {
    const [activeProps, activeItem] = await activeDetails(d, p.playerid, overviewProperties(p.playerid), signal,
      replies && p.playerid === hint ? replies.slice(3) : undefined);
    props = activeProps;
    track = activeItem?.item ? parseTrack(activeItem.item) : null;
    if (props.playlistid === 0 && Number.isInteger(props.position) && props.position >= 0 && props.position < queueSize) {
      index = props.position;
    } else {
      index = 0;
      queueSize = 1;
    }
  }
  return {...playerState(p, props, app, index, track), track, queueSize};
}
const trackFields = ['file', 'title', 'artist', 'duration'];
const playlistQuery = ['Playlist.GetItems', {
  playlistid: 0, properties: trackFields, limits: {start: 0, end: 500},
}];

function overviewProperties(playerid) {
  return ['Player.GetProperties', {playerid, properties: playerProperties}];
}

function overviewItem(playerid) {
  return ['Player.GetItem', {playerid, properties:[...trackFields, 'art']}];
}

async function readOverviewItem(d, playerid, signal, reply) {
  const [method, params] = overviewItem(playerid);
  try {
    return reply ? result(method, reply) : await call(d, method, params, signal);
  } catch (error) {
    if (error.rpcCode === KODI_FAILED_TO_EXECUTE) return null;
    if (error.rpcCode !== -32602) throw error;
    // Preserve playback metadata on a server that rejects the added field.
    return call(d, method, {...params, properties:trackFields}, signal).catch(error => {
      if (error.rpcCode === KODI_FAILED_TO_EXECUTE) return null;
      throw error;
    });
  }
}

async function activeDetails(d, playerid, props, signal, initialReplies) {
  const replies = initialReplies ?? await batchReplies(d, [props, overviewItem(playerid)], signal);
  if (replies) return [result(props[0], replies[0]), await readOverviewItem(d, playerid, signal, replies[1])];
  return Promise.all([call(d, ...props, signal), readOverviewItem(d, playerid, signal)]);
}

function activeOverview(d, playerid, signal) {
  return activeDetails(d, playerid, overviewProperties(playerid), signal);
}

function mergePlayingCover(track, playing, listed, item) {
  // Compare the actual entry as well as the ID so duplicate songs at
  // different queue positions cannot borrow each other's artwork.
  return playing?.art && listed?.file && listed.file === item?.file && track.id === playing.id
    ? {...track, art:playing.art} : track;
}

// A transfer needs the full ordered source queue, but not the application's
// volume or controls. Read the active item as well to reject a changing source.
export async function transferState(d, signal) {
  const propsQuery = playerid => ['Player.GetProperties', {
    playerid, properties: ['time', 'speed', 'position', 'playlistid', 'repeat'],
  }];
  const specs = [['Player.GetActivePlayers'], playlistQuery, propsQuery(musicPlayerId), overviewItem(musicPlayerId)];
  const replies = await batchReplies(d, specs, signal);
  if (!replies) {
    const current = await state(d, signal);
    if (current.track?.art && current.queue[current.index])
      current.queue[current.index] = current.track;
    return current;
  }
  const list = result('Playlist.GetItems', replies[1]);
  const total = list.limits?.total;
  if (total > 500) return {truncated: true};
  const player = result('Player.GetActivePlayers', replies[0]).find(p => p.type === 'audio');
  if (!player) return null;
  const {playerid} = player;
  const [props, item] = await activeDetails(d, playerid, propsQuery(playerid), signal,
    playerid === musicPlayerId ? replies.slice(2) : undefined);
  if (!item) throw Error('Na Kodi se během čtení změnila skladba.');
  const playing = playbackSnapshot(playerid, props, item);
  const repeat = props.repeat || 'off';

  if (playing.playlistid === 0 && (!Array.isArray(list.items) ||
      (Number.isInteger(total) && total !== list.items.length)))
    throw Error('Kodi nevrátilo celou hudební frontu.');
  if (playing.playlistid === 0 && list.items.length) {
    const queue = list.items.map(parseTrack);
    if (!queue[playing.index]?.id || queue[playing.index].id !== playing.track.id)
      throw Error('Na Kodi se během čtení změnila skladba.');
    queue[playing.index] = mergePlayingCover(queue[playing.index], playing.track, list.items[playing.index], item.item);
    return {...playing, repeat, queue};
  }

  // A single file can play without a populated music playlist.
  return {...playing, repeat, queue: [playing.track]};
}

export async function state(d, signal, hint) {
  if (Number.isInteger(hint)) return queueState(d, signal, {hint, tolerateClosedPlayer:false});
  const [p, app, list] = await Promise.all([
    active(d, signal),
    call(d, 'Application.GetProperties', { properties: ['volume', 'muted'] }, signal),
    call(d, ...playlistQuery, signal),
  ]);
  const [props, item] = p ? await activeOverview(d, p.playerid, signal) : [{}, null];
  return queueSnapshot(p, app, list, props, item?.item);
}

// The open queue is a fresh read on every poll. Combine its read-only
// queries and use the tentative properties only after verifying the ID.
export async function queueState(d, signal, {hint = musicPlayerId, tolerateClosedPlayer = true} = {}) {
  const specs = [
    ['Player.GetActivePlayers'],
    ['Application.GetProperties', {properties: ['volume', 'muted']}],
    playlistQuery,
    overviewProperties(hint),
    overviewItem(hint),
  ];
  const replies = await batchReplies(d, specs, signal);
  if (!replies) return state(d, signal);
  const p = result(specs[0][0], replies[0]).find(player => player.type === 'audio');
  const app = result(specs[1][0], replies[1]);
  const list = result(specs[2][0], replies[2]);
  let props = {}, item = null;
  if (p) {
    try {
      [props, item] = await activeDetails(d, p.playerid, overviewProperties(p.playerid), signal,
        p.playerid === hint ? replies.slice(3) : undefined);
    } catch (error) {
      // A player may close between its listing and its properties. Keep
      // the confirmed queue without showing the tentative active position.
      if (tolerateClosedPlayer && error.rpcCode === KODI_FAILED_TO_EXECUTE)
        return queueSnapshot(null, app, list, {});
      throw error;
    }
  }
  return queueSnapshot(p, app, list, props, item?.item);
}

function queueSnapshot(p, app, list, props, item) {
  let queue = (list.items || []).map(parseTrack);
  let index = -1, track = null;
  if (p) {
    index = props.playlistid === 0 ? props.position : -1;
    const playing = item ? parseTrack(item) : null;
    if (queue[index]) {
      track = mergePlayingCover(queue[index], playing, list.items[index], item);
    } else if (playing) {
      track = playing;
      queue = [playing];
      index = 0;
    } else {
      index = -1;
    }
  }
  return {
    ...playerState(p, props, app, index, track),
    track,
    queue,
    truncated: (list.limits?.total || 0) > 500,
  };
}
const queueItemsQuery = ['Playlist.GetItems', {
  playlistid: 0, properties: ['file'], limits: {start: 0, end: 500},
}];

// Kodi can sort each plugin directory independently when adding it to playlist 0.
// Keep native metadata and signed URLs. Only swap positions after matching all IDs.
export async function ensureQueueOrder(d, queue, initialList) {
  const expected = queue.map((track) => track.id);
  const items = queueItemsQuery;
  function idsFrom(list) {
    const rows = list.items || [];
    if ((list.limits?.total ?? rows.length) !== expected.length || rows.length !== expected.length)
      throw Error('Počet skladeb v Kodi se liší od odeslané fronty. Přenos byl zastaven.');
    return rows.map((row) => parseTrack(row).id);
  }

  const initial = idsFrom(initialList === undefined ? await call(d, ...items) : initialList);
  const ids = initial.slice();
  const swaps = [];
  for (let i = 0; i < expected.length; i++) {
    if (ids[i] === expected[i]) continue;
    // Search only the unplaced suffix so repeat occurrences stay in the queue.
    const j = ids.indexOf(expected[i], i + 1);
    if (j < 0)
      throw Error('Kodi vrátilo jiné nebo nerozpoznané skladby. Přenos byl zastaven.');
    swaps.push({playlistid: 0, position1: i, position2: j});
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  if (!swaps.length) return;

  const playersQuery = ['Player.GetActivePlayers'];
  const [players, current, application] = await readBatch(d, [
    playersQuery, items, ['Application.GetProperties', {properties: ['version']}],
  ]);
  if (players.length)
    throw Error('Na Kodi mezitím začalo přehrávání. Pořadí nebylo změněno.');
  if (idsFrom(current).some((id, i) => id !== initial[i]))
    throw Error('Fronta se mezitím změnila. Pořadí nebylo změněno.');

  // A successful read batch proves this connection accepts batch requests.
  // Kodi Piers dispatches the array in order and posts swaps to its FIFO queue.
  const batch = application?.version?.major === 22 && (noBatch.get(deviceURL(d.url)) || 0) <= Date.now();
  if (batch) {
    for (let start = 0; start < swaps.length; start += 100) {
      const calls = swaps.slice(start, start + 100).map((params, i) => (
        {jsonrpc: '2.0', id: i + 1, method: 'Playlist.Swap', params}
      ));
      const replies = await request(d, calls, 8000);
      // Never fall back or retry here: Kodi may have already applied these swaps.
      if (!Array.isArray(replies) || replies.length !== calls.length)
        throw Error('Kodi nepotvrdilo úpravu fronty. Přehrávání nebylo spuštěno.');
      const byId = new Map(replies.map((reply) => [reply?.id, reply]));
      for (const {id} of calls) {
        if (result('Playlist.Swap', byId.get(id)) !== 'OK')
          throw Error('Kodi nepotvrdilo úpravu fronty. Přehrávání nebylo spuštěno.');
      }
    }
  } else {
    for (const params of swaps) await call(d, 'Playlist.Swap', params);
  }

  const [actual, activePlayers] = await readBatch(d, [items, playersQuery]);
  if (activePlayers.length || idsFrom(actual).some((id, i) => id !== expected[i]))
    throw Error('Kodi nepotvrdilo pořadí ani po opravě. Přehrávání nebylo spuštěno.');
}

const QUEUE_PATH_LIMIT = 12000;

function base64url(data) {
  return btoa(String.fromCharCode(...data)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function queueRecords(queue) {
  return queue.map(({id,title,artist,len}) => [id,title,artist,len]);
}

function* queueBatches(queue, extended, index, compact, earlyWarm, ordered, baseOffset=0) {
  let offset = 0;
  const limit = extended ? 40 : 10;
  const encoder = compact ? new TextEncoder() : null;
  const records = compact ? queueRecords(queue) : queue;
  while (offset < queue.length) {
    let size = Math.min(limit, queue.length - offset);
    const path = (count) => {
      const batch = records.slice(offset, offset + count);
      const warm = extended && offset <= index && index < offset + count ? index : null;
      if (!compact) return queueDirectory(batch, offset+baseOffset, warm, ordered);
      const data = encoder.encode(JSON.stringify(batch));
      // No 9,001-byte buffer can fit after base64 encoding in a 12,000
      // character path. Bound the conversion itself during the size search.
      if (data.length > 9000) return null;
      const packed = base64url(data);
      // Use the first directory request for the selected track even if it
      // is added much later. Retain the normal warm hint in its own batch.
      const prime = earlyWarm && offset === 0 && warm === null ? queue[index].id : undefined;
      return queuePath(prime ? {packed, prime} : {packed}, offset+baseOffset, warm, ordered);
    };
    let directory = path(size);
    // The directory is a JSON-RPC parameter, not the HTTP request URI.
    // Still bound the encoded path for Kodi and its Python URL parser.
    if (extended && size > 1 && (!directory || directory.length > QUEUE_PATH_LIMIT)) {
      let low = 1, high = size - 1;
      directory = path(1);
      size = 1;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const candidate = path(mid);
        if (candidate && candidate.length <= QUEUE_PATH_LIMIT) {
          size = mid;
          directory = candidate;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
    }
    if (!directory) throw Error('Skladba přesahuje limit velikosti fronty Kodi.');
    yield directory;
    offset += size;
  }
}

async function deflatedQueue(queue, index, maxBatch, ordered, baseOffset=0) {
  const records = queueRecords(queue);
  const directories = [];
  let preferred = maxBatch;
  for (let offset = 0; offset < queue.length;) {
    let count = Math.min(preferred, queue.length - offset);
    for (;;) {
      const input = new Blob([JSON.stringify(records.slice(offset, offset + count))]);
      if (input.size > 400000) {
        if (count === 1) return null;
        count = Math.max(1, Math.min(count - 1, Math.floor(count * 395000 / input.size)));
        continue;
      }
      const stream = input.stream().pipeThrough(new CompressionStream('deflate'));
      const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      const warm = offset <= index && index < offset + count ? index : null;
      const prime = index >= 0 && offset === 0 && warm === null ? queue[index].id : undefined;
      if (bytes.length <= 9000) {
        const deflated = base64url(bytes);
        const directory = queuePath(prime ? {deflated, prime} : {deflated}, offset+baseOffset, warm, ordered);
        if (directory.length <= QUEUE_PATH_LIMIT) {
          directories.push(directory);
          offset += count;
          // Carry the observed density forward instead of repeatedly
          // compressing oversized slices of high-entropy metadata.
          preferred = Math.min(maxBatch, Math.max(count, Math.floor(count * 8800 / bytes.length)));
          break;
        }
      }
      if (count === 1) return null;
      // Shrink only this batch; leave room for the URL envelope without
      // compressing every possible boundary for unusual large metadata.
      count = Math.max(1, Math.min(count - 1, Math.floor(count * 8800 / bytes.length)));
    }
  }
  return directories;
}

// Kodi Piers accepts an array in Playlist.Add. Its HTTP JSON-RPC handler
// rejects bodies over 64 KiB; reserve space for the envelope and each JSON item.
// Query values are ASCII in either queue format.
const QUEUE_GROUP_LIMIT = 56 * 1024;
async function addQueue(d, directories, grouped) {
  let group = [], bytes = 0;
  const send = (item) => call(d, 'Playlist.Add', { playlistid: 0, item });
  async function flush() {
    if (grouped && group.length > 1) {
      try {
        await send(group);
        return;
      } catch (error) {
        // Only a schema rejection establishes that the array was not added.
        // A timeout or transport error may already have changed Kodi's queue.
        if (error.rpcCode !== -32602) throw error;
        grouped = false;
      }
    }
    for (const item of group) await send(item);
  }
  for (const directory of directories) {
    const item = { directory, media: 'music' };
    const size = JSON.stringify(item).length + 1;
    if (group.length && (!grouped || bytes + size > QUEUE_GROUP_LIMIT)) {
      await flush();
      group = [];
      bytes = 0;
    }
    group.push(item);
    bytes += size;
  }
  if (group.length) await flush();
}

async function stagedOpen(d, q, index, positionSource) {
  // A separate temporary item allows Kodi to start at the requested position
  // and still reopen the canonical queue item from the beginning later.
  const song = q[index];
  const alias = Array.from({length:500},(_,n)=>499-n).find(n=>n!==index && q[n]?.id!==song.id);
  if (!Number.isInteger(alias)) return null;
  const ticket=crypto.randomUUID().replaceAll('-','');
  const directory = queuePath(
    {packed:base64url(new TextEncoder().encode(JSON.stringify(queueRecords([song]))))},
    alias, alias, true) + '&handoffTicket=' + ticket;
  const segments = [[1,index],[0,index ? 1 : 0],[index+1,q.length]].filter(([a,b])=>a<b);
  const [preview,directories] = await Promise.all([
    call(d,'Files.GetDirectory',{directory,media:'music',properties:['file']},AbortSignal.timeout(1500)).catch(()=>null),
    Promise.all(segments.map(async ([a,b]) => {
      const tail=q.slice(a,b);
      return await deflatedQueue(tail,-1,500,true,a) ?? [...queueBatches(tail,true,-1,true,false,true,a)];
    })),
  ]);
  const previewPath=preview?.files?.length===1 ? preview.files[0].file : '';
  if(!previewPath || parseTrack({file:previewPath}).id!==song.id) return null;
  let temporary;
  const validEntry=(file,ordinal,mark='')=>{
    try {
      const actual=new URL(file), preview=new URL(previewPath);
      return actual.origin===preview.origin && !actual.username && !actual.password
        && actual.hash===mark && !actual.search && (actual.pathname.split('/')[2]===String(ordinal).padStart(5,'0'))
        && parseTrack({file}).id===song.id;
    } catch {return false;}
  };
  const validAlias=file=>validEntry(file,alias,'#tubeer-handoff='+ticket);
  if(!validAlias(previewPath)) return null;
  const resumeAt = positionSource ? await positionSource.read() : 0;
  if (!Number.isFinite(resumeAt) || resumeAt < 4 || resumeAt >= song.len-3) return null;
  // Refuse to overwrite playback started during the preflight.
  if ((await call(d,'Player.GetActivePlayers')).length) throw Error('Na Kodi mezitím začalo přehrávání. Přenos byl zastaven.');
  await call(d,'Player.Open',{item:{directory,media:'music'},
    options:{resume:globalTime(resumeAt),playername:'VideoPlayer',shuffled:false,repeat:'off'}});
  // Position zero of the staged queue is the opened occurrence. Its temporary
  // path must survive before swapping it back to the selected index.
  const latest = () => readPlayback(d,musicPlayerId,true);
  const matching = p => p?.playlistid===0 && p.track.id===song.id && p.playing &&
    p.shuffle===false && p.repeat==='off';
  const tentative = p => matching(p) && p.index===0;
  const list = async () => (await call(d,...queueItemsQuery)).items ?? [];
  const windowAt = async position => {
    const response=await call(d,queueItemsQuery[0],{...queueItemsQuery[1],
      limits:{start:position,end:position+1}});
    if(Number.isSafeInteger(response.limits?.total) && Array.isArray(response.items) &&
       response.items.length===1 && response.limits.start===position)
      return {size:response.limits.total,file:response.items[0].file};
    const rows=await list();
    return {size:rows.length,file:rows[position]?.file};
  };
  const deadline = performance.now()+16000;
  try {
    // Kodi publishes the claimed row and begins opening audio before it
    // reports a seekable position. Use this preparation time for the tail.
    while (performance.now()<deadline) {
      const p=await latest();
      if (tentative(p) && validAlias(p.file)) {
        const opened=await windowAt(0);
        if(opened.size!==1 || opened.file!==p.file) throw Error('Kodi nepotvrdilo připravenou položku.');
        temporary=p.file;
        break;
      }
      if (p?.playing && !validAlias(p.file)) throw Error('Kodi mezitím spustilo jinou skladbu.');
      await sleep(90);
    }
    if (!temporary) throw Error('Kodi nepotvrdilo připravenou položku.');
    if(positionSource) await positionSource.read();
    if(directories.length) await addQueue(d,directories.flat(),true);
    const assembled=await list();
    const assembledOrder=[song.id,...q.slice(1,index).map(s=>s.id),...(index?[q[0].id]:[]),...q.slice(index+1).map(s=>s.id)];
    if(assembled.length!==q.length || assembled[0]?.file!==temporary
       || assembled.some((r,n)=>parseTrack(r).id!==assembledOrder[n])) throw Error('Kodi nepotvrdilo pořadí fronty.');
    // Adding can overlap audio setup. Still wait for Kodi's reported
    // position before moving the staged row or accepting the transfer.
    let ready=false;
    while(performance.now()<deadline) {
      const p=await latest();
      if(!tentative(p) || p.file!==temporary) throw Error('Přehrávání v Kodi se mezitím změnilo.');
      if(p.canseek && p.position>=resumeAt-1 && p.position<resumeAt+4) {ready=true;break;}
      await sleep(75);
    }
    if(!ready) throw Error('Kodi nepotvrdilo spuštění ve zvolené skladbě a pozici.');
    if(index) {
      await call(d,'Playlist.Swap',{playlistid:0,position1:0,position2:index});
    }
    // Check before accepting the destination or stopping the source.
    if(positionSource) await positionSource.read();
    // Playlist.Swap is posted to Kodi's app thread; ACK is not completion.
    let finalBefore;
    const swapDeadline=performance.now()+1100;
    while(performance.now()<swapDeadline) {
      finalBefore=await latest();
      if(!matching(finalBefore) || finalBefore.file!==temporary
         || ![0,index].includes(finalBefore.index))
        throw Error('Přehrávání v Kodi se mezitím změnilo.');
      if(finalBefore.index===index) break;
      await sleep(30);
    }
    if(finalBefore?.index!==index)
      throw Error('Kodi nepotvrdilo vybranou položku fronty.');
    await call(d,'JSONRPC.NotifyAll',{sender:'tubeer.connect.handoff',message:'CommitMusicHandoff',
      data:{ticket,track:song.id,size:q.length,index,ordinal:alias}});
    let canonical;
    const bindDeadline=performance.now()+1600;
    while (performance.now()<bindDeadline) {
      const live=await latest();
      if(!matching(live) || live.index!==index ||
          (live.file!==temporary && !validEntry(live.file,index)))
        throw Error('Přehrávání v Kodi se mezitím změnilo.');
      const row=await windowAt(index);
      if(row.size!==q.length) throw Error('Fronta v Kodi se mezitím změnila.');
      if(validEntry(row.file,index)) {canonical=row.file;break;}
      if(row.file!==temporary) throw Error('Fronta v Kodi se mezitím změnila.');
      await sleep(30);
    }
    const atDestination = p => matching(p) && p.index===index && p.canseek &&
      p.position>=resumeAt-1 && p.position<resumeAt+4 && [canonical,temporary].includes(p.file);
    // Kodi can acknowledge the list and report the seek point while its
    // audio clock is still parked there. Keep the source playing during that
    // startup interval, even if the queue was prepared early.
    const playDeadline=performance.now()+2500;
    const advancedAt=Math.floor(resumeAt)+0.2;
    let moving;
    while(canonical && performance.now()<playDeadline) {
      const live=await latest();
      if(!atDestination(live)) throw Error('Přehrávání v Kodi se mezitím změnilo.');
      if(live.position>=advancedAt) {moving=live;break;}
      await sleep(35);
    }
    if(!moving) throw Error('Kodi nepotvrdilo pokračující přehrávání.');
    const restored=await list();
    const final=await latest();
    if(restored.length!==q.length || restored[index]?.file!==canonical ||
       restored.some((entry,n)=>parseTrack(entry).id!==q[n].id)
       || !atDestination(final) || final.position<moving.position)
      throw Error('Kodi nepotvrdilo dokončení předání.');
    return {...final,queue:q};
  } catch(error) {
    // Let a different user-selected track continue. Stop only the owned occurrence.
    const live=await latest().catch(()=>null);
    if(live?.playing && live.playlistid===0 && [0,index].includes(live.index) && validAlias(live.file)) {
      const row=await windowAt(live.index).catch(()=>null);
      if(row?.file===live.file)
        await call(d,'Player.Stop',{playerid:live.playerid}).catch(()=>{});
    }
    throw error;
  }
}

export async function start(d, tracks, index = 0, position = 0, fx = {}, paused = false, positionSource) {
  const q = songs(tracks).map(({id,title,artist,len}) => ({
    id, title: Array.from(title).slice(0, 300).join(''), artist: Array.from(artist).slice(0, 200).join(''), len,
  }));
  if (q.length !== tracks.length || !q.length || q.length > 500)
    throw Error('Connect podporuje 1–500 platných TUBEHAUS skladeb.');
  if (!Number.isInteger(index) || index < 0 || index >= q.length) throw Error('Neplatná pozice fronty.');
  const activeQuery = ['Player.GetActivePlayers'];
  const shuffleQuery = ['Player.GetProperties', {playerid: musicPlayerId, properties: ['shuffled']}];
  const shuffleState = async (reply) => {
    try {
      const properties = reply === undefined ? await call(d, ...shuffleQuery) : result(shuffleQuery[0], reply);
      return properties.shuffled === true;
    } catch (error) {
      if (error.rpcCode === KODI_FAILED_TO_EXECUTE) return null;
      throw error;
    }
  };
  const longQueue = q.length > 40;
  const checks = [addonQuery, activeQuery, shuffleQuery];
  // Keep the existing preflight and prewarm schedule for large transfers.
  if (!longQueue) checks.push(musicQueueSize);
  const preflight = await batchReplies(d, checks);
  const [check, players, shuffled] = await Promise.all([
    addonDetails(d, preflight?.[0]),
    preflight ? result(activeQuery[0], preflight[1]) : call(d, ...activeQuery),
    shuffleState(preflight?.[2]),
  ]);
  if (
    !check.enabled ||
    !check.addon ||
    check.addon.localeCompare('11.01.22', undefined, { numeric: true }) < 0
  )
    throw Error('Kodi potřebuje TUBE.ER 11.01.22 nebo novější.');
  if (players.some((x) => x.type !== 'audio'))
    throw Error('Kodi právě přehrává video nebo obrázky. Nejprve přehrávání ukonči.');
  const before = players.find((x) => x.type === 'audio');
  if (check.addon.localeCompare('11.02.55', undefined, {numeric:true}) >= 0
      && !paused && !before && shuffled !== true && !fx.shuffle && (!fx.repeat || fx.repeat === 'off')
      && positionSource && position >= 4 && q[index].len - position > 3) {
    const stage = await stagedOpen(d,q,index,positionSource);
    if(stage) return stage;
  }
  const extended = check.addon.localeCompare('11.01.49', undefined, { numeric: true }) >= 0;
  const compact = check.addon.localeCompare('11.01.67', undefined, { numeric: true }) >= 0;
  const earlyWarm = compact && check.addon.localeCompare('11.01.68', undefined, { numeric: true }) >= 0;
  const compress = typeof CompressionStream === 'function'
    && check.addon.localeCompare('11.01.77', undefined, { numeric: true }) >= 0;
  const maxBatch = check.addon.localeCompare('11.01.80', undefined, {numeric:true}) >= 0 ? 500 : 125;
  const ordered = check.addon.localeCompare('11.02.11', undefined, {numeric:true}) >= 0;
  const packed = !longQueue && compress ? [...queueBatches(q, extended, index, compact, earlyWarm, ordered)] : null;
  // A short queue with long or Unicode metadata can still need several
  // plugin directory runs. Compress only when that could save a run.
  const prepared = compress && (longQueue || packed.length > 1)
    ? deflatedQueue(q, index, maxBatch, ordered).catch(() => null) : null;
  if ((before || shuffled === true || longQueue) && canWarmTrack(check.addon)) {
    // Queue construction also keeps its warm hint if this read cannot run.
    warmTrack(d, q[index].id, AbortSignal.timeout(1500)).catch(() => {});
  }
  if (before) await call(d, 'Player.Stop', {playerid: before.playerid});
  // Kodi keeps shuffle on a stopped music playlist. Clear it before adding
  // and verifying the order, since Player.Open can reorder it again otherwise.
  const clearShuffle = () => call(d, 'Player.SetShuffle', {playerid: musicPlayerId, shuffle: false});
  if (shuffled === true) await clearShuffle();
  const queueSizeReply = preflight?.[3];
  // A missing or failed size read keeps the original replacement path.
  // Even after a confirmed empty queue, verify every added item before Open.
  const alreadyEmpty = !before && shuffled !== true && !queueSizeReply?.error
    && queueSizeReply?.result?.size === 0;
  if (!alreadyEmpty) await call(d, 'Playlist.Clear', { playlistid: 0 });
  const deflated = await prepared;
  const directories = deflated && (!packed || deflated.length < packed.length) ? deflated
    : packed || queueBatches(q, extended, index, compact, earlyWarm, ordered);
  await addQueue(d, directories, extended);
  let initialList;
  if (shuffled === null) {
    // After adding music, Kodi may be able to read shuffle again. The
    // verification can use the queue from that same read if nothing changes.
    const replies = await batchReplies(d, [shuffleQuery, queueItemsQuery]);
    const queuedShuffle = await shuffleState(replies?.[0]);
    if (queuedShuffle === null)
      throw Error('Kodi nepotvrdilo náhodné pořadí nové fronty. Přehrávání nebylo spuštěno.');
    if (queuedShuffle) await clearShuffle(); // Verify again after the mutation.
    else if (replies) initialList = result(queueItemsQuery[0], replies[1]);
  }
  await ensureQueueOrder(d, q, initialList);
  const opening = call(d, 'Player.Open', {
    item: { playlistid: 0, position: index },
    options: { shuffled: false, repeat: fx.repeat || 'off' },
  });
  if (positionSource?.needsRefresh()) positionSource.prepare?.();
  await opening;
  let p, hint = before?.playerid ?? musicPlayerId;
  let sought = !positionSource && position <= 0, sampledEarly = false;
  let pauseSet = false, shuffleSet = false, delay = 120, nextPoll = null;
  const matches = (v) => v?.playlistid === 0 && v.track.id === q[index].id
    && (v.index === index || shuffleSet);
  const stopIfStillPlaying = async () => {
    if (!matches(p)) return;
    const current = await playback(d, p.playerid).catch(() => null);
    if (matches(current) && current.playerid === p.playerid)
      await call(d, 'Player.Stop', {playerid:current.playerid}).catch(() => {});
  };
  const deadline = Date.now() + 23000;
  while (Date.now() < deadline) {
    // Once the source sample is old, refresh it alongside the first suitable
    // destination poll. The matching track still has to be confirmed below.
    const refresh = !sought && positionSource?.needsRefresh();
    if (refresh) positionSource.prepare?.();
    // Capture a settled source sample before starting the destination read.
    // Only that ordering allows this read to serve as the target recheck.
    const readyPosition = refresh ? positionSource.ready?.() : undefined;
    p = await playback(d, hint);
    if (p) hint = p.playerid;
    if (matches(p)) {
      if (!sought && positionSource?.needsRefresh() && (p.canseek || (!sampledEarly && position <= 3))) {
        try {
          const ready = readyPosition?.();
          if (ready !== undefined) {
            position = ready;
          } else {
            const [nextPosition, checked] = await Promise.all([
              positionSource.read(), playback(d, p.playerid),
            ]);
            if (!matches(checked) || checked.playerid !== p.playerid)
              throw Error('Na cílovém Kodi se během přenosu změnila skladba.');
            position = nextPosition;
            p = checked;
          }
          sampledEarly = true;
        } catch (error) {
          await stopIfStillPlaying();
          throw error;
        }
      }
      if (!sought && (p.canseek || position <= 3)) {
        sought = true;
        if (p.canseek && position > 0) {
          await call(d, 'Player.Seek', { playerid: p.playerid, value: { time: globalTime(position) } });
          continue;
        }
      }
      if (sought && paused && !pauseSet) {
        await call(d, 'Player.PlayPause', { playerid: p.playerid, play: false });
        pauseSet = true;
        continue;
      }
      if (sought && fx.shuffle && !shuffleSet) {
        await call(d, 'Player.SetShuffle', { playerid: p.playerid, shuffle: true });
        shuffleSet = true;
        continue;
      }
      if (sought && p.playing === !paused && (position <= 0 || Math.abs(p.position-position) <= 4))
        return shuffleSet ? state(d) : { ...p, queue: q };
    }
    if (nextPoll !== null) {
      // Keep the original polling window even if the extra read was slow.
      const remaining = nextPoll - performance.now();
      nextPoll = null;
      if (remaining > 0) await sleep(remaining);
    } else if (delay === 480) {
      // Check once in the middle of the first long wait for a warming player.
      nextPoll = performance.now() + delay;
      await sleep(delay / 2);
      delay = 500;
    } else {
      await sleep(delay);
      delay = Math.min(500, delay * 2);
    }
  }
  if (matches(p)) {
    const current = await playback(d, p.playerid).catch(() => null);
    if (matches(current) && current.playerid === p.playerid)
      await call(d, 'Player.Stop', {playerid:current.playerid}).catch(() => {});
  }
  throw Error('Kodi nepotvrdilo skladbu, pozici nebo stav přehrávání.');
}
async function jumpToTrack(d, index) {
  if (!Number.isInteger(index) || index < 0 || index >= 500) throw Error('Neplatný index');
  const playlist = playerid => ['Player.GetProperties', {playerid, properties:['playlistid']}];
  const replies = await batchReplies(d, [['Player.GetActivePlayers'], playlist(musicPlayerId)]);
  const p = replies ? result('Player.GetActivePlayers', replies[0]).find(x => x.type === 'audio') : await active(d);
  if (p) {
    const v = replies && p.playerid === musicPlayerId
      ? result('Player.GetProperties', replies[1]) : await call(d, ...playlist(p.playerid));
    if (v.playlistid === 0) return call(d, 'Player.GoTo', {playerid:p.playerid, to:index});
  }
  // Opening a different playlist still needs a fresh check for non-audio playback.
  const players = await call(d, 'Player.GetActivePlayers');
  if (players.some(x => x.type !== 'audio')) throw Error('Kodi přehrává jiné médium.');
  return call(d, 'Player.Open', {item:{playlistid:0, position:index}});
}

export async function control(d, action, m = {}) {
  if (action === 'volume')
    return call(d, 'Application.SetVolume', {
      volume: Math.round(Math.max(0, Math.min(1, Number(m.volume) || 0)) * 100),
    });
  if (action === 'jump') return jumpToTrack(d, Number(m.index));
  const p = await active(d);
  if (!p) throw Error('Kodi nemá aktivní hudební přehrávač.');
  const playerid = p.playerid;
  switch (action) {
    case 'toggle':
      return call(d, 'Player.PlayPause', { playerid, play: 'toggle' });
    case 'pause':
      return call(d, 'Player.PlayPause', { playerid, play: false });
    case 'next':
    case 'prev':
      return call(d, 'Player.GoTo', { playerid, to: action === 'next' ? 'next' : 'previous' });
    case 'seek':
      return call(d, 'Player.Seek', { playerid, value: { time: globalTime(m.position) } });
    case 'shuffle':
      return call(d, 'Player.SetShuffle', { playerid, shuffle: !!m.shuffle });
    case 'repeat':
      return call(d, 'Player.SetRepeat', { playerid, repeat: m.repeat });
    case 'stop':
      return call(d, 'Player.Stop', { playerid });
    default:
      throw Error('Neznámý Kodi příkaz');
  }
}
