import { deviceURL } from './kodi.js';
import { BANDS, PRESETS, settings, artworkURL, thumbnailURL } from './common.js';
import { receiverPort } from './chrome-receiver.js';
import { deviceEntries, parseDevice } from './connect-devices.js';
const $ = (id) => document.getElementById(id);
const version = chrome.runtime.getManifest?.().version;
if (version) $('extensionVersion').textContent = ' · ' + version;
let state = null,
  fx = settings(),
  tracks = [],
  currentUser = '',
  queueSignature = '',
  queueToken = '',
  busy = 0,
  viewRevision = 0,
  refreshing = false,
  uiError = false,
  addingAccount = false,
  accountInitialized = false,
  accountPending = false,
  listGeneration = {search: 0, library: 0, tracks: 0},
  trackRevision = 0,
  hydrateTask = null,
  librarySignature = '',
  playlistView = null,
  trackVerification = '';
const playlistSnapshots = new Map();
const songViews = new WeakMap();
const playlistPreviewTtl = 60000;
const playlistPreviewLimit = 6;
const playlistPreviewTextLimit = 160000;
const failedArtwork = new Map();
// The cover is 68 CSS pixels in both views. Keep detail on dense displays.
const panelArtEdge = 224;
const artworkPreviewDelay = 150;
let displayedArt = '', videoThumbnail = '', albumArtwork = [], imageGeneration = 0;
let loadingAlbum = false, previewTimer = null, artworkPreview = null;
let receiverChoices = [];

function clearArtworkPreview() {
  clearTimeout(previewTimer);
  previewTimer = null;
  if (!artworkPreview) return;
  artworkPreview.image.removeAttribute('src');
  artworkPreview.image.remove();
  artworkPreview = null;
}

function prepareArtworkPreview() {
  if (!loadingAlbum || !videoThumbnail || artworkPreview || previewTimer !== null) return;
  const url = videoThumbnail;
  previewTimer = setTimeout(() => {
    previewTimer = null;
    if (!loadingAlbum || videoThumbnail !== url) return;
    const image = new Image();
    image.alt = '';
    image.hidden = true;
    image.crossOrigin = 'anonymous';
    const preview = artworkPreview = {url, image, failed:false};
    $('art').after(image);
    image.src = url;
    image.decode().then(() => {
      if (artworkPreview === preview) image.hidden = false;
    }, () => {
      if (artworkPreview !== preview) return;
      preview.failed = true;
      image.remove();
    });
  }, artworkPreviewDelay);
}

function showArtwork() {
  const now = Date.now();
  displayArtwork(albumArtwork.find(url => url && (failedArtwork.get(url) || 0) <= now) || videoThumbnail);
}

function displayArtwork(url) {
  if (url === displayedArt) return;
  displayedArt = url;
  const generation = ++imageGeneration;
  loadingAlbum = !!url && url !== videoThumbnail;
  let image = $('art');
  // Promote the same request when all album variants fail, even if its
  // thumbnail is still decoding. Do not assign the URL to a second image.
  if (!loadingAlbum && url && artworkPreview?.url === url && !artworkPreview.failed) {
    const fallback = artworkPreview.image;
    artworkPreview = null;
    fallback.id = image.id;
    image.replaceWith(fallback);
    image = fallback;
  } else {
    image.hidden = true;
    if (url) {
      image.crossOrigin = 'anonymous';
      image.src = url;
    } else image.removeAttribute('src');
  }
  if (loadingAlbum) prepareArtworkPreview();
  else clearArtworkPreview();
  if (!url) {
    return;
  }
  image.decode().then(() => {
    if (generation !== imageGeneration) return;
    loadingAlbum = false;
    clearArtworkPreview();
    image.hidden = false;
  }, () => {
    if (generation !== imageGeneration || url === videoThumbnail) return;
    if (failedArtwork.size >= 32) failedArtwork.delete(failedArtwork.keys().next().value);
    failedArtwork.set(url, Date.now() + 60000);
    showArtwork();
  });
}

