import { randomUUID } from 'node:crypto';
import { Store, type MqttClient, type PacketCallback } from 'mqtt';

type StoredPacket = Parameters<Store['put']>[0];
type StoreCallback = Parameters<Store['put']>[1];
const onPrefix = 'gatepulse_on_';
interface Pulse {
  deviceId: string; topic: string; marker: string; deadline: number;
  off: boolean; requested: boolean; sent: boolean; onSettled: boolean; onMessageId?: number;
  offPending: boolean; offAccepted: boolean; window?: ReturnType<typeof setTimeout>;
  onResolve: () => void; onReject: (error: Error) => void; onPromise: Promise<void>;
  offResolve: () => void; offReject: (error: Error) => void; offPromise: Promise<void>;
}

/** Uses only MQTT.js's public Store and client APIs; other commands pass through. */
class GateOutgoingStore extends Store {
  constructor(private allow: (packet: StoredPacket, replay: boolean) => boolean) { super(); }
  override put(packet: StoredPacket, callback: StoreCallback): this {
    if (!this.allow(packet, false)) { callback(new Error('Gate pulse ON has expired')); return this; }
    return super.put(packet, callback);
  }
  override createStream() {
    const stream = super.createStream();
    const read = stream.read.bind(stream);
    // A reconnect stream may have captured an ON before it was removed from Store.
    // Check at actual read time, rather than only when constructing that snapshot.
    stream.read = (size?: number) => {
      let packet = read(size);
      while (packet && !this.allow(packet, true)) packet = read(size);
      return packet;
    };
    return stream;
  }
}

export class GatePulseTransport {
  readonly outgoingStore: Store;
  private client?: MqttClient;
  private pending = new Map<string, Pulse>();
  private registrations = new Map<string, Pulse>();
  constructor(private topicFor: (deviceId: string) => string, private pulseMs = 1500) {
    this.outgoingStore = new GateOutgoingStore((packet, replay) => this.allow(packet, replay));
  }

  bind(client: MqttClient) {
    if (this.client) throw new Error('Gate transport is already bound');
    this.client = client;
    client.on('packetsend', packet => {
      const pulse = this.identify(packet);
      if (pulse) pulse.sent = true;
    });
    client.on('close', () => {
      // Never replay an interrupted ON. Only its idempotent OFF may recover.
      for (const pulse of this.pending.values()) this.requestOff(pulse);
    });
    client.on('connect', () => {
      for (const pulse of this.pending.values()) if (pulse.off && !pulse.offPending) this.publishOff(pulse);
    });
  }

  isPending(deviceId: string) { return this.pending.has(deviceId); }

  createPublisher(deviceId: string): (state: boolean) => Promise<void> {
    if (this.pending.has(deviceId)) throw new Error('Gate pulse cleanup is still pending');
    if (!this.client?.connected) throw new Error('MQTT broker is offline');
    if (typeof deviceId !== 'string' || !deviceId.length || deviceId.length > 64 || /[^A-Za-z0-9_-]/.test(deviceId)) throw new Error('Invalid gate device');
    let onResolve!: () => void, onReject!: (error: Error) => void, offResolve!: () => void, offReject!: (error: Error) => void;
    const onPromise = new Promise<void>((resolve, reject) => { onResolve = resolve; onReject = reject; });
    const offPromise = new Promise<void>((resolve, reject) => { offResolve = resolve; offReject = reject; });
    // OFF recovery can outlive its HTTP request; keep failures handled until observed.
    void onPromise.catch(() => {}); void offPromise.catch(() => {});
    const pulse: Pulse = { deviceId, topic: this.topicFor(deviceId), marker: onPrefix + randomUUID(), deadline: 0,
      off: false, requested: false, sent: false, onSettled: false, offPending: false, offAccepted: false,
      onResolve, onReject, onPromise, offResolve, offReject, offPromise };
    this.pending.set(deviceId, pulse);
    this.registrations.set(pulse.marker, pulse);
    return state => {
      if (!state) { this.requestOff(pulse); return pulse.offPromise; }
      if (pulse.requested || pulse.off) return Promise.reject(new Error('A gate pulse cannot send ON again'));
      pulse.requested = true; pulse.deadline = Date.now() + this.pulseMs;
      pulse.window = setTimeout(() => this.requestOff(pulse), this.pulseMs); pulse.window.unref();
      this.publishOn(pulse);
      return pulse.onPromise;
    };
  }

