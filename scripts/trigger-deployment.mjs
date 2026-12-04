import { pathToFileURL } from 'node:url';
import { deploymentWebhookUrl } from './verify-deployment.mjs';

export async function triggerDeployment({ webhook, revision, fetcher = fetch }) {
  const url = deploymentWebhookUrl(webhook, revision);
  try {
    const response = await fetcher(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Rejected');
  } catch {
    // Network exceptions can include the secret URL. Never print or propagate
    // them or the endpoint response body into CI logs.
    throw new Error('Portainer did not accept the managed deployment request. Check the endpoint privately.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await triggerDeployment({ webhook: process.env.SECRET_WEBHOOK, revision: process.env.GITHUB_SHA });
    console.log('Portainer accepted the deployment request. Exact revision verification is still required.');
  } catch (error) { console.error('::error::' + error.message); process.exitCode = 1; }
}
