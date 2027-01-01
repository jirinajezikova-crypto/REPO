// Shared by all open views in one worker. Do not reuse metadata across account epochs.
export function createMetadataReader(now = Date.now) {
  const cache = new Map(), pending = new Map(), running = new Set();

  function peek(epoch, id) {
    const cached = cache.get(epoch + ':' + id);
    return cached && cached.until > now() ? cached.song : undefined;
  }

  async function readOne(epoch, id, lookup, signal, reuse) {
    if (signal?.aborted) return null;
    const cached = peek(epoch, id);
    if (cached) return cached;
    // Reuse only completed results, without extending their original TTL.
    const borrowed = reuse?.(id);
    if (borrowed) return borrowed;
    if (cached === null) return null;
    const key = epoch + ':' + id;
    let entry = pending.get(key);
    if (!entry) {
      const controller = new AbortController();
      const requestSignal = controller.signal;
      entry = {controller, subscribers:0};
      pending.set(key, entry);
      entry.task = (async () => {
        while (running.size >= 2 && !requestSignal.aborted) await Promise.race(running);
        if (requestSignal.aborted) return null;
        const active = Promise.resolve().then(() => lookup(id, requestSignal)).catch(() => null);
        running.add(active);
        try {
          const song = await active;
          if (requestSignal.aborted) return null;
          cache.delete(key);
          cache.set(key, {song, until: now() + (song ? 1800000 : 60000)});
          if (cache.size > 512) cache.delete(cache.keys().next().value);
          return song;
        } finally {
          running.delete(active);
        }
      })().finally(() => {
        if (pending.get(key) === entry) pending.delete(key);
      });
    }
    // Cancelling a view releases its wait. Other views can still use this fetch.
    entry.subscribers++;
    let cancel;
    const left = signal && new Promise(resolve => {
      cancel = () => resolve(null);
      signal.addEventListener('abort', cancel, {once:true});
    });
    try {
      return await (left ? Promise.race([entry.task, left]) : entry.task);
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel);
      if (--entry.subscribers === 0 && pending.get(key) === entry) {
        pending.delete(key);
        entry.controller.abort();
      }
    }
  }

  async function read(epoch, ids, lookup, signal, reuse) {
    const songs = new Array(ids.length);
    let next = 0;
    async function readLane() {
      while (!signal?.aborted && next < ids.length) {
        const i = next++;
        // Refill the slot when this lookup ends, independent of the other lane.
        songs[i] = await readOne(epoch, ids[i], lookup, signal, reuse);
      }
    }
    await Promise.all([readLane(), readLane()]);
    return signal?.aborted ? [] : songs.filter(Boolean);
  }
  return Object.assign(read, {peek});
}
