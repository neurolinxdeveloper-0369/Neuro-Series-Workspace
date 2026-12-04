import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { HARDWARE_ICON_METADATA, hardwareIconLabel, matchesHardwareIcon } from '../src/utils/iconLabels.ts';
import { ICON_ARTWORK } from '../server/src/config/icon-artwork.ts';

const source = await readFile(new URL('../src/utils/icons.ts', import.meta.url), 'utf8');
const files = [...source.matchAll(/"([^"\n]+\.png)"/g)].map(match=>match[1]);
const search = query => files.filter(filename=>matchesHardwareIcon(filename,query));

test('every original hardware PNG has a unique readable accessible name and reviewed tags',async()=>{
  const assets=(await readdir(new URL('../public/ICONS/',import.meta.url))).filter(name=>name.endsWith('.png')).sort();
  assert.equal(files.length,187);assert.equal(new Set(files).size,187);
  assert.deepEqual([...files].sort(),assets);assert.deepEqual(Object.keys(HARDWARE_ICON_METADATA).sort(),assets);
  const labels=files.map(hardwareIconLabel);assert.equal(new Set(labels).size,187);
  for(const filename of files){const metadata=HARDWARE_ICON_METADATA[filename];assert.ok(metadata.label.length>4);assert.doesNotMatch(metadata.label,/Screenshot|2026|removebg|\.png/);assert.ok(metadata.tags.length>=3);assert.equal(new Set(metadata.tags).size,metadata.tags.length);assert.ok(Object.isFrozen(metadata));assert.ok(Object.isFrozen(metadata.tags));}
});

test('all original filenames and pixels match the already committed artwork fingerprints',async()=>{
  assert.deepEqual(Object.keys(ICON_ARTWORK).sort(),[...files].sort());
  for(const filename of files){const bytes=await readFile(new URL('../public/ICONS/'+encodeURIComponent(filename),import.meta.url));const fingerprint=createHash('sha256').update(bytes).digest('hex').slice(0,12);assert.equal(fingerprint,ICON_ARTWORK[filename].version,filename+' original artwork changed');}
});

test('fan/light/socket/plug/AC/TV/heater/exhaust search resolves actual artwork rather than screenshot dates',()=>{
  for(const [query,label] of [['fan',/fan/i],['light',/light|lamp|bulb|chandelier|mirror|pendant|lantern|sconce|led strip|radiating bar/i],['socket',/socket|plug/i],['plug',/plug|socket|charging/i],['AC',/air conditioner|cooling/i],['TV',/television|monitor/i],['heater',/heater/i],['exhaust',/fan|hood/i]]){
    const matches=search(query);assert.ok(matches.length>0,query+' should find artwork');for(const filename of matches)assert.match(hardwareIconLabel(filename),label);
  }
  assert.equal(search('2026-09-01').length,0);assert.equal(search('Screenshot').length,0);assert.equal(search('not-a-real-appliance').length,0);
  assert.ok(search('AC').every(filename=>!hardwareIconLabel(filename).includes('Vacuum')),'AC must not accidentally match the letters in vacuum');
  assert.ok(search('light').every(filename=>hardwareIconLabel(filename)!=='Lightning bolt'),'Light must not match a power lightning symbol');
});

test('search supports case, accents, plural names and multiple appliance terms without widening unrelated categories',()=>{
  assert.ok(search('CÉILING FAN').length>0);assert.deepEqual(search('CÉILING FAN'),search('ceiling fan'));
  assert.deepEqual(search('fans'),search('fan'));assert.deepEqual(search('lights'),search('light'));assert.deepEqual(search('sockets'),search('socket'));
  assert.ok(search('exhaust fan').length>0);assert.ok(search('exhaust fan').every(filename=>/fan/i.test(hardwareIconLabel(filename))));
  assert.ok(search('air conditioner').some(filename=>/air conditioner/i.test(hardwareIconLabel(filename))));assert.ok(search('water heater').every(filename=>/Water heater/.test(hardwareIconLabel(filename))));
  assert.equal(search('fan heater').length,0);assert.equal(search('socket television').length,0);
  assert.ok(search('number one').every(filename=>/^Number one/.test(hardwareIconLabel(filename))));
});

test('empty searches retain the full inventory; unknown saved paths and prototype names stay safe and generic',()=>{
  assert.deepEqual(search(''),files);assert.deepEqual(search('   '),files);assert.equal(hardwareIconLabel('Power'),'Default power icon');assert.equal(matchesHardwareIcon('Power','fan'),false);assert.equal(matchesHardwareIcon('Power','power'),true);
  for(const filename of ['toString','constructor','__proto__','../../private.png','unknown.png']){assert.equal(hardwareIconLabel(filename),'Device icon');assert.equal(matchesHardwareIcon(filename,'fan'),false);}
});
