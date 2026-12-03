import assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { once } from 'node:events';
import { test } from 'node:test';
import { MqttClient } from 'mqtt';
import mqttPacket from 'mqtt-packet';
import { GatePulseTransport } from '../dist/modules/mqtt/gate-pulse-transport.js';

const waitFor = async predicate => {
  const deadline = Date.now() + 2000;
  while (!predicate()) { if (Date.now() >= deadline) throw new Error('In-memory MQTT condition timed out'); await new Promise(resolve => setTimeout(resolve, 2)); }
};
const state = packet => JSON.parse(packet.payload.toString()).payload?.['1'];

// Exercise the installed MQTT.js store/reconnect implementation. This Duplex
// parses and replies to MQTT packets entirely in memory; it opens no sockets.
async function fixture(context, { pulseMs = 1500, messageIdProvider, protocolVersion = 4, reconnectPeriod = 0 } = {}) {
  const connections = [], publishes = [], errors = [];
  const transport = new GatePulseTransport(id => `devices/${id}/set`, pulseMs);
  const client = new MqttClient(() => {
    const connection = { stream: null, index: connections.length };
    const parser = mqttPacket.parser({ protocolVersion });
    const stream = new Duplex({ read() {}, write(chunk, _encoding, callback) { parser.parse(chunk); callback(); } });
    connection.stream = stream; connections.push(connection);
    parser.on('packet', packet => {
      if (packet.cmd === 'connect') queueMicrotask(() => { if (!stream.destroyed) stream.push(mqttPacket.generate({ cmd: 'connack', sessionPresent: false, returnCode: 0, reasonCode: 0 }, { protocolVersion })); });
      if (packet.cmd === 'publish') publishes.push({ packet, connection });
      if (packet.cmd === 'disconnect') stream.destroy();
    });
    return stream;
  }, { clean: true, reconnectPeriod, connectTimeout: 1000, keepalive: 0, outgoingStore: transport.outgoingStore,
    ...(messageIdProvider ? { messageIdProvider } : {}), protocolVersion });
  client.on('error', error => errors.push(error));
  transport.bind(client);
  await once(client, 'connect');
  context.after(async () => { await new Promise(resolve => client.end(true, {}, resolve)); });
  const ack = (entry, { reasonCode, current = false } = {}) => {
    const stream = current ? connections.at(-1).stream : entry.connection.stream;
    if (!stream.destroyed) stream.push(mqttPacket.generate({ cmd: 'puback', messageId: entry.packet.messageId, ...(reasonCode === undefined ? {} : { reasonCode }) }, { protocolVersion }));
  };
  const disconnect = async () => { const closed = once(client, 'close'); connections.at(-1).stream.destroy(); await closed; };
  const reconnect = async () => { client.reconnect({ outgoingStore: transport.outgoingStore, incomingStore: client.incomingStore }); await waitFor(() => connections.length > 1); };
  return { transport, client, connections, publishes, errors, ack, disconnect, reconnect };
}

test('dedicated publisher preserves on/off wire, sends ON once and releases interlock only after OFF broker ACK', async context => {
  const h = await fixture(context); const send = h.transport.createPublisher('test-gate');
  assert.throws(() => h.transport.createPublisher('gate\n'), /Invalid gate device/);
  const on = send(true); await waitFor(() => h.publishes.length === 1);
  const packet = h.publishes[0].packet; const envelope = JSON.parse(packet.payload.toString());
  assert.equal(packet.topic, 'devices/test-gate/set'); assert.equal(packet.qos, 1); assert.equal(packet.retain, false);
  assert.deepEqual(Object.keys(envelope).sort(), ['v', 'ts', 'msgId', 'payload'].sort());
  assert.equal(envelope.v, 1); assert.match(envelope.msgId, /^gatepulse_on_/); assert.deepEqual(envelope.payload, { '1': true });
  h.ack(h.publishes[0]); await on; assert.equal(h.transport.isPending('test-gate'), true);
  const off = send(false); await waitFor(() => h.publishes.length === 2);
  assert.equal(state(h.publishes[1].packet), false); assert.equal(h.transport.isPending('test-gate'), true);
  h.ack(h.publishes[1]); await off; assert.equal(h.transport.isPending('test-gate'), false);
  await assert.rejects(send(true), /cannot send ON again/); assert.equal(h.publishes.length, 2);
  const generic = h.client.publishAsync('devices/other/set', JSON.stringify({ msgId: 'ordinary-command', payload: { '1': true } }), { qos: 1 });
  await waitFor(() => h.publishes.length === 3); h.ack(h.publishes[2]); await generic;
  assert.deepEqual(h.errors, []);
});

