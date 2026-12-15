import { useState } from 'react';
import { Bell, ChevronRight, Grid2X2, Headset, House, Power, Settings, UserRound } from 'lucide-react';
import type { UserProfile } from '../services/auth';
import type { Room } from '../services/home';
import { Modal } from './Modal';
import { VoiceIntegrationPanel } from './VoiceIntegrationPanel';
import { getAlexaSkillLink } from '../utils/alexaSkillLink';
import { getAssetUrl } from '../utils/assets';
import { openAlexaSkillLink } from '../services/alexaSkill';
import './MenuTabContent.css';

interface MenuTabContentProps {
  isSignedIn?: boolean; user?: UserProfile | null; homeName?: string; rooms?: Room[];
  onBrowse: () => void; onExplore?: () => void; onAssistant?: () => void; onJoin: () => void;
  onSettings: () => void; onHelp: () => void; onNotifications?: () => void; unread?: number; onSignOut?: () => void; onHomeManagement?: () => void;
}
export function MenuTabContent({ isSignedIn, user, onBrowse, onExplore, onAssistant, onJoin, onSettings, onHelp, onNotifications, unread = 0, onSignOut, onHomeManagement }: MenuTabContentProps) {
  const [panel, setPanel] = useState<'profile' | 'integrations' | null>(null);
  const row = (label: string, description: string, Icon: typeof House, action: () => void, count = 0) =>
    <button type="button" className="menu-settings-row" onClick={action}>
      <span className="menu-row-icon"><Icon aria-hidden="true" /></span>
      <span className="menu-row-copy"><strong>{label}</strong><span>{description}</span></span>
      {count > 0 && <span className="menu-unread" aria-label={count + ' unread notifications'}>{count > 99 ? '99+' : count}</span>}
      <ChevronRight aria-hidden="true" className="menu-row-arrow" />
    </button>;
  const voiceRow = (name: string, description: string, icon: string) =>
    <button type="button" className="menu-settings-row" onClick={() => setPanel('integrations')}>
      <span className="menu-row-icon menu-row-brand"><img src={getAssetUrl(icon)} alt="" width="30" height="30" /></span>
      <span className="menu-row-copy"><strong>{name}</strong><span>{description}</span></span>
      <ChevronRight aria-hidden="true" className="menu-row-arrow" />
    </button>;
  return <div className="menu-design">
    <header><h1>Menu</h1><p>Manage your account, home and app settings.</p></header>
    <button type="button" className="menu-profile" onClick={() => isSignedIn ? setPanel('profile') : onSettings()}>
      <span className="menu-avatar"><UserRound aria-hidden="true" /></span>
      <span className="menu-profile-copy"><strong>{user?.full_name || (isSignedIn ? 'Your account' : 'Welcome to Neuro Touch')}</strong>
        <span>{user?.email || user?.phone_number || (isSignedIn ? 'Manage your profile' : 'Sign in to manage your home')}</span></span>
      <ChevronRight aria-hidden="true" /><span aria-hidden="true" className="menu-profile-wave" />
    </button>
    <section><h2>HOME &amp; SPACES</h2><div className="menu-row-group">{row('Home Management', isSignedIn ? 'Rooms, devices and access' : 'Sign in to manage your homes', House, isSignedIn && onHomeManagement ? onHomeManagement : onSettings)}{row('Join a home', 'Scan a QR code or paste an invitation', House, isSignedIn ? onJoin : onSettings)}</div></section>
    <section><h2>APP &amp; SERVICES</h2><div className="menu-row-group">
      {row('Notifications', 'Alerts, device status, updates', Bell, onNotifications || onSettings, unread)}
      {row('Explore', 'Device models, inspiration and guides', Grid2X2, onExplore || onBrowse)}
    </div></section>
    <section><h2>VOICE ASSISTANTS</h2><div className="menu-row-group">
      {voiceRow('Alexa', 'Set up the Neuro Touch skill', 'brands/alexa.svg')}
      {voiceRow('Google Home', 'Not yet available', 'brands/google-home.svg')}
    </div></section>
    <section><h2>SUPPORT &amp; PREFERENCES</h2><div className="menu-row-group">
      {row('Help & Support', 'FAQs, guides and contact us', Headset, onHelp)}
      {row('Settings', 'App, privacy, and device preferences', Settings, onSettings)}
    </div></section>
    {isSignedIn && onSignOut && <button type="button" className="menu-logout" onClick={onSignOut}><Power aria-hidden="true" /><span>Logout</span><ChevronRight aria-hidden="true" /></button>}
    {panel && <Modal title={panel === 'profile' ? 'Your account' : 'Voice Integration'} onClose={() => setPanel(null)}>
      {panel === 'profile' && <div className="space-y-3 text-sm text-slate-600"><p className="font-bold text-slate-900">{user?.full_name || 'Your account'}</p><p>{user?.email || user?.phone_number}</p><p>This is a profile preview. Edit your display name in Account settings; sign-in identifiers are read only.</p><button type="button" onClick={() => { setPanel(null); onSettings(); }} className="min-h-11 rounded-full bg-sky-500 px-5 font-bold text-white">Account settings</button></div>}
      {panel === 'integrations' && <div className="space-y-5 text-sm text-slate-600"><VoiceIntegrationPanel skillUrl={getAlexaSkillLink()} onOpenSkill={openAlexaSkillLink} /><section><h3 className="font-bold text-slate-900">Available in Neuro Touch</h3><p>The device catalog and Neuro AI assistant are available in the app.</p><button type="button" onClick={() => { setPanel(null); onBrowse(); }} className="mt-2 min-h-11 rounded-full bg-sky-500 px-5 font-bold text-white">Browse device catalog</button>{onAssistant && <button type="button" onClick={() => { setPanel(null); onAssistant(); }} className="mt-2 min-h-11 rounded-full bg-sky-50 px-5 font-bold text-sky-700">Neuro AI assistant</button>}</section></div>}
    </Modal>}
  </div>;
}
