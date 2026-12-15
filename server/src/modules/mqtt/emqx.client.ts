import mqtt, { type MqttClient } from 'mqtt';
import { randomUUID } from 'node:crypto';
import { ENV } from '../../config/env.js';
import { MQTT_TOPICS } from './emqx.topics.js';
import type { SwitchDisplayConfigPatch } from '../devices/device.types.js';
import { GatePulseTransport } from './gate-pulse-transport.js';
import { MqttIngressDiagnostics } from './ingress-diagnostics.js';
import type { TelemetryMetadata } from '../devices/telemetry.js';
import { parseWaterTankConfig, waterTankConfigId, type WaterTankConfig } from '../../config/water-tank.js';

export class SwitchPublishError extends Error {
  constructor(public delivery: 'not_sent' | 'unconfirmed') { super(delivery === 'not_sent' ? 'MQTT broker is unavailable' : 'MQTT command delivery is unconfirmed'); }
}

class EmqxService {
  private client: MqttClient | null = null;
  private ingressDiagnostics = new MqttIngressDiagnostics();
  private lastConnectedAt: string | null = null;
  private reconnectCount = 0;
  private subscriptionReady = false;
  private gatePulses = new GatePulseTransport(deviceId => ENV.MQTT_USE_LEGACY_COMMAND_TOPICS ? MQTT_TOPICS.getLegacyCommandTopic(deviceId) : MQTT_TOPICS.getCommandTopic(deviceId));

  public createGatePulsePublisher(deviceId: string) { return this.gatePulses.createPublisher(deviceId); }
  public isGatePulsePending(deviceId: string) { return this.gatePulses.isPending(deviceId); }
  public getDiagnostics(deviceId: string) {
    return { connected: this.client?.connected === true, lastConnectedAt: this.lastConnectedAt,
      reconnectCount: this.reconnectCount, subscriptionReady: this.subscriptionReady, lastIngress: this.ingressDiagnostics.get(deviceId) };
  }
  private telemetryHandlers: Array<(deviceId: string, payload: any, metadata: TelemetryMetadata) => Promise<void> | void> = [];
  private heartbeatHandlers: Array<(deviceId: string, payload: any, metadata: TelemetryMetadata) => Promise<void> | void> = [];
  private otaHandlers: Array<(deviceId: string, payload: unknown) => Promise<void> | void> = [];

  public onOtaStatus(handler: (deviceId: string, payload: unknown) => Promise<void> | void) {
    this.otaHandlers.push(handler);
  }

