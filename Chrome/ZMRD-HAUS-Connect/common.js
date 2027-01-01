export const BASE = 'https://yt.south-fork.uk';
export const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  treble: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  vocal: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1],
  pop: [-1, 1, 2, 3, 2, 0, -1, -1, 0, 1],
  rock: [4, 3, 2, 0, -1, -1, 1, 2, 3, 4],
  jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
  classical: [3, 2, 1, 0, 0, 0, -1, -1, 1, 2],
  electronic: [5, 4, 1, 0, -2, 1, 0, 1, 4, 5],
  acoustic: [3, 3, 2, 1, 1, 1, 2, 2, 2, 1],
  hiphop: [5, 4, 2, 3, -1, -1, 1, 0, 1, 2],
  speech: [-4, -3, -1, 1, 3, 4, 4, 2, 0, -2],
};
export const DEFAULT = {
  eq: false,
  preset: 'flat',
  gains: Array(10).fill(0),
  width: 100,
  balance: 0,
  night: false,
  norm: true,
  fade: 0,
  volume: 0.8,
  repeat: 'off',
  shuffle: false,
  speed: 1,
  pitch: true,
};
export const clamp = (v, min, max) => Math.min(max, Math.max(min, Number.isFinite(+v) ? +v : min));
export const validId = (id) => typeof id === 'string' && /^[\w-]{11}$/.test(id);
const musicImage = /^https:\/\/(lh3\.googleusercontent\.com|yt3\.googleusercontent\.com|yt3\.ggpht\.com)((?:\/[A-Za-z0-9._-]+)+(?:=[A-Za-z0-9-]+)?)$/i;
export function musicArt(value) {
  if (typeof value !== 'string' || value.length > 500 || /[\x00-\x20\x7f]/.test(value)) return '';
  const match = musicImage.exec(value);
  if (!match || match[2].split('/').some(part => part === '.' || part === '..')) return '';
  return 'https://' + match[1].toLowerCase() + match[2];
}
export const musicArtPath = '/api/p/yt/music/img?u=';
const imageDimensions = /=(?:w([1-9][0-9]{0,3})-h([1-9][0-9]{0,3})|s([1-9][0-9]{0,3}))(?=-|$)/;
export function artworkURL(track, maxEdge) {
  if (!validId(track?.id)) return '';
  let art = musicArt(track?.art);
  if (Number.isInteger(maxEdge) && maxEdge > 0) {
    art = art.replace(imageDimensions, (dimensions, w, h, s) => {
      const largest = Math.max(+(w || s), +(h || s));
      if (largest <= maxEdge) return dimensions;
      // Resize only the explicit dimensions; keep the aspect ratio and crop options.
      return s ? `=s${maxEdge}` : `=w${Math.max(1, Math.floor(w * maxEdge / largest))}`
        + `-h${Math.max(1, Math.floor(h * maxEdge / largest))}`;
    });
  }
  return art ? BASE + musicArtPath + encodeURIComponent(art) : '';
}
export function thumbnailURL(track) {
  return validId(track?.id) ? BASE + '/vi/' + track.id + '/mqdefault.jpg' : '';
}
export function songs(a) {
  return (Array.isArray(a) ? a : [])
    .map((s) => (typeof s === 'string' ? { id: s } : s))
    .filter((s) => s && validId(s.id || s.videoId))
    .map((s) => {
      const id = s.id || s.videoId;
      const art = musicArt(s.art);
      return {
        id,
        title: String(s.title || id),
        artist: String(s.artist || s.author || ''),
        len: Math.max(0, Number(s.len || s.lengthSeconds || s.duration) || 0),
        ...(art && {art}),
      };
    });
}
export function playerOverview(state) {
  if (!state) return null;
  const {queue, index, position, duration, playing, ready, error} = state;
  const full = Array.isArray(queue);
  return {
    index, position, duration, playing, ready, error,
    track: state.track ?? (full ? queue[index] || null : null),
    queueSize: full ? queue.length : state.queueSize ?? 0,
  };
}
export function settings(x = {}) {
  return {
    ...DEFAULT,
    ...x,
    gains: Array.from({ length: 10 }, (_, i) => clamp(x.gains?.[i] ?? 0, -12, 12)),
    width: clamp(x.width ?? 100, 0, 200),
    balance: clamp(x.balance ?? 0, -100, 100),
    fade: clamp(x.fade ?? 0, 0, 10),
    volume: clamp(x.volume ?? 0.8, 0, 1),
    speed: clamp(x.speed ?? 1, 0.5, 2),
    repeat: ['off', 'all', 'one'].includes(x.repeat) ? x.repeat : 'off',
  };
}
