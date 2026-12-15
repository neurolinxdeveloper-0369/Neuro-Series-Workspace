import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { transformWithOxc } from 'vite';
import * as otpInput from '../src/utils/otpInput.ts';
import { signInFailure } from '../src/utils/signInFailure.ts';
import * as googleHelpers from '../src/utils/googleSignIn.ts';

const code = (await transformWithOxc(await readFile(new URL('../src/components/SignInScreen.tsx', import.meta.url), 'utf8'), 'SignInScreen.tsx', {
  jsx: { runtime: 'classic', pragma: 'fixtureJsx' },
})).code.replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '');
const failure = (status, code, retryAfterSeconds) => Object.assign(new Error('private-provider-detail-and-code-123456'), { status, code, retryAfterSeconds });
const text = node => Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';

// Render the real screen and invoke its actual forms/paste/resend handlers.
// The provider boundary is an inert spy; no API client or message transport runs.
function screen(method,extraProps={}) {
  let cursor = 0, tree, clock = Date.now(), sendFailure, sendResponse, verifyFailure, verifyResponse, googleOptions;
  const hooks = [], effects = [], ticks = [], calls = [], commits = [];
  const identifier = method === 'email' ? 'person@example.test' : '9876543210';
  const values = new Map([['neuro_sign_in_identifier', JSON.stringify({ method, identifier })]]);
  const dependenciesChanged = (old, next) => !old || !next || next.some((value, index) => value !== old[index]);
  const useState = initial => { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial; return [hooks[index], value => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; };
  const useRef = initial => { const index = cursor++; return hooks[index] ||= { current: initial }; };
  const useCallback = (callback, deps) => { const index = cursor++; if (!hooks[index] || dependenciesChanged(hooks[index].deps, deps)) hooks[index] = { deps, callback }; return hooks[index].callback; };
  const useEffect = (effect, deps) => { const index = cursor++, old = hooks[index]; if (!old || dependenciesChanged(old.deps, deps)) effects.push(() => { old?.cleanup?.(); hooks[index] = { deps, cleanup: effect() }; }); };
  const send = async (selected, destination) => { calls.push({ action: 'send', method: selected, destination }); if (sendFailure) throw sendFailure; return sendResponse ?? { success: true, message: 'Request accepted.', ...(selected === 'whatsapp' ? { delivery: 'provider_accepted' } : {}), resendAfterSeconds: 60, expiresInSeconds: selected === 'email' ? 600 : 300 }; };
  const verify = async (selected, destination, value) => { calls.push({ action: 'verify', method: selected, destination, value }); if (verifyFailure) throw verifyFailure; return verifyResponse ?? { success: false, error: 'private-untrusted-response' }; };
  class Clock extends Date { static now() { return clock; } }
  const context = vm.createContext({
    ...otpInput, signInFailure, useState, useRef, useCallback, useEffect, Date: Clock,
    localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) },
    fixtureJsx: (type, props, ...children) => { if (typeof props?.ref === 'function') props.ref({ focus() {}, select() {} }); return { type, props: { ...props, children } }; },
    ArrowLeft: 'ArrowLeft', X: 'X', Loader2: 'Loader2', AlertCircle: 'AlertCircle', Mail: 'Mail', RotateCw: 'RotateCw', CheckCircle2: 'CheckCircle2', HomeInvitationOpenApp: 'HomeInvitationOpenApp', NeuroLoader: 'NeuroLoader', getAssetUrl: value => value,
    useGoogleSignIn: options => {googleOptions=options;return({ cancel: () => options.onLoading(false), start: async () => {}, isPending: false });},
    authStorage: { setSession: (...args) => commits.push(args) }, authApi: {
      sendEmailOtp: value => send('email', value), sendWhatsAppOtp: value => send('whatsapp', value),
      verifyEmailOtp: (value, otp) => verify('email', value, otp), verifyWhatsAppOtp: (value, otp) => verify('whatsapp', value, otp),
    },
    window: { setInterval: fn => { ticks.push(fn); return ticks.length; }, addEventListener() {}, removeEventListener() {} },
    document: { addEventListener() {}, removeEventListener() {} }, setTimeout: () => 1, clearTimeout() {}, clearInterval() {},
  });
  vm.runInContext(code + '\nglobalThis.Component=SignInScreen;', context);
  const render = () => { cursor = 0; tree = context.Component({ isOpen: true, onClose() {}, onHelp() {},...extraProps }); effects.splice(0).forEach(effect => effect()); };
  const nodes = () => { const result = []; const walk = node => { if (Array.isArray(node)) return node.forEach(walk); if (!node || typeof node !== 'object') return; result.push(node); walk(node.props?.children); }; walk(tree); return result; };
  render(); render();
  return {
    render, calls, commits, identifier, text: () => text(tree), nodes,
    googleFailure(message){googleOptions.onError(message);googleOptions.onLoading(false);render();},
    setSendFailure: value => { sendFailure = value; }, setSendResponse: value => { sendResponse = value; },
    setVerifyFailure: value => { verifyFailure = value; }, setVerifyResponse: value => { verifyResponse = value; },
    advance: seconds => { clock += seconds * 1000; ticks.forEach(tick => tick()); render(); },
    submit: async () => { await nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); render(); },
    paste: (value, index = 0) => { nodes().filter(node => node.type === 'input' && node.props['aria-label']?.startsWith('Verification code digit'))[index].props.onPaste({ preventDefault() {}, clipboardData: { getData: () => value } }); render(); },
    digits: () => nodes().filter(node => node.type === 'input' && node.props['aria-label']?.startsWith('Verification code digit')).map(node => node.props.value).join(''),
    button: label => nodes().find(node => node.type === 'button' && text(node).replace(/\s+/g, ' ').trim() === label),
    verifyButton: () => nodes().find(node => node.type === 'button' && node.props.type === 'submit'),
  };
}