function renderArtwork(track) {
  const thumbnail = thumbnailURL(track);
  if (thumbnail !== videoThumbnail) {
    clearArtworkPreview();
    videoThumbnail = thumbnail;
  }
  albumArtwork = [artworkURL(track, panelArtEdge), artworkURL(track)];
  showArtwork();
  prepareArtworkPreview();
}
const status = (v, err = false) => {
  $('status').textContent = v;
  $('status').parentElement.classList.toggle('error', err);
};
async function rpc(action, p = {}) {
  const r = await chrome.runtime.sendMessage({ target: 'worker', action, ...p });
  if (!r?.ok) throw Error(r?.error || 'Rozšíření neodpovídá.');
  return r.value;
}
async function run(fn) {
  viewRevision++;
  busy++;
  uiError = false;
  try {
    await fn();
  } catch (e) {
    uiError = true;
    status(e.message, true);
  } finally {
    busy--;
    if (!busy && accountPending) refresh();
  }
}
const time = (t) => {
  t = Math.max(0, Math.floor(t || 0));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
};
function makeRow(title, artist, fn, current = false) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'item' + (current ? ' current' : '');
  const div = document.createElement('span');
  div.className = 'itemtxt';
  const strong = document.createElement('b'),
    small = document.createElement('small');
  strong.textContent = title;
  small.textContent = artist || '';
  div.append(strong, small);
  b.append(div);
  b.onclick = fn;
  return b;
}
function songTitle(s) {
  return s.title === s.id ? 'Načítám / neznámý název · ' + s.id : s.title;
}
const lacksTrackTitle = song => !song.title || song.title === song.id;
const trackDetails = ['title', 'artist', 'len', 'art'];
function fillTrackDetails(song, source) {
  const result = {...song};
  for (const key of trackDetails) {
    if ((key === 'title' ? lacksTrackTitle(song) : !song[key]) && source[key]) result[key] = source[key];
  }
  return result;
}
function reusePlaylistDetails(list) {
  const missing = new Set(list.filter(lacksTrackTitle).map(song => song.id));
  if (!missing.size) return list.slice();
  const known = new Map();
  for (const song of list) {
    if (!missing.has(song.id) || lacksTrackTitle(song)) continue;
    if (!known.has(song.id)) known.set(song.id, song);
    else {
      const previous = known.get(song.id);
      if (previous && trackDetails.some(key => previous[key] !== song[key])) known.set(song.id, null);
    }
  }
  return list.map(song => {
    const source = known.get(song.id);
    return source && lacksTrackTitle(song) ? fillTrackDetails(song, source) : song;
  });
}
function updateSongRow(row, song) {
  const title = row.firstElementChild.firstElementChild, artist = title.nextElementSibling;
  const label = songTitle(song), credit = song.artist || '';
  if (title.textContent !== label) title.textContent = label;
  if (artist.textContent !== credit) artist.textContent = credit;
}
function highlightSong(el, index) {
  const view = songViews.get(el);
  if (!view || view.index === index) return;
  el.children[view.index]?.classList.remove('current');
  el.children[index]?.classList.add('current');
  view.index = index;
}
// Retain the largest group whose relative order is already correct.
function stableSongSlots(positions) {
  const tails = [], before = [];
  positions.forEach((position, i) => {
    if (position < 0) return;
    let lo = 0, hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (positions[tails[mid]] < position) lo = mid + 1;
      else hi = mid;
    }
    before[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const stable = new Set();
  for (let i = tails.at(-1); i !== undefined; i = before[i]) stable.add(i);
  return stable;
}
function reconcileSongRows(el, previous, view, list) {
  const rows = Array.from(el.children);
  const occurrences = new Map();
  for (const [i, id] of previous.ids.entries()) {
    if (!occurrences.has(id)) occurrences.set(id, {indices:[], used:0});
    occurrences.get(id).indices.push(i);
  }
  const positions = view.ids.map(id => {
    const group = occurrences.get(id);
    return group?.indices[group.used++] ?? -1;
  });
  const next = positions.map((position, i) => {
    const row = rows[position] || makeRow('', '');
    updateSongRow(row, list[i]);
    row.classList.toggle('current', i === view.index);
    row.onclick = () => run(() => view.activate(i));
    return row;
  });
  const kept = new Set(next), stable = stableSongSlots(positions);
  const focused = document.activeElement;
  for (const row of rows) if (!kept.has(row)) row.remove();
  for (let i = next.length - 1; i >= 0; i--) {
    if (stable.has(i)) continue;
    const row = next[i], reference = next[i + 1] || null;
    if (row.parentNode === el && row.nextSibling === reference) continue;
    if (row.parentNode === el && typeof el.moveBefore === 'function') el.moveBefore(row, reference);
    else el.insertBefore(row, reference);
  }
  if (kept.has(focused) && document.activeElement !== focused) focused.focus({preventScroll:true});
}
function showSongs(el, list, activate, index = -1) {
  const previous = songViews.get(el);
  // Compare positions rather than unique IDs: repeat occurrences must keep
  // their own row, metadata and absolute playback index.
  if (previous?.ids.length === list.length && el.children.length === list.length
      && previous.ids.every((id, i) => id === list[i].id)) {
    previous.activate = activate;
    for (let i = 0; i < list.length; i++) updateSongRow(el.children[i], list[i]);
    highlightSong(el, index);
    return;
  }
  const view = {ids:list.map(song => song.id), activate, index};
  if (previous && previous.ids.length === el.children.length) reconcileSongRows(el, previous, view, list);
  else el.replaceChildren(...list.map((song, i) => makeRow(
    songTitle(song), song.artist, () => run(() => view.activate(i)), i === index,
  )));
  songViews.set(el, view);
}
function clearSongs(el) {
  songViews.delete(el);
  el.replaceChildren();
}
function clearQueue() {
  clearSongs($('queue'));
  queueSignature = '';
  queueToken = '';
}
function renderQueue(p, q) {
  if (!$('queueBox').open) return;
  const token = p.queueToken || '';
  if (Array.isArray(p.queue) || !p.track && p.queueSize === undefined) {
    if (!token || token !== queueToken) {
      const signature = JSON.stringify(q);
      if (signature !== queueSignature) {
        showSongs($('queue'), q, i => transport('jump', {index:i}), p.index);
        queueSignature = signature;
      }
      queueToken = token;
    }
  } else if (!token || token !== queueToken) return;

  highlightSong($('queue'), p.index);
}
function renderFx() {
  for (const k of ['eq', 'night', 'norm', 'pitch']) $(k).checked = !!fx[k];
  for (const k of ['width', 'balance', 'fade', 'speed']) {
    if (document.activeElement !== $(k)) $(k).value = String(fx[k]);
  }
  if (document.activeElement !== $('volume')) $('volume').value = Math.round(fx.volume * 100);
  $('volumeOut').textContent = Math.round(fx.volume * 100) + '%';
  $('widthOut').textContent = fx.width + '%';
  $('balanceOut').textContent = fx.balance;
  $('preset').value = fx.preset;
  $('shuffle').classList.toggle('on', fx.shuffle);
  $('repeat').classList.toggle('on', fx.repeat !== 'off');
  $('repeat').textContent = fx.repeat === 'one' ? '↻¹' : '↻';
  const values = fx.eq ? fx.gains : Array(10).fill(0);
  $('line').setAttribute('points', values.map((v, i) => `${i * 32 + 6},${33 - v * 2.3}`).join(' '));
  for (let i = 0; i < 10; i++) {
    let el = $('band' + i);
    if (document.activeElement !== el) el.value = fx.gains[i];
    $('gain' + i).textContent = (fx.gains[i] > 0 ? '+' : '') + fx.gains[i];
  }
}
function clearLists() {
  for (const key of Object.keys(listGeneration)) listGeneration[key]++;
  trackRevision++;
  hydrateTask = null;
  librarySignature = '';
  playlistView = null;
  playlistSnapshots.clear();
  setTrackVerification('');
  $('quickStart').checked = false;
  tracks = [];
  for (const k of ['tracks', 'results']) clearSongs($(k));
  $('results').removeAttribute('aria-busy');
  $('playlists').replaceChildren();
  clearQueue();
  $('tracksHeader').hidden = true;
  $('playAll').disabled = true;
  $('like').disabled = true;
  failedArtwork.clear();
  renderArtwork(null);
}
function render(v, confirmedAccount = false) {
  if (!v || (accountPending && !confirmedAccount)) return;
  const resetAccount = accountPending || !accountInitialized || currentUser !== v.active;
  accountPending = false;
  if (state && state.target !== v.target) clearQueue();
  state = v;
  if (resetAccount) {
    resetAndroid();
    accountInitialized = true;
    addingAccount = false;
    clearLists();
    currentUser = v.active;
    $('accountBox').open = !v.active;
  } else renderDevices(v);
  renderAccountForm(v);
  showQuickStart();
  $('content').hidden = !v.active;
  const sig = JSON.stringify(v.accounts);
  if ($('accounts').dataset.sig !== sig) {
    $('accounts').dataset.sig = sig;
    $('accounts').replaceChildren(
      new Option('Vyber účet', ''),
      ...v.accounts.map((a) => new Option(a.user + (a.guest ? ' · HOST' : ''), a.user)),
    );
  }
  $('accounts').value = v.active;
  $('accountLabel').textContent = v.active || 'Nepřihlášen';
  $('remove').disabled = !v.active;
  fx = settings(v.fx);
  renderFx();
  const p = v.player || {},
    q = p.queue || [],
    s = p.track || q[p.index] || null,
    count = p.queueSize ?? q.length;
  $('title').textContent = s?.title || 'Vyber skladbu';
  $('artist').textContent = s?.artist || '';
  $('play').textContent = p.playing ? 'Ⅱ' : '▶';
  $('time').textContent = time(p.position);
  $('duration').textContent = time(p.duration);
  if (document.activeElement !== $('seek'))
    $('seek').value = p.duration ? (100 * p.position) / p.duration : 0;
  $('seek').disabled = !p.duration;
  $('like').disabled = !s?.id;
  $('queueCount').textContent = count ? `${p.index + 1} / ${count}` : '';
  renderQueue(p, q);
  renderArtwork(v.active ? s : null);
  if (!busy && !uiError)
    status(
      p.error || (v.active ? 'Připojeno · ' + v.active + (v.target ? ' · KODI' : '') : 'Přidej účet'),
      !!p.error,
    );
}
async function readPanelOverview(queueOpen) {
  const known = queueOpen ? queueToken : '';
  const view = await rpc('overview', {summary: !queueOpen, ...(known && {queueToken:known})});
  // A close/reopen or an account reset may have removed these rows while
  // the matching poll was in flight. Recover one full snapshot immediately.
  if (known && $('queueBox').open && view?.player?.queueToken === known
      && known !== queueToken && !Array.isArray(view.player.queue))
    return rpc('overview', {summary:false});
  return view;
}
async function refresh() {
  if (refreshing || busy) return;
  refreshing = true;
  const queueOpen = $('queueBox').open;
  const revision = viewRevision;
  try {
    const value = await readPanelOverview(queueOpen);
    if (revision === viewRevision && !busy) render(value, true);
  } catch (e) {
    if (revision === viewRevision && !busy) status(e.message, true);
  } finally {
    refreshing = false;
    if (!busy && accountPending && revision !== viewRevision) refresh();
    else if (!queueOpen && $('queueBox').open && !document.hidden) refresh();
  }
}
async function refreshAfterControl(revision) {
  if (revision !== viewRevision) return;
  const value = await readPanelOverview($('queueBox').open);
  if (revision === viewRevision) render(value);
}
async function transport(action, p = {}) {
  const revision = viewRevision;
  await rpc(action, p);
  await refreshAfterControl(revision);
}
async function setFx(patch) {
  const revision = viewRevision;
  const result = await rpc('fx', {patch});
  if (revision !== viewRevision) return;
  if (result.overview) {
    await refreshAfterControl(revision);
  } else {
    fx = result;
    renderFx();
  }
}
async function playList(songs, index = 0) {
  if (songs === tracks && trackVerification) return;
  const target = state?.target;
  if (target && songs === tracks && hydrateTask && !$('quickStart').checked) {
    const generation = trackRevision;
    status('Doplňuji názvy skladeb před odesláním do Kodi…');
    rpc('prepareKodiPlaylistTrack', {id:songs[index]?.id, device:target, user:currentUser}).catch(() => {});
    if (await hydrateTask === false) return;
    if (generation !== trackRevision || state?.target !== target)
      throw Error('Playlist, účet nebo zařízení se změnilo.');
    songs = tracks;
  }
  await transport('playList', { songs, index });
}
function renderAccountForm(v) {
  const hasAccounts = !!v.accounts?.length,
    visible = !hasAccounts || addingAccount;
  $('login').hidden = !visible;
  $('loginHint').hidden = !visible;
  $('addAccount').hidden = !hasAccounts;
  $('addAccount').textContent = addingAccount ? 'Zrušit přidání účtu' : '+ Přidat další účet';
}
$('addAccount').onclick = () => {
  addingAccount = !addingAccount;
  if (!addingAccount) {
    $('password').value = '';
    $('user').value = '';
  }
  renderAccountForm(state);
  if (addingAccount) $('user').focus();
};
$('login').onsubmit = (e) => {
  e.preventDefault();
  const password = $('password').value;
  $('password').value = '';
  run(async () => {
    status('Přihlašuji…');
    render(await rpc('login', { user: $('user').value.trim(), password, remember: $('remember').checked }));
    addingAccount = false;
    $('user').value = '';
    renderAccountForm(state);
    $('accountBox').open = false;
  });
};
$('accounts').onchange = () => {
  const user = $('accounts').value;
  if (user)
    run(async () => {
      status('Přepínám účet…');
      render(await rpc('switch', { user }));
    });
};
$('remove').onclick = () =>
  run(async () => {
    if (currentUser && confirm('Odebrat ' + currentUser + ' z rozšíření?'))
      render(await rpc('remove', { user: currentUser }));
  });
$('side').onclick = () =>
  run(async () => {
    const w = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId: w.id });
  });
