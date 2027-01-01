import {validId} from './common.js';

export const receiverPort = 'tubehaus-music-receiver';
const base = '/api/p/yt/cast/';
const tokenRe = /^[A-Za-z0-9_-]{20}$/;
const controls = new Set(['toggle', 'pause', 'resume', 'seek', 'stop', 'next', 'previous']);

export function parseOffer(cmd) {
  if (cmd?.type !== 'music' || typeof cmd.handoff !== 'string' || !tokenRe.test(cmd.handoff)
      || !Array.isArray(cmd.queue) || cmd.queue.length < 1 || cmd.queue.length > 500
      || !cmd.queue.every(validId) || !Number.isSafeInteger(cmd.index) || !cmd.queue[cmd.index]
      || !Number.isSafeInteger(cmd.t) || cmd.t < 0 || cmd.t > 86400 || typeof cmd.paused !== 'boolean') return null;
  return {token:cmd.handoff, ids:cmd.queue, index:cmd.index, seconds:cmd.t, paused:cmd.paused,
    receivedAt:performance.now()};
}

export function readyReceipt(offer, state) {
  if (!offer || !state || state.token !== offer.token || state.ready !== true || state.ended !== false
      || !Number.isFinite(state.duration) || state.duration <= 0 || !Number.isFinite(state.position)
      || state.id !== offer.ids[offer.index] || state.index !== offer.index || state.size !== offer.ids.length
      || state.playing !== !offer.paused) return false;
  const elapsed = (performance.now() - offer.receivedAt) / 1000;
  const delta = state.position - offer.seconds;
  return elapsed < 25 && delta >= -1.5 && delta <= 1.5 + (offer.paused ? 0 : elapsed);
}

export function parseControl(cmd) {
  if (!controls.has(cmd?.type)) return null;
  if (cmd.type !== 'seek') return {type:cmd.type};
  if (Number.isSafeInteger(cmd.to) && cmd.to >= 0 && cmd.to <= 86400) return {type:'seek', to:cmd.to};
  if (Number.isSafeInteger(cmd.d) && Math.abs(cmd.d) <= 3600) return {type:'seek', d:cmd.d};
  return null;
}

function statePayload(did, state, offer) {
  if (!state || !validId(state.id) || typeof state.playing !== 'boolean' || typeof state.ended !== 'boolean'
      || !Number.isFinite(state.position) || !Number.isFinite(state.duration) || state.duration <= 0
      || !Number.isSafeInteger(state.index) || !Number.isSafeInteger(state.size)
      || state.index < 0 || state.index >= state.size || state.size > 500) return {id:did};
  return {id:did, v:state.id, title:state.title || '', pos:Math.round(state.position * 1000),
    len:Math.round(state.duration * 1000), playing:state.playing, ended:state.ended,
    music:true, index:state.index, size:state.size,
    ...(readyReceipt(offer, state) && {handoff:offer.token})};
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Two independent channels: a long poll for commands and compact reports for the current audio document. */
export async function runReceiver(scope, hooks) {
  const {id, signal, read} = scope, name = scope.name || '[ CHROME ]';
  let since = -1, offer, confirmed, latest = {}, tail = Promise.resolve(), failures = 0;
  const report = () => {
    // Serial writes keep a delayed status from overwriting a newer confirmation.
    const wanted = offer;
    tail = tail.catch(() => {}).then(async () => {
      if (signal.aborted || wanted !== offer) return;
      const value = await hooks.state(wanted?.token);
      if (signal.aborted || wanted !== offer || (wanted && confirmed !== wanted)) return;
      const body = statePayload(id, value, wanted);
      const stable = JSON.stringify(body);
      if (!body.playing && stable === latest.text) return body.handoff === wanted?.token;
      await read(base + 'state', {body, timeout:5000});
      latest = {text:stable};
      return body.handoff === wanted?.token;
    });
    return tail.catch(() => {});
  };
  const timer = setInterval(() => {
    if (offer && confirmed === offer) report();
  }, 2000);
  signal.addEventListener('abort', () => clearInterval(timer), {once:true});
  try {
    while (!signal.aborted) {
      const query = new URLSearchParams({id, since, name, remote:'1', music:'1'});
      try {
        const response = await read(base + 'wait?' + query, {timeout:28000});
        if (signal.aborted) break;
        if (!Number.isSafeInteger(response?.seq) || !Array.isArray(response.cmds)) throw Error('Neplatná odpověď serveru.');
        if (since === -1) {
          const list = await read(base + 'devices', {timeout:5000});
          if (!list?.devices?.some?.(d => d.id === id && d.mine === true && d.remote === true && d.music === true)) {
            hooks.notice('Server nepovolil hudební příjem pro Chrome.');
            return;
          }
          hooks.notice('Chrome čeká na hudbu ze stejného účtu.');
        }
        if (response.seq < since) {
          since = -1;
          continue;
        }
        since = response.seq;
        failures = 0;
        for (const entry of response.cmds) {
          if (signal.aborted) break;
          const request = parseOffer(entry?.cmd);
          if (request) {
            offer = request;
            confirmed = null;
            latest = {};
            hooks.notice('Chrome načítá předanou frontu…');
            // Serialize staging with local commands, but let readiness wait
            // independently. The next server command may supersede this offer.
            const prepared = await hooks.start(request).catch(() => null);
            Promise.resolve(prepared?.ready).catch(() => null).then(state => {
              if (signal.aborted || offer !== request) return;
              if (!readyReceipt(request, state)) {
                hooks.notice('Chrome nepotvrdil načtení zvuku.');
                return;
              }
              confirmed = request;
              report().then(sent => {
                if (sent && !signal.aborted && offer === request)
                  hooks.notice('Fronta byla přijata v Chrome.');
              });
            });
          } else {
            const control = parseControl(entry?.cmd);
            if (control && offer && confirmed === offer) {
              await hooks.control(offer.token, control).catch(() => null);
              await report();
            }
          }
        }
        // Old or mocked servers may answer an empty wait immediately.
        if (!response.cmds.length) await sleep(100);
      } catch (error) {
        if (signal.aborted) break;
        if ([401,403,404].includes(error.status)) {
          hooks.notice('Příjem hudby není na tomto serveru nebo účtu dostupný.');
          return;
        }
        failures++;
        hooks.notice('Spojení s TubeHaus se obnovuje…');
        await sleep(Math.min(5000, 350 * 2 ** Math.min(failures,4)));
      }
    }
  } finally {
    clearInterval(timer);
  }
}
