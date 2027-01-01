import { deviceURL } from './kodi.js';
import { BASE, BANDS, PRESETS, settings } from './common.js';
const $ = (id) => document.getElementById(id);
let state = null,
  fx = settings(),
  tracks = [],
  search = [],
  currentUser = '',
  trackId = '',
  queueSignature = '',
  busy = 0,
  refreshing = false,
  uiError = false,
  addingAccount = false,
  accountInitialized = false,
  playlistGeneration = 0,
  hydrateTask = null;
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
  busy++;
  uiError = false;
  try {
    await fn();
  } catch (e) {
    uiError = true;
    status(e.message, true);
  } finally {
    busy--;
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
  b.onclick = () => run(fn);
  return b;
}
function showSongs(el, list, fn, index = -1) {
  el.replaceChildren(
    ...list.map((s, i) =>
      makeRow(
        s.title === s.id ? 'Načítám / neznámý název · ' + s.id : s.title,
        s.artist,
        () => fn(i),
        i === index,
      ),
    ),
  );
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
  playlistGeneration++;
  hydrateTask = null;
  tracks = [];
  search = [];
  for (const k of ['tracks', 'results', 'playlists', 'queue']) $(k).replaceChildren();
  $('tracksHeader').hidden = true;
  $('art').hidden = true;
  $('art').removeAttribute('src');
  trackId = '';
  queueSignature = '';
}
function render(v) {
  state = v;
  renderDevices(v);
  if (!accountInitialized || currentUser !== v.active) {
    accountInitialized = true;
    addingAccount = false;
    clearLists();
    currentUser = v.active;
    $('accountBox').open = !v.active;
  }
  renderAccountForm(v);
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
    s = q[p.index] || null;
  $('title').textContent = s?.title || 'Vyber skladbu';
  $('artist').textContent = s?.artist || '';
  $('play').textContent = p.playing ? 'Ⅱ' : '▶';
  $('time').textContent = time(p.position);
  $('duration').textContent = time(p.duration);
  if (document.activeElement !== $('seek'))
    $('seek').value = p.duration ? (100 * p.position) / p.duration : 0;
  $('seek').disabled = !p.duration;
  $('like').disabled = !s?.id;
  $('queueCount').textContent = q.length ? `${p.index + 1} / ${q.length}` : '';
  const qs = JSON.stringify([q, p.index]);
  if (qs !== queueSignature) {
    queueSignature = qs;
    showSongs($('queue'), q, (i) => transport('jump', { index: i }), p.index);
  }
  if ((s?.id || '') !== trackId) {
    trackId = s?.id || '';
    $('art').hidden = true;
    if (s?.id) {
      $('art').crossOrigin = 'anonymous';
      $('art').src = BASE + '/vi/' + s.id + '/mqdefault.jpg';
    } else $('art').removeAttribute('src');
  }
  if (!busy && !uiError)
    status(
      p.error || (v.active ? 'Připojeno · ' + v.active + (v.target ? ' · KODI' : '') : 'Přidej účet'),
      !!p.error,
    );
}
$('art').onload = () => {
  $('art').hidden = false;
};
$('art').onerror = () => {
  $('art').hidden = true;
};
async function refresh() {
  if (refreshing || busy) return;
  refreshing = true;
  try {
    render(await rpc('overview'));
  } catch (e) {
    status(e.message, true);
  } finally {
    refreshing = false;
  }
}
async function transport(action, p = {}) {
  await rpc(action, p);
  render(await rpc('overview'));
}
async function setFx(patch) {
  fx = await rpc('fx', { patch });
  renderFx();
}
async function playList(songs, index = 0) {
  if (state?.target && songs === tracks && hydrateTask) {
    const generation = playlistGeneration;
    status('Doplňuji názvy skladeb před odesláním do Kodi…');
    await hydrateTask;
    if (generation !== playlistGeneration) throw Error('Playlist nebo účet se změnil.');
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
$('searchForm').onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    search = await rpc('search', { q: $('query').value.trim() });
    showSongs($('results'), search, (i) => playList(search, i));
    if (!search.length) status('Nic nenalezeno.');
  });
};
$('library').onclick = () =>
  run(async () => {
    const p = await rpc('library');
    $('playlists').replaceChildren(
      ...p.map((v) =>
        makeRow(v.title, v.count === null ? '' : String(v.count) + ' skladeb', async () => {
          const generation = ++playlistGeneration;
          const data = await rpc('playlist', { id: v.id });
          if (generation !== playlistGeneration) return;
          tracks = data.songs;
          showTracks(data.title || v.title);
          hydrateTask = hydrateTracks();
        }),
      ),
    );
    if (!p.length) status('Žádné playlisty.');
  });
