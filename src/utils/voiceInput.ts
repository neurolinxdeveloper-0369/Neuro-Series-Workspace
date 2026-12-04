export type VoiceState = 'idle' | 'starting' | 'listening' | 'review' | 'unsupported' | 'denied' | 'no-speech' | 'network-error' | 'unavailable' | 'cancelled';
export interface VoiceRecognition {
  lang: string; continuous: boolean; interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; abort(): void; stop?(): void;
}
type VoiceOperation = { recognizer: VoiceRecognition; current: () => boolean; timer?: ReturnType<typeof setTimeout> };

/** Dictation only. Recognized speech never dispatches device or assistant actions. */
export class VoiceInputController {
  private active: VoiceOperation | null = null;
  private disposed = false;
  private callbacks: { state: (value: VoiceState) => void; transcript: (value: string) => void };
  constructor(callbacks: { state: (value: VoiceState) => void; transcript: (value: string) => void }) { this.callbacks = callbacks; }
  isBusy() { return this.active !== null; }

  start(factory: (() => VoiceRecognition) | undefined, current: () => boolean) {
    if (this.disposed || this.active || !current()) return;
    if (!factory) { this.callbacks.state('unsupported'); return; }
    let recognizer: VoiceRecognition;
    try { recognizer = factory(); } catch { this.callbacks.state('unavailable'); return; }
    const operation: VoiceOperation = { recognizer, current };
    this.active = operation;
    const valid = () => !this.disposed && this.active === operation && current();
    const finish = (state: VoiceState, text?: string) => {
      if (!valid()) { if (this.active === operation) this.release(operation); return; }
      this.release(operation);
      if (text !== undefined) this.callbacks.transcript(text);
      this.callbacks.state(state);
    };
    recognizer.lang = 'en-IN'; recognizer.continuous = false; recognizer.interimResults = false;
    recognizer.onstart = () => { if (valid()) this.callbacks.state('listening'); };
    recognizer.onresult = event => {
      const result = event.results?.[0]?.[0]?.transcript;
      const text = typeof result === 'string' ? result.trim().slice(0, 1000) : '';
      finish(text ? 'review' : 'no-speech', text || undefined);
    };
    recognizer.onerror = event => finish(event.error === 'not-allowed' || event.error === 'service-not-allowed' ? 'denied'
      : event.error === 'no-speech' ? 'no-speech' : event.error === 'network' ? 'network-error' : event.error === 'aborted' ? 'cancelled' : 'unavailable');
    recognizer.onend = () => finish('no-speech');
    operation.timer = setTimeout(() => finish('no-speech'), 20000);
    this.callbacks.state('starting');
    try { recognizer.start(); } catch (error) {
      finish(error && typeof error === 'object' && 'name' in error && error.name === 'NotAllowedError' ? 'denied' : 'unavailable');
    }
  }

  cancel() {
    const operation = this.active;
    if (!operation) return;
    const current = !this.disposed && operation.current();
    this.release(operation);
    if (current) this.callbacks.state('cancelled');
  }
  dispose() { this.disposed = true; if (this.active) this.release(this.active); }
  private release(operation: VoiceOperation) {
    if (this.active !== operation) return;
    this.active = null; clearTimeout(operation.timer);
    const recognizer = operation.recognizer;
    recognizer.onstart = null; recognizer.onresult = null; recognizer.onerror = null; recognizer.onend = null;
    try { recognizer.abort(); } catch { /* The browser may have already ended recognition. */ }
  }
}

export function voiceStateMessage(state: VoiceState): string {
  return {
    idle: '', starting: 'Starting microphone…', listening: 'Listening. Speak, then review your message before sending.',
    review: 'Voice text is ready. Review it and tap Send.', unsupported: 'Voice input is unavailable here. Type your message instead.',
    denied: 'Microphone access was denied. Allow it in device or browser settings, or type your message.',
    'no-speech': 'No speech was captured. Try again or type your message.',
    'network-error': 'The voice service could not connect. Check your connection or type your message.',
    unavailable: 'The microphone could not start. Check that it is available, or type your message.',
    cancelled: 'Voice input stopped. You can type your message.',
  }[state];
}
