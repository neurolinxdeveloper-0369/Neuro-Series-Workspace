import { Capacitor } from '@capacitor/core';
import { buildNativeHomeInvitationUrl, parseHomeInvitationCode } from '../utils/homeInvitation';

export function HomeInvitationOpenApp({code}:{code:string}) {
  if(Capacitor.isNativePlatform()||parseHomeInvitationCode(code)!==code)return null;
  return <div className="rounded-2xl bg-sky-50 p-4 text-sm text-slate-700"><p>Already have Neuro Touch installed?</p><a href={buildNativeHomeInvitationUrl(code)} className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-sky-700 px-4 font-semibold text-white">Open invitation in the app</a><p className="mt-2 text-xs">If the app does not open, open Neuro Touch, choose Join home and paste this invitation link, or scan its QR code. You can also continue here in your browser. Joining still requires your confirmation.</p></div>;
}