  private identify(packet: StoredPacket): Pulse | undefined {
    if (packet.cmd !== 'publish') return;
    try {
      const value = JSON.parse(packet.payload.toString());
      return typeof value.msgId === 'string' ? this.registrations.get(value.msgId) : undefined;
    } catch { return; }
  }

  private allow(packet: StoredPacket, replay: boolean) {
    if (packet.cmd !== 'publish') return true;
    let marker: unknown;
    try { marker = JSON.parse(packet.payload.toString()).msgId; } catch { return true; }
    if (typeof marker !== 'string' || !marker.startsWith(onPrefix)) return true;
    const pulse = this.registrations.get(marker);
    if (!pulse) return false; // Unknown/cancelled ON stays rejected after OFF ACK too.
    pulse.onMessageId = packet.messageId;
    if (packet.topic !== pulse.topic || pulse.off || !pulse.requested || Date.now() >= pulse.deadline || replay && pulse.sent) {
      queueMicrotask(() => this.requestOff(pulse));
      return false;
    }
    return true;
  }

  private envelope(marker: string, state: boolean) {
    return JSON.stringify({ v: 1, ts: new Date().toISOString(), msgId: marker, payload: { '1': state } });
  }

  private publishOn(pulse: Pulse) {
    try {
      this.client!.publish(pulse.topic, this.envelope(pulse.marker, true), { qos: 1, retain: false }, error => {
        pulse.onSettled = true;
        this.registrations.delete(pulse.marker);
        if (error) pulse.onReject(error); else pulse.onResolve();
      });
    } catch (error) {
      pulse.onSettled = true; this.registrations.delete(pulse.marker);
      pulse.onReject(error instanceof Error ? error : new Error('Gate ON publish failed'));
      this.requestOff(pulse);
    }
  }

  private requestOff(pulse: Pulse) {
    pulse.off = true; clearTimeout(pulse.window);
    // Removal invokes the original ON callback with an error. The reserved marker
    // guard additionally rejects deferred publishes and captured replay snapshots.
    if (!pulse.onSettled && pulse.onMessageId !== undefined) this.client?.removeOutgoingMessage(pulse.onMessageId);
    if (!pulse.requested) {
      pulse.onSettled = true; this.registrations.delete(pulse.marker); pulse.onReject(new Error('Gate ON was cancelled'));
    }
    if (!pulse.offPending && !pulse.offAccepted) this.publishOff(pulse);
  }

  private publishOff(pulse: Pulse) {
    const client = this.client;
    if (!client || pulse.offPending || pulse.offAccepted) return;
    pulse.offPending = true;
    const complete: PacketCallback = (error, packet) => {
      pulse.offPending = false;
      if (error || packet && 'reasonCode' in packet && typeof packet.reasonCode === 'number' && packet.reasonCode >= 128) {
        pulse.offReject(error || new Error('Gate OFF publish rejected'));
        return; // Keep the interlock; only OFF may retry after broker reconnects.
      }
      pulse.offAccepted = true;
      if (this.pending.get(pulse.deviceId) === pulse) this.pending.delete(pulse.deviceId);
      pulse.offResolve();
    };
    try {
      // QoS1 is intentionally stored even while offline, then replayed on reconnect.
      client.publish(pulse.topic, this.envelope('gatepulse_off_' + randomUUID(), false), { qos: 1, retain: false }, complete);
    } catch (error) { complete(error instanceof Error ? error : new Error('Gate OFF publish failed')); }
  }
}