test('visible sign-in labels, in-screen session recovery and explicit OTP destination Edit preserve the active challenge',async()=>{
  for(const method of ['email','whatsapp']){
    const f=screen(method,{sessionEnded:true});const id=method==='email'?'signin-email':'signin-phone';
    assert.ok(f.nodes().some(node=>node.type==='label'&&node.props.htmlFor===id&&!node.props.className.includes('sr-only')));assert.match(f.text(),/Sign in again/);
    await f.submit();assert.match(f.text(),method==='email'?/person@example.test/:/\+919876543210/);
    f.button(method==='email'?'Edit email address':'Edit phone number').props.onClick();f.render();
    assert.equal(f.nodes().find(node=>node.type==='input'&&node.props.id===id).props.value,f.identifier);await f.submit();assert.equal(f.calls.length,1,'Edit then resume does not send a second code');
    assert.equal(f.nodes().filter(node=>node.props?.['aria-label']?.startsWith('Verification code digit')).length,6);
  }
});

test('Google email fallback preserves an open invitation and typed email without a provider or OTP call',()=>{
  const code='A'.repeat(32),f=screen('email',{invitationCode:code});assert.match(f.text(),/open a browser or account window/);
  f.googleFailure('Google return could not be completed.');f.button('Use email instead').props.onClick();f.render();
  assert.equal(f.nodes().find(node=>node.type==='input'&&node.props.id==='signin-email').props.value,f.identifier);
  assert.equal(f.nodes().find(node=>node.type==='HomeInvitationOpenApp').props.code,code);assert.equal(f.calls.length,0);
});

test('WhatsApp acceptance shows requested codes and unconfirmed delivery through initial request and resend', async () => {
  const f = screen('whatsapp');
  assert.match(f.text(), /to request a 6-digit code via WhatsApp/);
  assert.ok(f.button('Request WhatsApp code'));
  // Older providers may still return delivery claims in their message; the screen uses its own receipt copy.
  f.setSendResponse({ success: true, delivery: 'provider_accepted', message: 'The WhatsApp code was delivered.', resendAfterSeconds: 60, expiresInSeconds: 300 });
  await f.submit();
  assert.equal(text(f.nodes().find(node => node.type === 'h1')), 'WhatsApp code requested');
  assert.match(f.text(), /WhatsApp code request accepted for \+919876543210/);
  assert.match(text(f.nodes().find(node => node.props.id === 'signin-otp-instructions')), /Delivery has not been confirmed.*Enter the code if it arrives/);
  assert.doesNotMatch(f.text(), /\b(?:sent|delivered)\b/i);
  f.paste('012345'); f.advance(61);
  await f.button('Resend code via WhatsApp').props.onClick(); f.render();
  assert.match(f.text(), /New WhatsApp code request accepted/);
  assert.match(f.text(), /Delivery has not been confirmed.*Use the newest code if it arrives/);
  assert.doesNotMatch(f.text(), /\b(?:sent|delivered)\b/i);
  assert.equal(f.digits(), '');
});

test('email acceptance retains sent wording for initial codes and resend', async () => {
  const f = screen('email'); await f.submit();
  assert.equal(text(f.nodes().find(node => node.type === 'h1')), 'Verify your email');
  assert.match(f.text(), /A 6-digit verification code was sent to person@example.test/);
  assert.match(text(f.nodes().find(node => node.props.id === 'signin-otp-instructions')), /verification code sent to.*person@example.test/);
  f.advance(61); await f.button('Resend code via email').props.onClick(); f.render();
  assert.match(f.text(), /A new code was sent to person@example.test.*Use the newest code/);
});

