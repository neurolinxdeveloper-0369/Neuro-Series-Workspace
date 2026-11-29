import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Palette, RefreshCw, Send, Sun } from 'lucide-react';
import { DEFAULT_SWITCH_DISPLAY_CONFIG, deviceApi, type SwitchDisplayConfig, type SwitchDisplayConfigPatch } from '../services/device';
import './SwitchDisplayConfigEditor.css';

type ConfigField = keyof SwitchDisplayConfig;
const DEFAULT_CONFIG: SwitchDisplayConfig = { ...DEFAULT_SWITCH_DISPLAY_CONFIG };
const fieldLabel: Record<ConfigField, string> = { color_on: 'ON color', color_off: 'OFF color', brightness: 'Brightness' };
const validColor = (value: string) => /^#[0-9a-f]{6}$/i.test(value);
const validBrightness = (value: number) => Number.isInteger(value) && value >= 0 && value <= 100;
const configError = (value: unknown) => value instanceof Error ? value.message.replace(/^API Error \[\d+\]:\s*/, '') : 'The settings could not be sent. Try again.';

function normalize(config: SwitchDisplayConfig): SwitchDisplayConfig {
  return {
    color_on: validColor(config.color_on) ? config.color_on.toUpperCase() : DEFAULT_CONFIG.color_on,
    color_off: validColor(config.color_off) ? config.color_off.toUpperCase() : DEFAULT_CONFIG.color_off,
    brightness: validBrightness(config.brightness) ? config.brightness : DEFAULT_CONFIG.brightness,
  };
}

