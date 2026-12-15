import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { getAssetUrl } from '../utils/assets';
import './VoiceIntegrationPanel.css';

interface VoiceIntegrationPanelProps {
  skillUrl: string | null;
  onOpenSkill: (url: string) => Promise<void>;
}

export function VoiceIntegrationPanel({ skillUrl, onOpenSkill }: VoiceIntegrationPanelProps) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  async function openSkill() {
    if (!skillUrl || pending.current || !mounted.current) return;
    pending.current = true; setOpening(true); setError('');
    try { await onOpenSkill(skillUrl); }
    catch (failure) {
      const blocked = failure && typeof failure === 'object' && 'code' in failure && failure.code === 'ALEXA_POPUP_BLOCKED';
      if (mounted.current) setError(blocked ? 'Allow the Amazon skill page to open in your browser, then try again.' : 'Could not open the Alexa skill page. Check your connection and try again.');
    } finally {
      pending.current = false;
      if (mounted.current) setOpening(false);
    }
  }

  return <section className="voice-integration" aria-label="Voice integration">
    <p className="voice-integration-intro">Enable the Neuro Touch skill in Alexa to set up voice control.</p>
    <button type="button" className="voice-integration-alexa" aria-label="Open Neuro Touch skill in Alexa"
      disabled={!skillUrl || opening} aria-busy={opening} onClick={() => void openSkill()}>
      <span className="voice-integration-icon" aria-hidden="true"><img src={getAssetUrl('brands/alexa.svg')} alt="" width="34" height="34" /></span>
      <span className="voice-integration-copy"><strong>Alexa</strong><span>Neuro Touch skill</span><small>{opening ? 'Opening Alexa…' : skillUrl ? 'Open skill page' : 'Skill link not available yet'}</small></span>
      <ArrowUpRight className="voice-integration-arrow" aria-hidden="true" />
    </button>
    {skillUrl ? <ol className="voice-integration-steps">
      <li>Open the Neuro Touch skill page.</li>
      <li>Choose Enable to Use and link your Neuro Touch account in Alexa.</li>
      <li>Follow the skill’s setup instructions in Alexa.</li>
    </ol> : <p className="voice-integration-help">The Neuro Touch skill link is not available in this app version. Check for an app update or contact support.</p>}
    <p className="voice-integration-help">Opening the skill page does not confirm that your account is linked. Manage skill access in Alexa.</p>
    {error && <p role="alert" className="voice-integration-error">{error}</p>}
    <section className="voice-integration-google" aria-labelledby="voice-google-home-title">
      <span className="voice-integration-icon" aria-hidden="true"><img src={getAssetUrl('brands/google-home.svg')} alt="" width="34" height="34" /></span>
      <div className="voice-integration-copy"><h3 id="voice-google-home-title">Google Home</h3><span>Not yet available</span><small>Google Home account linking is not available in Neuro Touch yet.</small></div>
    </section>
  </section>;
}
