import { useEffect, useRef, useState } from 'react';
import { accountApi, type AccountDeletionPreview } from '../services/account';
import { authStorage } from '../services/auth';
import { ApiError } from '../services/api';

export function AccountDeletion({userId,onDeleted}:{userId:string;onDeleted:(expectedSessionIdentity:string)=>void}) {
  const identity = useRef(authStorage.getSessionIdentity());
  const owner = useRef(userId); owner.current = userId;
  const mounted = useRef(true), pending = useRef(false);
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [confirmation,setConfirmation] = useState('');
  const [preview,setPreview] = useState<AccountDeletionPreview|null>(null);
  useEffect(() => { mounted.current=true; return () => { mounted.current=false; }; },[]);
  const current = () => mounted.current && owner.current === userId && authStorage.isCurrentSession(identity.current);
  async function review() {
    if (pending.current || !current()) return;
    pending.current=true;setBusy(true);setError('');
    try { const value=await accountApi.previewDeletion(userId);if(current()){setPreview(value);setConfirmation('');} }
    catch(problem){if(current())setError(problem instanceof ApiError && problem.status===409 ? 'A firmware update or gate pulse is still pending. Wait until it finishes before deleting your account.' : 'Account deletion could not be reviewed. Try again later.');}
    finally {pending.current=false;if(current())setBusy(false);}
  }
  async function remove() {
    if(pending.current || !current() || !preview || preview.id!==userId || confirmation!==userId)return;
    pending.current=true;setBusy(true);setError('');
    try {await accountApi.deleteAccount(userId,preview.token,confirmation);if(authStorage.isCurrentSession(identity.current))onDeleted(identity.current);}
    catch(problem){if(current()){setPreview(null);setConfirmation('');setError(problem instanceof ApiError && problem.status===409 ? 'The account changed or an operation is still pending. Review deletion again before continuing.' : 'Account deletion was not confirmed. Refresh your account before trying again.');}}
    finally {pending.current=false;if(current())setBusy(false);}
  }
  return <section className="space-y-3 rounded-3xl border border-rose-100 bg-white p-5 shadow-sm">
    <h2 className="font-semibold text-rose-800">Delete account</h2>
    <p className="text-sm leading-relaxed text-slate-700">Permanently remove your account and homes you own, including their rooms, devices, routines and shared access. Homes owned by other people stay; your membership in them is removed.</p>
    <p className="text-sm leading-relaxed text-slate-600">Physical devices are not reset or disconnected from Wi-Fi. Unpair or reset them separately when needed.</p>
    {!preview ? <button type="button" disabled={busy} onClick={() => void review()} className="min-h-11 rounded-xl border border-rose-200 px-4 text-sm font-semibold text-rose-800 disabled:opacity-50">{busy?'Reviewing…':'Review account deletion'}</button> : <div className="space-y-3 rounded-2xl bg-rose-50 p-4">
      <h3 className="text-sm font-semibold">Review what will be removed</h3>
      <ul className="space-y-1 text-sm">{preview.impact.map(item=><li key={item.label}>{item.label}: {item.count}</li>)}</ul>
      <ul className="space-y-2 text-xs leading-relaxed text-slate-700">{preview.warnings.map(warning=><li key={warning}>{warning}</li>)}</ul>
      <p className="break-all text-xs">Your account ID: <strong>{userId}</strong></p>
      <label className="grid gap-2 text-sm font-semibold">Type your complete account ID to confirm<input value={confirmation} onChange={event=>setConfirmation(event.target.value)} disabled={busy} autoComplete="off" spellCheck={false} className="min-h-11 rounded-xl border border-rose-200 bg-white px-3 font-normal" /></label>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={()=>{setPreview(null);setConfirmation('');}} className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold">Cancel</button><button type="button" disabled={busy||confirmation!==userId} onClick={()=>void remove()} className="min-h-11 rounded-xl bg-rose-700 px-4 text-sm font-semibold text-white disabled:opacity-40">{busy?'Deleting…':'Permanently delete my account'}</button></div>
    </div>}
    {error&&<p role="alert" className="text-sm text-rose-800">{error}</p>}
  </section>;
}
