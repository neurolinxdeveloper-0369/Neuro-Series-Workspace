# Cloud and device connection environments

The client builds one profile from `VITE_APP_ENV`, `VITE_API_BASE_URL`, `VITE_MQTT_PUBLIC_HOST` and `VITE_MQTT_PUBLIC_PORT`. Device updates and OTA updates derive their WebSocket URL from that API's origin and prefix. There is no independently configured native production WebSocket fallback.

Production native builds use `https://neurolinx.in/neuro-series/api`. Production web builds can use their same-origin `/neuro-series/api` route. Local development defaults to the loopback API and broker. Remote non-production targets require an explicit staging profile.

The packaged environment is also compiled explicitly into the runtime, including custom Vite mode builds. Relative native asset paths (`./`) use the fixed `/neuro-series/` web API mount when opened in a browser, so nested and trailing-slash pages do not change the API prefix.

Staging requires an absolute HTTPS API and an explicit MQTT host/port. Known production API/broker hosts, trailing-dot aliases and loopback staging APIs are rejected. The server must declare `APP_ENV=staging`, `API_PUBLIC_BASE_URL`, `MQTT_PUBLIC_HOST`, `MQTT_PUBLIC_PORT` and `MQTT_BROKER_URL`. Its pairing response identifies the environment and public API; a staging client refuses missing or inconsistent identity or an unexpected broker before sending Wi-Fi setup to hardware. Legacy production pairing responses remain compatible only when their broker matches the packaged production profile.

Public targets are configuration checks, not proof that two DNS names, Docker networks or databases are isolated. Use a separate staging database, broker, credentials and test accounts. Confirm the actual infrastructure and DNS before a physical test. This change does not alter firmware MQTT protocols or claim TLS support for an ESP device.

The built `client-environment.json` contains only these public targets and is also loaded by the Android compatibility bridge. It contains no Wi-Fi password, broker password or account token. `scripts/verify-client-environment.mjs` compares packaged settings with the requested build environment. CI builds and checks a production profile plus a synthetic staging profile using `.invalid` hosts without connecting to either fixture host. Android CI also checks the merged release transport policy; see [native transport policy](native-transport-policy.md).

For a staging build, set all four client variables before `npm run build`, then run:

```sh
node --experimental-strip-types scripts/verify-client-environment.mjs dist/client-environment.json staging
npx cap sync android
```

Do not install a staging build over a production installation containing real account data. Use a clean spare handset with test accounts. Physical hotspot setup, TLS trust, OAuth return and real staging telemetry remain device acceptance work; local fixtures and merged build checks do not certify those flows.

Cloud bearer requests reject other origins, other API prefixes, credentials in URLs and redirects. Pairing access to `http://192.168.4.1` is separate and never uses the cloud bearer. The app does not upgrade arbitrary HTTP URLs and then send credentials to them.
