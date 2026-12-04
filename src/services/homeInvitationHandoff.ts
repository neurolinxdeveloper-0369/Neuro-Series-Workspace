import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { parseHomeInvitationCode } from '../utils/homeInvitation';

const pendingKey = 'neuro_pending_home_invitation';
let launch: Promise<{url:string}|undefined>|undefined;
let launchDelivered = false;
let recent: {code:string;time:number}|undefined;
export function rememberHomeInvitation(code: string) {
  if (parseHomeInvitationCode(code) !== code) return;
  try { sessionStorage.setItem(pendingKey,JSON.stringify({code,time:Date.now()})); } catch { /* Current UI can still hold the invitation. */ }
}
export function clearPendingHomeInvitation() { try {sessionStorage.removeItem(pendingKey);}catch{/* Storage may be unavailable. */} }
export function pendingHomeInvitation(url = window.location.href): string {
  const current = parseHomeInvitationCode(url);
  if (current) {rememberHomeInvitation(current);return current;}
  try {
    const item = JSON.parse(sessionStorage.getItem(pendingKey)||'null');
    if (item && typeof item.code==='string' && parseHomeInvitationCode(item.code)===item.code && Number.isFinite(item.time) && item.time<=Date.now() && Date.now()-item.time<3600000) return item.code;
    clearPendingHomeInvitation();
  } catch {clearPendingHomeInvitation();}
  return '';
}

/** Only captures a link. Redemption always requires the user's Join action. */
export function startHomeInvitationHandoff(onInvitation:(code:string)=>void) {
  let disposed=false;
  let handle:{remove:()=>Promise<void>}|undefined;
  const accept = (url:string) => {
    const code=parseHomeInvitationCode(url);
    if(disposed||!code)return;
    rememberHomeInvitation(code);
    if(recent?.code===code&&Date.now()-recent.time<1000)return;
    recent={code,time:Date.now()};onInvitation(code);
  };
  const hash=()=>accept(window.location.href);
  window.addEventListener('hashchange',hash);
  if(Capacitor.isNativePlatform()) {
    void App.addListener('appUrlOpen',event=>accept(event.url)).then(value=>{if(disposed)void value.remove();else handle=value;}).catch(()=>{});
    launch ??= App.getLaunchUrl().catch(()=>undefined);
    void launch.then(value=>{if(disposed||launchDelivered||!value)return;launchDelivered=true;accept(value.url);});
  }
  return ()=>{disposed=true;window.removeEventListener('hashchange',hash);void handle?.remove();};
}
