import type { HelpTopic } from './HelpCenter';
import { HomeInvitationOpenApp } from './HomeInvitationOpenApp';
import { useState, useEffect, useRef, useCallback } from 'react';
import { ArrowLeft, X, Loader2, AlertCircle, Mail, RotateCw, CheckCircle2 } from 'lucide-react';
import { getAssetUrl } from '../utils/assets';
import { authStorage, authApi, type UserProfile } from '../services/auth';
import { NeuroLoader } from './NeuroLoader';
import { useGoogleSignIn } from '../hooks/useGoogleSignIn';
import { cooldownSeconds, editOtp, emptyOtp, normalizeSignInIdentifier, signInIdentityKey, type SignInMethod } from '../utils/otpInput';
import { signInFailure } from '../utils/signInFailure';

// Brand-accurate WhatsApp SVG Icon
const WhatsAppIcon = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor">
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
  </svg>
);

type OtpChallenge = { method: SignInMethod; identifier: string; key: string; expiresAt: number };
type OtpAction = 'send' | 'resend' | 'verify';
const REMEMBERED_ID_KEY = 'neuro_sign_in_identifier';

function readRememberedIdentifier(): { method: SignInMethod; identifier: string } | null {
  try {
    const value = JSON.parse(localStorage.getItem(REMEMBERED_ID_KEY) || 'null');
    if (!value || !['email', 'whatsapp'].includes(value.method) || typeof value.identifier !== 'string') return null;
    const normalized = normalizeSignInIdentifier(value.method, value.identifier);
    return normalized ? { method: value.method, identifier: value.method === 'whatsapp' ? normalized.slice(3) : normalized } : null;
  } catch { return null; }
}

function saveRememberedIdentifier(method: SignInMethod, identifier: string, remember: boolean): boolean {
  try {
    const normalized = remember ? normalizeSignInIdentifier(method, identifier) : null;
    if (normalized) localStorage.setItem(REMEMBERED_ID_KEY, JSON.stringify({ method, identifier: method === 'whatsapp' ? normalized.slice(3) : normalized }));
    else localStorage.removeItem(REMEMBERED_ID_KEY);
    return true;
  } catch { return false; }
}

const boundedSeconds = (value: number | undefined, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(3600, Math.ceil(value))) : fallback;

interface SignInScreenProps {
  sessionEnded?: boolean;
  invitationCode?: string;
  isOpen: boolean;
  onClose: () => void;
  onHelp: (topic: HelpTopic) => void;
  onSignInSuccess?: (user: UserProfile) => void;
}

