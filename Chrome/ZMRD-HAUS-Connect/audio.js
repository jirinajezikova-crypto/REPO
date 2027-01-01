import { BASE, BANDS, settings, clamp, songs } from './common.js';
let fx = settings(),
  queue = [],
  index = -1,
  original = null,
  db = 0,
  graph = null,
  error = '',
  seq = 0,
  playAttempt = 0,
  lastSave = 0,
  loadAt = null,
  epoch = '';
const audio = new Audio();
audio.crossOrigin = 'anonymous';
audio.preload = 'metadata';
function snapshot() {
  const positions = original && new Map(queue.map((track, i) => [track, i]));
  return {
    queue,
    index,
    originalOrder: original ? original.map(track => positions.get(track)) : null,
    position: loadAt !== null ? loadAt : audio.currentTime || 0,
    duration: Number.isFinite(audio.duration) ? audio.duration : queue[index]?.len || 0,
    playing: !audio.paused && !audio.ended && !audio.error,
    ready: audio.readyState >= 2 && !audio.seeking && loadAt === null && !audio.error,
    error,
  };
}
function checkpoint() {
  chrome.runtime
    .sendMessage({ target: 'worker', action: 'checkpoint', epoch, state: snapshot() })
    .catch(() => {});
}
function gain() {
  let fade = 1;
  const t = audio.currentTime || 0,
    d = audio.duration;
  if (fx.fade > 0) {
    fade = Math.min(1, t / fx.fade, Number.isFinite(d) ? Math.max(0, (d - t) / fx.fade) : 1);
  }
  const v = fx.volume * (fx.norm ? 10 ** (-clamp(db, 0, 20) / 20) : 1) * fade;
  if (graph) {
    audio.volume = 1;
    graph.level.gain.setTargetAtTime(v, graph.ctx.currentTime, 0.015);
  } else audio.volume = clamp(v, 0, 1);
}
function configure() {
  const wanted = (fx.eq && fx.gains.some(Boolean)) || fx.width !== 100 || fx.balance !== 0 || fx.night;
  if (!graph && wanted) {
    const ctx = new AudioContext({ latencyHint: 'playback' }),
      source = ctx.createMediaElementSource(audio),
      level = ctx.createGain(),
      pre = ctx.createGain(),
      bands = BANDS.map((f, i) => {
        const n = ctx.createBiquadFilter();
        n.type = i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking';
        n.frequency.value = f;
        n.Q.value = 1.1;
        return n;
      }),
      split = ctx.createChannelSplitter(2),
      merge = ctx.createChannelMerger(2),
      mix = Array.from({ length: 4 }, () => ctx.createGain()),
      pan = ctx.createStereoPanner(),
      comp = ctx.createDynamicsCompressor(),
      makeup = ctx.createGain();
    level.channelCount = 2;
    level.channelCountMode = 'explicit';
    level.channelInterpretation = 'speakers';
    split.connect(mix[0], 0);
    split.connect(mix[1], 0);
    split.connect(mix[2], 1);
    split.connect(mix[3], 1);
    mix[0].connect(merge, 0, 0);
    mix[1].connect(merge, 0, 1);
    mix[2].connect(merge, 0, 1);
    mix[3].connect(merge, 0, 0);
    comp.threshold.value = -28;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.25;
    makeup.gain.value = 10 ** (7 / 20);
    source.connect(level);
    graph = { ctx, level, pre, bands, split, merge, mix, pan, comp, makeup };
  }
  if (graph) {
    const g = graph;
    for (const n of [g.level, g.pre, ...g.bands, g.merge, g.pan, g.comp, g.makeup]) n.disconnect();
    let n = g.level;
    const add = (x) => {
      n.connect(x);
      n = x;
    };
    if (fx.eq && fx.gains.some(Boolean)) {
      g.bands.forEach((b, i) => {
        b.gain.value = fx.gains[i];
        add(b);
      });
      g.pre.gain.value = 10 ** ((-Math.max(0, ...fx.gains) * 0.75) / 20);
      add(g.pre);
    }
    if (fx.width !== 100) {
      let w = fx.width / 100;
      g.mix.forEach((x, i) => (x.gain.value = (1 + (i === 0 || i === 2 ? w : -w)) / 2));
      n.connect(g.split);
      n = g.merge;
    }
    if (fx.balance) {
      g.pan.pan.value = fx.balance / 100;
      add(g.pan);
    }
    if (fx.night) {
      add(g.comp);
      add(g.makeup);
    }
    n.connect(g.ctx.destination);
    if (!audio.paused) g.ctx.resume().catch(() => {});
  }
  audio.playbackRate = fx.speed;
  audio.preservesPitch = fx.pitch;
  gain();
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    let j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function setShuffle(on) {
  if (on && !original && queue[index]) {
    let cur = queue[index];
    original = queue.slice();
    queue = [cur, ...shuffle(queue.filter((_, i) => i !== index))];
    index = 0;
  } else if (!on && original) {
    const cur = queue[index];
    queue = original;
    index = Math.max(0, queue.indexOf(cur));
    original = null;
  }
}
function restoreOriginalOrder(order) {
  if (!Array.isArray(order) || order.length !== queue.length) return;
  const seen = new Set();
  if (!order.every(i => Number.isInteger(i) && i >= 0 && i < queue.length && !seen.has(i) && seen.add(i))) return;
  original = order.map(i => queue[i]);
}
async function play() {
  const attempt = ++playAttempt, track = seq;
  try {
    if (graph) await graph.ctx.resume();
    if (attempt !== playAttempt || track !== seq) return;
    await audio.play();
    if (attempt !== playAttempt || track !== seq) return;
    error = '';
    checkpoint();
  } catch (e) {
    if (attempt !== playAttempt || track !== seq) return;
    error = e?.message || 'Přehrávání nelze spustit.';
    checkpoint();
  }
}
function pauseAudio() {
  playAttempt++;
  audio.pause();
}
function start(i, at = 0, paused = false) {
  if (!queue[i]) return;
  index = i;
  const my = ++seq;
  error = '';
  db = 0;
  pauseAudio();
  loadAt = clamp(at, 0, Number.MAX_SAFE_INTEGER);
  audio.preload = paused ? 'auto' : 'metadata';
  audio.src = BASE + '/latest_version?id=' + encodeURIComponent(queue[i].id) + '&itag=140&local=true';
  configure();
  audio.load();
  if (!paused) play();
  if (fx.norm)
    chrome.runtime
      .sendMessage({ target: 'worker', action: 'trackInfo', epoch, id: queue[i].id })
      .then((r) => {
        if (my === seq && r?.ok) {
          db = Number(r.value.loudnessDb) || 0;
          gain();
        }
      })
      .catch(() => {});
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: queue[i].title, artist: queue[i].artist });
  }
  checkpoint();
}
function next(auto = false) {
  if (auto && fx.repeat === 'one') return start(index);
  if (index + 1 < queue.length) return start(index + 1);
  if (fx.repeat === 'all' && queue.length) return start(0);
  checkpoint();
}
function stop() {
  seq++;
  pauseAudio();
  audio.removeAttribute('src');
  audio.load();
  queue = [];
  index = -1;
  original = null;
  loadAt = null;
  error = '';
  if (graph) graph.ctx.suspend().catch(() => {});
}
function prev() {
  const position = loadAt !== null ? loadAt : audio.currentTime;
  if (position > 3 || index <= 0) seekPosition(0);
  else start(index - 1);
}
function seekPosition(value) {
  if (!queue[index]) return;
  const limit = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number.MAX_SAFE_INTEGER;
  const target = clamp(value, 0, limit);
  if (loadAt !== null || audio.readyState < 1) loadAt = target;
  else audio.currentTime = target;
  checkpoint();
}
audio.addEventListener('loadedmetadata', () => {
  if (loadAt !== null) {
    const target = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.min(loadAt, audio.duration) : loadAt;
    if (target || audio.currentTime) audio.currentTime = target;
    loadAt = null;
  }
  checkpoint();
});
audio.addEventListener('timeupdate', () => {
  gain();
  if (Date.now() - lastSave > 10000) {
    lastSave = Date.now();
    checkpoint();
  }
});
audio.addEventListener('ended', () => next(true));
audio.addEventListener('play', () => {
  if (graph) graph.ctx.resume().catch(() => {});
  checkpoint();
});
audio.addEventListener('pause', () => {
  if (graph) graph.ctx.suspend().catch(() => {});
  checkpoint();
});
audio.addEventListener('error', () => {
  if (audio.getAttribute('src')) {
    error = 'Audio nelze přehrát (M4A/itag 140, ověř server a síť).';
    checkpoint();
  }
});
if ('mediaSession' in navigator) {
  for (const [k, f] of Object.entries({
    play: () => play(),
    pause: () => pauseAudio(),
    nexttrack: () => next(),
    previoustrack: prev,
    seekto: (d) => {
      if (Number.isFinite(d.seekTime)) seekPosition(d.seekTime);
    },
  }))
    try {
      navigator.mediaSession.setActionHandler(k, f);
    } catch {}
}
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (s.id !== chrome.runtime.id || m?.target !== 'audio') return false;
  try {
    switch (m.action) {
      case 'state':
        break;
      case 'playList':
        stop();
        epoch = m.epoch;
        fx = settings(m.fx);
        queue = songs(m.queue);
        index = Math.round(clamp(m.index, 0, queue.length - 1));
        if (m.restore) {
          restoreOriginalOrder(m.originalOrder);
          if (!fx.shuffle) setShuffle(false);
        } else if (fx.shuffle) setShuffle(true);
        start(index, m.position || 0, !!m.paused);
        break;
      case 'toggle':
        if (audio.paused) play();
        else pauseAudio();
        break;
      case 'fx': {
        const old = fx;
        fx = settings(m.fx);
        if (old.shuffle !== fx.shuffle) setShuffle(fx.shuffle);
        configure();
        checkpoint();
        break;
      }
      case 'next':
        next();
        break;
      case 'prev':
        prev();
        break;
      case 'seek':
        seekPosition(m.position);
        break;
      case 'jump':
        start(Number(m.index));
        break;
      case 'stop':
        stop();
        checkpoint();
        break;
    }
    reply(snapshot());
  } catch (e) {
    reply({ ...snapshot(), error: e.message });
  }
  return false;
});
