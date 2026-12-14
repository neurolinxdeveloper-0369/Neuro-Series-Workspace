import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_WATER_VESSELS, parseWaterTankConfig, parseWaterLevels, waterTankConfigId } from '../server/src/config/water-tank.ts';

const tank = (index = 1) => ({ id: `tank_${index}`, kind: 'tank', name: `Tank ${index}`, height_cm: 200 });
const sump = { id: 'sump_1', kind: 'sump', name: 'Sump 1', height_cm: 150 };
const config = vessels => ({ version: 1, vessels });

test('TNK configuration supports a tank alone, optional sumps and more than five sensors', () => {
  assert.deepEqual(parseWaterTankConfig(config([tank()])), config([tank()]));
  assert.deepEqual(parseWaterTankConfig(config([tank(), sump])), config([tank(), sump]));
  const vessels = Array.from({ length: MAX_WATER_VESSELS }, (_, index) => tank(index + 1));
  assert.equal(parseWaterTankConfig(config(vessels)).vessels.length, 16);
  assert.equal(parseWaterTankConfig(config([...vessels, tank(17)])), null);
});

test('heights, stable sensor IDs and names must be valid before any configuration can be sent', () => {
  for (const height_cm of [undefined, null, '', '200', 0, -1, NaN, Infinity, 10001]) {
    assert.equal(parseWaterTankConfig(config([{ ...tank(), height_cm }])), null);
  }
  for (const vessel of [{ ...tank(), id: 'sump_1' }, { ...tank(), id: '__proto__' },
    { ...tank(), id: 'tank_0' }, { ...tank(), name: ' ' }, { ...tank(), name: 'x'.repeat(41) },
    { ...tank(), name: 'Tank\n1' }, { ...tank(), unknown: true }]) {
    assert.equal(parseWaterTankConfig(config([vessel])), null);
  }
  for (const value of [null, {}, config([]), config([sump]), config([tank(), tank()]),
    { ...config([tank()]), pump: true }, { ...config([tank()]), version: 2 }]) {
    assert.equal(parseWaterTankConfig(value), null);
  }
  assert.equal(parseWaterTankConfig(config([{ ...tank(), name: ' Roof tank ', height_cm: 210.5 }])).vessels[0].name, 'Roof tank');
});

test('hardware percentages remain exact, including zero and intermediate values rather than fixed bands', () => {
  for (const level of [0, 10, 15, 20, 30, 35, 35.5, 75, 78, 100]) {
    assert.deepEqual(parseWaterLevels({ tank_1: level }, config([tank()])), { tank_1: level });
  }
  assert.deepEqual(parseWaterLevels({ tank_1: 35, sump_1: 78 }, config([tank(), sump])), { tank_1: 35, sump_1: 78 });
});

test('unknown sensors and invalid readings never invent a zero; explicit null clears a failed sensor reading', () => {
  for (const value of [-1, 101, NaN, Infinity, '35', false, {}, []]) {
    assert.equal(parseWaterLevels({ tank_1: value }, config([tank()])), null);
  }
  assert.deepEqual(parseWaterLevels({ tank_1: null, sump_1: 45, tank_2: 80 }, config([tank()])), { tank_1: null });
  assert.equal(parseWaterLevels({ tank_1: 35 }, null), null);
  assert.equal(parseWaterLevels({ sump_1: 35 }, config([tank()])), null);
});

test('the calibration tag changes with vessel heights or identity, while renamed labels keep the same calibration', () => {
  const original = config([tank(), sump]);
  assert.equal(waterTankConfigId(original), 'tnk1:tank_1=200;sump_1=150');
  assert.equal(waterTankConfigId(config([{ ...tank(), name: 'Renamed' }, sump])), waterTankConfigId(original));
  assert.notEqual(waterTankConfigId(config([{ ...tank(), height_cm: 201 }, sump])), waterTankConfigId(original));
  assert.notEqual(waterTankConfigId(config([tank(2), sump])), waterTankConfigId(original));
  assert.equal(waterTankConfigId(null), null);
});
