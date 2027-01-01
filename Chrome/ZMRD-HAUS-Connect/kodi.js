import { validId, songs } from './common.js';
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
export function parseTrack(i) {
  let p, id;
  try {
    const u = new URL(i.file);
    if (u.protocol === 'plugin:' && u.hostname === 'plugin.video.tube_er') {
      p = u.searchParams;
      id = p.get('videoId');
    } else if (['http:', 'https:'].includes(u.protocol)) {
      id = u.pathname.match(/\/tubeer-audio\/\d{5}\/\d+\/[a-f0-9]{64}\/([A-Za-z0-9_-]{11})\.m4a$/)?.[1];
    }
  } catch {}
  const human = (v) =>
    typeof v === 'string' &&
    v &&
    v !== id &&
    v !== id + '.m4a' &&
    !v.startsWith('plugin://') &&
    !/^https?:\/\//.test(v)
      ? v
      : '';
  return {
    id: validId(id) ? id : '',
    title:
      human(i.title === id ? '' : i.title) ||
      human(p?.get('title')) ||
      human(i.label) ||
      (validId(id) ? id : 'Neznámá skladba'),
    artist: (Array.isArray(i.artist) ? i.artist.join(', ') : i.artist) || p?.get('artist') || '',
    len: Number(i.duration || p?.get('len')) || 0,
  };
}
export function queueDirectory(q, offset = 0) {
  return (
    PREFIX +
    '?' +
    new URLSearchParams({ action: 'connect_queue', offset: String(offset), tracks: JSON.stringify(q) })
  );
}
export async function call(d, method, params = {}) {
  const u = deviceURL(d.url);
  const origin = new URL(u);
  if (!(await chrome.permissions.contains({ origins: [origin.protocol+'//'+origin.hostname+'/*'] })))
    throw Error('V Chrome povol přístup k webu Kodi a znovu načti rozšíření.');
  const headers = { 'Content-Type': 'application/json' };
  if (d.user || d.password)
    headers.Authorization =
      'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(d.user + ':' + d.password)));
  const r = await fetch(u, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(['Playlist.Add','Player.Open'].includes(method) ? 20000 : 8000),
  });
  if (!r.ok) throw Error('Kodi HTTP ' + r.status);
  const j = await r.json();
  if (j.error || !Object.hasOwn(j, 'result'))
    throw Error('Kodi ' + method + ': ' + (j.error?.message || 'neplatná odpověď'));
  return j.result;
}
export async function probe(d) {
  await call(d, 'JSONRPC.Ping');
  const a = await call(d, 'Addons.GetAddonDetails', {
    addonid: 'plugin.video.tube_er',
    properties: ['version', 'enabled'],
  }).catch(() => null);
  return { addon: a?.addon?.version || '', enabled: !!a?.addon?.enabled };
}
async function active(d) {
  const a = await call(d, 'Player.GetActivePlayers');
  return a.find((x) => x.type === 'audio') || null;
}
export async function state(d) {
  const [p, app, list] = await Promise.all([
    active(d),
    call(d, 'Application.GetProperties', { properties: ['volume', 'muted'] }),
    call(d, 'Playlist.GetItems', {
      playlistid: 0,
      properties: ['file', 'title', 'artist', 'duration'],
      limits: { start: 0, end: 500 },
    }),
  ]);
  let queue = (list.items || []).map(parseTrack);
  let props = {},
    index = -1;
  if (p) {
    props = await call(d, 'Player.GetProperties', {
      playerid: p.playerid,
      properties: ['time', 'totaltime', 'speed', 'position', 'playlistid', 'shuffled', 'repeat', 'canseek'],
    });
    index = props.playlistid === 0 ? props.position : -1;
    if (index < 0 || !queue[index]) {
      const r = await call(d, 'Player.GetItem', {
        playerid: p.playerid,
        properties: ['file', 'title', 'artist', 'duration'],
      });
      queue = [parseTrack(r.item || {})];
      index = 0;
    }
  }
  return {
    queue,
    truncated: (list.limits?.total || 0) > 500,
    index,
    position: seconds(props.time),
    duration: seconds(props.totaltime) || queue[index]?.len || 0,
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
// Kodi can sort each plugin directory independently when adding it to playlist 0.
// Keep native metadata and signed URLs. Only swap positions after matching all IDs.
export async function ensureQueueOrder(d, queue) {
  const expected = queue.map((track) => track.id);
  async function readIds() {
    const list = await call(d, 'Playlist.GetItems', {
      playlistid: 0,
      properties: ['file'],
      limits: { start: 0, end: 500 },
    });
    const rows = list.items || [];
    if ((list.limits?.total ?? rows.length) !== expected.length || rows.length !== expected.length)
      throw Error('Počet skladeb v Kodi se liší od odeslané fronty. Přenos byl zastaven.');
    return rows.map((row) => parseTrack(row).id);
  }

  const ids = await readIds();
  const swaps = [];
  for (let i = 0; i < expected.length; i++) {
    if (ids[i] === expected[i]) continue;
    // Search only the unplaced suffix so repeat occurrences stay in the queue.
    const j = ids.indexOf(expected[i], i + 1);
    if (j < 0) throw Error('Kodi vrátilo jiné nebo nerozpoznané skladby. Přenos byl zastaven.');
    swaps.push([i, j]);
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  if (!swaps.length) return;
  if ((await call(d, 'Player.GetActivePlayers')).length)
    throw Error('Na Kodi mezitím začalo přehrávání. Pořadí nebylo změněno.');
  for (const [position1, position2] of swaps)
    await call(d, 'Playlist.Swap', { playlistid: 0, position1, position2 });

  const actual = await readIds();
  if (actual.some((id, i) => id !== expected[i]))
    throw Error('Kodi nepotvrdilo pořadí ani po opravě. Přehrávání nebylo spuštěno.');
}

export async function start(d, tracks, index = 0, position = 0, fx = {}, paused = false) {
  const q = songs(tracks);
  if (q.length !== tracks.length || !q.length || q.length > 500)
    throw Error('Connect podporuje 1–500 platných TUBEHAUS skladeb.');
  if (!Number.isInteger(index) || index < 0 || index >= q.length) throw Error('Neplatná pozice fronty.');
  const check = await probe(d);
  if (
    !check.enabled ||
    !check.addon ||
    check.addon.localeCompare('11.01.22', undefined, { numeric: true }) < 0
  )
    throw Error('Kodi potřebuje TUBE.ER 11.01.22 nebo novější.');
  const players = await call(d, 'Player.GetActivePlayers');
  if (players.some((x) => x.type !== 'audio'))
    throw Error('Kodi právě přehrává video nebo obrázky. Nejprve přehrávání ukonči.');
  if (players.some((x) => x.type === 'audio'))
    await call(d, 'Player.Stop', { playerid: players.find((x) => x.type === 'audio').playerid });
  await call(d, 'Playlist.Clear', { playlistid: 0 });
  for (let i = 0; i < q.length; i += 10)
    await call(d, 'Playlist.Add', {
      playlistid: 0,
      item: { directory: queueDirectory(q.slice(i, i + 10), i), media: 'music' },
    });
  await ensureQueueOrder(d, q);
  await call(d, 'Player.Open', {
    item: { playlistid: 0, position: index },
    options: { shuffled: false, repeat: fx.repeat || 'off' },
  });
  let p, sought = position <= 0, pauseSet = false, shuffleSet = false;
  const deadline = Date.now() + 23000;
  for (let i = 0; Date.now() < deadline; i++) {
    await sleep(i < 2 ? 300 : 1100);
    p = await state(d);
    if (
      p.playerid !== null &&
      p.playlistid === 0 &&
      p.index === index &&
      p.queue[p.index]?.id === q[index].id
    ) {
      if (!sought) {
        if (!p.canseek && position > 3) continue;
        if (p.canseek)
          await call(d, 'Player.Seek', { playerid: p.playerid, value: { time: globalTime(position) } });
        sought = true;
        continue;
      }
      if (paused && !pauseSet) {
        await call(d, 'Player.PlayPause', { playerid: p.playerid, play: false });
        pauseSet = true;
        continue;
      }
      if (fx.shuffle && !shuffleSet) {
        await call(d, 'Player.SetShuffle', { playerid: p.playerid, shuffle: true });
        shuffleSet = true;
        continue;
      }
      if (p.playing === !paused && (position <= 0 || Math.abs(p.position-position) <= 4))
        return p;
    }
  }
  if (p?.playlistid === 0 && p.index === index && p.queue[index]?.id === q[index].id)
    await call(d, 'Player.Stop', {playerid:p.playerid}).catch(()=>{});
  throw Error('Kodi nepotvrdilo skladbu, pozici nebo stav přehrávání.');
}
export async function control(d, action, m = {}) {
  const p = await active(d);
  if (action === 'volume')
    return call(d, 'Application.SetVolume', {
      volume: Math.round(Math.max(0, Math.min(1, Number(m.volume) || 0)) * 100),
    });
  if (action === 'jump') {
    const n = Number(m.index);
    if (!Number.isInteger(n) || n < 0 || n >= 500) throw Error('Neplatný index');
    if (p) {
      const v = await call(d, 'Player.GetProperties', { playerid: p.playerid, properties: ['playlistid'] });
      if (v.playlistid === 0) return call(d, 'Player.GoTo', { playerid: p.playerid, to: n });
    }
    const players = await call(d, 'Player.GetActivePlayers');
    if (players.some((x) => x.type !== 'audio')) throw Error('Kodi přehrává jiné médium.');
    return call(d, 'Player.Open', { item: { playlistid: 0, position: n } });
  }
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