async function hydrateTracks() {
  const generation = ++playlistGeneration,
    user = currentUser;
  const ids = [...new Set(tracks.filter((s) => s.title === s.id || !s.title).map((s) => s.id))];
  for (let i = 0; i < ids.length; i += 6) {
    if (generation !== playlistGeneration || user !== currentUser) return;
    try {
      const data = await rpc('metadata', { ids: ids.slice(i, i + 6) });
      if (generation !== playlistGeneration || user !== currentUser) return;
      const byId = new Map(data.map((s) => [s.id, s]));
      tracks = tracks.map((s) => (byId.has(s.id) ? { ...s, ...byId.get(s.id) } : s));
      const el = $('tracks'),
        scroll = el.scrollTop;
      showSongs(el, tracks, (j) => playList(tracks, j));
      el.scrollTop = scroll;
    } catch (e) {
      if (generation === playlistGeneration) status('Některá metadata se nepodařilo načíst.', true);
      return;
    }
  }
}
function showTracks(title) {
  playlistGeneration++;
  $('tracksHeader').hidden = false;
  $('playlistTitle').textContent = title;
  showSongs($('tracks'), tracks, (i) => playList(tracks, i));
  $('playAll').disabled = !tracks.length;
}
for (const key of ['likes', 'recent', 'quick']) {
  $(key).onclick = () =>
    run(async () => {
      const generation = ++playlistGeneration;
      const list = await rpc(key);
      if (generation !== playlistGeneration) return;
      tracks = list;
      showTracks($(key).textContent);
      hydrateTask = hydrateTracks();
      if (!tracks.length)
        status(key === 'quick' ? 'Nejprve přehraj skladbu na TubeHaus.' : 'Seznam je prázdný.');
    });
}
$('playAll').onclick = () => run(() => playList(tracks));
$('like').onclick = () =>
  run(async () => {
    const s = state?.player?.queue?.[state.player.index];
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
refresh();
setInterval(() => {
  if (!document.hidden) refresh();
}, 2000);

function renderDevices(v) {
  const select = $('devices');
  const sig = JSON.stringify([v.localName, v.devices]);
  if (select.dataset.sig !== sig) {
    const last = select.value;
    select.dataset.sig = sig;
    select.replaceChildren(
      new Option(v.localName || '[ CHROME ]', ''),
      ...(v.devices || []).map((d) => new Option(d.name, d.id)),
    );
    select.value = (v.devices || []).some((d) => d.id === last) ? last : v.target || '';
  }
  if (select.dataset.target !== v.target) {
    select.dataset.target = v.target;
    select.value = v.target || '';
  }
  $('targetLabel').textContent = (v.devices || []).find((d) => d.id === v.target)?.name || v.localName || '[ CHROME ]';
  $('deviceRemove').disabled = !select.value;
  $('eqBox').hidden = !!v.target;
  $('effectsBox').hidden = !!v.target;
  $('stop').textContent = v.target ? 'Zastavit Kodi' : 'Zastavit a vymazat frontu';
  $('connectHint').textContent = v.target
    ? 'Kodi zpracovává zvuk. EQ a efekty Chrome jsou vypnuté. Ovládání nezmění účet TUBE.ER.'
    : 'Přenos nahradí hudební frontu cíle. Připojit = pouze vzdálený ovladač.';
}
$('devices').onchange = () => {
  $('deviceRemove').disabled = !$('devices').value;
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
  $('devicePassword').value = '';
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
    render(await rpc('overview'));
    $('devices').value = r.id;
    $('deviceRemove').disabled = false;
    $('deviceFormBox').open = false;
    status('Kodi přidáno · TUBE.ER ' + (r.enabled ? r.addon : 'není aktivní'));
  });
};
$('attach').onclick = () =>
  run(async () => {
    if (
      $('devices').value &&
      !state?.target &&
      state?.player?.playing &&
      !confirm('Připojení zastaví místní audio. Chceš pokračovat bez přenosu fronty?')
    )
      return;
    render(await rpc('kodiConnect', { id: $('devices').value, transfer: false }));
  });
$('transfer').onclick = () =>
  run(async () => {
    const id = $('devices').value;
    if (id === state?.target) throw Error('Vyber jiné cílové zařízení. Pro návrat z Kodi vyber zařízení CHROME.');
    if (!confirm('Přenést aktuální frontu a nahradit hudební frontu cíle?')) return;
    status('Přenáším přehrávání…');
    render(await rpc('kodiConnect', { id, transfer: true }));
  });
$('deviceRemove').onclick = () =>
  run(async () => {
    const id = $('devices').value;
    if (id && confirm('Odebrat vybrané zařízení? Kodi může dál přehrávat.'))
      render(await rpc('kodiRemove', { id }));
  });

for (const b of document.querySelectorAll('[data-tv]')) {
  b.onclick = () => run(async () => {
    await rpc('tvCommand', {command:b.dataset.tv});
    status('Povel odeslán na [ ZMRD.TV ] :: SAMSUNG');
  });
}
