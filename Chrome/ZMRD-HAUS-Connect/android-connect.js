import { validId } from './common.js';

const base = '/api/p/yt/cast/';
export const samsungCastId = 'zmrdSamsungJ6200';
export const validReceiver = id => typeof id === 'string' && /^[a-z0-9_-]{8,64}$/i.test(id);
const handoffId = /^[a-z0-9_-]{20}$/i;
const reportRevision = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

export async function receivers(read, {selfId = '', includeSamsung = false} = {}) {
  const answer = await read(base + 'devices');
  const devices = Array.isArray(answer.devices) ? answer.devices : [];
  const seen = new Set();
  return devices.filter(d => validReceiver(d?.id) && d.id !== selfId
    && (d.id !== samsungCastId || (includeSamsung && d.tv === true))
    && d.mine === true && d.remote === true && d.music === true)
    .filter(d => { if (seen.has(d.id)) return false; seen.add(d.id); return true; })
    .map(d => ({id:d.id, name:typeof d.name === 'string' && d.name.trim().slice(0,40) || 'TubeHaus přijímač',
      ...(d.id === samsungCastId && {kind:'tv'})}));
}

export function queueCommand(p) {
  if (p?.truncated || p?.queue?.length > 500)
    throw Error('Přijímač může převzít nejvýše 500 skladeb.');
  if (!Array.isArray(p?.queue) || !Number.isSafeInteger(p.index) || !p.queue[p.index]
      || !p.queue.every(song => validId(song?.id)) || typeof p.playing !== 'boolean'
      || !Number.isFinite(p.position) || p.position < 0 || p.position >= 86401)
    throw Error('Přenos vyžaduje aktuální hudební frontu TUBEHAUS.');
  return {type:'music', queue:p.queue.map(song => song.id), index:p.index,
    t:Math.floor(p.position), paused:!p.playing};
}

function statePath(id, handoff, after = null) {
  return base + 'state?' + new URLSearchParams({id, ...(handoff && {handoff}), ...(after !== null && {after})});
}

export function send(read, id, cmd, state, from = '[ CHROME ]') {
  const watched = state
    ? {watch:true,cursor:{v:state.id,index:state.index,size:state.size}}
    : {};
  return read(base + 'send', {to:id, from, cmd, ...watched});
}

function readState(now) {
  if (!now || now.music !== true || !validId(now.v) || !Number.isSafeInteger(now.index)
      || !Number.isSafeInteger(now.size) || now.index < 0 || now.index >= now.size || now.size > 500
      || !Number.isFinite(now.pos) || now.pos < 0 || !Number.isFinite(now.len) || now.len <= 0
      || typeof now.playing !== 'boolean' || typeof now.ended !== 'boolean') return null;
  return {id:now.v, title:typeof now.title === 'string' ? now.title.slice(0,200) : '',
    position:now.pos / 1000, duration:now.len / 1000, index:now.index, size:now.size,
    playing:now.playing, ended:now.ended};
}

export async function receiverState(read, id) {
  return (await receiverReport(read, id)).state;
}

export async function receiverReport(read, id, after = null) {
  const answer = await read(statePath(id,undefined,after));
  return {state:readState(answer.now), age:Number.isSafeInteger(answer.age) && answer.age >= 0 ? answer.age : null,
    revision:reportRevision(answer.revision)};
}

export async function confirm(read, id, handoff, command, sentAt, signal) {
  if (typeof handoff !== 'string' || !handoffId.test(handoff))
    throw Error('Server nevrátil potvrzovací ID. Použij server s podporou předání přijímači.');
  const path = statePath(id, handoff);
  for (;;) {
    signal.throwIfAborted();
    const began = performance.now();
    const answer = await read(path);
    signal.throwIfAborted();
    if (answer.pending === true && answer.now === null) {
      // Long polling already waits on the server. Back off if an intermediary answers immediately.
      if (performance.now() - began < 125) await new Promise(resolve => setTimeout(resolve, 125));
      continue;
    }
    const now = readState(answer.now);
    const delta = now?.position - command.t;
    const lead = command.paused ? 0 : (performance.now() - sentAt) / 1000;
    if (answer.now?.handoff !== handoff || !now || now.ended || now.index !== command.index
        || now.size !== command.queue.length || now.id !== command.queue[command.index]
        || now.playing !== !command.paused || delta < -1.5 || delta > 1.5 + lead)
      throw Error('Přijímač nepotvrdil správnou skladbu, pozici nebo stav přehrávání.');
    return now;
  }
}