export function SwitchDisplayConfigEditor({ deviceId, channel, online }: { deviceId?: string; channel: number; online: boolean }) {
  const [saved, setSaved] = useState<SwitchDisplayConfig>(DEFAULT_CONFIG);
  const [draft, setDraft] = useState<SwitchDisplayConfig>(DEFAULT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState<ConfigField | 'colors' | 'all' | null>(null);
  const [networkOnline, setNetworkOnline] = useState(navigator.onLine);
  const request = useRef(0);
  const mounted = useRef(true);
  const sendingRef = useRef(false);

  const load = useCallback(async () => {
    const current = ++request.current;
    setLoading(true); setLoadError(''); setError(''); setNotice('');
    if (!deviceId) { setLoadError('This device is unavailable. Reopen it and try again.'); setLoading(false); return; }
    try {
      const config = normalize(await deviceApi.getSwitchDisplayConfig(deviceId, channel));
      if (!mounted.current || current !== request.current) return;
      setSaved(config); setDraft(config);
    } catch {
      if (mounted.current && current === request.current) setLoadError('Saved switch settings could not be loaded. Retry before sending changes.');
    } finally { if (mounted.current && current === request.current) setLoading(false); }
  }, [deviceId, channel]);

  useEffect(() => {
    mounted.current = true;
    void load();
    const updateConnection = () => setNetworkOnline(navigator.onLine);
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    return () => {
      mounted.current = false; request.current++;
      window.removeEventListener('online', updateConnection); window.removeEventListener('offline', updateConnection);
    };
  }, [load]);

  const fieldValid = (field: ConfigField) => field === 'brightness' ? validBrightness(draft.brightness) : validColor(draft[field]);
  const canSend = !!deviceId && !loading && !loadError && !sending && online && networkOnline;

  async function send(field: ConfigField | 'colors' | 'all') {
    if (!deviceId || !canSend || sendingRef.current) return;
    if (field === 'all' ? !validColor(draft.color_on) || !validColor(draft.color_off) || !validBrightness(draft.brightness)
      : field === 'colors' ? !validColor(draft.color_on) || !validColor(draft.color_off) : !fieldValid(field)) return;
    const patch: SwitchDisplayConfigPatch = field === 'all'
      ? { color_on: draft.color_on.toUpperCase(), color_off: draft.color_off.toUpperCase(), brightness: draft.brightness }
      : field === 'colors' ? { color_on: draft.color_on.toUpperCase(), color_off: draft.color_off.toUpperCase() }
      : field === 'brightness' ? { brightness: draft.brightness } : { [field]: draft[field].toUpperCase() };
    const current = ++request.current;
    sendingRef.current = true; setSending(field); setError(''); setNotice('');
    try {
      const result = await deviceApi.updateSwitchDisplayConfig(deviceId, channel, patch);
      if (!mounted.current || current !== request.current) return;
      if (!result.success || result.channel !== channel || result.delivery !== 'broker_accepted') throw new Error('The update was not accepted. Try again.');
      const config = normalize(result.config);
      setSaved(config);
      // A one-field send must preserve edits that the user has not sent yet.
      setDraft(previous => ({ ...previous, ...(field === 'all' ? config : field === 'colors'
        ? { color_on: config.color_on, color_off: config.color_off } : { [field]: config[field] }) }));
      setNotice(`${field === 'all' ? 'All three settings' : field === 'colors' ? 'Both colors' : fieldLabel[field]} saved for Switch ${channel}. Command accepted for delivery. Device confirmation is unavailable.`);
    } catch (failure) {
      if (mounted.current && current === request.current) setError(configError(failure));
    } finally {
      sendingRef.current = false;
      if (mounted.current && current === request.current) setSending(null);
    }
  }

  const previewBrightness = validBrightness(draft.brightness) ? draft.brightness : saved.brightness;
  const colorRow = (field: 'color_on' | 'color_off') => <div className="switch-display-row">
    <div className="switch-display-row-heading"><label htmlFor={`switch-display-${channel}-${field}`}>{fieldLabel[field]}</label><span>Saved: {saved[field]}</span></div>
    <div className="switch-display-color-controls">
      <input type="color" value={validColor(draft[field]) ? draft[field] : saved[field]} onChange={event => setDraft(value => ({ ...value, [field]: event.target.value.toUpperCase() }))} aria-label={`Pick ${fieldLabel[field].toLowerCase()} for Switch ${channel}`} />
      <input id={`switch-display-${channel}-${field}`} type="text" value={draft[field]} maxLength={7} spellCheck={false} autoComplete="off" onChange={event => setDraft(value => ({ ...value, [field]: event.target.value.toUpperCase() }))} aria-invalid={!validColor(draft[field])} aria-describedby={!validColor(draft[field]) ? `switch-display-${channel}-${field}-error` : undefined} />
      <button type="button" disabled={!canSend || !validColor(draft[field])} onClick={() => void send(field)} aria-label={`Send ${fieldLabel[field]} for Switch ${channel}`}><Send aria-hidden="true" />{sending === field ? 'Sending…' : 'Send'}</button>
    </div>
    {!validColor(draft[field]) && <p id={`switch-display-${channel}-${field}-error`} className="switch-display-field-error">Use a six-digit color, such as #33B5E5.</p>}
  </div>;

  return <section className="switch-display-editor" aria-labelledby={`switch-display-title-${channel}`}>
    <div className="switch-display-heading"><span className="switch-display-heading-icon"><Palette aria-hidden="true" /></span><div><h3 id={`switch-display-title-${channel}`}>Switch LED appearance</h3><p>Applies to Switch {channel} only.</p></div></div>
    <p className="switch-display-intro">Send saves these LED settings for this switch. Use Save Switch for its name and icon.</p>
    {loading && <p className="switch-display-status" role="status">Loading saved settings for Switch {channel}…</p>}
    {loadError && <div className="switch-display-error" role="alert"><p>{loadError}</p><button type="button" onClick={() => void load()}><RefreshCw aria-hidden="true" />Retry loading</button></div>}
    <fieldset disabled={loading || !!loadError || sending !== null} className="switch-display-fields">
      <legend className="sr-only">LED settings for Switch {channel}</legend>
      <div className="switch-display-preview" aria-label={`Switch ${channel} LED color preview at ${previewBrightness} percent brightness`}>
        <span>LED preview</span><div>{(['color_on', 'color_off'] as const).map(field => <div key={field}><span className="switch-display-preview-light" style={{ backgroundColor: validColor(draft[field]) ? draft[field] : saved[field], opacity: previewBrightness / 100 }} /><small>{field === 'color_on' ? 'ON' : 'OFF'}</small></div>)}</div><small>{previewBrightness}%</small>
      </div>
      {colorRow('color_on')}{colorRow('color_off')}
      <button type="button" className="switch-display-both-colors" disabled={!canSend || !validColor(draft.color_on) || !validColor(draft.color_off)} onClick={() => void send('colors')}><Send aria-hidden="true" />{sending === 'colors' ? 'Sending both colors…' : 'Send both colors'}</button>
      <div className="switch-display-row">
        <div className="switch-display-row-heading"><label htmlFor={`switch-display-${channel}-brightness`}>Brightness</label><span>Saved: {saved.brightness}%</span></div>
        <div className="switch-display-brightness-controls"><Sun aria-hidden="true" /><input type="range" min="0" max="100" step="1" value={previewBrightness} onChange={event => setDraft(value => ({ ...value, brightness: Number(event.target.value) }))} aria-label={`Brightness for Switch ${channel}`} /><div className="switch-display-brightness-number"><input id={`switch-display-${channel}-brightness`} type="number" min="0" max="100" step="1" inputMode="numeric" value={Number.isFinite(draft.brightness) ? draft.brightness : ''} onChange={event => setDraft(value => ({ ...value, brightness: event.target.valueAsNumber }))} aria-invalid={!validBrightness(draft.brightness)} /><span>%</span></div></div>
        {!validBrightness(draft.brightness) && <p className="switch-display-field-error">Use a whole number from 0 to 100.</p>}
        <button type="button" className="switch-display-brightness-send" disabled={!canSend || !validBrightness(draft.brightness)} onClick={() => void send('brightness')}><Send aria-hidden="true" />{sending === 'brightness' ? 'Sending…' : 'Send brightness'}</button>
      </div>
      <button type="button" className="switch-display-send-all" disabled={!canSend || !validColor(draft.color_on) || !validColor(draft.color_off) || !validBrightness(draft.brightness)} onClick={() => void send('all')}><Send aria-hidden="true" />{sending === 'all' ? 'Sending all settings…' : 'Send all three settings'}</button>
    </fieldset>
    {!online && <p className="switch-display-status">Device is offline. Reconnect it before sending settings.</p>}
    {!networkOnline && <p className="switch-display-status">No internet connection. Reconnect before sending settings.</p>}
    {notice && <p className="switch-display-notice" role="status"><CheckCircle2 aria-hidden="true" /><span>{notice}</span></p>}
    {error && <p className="switch-display-error" role="alert">{error}</p>}
  </section>;
}
