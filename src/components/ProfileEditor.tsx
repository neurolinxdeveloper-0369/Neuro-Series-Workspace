import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { authStorage, type UserProfile } from '../services/auth';
import { profileApi, profileName } from '../services/profile';

export function ProfileEditor({ user, onSaved }: { user: UserProfile; onSaved?: (user: UserProfile) => void }) {
  const id = useId(), identity = authStorage.getSessionIdentity();
  const scopeRef = useRef({ account: user.id, identity });
  if (scopeRef.current.account !== user.id || scopeRef.current.identity !== identity) scopeRef.current = { account: user.id, identity };
  const scope = scopeRef.current;
  const [draft, setDraft] = useState({ scope, name: user.full_name || '' });
  const [message, setMessage] = useState<{ scope: typeof scope; error: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const active = useRef<object | null>(null), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && scopeRef.current === scope && authStorage.isCurrentSession(scope.identity);
  const name = draft.scope === scope ? draft.name : user.full_name || '';
  const busy = saving && active.current === scope;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!current() || active.current === scope) return;
    let validated: string;
    try { validated = profileName(name); } catch (error) { setMessage({ scope, error: true, text: (error as Error).message }); return; }
    active.current = scope; setSaving(true); setMessage(null);
    try {
      const updated = await profileApi.updateName(validated);
      if (!current()) return;
      setDraft({ scope, name: updated.full_name || '' });
      setMessage({ scope, error: false, text: 'Profile name saved.' }); onSaved?.(updated);
    } catch {
      if (current()) setMessage({ scope, error: true, text: 'Your profile update could not be confirmed. Reload your profile before retrying.' });
    } finally {
      if (active.current === scope) { active.current = null; if (current()) setSaving(false); }
    }
  }

  return <form onSubmit={event => void save(event)} className="space-y-3 rounded-3xl bg-white p-5 shadow-sm" aria-label="Edit profile name">
    <div><label htmlFor={id} className="text-sm font-semibold">Display name</label><input id={id} value={name} maxLength={80} autoComplete="name" disabled={busy}
      onChange={event => { if (current()) { setDraft({ scope, name: event.target.value }); setMessage(null); } }}
      className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900" /></div>
    <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy || !name.trim() || name.trim() === user.full_name} className="min-h-11 rounded-xl bg-sky-700 px-4 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save name'}</button>
      <button type="button" disabled={busy} onClick={() => { if (current()) { setDraft({ scope, name: user.full_name || '' }); setMessage(null); } }} className="min-h-11 rounded-xl bg-slate-100 px-4 text-sm font-semibold">Reset edits</button></div>
    {message?.scope === scope && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-sm text-rose-800' : 'text-sm text-sky-800'}>{message.text}</p>}
  </form>;
}
