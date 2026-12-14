import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { test } from 'node:test';
import { HOME_ARTWORK_PATH, getRoomArtworkCandidates } from '../src/utils/roomArtwork.ts';
import { ROOM_PRESETS } from '../server/src/config/room-presets.ts';

const living = 'Rooms%20Images/Living%20Room.png';
const kitchen = 'Rooms%20Images/Kitchen.png';

test('Living Room has bundled artwork when API image metadata is absent, null or empty', () => {
  for (const room of [
    { name: 'Living room' }, { name: 'LivingRoom', image_path: null },
    { name: ' LIVING ROOM ', image_path: '' },
  ]) assert.deepEqual(getRoomArtworkCandidates(room), [living, HOME_ARTWORK_PATH]);
});

test('Hall spaces and lounge names reuse the bundled living-area picture', () => {
  for (const name of ['Hall', 'Hall space', 'Hall spaces', 'Living hall', 'Lounge']) {
    assert.deepEqual(getRoomArtworkCandidates({ name }), [living, HOME_ARTWORK_PATH]);
  }
});

test('a valid stored picture takes priority while keeping name and home recovery candidates distinct', () => {
  assert.deepEqual(getRoomArtworkCandidates({ name: 'Living room', image_path: 'Rooms Images/Kitchen.png' }),
    [kitchen, living, HOME_ARTWORK_PATH]);
  assert.deepEqual(getRoomArtworkCandidates({ name: 'Kitchen', image_path: 'Rooms Images/Kitchen.png' }),
    [kitchen, HOME_ARTWORK_PATH]);
});

test('raw, encoded and deployment-prefixed room paths resolve to one correctly encoded asset URL', () => {
  for (const image_path of [
    'Rooms Images/Kitchen.png', 'Rooms%20Images/Kitchen.png',
    '/Rooms Images/Kitchen.png', '/public/Rooms Images/Kitchen.png',
    'public/Rooms%20Images/Kitchen.png', '/neuro-series/Rooms%20Images/Kitchen.png',
    '/neuro-series/public/Rooms Images/Kitchen.png', '/neuro-series%2Fpublic%2FRooms%20Images%2FKitchen.png',
    'rooms images/kitchen.png',
  ]) {
    const paths = getRoomArtworkCandidates({ name: 'Living room', image_path });
    assert.deepEqual(paths, [kitchen, living, HOME_ARTWORK_PATH], image_path);
    assert.equal(paths.some(path => /%2520/i.test(path)), false, image_path);
  }
});

test('unrecognized or unsafe metadata falls back to the existing room artwork', () => {
  for (const image_path of [
    'https://example.test/Rooms Images/Kitchen.png', '//example.test/Rooms Images/Kitchen.png',
    'javascript:alert(1)', '../Rooms Images/Kitchen.png', '/public/../Rooms Images/Kitchen.png',
    '/unknown/Rooms Images/Kitchen.png', 'Rooms Images/Not Shipped.png',
    'Rooms Images/Kitchen.png?token=private', 'Rooms Images/Kitchen.png#fragment',
    'Rooms%20Images/Kitchen%ZZ.png', 'Rooms Images\\Kitchen.png',
  ]) assert.deepEqual(getRoomArtworkCandidates({ name: 'Hall', image_path }), [living, HOME_ARTWORK_PATH], image_path);
});

test('custom rooms keep a generic image and may retain a valid stored bundled picture', () => {
  assert.deepEqual(getRoomArtworkCandidates({ name: 'Custom workshop' }), [HOME_ARTWORK_PATH]);
  assert.deepEqual(getRoomArtworkCandidates({ name: 'Custom workshop', image_path: 'Rooms Images/Kitchen.png' }),
    [kitchen, HOME_ARTWORK_PATH]);
  assert.deepEqual(getRoomArtworkCandidates({ name: 'Custom workshop', image_path: '/public/Rooms%20Images/Smart%20Home.png' }),
    [HOME_ARTWORK_PATH]);
});

test('every preset and recovery image resolves to a picture actually shipped with the app', async () => {
  const candidates = new Set([HOME_ARTWORK_PATH]);
  for (const room of [...ROOM_PRESETS, { name: 'Hall' }, { name: 'Custom workshop' }]) {
    for (const candidate of getRoomArtworkCandidates(room)) candidates.add(candidate);
  }
  for (const candidate of candidates) {
    await access(new URL('../public/' + candidate, import.meta.url));
  }
});