test('link loss cancels unacknowledged ON and reconnect recovers OFF only, including a late ON ACK', async context => {
  const h = await fixture(context, { reconnectPeriod: 10 }); const send = h.transport.createPublisher('test-gate');
  const on = send(true); await waitFor(() => h.publishes.length === 1); const oldOn = h.publishes[0];
  await h.disconnect(); await assert.rejects(on, /removed|cancelled/i);
  assert.equal(h.transport.isPending('test-gate'), true);
  assert.throws(() => h.transport.createPublisher('test-gate'), /cleanup/);
  const off = send(false); await waitFor(() => h.connections.length >= 2);
  await waitFor(() => h.publishes.some(entry => entry.connection.index === 1));
  const recovered = h.publishes.filter(entry => entry.connection.index === 1);
  assert.deepEqual(recovered.map(entry => state(entry.packet)), [false]);
  h.ack(oldOn, { current: true }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.transport.isPending('test-gate'), true);
  h.ack(recovered[0]); await off; await waitFor(() => !h.transport.isPending('test-gate'));
  assert.equal(h.publishes.filter(entry => state(entry.packet) === true).length, 1);
});

test('ON deferred by MQTT message-ID exhaustion is rejected before initial wire write after OFF intent', async context => {
  let available = true, last = 0;
  const messageIdProvider = { allocate() { return available ? ++last : null; }, getLastAllocated() { return last; }, register() { return true; }, deallocate() {}, clear() {} };
  const h = await fixture(context, { messageIdProvider });
  const generic = h.client.publishAsync('ordinary/topic', 'ordinary', { qos: 1 }); await waitFor(() => h.publishes.length === 1);
  available = false;
  const send = h.transport.createPublisher('test-gate'); const on = send(true); const off = send(false);
  assert.equal(h.publishes.length, 1); assert.equal(h.transport.isPending('test-gate'), true);
  available = true; h.ack(h.publishes[0]); await generic;
  await waitFor(() => h.publishes.length === 2);
  assert.equal(state(h.publishes[1].packet), false);
  await assert.rejects(on, /removed|expired/i);
  h.ack(h.publishes[1]); await off;
  assert.equal(h.transport.isPending('test-gate'), false);
  assert.equal(h.publishes.some(entry => entry.packet.topic === 'devices/test-gate/set' && state(entry.packet) === true), false);
});

test('a reconnect snapshot captured before cancellation cannot revive ON after OFF ACK removes its registration', async context => {
  const h = await fixture(context); const send = h.transport.createPublisher('test-gate'); const on = send(true);
  await waitFor(() => h.publishes.length === 1); const oldPacket = h.publishes[0].packet;
  const captured = h.transport.outgoingStore.createStream(); captured.read(0);
  const off = send(false); await assert.rejects(on, /removed/i); await waitFor(() => h.publishes.length === 2);
  h.ack(h.publishes[1]); await off; assert.equal(h.transport.isPending('test-gate'), false);
  assert.equal(captured.read(1), null); captured.destroy();
  let rejected;
  h.transport.outgoingStore.put({ ...oldPacket, messageId: 60000 }, error => { rejected = error; });
  assert.match(rejected.message, /expired/);
});

test('expiry itself cancels unacknowledged ON and starts idempotent OFF cleanup without a client timer', async context => {
  const h = await fixture(context, { pulseMs: 25 }); const send = h.transport.createPublisher('test-gate'); const on = send(true);
  await waitFor(() => h.publishes.length >= 2); await assert.rejects(on, /removed/i);
  assert.deepEqual(h.publishes.map(entry => state(entry.packet)), [true, false]);
  const off = send(false); h.ack(h.publishes[1]); await off; assert.equal(h.transport.isPending('test-gate'), false);
});

test('a rejected OFF keeps the interlock and only OFF recovers on the next broker connection', async context => {
  const h = await fixture(context, { protocolVersion: 5 }); const send = h.transport.createPublisher('test-gate');
  const on = send(true); await waitFor(() => h.publishes.length === 1); h.ack(h.publishes[0]); await on;
  const off = send(false); await waitFor(() => h.publishes.length === 2); h.ack(h.publishes[1], { reasonCode: 128 });
  await assert.rejects(off); assert.equal(h.transport.isPending('test-gate'), true);
  await h.disconnect(); await h.reconnect(); await waitFor(() => h.publishes.length >= 3).catch(error => assert.fail(error.message + JSON.stringify({ packets: h.publishes.map(entry => ({ state: state(entry.packet), connection: entry.connection.index })), connections: h.connections.length, connected: h.client.connected, errors: h.errors.map(item => item.message) })));
  assert.equal(state(h.publishes[2].packet), false); h.ack(h.publishes[2]);
  await waitFor(() => !h.transport.isPending('test-gate'));
  assert.equal(h.publishes.filter(entry => state(entry.packet)).length, 1);
});
