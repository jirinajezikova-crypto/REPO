export function deviceEntries(localName, kodiDevices, receivers) {
  return [{value:'', label:localName || '[ CHROME ]'}].concat(
    (kodiDevices || []).map(d => ({value:'kodi:' + d.id, label:d.name + ' · Kodi (ručně)'})),
    (receivers || []).map(d => ({value:(d.kind === 'tv' ? 'tv:' : 'cast:') + d.id,
      label:d.name + (d.kind === 'tv' ? ' · Samsung TV' : ' · TubeHaus')}))
  );
}

export function parseDevice(value) {
  if (value === '') return {kind:'local', id:''};
  const match = /^(kodi|cast|tv):(.+)$/.exec(value || '');
  if (!match) return {kind:'invalid', id:''};
  return {kind:match[1] === 'cast' ? 'receiver' : match[1], id:match[2]};
}
