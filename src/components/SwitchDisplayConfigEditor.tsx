import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CheckCircle2, Palette, RefreshCw, Send, Sun } from 'lucide-react';
import { DEFAULT_SWITCH_DISPLAY_CONFIG, deviceApi, type DeviceDisplayConfig, type DeviceDisplayConfigPatch } from '../services/device';
import { authStorage } from '../services/auth';
import './SwitchDisplayConfigEditor.css';

type ConfigField = keyof DeviceDisplayConfig;
type SendField = ConfigField | 'colors' | 'all';
type EditorScope = { deviceId: string | undefined; sessionIdentity: string };
type ScopedMessage = { scope: EditorScope; message: string } | null;
const DEFAULT_CONFIG: DeviceDisplayConfig = { ...DEFAULT_SWITCH_DISPLAY_CONFIG };
const fieldLabel: Record<ConfigField, string> = { color_on: 'ON color', color_off: 'OFF color', brightness: 'Brightness' };
const validColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const validBrightness = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;

function normalize(value: unknown): DeviceDisplayConfig {
  const config = value as DeviceDisplayConfig | null;
  if (!config || !validColor(config.color_on) || !validColor(config.color_off) || !validBrightness(config.brightness)) throw new Error('The device LED settings could not be confirmed.');
  return { color_on: config.color_on.toUpperCase(), color_off: config.color_off.toUpperCase(), brightness: config.brightness };
}

function configError(value: unknown): string {
  const status = value && typeof value === 'object' ? (value as { status?: number }).status : undefined;
  if (status === 400) return 'The LED settings were rejected. Check both colors and the brightness value.';
  if (status === 403 || status === 404) return 'This device or its LED controls are no longer available with your current access.';
  if (status === 409) return 'The device is offline or another update is pending. Reconnect and reload its saved settings before sending again.';
  return 'The command result could not be confirmed. Reload saved settings before deciding whether to send another update.';
}