test('truthy nonboolean OTP success cannot create or replace a challenge or authenticate', async () => {
  for (const method of ['email', 'whatsapp']) {
    const malformed = { success: 'false', message: 'The code was delivered.', resendAfterSeconds: 60, expiresInSeconds: 300 };
    const first = screen(method); first.setSendResponse(malformed); await first.submit();
    assert.equal(first.nodes().filter(node => node.props['aria-label']?.startsWith('Verification code digit')).length, 0);
    assert.equal(first.nodes().find(node => node.type === 'input' && ['email', 'tel'].includes(node.props.type)).props.value, first.identifier);
    assert.match(first.text(), /could not confirm sending/);
    assert.doesNotMatch(first.text(), /The code was delivered/);

    const retry = screen(method); await retry.submit(); retry.paste('012345'); retry.advance(61); retry.setSendResponse(malformed);
    await retry.button(method === 'email' ? 'Resend code via email' : 'Resend code via WhatsApp').props.onClick(); retry.render();
    assert.equal(retry.digits(), '012345');
    assert.match(retry.text(), /could not confirm sending/);
    retry.setVerifyResponse({ success: 'false', token: 'synthetic-session', user: { id: 'fixture-user' } }); await retry.submit();
    assert.equal(retry.commits.length, 0);
    assert.equal(retry.digits(), '012345');
  }
});

test('email and WhatsApp delivery outages preserve selected destination and enforce the returned resend deadline', async () => {
  for (const method of ['email', 'whatsapp']) {
    const f = screen(method); f.setSendFailure(failure(503, 'AUTH_DELIVERY_UNAVAILABLE', 90)); await f.submit();
    assert.match(f.text(), /could not confirm sending.*resend timer/); assert.match(f.text(), method === 'email' ? /by email/ : /via WhatsApp/);
    assert.equal(f.nodes().find(node => node.type === 'input' && ['email','tel'].includes(node.props.type)).props.value, f.identifier);
    assert.equal(f.button(method === 'email' ? 'Email OTP' : 'WhatsApp OTP').props['aria-pressed'], true);
    assert.equal(f.verifyButton().props.disabled, true); await f.submit(); assert.equal(f.calls.length, 1);
    assert.equal(f.text().includes('private-provider'), false); assert.equal(f.text().includes('123456'), false);
    f.advance(91); f.setSendFailure(new TypeError('private network implementation details')); await f.submit();
    assert.match(f.text(), /internet connection/); assert.equal(f.calls.length, 2); assert.equal(f.verifyButton().props.disabled, false);
    assert.equal(f.nodes().find(node => node.type === 'input' && ['email','tel'].includes(node.props.type)).props.value, f.identifier);
  }
});

test('invalid, expired, exhausted, outage and offline verification retain the chosen challenge and pasted digits', async () => {
  for (const method of ['email', 'whatsapp']) {
    const f = screen(method); await f.submit(); f.paste('012345');
    for (const [error, guidance, invalid] of [[failure(400,'OTP_INVALID'),/not valid.*newest code/,true], [failure(400,'OTP_EXPIRED'),/expired.*Resend/,true], [failure(400,'OTP_ATTEMPTS_EXHAUSTED'),/Too many.*Resend/,true], [failure(503,'AUTH_UNAVAILABLE'),/temporarily unavailable/,false], [new TypeError('private network detail'),/internet connection/,false]]) {
      f.setVerifyFailure(error); await f.submit();
      assert.match(f.text(), guidance); assert.equal(f.digits(), '012345'); assert.match(f.text(), /Resend code in/);
      const last = f.calls.at(-1); assert.equal(last.method, method); assert.equal(last.destination, method === 'email' ? f.identifier : '+91' + f.identifier); assert.equal(last.value, '012345');
      assert.equal(f.nodes().find(node => node.props?.['aria-label'] === 'Verification code digit 1').props['aria-invalid'], invalid);
      assert.equal(f.text().includes('private'), false); assert.equal(f.commits.length, 0);
    }
    f.setVerifyFailure(failure(429, 'AUTH_RATE_LIMITED', 17)); await f.submit(); assert.equal(f.verifyButton().props.disabled, true); assert.match(f.text(), /verification timer/);
    const before = f.calls.length; await f.submit(); assert.equal(f.calls.length, before);
    f.advance(18); f.paste('765432', 4); assert.equal(f.digits(), '765432'); f.setVerifyFailure(failure(400, 'OTP_INVALID')); await f.submit(); assert.equal(f.calls.at(-1).value, '765432');
  }
});