  public async sendOtaCommand(deviceId: string, url: string): Promise<void> {
    const client = this.client;
    if (!client?.connected) throw new Error('MQTT broker is offline');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(deviceId) || !/^https?:\/\//.test(url)) throw new Error('Invalid OTA command');
    // Subscribe and wait for SUBACK before publishing the command. Never retain it.
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('OTA subscription timed out')), 8000);
      client.subscribe(`devices/${deviceId}/ota/stat`, { qos: 0 }, (error, grants) => {
        clearTimeout(timeout);
        if (error || !grants?.length || grants.some(grant => Number(grant.qos) === 128)) reject(error || new Error('OTA status subscription rejected'));
        else resolve();
      });
    });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('OTA publish timed out')), 8000);
      client.publish(`devices/${deviceId}/ota`, JSON.stringify({ url }), { qos: 1, retain: false }, error => {
        clearTimeout(timeout);
        if (error) reject(error); else resolve();
      });
    });
  }

  public async sendDeviceDisplayConfig(deviceId: string, patch: SwitchDisplayConfigPatch): Promise<void> {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid device display configuration');
    const keys = Object.keys(patch);
    if (typeof deviceId !== 'string' || deviceId.length < 1 || deviceId.length > 64 || /[^A-Za-z0-9_-]/.test(deviceId) ||
      !keys.length || keys.some(key => !['color_on', 'color_off', 'brightness'].includes(key)) ||
      keys.some(key => key === 'brightness'
        ? !Number.isInteger(patch.brightness) || patch.brightness! < 0 || patch.brightness! > 100
        : typeof patch[key as 'color_on' | 'color_off'] !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(patch[key as 'color_on' | 'color_off']!) || patch[key as 'color_on' | 'color_off']!.length !== 7)) {
      throw new Error('Invalid device display configuration');
    }
    const client = this.client;
    if (!client?.connected) throw new Error('MQTT broker is offline');
    const payload = JSON.stringify({
      v: 1,
      ts: new Date().toISOString(),
      msgId: randomUUID(),
      payload: { backlight: patch },
    });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Device display publish timed out')), 8000);
      try {
        client.publish(MQTT_TOPICS.getDisplayConfigTopic(deviceId), payload, { qos: 1, retain: false }, (error, packet) => {
          clearTimeout(timeout);
          if (error) reject(error);
          else if (packet && 'reasonCode' in packet && typeof packet.reasonCode === 'number' && packet.reasonCode >= 128) reject(new Error('Device display publish rejected'));
          // A broker PUBACK does not confirm that firmware applied the backlight settings.
          else resolve();
        });
      } catch (error) { clearTimeout(timeout); reject(error); }
    });
  }

  private async publishWaterMessage(deviceId: string, topic: string, payload: Record<string, unknown>, requestId: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(deviceId) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) throw new Error('Invalid water tank request');
    const client = this.client;
    if (!client?.connected) throw new SwitchPublishError('not_sent');
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: unknown) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        if (error) reject(new SwitchPublishError('unconfirmed')); else resolve();
      };
      const timer = setTimeout(() => finish(new Error('Water tank publish timed out')), 8000);
      try { client.publish(topic, JSON.stringify({ ...payload, request_id: requestId }), { qos: 1, retain: false }, (error, packet) => {
        const rejected = packet && 'reasonCode' in packet && typeof packet.reasonCode === 'number' && packet.reasonCode >= 128;
        finish(error || (rejected ? new Error('Water tank publish rejected') : undefined));
      }); } catch (error) { finish(error); }
    });
  }

  public async sendWaterTankConfig(deviceId: string, config: WaterTankConfig, requestId: string): Promise<void> {
    const parsed = parseWaterTankConfig(config);
    if (!parsed) throw new Error('Invalid water tank configuration');
    await this.publishWaterMessage(deviceId, MQTT_TOPICS.getDisplayConfigTopic(deviceId), { water_tank_config: parsed, water_config_id: waterTankConfigId(parsed) }, requestId);
  }

  public async requestWaterLevels(deviceId: string, requestId: string): Promise<void> {
    await this.publishWaterMessage(deviceId, MQTT_TOPICS.getWaterLevelsRequestTopic(deviceId), { request: 'water_levels' }, requestId);
  }

  /** Legacy call shape; the firmware setting is device-wide and never carries a channel. */
  public sendSwitchDisplayConfig(deviceId: string, channel: number, patch: SwitchDisplayConfigPatch): Promise<void> {
    if (!Number.isInteger(channel) || channel < 1 || channel > 12) return Promise.reject(new Error('Invalid compatibility switch number'));
    return this.sendDeviceDisplayConfig(deviceId, patch);
  }

  public onTelemetry(handler: (deviceId: string, payload: any, metadata: TelemetryMetadata) => Promise<void> | void) {
    this.telemetryHandlers.push(handler);
  }

  public onHeartbeat(handler: (deviceId: string, payload: any, metadata: TelemetryMetadata) => Promise<void> | void) {
    this.heartbeatHandlers.push(handler);
  }

  public connect() {
    console.log(`🔌 Connecting to EMQX Broker at ${ENV.MQTT_BROKER_URL}...`);

    this.client = mqtt.connect(ENV.MQTT_BROKER_URL, {
      clientId: `${ENV.MQTT_CLIENT_ID}_${Math.random().toString(16).substring(2, 8)}`,
      clean: true,
      connectTimeout: 4000,
      username: ENV.MQTT_USERNAME || undefined,
      password: ENV.MQTT_PASSWORD || undefined,
      reconnectPeriod: 2000,
      outgoingStore: this.gatePulses.outgoingStore,
    });
    this.gatePulses.bind(this.client);

    this.client.on('connect', () => {
      this.lastConnectedAt = new Date().toISOString();
      this.subscriptionReady = false;
      console.log('✅ Connected to EMQX MQTT Broker successfully!');

      // Subscribe to hardware telemetry, heartbeats & legacy state topics
      const topicsToSubscribe = [
        MQTT_TOPICS.HARDWARE_TELEMETRY,
        MQTT_TOPICS.HARDWARE_HEARTBEAT,
        'devices/+/telemetry',
        'devices/+/state',
        'devices/+/stat',
        'devices/+/ota/stat',
        MQTT_TOPICS.DEVICE_STATE,
        MQTT_TOPICS.DEVICE_TELEMETRY,
        MQTT_TOPICS.DEVICE_STATUS
      ];

      this.client?.subscribe(topicsToSubscribe, (err, grants) => {
        this.subscriptionReady = !err && Array.isArray(grants) && grants.length === topicsToSubscribe.length && grants.every(grant => Number(grant.qos) !== 128);
        if (!this.subscriptionReady) {
          console.error('❌ Failed to subscribe to MQTT topics:', err);
        } else {
          console.log(`📡 Subscribed to MQTT topics:\n  - ${topicsToSubscribe.join('\n  - ')}`);
        }
      });
    });

    this.client.on('message', async (topic: string, message: Buffer, packet) => {
      const metadata: TelemetryMetadata = { retained: packet?.retain === true, duplicate: packet?.dup === true, receivedAt: new Date().toISOString() };
      try {
        const payload = JSON.parse(message.toString());
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;

        const parts = topic.split('/');
        if (parts.length === 4 && parts[0] === 'devices' && parts[2] === 'ota' && parts[3] === 'stat') {
          if (packet.retain) return;
          for (const handler of this.otaHandlers) await handler(parts[1], payload);
          return;
        }
        const prefix = ENV.MQTT_TOPIC_PREFIX.split('/');
        const legacy = parts.length === prefix.length + 2 && prefix.every((segment, index) => segment === parts[index]);
        const officialTelemetry = parts.length === 5 && parts[0] === 'nt' && parts[1] === 'v1' && parts[3] === 'stat' && parts[4] === 'telemetry';
        const deviceTopic = parts.length === 3 && parts[0] === 'devices';
        const stateTopic = legacy || deviceTopic;
        const suffix = parts.at(-1);
        const telemetryId = officialTelemetry ? parts[2] :
          stateTopic && (suffix === 'telemetry' || suffix === 'state' || suffix === 'stat') ? parts.at(-2) : null;

        if (telemetryId) {
          const deviceId = telemetryId;
          if (deviceId) {
            this.ingressDiagnostics.record(deviceId, topic, 'telemetry', payload, packet?.retain === true);
            if (metadata.retained || metadata.duplicate) return;
            for (const handler of this.telemetryHandlers) {
              try {
                await handler(deviceId, payload, metadata);
              } catch (handlerErr) {
                console.error(`Error in telemetry handler for ${deviceId}:`, handlerErr);
              }
            }
          }
          return;
        }

        // Case 2: Hardware Heartbeat (e.g. devices/{deviceId}/heartbeat)
        if ((deviceTopic && suffix === 'heartbeat') || (legacy && suffix === 'status')) {
          const deviceId = parts.at(-2);
          if (deviceId) {
            this.ingressDiagnostics.record(deviceId, topic, 'heartbeat', payload, packet?.retain === true);
            if (metadata.retained || metadata.duplicate) return;
            for (const handler of this.heartbeatHandlers) {
              try {
                await handler(deviceId, payload, metadata);
              } catch (handlerErr) {
                console.error(`Error in heartbeat handler for ${deviceId}:`, handlerErr);
              }
            }
          }
          return;
        }

      } catch {
        console.warn(`⚠️ Could not parse message on topic ${topic}:`, message.toString());
      }
    });

    this.client.on('error', (err) => {
      console.error('❌ EMQX MQTT Error:', err.message);
    });

    this.client.on('offline', () => {
      this.subscriptionReady = false;
      console.warn('⚠️ EMQX MQTT Client is offline. Retrying...');
    });
    this.client.on('close', () => { this.subscriptionReady = false; });
    this.client.on('reconnect', () => { this.reconnectCount++; this.subscriptionReady = false; });
  }

  // Publish switch control envelope to hardware on devices/{deviceId}/set
  public sendSwitchCommand(deviceId: string, channel: number | string, state: boolean): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.client || !this.client.connected) {
        return reject(new SwitchPublishError('not_sent'));
      }

      const topic = ENV.MQTT_USE_LEGACY_COMMAND_TOPICS ? MQTT_TOPICS.getLegacyCommandTopic(deviceId) : MQTT_TOPICS.getCommandTopic(deviceId);
      const envelope = {
        v: 1,
        ts: new Date().toISOString(),
        msgId: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
        payload: {
          [String(channel)]: state
        }
      };

      const payloadStr = JSON.stringify(envelope);
      
      let settled = false;
      const finish = (error?: Error | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(new SwitchPublishError('unconfirmed')); else resolve();
      };
      const timer = setTimeout(() => finish(new Error('Broker acknowledgement timed out')), 8000);
      try { this.client.publish(topic, payloadStr, { qos: 1, retain: false }, (error, packet) => {
        const rejected = packet && 'reasonCode' in packet && typeof packet.reasonCode === 'number' && packet.reasonCode >= 128;
        finish(error || (rejected ? new Error('Broker rejected command') : undefined));
      }); }
      catch { finish(new Error('Broker acknowledgement unavailable')); }
    });
  }

  // Publish dedicated energy reset command envelope to hardware on devices/{deviceId}/reset_energy
  public sendEnergyResetCommand(deviceId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.client || !this.client.connected) {
        return reject(new Error('MQTT Client not connected to EMQX broker'));
      }

      const topic = ENV.MQTT_USE_LEGACY_COMMAND_TOPICS ? MQTT_TOPICS.getLegacyEnergyResetTopic(deviceId) : MQTT_TOPICS.getEnergyResetTopic(deviceId);
      const envelope = {
        v: 1,
        ts: new Date().toISOString(),
        msgId: `rst_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
        action: 'RESET_ENERGY',
        command: 'reset',
        deviceId,
        reset_energy: true,
      };

      const payloadStr = JSON.stringify(envelope);
      let settled = false;
      const finish = (error?: Error | null) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        if (error) reject(new SwitchPublishError('unconfirmed')); else resolve();
      };
      const timer = setTimeout(() => finish(new Error('Energy reset acknowledgement timed out')), 8000);
      try { this.client.publish(topic, payloadStr, { qos: 1, retain: false }, (error, packet) => {
        const rejected = packet && 'reasonCode' in packet && typeof packet.reasonCode === 'number' && packet.reasonCode >= 128;
        finish(error || (rejected ? new Error('Broker rejected energy reset') : undefined));
      }); }
      catch { finish(new Error('Energy reset acknowledgement unavailable')); }
    });
  }

  // Generic publish command to EMQX
  public publishCommand(deviceId: string, command: Record<string, unknown>): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.client || !this.client.connected) {
        return reject(new Error('MQTT Client not connected to EMQX broker'));
      }

      const topic = MQTT_TOPICS.getCommandTopic(deviceId);
      const payload = JSON.stringify(command);

      this.client.publish(topic, payload, { qos: 1 }, (err) => {
        if (err) {
          console.error(`❌ Failed to publish command to ${topic}:`, err);
          return reject(err);
        }
        console.log(`📤 [EMQX PUBLISH] Sent command to ${topic}:`, payload);
        resolve();
      });
    });
  }
}

export const emqxService = new EmqxService();
