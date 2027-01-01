import { BASE, BANDS, settings, clamp, songs, playerOverview, validId } from './common.js';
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
  epoch = '',
  orderRevision = 0,
  infoRevision = 0,
  infoSeq = -1,
  metadataRequest = 0,
  playingInfo = null,
  hasTrackLevel = false,
  savedQueueRevision = '',
  checkpointPending = false,
  checkpointDirty = false,
  checkHandoff = null,
  spare = null,
  prepared = null,
  handoffAudio = null,
  receiverToken = '',
  receiverPlayingAt = -1;
const documentId = crypto.randomUUID();
const queueRevision = () => `${documentId}:${orderRevision}:${infoRevision}`;
let audio = new Audio();
audio.crossOrigin = 'anonymous';
audio.preload = 'metadata';
const lookaheadSeconds = 10;
function position() {
  return loadAt !== null ? loadAt : audio.currentTime || 0;
}
function playing() {
  return !audio.paused && !audio.ended && !audio.error;
}
function handoffState() {
  return {
    handoffRevision: `${documentId}:${seq}:${orderRevision}`,
    trackId: queue[index]?.id || '',
    index,
    position: position(),
    playing: playing(),
  };
}
function snapshot() {
  const positions = original && new Map(queue.map((track, i) => [track, i]));
  return {
    queue,
    index,
    originalOrder: original ? original.map(track => positions.get(track)) : null,
    position: position(),
    duration: Number.isFinite(audio.duration) ? audio.duration : queue[index]?.len || 0,
    playing: playing(),
    ready: audio.readyState >= 2 && !audio.seeking && loadAt === null && !audio.error,
    error,
  };
}
function receiverState(token) {
  if (!token || token !== receiverToken || !queue[index]) return null;
  const v = snapshot(), row = queue[index];
  return {token, id:row.id, title:row.title, index, size:queue.length, position:v.position,
    duration:v.duration, playing:v.playing, ended:audio.ended === true,
    ready:v.ready && (!v.playing || receiverPlayingAt === seq)};
}
function checkpoint() {
  checkHandoff?.();
  checkpointDirty = true;
  flushCheckpoint();
}
async function flushCheckpoint() {
  if (checkpointPending || !checkpointDirty) return;
  checkpointDirty = false;
  checkpointPending = true;
  const revision = queueRevision();
  const includeQueue = !queue.length || revision !== savedQueueRevision;
  try {
    const state = snapshot();
    const result = await chrome.runtime.sendMessage({
      target:'worker', action:'checkpoint', epoch, queueRevision:revision,
      state:includeQueue ? state : playerOverview(state),
    });
    // Do not switch to partial updates until storage has acknowledged the
    // matching queue. An older worker only acknowledges the original format.
    if (result?.ok && result.queueRevision === revision) savedQueueRevision = revision;
    else if (!includeQueue && result?.needsQueue) {
      savedQueueRevision = '';
      checkpointDirty = true;
    }
  } catch {} finally {
    checkpointPending = false;
    // Save the newest state once if several media events arrived meanwhile.
    if (checkpointDirty) flushCheckpoint();
  }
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
    graph = { ctx, level, pre, bands, split, merge, mix, pan, comp, makeup, sources:new WeakMap(), source:null };
  }
  if (graph) {
    const g = graph;
    // A media element can have only one source node. Keep at most two and
    // route the active one through the existing equalizer and volume chain.
    let source = g.sources.get(audio);
    if (!source) {
      source = g.ctx.createMediaElementSource(audio);
      g.sources.set(audio, source);
    }
    if (g.source !== source) {
      g.source?.disconnect();
      source.connect(g.level);
      g.source = source;
    }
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
    orderRevision++;
  } else if (!on && original) {
    const cur = queue[index];
    queue = original;
    index = Math.max(0, queue.indexOf(cur));
    original = null;
    orderRevision++;
  }
}
function restoreOriginalOrder(order) {
  if (!Array.isArray(order) || order.length !== queue.length) return;
  const seen = new Set();
  if (!order.every(i => Number.isInteger(i) && i >= 0 && i < queue.length && !seen.has(i) && seen.add(i))) return;
  original = order.map(i => queue[i]);
}
async function play() {
  const media = audio, current = seq, attempt = ++playAttempt;
  try {
    if (graph) await graph.ctx.resume();
    if (media !== audio || current !== seq || attempt !== playAttempt) return;
    await media.play();
    if (media !== audio || current !== seq || attempt !== playAttempt) return;
    error = '';
    checkpoint();
  } catch (e) {
    if (media === audio && current === seq && attempt === playAttempt) {
      error = e?.message || 'Přehrávání nelze spustit.';
      checkpoint();
    }
    throw e;
  }
}
function pauseAudio() {
  playAttempt++;
  audio.pause();
}
function audioURL(id) {
  return BASE + '/latest_version?id=' + encodeURIComponent(id) + '&itag=140&local=true';
}
function mediaURL(i) {
  return audioURL(queue[i].id);
}
function clearMedia(media) {
  media.removeAttribute('src');
  media.load();
}
function discardHandoffAudio(token) {
  if (handoffAudio && handoffAudio.token === token) stop();
}
function prepareHandoffAudio({token, id, epoch:profile}) {
  if (queue.length || !audio.paused || !validId(id) || typeof profile !== 'string'
      || typeof token !== 'string' || !token || token.length > 64) return false;
  if (handoffAudio) stop();
  handoffAudio = {token, id, profile, timeout:setTimeout(() => discardHandoffAudio(token), 12000)};
  audio.preload = 'metadata';
  audio.src = audioURL(id);
  audio.load();
  return true;
}
function discardLookahead() {
  if (prepared) {
    cancelTrackInfo(prepared.request);
    prepared = null;
    clearMedia(spare);
  }
}
function nextIndex(auto) {
  if (auto && fx.repeat === 'one' && queue[index]) return index;
  if (index + 1 < queue.length) return index + 1;
  return fx.repeat === 'all' && queue.length ? 0 : -1;
}
function lookAhead() {
  // timeupdate may be dispatched at EOF before ended promotes the standby.
  const t = audio.currentTime, d = audio.duration, rate = audio.playbackRate || 1;
  if (audio.ended || t >= d) return;
  const next = nextIndex(true);
  if (!playing() || audio.seeking || loadAt !== null || !Number.isFinite(d)
      || d - t > lookaheadSeconds * rate || t <= 0 || next < 0
      || queue[next].id === queue[index]?.id) {
    discardLookahead();
    return;
  }
  if (prepared?.index === next && prepared.seq === seq && prepared.order === orderRevision) {
    prepareTrackInfo(prepared);
    return;
  }
  if (audio.readyState < 3) return;
  // Keep the current track ahead of the speculative request on a slow link.
  const buffered = audio.buffered;
  const safeUntil = Math.min(d - 0.05, t + 2 * rate);
  let bufferedAhead = false;
  for (let i = 0; i < buffered?.length; i++) {
    if (buffered.start(i) <= t && buffered.end(i) >= safeUntil) {
      bufferedAhead = true;
      break;
    }
  }
  if (!bufferedAhead) return;
  discardLookahead();
  if (!spare) {
    spare = new Audio();
    spare.crossOrigin = 'anonymous';
    bindMediaEvents(spare);
  }
  prepared = {index:next, id:queue[next].id, seq, order:orderRevision};
  spare.preload = 'auto';
  spare.src = mediaURL(next);
  spare.load();
  prepareTrackInfo(prepared);
}
function updateMediaMetadata() {
  if ('mediaSession' in navigator && queue[index]) {
    navigator.mediaSession.metadata = new MediaMetadata({title:queue[index].title, artist:queue[index].artist});
  }
}
function loadTrackInfo(row) {
  const lookup = {requestId:`${documentId}:${++metadataRequest}`, epoch, id:row.id, done:false};
  lookup.promise = chrome.runtime.sendMessage({target:'worker', action:'trackInfo',
    epoch, id:row.id, requestId:lookup.requestId})
    .then(reply => reply?.ok ? reply.value || null : null).catch(() => null)
    .finally(() => { lookup.done = true; });
  return lookup;
}
function cancelTrackInfo(lookup) {
  if (!lookup || lookup.done || lookup.cancelled) return;
  lookup.cancelled = true;
  chrome.runtime.sendMessage({target:'worker', action:'cancelTrackInfo',
    epoch:lookup.epoch, requestId:lookup.requestId}).catch(() => {});
}
function prepareTrackInfo(standby) {
  const row = queue[standby.index];
  // Avoid speculative lookups for known titles when this account's source
  // has not supplied loudness, or normalization is off.
  if (standby.request || (row.title !== row.id && !(fx.norm && hasTrackLevel))) return;
  standby.request = loadTrackInfo(row);
  standby.request.promise.then(info => { standby.info = info; });
}
function applyTrackInfo(row, {title, artist, len, loudnessDb}) {
  const loudness = (typeof loudnessDb === 'number' || (typeof loudnessDb === 'string' && loudnessDb.trim()))
    ? Number(loudnessDb) : NaN;
  if (Number.isFinite(loudness)) {
    db = loudness;
    hasTrackLevel = true;
  } else db = 0;
  let updated = false;
  // Keep the same row object: shuffle's original order still points to it.
  if (row.title === row.id && title && title !== row.id) { row.title = title; updated = true; }
  if (!row.artist && artist) { row.artist = artist; updated = true; }
  if (!row.len && len) { row.len = len; updated = true; }
  if (updated) infoRevision++;
  return updated;
}
function requestTrackInfo(standby) {
  const row = queue[index], current = seq;
  if (!row || infoSeq === current || (!fx.norm && row.title !== row.id)) return;
  infoSeq = current;
  // Configure will apply ready loudness before the standby plays. When a
  // lookup is still running, it must not hold up the audio transition.
  if (standby?.info) {
    applyTrackInfo(row, standby.info);
    return;
  }
  const active = () => current === seq && queue[index] === row;
  const pending = standby?.request || (playingInfo?.id === row.id && !playingInfo.done ? playingInfo : null);
  function request() {
    playingInfo = loadTrackInfo(row);
    return playingInfo.promise;
  }
  if (pending) playingInfo = pending;
  const lookup = pending ? pending.promise.then(info => info || (active() ? request() : null)) : request();
  lookup.then(info => {
    if (!active()) return;
    if (!info) {
      infoSeq = -1;
      return;
    }
    const updated = applyTrackInfo(row, info);
    if (fx.norm) gain();
    if (updated) {
      updateMediaMetadata();
      checkpoint();
    }
  }).catch(() => {
    if (active()) infoSeq = -1;
  });
}
function start(i, at = 0, paused = false, loaded = false) {
  if (!queue[i]) return;
  const reuse = !paused && !at && prepared?.index === i && prepared.id === queue[i].id
    && prepared.seq === seq && prepared.order === orderRevision && !spare.error;
  const standby = reuse ? prepared : null;
  if (playingInfo?.id !== queue[i].id) {
    cancelTrackInfo(playingInfo);
    playingInfo = null;
  }
  index = i;
  seq++;
  error = '';
  db = 0;
  pauseAudio();
  loadAt = clamp(at, 0, Number.MAX_SAFE_INTEGER);
  if (reuse) {
    [audio, spare] = [spare, audio];
    loadAt = null;
    prepared = null;
    clearMedia(spare);
  } else if (loaded) {
    audio.preload = paused ? 'auto' : 'metadata';
    if (audio.readyState >= 1) {
      const target = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.min(loadAt, audio.duration) : loadAt;
      if (target || audio.currentTime) audio.currentTime = target;
      loadAt = null;
    } else if (Number.isFinite(at) && at > 0) audio.currentTime = at;
  } else {
    discardLookahead();
    audio.preload = paused ? 'auto' : 'metadata';
    audio.src = mediaURL(i);
    audio.load();
    // While metadata is unavailable, currentTime is the browser's default
    // start position. Keep loadAt for the metadata event and readiness check.
    if (Number.isFinite(at) && at > 0 && audio.readyState === 0) audio.currentTime = at;
  }
  requestTrackInfo(standby);
  configure();
  if (!paused) play().catch(() => {});
  updateMediaMetadata();
  checkpoint();
}
function next(auto = false) {
  const i = nextIndex(auto);
  if (i >= 0) return start(i);
  discardLookahead();
  checkpoint();
}
function stop(keepMedia = false) {
  seq++;
  orderRevision++;
  cancelTrackInfo(playingInfo);
  playingInfo = null;
  pauseAudio();
  discardLookahead();
  if (handoffAudio) clearTimeout(handoffAudio.timeout);
  handoffAudio = null;
  receiverToken = '';
  if (!keepMedia) clearMedia(audio);
  queue = [];
  index = -1;
  original = null;
  loadAt = null;
  error = '';
  if (graph) graph.ctx.suspend().catch(() => {});
}
function prev() {
  if (position() > 3 || index <= 0) seekPosition(0);
  else start(index - 1);
}
function seekPosition(value) {
  if (!queue[index]) return;
  const limit = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number.MAX_SAFE_INTEGER;
  const target = clamp(value, 0, limit);
  discardLookahead();
  if (loadAt !== null || audio.readyState < 1) loadAt = target;
  else audio.currentTime = target;
  checkpoint();
}
const mediaEvents = {
  loadedmetadata() {
    if (loadAt !== null) {
      const target = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.min(loadAt, audio.duration) : loadAt;
      if (audio.currentTime !== target) audio.currentTime = target;
      loadAt = null;
    }
    checkpoint();
  },
  timeupdate() {
    gain();
    lookAhead();
    if (Date.now() - lastSave > 10000) {
      lastSave = Date.now();
      checkpoint();
    }
  },
  seeking: discardLookahead,
  seeked: checkpoint,
  ended() {
    if (audio.ended) next(true);
  },
  play() {
    if (graph && !audio.paused) graph.ctx.resume().catch(() => {});
    checkpoint();
  },
  playing() {
    if (receiverToken) receiverPlayingAt = seq;
  },
  pause() {
    if (audio.paused) {
      if (!audio.ended) discardLookahead();
      if (graph) graph.ctx.suspend().catch(() => {});
    }
    checkpoint();
  },
  error() {
    if (audio.getAttribute('src') && audio.error) {
      discardLookahead();
      error = 'Audio nelze přehrát (M4A/itag 140, ověř server a síť).';
      checkpoint();
    }
  },
};
function bindMediaEvents(media) {
  for (const [type, handle] of Object.entries(mediaEvents)) {
    // Late standby, pause and error events never change the active player.
    media.addEventListener(type, () => { if (media === audio && !handoffAudio) handle(); });
  }
}
bindMediaEvents(audio);
if ('mediaSession' in navigator) {
  for (const [k, f] of Object.entries({
    play: () => play().catch(() => {}),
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
// Confirm at the first usable media event. Keep the same track, seek and
// pause checks used by the worker's former polling loop.
function confirmHandoff(m, reply, receivedQueueRevision) {
  const expectedSeq = seq;
  const media = audio;
  const events = ['loadeddata', 'canplay', 'seeked', 'playing'];
  let timeout;
  function finish(value) {
    clearTimeout(timeout);
    for (const name of events) media.removeEventListener(name, check);
    if (checkHandoff === check) checkHandoff = null;
    if (m.confirm === 'receiver') {
      reply(value.error ? null : receiverState(m.receiverToken));
    } else if (m.confirm === 'summary') {
      const {queue, index, position, playing, ready, error} = value;
      reply({trackId:queue[index]?.id || '', index, position, playing, ready, error,
        ...(receivedQueueRevision && {receivedQueueRevision})});
    } else {
      reply(value);
    }
  }
  function check() {
    const v = snapshot();
    if (seq !== expectedSeq) {
      finish({ ...v, error: 'Skladba v Chrome se během přenosu změnila.' });
    } else if (v.error || (
      v.ready && v.index === m.index && v.queue[v.index]?.id === m.queue[m.index]?.id
      && Math.abs(v.position - m.position) <= (m.confirm === 'receiver' && m.paused ? 1.5 : 4)
      && v.playing === !m.paused && (m.confirm !== 'receiver' || receiverState(m.receiverToken)?.ready)
    )) {
      finish(v);
    }
  }
  checkHandoff = check;
  for (const name of events) media.addEventListener(name, check);
  timeout = setTimeout(() => finish({ ...snapshot(), error: 'Místní audio nepotvrdilo spuštění.' }), 22000);
  check();
}
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (s.id !== chrome.runtime.id || m?.target !== 'audio') return false;
  try {
    switch (m.action) {
      case 'state':
        if (m.handoff === 'summary') {
          reply(handoffState());
          return false;
        }
        if (m.handoff === 'full') {
          reply({ ...snapshot(), handoffRevision: handoffState().handoffRevision });
          return false;
        }
        if (m.summary === true) {
          reply(playerOverview(snapshot()));
          return false;
        }
        if (m.panelQueue === true) {
          const revision = queueRevision(), state = snapshot();
          reply({ ...(revision === m.knownQueueRevision ? playerOverview(state) : state),
            queueRevision:revision });
          return false;
        }
        break;
      case 'stopHandoff': {
        const now = handoffState(), expected = m.expected;
        if (!now.trackId || now.handoffRevision !== expected?.handoffRevision
            || now.trackId !== expected.trackId || now.index !== expected.index
            || now.playing !== expected.playing || !Number.isFinite(now.position) || now.position < 0) {
          reply({ stopped: false });
          return false;
        }
        if (!now.playing && !(Math.abs(now.position - expected.position) <= 1)) {
          reply({ stopped: false, positionChanged: true });
          return false;
        }
        // Run the check and stop together. A media key or ended event can
        // switch tracks between separate messages from the worker.
        stop();
        checkpoint();
        reply({ stopped: true });
        return false;
      }
      case 'prepareHandoffAudio':
        reply({prepared:prepareHandoffAudio(m)});
        return false;
      case 'discardHandoffAudio':
        discardHandoffAudio(m.token);
        reply({ok:true});
        return false;
      case 'receiverState':
        reply(receiverState(m.receiverToken));
        return false;
      case 'receiverControl': {
        const owned = receiverState(m.receiverToken);
        if (!owned || !m.command) { reply(null); return false; }
        const cmd = m.command;
        if (cmd.type === 'resume' || (cmd.type === 'toggle' && audio.paused)) {
          play().then(() => reply(receiverState(m.receiverToken)), () => reply(null));
          return true;
        }
        if (cmd.type === 'pause' || cmd.type === 'toggle') pauseAudio();
        else if (cmd.type === 'seek') {
          const time = Number.isSafeInteger(cmd.to) ? cmd.to : position() + cmd.d;
          if (Number.isFinite(time)) seekPosition(time);
        } else if (cmd.type === 'next') next();
        else if (cmd.type === 'previous') prev();
        else if (cmd.type === 'stop') { stop(); checkpoint(); }
        reply(receiverState(m.receiverToken));
        return false;
      }
      case 'playList': {
        const nextQueue = songs(m.queue);
        const loaded = !!handoffAudio && handoffAudio.token === m.warmToken
          && handoffAudio.profile === m.epoch && handoffAudio.id === nextQueue[m.index]?.id
          && !m.fx?.shuffle && !audio.error;
        stop(loaded);
        if (m.confirm === 'receiver' && typeof m.receiverToken === 'string'
            && /^[A-Za-z0-9_-]{20}$/.test(m.receiverToken)) receiverToken = m.receiverToken;
        if (epoch !== m.epoch) hasTrackLevel = false;
        epoch = m.epoch;
        fx = settings(m.fx);
        queue = nextQueue;
        index = Math.round(clamp(m.index, 0, queue.length - 1));
        if (m.restore) {
          restoreOriginalOrder(m.originalOrder);
          if (!fx.shuffle) setShuffle(false);
        } else if (fx.shuffle) setShuffle(true);
        // Record the accepted queue before playback can fill in track details.
        const receivedQueueRevision = m.queueReceipt === true && !original ? queueRevision() : '';
        start(index, m.position || 0, !!m.paused, loaded);
        if (m.confirm) {
          confirmHandoff(m, reply, receivedQueueRevision);
          return true;
        }
        break;
      }
      case 'toggle': {
        if (audio.paused) play().catch(() => {});
        else pauseAudio();
        break;
      }
      case 'fx': {
        const old = fx;
        fx = settings(m.fx);
        if (old.shuffle !== fx.shuffle || old.repeat !== fx.repeat) discardLookahead();
        if (old.shuffle !== fx.shuffle) setShuffle(fx.shuffle);
        configure();
        if (!old.norm && fx.norm) requestTrackInfo();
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
