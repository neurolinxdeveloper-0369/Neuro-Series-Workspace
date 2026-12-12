export interface AlexaSkillLinkConfig {
  VITE_ALEXA_SKILL_ASIN?: unknown;
  VITE_ALEXA_SKILL_URL?: unknown;
}

const validAsin = (value: string) => /^B[A-Z0-9]{9}$/.test(value);
const neuroTouchSkillAsin = 'B0HC1D19TH';
const storeHosts = new Set(['amazon.in', 'www.amazon.in', 'amazon.com', 'www.amazon.com']);
const alexaHosts = new Set(['alexa.amazon.com', 'alexa.amazon.in']);

/** Public skill links only. A developer amzn1.ask.skill ID is not a store ASIN. */
export function getAlexaSkillLink(config?: AlexaSkillLinkConfig): string | null {
  const values = config ?? (import.meta.env as AlexaSkillLinkConfig | undefined) ?? {};
  const rawUrl = typeof values.VITE_ALEXA_SKILL_URL === 'string' ? values.VITE_ALEXA_SKILL_URL.trim() : '';
  if (rawUrl) {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
      if (storeHosts.has(url.hostname)) {
        const match = url.pathname.match(/^(?:\/[^/]+)?\/dp\/(B[A-Z0-9]{9})\/?$/i);
        if (!match) return null;
        return `https://${url.hostname}/dp/${match[1].toUpperCase()}`;
      }
      if (alexaHosts.has(url.hostname) && url.pathname === '/spa/index.html') {
        const match = url.hash.match(/^#\/?skills\/dp\/(B[A-Z0-9]{9})\/?$/i);
        if (!match) return null;
        return `https://${url.hostname}/spa/index.html#skills/dp/${match[1].toUpperCase()}`;
      }
    } catch { /* Missing or malformed configuration never opens an unrelated page. */ }
    return null;
  }
  const configuredAsin = typeof values.VITE_ALEXA_SKILL_ASIN === 'string' ? values.VITE_ALEXA_SKILL_ASIN.trim().toUpperCase() : '';
  // Web, Docker and native builds share the published skill when no override is set.
  // Explicit configuration stays strict so an invalid URL/ASIN cannot open another skill.
  const asin = configuredAsin || (config === undefined ? neuroTouchSkillAsin : '');
  return validAsin(asin) ? `https://www.amazon.in/dp/${asin}` : null;
}