export function control(type, position) {
  if (['pause','resume','next','previous'].includes(type)) return {type};
  if (type === 'back' || type === 'forward') return {type:'seek', d:type === 'back' ? -15 : 15};
  if (type === 'seek' && Number.isSafeInteger(position) && position >= 0 && position <= 86400)
    return {type:'seek',to:position};
  throw Error('Neznámý příkaz přijímače.');
}

export const sameCursor = (a,b) => !!a && !!b && a.id === b.id && a.index === b.index && a.size === b.size;

export function alreadyApplied(command, state) {
  return (command.type === 'pause' && state.playing === false) ||
    (command.type === 'resume' && state.playing === true);
}

function observed(command, before, after, age, elapsed) {
  if (!after || after.size !== before.state.size || after.ended && command.type !== 'seek') return false;
  const original = before.state;
  if (command.type === 'next')
    return after.index > original.index || original.index === original.size-1 && after.index === 0 && original.index !== 0;
  if (command.type === 'previous')
    return after.index < original.index || original.index === 0 && after.index === original.size-1 && after.index !== 0
      || sameCursor(original,after) && after.position + age / 1000 < Math.min(2.5, original.position - 1);
  if (!sameCursor(original,after)) return false;
  if (command.type !== 'seek') return alreadyApplied(command,after);
  const oldAge = original.playing ? Math.min(before.age || 0,2500) / 1000 : 0;
  const requested = command.to ?? original.position + oldAge + command.d;
  const target = Math.max(0,Math.min(original.duration,requested));
  // An absolute command names a whole second. Don't treat an unchanged
  // paused snapshot one second away as confirmation. Relative controls
  // also depend on the clock estimate in the earlier phone report.
  const tolerance = command.to !== undefined ? .65 : 1.5;
  return after.position >= target - tolerance &&
    after.position <= target + tolerance + (after.playing ? Math.max(0,elapsed-age) / 1000 : 0);
}

function waitForControl(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, {once:true});
  });
}

export async function confirmControl(read, id, command, before, sentAt, signal, after) {
  let wait = 125;
  let rapidReports = 0;
  let revision = reportRevision(after);
  for (;;) {
    signal.throwIfAborted();
    const watching = revision !== null;
    const requestedAt = performance.now();
    const answer = await receiverReport(read, id, revision);
    const receivedAt = performance.now();
    signal.throwIfAborted();
    if (watching) {
      if (answer.revision === null) {
        // An older endpoint can ignore the query. Read its state normally
        // without repeating the command.
        revision = null;
        continue;
      }
      const advanced = answer.revision > revision;
      if (advanced) {
        revision = answer.revision;
        const elapsed = receivedAt - sentAt;
        if (answer.age !== null && answer.age <= elapsed &&
            observed(command,before,answer.state,answer.age,elapsed))
          return answer.state;
      }
      if (receivedAt - requestedAt >= 125) {
        rapidReports = 0;
        continue;
      }
      // A new report might arrive while we wait. Re-arm the server watch
      // immediately when it has advanced; cap bursts of instant replies.
      if (advanced && rapidReports < 4) {
        rapidReports++;
        continue;
      }
    } else {
      // With an older server, network time cannot make a report taken
      // before the command count as confirmation.
      const elapsed = requestedAt - sentAt;
      if (answer.age !== null && answer.age <= elapsed &&
          observed(command,before,answer.state,answer.age,elapsed))
        return answer.state;
    }
    await waitForControl(wait, signal);
    rapidReports = 0;
    wait = Math.min(425, Math.round(wait * 1.5));
  }
}
