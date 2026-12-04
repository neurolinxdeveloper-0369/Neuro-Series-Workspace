import http from 'node:http';
import https from 'node:https';
import { createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { buildRevision, deploymentRevisionStatus } from '../server/src/config/build-info.ts';

export function deploymentWebhookUrl(raw, revision) {
  const release = buildRevision(revision);
  if (release === 'development') throw new Error('A full release revision is required.');
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('Set the managed PORTAINER_WEBHOOK_URL secret before deployment.');
  let url;
  try { url = new URL(raw); } catch { throw new Error('Set a valid managed deployment webhook.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.hostname.endsWith('.')) throw new Error('Use an HTTPS stack webhook without credentials or a fragment.');
  if (!/^\/api\/stacks\/webhooks\/[A-Za-z0-9-]+$/.test(url.pathname)) throw new Error('Use a dedicated stack deployment webhook.');
  // The former repository fallback is retired. Retain only a non-reversible
  // fingerprint so copying it into the managed secret cannot reactivate it.
  if (createHash('sha256').update(url.pathname.toLowerCase()).digest('hex') === '6093c34e7b2a2c239666d7ac232eac7ccdfc1381cead552c87751a99eaaa768c') throw new Error('Rotate the exposed deployment webhook before deployment.');
  // Portainer's generic tag parameter affects every image, including DB/EMQX.
  url.searchParams.delete('tag');
  url.searchParams.set('NEURO_IMAGE_TAG', release);
  url.searchParams.set('pullimage', 'true');
  return url.href;
}

async function readJson(url, timeoutMs) {
  try {
    const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache', Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    if (!response.ok) return null;
    return await response.json();
  } catch { return null; }
}

export function websocketAvailable(url, timeoutMs = 3000) {
  return new Promise(resolve => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(url, { headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64') } });
    let settled = false;
    const finish = success => { if (settled) return; settled = true; clearTimeout(timer); request.destroy(); resolve(success); };
    const timer = setTimeout(() => finish(false), timeoutMs);
    request.on('upgrade', (response, socket) => { socket.destroy(); finish(response.statusCode === 101); });
    request.on('response', response => { response.resume(); finish(false); });
    request.on('error', () => finish(false));
    request.end();
  });
}

export async function verifyDeployment({ baseUrl, revision, attempts = 18, intervalMs = 10000, requestTimeoutMs = 8000, websocketTimeoutMs = 3000, log = console.log }) {
  if (buildRevision(revision) === 'development') throw new Error('A full 40-character commit revision is required.');
  const base = new URL(baseUrl);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error('Use an HTTP(S) application base URL without credentials or query parameters.');
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 60) throw new Error('Use between 1 and 60 verification attempts.');
  const prefix = base.href.replace(/\/$/, '');
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const query = '?revision=' + buildRevision(revision) + '&check=' + Date.now() + '-' + attempt;
    const [api, web, websocket] = await Promise.all([
      readJson(prefix + '/api/health' + query, requestTimeoutMs),
      readJson(prefix + '/build-info.json' + query, requestTimeoutMs),
      websocketAvailable(new URL(prefix + '/ws'), websocketTimeoutMs),
    ]);
    const { apiCurrent, webCurrent } = deploymentRevisionStatus(revision, api, web);
    if (apiCurrent && webCurrent && websocket) {
      log('Frontend and API revision ' + buildRevision(revision) + ' and WebSocket upgrade verified.');
      return;
    }
    log('Waiting for release: API=' + (apiCurrent ? 'current' : 'stale or unavailable') + ', frontend=' + (webCurrent ? 'current' : 'stale or unavailable') + ', WebSocket=' + (websocket ? '101' : 'unavailable') + '.');
    if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  throw new Error('The requested frontend/API revision and WebSocket did not become available within the verification window.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await verifyDeployment({ baseUrl: process.env.DEPLOY_BASE_URL || 'https://neurolinx.in/neuro-series', revision: process.env.GITHUB_SHA });
  } catch (error) {
    console.error('::error::' + error.message);
    process.exitCode = 1;
  }
}