export function SwitchDisplayConfigEditor({ deviceId, online, canControl = true }: { deviceId?: string; online: boolean; canControl?: boolean }) {
  const sessionIdentity = authStorage.getSessionIdentity();
  const scopeRef = useRef<EditorScope>({ deviceId, sessionIdentity });
  if (scopeRef.current.deviceId !== deviceId || scopeRef.current.sessionIdentity !== sessionIdentity) scopeRef.current = { deviceId, sessionIdentity };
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
  const request = useRef(0);
  const mounted = useRef(true);
  const activeSend = useRef<{ scope: EditorScope; request: number } | null>(null);
  const live = useRef({ online, canControl, networkOnline });
  live.current = { online, canControl, networkOnline };
  const current = (expected: EditorScope, generation?: number) => mounted.current && scopeRef.current === expected
    && authStorage.isCurrentSession(expected.sessionIdentity) && (generation === undefined || request.current === generation);

  const load = useCallback(async () => {
    if (!current(scope) || activeSend.current?.scope === scope) return;
    const generation = ++request.current;
    setLoadedScope(null); setLoadFailure(null); setFailure(null); setConfirmation(null);
    setSaved(DEFAULT_CONFIG); setDraft(DEFAULT_CONFIG);
    if (!deviceId) { setLoadFailure({ scope, message: 'This device is unavailable. Reopen it and try again.' }); return; }
    try {
      const config = normalize(await deviceApi.getDeviceDisplayConfig(deviceId));
      if (!current(scope, generation)) return;
      setSaved(config); setDraft(config); setLoadedScope(scope);
    } catch {
      if (current(scope, generation)) setLoadFailure({ scope, message: 'Saved device LED settings could not be loaded. Retry before sending changes.' });
    }
  }, [deviceId, scope]);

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
  const sendingField = activeSend.current?.scope === scope ? sending : null;
  const fieldValid = (field: ConfigField) => field === 'brightness' ? validBrightness(draft.brightness) : validColor(draft[field]);
  const canSend = !!deviceId && ready && !loadError && sendingField === null && online && networkOnline && canControl;

  async function send(field: SendField) {
    if (!deviceId || !canSend || !current(scope) || activeSend.current?.scope === scope
      || !live.current.online || !live.current.networkOnline || !live.current.canControl) return;
    if (field === 'all' ? !validColor(draft.color_on) || !validColor(draft.color_off) || !validBrightness(draft.brightness)
      : field === 'colors' ? !validColor(draft.color_on) || !validColor(draft.color_off) : !fieldValid(field)) return;
    const patch: DeviceDisplayConfigPatch = field === 'all'
      ? { color_on: draft.color_on.toUpperCase(), color_off: draft.color_off.toUpperCase(), brightness: draft.brightness }
      : field === 'colors' ? { color_on: draft.color_on.toUpperCase(), color_off: draft.color_off.toUpperCase() }
      : field === 'brightness' ? { brightness: draft.brightness } : { [field]: draft[field].toUpperCase() };
    const operation = { scope, request: ++request.current };
    activeSend.current = operation; setSending(field); setFailure(null); setConfirmation(null);
    try {
      const result = await deviceApi.updateDeviceDisplayConfig(deviceId, patch);
      if (!current(scope, operation.request)) return;
      // The API binds its canonical hardware identifier to this requested device.
      if (result.success !== true || result.scope !== 'device' || result.delivery !== 'broker_accepted' || result.hardwareConfirmed !== false) throw new Error('The update was not confirmed.');
      const config = normalize(result.config);
      setSaved(config);
      // Preserve unrelated edits during a partial send.
      setDraft(previous => ({ ...previous, ...(field === 'all' ? config : field === 'colors'
        ? { color_on: config.color_on, color_off: config.color_off } : { [field]: config[field] }) }));
      setConfirmation({ scope, message: `${field === 'all' ? 'All three settings' : field === 'colors' ? 'Both colors' : fieldLabel[field]} saved for this device. The broker accepted the command; the hardware has not confirmed the change.` });
    } catch (problem) {
      if (current(scope, operation.request)) setFailure({ scope, message: configError(problem) });
    } finally {
      // An old response must not release a newer device's send guard.
      if (activeSend.current === operation) {
        activeSend.current = null;
        if (current(scope, operation.request)) setSending(null);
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
    {!ready && !loadError && <p className="switch-display-status" role="status">Loading saved device LED settings…</p>}
    {loadError && <div className="switch-display-error" role="alert"><p>{loadError}</p><button type="button" onClick={() => void load()}><RefreshCw aria-hidden="true" />Retry loading</button></div>}
    <fieldset disabled={!ready || !!loadError || sendingField !== null || !canControl} className="switch-display-fields">
      <legend className="sr-only">LED settings for every switch on this device</legend>
      <div className="switch-display-preview" aria-label={`Device LED preview at ${previewBrightness} percent brightness`}>
        <span>Preview only</span><div>{(['color_on', 'color_off'] as const).map(field => <div key={field}><span className="switch-display-preview-light" style={{ backgroundColor: validColor(visibleDraft[field]) ? visibleDraft[field] : visibleSaved[field], opacity: previewBrightness / 100 }} /><small>{field === 'color_on' ? 'ON' : 'OFF'}</small></div>)}</div><small>{previewBrightness}%</small>
      </div>
      {colorRow('color_on')}{colorRow('color_off')}
      <button type="button" className="switch-display-both-colors" disabled={!canSend || !validColor(visibleDraft.color_on) || !validColor(visibleDraft.color_off)} onClick={() => void send('colors')}><Send aria-hidden="true" />{sendingField === 'colors' ? 'Sending both colors…' : 'Send both colors'}</button>
      <div className="switch-display-row">
        <div className="switch-display-row-heading"><label htmlFor={`${id}-brightness`}>Brightness</label><span>{ready ? 'Saved on server: ' : 'Default preview (not loaded): '}{visibleSaved.brightness}%</span></div>
        <div className="switch-display-brightness-controls"><Sun aria-hidden="true" /><input type="range" min="0" max="100" step="1" value={previewBrightness} onChange={event => setDraft(value => ({ ...value, brightness: Number(event.target.value) }))} aria-label="Device LED brightness" /><div className="switch-display-brightness-number"><input id={`${id}-brightness`} type="number" min="0" max="100" step="1" inputMode="numeric" value={Number.isFinite(visibleDraft.brightness) ? visibleDraft.brightness : ''} onChange={event => setDraft(value => ({ ...value, brightness: event.target.valueAsNumber }))} aria-invalid={!validBrightness(visibleDraft.brightness)} /><span>%</span></div></div>
        {!validBrightness(visibleDraft.brightness) && <p className="switch-display-field-error">Use a whole number from 0 to 100.</p>}
        <button type="button" className="switch-display-brightness-send" disabled={!canSend || !validBrightness(visibleDraft.brightness)} onClick={() => void send('brightness')}><Send aria-hidden="true" />{sendingField === 'brightness' ? 'Sending…' : 'Send brightness'}</button>
      </div>
      <button type="button" className="switch-display-send-all" disabled={!canSend || !validColor(visibleDraft.color_on) || !validColor(visibleDraft.color_off) || !validBrightness(visibleDraft.brightness)} onClick={() => void send('all')}><Send aria-hidden="true" />{sendingField === 'all' ? 'Sending all settings…' : 'Send all three settings'}</button>
      <button type="button" className="switch-display-both-colors" disabled={!ready || sendingField !== null || !canControl} onClick={() => { if (!current(scope) || activeSend.current?.scope === scope) return; setDraft({ ...DEFAULT_CONFIG }); setConfirmation(null); setFailure(null); }}>Reset preview to defaults</button>
      <p className="switch-display-intro">Reset changes this preview only. Use Send to save and request the default settings on the device.</p>
    </fieldset>
    {!canControl && <p className="switch-display-status">View only. Device control access is required to send LED settings.</p>}
    {!online && <p className="switch-display-status">Device is offline. Reconnect it before sending settings.</p>}
    {!networkOnline && <p className="switch-display-status">No internet connection. Reconnect before sending settings.</p>}
    {notice && <p className="switch-display-notice" role="status"><CheckCircle2 aria-hidden="true" /><span>{notice}</span></p>}
    {error && <div className="switch-display-error" role="alert"><p>{error}</p><button type="button" onClick={() => void load()}><RefreshCw aria-hidden="true" />Reload saved settings</button></div>}
  </section>;
}