if (!document.body.classList.contains('popup')) $('side').hidden = true;
// Browse without suppressing player updates. Each list accepts only its newest request.
async function loadCatalog(key, action, params, display, unavailable, preview) {
  const generation = ++listGeneration[key];
  let settled = false;
  uiError = false;
  if (preview) {
    rpc('catalogPreview', {kind:action, ...params}).then(snapshot => {
      if (!settled && snapshot?.expires > Date.now() && generation === listGeneration[key]) preview(snapshot);
    }).catch(() => {}); // Preview is optional; the current request still runs.
  }
  try {
    const value = await rpc(action, params);
    settled = true;
    if (generation !== listGeneration[key]) return;
    if (value !== null) display(value);
    else unavailable?.();
  } catch (error) {
    settled = true;
    if (generation === listGeneration[key]) {
      unavailable?.();
      uiError = true;
      status(error.message, true);
    }
  }
}
$('searchForm').onsubmit = (e) => {
  e.preventDefault();
  const results = $('results');
  clearSongs(results);
  results.setAttribute('aria-busy', 'true');
  return loadCatalog('search', 'search', {q: $('query').value.trim()}, list => {
    showSongs(results, list, i => playList(list, i));
    for (const row of results.children) row.disabled = false;
    results.removeAttribute('aria-busy');
    if (!list.length) status('Nic nenalezeno.');
  }, () => {
    clearSongs(results);
    results.removeAttribute('aria-busy');
  }, snapshot => {
    showSongs(results, snapshot.data, () => {});
    for (const row of results.children) row.disabled = true;
  });
};
function displayLibrary(playlists) {
  const signature = JSON.stringify(playlists);
  if (signature === librarySignature) return;
  $('playlists').replaceChildren(
    ...playlists.map((v) =>
      makeRow(v.title, v.count === null ? '' : String(v.count) + ' skladeb', () => openPlaylist(v)),
    ),
  );
  librarySignature = signature;
}
$('library').onclick = () =>
  loadCatalog('library', 'library', {}, playlists => {
    displayLibrary(playlists);
    if (!playlists.length) status('Žádné playlisty.');
  }, undefined, snapshot => displayLibrary(snapshot.data));