test('failed resend leaves the previous challenge and entered code usable without trusting unsuccessful response messages', async () => {
  for (const method of ['email', 'whatsapp']) {
    const f = screen(method); await f.submit(); f.paste('012345'); f.advance(61);
    f.setSendFailure(failure(503, 'AUTH_DELIVERY_UNAVAILABLE', 60)); await f.button(method === 'email' ? 'Resend code via email' : 'Resend code via WhatsApp').props.onClick(); f.render();
    assert.equal(f.digits(), '012345'); assert.match(f.text(), /Resend code in/); assert.equal(f.verifyButton().props.disabled, false);
    await f.submit(); assert.match(f.text(), /invalid or has expired/); assert.equal(f.text().includes('private-untrusted-response'), false); assert.equal(f.calls.at(-1).value, '012345');
  }
});

test('Google failure mapping keeps busy, outage, connectivity and email verification guidance static', () => {
  for (const [error, kind, expected] of [[failure(429), 'google_busy', /busy.*wait/], [failure(503), 'google_unavailable', /temporarily unavailable/], [new TypeError('private endpoint'), 'google_connection_failed', /internet connection/], [failure(409), 'email_verification_required', /email verification code/], [failure(400), 'google_signin_failed', /Start Google sign-in again/]]) {
    assert.equal(googleHelpers.googleFailureKind(error), kind); const message = googleHelpers.googleFailureMessage(kind); assert.match(message, expected); assert.equal(message.includes('private'), false);
  }
});

const googleHookCode=(await transformWithOxc(await readFile(new URL('../src/hooks/useGoogleSignIn.ts',import.meta.url),'utf8'),'useGoogleSignIn.ts',{})).code.replace(/^import [^\n]*\n/gm,'').replace(/^export /gm,'');
function googlePopup(operation) {
  const errors=[],loading=[],commits=[],requests=[];let callback,providerRequests=0;
  const context=vm.createContext({
    ...googleHelpers,useRef:value=>({current:value}),useState:value=>[value,()=>{}],useCallback:fn=>fn,useEffect:fn=>{fn();},
    Capacitor:{isNativePlatform:()=>false},Browser:{},GOOGLE_WEB_CLIENT_ID:'fixture-only-client',
    localStorage:{getItem:()=>null,removeItem(){}},sessionStorage:{getItem:()=>null,removeItem(){}},
    // Helper functions imported from the real module need only these overridden storage operations.
    consumeGoogleSignInError:()=>null,clearGoogleTransaction(){},readGoogleTransaction:()=>null,
    authApi:{loginWithGoogle:async(...args)=>{requests.push(args);return operation();}},authStorage:{setSession:(...args)=>commits.push(args)},
    window:{addEventListener(){},removeEventListener(){},google:{accounts:{oauth2:{initTokenClient:options=>{callback=options;return{requestAccessToken(){providerRequests++;}};}}}}},
  });
  vm.runInContext(googleHookCode+'\nglobalThis.hook=useGoogleSignIn;',context);
  const subject=context.hook({isOpen:true,onSuccess:()=>assert.fail('A failed/cancelled Google request cannot sign in'),onError:value=>errors.push(value),onLoading:value=>loading.push(value)});
  return{subject,errors,loading,commits,requests,deliver:value=>callback.callback(value),closed:()=>callback.error_callback(),get providerRequests(){return providerRequests;}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('actual Google SDK callback shows safe busy/outage/network guidance, releases loading and prevents duplicate starts',async()=>{
  for(const [error,copy]of[[failure(429),/busy.*wait/],[failure(503),/temporarily unavailable/],[failure(409),/email verification code/],[failure(400),/Start Google sign-in again/],[new TypeError('private provider details'),/internet connection/]]){
    const f=googlePopup(async()=>{throw error;});await f.subject.start();await f.subject.start();assert.equal(f.providerRequests,1);
    f.deliver({access_token:'synthetic-google-access'});await settle();assert.equal(f.requests.length,1);assert.match(f.errors[0],copy);assert.equal(f.errors[0].includes('private'),false);assert.equal(f.loading.at(-1),false);assert.equal(f.commits.length,0);
    await f.subject.start();assert.equal(f.providerRequests,2);f.closed();assert.match(f.errors.at(-1),/closed|could not open/);assert.equal(f.loading.at(-1),false);
  }
});

test('cancelling an actual Google popup request ignores its late successful verification',async()=>{
  let release;const pending=new Promise(resolve=>{release=resolve;});const f=googlePopup(()=>pending);
  await f.subject.start();f.deliver({access_token:'synthetic-google-access'});assert.equal(f.requests.length,1);f.subject.cancel();
  release({success:true,token:'synthetic-session',user:{id:'fixture-user'}});await settle();assert.equal(f.commits.length,0);assert.deepEqual(f.errors,[]);assert.equal(f.loading.at(-1),false);
});
