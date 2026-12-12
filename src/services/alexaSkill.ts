import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { getAlexaSkillLink } from '../utils/alexaSkillLink';

/** Opens Amazon's enable-skill page; opening it never means the account is linked. */
export async function openAlexaSkillLink(url: string): Promise<void> {
  const target = getAlexaSkillLink({ VITE_ALEXA_SKILL_URL: url });
  if (!target) throw new Error('The Neuro Touch Alexa skill link is not available yet.');
  if (Capacitor.isNativePlatform()) {
    try { await Browser.open({ url: target }); }
    catch { throw new Error('Could not open Alexa. Please try again.'); }
    return;
  }
  const opened = window.open(target, '_blank');
  if (!opened) throw Object.assign(new Error('Allow the Amazon skill page to open, then try again.'), { code: 'ALEXA_POPUP_BLOCKED' });
  opened.opener = null;
}