function setTrackVerification(phase) {
  trackVerification = phase;
  const list = $('tracks'), button = $('playAll');
  if (phase) {
    list.setAttribute('aria-disabled', 'true');
    button.setAttribute('aria-disabled', 'true');
  } else {
    list.removeAttribute('aria-disabled');
    button.removeAttribute('aria-disabled');
  }
  if (phase === 'pending') list.setAttribute('aria-busy', 'true');
  else list.removeAttribute('aria-busy');
  button.textContent = phase === 'pending' ? 'Ověřuji…' : phase ? 'Nenačteno' : '▶ Vše';
}
function displayPlaylist(id, snapshot) {
  const details = snapshot.details?.expires > Date.now() ? snapshot.details : null;
  if (playlistView?.id === id && playlistView.signature === snapshot.signature && playlistView.details === details) return;
  // Keep the server response intact for comparison with the next verified list.
  tracks = reusePlaylistDetails(details?.songs || snapshot.songs);
  showTracks(snapshot.title);
  playlistView = {id, signature:snapshot.signature, details};
}
function rememberPlaylist(id, snapshot) {
  if (snapshot.songs.length <= 500 && snapshot.signature.length <= playlistPreviewTextLimit) {
    playlistSnapshots.delete(id);
    playlistSnapshots.set(id, snapshot);
    if (playlistSnapshots.size > playlistPreviewLimit)
      playlistSnapshots.delete(playlistSnapshots.keys().next().value);
  } else playlistSnapshots.delete(id);
}
function playlistSnapshot(data, fallbackTitle, expires) {
  const title = data.title || fallbackTitle;
  return {title, songs:data.songs, signature:JSON.stringify([title, data.songs]), expires};
}
function openPlaylist(v) {
  trackRevision++;
  hydrateTask = null;
  showQuickStart();
  const cached = playlistSnapshots.get(v.id);
  const localPreview = cached?.expires > Date.now();
  if (localPreview) displayPlaylist(v.id, cached);
  else {
    tracks = [];
    showTracks(v.title);
  }
  setTrackVerification('pending');
  return loadCatalog('tracks', 'playlist', {id:v.id}, data => {
    const now = Date.now();
    const snapshot = playlistSnapshot(data, v.title, now + playlistPreviewTtl);
    const previous = playlistSnapshots.get(v.id);
    if (previous?.signature === snapshot.signature && previous.details?.expires > now)
      snapshot.details = previous.details;
    rememberPlaylist(v.id, snapshot);
    displayPlaylist(v.id, snapshot);
    setTrackVerification('');
    startHydration(() => {
      // Refreshing the same list must not extend the lifetime of existing titles.
      const expires = snapshot.details?.expires ?? snapshot.expires;
      if (playlistSnapshots.get(v.id) === snapshot && expires > Date.now()
          && JSON.stringify(tracks).length <= playlistPreviewTextLimit)
        snapshot.details = {songs:tracks.slice(), expires};
    });
  }, () => setTrackVerification('unavailable'), localPreview ? undefined : shared => {
    const snapshot = playlistSnapshot(shared.data, v.title, shared.expires);
    rememberPlaylist(v.id, snapshot);
    displayPlaylist(v.id, snapshot);
    setTrackVerification('pending');
  });
}
function showQuickStart() {
  $('quickStartOption').hidden = !state?.target || !hydrateTask;
}
function startHydration(remember) {
  const generation = trackRevision, user = currentUser;
  const positions = new Map();
  tracks.forEach((song, index) => {
    if (!lacksTrackTitle(song)) return;
    if (!positions.has(song.id)) positions.set(song.id, []);
    positions.get(song.id).push(index);
  });
  const wanted = [...positions.keys()];
  const current = () => generation === trackRevision && user === currentUser;

  async function hydrate() {
    let next = 0, stopped = false, enriched = false, finish;
    const early = new Promise(resolve => { finish = resolve; });
    function stop(result) {
      stopped = true;
      finish(result);
    }
    async function lane() {
      while (!stopped && current() && next < wanted.length) {
        const offset = next;
        next += 6;
        try {
          const data = await rpc('metadata', { ids: wanted.slice(offset, offset + 6) });
          if (stopped) return;
          if (!current() || data === null) return stop(false);
          const rows = $('tracks').children;
          for (const metadata of data) {
            for (const position of positions.get(metadata.id) || []) {
              const updated = tracks[position] = fillTrackDetails(tracks[position], metadata);
              updateSongRow(rows[position], updated);
              enriched = true;
            }
          }
        } catch (e) {
          if (stopped) return;
          if (!current()) return stop(false);
          status('Některá metadata se nepodařilo načíst.', true);
          return stop();
        }
      }
    }
    // Overlap batches, not provider limits: the worker still owns two HTTP slots.
    const complete = Promise.all([lane(), lane()]).then(() => {
      if (!current()) return false;
      if (!stopped && enriched) remember?.();
    });
    return Promise.race([complete, early]);
  }

  const task = hydrateTask = wanted.length ? hydrate() : null;
  showQuickStart();
  task?.then(() => {
    if (hydrateTask === task) {
      hydrateTask = null;
      showQuickStart();
    }
  });
}
function showTracks(title) {
  trackRevision++;
  playlistView = null;
  setTrackVerification('');
  $('tracksHeader').hidden = false;
  $('playlistTitle').textContent = title;
  showSongs($('tracks'), tracks, (i) => playList(tracks, i));
  $('playAll').disabled = !tracks.length;
}
for (const key of ['likes', 'recent', 'quick']) {
  $(key).onclick = () =>
    loadCatalog('tracks', key, {}, list => {
      tracks = list;
      showTracks($(key).textContent);
      startHydration();
      if (!tracks.length)
        status(key === 'quick' ? 'Nejprve přehraj skladbu na TubeHaus.' : 'Seznam je prázdný.');
    });
}
$('playAll').onclick = () => run(() => playList(tracks));
$('like').onclick = () =>
  run(async () => {
    const s = state?.player?.track || state?.player?.queue?.[state.player.index];
    if (s?.id) {
      await rpc('like', { song: s });
      status('Přidáno do oblíbených.');
    }
  });
