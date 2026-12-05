import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CheckCircle2, Palette, RefreshCw, Send, Sun } from 'lucide-react';
import { DEFAULT_SWITCH_DISPLAY_CONFIG, deviceApi, type DeviceDisplayConfig, type DeviceDisplayConfigPatch, type ManagedDevice } from '../services/device';
import { authStorage } from '../services/auth';
import { getDeviceModel, getControllableRelayChannels } from '../../server/src/config/device-models';
import { isDeviceOnline } from '../utils/deviceFreshness';
import './SwitchDisplayConfigEditor.css';

type ConfigField = keyof DeviceDisplayConfig;
type SendField = ConfigField | 'colors' | 'all';
type EditorScope = { deviceId: string | undefined; homeId: string | undefined; sessionIdentity: string };
type ScopedMessage = { scope: EditorScope; message: string } | null;
type SavedPreset = { config: DeviceDisplayConfig; source: string };
type DisplayOutcome = { requestedId: string; deviceId: string; deviceRecordId: string; success: boolean; config?: DeviceDisplayConfig; delivery: 'broker_accepted' | 'unconfirmed' | 'not_sent'; hardwareConfirmed: false; error?: string };
interface EditorProps { deviceId?: string; online: boolean; canControl?: boolean; homeId?: string; devices?: ManagedDevice[]; onBusyChange?: (busy: boolean) => void; }
const DEFAULT_CONFIG: DeviceDisplayConfig = { ...DEFAULT_SWITCH_DISPLAY_CONFIG };
const fieldLabel: Record<ConfigField, string> = { color_on: 'ON color', color_off: 'OFF color', brightness: 'Brightness' };
const validColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const validBrightness = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;

function normalize(value: unknown): DeviceDisplayConfig {
  const config = value as DeviceDisplayConfig | null;
  if (!config || !validColor(config.color_on) || !validColor(config.color_off) || !validBrightness(config.brightness)) throw new Error('The device LED settings could not be confirmed.');
  return { color_on: config.color_on.toUpperCase(), color_off: config.color_off.toUpperCase(), brightness: config.brightness };
}
function presetKey(homeId: string | undefined, deviceId: string | undefined) {
  const account = authStorage.getAccountId?.() || authStorage.getUser?.()?.id;
  return account ? `neuro_led_preset:${encodeURIComponent(account)}:${encodeURIComponent(homeId || deviceId || '')}` : null;
}
function readPreset(key: string | null): SavedPreset | null {
  if (!key) return null;
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || 'null');
    return value && typeof value.source === 'string' ? { config: normalize(value.config), source: value.source.slice(0, 80) } : null;
  } catch { return null; }
}
function configError(value: unknown): string {
  const status = value && typeof value === 'object' ? (value as { status?: number }).status : undefined;
  if (status === 400) return 'The LED settings were rejected. Check both colors and the brightness value.';
  if (status === 403 || status === 404) return 'This device or its LED controls are no longer available with your current access.';
  if (status === 409) return 'A selected device is offline or another update is pending. Reconnect and reload its saved settings before sending again.';
  return 'The command result could not be confirmed. Reload saved settings before deciding whether to send another update.';
}

