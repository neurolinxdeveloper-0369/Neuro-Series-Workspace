import { ROOM_PRESETS, getRoomImage } from '../../server/src/config/room-presets.ts';

export const HOME_ARTWORK_PATH = 'Rooms%20Images/Smart%20Home.png';

const bundledArtwork = new Map(
  [...ROOM_PRESETS.map(room => room.image_path), 'Rooms Images/Smart Home.png']
    .map(path => [path.toLowerCase(), path]),
);
const livingAreaNames = new Set(['hall', 'hallspace', 'hallspaces', 'livinghall', 'lounge']);
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

function storedArtworkPath(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return;
  let path = value.trim();
  try { path = decodeURIComponent(path); }
  catch { return; }
  // Only shipped room pictures are valid here; URLs and arbitrary paths are not.
  if (path.startsWith('//') || /[\\?#]/.test(path) || /^[a-z][a-z0-9+.-]*:/i.test(path)) return;
  path = path.replace(/^\//, '');
  if (path.startsWith('neuro-series/')) path = path.slice('neuro-series/'.length);
  if (path.startsWith('public/')) path = path.slice('public/'.length);
  const bundledPath = bundledArtwork.get(path.toLowerCase());
  return bundledPath ? encodePath(bundledPath) : undefined;
}

/** Ordered local artwork, so an image failure can fall through without losing the room card. */
export function getRoomArtworkCandidates(room: { name: string; image_path?: string | null }): string[] {
  const name = typeof room.name === 'string' ? room.name : '';
  const normalizedName = name.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const roomName = livingAreaNames.has(normalizedName) ? 'Living room' : name;
  const presetPath = getRoomImage(roomName);
  return [...new Set([
    storedArtworkPath(room.image_path),
    presetPath ? encodePath(presetPath) : undefined,
    HOME_ARTWORK_PATH,
  ].filter((path): path is string => Boolean(path)))];
}