for (const el of document.querySelectorAll('[data-transport]'))
  el.onclick = () => run(() => transport(el.dataset.transport));
$('stop').onclick = () => run(() => transport('stop'));
$('seek').onchange = () =>
  run(() => transport('seek', { position: ((state?.player?.duration || 0) * $('seek').value) / 100 }));
$('shuffle').onclick = () => run(() => setFx({ shuffle: !fx.shuffle }));
$('repeat').onclick = () => run(() => setFx({ repeat: { off: 'all', all: 'one', one: 'off' }[fx.repeat] }));
for (const k of ['eq', 'night', 'norm', 'pitch'])
  $(k).onchange = () => run(() => setFx({ [k]: $(k).checked }));
for (const k of ['width', 'balance', 'fade', 'speed', 'volume'])
  $(k).onchange = () => run(() => setFx({ [k]: Number($(k).value) / (k === 'volume' ? 100 : 1) }));
$('preset').replaceChildren(
  ...Object.keys(PRESETS).map((k) => new Option(k, k)),
  new Option('custom', 'custom'),
);
$('preset').onchange = () =>
  run(() => {
    let k = $('preset').value;
    if (PRESETS[k]) return setFx({ preset: k, gains: PRESETS[k], eq: true });
  });
$('reset').onclick = () => run(() => setFx({ preset: 'flat', gains: PRESETS.flat, eq: false }));
for (let i = 0; i < BANDS.length; i++) {
  const div = document.createElement('label');
  div.className = 'band';
  const o = document.createElement('output');
  o.id = 'gain' + i;
  const r = document.createElement('input');
  r.type = 'range';
  r.min = -12;
  r.max = 12;
  r.step = 1;
  r.id = 'band' + i;
  r.setAttribute('aria-label', BANDS[i] + ' Hz');
  r.oninput = () => {
    o.textContent = r.value;
  };
  r.onchange = () =>
    run(() => {
      let gains = fx.gains.slice();
      gains[i] = Number(r.value);
      return setFx({ gains, preset: 'custom', eq: true });
    });
  div.append(o, r, document.createTextNode(BANDS[i] >= 1000 ? BANDS[i] / 1000 + 'k' : BANDS[i]));
  $('bands').append(div);
}
const sectionIds = ['queueBox', 'searchBox', 'libraryBox', 'eqBox', 'effectsBox', 'connectBox'];
chrome.storage.local.get('sectionsV2').then(({ sectionsV2: s }) => {
  for (const id of sectionIds) {
    if (s && typeof s[id] === 'boolean') $(id).open = s[id];
    $(id).addEventListener('toggle', () =>
      chrome.storage.local.set({ sectionsV2: Object.fromEntries(sectionIds.map((x) => [x, $(x).open])) }),
    );
  }
});
$('queueBox').addEventListener('toggle', () => {
  if ($('queueBox').open) {
    if (!document.hidden) refresh();
  } else {
    // Do not leave actionable rows from a prior snapshot when it reopens.
    clearQueue();
  }
});
chrome.storage.onChanged?.addListener((changes, namespace) => {
  if (namespace === 'session' && (changes.active || changes.epoch)) {
    viewRevision++;
    accountPending = true;
    $('content').hidden = true;
    resetAndroid();
    clearLists();
    showQuickStart();
    refresh();
  }
});
refresh();
setInterval(() => {
  if (!document.hidden) {
    refresh();
    refreshAndroid();
    maybeScanAndroid();
  }
}, 2000);

