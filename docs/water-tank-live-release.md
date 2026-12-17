# Water tank release on the current API

The running API is the notification-only image `sha256:877389b34cee6664dec1e162db5179243f23293094a6111edaf82807fb91cfba`. This release adds TNK support to that image without replacing its environment, authentication, dependencies or notification modules. It does not rotate credentials, send hardware commands or change stored room assignments.

The matching web/mobile source is `b88fc1b161365bf2343a6b03f1ef56bad4bf3f88` (`codex/water-tank-home-only`, Android 1.0.18/code19). New water devices belong directly to the selected home unless a valid room was explicitly supplied. Firmware must implement the new vessel configuration and return its `water_config_id` with measured levels; deployment does not verify physical sensor behavior.

## Build and review

1. Run `npm --prefix server ci` and `npm --prefix server test` with `NEURO_TEST_DATABASE_URL` pointing to a disposable loopback database.
2. Run `node scripts/water-tank-overlay/build-context.cjs --output-dir <new-absolute-directory>`.
3. Review `manifest.json`. The archive contains eight JavaScript runtime modules, a base verifier, Dockerfile and manifest. It contains no credentials or dependency tree.
4. In Portainer Images → Build → Upload, upload `water-tank-context.tar` and give the image an immutable tag such as `neuro-series-api:water-<source-sha>`. Keep pull disabled: the base image is installed locally and is not a registry image.
5. The build must verify all six previous runtime module hashes plus both retained notification module hashes before copying the new TNK modules. Stop if any guard fails; do not substitute an unverified base.

## Deploy

After the image build passes, replace only `smart-workspace-api` with the new image, preserving its existing environment, network, bindings, restart policy and labels. Keep the previous image for rollback. Do not recreate the database or MQTT broker. Initialization adds three water JSON columns using `ADD COLUMN IF NOT EXISTS`: nullable configuration and two reading/timestamp maps that default to empty objects.

The validation workflow publishes this immutable frontend tag after backend and frontend tests pass:

```text
ghcr.io/neurolinxdeveloper-0369/neuro-series-workspace:water-b88fc1b161365bf2343a6b03f1ef56bad4bf3f88
```

Replace only `smart-workspace` with that frontend image and preserve its existing settings. Verify public `/neuro-series/api/health`, `/neuro-series/build-info.json`, WebSocket upgrade, API startup and MQTT connectivity. Read authenticated home/device data without mutating customer records. Check the image label and installed module digests for the API revision: its inherited `BUILD_REVISION` environment value is not an attestation of overlay contents.

The Git stack's existing whole-stack redeploy path still targets an unrelated image and requires a separate managed-credential migration. Do not use Pull and redeploy for this release. The compatible overlay is deliberately scoped to the running installation.

## Rollback

If startup or read-only checks fail, restore the retained notification API image above and the previous frontend image `ghcr.io/neurolinxdeveloper-0369/neuro-series-workspace:86fd507185513dabab0aa16a6f0cca363caa2c85`, with the same container settings. The added nullable water columns may remain; existing accounts, homes, devices, notification data and credentials are preserved.
