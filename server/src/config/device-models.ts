/** Shared catalog. Stored endpoint numbers and firmware switch channels are distinct. */
export type DeviceLayout = 'touch_panel' | 'energy_meter' | 'water_tank' | 'ir_blaster' | 'sensor' | 'motor_agri' | 'heavy_plug' | 'curtain' | 'lighting' | 'hub' | 'console' | 'gate_controller';
export interface ModelEndpoint { name: string; type: 'RELAY' | 'PHASE' | 'SENSOR' }
export interface RelayControl { channel: number; endpointIndex: number }
export interface DeviceModel {
  name: string;
  category: string;
  layoutType: DeviceLayout;
  endpoints: readonly ModelEndpoint[];
  relayControls: readonly RelayControl[];
  supportsDisplayConfig: boolean;
  energyReset: boolean;
  gatePulse: boolean;
  switchCount?: number;
  isThreePhase?: boolean;
  hasSwitch?: boolean;
  /** Conflicting legacy definitions require a complete catalog-consistent registration. */
  requiresExactEndpointProfile?: boolean;
}
const relay = (name: string): ModelEndpoint => ({ name, type: 'RELAY' });
const sensor = (name: string): ModelEndpoint => ({ name, type: 'SENSOR' });
const phases: ModelEndpoint[] = ['R', 'Y', 'B'].map(phase => ({ name: `Phase ${phase}`, type: 'PHASE' }));
const direct = (count: number): RelayControl[] => Array.from({ length: count }, (_, index) => ({ channel: index + 1, endpointIndex: index + 1 }));
function model(name: string, category: string, layoutType: DeviceLayout, endpoints: ModelEndpoint[], options: Partial<DeviceModel> = {}): DeviceModel {
  return { name, category, layoutType, endpoints, relayControls: [], supportsDisplayConfig: false, energyReset: false, gatePulse: false, ...options };
}
function panel(count: number) {
  return model(`${count} Gang Touch Panel`, 'Smart Switches', 'touch_panel', Array.from({ length: count }, (_, index) => relay(`Switch ${index + 1}`)), { switchCount: count, relayControls: direct(count), supportsDisplayConfig: true });
}
export const DEVICE_MODELS: Readonly<Record<string, DeviceModel>> = {
  TP4: panel(4), TP6: panel(6), TP8: panel(8), TP12: panel(12),
  SN: model('Socket Node', 'Touch switches', 'touch_panel', [relay('Socket'), relay('Switch')], { switchCount: 2, relayControls: direct(2), supportsDisplayConfig: true, requiresExactEndpointProfile: true }),
  PN: model('Plain Node', 'Touch switches', 'touch_panel', [relay('Switch 1')], { switchCount: 1, relayControls: direct(1), supportsDisplayConfig: true, requiresExactEndpointProfile: true }),
  EM1: model('Single Phase Energy Meter', 'Energy Meters', 'energy_meter', [sensor('Power Meter')], { isThreePhase: false, hasSwitch: false, energyReset: true }),
  EMS1: model('1 Switch Single Phase Energy Meter', 'Energy Meters', 'energy_meter', [sensor('Power Meter'), relay('Switch 1')], { isThreePhase: false, hasSwitch: true, energyReset: true, relayControls: [{ channel: 1, endpointIndex: 2 }] }),
  EM3: model('Three Phase Energy Meter', 'Energy Meters', 'energy_meter', [...phases], { isThreePhase: true, hasSwitch: false, energyReset: true }),
  EMS3: model('Three Phase Energy Meter with 1 Switch', 'Energy Meters', 'energy_meter', [...phases, relay('Main Switch')], { isThreePhase: true, hasSwitch: true, energyReset: true, relayControls: [{ channel: 1, endpointIndex: 4 }] }),
  GATE: model('Smart Gate Controller', 'Smart Switches', 'gate_controller', [relay('Gate Trigger')], { switchCount: 1, gatePulse: true }),
  HP16: model('Smart Heavy Plug (16A)', 'Heavy Duty Plugs', 'heavy_plug', [relay('Heavy Outlet 16A')], { relayControls: direct(1) }),
  HA1: model('Hi Amp 1 Load (30A)', 'Heavy Duty Plugs', 'heavy_plug', [relay('Hi Amp Load')], { relayControls: direct(1) }),
  LTCL: model('Ceiling Lights', 'Lighting', 'lighting', [relay('Ceiling Light')], { relayControls: direct(1) }),
  LTRGB: model('RGB Lights', 'Lighting', 'lighting', [relay('RGB Light')], { relayControls: direct(1) }),
  LTC3: model('Tri-color Theme Lights', 'Lighting', 'lighting', [relay('Tri-Color Light')], { relayControls: direct(1) }),
  SHUB: model('Sensor Hub (Temperature & Humidity)', 'Sensors', 'sensor', [sensor('Temperature'), sensor('Humidity')]),
  MSEN: model('Motion Sensor', 'Sensors', 'sensor', [sensor('Motion Detector')]),
  // These catalog rows do not establish a firmware command protocol. Keep readings
  // available, but do not turn legacy RELAY placeholders into on/off commands.
  IR1: model('Smart IR Blaster', 'IR Blasters', 'ir_blaster', [relay('IR Remote')]),
  IRP: model('IR Blaster Plus', 'IR Blasters', 'ir_blaster', [relay('IR Remote'), relay('AC Control')]),
  CRT: model('Curtain Driver', 'Curtains', 'curtain', [relay('Curtain Driver')]),
  CRTT: model('Touch Curtain Driver', 'Curtains', 'curtain', [relay('Curtain Driver'), relay('Touch Switch')]),
  MTR: model('Motor Controller', 'Industry & Agriculture', 'motor_agri', [relay('Motor Power'), relay('Direction')]),
  AQUA: model('Aqua Smart Controller', 'Industry & Agriculture', 'motor_agri', [relay('Aqua Pump'), sensor('Flow Sensor')]),
  TNK: model('Smart Tank Control (Basic)', 'Smart Water Tank', 'water_tank', [sensor('Tank Level'), relay('Water Pump')]),
  TNKP: model('Smart Tank Control Pro', 'Smart Water Tank', 'water_tank', [sensor('Tank Level Pro'), relay('Inlet Valve'), relay('Auto Pump')]),
  HUB: model('Smart Hub Gateway', 'Hubs / Connectivity', 'hub', [relay('Smart Hub Gateway')]),
  SHA: model('Smart Home Adapter', 'Hubs / Connectivity', 'hub', [relay('Smart Home Adapter')]),
  CONS: model('Home Console', 'Others', 'console', [relay('Home Console')]),
  CUST: model('Custom IoT Controller', 'Others', 'console', [relay('Relay 1')]),
};
export function getDeviceModel(code: unknown): DeviceModel | undefined {
  return typeof code === 'string' && Object.hasOwn(DEVICE_MODELS, code.trim().toUpperCase()) ? DEVICE_MODELS[code.trim().toUpperCase()] : undefined;
}
/** Catalog consistency only: database rows are not proof of physical firmware capabilities. */
export function registeredEndpointProfile(code: unknown, endpoints: unknown) {
  const model = getDeviceModel(code);
  const rows = Array.isArray(endpoints) ? endpoints : [];
  const expectedCount = model?.endpoints.length ?? 0;
  const registeredCount = rows.length;
  const consistent = !!model && registeredCount === expectedCount && model.endpoints.every((expected, index) =>
    rows.filter(row => row && row.endpoint_index === index + 1 && row.endpoint_type === expected.type).length === 1);
  return { consistent, expectedCount, registeredCount };
}
export function getControllableRelayChannels(code: unknown, endpoints: unknown): RelayControl[] {
  if (!Array.isArray(endpoints)) return [];
  const model = getDeviceModel(code);
  if (model?.requiresExactEndpointProfile && !registeredEndpointProfile(code, endpoints).consistent) return [];
  return (model?.relayControls ?? []).filter(control => endpoints.filter(endpoint => endpoint && endpoint.endpoint_type === 'RELAY' && endpoint.endpoint_index === control.endpointIndex).length === 1).map(control => ({ ...control }));
}
export function getRelayControl(code: unknown, channel: number, endpoints: unknown): RelayControl | undefined {
  return Number.isInteger(channel) ? getControllableRelayChannels(code, endpoints).find(control => control.channel === channel) : undefined;
}