function renderDevices(v) {
  if ($('receiveMusic')) {
    $('receiveMusic').disabled = !v.active || !!v.target || !chrome.runtime.connect;
    if ($('receiveMusic').disabled) closeReceiver();
  }
  const select = $('devices');
  const entries = deviceEntries(v.localName, v.devices, receiverChoices);
  const sig = JSON.stringify(entries);
  if (select.dataset.sig !== sig) {
    const last = select.value;
    select.dataset.sig = sig;
    select.replaceChildren(...entries.map(d => new Option(d.label, d.value)));
    select.value = entries.some(d => d.value === last) ? last : v.target ? 'kodi:' + v.target : '';
  }
  if (select.dataset.target !== v.target) {
    select.dataset.target = v.target;
    select.value = v.target ? 'kodi:' + v.target : '';
  }
  $('targetLabel').textContent = (v.devices || []).find((d) => d.id === v.target)?.name || v.localName || '[ CHROME ]';
  $('eqBox').hidden = !!v.target;
  $('effectsBox').hidden = !!v.target;
  $('stop').textContent = v.target ? 'Zastavit Kodi' : 'Zastavit a vymazat frontu';
  $('connectHint').textContent = v.target
    ? 'Kodi zpracovává zvuk. EQ a efekty Chrome jsou vypnuté. Ovládání nezmění účet TUBE.ER.'
    : 'Přenos nahradí hudební frontu cíle. Připojit = pouze vzdálený ovladač.';
  updateDeviceSelection();
}
$('devices').onchange = () => {
  updateDeviceSelection(true);
};
$('deviceForm').onsubmit = (e) => {
  e.preventDefault();
  let url;
  try {
    url = deviceURL($('deviceURL').value);
  } catch (e) {
    status(e.message, true);
    return;
  }
  const password = $('devicePassword').value;
  if (
    url.startsWith('http:') &&
    ($('deviceUser').value || password) &&
    !confirm('HTTP posílá Kodi přihlašovací údaje nešifrovaně. Používej pouze důvěryhodnou LAN. Pokračovat?')
  )
    return;
  const p = {
    url,
    name: $('deviceName').value,
    user: $('deviceUser').value,
    password,
    remember: $('deviceRemember').checked,
  };
  run(async () => {
    if (
      !(await chrome.permissions.request({
        origins: [new URL(url).protocol + '//' + new URL(url).hostname + '/*'],
      }))
    )
      throw Error('Přístup ke Kodi nebyl povolen.');
    const r = await rpc('kodiAdd', p);
    if ($('devicePassword').value === password) $('devicePassword').value = '';
    render(await rpc('overview'));
    $('devices').value = 'kodi:' + r.id;
    updateDeviceSelection(true);
    $('deviceFormBox').open = false;
    status('Kodi přidáno · TUBE.ER ' + (r.enabled ? r.addon : 'není aktivní'));
  });
};
async function connectDevice(id, transfer) {
  const revision = viewRevision;
  const summary = !$('queueBox').open;
  const view = await rpc('kodiConnect', {id, transfer, summary});
  if (revision !== viewRevision) return;
  render(view);
  if (summary && $('queueBox').open) await refreshAfterControl(revision);
}
$('attach').onclick = () =>
  run(async () => {
    const choice = parseDevice($('devices').value);
    if (choice.kind === 'receiver') { androidBox.open = true; await refreshAndroid(); return; }
    if (choice.kind === 'tv') { $('tvBox').open = true; return; }
    if (choice.kind === 'invalid') throw Error('Vyber zařízení.');
    if (
      choice.kind === 'kodi' &&
      !state?.target &&
      state?.player?.playing &&
      !confirm('Připojení zastaví místní audio. Chceš pokračovat bez přenosu fronty?')
    )
      return;
    await connectDevice(choice.id, false);
  });
