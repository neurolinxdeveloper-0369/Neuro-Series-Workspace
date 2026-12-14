import { isIP } from 'node:net';
import type { ProvisionDeviceDTO } from './device.types.js';
import { getDeviceModel } from '../../config/device-models.js';
import { parseWaterTankConfig } from '../../config/water-tank.js';

type ProvisioningCode = 'INVALID_PROVISIONING_INPUT' | 'LOCATION_NOT_FOUND' | 'ROOM_NOT_FOUND' | 'DEVICE_REGISTRATION_CONFLICT' | 'DEVICE_MODEL_CONFLICT' | 'DEVICE_ENDPOINT_CONFLICT' | 'DEVICE_WATER_CONFIG_CONFLICT' | 'PROVISIONING_BUSY' | 'PROVISIONING_UNAVAILABLE';
export class ProvisioningError extends Error {
  constructor(message: string, public status: number, public code: ProvisioningCode) { super(message); }
}
const invalid = (message: string): never => { throw new ProvisioningError(message, 400, 'INVALID_PROVISIONING_INPUT'); };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const controls = /[\u0000-\u001f\u007f]/;
function id(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length !== 36 || !uuid.test(value)) return invalid(`${label} ID is invalid.`);
  return value.toLowerCase();
}

export function validateProvisioningInput(value: unknown): ProvisionDeviceDTO {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Provide the device setup details.');
  const body = value as Record<string, unknown>;
  const allowed = ['deviceId', 'homeId', 'roomId', 'modelCode', 'mac4', 'customName', 'icon', 'wifiSsid', 'wifiPassword', 'firmwareVersion', 'ipAddress', 'waterTankConfig'];
  if (Object.keys(body).some(key => !allowed.includes(key))) return invalid('Provide only supported device setup details.');
  const homeId = id(body.homeId, 'Location');
  const roomId = body.roomId == null ? null : id(body.roomId, 'Room');
  if (typeof body.modelCode !== 'string' || body.modelCode.length > 30 || controls.test(body.modelCode) || !getDeviceModel(body.modelCode)) return invalid('Choose a supported device model.');
  const modelCode = body.modelCode.trim().toUpperCase();
  const waterTankConfig = body.waterTankConfig === undefined ? undefined : parseWaterTankConfig(body.waterTankConfig);
  if (body.waterTankConfig !== undefined && (modelCode !== 'TNK' || !waterTankConfig)) return invalid('Provide a valid Smart Tank Control Basic configuration.');
  if (typeof body.customName !== 'string' || !body.customName.trim() || body.customName.trim().length > 80 || controls.test(body.customName)) return invalid('Device name must be between 1 and 80 characters without control characters.');
  if (typeof body.wifiSsid !== 'string' || !body.wifiSsid.trim() || Buffer.byteLength(body.wifiSsid, 'utf8') > 32 || body.wifiSsid.includes('\0')) return invalid('Wi-Fi name must be between 1 and 32 bytes.');
  const mac4 = body.mac4 === undefined ? 'BC88' : typeof body.mac4 === 'string' ? body.mac4.toUpperCase() : '';
  if (mac4.length !== 4 || !/^[A-Z0-9]{4}$/.test(mac4)) return invalid('Provide the four-character device identifier.');
  if (body.deviceId !== undefined && (typeof body.deviceId !== 'string' || body.deviceId.length < 1 || body.deviceId.length > 64 || /[^A-Za-z0-9_-]/.test(body.deviceId))) return invalid('Device ID must contain up to 64 letters, numbers, underscores or hyphens.');
  if (body.wifiPassword !== undefined && (typeof body.wifiPassword !== 'string' || body.wifiPassword.includes('\0') || (body.wifiPassword !== '' && !((body.wifiPassword.length >= 8 && body.wifiPassword.length <= 63) || (body.wifiPassword.length === 64 && /^[a-fA-F0-9]{64}$/.test(body.wifiPassword)))))) return invalid('Use an 8–63 character Wi-Fi password or a 64-digit hexadecimal key.');
  for (const [key, max] of [['icon', 2048], ['firmwareVersion', 30]] as const) {
    if (body[key] !== undefined && (typeof body[key] !== 'string' || !(body[key] as string).trim() || (body[key] as string).length > max || controls.test(body[key] as string))) return invalid(`Invalid ${key === 'icon' ? 'device icon' : 'firmware version'}.`);
  }
  if (body.ipAddress !== undefined && (typeof body.ipAddress !== 'string' || body.ipAddress.length > 45 || !isIP(body.ipAddress))) return invalid('Device IP address is invalid.');
  return { homeId, roomId, modelCode, mac4, customName: body.customName.trim(), wifiSsid: body.wifiSsid,
    ...(body.deviceId !== undefined ? { deviceId: body.deviceId as string } : {}),
    ...(body.icon !== undefined ? { icon: body.icon as string } : {}),
    ...(body.wifiPassword !== undefined ? { wifiPassword: body.wifiPassword as string } : {}),
    ...(body.firmwareVersion !== undefined ? { firmwareVersion: body.firmwareVersion as string } : {}),
    ...(body.ipAddress !== undefined ? { ipAddress: body.ipAddress as string } : {}),
    ...(waterTankConfig ? { waterTankConfig } : {}) };
}

export function provisioningFailure(error: unknown): ProvisioningError {
  if (error instanceof ProvisioningError) return error;
  if (['55P03', '40P01', '40001', '23503'].includes((error as { code?: string })?.code ?? '')) return new ProvisioningError('Device setup is busy or changed. Check again before resending setup.', 409, 'PROVISIONING_BUSY');
  return new ProvisioningError('Device registration is temporarily unavailable. Check again before resending setup.', 503, 'PROVISIONING_UNAVAILABLE');
}
