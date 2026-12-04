import { PermissionEditor, type AccessDevice } from './PermissionEditor';
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { Check, CheckCircle2, Copy, Eye, House, Link2, LogIn, QrCode, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import QRCode from 'qrcode';
import { homeApi, type Home, type HomeInvitation, type HomeMember, type MemberAccess, type Room } from '../services/home';
import { buildHomeInvitationUrl } from '../utils/homeInvitation';
import './InviteMemberModal.css';
import { authStorage } from '../services/auth';
import { accessRoleLabel, accessSummary } from '../utils/accessSummary';

type ShareMethod = 'link' | 'qr';
type GeneratedInvitation = { id: string; code: string; url: string; qr: string; method: ShareMethod; role: MemberAccess['role']; email: string; expiresAt: string };
const accessLabel = accessRoleLabel;

function WhatsAppIcon() {
  return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" /></svg>;
}

export function InviteMemberModal({ home, onClose, onJoinHome, rooms, devices, managementOnly = false }: {
  home: Home; onClose: () => void; onJoinHome?: () => void; rooms: Room[]; devices: AccessDevice[]; managementOnly?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const operation = useRef(false);
  const mounted = useRef(false);
  const sessionIdentity = authStorage.getSessionIdentity();
  const scopeRef = useRef({homeId:home.id,sessionIdentity});
  if(scopeRef.current.homeId!==home.id||scopeRef.current.sessionIdentity!==sessionIdentity)scopeRef.current={homeId:home.id,sessionIdentity};
  const scope=scopeRef.current;
  const current=()=>mounted.current&&scopeRef.current===scope&&authStorage.isCurrentSession(sessionIdentity);
  const currentHomeId = useRef(home.id);
  currentHomeId.current = home.id;
  const [email, setEmail] = useState('');
  const [method, setMethod] = useState<ShareMethod>('link');
  const [role, setRole] = useState<MemberAccess['role']>('view');
  const [showOptions, setShowOptions] = useState(true);
  const [editing, setEditing] = useState<{ id: string; access: MemberAccess }>();
  const [invite, setInvite] = useState<GeneratedInvitation | null>(null);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrError, setQrError] = useState('');
  const [pending, setPending] = useState<HomeInvitation[]>([]);
  const [members, setMembers] = useState<HomeMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [memberToRemove, setMemberToRemove] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => { if (!invite) return; const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, [invite?.id]);

  useEffect(() => {
    mounted.current=true;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = dialog.current;
    element?.showModal();
    return () => { mounted.current=false;element?.close(); if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);

  useEffect(() => {
    let ignore = false;
    operation.current=false;setBusy(false);setQrBusy(false);
    setLoading(true);
    setPending([]); setMembers([]); setInvite(null); setEditing(undefined); setMemberToRemove(null);
    setEmail(''); setMethod('link'); setRole('view'); setShowOptions(true); setError(''); setNotice(''); setQrError('');
    void Promise.all([homeApi.getInvitations(home.id), homeApi.getMembers(home.id)]).then(([items, currentMembers]) => {
      if (ignore || !current()) return;
      setPending(items); setMembers(currentMembers);
    }).catch(() => { if (!ignore&&current()) setError('Existing invitations and members could not be loaded.'); })
      .finally(() => { if (!ignore&&current()) setLoading(false); });
    return () => { ignore = true; };
  }, [home.id,sessionIdentity]);

  async function makeQr(invitation: GeneratedInvitation) {
    if(!current())return;
    setQrBusy(true); setQrError('');
    try {
      const qr = await QRCode.toDataURL(invitation.url, { width: 280, margin: 2, errorCorrectionLevel: 'M' });
      if(current())setInvite(value => value?.id === invitation.id ? { ...value, qr } : value);
    } catch {
      if(current())setQrError('The invitation is ready, but its QR code could not be displayed. Copy the link or retry the QR code.');
    } finally { if(current())setQrBusy(false); }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (operation.current || loading || !current()) return;
    operation.current = true; setBusy(true); setError(''); setNotice(''); setQrError('');
    const snapshot = { homeId: home.id, ownerId: home.owner_id, email: email.trim(), method, role };
    try {
      const result = await homeApi.createInvitation(snapshot.homeId, snapshot.email || undefined, { role: snapshot.role, roomIds: null, deviceIds: null });
      if (!result.success || !result.id || !result.code) throw new Error('Invitation was not created.');
      if (!current() || currentHomeId.current !== snapshot.homeId) return;
      const generated: GeneratedInvitation = { id: result.id, code: result.code, url: buildHomeInvitationUrl(result.code), qr: '', method: snapshot.method, role: snapshot.role, email: snapshot.email, expiresAt: result.expiresAt };
      setInvite(generated); setShowOptions(false);
      setPending(items => [{ id: result.id, home_id: snapshot.homeId, invited_by: snapshot.ownerId, email: snapshot.email, access_level: snapshot.role === 'view' ? 'View only' : 'Device control', role: snapshot.role, room_ids: null, device_ids: null, expires_at: result.expiresAt, status: 'pending' }, ...items]);
      setNotice('Invitation ready. Share it with the person you want to invite.');
      if (snapshot.method === 'qr') await makeQr(generated);
    } catch {
      if (current()) setError('Could not create the invitation. Check your connection and try again.');
    } finally { if(current()){operation.current = false; setBusy(false);} }
  }

  async function retryQr() {
    if (!invite || operation.current || !current()) return;
    operation.current = true; setBusy(true);
    try { await makeQr(invite); } finally { if(current()){operation.current = false; setBusy(false);} }
  }

  async function copyLink() {
    if (!invite || !current()) return;
    if (!Number.isFinite(Date.parse(invite.expiresAt)) || Date.parse(invite.expiresAt) <= Date.now()) { setNow(Date.now()); setError('This invitation has expired. Create another invitation before sharing.'); return; }
    setError('');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable.');
      await navigator.clipboard.writeText(invite.url); if(current())setNotice('Invitation link copied.');
    } catch { if(current()){linkInput.current?.focus(); linkInput.current?.select(); setError('Copy the selected invitation link from the field.');} }
  }

  async function openWhatsApp(event: MouseEvent<HTMLAnchorElement>) {
    if(!current()){event.preventDefault();return;}
    if (!invite || !Number.isFinite(Date.parse(invite.expiresAt)) || Date.parse(invite.expiresAt) <= Date.now()) { event.preventDefault(); setNow(Date.now()); setError('This invitation has expired. Create another invitation before sharing.'); return; }
    if (!Capacitor.isNativePlatform()) return;
    event.preventDefault();
    try { await Browser.open({ url: event.currentTarget.href }); }
    catch { if(current())setError('Could not open WhatsApp. Copy the invitation link and share it there.'); }
  }

  async function revoke(id: string) {
    if (operation.current || !current()) return;
    operation.current = true; setBusy(true); setError(''); setNotice('');
    try {
      await homeApi.revokeInvitation(home.id, id);
      if(!current())return;
      setPending(items => items.filter(item => item.id !== id));
      setInvite(current => current?.id === id ? null : current);
      if (invite?.id === id) setShowOptions(true);
      setNotice('Invitation revoked.');
    } catch { if(current())setError('Could not revoke the invitation. It may already have been accepted.'); }
    finally { if(current()){operation.current = false; setBusy(false);} }
  }

  async function saveMember() {
    if (!editing || operation.current || !current()) return;
    const snapshot = editing;
    operation.current = true; setBusy(true); setError('');
    try {
      await homeApi.updateMember(home.id, snapshot.id, snapshot.access);
      if(!current())return;
      setMembers(items => items.map(member => member.id === snapshot.id ? { ...member, role: snapshot.access.role, room_ids: snapshot.access.roomIds, device_ids: snapshot.access.deviceIds } : member));
      setEditing(undefined); setNotice('Member access updated.');
    } catch { if(current())setError('Could not update access. Check the selected rooms or devices.'); }
    finally { if(current()){operation.current = false; setBusy(false);} }
  }

  async function removeMember(id: string) {
    if (operation.current || !current()) return;
    operation.current = true; setBusy(true); setError(''); setNotice('');
    try { await homeApi.removeMember(home.id, id); if(!current())return;setMembers(current => current.filter(member => member.id !== id)); setMemberToRemove(null); if (editing?.id === id) setEditing(undefined); setNotice('Member access removed.'); }
    catch { if(current())setError('Could not remove access. Try again.'); }
    finally { if(current()){operation.current = false; setBusy(false);} }
  }

  const shareText = invite ? `Join ${home.name} on Neuro Touch:\n${invite.url}` : '';
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  const expires = invite ? new Date(invite.expiresAt) : null;
  const expired = !!invite && (!Number.isFinite(Date.parse(invite.expiresAt)) || Date.parse(invite.expiresAt) <= now);

  return <dialog ref={dialog} className="share-home-dialog" aria-labelledby="invite-title" aria-describedby="invite-description" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="share-home-header">
      <span className="share-home-house"><House aria-hidden="true" /></span>
      <div><h2 id="invite-title">{managementOnly ? 'Manage home access' : 'Share home'}</h2><p>{home.name}</p></div>
      <button type="button" className="share-home-close" onClick={onClose} disabled={busy} aria-label="Close share home"><X aria-hidden="true" /></button>
    </header>
    <div className="share-home-body">
      <p id="invite-description" className="share-home-intro">{managementOnly ? 'Review members, their rooms and devices, or revoke a pending invitation. Only the home owner can change access.' : 'Invite someone to your home with a link or QR code. Each invitation can be used once and expires in seven days.'}</p>
      {loading && <p role="status" className="share-home-help">Loading existing invitations and members…</p>}
      {showOptions && !managementOnly && <form onSubmit={create}>
        <fieldset disabled={busy || loading} className="share-home-form-fields">
          <fieldset className="share-home-choice-section"><legend>How would you like to share?</legend><div className="share-home-methods">
            <label className="share-home-choice"><input type="radio" name="share-method" value="link" checked={method === 'link'} onChange={() => setMethod('link')} /><span className="share-home-choice-content"><Link2 aria-hidden="true" /><strong>Share by link</strong><small>Send an invitation</small><Check className="share-home-check" aria-hidden="true" /></span></label>
            <label className="share-home-choice"><input type="radio" name="share-method" value="qr" checked={method === 'qr'} onChange={() => setMethod('qr')} /><span className="share-home-choice-content"><QrCode aria-hidden="true" /><strong>Share by QR</strong><small>Let someone scan</small><Check className="share-home-check" aria-hidden="true" /></span></label>
          </div></fieldset>
          <fieldset className="share-home-choice-section"><legend>Choose their access</legend><div className="share-home-access-options">
            <label className="share-home-choice"><input type="radio" name="share-access" value="view" checked={role === 'view'} onChange={() => setRole('view')} /><span className="share-home-choice-content share-home-access"><Eye aria-hidden="true" /><span><strong>View only</strong><small>See all rooms and devices without controlling them.</small></span><Check className="share-home-check" aria-hidden="true" /></span></label>
            <label className="share-home-choice"><input type="radio" name="share-access" value="control" checked={role === 'control'} onChange={() => setRole('control')} /><span className="share-home-choice-content share-home-access"><SlidersHorizontal aria-hidden="true" /><span><strong>View and control</strong><small>View and control all devices in this home.</small></span><Check className="share-home-check" aria-hidden="true" /></span></label>
          </div><p className="share-home-permission-note"><ShieldCheck aria-hidden="true" />Sharing does not grant ownership or member management.</p></fieldset>
          <details className="share-home-email"><summary>Restrict to an email <span>(optional)</span></summary><label>Recipient email<input type="email" maxLength={255} value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" placeholder="name@example.com" /></label><p>Only the account with this email address can accept.</p></details>
          <p className="share-home-help" aria-live="polite">{accessRoleLabel(role)} · All rooms and devices{email.trim() ? ' · Only '+email.trim() : ' · Anyone with this single-use invitation'}</p>
          <button type="submit" className="share-home-primary" disabled={busy || loading}>{method === 'qr' ? <QrCode aria-hidden="true" /> : <Link2 aria-hidden="true" />}{busy ? 'Generating invitation…' : loading ? 'Loading access…' : invite ? 'Generate new invitation' : 'Generate invitation'}</button>
        </fieldset>
        {invite && <p className="share-home-help">Changing these options applies to a new invitation. Your current invitation below stays valid until accepted, revoked or expired.</p>}
      </form>}
      {invite && <section className="share-home-result" aria-labelledby="generated-invite-title">
        <div className="share-home-ready"><CheckCircle2 aria-hidden="true" /><div><h3 id="generated-invite-title">{showOptions ? 'Current invitation' : 'Your invitation is ready'}</h3><p>{accessLabel(invite.role)} · All rooms and devices</p></div></div>
        {invite.email && <p className="share-home-restriction">Only {invite.email} can accept this invitation.</p>}
        {qrBusy && <p role="status" className="share-home-help">Preparing the QR code. Your invitation link is ready below.</p>}
        {invite.qr && <div className="share-home-qr"><img src={invite.qr} alt={`Scan this QR code to join ${home.name} with ${accessLabel(invite.role).toLowerCase()}`} /><p>Scan to open the invitation, then review and join.</p></div>}
        {qrError && <p role="alert" className="share-home-error">{qrError}</p>}
        {!invite.qr && !qrBusy && <button type="button" className="share-home-text-button" disabled={busy} onClick={() => void retryQr()}><QrCode aria-hidden="true" />{qrError ? 'Retry QR code' : 'Show QR code'}</button>}
        <p className="share-home-expiry" role="status">Single use · {expired ? 'Expired — create another invitation' : expires && !Number.isNaN(expires.getTime()) ? 'Expires '+expires.toLocaleString() : 'Expiry unavailable'}</p>
        <label className="share-home-link-label">Invitation link<div className="share-home-link-row"><input ref={linkInput} value={invite.url} readOnly onFocus={event => event.target.select()} /><button type="button" disabled={expired} onClick={() => void copyLink()} aria-label="Copy invitation link"><Copy aria-hidden="true" /></button></div></label>
        <a className="share-home-whatsapp" aria-disabled={expired} href={whatsappUrl} target="_blank" rel="noopener noreferrer" onClick={event => void openWhatsApp(event)}><WhatsAppIcon />Share on WhatsApp</a>
        <p className="share-home-help">Choose the recipient in WhatsApp. The invitation is sent only when you tap Send there.</p>
        <details className="share-home-code"><summary>Use an invite code instead</summary><code>{invite.code}</code></details>
        {!showOptions && <button type="button" disabled={busy} className="share-home-text-button" onClick={() => { setShowOptions(true); setNotice(''); setError(''); }}>Create another invitation</button>}
      </section>}
      {notice && <p role="status" className="share-home-notice">{notice}</p>}
      {error && <p role="alert" className="share-home-error">{error}</p>}
      {onJoinHome && <section className="share-home-join"><LogIn aria-hidden="true" /><div><strong>Have an invitation?</strong><p>Join a home someone shared with you.</p></div><button type="button" disabled={busy} onClick={onJoinHome}>Join a home</button></section>}
      <section className="share-home-management" aria-label="Home members and pending invitations">
        <h3>Home access</h3><p className="share-home-help">{members.length} members · {pending.length} pending invitations</p>
        <section className="share-home-management-section"><h3>Pending invitations</h3>{pending.length ? <ul>{pending.map(item => <li key={item.id}><div><strong>{item.email || 'Invitation link'}</strong><small>{item.role === 'view' || /view/i.test(item.access_level) ? 'View only' : item.role === 'control' || /^(device control|full access)$/i.test(item.access_level) ? 'View and control' : 'Access not reported'} · {item.room_ids || item.device_ids ? 'Selected rooms or devices' : 'All rooms and devices'}</small>{item.expires_at && <small>Single use · Expires {new Date(item.expires_at).toLocaleString()}</small>}</div><button type="button" disabled={busy} onClick={() => void revoke(item.id)} className="share-home-danger">Revoke</button></li>)}</ul> : <p>No pending invitations.</p>}</section>
        <section className="share-home-management-section"><h3>Members</h3>{members.length ? <ul>{members.map(member => <li key={member.id} className="share-home-member"><div className="share-home-member-description"><strong>{member.full_name || 'Neuro Touch member'}</strong><small>{accessSummary({ role: member.role, roomIds: member.room_ids, deviceIds: member.device_ids }, rooms, devices).summary}</small><ul className="mt-2 text-xs">{accessSummary({ role: member.role, roomIds: member.room_ids, deviceIds: member.device_ids }, rooms, devices).details.map(detail => <li key={detail}>{detail}</li>)}</ul></div><button type="button" disabled={busy} onClick={() => setEditing({ id: member.id, access: { role: member.role, roomIds: member.room_ids, deviceIds: member.device_ids } })}>Edit access</button>{memberToRemove === member.id ? <div className="share-home-remove-confirm"><span>Remove this member’s access?</span><button type="button" disabled={busy} onClick={() => setMemberToRemove(null)}>Cancel</button><button type="button" disabled={busy} onClick={() => void removeMember(member.id)} className="share-home-danger">Confirm removal</button></div> : <button type="button" disabled={busy} onClick={() => setMemberToRemove(member.id)} className="share-home-danger">Remove access</button>}</li>)}</ul> : <p>No members yet.</p>}</section>
        {editing && <section className="share-home-management-section"><h3>Edit member access</h3><fieldset disabled={busy} className="share-home-form-fields"><PermissionEditor value={editing.access} onChange={access => setEditing({ id: editing.id, access })} rooms={rooms} devices={devices} /><div className="share-home-editor-actions"><button type="button" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</button><button type="button" disabled={busy || (editing.access.roomIds !== null && !editing.access.roomIds.length && !editing.access.deviceIds?.length)} className="share-home-primary" onClick={() => void saveMember()}>Save access</button></div></fieldset></section>}
      </section>
    </div>
  </dialog>;
}