$('transfer').onclick = () =>
  run(async () => {
    const choice = parseDevice($('devices').value);
    if (choice.kind === 'receiver') {
      if (confirm('Přenést hudební frontu a nahradit přehrávání na přijímači?')) await androidCommand('androidTransfer');
      return;
    }
    if (choice.kind === 'tv') {
      if (!confirm('Poslat kopii hudební fronty na Samsung TV? Zdroj zůstane hrát.')) return;
      await rpc('tvCommand', {command:'play'});
      status('Fronta odeslána na Samsung TV.');
      return;
    }
    if (choice.kind === 'invalid') throw Error('Vyber zařízení.');
    const id = choice.id;
    if (id === (state?.target || '')) throw Error('Vyber jiné cílové zařízení. Pro návrat z Kodi vyber zařízení CHROME.');
    if (!confirm('Přenést aktuální frontu a nahradit hudební frontu cíle?')) return;
    status('Přenáším přehrávání…');
    await connectDevice(id, true);
  });
$('deviceRemove').onclick = () =>
  run(async () => {
    const choice = parseDevice($('devices').value);
    if (choice.kind === 'kodi' && confirm('Odebrat vybrané zařízení? Kodi může dál přehrávat.'))
      render(await rpc('kodiRemove', { id:choice.id }));
  });

let androidRevision = 0, androidBusy = false, androidBusyOwner = null, androidReading;
let androidScanOwner = null, nextAndroidScan = 0;
const androidScanInterval = 60000;
let androidState = null, androidError = '', androidScrub;
const androidBox = $('androidBox'), androidSelect = $('androidDevices'), androidNotice = $('androidStatus');
const androidSeek = $('androidSeek'), androidSeekTime = $('androidSeekTime');
const androidButtons = [...document.querySelectorAll('[data-android]')];

function updateDeviceSelection(refresh = false) {
  const choice = parseDevice($('devices').value);
  const receiver = choice.kind === 'receiver';
  const tvWasHidden = $('tvBox').hidden;
  $('deviceRemove').disabled = choice.kind !== 'kodi';
  $('attach').textContent = receiver || choice.kind === 'tv' ? 'Ovládat' : 'Připojit / ovládat';
  $('transfer').textContent = choice.kind === 'tv' ? 'Poslat frontu na TV' : 'Přenést přehrávání';
  androidBox.hidden = !receiver;
  $('tvBox').hidden = choice.kind !== 'tv';
  if (receiver) {
    const changed = androidSelect.value !== choice.id;
    androidSelect.value = choice.id;
    if (changed || refresh) androidBox.open = true;
    if (changed) {
      androidRevision++;
      androidError = '';
      androidScrub = undefined;
      displayAndroid(null);
    }
    $('connectHint').textContent = 'Hlavní přehrávač ovládá zdroj; vybraný TubeHaus přijímač má vlastní ovládání níže.';
    if (changed || refresh) refreshAndroid();
  } else if (androidSelect.value) {
    androidSelect.value = '';
    androidRevision++;
    androidError = '';
    androidScrub = undefined;
    displayAndroid(null);
  }
  if (choice.kind === 'tv') {
    if (tvWasHidden || refresh) $('tvBox').open = true;
    $('connectHint').textContent = 'Na TV se odešle kopie fronty; hlavní přehrávač dál ovládá zdroj.';
  }
  showAndroid();
}

function showAndroid() {
  if (!androidBox) return;
  androidSelect.disabled = androidBusy;
  $('androidScan').disabled = androidBusy || !!androidScanOwner;
  const receiver = parseDevice($('devices').value).kind === 'receiver';
  $('attach').disabled = receiver && androidBusy;
  $('transfer').disabled = receiver && androidBusy;
  for (const b of androidButtons) b.disabled = androidBusy || !androidState || androidState.ended;
  if (androidSeek) {
    androidSeek.disabled = androidBusy || !androidState || androidState.ended || androidState.duration < 1;
    if (!androidScrub) {
      androidSeek.max = String(Math.max(1,Math.floor(androidState?.duration || 0)));
      androidSeek.value = String(Math.min(Number(androidSeek.max),Math.floor(androidState?.position || 0)));
    }
    showAndroidSeekTime();
  }
  const play = $('androidPlay');
  play.dataset.android = androidState?.playing ? 'pause' : 'resume';
  play.textContent = androidState?.playing ? 'Pauza' : 'Pokračovat';
}

function showAndroidSeekTime() {
  const label = time(Number(androidSeek.value));
  androidSeek.setAttribute('aria-valuetext', label);
  androidSeekTime.textContent = androidState ? label : '';
}

function resetAndroid() {
  if (!androidBox) return;
  androidRevision++;
  androidState = null;
  androidError = '';
  androidBusy = false;
  androidBusyOwner = null;
  androidScanOwner = null;
  nextAndroidScan = 0;
  androidScrub = undefined;
  receiverChoices = [];
  androidSelect.replaceChildren(new Option('Vyber Android', ''));
  androidNotice.textContent = '';
  $('discoveryStatus').textContent = '';
  if (state) renderDevices(state);
  showAndroid();
  if (!accountPending && $('connectBox').open && state?.active && !document.hidden) scanAndroid();
}

function displayAndroid(value) {
  androidState = value;
  androidNotice.textContent = androidError || (value
    ? `${value.title || value.id} · ${value.index + 1}/${value.size} · ${time(value.position)} / ${time(value.duration)}`
    : 'Přijímač zatím nepřehrává přenesenou frontu.');
  showAndroid();
}

async function refreshAndroid() {
  if (accountPending || !androidBox?.open || androidBox.hidden || !$('connectBox').open || document.hidden ||
      !state?.active || !androidSelect.value || androidBusy || androidReading === androidRevision) return;
  const revision = androidRevision;
  androidReading = revision;
  try {
    const value = await rpc('androidStatus', {id:androidSelect.value});
    if (revision === androidRevision) displayAndroid(value);
  } catch (e) {
    if (revision === androidRevision) {
      displayAndroid(null);
      androidNotice.textContent = androidError || e.message;
    }
  } finally {
    if (androidReading === revision) androidReading = undefined;
  }
}