export function SwitchDisplayConfigEditor({ deviceId, online, canControl = true, homeId, devices = [], onBusyChange }: EditorProps) {
  const sessionIdentity = authStorage.getSessionIdentity();
  const scopeRef = useRef<EditorScope>({ deviceId, homeId, sessionIdentity });
  if (scopeRef.current.deviceId !== deviceId || scopeRef.current.homeId !== homeId || scopeRef.current.sessionIdentity !== sessionIdentity) scopeRef.current = { deviceId, homeId, sessionIdentity };
  const scope = scopeRef.current;
  const id = useId();
  const [saved, setSaved] = useState<DeviceDisplayConfig>(DEFAULT_CONFIG);
  const [draft, setDraft] = useState<DeviceDisplayConfig>(DEFAULT_CONFIG);
  const [loadedScope, setLoadedScope] = useState<EditorScope | null>(null);
  const [loadFailure, setLoadFailure] = useState<ScopedMessage>(null);
  const [failure, setFailure] = useState<ScopedMessage>(null);
  const [confirmation, setConfirmation] = useState<ScopedMessage>(null);
  const [sending, setSending] = useState<SendField | null>(null);
  const [networkOnline, setNetworkOnline] = useState(navigator.onLine);
  const [groupMode, setGroupMode] = useState(false);
  const [selected, setSelected] = useState<string[]>(deviceId ? [deviceId] : []);
  const [preset, setPreset] = useState<SavedPreset | null>(null);
  const [outcomes, setOutcomes] = useState<{ scope: EditorScope; values: DisplayOutcome[] } | null>(null);
  const request = useRef(0);
  const mounted = useRef(true);
  const activeSend = useRef<{ scope: EditorScope; request: number } | null>(null);
  const busyCallback = useRef(onBusyChange); busyCallback.current = onBusyChange;
  const live = useRef({ online, canControl, networkOnline, devices, selected, groupMode });
  live.current = { online, canControl, networkOnline, devices, selected, groupMode };
  const current = (expected: EditorScope, generation?: number) => mounted.current && scopeRef.current === expected
    && authStorage.isCurrentSession(expected.sessionIdentity) && (generation === undefined || request.current === generation);
  const compatible = (item: ManagedDevice) => item.home_id === homeId && item.can_control !== false && !!getDeviceModel(item.model_code)?.supportsDisplayConfig && getControllableRelayChannels(item.model_code, item.endpoints).length > 0;
  const choices = homeId ? devices.filter(compatible) : [];
  const chosen = (item: ManagedDevice, selection = selected) => selection.includes(item.id) || selection.includes(item.device_id);
  const targets = choices.filter(item => chosen(item));
  const sourceName = devices.find(item => item.id === deviceId || item.device_id === deviceId)?.custom_name || 'This device';
  const isOnline = (item: ManagedDevice) => item.id === deviceId || item.device_id === deviceId ? online : isDeviceOnline(item);

  const load = useCallback(async () => {
    if (!current(scope) || activeSend.current?.scope === scope) return;
    const generation = ++request.current;
    setLoadedScope(null); setLoadFailure(null); setFailure(null); setConfirmation(null); setOutcomes(null);
    setSaved(DEFAULT_CONFIG); setDraft(DEFAULT_CONFIG);
    setGroupMode(false); setSelected(deviceId ? [deviceId] : []); setPreset(readPreset(presetKey(homeId, deviceId)));
    if (!deviceId) { setLoadFailure({ scope, message: 'This device is unavailable. Reopen it and try again.' }); return; }
    try {
      const config = normalize(await deviceApi.getDeviceDisplayConfig(deviceId));
      if (!current(scope, generation)) return;
      setSaved(config); setDraft(config); setLoadedScope(scope);
    } catch {
      if (current(scope, generation)) setLoadFailure({ scope, message: 'Saved device LED settings could not be loaded. Retry before sending changes.' });
    }
  }, [deviceId, homeId, scope]);

  useEffect(() => {
    mounted.current = true;
    activeSend.current = null; setSending(null);
    void load();
    const updateConnection = () => {
      live.current.networkOnline = navigator.onLine;
      setNetworkOnline(navigator.onLine);
    };
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    return () => {
      mounted.current = false; request.current++;
      busyCallback.current?.(false);
      window.removeEventListener('online', updateConnection);
      window.removeEventListener('offline', updateConnection);
    };
  }, [load]);

  const ready = loadedScope === scope;
  const loadError = loadFailure?.scope === scope ? loadFailure.message : '';
  const error = failure?.scope === scope ? failure.message : '';
  const notice = confirmation?.scope === scope ? confirmation.message : '';
  const visibleSaved = ready ? saved : DEFAULT_CONFIG;
  const visibleDraft = ready ? draft : DEFAULT_CONFIG;
  const visiblePreset = ready ? preset : null;
  const sendingField = activeSend.current?.scope === scope ? sending : null;
  const fieldValid = (field: ConfigField) => field === 'brightness' ? validBrightness(draft.brightness) : validColor(draft[field]);
  const targetReady = groupMode ? targets.length > 0 && targets.length <= 20 && targets.every(isOnline) : online;
  const canSend = !!deviceId && ready && !loadError && sendingField === null && targetReady && networkOnline && canControl;
  const currentOutcomes = outcomes?.scope === scope ? outcomes.values : [];

  async function send(field: SendField) {
    if (!deviceId || !canSend || !current(scope) || activeSend.current?.scope === scope
      || !live.current.networkOnline || !live.current.canControl) return;
    // Re-resolve targets at the tap boundary so stale callbacks cannot bypass access or liveness.
    const snapshot = live.current;
    const groupTargets = homeId && snapshot.groupMode ? snapshot.devices.filter(compatible).filter(item => chosen(item, snapshot.selected)) : [];
    if (snapshot.groupMode ? !groupTargets.length || groupTargets.length > 20 || groupTargets.some(item => item.id === deviceId || item.device_id === deviceId ? !snapshot.online : !isDeviceOnline(item)) : !snapshot.online) return;
    if (field === 'all' ? !validColor(draft.color_on) || !validColor(draft.color_off) || !validBrightness(draft.brightness)
      : field === 'colors' ? !validColor(draft.color_on) || !validColor(draft.color_off) : !fieldValid(field)) return;
    const patch: DeviceDisplayConfigPatch = field === 'all'
      ? { color_on: draft.color_on.toUpperCase(), color_off: draft.color_off.toUpperCase(), brightness: draft.brightness }
      : field === 'colors' ? { color_on: draft.color_on.toUpperCase(), color_off: draft.color_off.toUpperCase() }
      : field === 'brightness' ? { brightness: draft.brightness } : { [field]: draft[field].toUpperCase() };
    const operation = { scope, request: ++request.current };
    activeSend.current = operation; setSending(field); setFailure(null); setConfirmation(null); setOutcomes(null); busyCallback.current?.(true);
    try {
      let values: DisplayOutcome[];
      if (homeId) {
        const result = await deviceApi.updateHomeDisplayConfig(homeId, { deviceIds: snapshot.groupMode ? groupTargets.map(item => item.id) : [deviceId],
          ...(patch.color_on !== undefined ? { colorOn: patch.color_on } : {}), ...(patch.color_off !== undefined ? { colorOff: patch.color_off } : {}), ...(patch.brightness !== undefined ? { brightness: patch.brightness } : {}) });
        values = result.results;
      } else {
        const result = await deviceApi.updateDeviceDisplayConfig(deviceId, patch);
        if (result.success !== true || result.scope !== 'device' || result.delivery !== 'broker_accepted' || result.hardwareConfirmed !== false) throw new Error('The update was not confirmed.');
        values = [{ ...result, requestedId: deviceId }];
      }
      if (!current(scope, operation.request)) return;
      const accepted = values.filter(value => value.success && value.delivery === 'broker_accepted' && value.hardwareConfirmed === false);
      const source = accepted.find(value => value.requestedId === deviceId || value.deviceId === deviceId || value.deviceRecordId === deviceId);
      if (source) {
        const config = normalize(source.config);
        setSaved(config);
        // Preserve unrelated edits during a partial send.
        setDraft(previous => ({ ...previous, ...(field === 'all' ? config : field === 'colors'
          ? { color_on: config.color_on, color_off: config.color_off } : { [field]: config[field] }) }));
      }
      let retained = true;
      const presetSource = source || accepted[0];
      if (presetSource) {
        const targetName = devices.find(item => item.id === presetSource.deviceRecordId || item.device_id === presetSource.deviceId)?.custom_name || (source ? sourceName : presetSource.deviceId);
        const latest = { config: normalize(presetSource.config), source: targetName };
        setPreset(latest);
        const key = presetKey(homeId, deviceId);
        try { if (key) window.localStorage.setItem(key, JSON.stringify(latest)); else retained = false; } catch { retained = false; }
      }
      if (homeId) setOutcomes({ scope, values });
      if (accepted.length) setConfirmation({ scope, message: `${field === 'all' ? 'All three settings' : field === 'colors' ? 'Both colors' : fieldLabel[field]} saved ${snapshot.groupMode ? `for ${accepted.length} of ${values.length} selected devices` : 'for this device'}. The broker accepted the command; the hardware has not confirmed the change.${retained ? ' Last preset saved for reuse.' : ' The browser could not retain the last preset.'}` });
      if (accepted.length !== values.length) setFailure({ scope, message: `${values.length - accepted.length} device update${values.length - accepted.length === 1 ? '' : 's'} could not be saved. Review each result before retrying; commands are never retried automatically.` });
    } catch (problem) {
      if (current(scope, operation.request)) setFailure({ scope, message: configError(problem) });
    } finally {
      // An old response must not release a newer device's send guard.
      if (activeSend.current === operation) {
        activeSend.current = null;
        if (current(scope, operation.request)) { setSending(null); busyCallback.current?.(false); }
      }
    }
  }

  const previewBrightness = validBrightness(visibleDraft.brightness) ? visibleDraft.brightness : visibleSaved.brightness;
  const colorRow = (field: 'color_on' | 'color_off') => <div className="switch-display-row">
    <div className="switch-display-row-heading"><label htmlFor={`${id}-${field}`}>{fieldLabel[field]}</label><span>{ready ? 'Saved on server: ' : 'Default preview (not loaded): '}{visibleSaved[field]}</span></div>
    <div className="switch-display-color-controls">
      <input type="color" value={validColor(visibleDraft[field]) ? visibleDraft[field] : visibleSaved[field]} onChange={event => setDraft(value => ({ ...value, [field]: event.target.value.toUpperCase() }))} aria-label={`Pick device ${fieldLabel[field].toLowerCase()}`} />
      <input id={`${id}-${field}`} type="text" value={visibleDraft[field]} maxLength={7} spellCheck={false} autoComplete="off" onChange={event => setDraft(value => ({ ...value, [field]: event.target.value.toUpperCase() }))} aria-invalid={!validColor(visibleDraft[field])} aria-describedby={!validColor(visibleDraft[field]) ? `${id}-${field}-error` : undefined} />
      <button type="button" disabled={!canSend || !validColor(visibleDraft[field])} onClick={() => void send(field)} aria-label={`Send device ${fieldLabel[field]}`}><Send aria-hidden="true" />{sendingField === field ? 'Sending…' : 'Send'}</button>
    </div>
    {!validColor(visibleDraft[field]) && <p id={`${id}-${field}-error`} className="switch-display-field-error">Use a six-digit color, such as #33B5E5.</p>}
  </div>;

  return <section className="switch-display-editor" aria-labelledby={`${id}-title`}>
    <div className="switch-display-heading"><span className="switch-display-heading-icon"><Palette aria-hidden="true" /></span><div><h3 id={`${id}-title`}>Device LED appearance</h3><p>Applies to every switch on this device.</p></div></div>
    <p className="switch-display-intro">One shared ON color, OFF color and brightness keep all switches in sync. Names and icons remain individual.</p>
    {homeId && <fieldset className="switch-display-targets" disabled={!ready || sendingField !== null || !canControl}>
      <legend>Apply to</legend>
      <div className="switch-display-target-mode"><label><input type="radio" name={`${id}-scope`} checked={!groupMode} onChange={() => { setGroupMode(false); setFailure(null); setConfirmation(null); setOutcomes(null); }} />This device</label><label><input type="radio" name={`${id}-scope`} checked={groupMode} disabled={!choices.length} onChange={() => { setGroupMode(true); setFailure(null); setConfirmation(null); setOutcomes(null); }} />Choose devices</label></div>
      {groupMode && <><p className="switch-display-intro">Select up to 20 panels in this home. Each change applies to every switch on each selected panel.</p><div className="switch-display-device-list">{choices.map(item => <label key={item.id} className="switch-display-device-choice"><input type="checkbox" checked={chosen(item)} disabled={!chosen(item) && (!isOnline(item) || targets.length >= 20)} onChange={event => { setSelected(previous => event.target.checked ? [...previous.filter(value => value !== item.id && value !== item.device_id), item.id] : previous.filter(value => value !== item.id && value !== item.device_id)); setFailure(null); setConfirmation(null); setOutcomes(null); }} /><span><strong>{item.custom_name || item.device_id}</strong><small>{item.device_id} · {isOnline(item) ? 'Online' : 'Offline'}</small></span></label>)}</div><p className="switch-display-status" role="status">{targets.length} selected{targets.some(item => !isOnline(item)) ? ' · Remove offline panels or wait for them to reconnect.' : ''}</p></>}
    </fieldset>}
    {!ready && !loadError && <p className="switch-display-status" role="status">Loading saved device LED settings…</p>}
    {loadError && <div className="switch-display-error" role="alert"><p>{loadError}</p><button type="button" onClick={() => void load()}><RefreshCw aria-hidden="true" />Retry loading</button></div>}
    <fieldset disabled={!ready || !!loadError || sendingField !== null || !canControl} className="switch-display-fields">
      <legend className="sr-only">LED settings for every switch on this device</legend>
      <div className="switch-display-preview" aria-label={`Device LED preview at ${previewBrightness} percent brightness`}>
        <span>Preview only</span><div>{(['color_on', 'color_off'] as const).map(field => <div key={field}><span className="switch-display-preview-light" style={{ backgroundColor: validColor(visibleDraft[field]) ? visibleDraft[field] : visibleSaved[field], opacity: previewBrightness / 100 }} /><small>{field === 'color_on' ? 'ON' : 'OFF'}</small></div>)}</div><small>{previewBrightness}%</small>
      </div>
      {groupMode && <p className="switch-display-intro">Saved values below belong to {sourceName}. Only the field you send changes on other panels.</p>}
      {colorRow('color_on')}{colorRow('color_off')}
      <button type="button" className="switch-display-both-colors" disabled={!canSend || !validColor(visibleDraft.color_on) || !validColor(visibleDraft.color_off)} onClick={() => void send('colors')}><Send aria-hidden="true" />{sendingField === 'colors' ? 'Sending both colors…' : 'Send both colors'}</button>
      <div className="switch-display-row">
        <div className="switch-display-row-heading"><label htmlFor={`${id}-brightness`}>Brightness</label><span>{ready ? 'Saved on server: ' : 'Default preview (not loaded): '}{visibleSaved.brightness}%</span></div>
        <div className="switch-display-brightness-controls"><Sun aria-hidden="true" /><input type="range" min="0" max="100" step="1" value={previewBrightness} onChange={event => setDraft(value => ({ ...value, brightness: Number(event.target.value) }))} aria-label="Device LED brightness" /><div className="switch-display-brightness-number"><input id={`${id}-brightness`} type="number" min="0" max="100" step="1" inputMode="numeric" value={Number.isFinite(visibleDraft.brightness) ? visibleDraft.brightness : ''} onChange={event => setDraft(value => ({ ...value, brightness: event.target.valueAsNumber }))} aria-invalid={!validBrightness(visibleDraft.brightness)} /><span>%</span></div></div>
        {!validBrightness(visibleDraft.brightness) && <p className="switch-display-field-error">Use a whole number from 0 to 100.</p>}
        <button type="button" className="switch-display-brightness-send" disabled={!canSend || !validBrightness(visibleDraft.brightness)} onClick={() => void send('brightness')}><Send aria-hidden="true" />{sendingField === 'brightness' ? 'Sending…' : 'Send brightness'}</button>
      </div>
      <button type="button" className="switch-display-send-all" disabled={!canSend || !validColor(visibleDraft.color_on) || !validColor(visibleDraft.color_off) || !validBrightness(visibleDraft.brightness)} onClick={() => void send('all')}><Send aria-hidden="true" />{sendingField === 'all' ? 'Sending all settings…' : 'Send all three settings'}</button>
      {groupMode && <p className="switch-display-intro">Send applies to {targets.length} selected panel{targets.length === 1 ? '' : 's'}.</p>}
      <div className="switch-display-preset"><strong>Last preset</strong><p>{visiblePreset ? `${visiblePreset.config.color_on} ON · ${visiblePreset.config.color_off} OFF · ${visiblePreset.config.brightness}% brightness. Saved from ${visiblePreset.source}.` : 'Your last accepted settings will be saved here for reuse.'}</p><button type="button" disabled={!visiblePreset || !ready || sendingField !== null || !canControl} onClick={() => { if (!visiblePreset || !current(scope) || activeSend.current?.scope === scope) return; setDraft({ ...visiblePreset.config }); setFailure(null); setConfirmation({ scope, message: 'Last preset loaded into the preview. Use Send to apply it to the chosen device or group.' }); }}>Use last preset</button></div>
      <button type="button" className="switch-display-both-colors" disabled={!ready || sendingField !== null || !canControl} onClick={() => { if (!current(scope) || activeSend.current?.scope === scope) return; setDraft({ ...DEFAULT_CONFIG }); setConfirmation(null); setFailure(null); }}>Reset preview to defaults</button>
      <p className="switch-display-intro">Reset changes this preview only. Use Send to save and request the default settings on the device.</p>
    </fieldset>
    {!canControl && <p className="switch-display-status">View only. Device control access is required to send LED settings.</p>}
    {!online && !groupMode && <p className="switch-display-status">Device is offline. Reconnect it before sending settings.</p>}
    {!networkOnline && <p className="switch-display-status">No internet connection. Reconnect before sending settings.</p>}
    {notice && <p className="switch-display-notice" role="status"><CheckCircle2 aria-hidden="true" /><span>{notice}</span></p>}
    {currentOutcomes.length > 0 && <ul className="switch-display-outcomes" aria-label="Device LED update results">{currentOutcomes.map(item => <li key={item.requestedId}><strong>{devices.find(device => device.id === item.deviceRecordId || device.device_id === item.deviceId)?.custom_name || item.deviceId}</strong><span>{item.success ? 'Saved · command sent, hardware unconfirmed' : item.delivery === 'not_sent' ? 'Not sent · settings not saved' : 'Unconfirmed · reload before retrying'}</span></li>)}</ul>}
    {error && <div className="switch-display-error" role="alert"><p>{error}</p><button type="button" onClick={() => void load()}><RefreshCw aria-hidden="true" />Reload saved settings</button></div>}
  </section>;
}