export const SignInScreen = ({ isOpen, onClose, onSignInSuccess, onHelp, invitationCode, sessionEnded = false }: SignInScreenProps) => {
  const [preference] = useState(readRememberedIdentifier);
  const [step, setStep] = useState<'identifier' | 'otp'>('identifier');
  const [authMethod, setAuthMethod] = useState<SignInMethod>(preference?.method || 'whatsapp');
  const [identifier, setIdentifier] = useState(preference?.identifier || '');
  const [otp, setOtp] = useState<string[]>(emptyOtp);
  const [rememberId, setRememberId] = useState(!!preference);
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [otpAction, setOtpAction] = useState<OtpAction | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleFailed, setGoogleFailed] = useState(false);
  const [sendDeadlines, setSendDeadlines] = useState<Record<string, number>>({});
  const [verifyDeadlines, setVerifyDeadlines] = useState<Record<string, number>>({});
  const [now, setNow] = useState(Date.now);
  const [focusTick, setFocusTick] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [otpInvalid, setOtpInvalid] = useState(false);
  const displayError = errorMessage?.replace(/^API Error \[\d{3}\]:\s*/i, '');
  const otpInputsRef = useRef<(HTMLInputElement | null)[]>([]);
  const identifierInputRef=useRef<HTMLInputElement|null>(null);
  const otpFocus = useRef(0);
  const otpValue = useRef<string[]>(emptyOtp());
  const generation = useRef(0);
  const inFlight = useRef<number | null>(null);
  const open = useRef(isOpen); open.current = isOpen;
  const googleBusy = useRef(false);
  const cancelGoogle = useRef<() => void>(() => {});

  const clearOtp = useCallback(() => { otpValue.current = emptyOtp(); otpFocus.current = 0; setOtp(otpValue.current); setOtpInvalid(false); }, []);
  const invalidateOtp = useCallback(() => { generation.current++; inFlight.current = null; setOtpAction(null); }, []);
  const cancelAll = () => { invalidateOtp(); cancelGoogle.current(); };
  const closeScreen = () => { cancelAll(); clearOtp(); setChallenge(null); onClose(); };
  const completeSignIn = (user: UserProfile) => { cancelAll(); clearOtp(); setChallenge(null); onSignInSuccess?.(user); onClose(); };
  const google = useGoogleSignIn({
    isOpen,
    onSuccess: user => { if (open.current) completeSignIn(user); },
    onError: message => { if (open.current) { setErrorMessage(message); setGoogleFailed(true); } },
    onLoading: loading => { googleBusy.current = loading; setGoogleLoading(loading); },
  });
  cancelGoogle.current = google.cancel;
  const isLoading = otpAction !== null || googleLoading || google.isPending;
  const normalizedIdentifier = normalizeSignInIdentifier(authMethod, identifier);
  const identifierKey = normalizedIdentifier ? signInIdentityKey(authMethod, normalizedIdentifier) : '';
  const activeKey = step === 'otp' && challenge ? challenge.key : identifierKey;
  const resendCooldown = cooldownSeconds(sendDeadlines[activeKey], now);
  const verifyCooldown = cooldownSeconds(verifyDeadlines[challenge?.key || ''], now);
  const canResumeChallenge = !!challenge && challenge.key === identifierKey && challenge.expiresAt > now;

  useEffect(() => {
    invalidateOtp(); clearOtp(); setStep('identifier'); setChallenge(null); setSuccessMessage(null); setGoogleFailed(false);
    if (isOpen) {
      const remembered = readRememberedIdentifier();
      setAuthMethod(remembered?.method || 'whatsapp'); setIdentifier(remembered?.identifier || ''); setRememberId(!!remembered); setNow(Date.now());
    } else setErrorMessage(null);
    return () => { generation.current++; inFlight.current = null; };
  }, [isOpen, invalidateOtp, clearOtp]);

  useEffect(() => {
    if (!isOpen) return;
    const updateClock = () => setNow(Date.now());
    const timer = window.setInterval(updateClock, 1000);
    window.addEventListener('focus', updateClock); document.addEventListener('visibilitychange', updateClock);
    return () => { clearInterval(timer); window.removeEventListener('focus', updateClock); document.removeEventListener('visibilitychange', updateClock); };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => { if(step==='identifier'){identifierInputRef.current?.focus();return;}otpInputsRef.current[otpFocus.current]?.focus(); otpInputsRef.current[otpFocus.current]?.select(); }, 0);
    return () => clearTimeout(timer);
  }, [isOpen, step, focusTick]);

  const isCurrent = (requestId: number) => open.current && generation.current === requestId && inFlight.current === requestId;
  const begin = (action: OtpAction): number | null => {
    if (!open.current || inFlight.current !== null || googleBusy.current) return null;
    cancelGoogle.current();
    const requestId = ++generation.current;
    inFlight.current = requestId; setOtpAction(action); setErrorMessage(null); setSuccessMessage(null); setOtpInvalid(false);
    return requestId;
  };
  const finish = (requestId: number) => { if (isCurrent(requestId)) { inFlight.current = null; setOtpAction(null); } };
  const setCooldown = (key: string, seconds: number, verify = false) => {
    const deadline = Date.now() + seconds * 1000;
    const update = verify ? setVerifyDeadlines : setSendDeadlines;
    update(values => ({ ...values, [key]: Math.max(values[key] || 0, deadline) })); setNow(Date.now());
  };
  const requestFailed = (failure: unknown, key: string, verify = false) => {
    const guidance = signInFailure(failure, authMethod, verify);
    if (guidance.retryAfterSeconds) setCooldown(key, guidance.retryAfterSeconds, verify);
    setErrorMessage(guidance.message); setOtpInvalid(guidance.invalidCode);
  };
  const remember = (method: SignInMethod, value: string, selected: boolean) => {
    if (!saveRememberedIdentifier(method, value, selected) && selected) { setRememberId(false); setErrorMessage('This browser cannot remember your ID. You can still sign in.'); }
  };
  const changeMethod = (method: SignInMethod) => {
    if (method === authMethod) return;
    cancelAll(); clearOtp(); setChallenge(null); setAuthMethod(method); setIdentifier(''); setErrorMessage(null); setSuccessMessage(null);
    remember(method, '', rememberId);
  };
  const changeIdentifier = (value: string) => {
    cancelAll(); clearOtp(); setIdentifier(value); setErrorMessage(null); setSuccessMessage(null);
    if (challenge && signInIdentityKey(authMethod, normalizeSignInIdentifier(authMethod, value) || '') !== challenge.key) setChallenge(null);
    remember(authMethod, value, rememberId);
  };
  const changeRememberId = (selected: boolean) => { setRememberId(selected); remember(authMethod, identifier, selected); };
  const backToIdentifier = () => { cancelAll(); clearOtp(); setStep('identifier'); setErrorMessage(null); setSuccessMessage(null); };
  const handleBack = () => { if (step === 'otp') backToIdentifier(); else closeScreen(); };

  async function handleIdentifierSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!normalizedIdentifier) { setErrorMessage(authMethod === 'email' ? 'Enter a valid email address.' : 'Enter a 10-digit Indian mobile number, with or without +91.'); return; }
    if (canResumeChallenge) { clearOtp(); setStep('otp'); setErrorMessage(null); setSuccessMessage(null); setFocusTick(value => value + 1); return; }
    if (cooldownSeconds(sendDeadlines[identifierKey], Date.now()) > 0) return;
    const requestId = begin('send'); if (requestId === null) return;
    const target = { method: authMethod, identifier: normalizedIdentifier, key: identifierKey };
    try {
      const result = target.method === 'email' ? await authApi.sendEmailOtp(target.identifier) : await authApi.sendWhatsAppOtp(target.identifier);
      if (!isCurrent(requestId)) return;
      if (result.success !== true) { requestFailed({ status: 503, code: 'AUTH_DELIVERY_UNAVAILABLE' }, target.key); return; }
      setChallenge({ ...target, expiresAt: Date.now() + boundedSeconds(result.expiresInSeconds, target.method === 'email' ? 600 : 300) * 1000 });
      setCooldown(target.key, boundedSeconds(result.resendAfterSeconds, 60)); clearOtp(); setStep('otp'); setFocusTick(value => value + 1);
      setSuccessMessage(target.method === 'email'
        ? `A 6-digit verification code was sent to ${target.identifier}.`
        : `WhatsApp code request accepted for ${target.identifier}. Delivery has not been confirmed.`);
      remember(target.method, target.identifier, rememberId);
    } catch (failure) { if (isCurrent(requestId)) requestFailed(failure, target.key); }
    finally { finish(requestId); }
  }

  const updateOtp = (index: number, value: string, paste = false) => {
    if (inFlight.current !== null || googleBusy.current) return;
    const result = editOtp(otpValue.current, index, value, paste);
    otpValue.current = result.digits; setOtp(result.digits); setOtpInvalid(false); setErrorMessage(null);
    otpFocus.current = result.focusIndex; setFocusTick(tick => tick + 1);
    otpInputsRef.current[result.focusIndex]?.focus(); otpInputsRef.current[result.focusIndex]?.select();
  };
  const handleOtpChange = (index: number, value: string) => updateOtp(index, value);
  const handleOtpPaste = (index: number, event: React.ClipboardEvent) => { event.preventDefault(); updateOtp(index, event.clipboardData.getData('text'), true); };
  const handleOtpKeyDown = (index: number, event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? 5 : Math.max(0, Math.min(5, index + (event.key === 'ArrowLeft' ? -1 : 1)));
      otpInputsRef.current[next]?.focus(); otpInputsRef.current[next]?.select();
    } else if (event.key === 'Backspace' && !otpValue.current[index] && index > 0) {
      event.preventDefault(); updateOtp(index - 1, '');
    }
  };

  async function handleOtpSubmit(event: React.FormEvent) {
    event.preventDefault();
    const target = challenge; const code = otpValue.current.join('');
    if (!target || !/^\d{6}$/.test(code) || cooldownSeconds(verifyDeadlines[target.key], Date.now()) > 0) return;
    const requestId = begin('verify'); if (requestId === null) return;
    try {
      const result = target.method === 'email'
        ? await authApi.verifyEmailOtp(target.identifier, code, undefined, { persistSession: false })
        : await authApi.verifyWhatsAppOtp(target.identifier, code, undefined, { persistSession: false });
      if (!isCurrent(requestId)) return;
      if (result.success === true && result.user && result.token) { authStorage.setSession(result.token, result.user); completeSignIn(result.user); }
      else { requestFailed({ status: 400 }, target.key, true); }
    } catch (failure) { if (isCurrent(requestId)) requestFailed(failure, target.key, true); }
    finally { finish(requestId); }
  }

  async function handleResendOtp() {
    const target = challenge;
    if (!target || cooldownSeconds(sendDeadlines[target.key], Date.now()) > 0) return;
    const requestId = begin('resend'); if (requestId === null) return;
    try {
      const result = target.method === 'email' ? await authApi.sendEmailOtp(target.identifier) : await authApi.sendWhatsAppOtp(target.identifier);
      if (!isCurrent(requestId)) return;
      if (result.success !== true) { requestFailed({ status: 503, code: 'AUTH_DELIVERY_UNAVAILABLE' }, target.key); return; }
      setChallenge({ ...target, expiresAt: Date.now() + boundedSeconds(result.expiresInSeconds, target.method === 'email' ? 600 : 300) * 1000 });
      setCooldown(target.key, boundedSeconds(result.resendAfterSeconds, 60)); clearOtp(); setFocusTick(value => value + 1);
      setSuccessMessage(target.method === 'email'
        ? `A new code was sent to ${target.identifier}. Use the newest code.`
        : `New WhatsApp code request accepted for ${target.identifier}. Delivery has not been confirmed. Use the newest code if it arrives.`);
    } catch (failure) { if (isCurrent(requestId)) requestFailed(failure, target.key); }
    finally { finish(requestId); }
  }

  async function handleGoogleSignInClick() {
    if (inFlight.current !== null || googleBusy.current || !open.current) return;
    invalidateOtp(); clearOtp(); setChallenge(null); setErrorMessage(null); setSuccessMessage(null);
    googleBusy.current = true; setGoogleLoading(true); setGoogleFailed(false);
    try { await google.start(); }
    catch { googleBusy.current = false; setGoogleLoading(false); if (open.current) {setErrorMessage('Could not open Google sign-in. Try again.');setGoogleFailed(true);} }
  }

  if (!isOpen) return null;

  return (
    <div
      className="signin-screen app-screen fixed inset-0 z-50 overflow-y-auto flex flex-col justify-between select-none pointer-events-auto font-sans animate-in fade-in duration-200"
    >
      {/* Real-time Neuro Touch Glowing Light Blue Loader */}
      {isLoading && <><div role="status" aria-live="polite"><NeuroLoader message={googleLoading || google.isPending ? 'Completing Google sign-in…' : otpAction === 'verify' ? 'Verifying code…' : authMethod === 'whatsapp' ? 'Requesting verification code…' : 'Sending verification code…'} /></div><button type="button" onClick={closeScreen} className="fixed bottom-6 left-1/2 z-[110] min-h-11 -translate-x-1/2 rounded-xl border border-sky-200 bg-white px-5 text-sm font-semibold text-sky-800 shadow-sm">Cancel sign-in</button></>}

      {/* Top Header */}
      <header className="screen-top-header w-full shrink-0 flex items-center justify-between px-5 sm:px-10 py-5 sm:py-6">
        <div className="flex items-center gap-3">
          <button
            onClick={handleBack}
            className="p-2 -ml-2 rounded-full text-slate-700 hover:text-slate-900 hover:bg-white/60 transition-colors cursor-pointer"
            aria-label="Go back" data-screen-back
          >
            <ArrowLeft className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2.2} />
          </button>
          <span className="text-base sm:text-xl font-bold text-slate-900 tracking-tight font-sans">
            Neuro Touch Account
          </span>
        </div>

        <button
          onClick={closeScreen}
          className="p-2 rounded-full text-slate-600 hover:text-slate-900 hover:bg-white/60 transition-colors cursor-pointer"
          aria-label="Close"
        >
          <X className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2.2} />
        </button>
      </header>

      {/* Main Content Area */}
      <main className="w-full max-w-md mx-auto px-6 py-4 sm:py-10 shrink-0 flex flex-col items-center justify-center flex-1">
        {sessionEnded && <p role="status" className="mb-4 w-full rounded-2xl border border-sky-200 bg-white p-4 text-sm text-slate-800">Your session ended. Sign in again to access your home.</p>}
        {invitationCode && <div className="mb-4 w-full"><HomeInvitationOpenApp code={invitationCode} /></div>}
        {/* Step 1: Identifier Entry */}
        {step === 'identifier' && (
          <div className="w-full flex flex-col items-center animate-in fade-in duration-200">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 text-center leading-snug tracking-tight mb-6 max-w-sm sm:max-w-md font-sans">
              {sessionEnded ? 'Sign in again' : 'Sign in to Neuro Touch'}
            </h1>

            {/* Error banner */}
            {errorMessage && (
              <div id="signin-error" role="alert" className="w-full mb-4 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm flex items-start gap-2.5 animate-in fade-in duration-150">
                <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
                <div className="flex-1 font-medium leading-relaxed">{displayError}</div>
              </div>
            )}

            {/* WhatsApp OTP vs Email OTP Method Tabs */}
            <div className="flex items-center justify-center p-1 bg-white/80 backdrop-blur-md rounded-2xl border border-white/90 shadow-2xs mb-5 w-full">
              <button
                type="button"
                onClick={() => changeMethod('whatsapp')}
                disabled={isLoading}
                aria-pressed={authMethod === 'whatsapp'}
                className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl font-bold text-xs sm:text-sm transition-all cursor-pointer ${
                  authMethod === 'whatsapp'
                    ? 'bg-[#25D366] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/40'
                }`}
              >
                <WhatsAppIcon className="w-4 h-4" />
                <span>WhatsApp OTP</span>
              </button>
              <button
                type="button"
                onClick={() => changeMethod('email')}
                disabled={isLoading}
                aria-pressed={authMethod === 'email'}
                className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl font-bold text-xs sm:text-sm transition-all cursor-pointer ${
                  authMethod === 'email'
                    ? 'bg-[#0284c7] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/40'
                }`}
              >
                <Mail className="w-4 h-4" />
                <span>Email OTP</span>
              </button>
            </div>

            {/* Identifier Form */}
            <form onSubmit={handleIdentifierSubmit} aria-busy={isLoading} className="w-full space-y-4">
              {authMethod === 'whatsapp' ? (
                <div>
                  <label htmlFor="signin-phone" className="mb-2 block text-sm font-semibold text-slate-800">Indian WhatsApp mobile number</label>
                  <div className="relative flex items-center bg-white rounded-2xl border border-slate-300 focus-within:border-[#25D366] focus-within:ring-4 focus-within:ring-emerald-100 shadow-xs transition-all">
                    <div className="pl-4 pr-2.5 flex items-center gap-1.5 text-slate-600 font-semibold text-xs sm:text-sm select-none border-r border-slate-200 my-2">
                      <WhatsAppIcon className="w-4 h-4 text-[#25D366]" />
                      <span>+91</span>
                    </div>
                    <input
                      id="signin-phone"
                      ref={identifierInputRef}
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel-national"
                      maxLength={32}
                      value={identifier}
                      onChange={event => changeIdentifier(event.target.value)}
                      aria-describedby={errorMessage ? 'signin-phone-help signin-error' : 'signin-phone-help'}
                      placeholder="Enter 10-digit mobile number"
                      disabled={isLoading}
                      required
                      autoFocus
                      className="w-full px-3.5 py-3.5 bg-transparent text-slate-900 placeholder:text-slate-400 font-sans text-sm sm:text-base outline-none disabled:opacity-60 font-medium"
                    />
                  </div>
                  <p id="signin-phone-help" className="text-[11px] sm:text-xs text-slate-500 font-medium mt-1.5 px-1">
                    Enter an Indian mobile number to request a 6-digit code via WhatsApp. Delivery is not confirmed by the request.
                  </p>
                </div>
              ) : (
                <div>
                  <label htmlFor="signin-email" className="mb-2 block text-sm font-semibold text-slate-800">Email address</label>
                  <div className="relative flex items-center bg-white rounded-2xl border border-slate-300 focus-within:border-[#0284c7] focus-within:ring-4 focus-within:ring-sky-100 shadow-xs transition-all">
                    <div className="pl-4 pr-2 text-slate-400">
                      <Mail className="w-4 h-4 text-[#0284c7]" />
                    </div>
                    <input
                      id="signin-email"
                      ref={identifierInputRef}
                      type="email"
                      autoComplete="email"
                      maxLength={254}
                      value={identifier}
                      onChange={event => changeIdentifier(event.target.value)}
                      aria-describedby={errorMessage ? 'signin-email-help signin-error' : 'signin-email-help'}
                      placeholder="name@example.com"
                      disabled={isLoading}
                      required
                      autoFocus
                      className="w-full px-3 py-3.5 bg-transparent text-slate-900 placeholder:text-slate-400 font-sans text-sm sm:text-base outline-none disabled:opacity-60"
                    />
                  </div>
                  <p id="signin-email-help" className="text-[11px] sm:text-xs text-slate-500 font-medium mt-1.5 px-1">
                    A 6-digit verification code will be sent to your email.
                  </p>
                </div>
              )}

              {/* Remember my ID */}
              <div className="flex items-center pt-0.5">
                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberId}
                    onChange={event => changeRememberId(event.target.checked)}
                    disabled={isLoading}
                    className="w-4 h-4 rounded text-[#0284c7] focus:ring-[#0284c7] border-slate-300 accent-[#0284c7] cursor-pointer"
                  />
                  <span className="text-xs sm:text-sm font-medium text-slate-700 font-sans">
                    Remember my ID
                  </span>
                </label>
              </div>

              {/* Next Button */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isLoading || (resendCooldown > 0 && !canResumeChallenge)}
                  className={`w-full py-3.5 px-6 rounded-2xl text-white font-bold text-sm sm:text-base tracking-wide transition-all duration-200 shadow-md active:scale-[0.99] flex items-center justify-center cursor-pointer disabled:opacity-70 ${
                    authMethod === 'whatsapp'
                      ? 'bg-[#25D366] hover:bg-[#1ebd59] shadow-emerald-600/25'
                      : 'bg-[#0284c7] hover:bg-[#0369a1] shadow-sky-600/25'
                  }`}
                >
                  {isLoading ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : canResumeChallenge ? 'Enter verification code' : authMethod === 'whatsapp' ? (
                    <span className="flex items-center gap-2">
                      <WhatsAppIcon className="w-4 h-4" />
                      <span>Request WhatsApp code</span>
                    </span>
                  ) : (
                    'Send Email OTP'
                  )}
                </button>
              </div>

              {resendCooldown > 0 && !canResumeChallenge && <p className="text-center text-xs text-slate-600" role="timer" aria-live="off">You can request another code in {resendCooldown}s.</p>}

              {/* Single Branded "Continue with Google" Button */}
              <div className="pt-3 w-full flex flex-col items-center justify-center">
                <p className="mb-3 text-center text-xs leading-relaxed text-slate-600">Google sign-in may open a browser or account window. Finish there, then return to Neuro Touch.{invitationCode&&' Your open invitation stays with this sign-in.'}</p>
                <button
                  type="button"
                  onClick={handleGoogleSignInClick}
                  disabled={isLoading}
                  className="group w-full flex items-center justify-center gap-3 py-3.5 px-5 rounded-2xl bg-white/95 hover:bg-white border border-slate-200/90 shadow-xs hover:shadow-sm transition-all duration-200 cursor-pointer disabled:opacity-60 active:scale-[0.99]"
                >
                  <img
                    src={getAssetUrl('google.svg')}
                    alt="Google"
                    className="w-5 h-5 object-contain flex-shrink-0"
                  />
                  <span className="text-xs sm:text-sm font-semibold text-slate-700 group-hover:text-slate-900 font-sans">
                    {googleLoading || google.isPending ? 'Signing in with Google…' : 'Continue with Google'}
                  </span>
                </button>
                {googleFailed && <button type="button" disabled={isLoading} onClick={() => {cancelAll();clearOtp();setStep('identifier');setChallenge(null);setAuthMethod('email');setIdentifier(authMethod==='email'?identifier:'');setErrorMessage(null);setSuccessMessage(null);setGoogleFailed(false);setFocusTick(value=>value+1);}} className="mt-2 min-h-11 w-full rounded-xl border border-sky-200 bg-sky-50 px-3 text-sm font-semibold text-sky-800">Use email instead</button>}
              </div>
            </form>
          </div>
        )}

        {/* Step 2: OTP Verification (WhatsApp or Email) */}
        {step === 'otp' && (
          <div className="w-full flex flex-col items-center animate-in fade-in duration-200">
            {/* Branded Icon badge */}
            {authMethod === 'whatsapp' ? (
              <div className="w-16 h-16 rounded-full bg-emerald-50 shadow-md border-2 border-emerald-400/50 flex items-center justify-center mb-4 text-[#25D366]">
                <WhatsAppIcon className="w-8 h-8" />
              </div>
            ) : (
              <div className="w-16 h-16 rounded-full bg-white shadow-md border border-sky-100 flex items-center justify-center mb-4">
                <Mail className="w-8 h-8 text-[#0284c7]" strokeWidth={2.2} />
              </div>
            )}

            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 text-center leading-snug tracking-tight mb-2 font-sans">
              {authMethod === 'whatsapp' ? 'WhatsApp code requested' : 'Verify your email'}
            </h1>
            <p id="signin-otp-instructions" className="text-xs sm:text-sm text-slate-600 text-center mb-6 max-w-xs font-sans">
              {authMethod === 'whatsapp' ? 'A 6-digit code was requested via WhatsApp for ' : 'Enter the 6-digit verification code sent to '}
              <span className="font-semibold text-slate-900 break-all">{challenge?.identifier}</span>
              {authMethod === 'whatsapp' && '. Delivery has not been confirmed. Enter the code if it arrives.'}
            </p>

            {challenge&&challenge.expiresAt<=now&&<p role="status" className="mb-4 text-center text-sm text-amber-900">This code may have expired. Use Resend to request a new code.</p>}

            {/* Error banner */}
            {errorMessage && (
              <div id="signin-error" role="alert" className="w-full mb-4 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm flex items-start gap-2.5 animate-in fade-in duration-150">
                <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
                <div className="flex-1 font-medium leading-relaxed">{displayError}</div>
              </div>
            )}

            {/* Success notification banner */}
            {successMessage && !errorMessage && (
              <div role="status" className="w-full mb-4 p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2 animate-in fade-in duration-150">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <span className="font-medium">{successMessage}</span>
              </div>
            )}

            {/* 6-box OTP Input */}
            <form onSubmit={handleOtpSubmit} aria-busy={isLoading} className="w-full space-y-6">
              <div className="flex items-center justify-center gap-2 sm:gap-2.5" role="group" aria-label="Six-digit verification code" aria-describedby={errorMessage ? 'signin-otp-instructions signin-error' : 'signin-otp-instructions'}>
                {otp.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      otpInputsRef.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    aria-label={`Verification code digit ${idx + 1}`}
                    autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                    maxLength={6}
                    value={digit}
                    onChange={event => {
                      const input = event.nativeEvent as InputEvent;
                      handleOtpChange(idx, input.inputType === 'insertText' && input.data && /^\d$/.test(input.data) ? input.data : event.target.value);
                    }}
                    onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                    onPaste={event => handleOtpPaste(idx, event)}
                    onFocus={event => event.target.select()}
                    aria-invalid={otpInvalid}
                    disabled={isLoading}
                    className={`w-full min-w-0 max-w-12 h-12 sm:max-w-13 sm:h-16 text-center text-xl sm:text-2xl font-bold text-slate-900 bg-white border-2 rounded-2xl outline-none shadow-xs transition-all disabled:opacity-60 ${
                      authMethod === 'whatsapp'
                        ? 'border-slate-300 focus:border-[#25D366] focus:ring-4 focus:ring-emerald-100'
                        : 'border-slate-300 focus:border-[#0284c7] focus:ring-4 focus:ring-sky-100'
                    }`}
                  />
                ))}
              </div>

              {/* Verify Button */}
              <button
                type="submit"
                disabled={isLoading || !/^\d{6}$/.test(otp.join('')) || verifyCooldown > 0}
                className={`w-full py-3.5 px-6 rounded-2xl text-white font-bold text-sm sm:text-base tracking-wide transition-all duration-200 shadow-md active:scale-[0.99] flex items-center justify-center cursor-pointer disabled:opacity-50 ${
                  authMethod === 'whatsapp'
                    ? 'bg-[#25D366] hover:bg-[#1ebd59] shadow-emerald-600/25'
                    : 'bg-[#0284c7] hover:bg-[#0369a1] shadow-sky-600/25'
                }`}
              >
                {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Verify & Sign In'}
              </button>
              {verifyCooldown > 0 && <p className="text-center text-xs text-slate-600" role="timer" aria-live="off">Try verification again in {verifyCooldown}s.</p>}

              {/* Resend and Edit Actions */}
              <div className="flex flex-col items-center gap-3 pt-2 text-xs sm:text-sm font-sans">
                {resendCooldown > 0 ? (
                  <span className="text-slate-500 font-medium">
                    Resend code in <strong className="text-slate-700">{resendCooldown}s</strong>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleResendOtp}
                    disabled={isLoading}
                    className={`min-h-11 px-3 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                      authMethod === 'whatsapp'
                        ? 'text-emerald-600 hover:text-emerald-700'
                        : 'text-[#0284c7] hover:text-[#0369a1]'
                    }`}
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Resend code {authMethod === 'whatsapp' ? 'via WhatsApp' : 'via email'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={backToIdentifier}
                  className="min-h-11 px-3 font-semibold text-sky-800 hover:text-slate-800 transition-colors cursor-pointer"
                >
                  Edit {authMethod === 'whatsapp' ? 'phone number' : 'email address'}
                </button>
              </div>
            </form>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="w-full shrink-0 px-4 pt-3 pb-[calc(0.75rem+var(--nav-inset-bottom))] sm:pt-6 text-center mt-auto">
        <div className="flex flex-wrap items-center justify-center gap-x-4 sm:gap-x-6 gap-y-2 text-xs text-slate-500 font-sans max-w-2xl mx-auto">
          <button type="button" className="min-h-10 hover:text-slate-900" onClick={() => { cancelAll(); onHelp('account'); }}>Sign-in help</button>
          <button type="button" className="min-h-10 hover:text-slate-900" onClick={() => { cancelAll(); onHelp('privacy'); }}>Account and device data</button>
          <button type="button" className="min-h-10 hover:text-slate-900" onClick={() => { cancelAll(); onHelp('contact'); }}>Contact support</button>
        </div>
      </footer>
    </div>
  );
};
