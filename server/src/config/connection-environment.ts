const productionHosts = new Set(['neurolinx.in', 'www.neurolinx.in', 'api.neurolinx.in']);

/** Refuse a staging process that would hand production connection settings to hardware. */
export function serverConnectionEnvironment(source: Record<string, string | undefined>) {
  const environment = source.APP_ENV || (source.NODE_ENV === 'production' ? 'production' : 'development');
  if (!['production', 'staging', 'development'].includes(environment)) throw new Error('Set a valid APP_ENV.');
  const apiBaseUrl = source.API_PUBLIC_BASE_URL || (environment === 'production' ? 'https://neurolinx.in/neuro-series/api' : environment === 'development' ? 'http://localhost:3056/api' : '');
  const mqttHost = (source.MQTT_PUBLIC_HOST || (environment === 'production' ? 'api.neurolinx.in' : environment === 'development' ? 'localhost' : '')).toLowerCase();
  const mqttPortText = source.MQTT_PUBLIC_PORT || (environment === 'staging' ? '' : '1887');
  const mqttPort = /^\d+$/.test(mqttPortText) ? Number(mqttPortText) : 0;
  const brokerUrl = source.MQTT_BROKER_URL || (environment === 'staging' ? '' : 'mqtt://127.0.0.1:1887');
  let api: URL, broker: URL;
  try { api = new URL(apiBaseUrl); broker = new URL(brokerUrl); } catch { throw new Error('Set valid API and broker URLs.'); }
  if (api.username || api.password || api.search || api.hash || api.hostname.endsWith('.') || !/^(?:\/[A-Za-z0-9_-]+)*\/api\/?$/.test(api.pathname)
    || !(api.protocol === 'https:' || environment === 'development' && api.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]', '10.0.2.2'].includes(api.hostname))) throw new Error('Set a valid public API base for this environment.');
  if (!['mqtt:', 'mqtts:'].includes(broker.protocol) || !broker.hostname || broker.hostname.endsWith('.') || broker.hash || broker.search) throw new Error('Set a valid broker URL.');
  if (environment === 'staging' && ['localhost', '127.0.0.1', '[::1]', '10.0.2.2'].includes(api.hostname)) throw new Error('Staging requires a separate API host.');
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(mqttHost) || !Number.isInteger(mqttPort) || mqttPort < 1 || mqttPort > 65535) throw new Error('Set a valid public MQTT host and port.');
  if (environment !== 'production' && [api.hostname, mqttHost, broker.hostname].some(host => productionHosts.has(host))) throw new Error('Non-production processes cannot use production API or MQTT targets.');
  return { environment, apiBaseUrl: api.href.replace(/\/$/, ''), mqttHost, mqttPort, brokerUrl };
}
