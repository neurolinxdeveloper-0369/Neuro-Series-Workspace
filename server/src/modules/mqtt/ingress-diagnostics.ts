import { normalizeSwitches } from '../devices/telemetry.js';

export interface IngressDiagnostic {
  receivedAt: string;
  topic: string;
  kind: 'heartbeat' | 'telemetry';
  retained: boolean;
  onlineType: string;
  onlineValue: boolean | number | string | null;
  switches: Record<string, boolean>;
  relay?: boolean;
  rssi?: number;
  uptime?: number;
}

/** Bounded, memory-only metadata. Never store arbitrary payloads or credentials. */
export class MqttIngressDiagnostics {
  private devices = new Map<string, IngressDiagnostic[]>();
  constructor(private maxDevices = 64, private maxFrames = 8) {
    if (!Number.isInteger(maxDevices) || maxDevices < 1 || maxDevices > 128 || !Number.isInteger(maxFrames) || maxFrames < 1 || maxFrames > 32) throw new RangeError('Invalid diagnostic capacity');
  }

  record(deviceId: string, topic: string, kind: IngressDiagnostic['kind'], value: unknown, retained: boolean, now = Date.now()) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(deviceId) || !value || typeof value !== 'object' || Array.isArray(value)) return;
    const payload = value as Record<string, unknown>;
    const online = payload.online;
    const onlineValue = typeof online === 'boolean' || online === 0 || online === 1 || typeof online === 'string' && /^(?:true|false|online|offline|0|1)$/i.test(online) ? online : null;
    const frame: IngressDiagnostic = {
      receivedAt: new Date(now).toISOString(), topic: topic.slice(0, 256), kind, retained,
      onlineType: online === null ? 'null' : typeof online, onlineValue,
      switches: normalizeSwitches(payload.switches ?? payload.payload ?? payload.state ?? payload),
      ...(typeof payload.relay === 'boolean' ? { relay: payload.relay } : {}),
      ...(typeof payload.rssi === 'number' && Number.isFinite(payload.rssi) ? { rssi: payload.rssi } : {}),
      ...(typeof payload.uptime_sec === 'number' && Number.isFinite(payload.uptime_sec) ? { uptime: payload.uptime_sec } : {}),
    };
    const frames = this.devices.get(deviceId) ?? [];
    this.devices.delete(deviceId);
    this.devices.set(deviceId, [...frames, frame].slice(-this.maxFrames));
    while (this.devices.size > this.maxDevices) this.devices.delete(this.devices.keys().next().value!);
  }

  get(deviceId: string): IngressDiagnostic[] {
    return (this.devices.get(deviceId) ?? []).map(frame => ({ ...frame, switches: { ...frame.switches } }));
  }
}
