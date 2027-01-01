// Chrome extensions do not expose the computer hostname. Keep a local ID instead.
export function deviceNameProvider(storage, makeId) {
  let pending;
  return function deviceName() {
    if (!pending) pending = (async () => {
      let { chromeDeviceId: id } = await storage.get('chromeDeviceId');
      if (typeof id !== 'string' || !/^[A-F0-9]{12}$/.test(id)) {
        id = makeId().replace(/-/g, '').slice(0, 12).toUpperCase();
        if (!/^[A-F0-9]{12}$/.test(id)) throw Error('Nelze vytvořit identifikátor zařízení.');
        await storage.set({ chromeDeviceId: id });
      }
      return '[ CHROME ] :: ' + id;
    })().catch(e => { pending = null; throw e; });
    return pending;
  };
}