function applyAndroidDevices(devices) {
  const prior = androidSelect.value;
  if (prior && !devices.some(d => d.id === prior && d.kind !== 'tv')) {
    androidRevision++;
    androidError = '';
    androidScrub = undefined;
    displayAndroid(null);
  }
  receiverChoices = devices;
  androidSelect.replaceChildren(new Option('Vyber přijímač', ''),
    ...devices.filter(d => d.kind !== 'tv').map(d => new Option(d.name, d.id)));
  androidSelect.value = devices.some(d => d.id === prior && d.kind !== 'tv') ? prior : '';
  renderDevices(state);
  $('discoveryStatus').textContent = devices.length ? `Nalezeno zařízení TubeHaus: ${devices.length}` : 'Žádný další přijímač pod tímto účtem.';
}

function maybeScanAndroid() {
  if (!accountPending && state?.active && $('connectBox').open && !document.hidden && performance.now() >= nextAndroidScan)
    scanAndroid();
}

async function scanAndroid() {
  if (accountPending || !state?.active || androidBusy || androidScanOwner) return;
  const owner = androidScanOwner = {};
  nextAndroidScan = performance.now() + androidScanInterval;
  $('discoveryStatus').textContent = 'Hledám zařízení TubeHaus…';
  showAndroid();
  try {
    const devices = await rpc('androidDevices');
    if (androidScanOwner !== owner) return;
    if (androidBusy) owner.devices = devices;
    else applyAndroidDevices(devices);
  } catch (e) {
    if (androidScanOwner === owner) $('discoveryStatus').textContent = e.message;
  } finally {
    if (androidScanOwner === owner && !owner.devices) {
      androidScanOwner = null;
      showAndroid();
    }
  }
}

async function androidCommand(action, command, payload = {}) {
  if (accountPending || androidBusy || !androidSelect.value) return;
  const revision = ++androidRevision;
  const owner = androidBusyOwner = {};
  androidBusy = true;
  androidError = '';
  androidScrub = undefined;
  androidNotice.textContent = 'Čekám na potvrzení přijímače…';
  showAndroid();
  try {
    const value = await rpc(action, {id:androidSelect.value, command, ...payload});
    if (revision === androidRevision) {
      displayAndroid(value);
      if (action === 'androidTransfer') refresh();
    }
  } catch (e) {
    if (revision === androidRevision) {
      androidError = e.message;
      androidNotice.textContent = androidError;
    }
    return;
  } finally {
    if (androidBusyOwner === owner) {
      androidBusy = false;
      androidBusyOwner = null;
      if (androidScanOwner?.devices) {
        const devices = androidScanOwner.devices;
        androidScanOwner = null;
        applyAndroidDevices(devices);
      }
      showAndroid();
    }
  }
}

if (androidBox) {
  androidBox.addEventListener('toggle', () => {
    if (androidBox.open) { maybeScanAndroid(); refreshAndroid(); }
  });
  $('androidScan').onclick = scanAndroid;
  $('connectBox').addEventListener('toggle', () => {
    if ($('connectBox').open) maybeScanAndroid();
  });
  androidSelect.onchange = () => {
    androidRevision++;
    androidError = '';
    androidScrub = undefined;
    displayAndroid(null);
    refreshAndroid();
  };
  for (const b of androidButtons) b.onclick = () => androidCommand('androidControl', b.dataset.android);
  if (androidSeek) {
    androidSeek.oninput = () => {
      if (!androidState || androidSeek.disabled) return;
      androidScrub ||= {id:androidState.id,index:androidState.index,size:androidState.size};
      showAndroidSeekTime();
    };
    androidSeek.onchange = () => {
      if (!androidState || androidSeek.disabled) return;
      const expected = androidScrub || {id:androidState.id,index:androidState.index,size:androidState.size};
      androidCommand('androidControl','seek',{position:Number(androidSeek.value),expected});
    };
    androidSeek.onpointercancel = () => {
      androidScrub = undefined;
      showAndroid();
    };
  }
  showAndroid();
}

let receiving;
function closeReceiver() {
  const port = receiving;
  receiving = undefined;
  if ($('receiveMusic')) $('receiveMusic').checked = false;
  port?.disconnect();
}

if ($('receiveMusic')) {
  const toggle = $('receiveMusic'), notice = $('receiveMusicStatus');
  toggle.onchange = () => {
    if (!toggle.checked) {
      closeReceiver();
      notice.textContent = '';
      return;
    }
    notice.textContent = 'Přihlašuji Chrome jako přijímač…';
    try {
      const port = receiving = chrome.runtime.connect({name:receiverPort});
      port.onMessage.addListener(data => {
        if (receiving === port && typeof data?.message === 'string') {
          notice.textContent = data.message;
          if (data.message === 'Fronta byla přijata v Chrome.') refresh();
        }
      });
      port.onDisconnect.addListener(() => {
        if (receiving !== port) return;
        receiving = undefined;
        toggle.checked = false;
        // Keep any explanation the worker reported before closing.
        if (!notice.textContent || notice.textContent.startsWith('Přihlašuji') ||
            notice.textContent.startsWith('Chrome čeká'))
          notice.textContent = 'Příjem je vypnutý.';
      });
    } catch (e) {
      closeReceiver();
      notice.textContent = e.message;
    }
  };
  globalThis.addEventListener('pagehide', closeReceiver);
}

for (const b of document.querySelectorAll('[data-tv]')) {
  b.onclick = () => run(async () => {
    await rpc('tvCommand', {command:b.dataset.tv});
    status('Povel odeslán na [ ZMRD.TV ] :: SAMSUNG');
  });
}
