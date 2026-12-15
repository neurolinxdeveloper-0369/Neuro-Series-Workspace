# Notification-only API overlay

This hotfix extends the API image already restored on the server. The existing web client already requests relay notifications and has the read/clear controls.

The retained local base is `sha256:87110bd9c7c8c42c38dd02242ac5fd656c5ea989649172d5d38ebd0732d5d510`. Its revision label is `development`; the copied `BUILD_REVISION` environment variable is not source provenance. The overlay therefore uses that installed image directly and verifies the original compiled device-service and telemetry-ingest hashes before adding notification hooks. An unexpected base fails the build without changing the running API.

Only four runtime modules change: notification controller, relay-event helper, device schema initialization and telemetry notification hooks. Authentication, saved Wi-Fi encryption, configuration, command transport, dependencies and the frontend remain inherited from the restored image. This does not relax the newer main branch's managed-secret policy or perform its separate credential migration.

Hardware `lastEvent` is recorded only with a corroborating switch report. Supported sources are `TOUCH`, `RELAY_IR`, `TOUCH_IR`, `APP`, `BOOT` and `OTHER`. `APP` is displayed as an app or connected service; the protocol cannot identify Alexa or another voice assistant separately. Invalid, stale, retained, duplicate and replayed reports do not create extra notifications. Existing historical rows with no source remain unknown.

- `GET /api/notifications?include=relay` includes switch events and source fields. The default feed retains legacy kinds for older clients.
- `POST /api/notifications/read` marks the supplied accessible IDs read.
- `POST /api/notifications/read-all` covers all accessible historical rows, including entries beyond the first page.
- `DELETE /api/notifications` dismisses the current account's existing log, preserving other members' views and replay identities. Later events remain visible and unread.

Validation uses an isolated loopback PostgreSQL fixture and inert transport. It covers all six sources, repeated and out-of-order reports, individual read idempotence, device-scoped roles, read/clear persistence after refetch, more than 50 rows and entries older than 30 days. Do not clear customer logs or operate physical devices as a deployment check. Unauthenticated route checks establish availability only; fixture tests establish mutations and permission behavior.

Build the small upload context with the companion `scripts/notification-overlay` tools after compiling the server. In Portainer's local Docker environment, use Images > Build a new image > Upload, choose the context tar and a unique `notifications-<revision>` image tag. Keep the old image available. Deploy only the API container with its existing environment, port mapping, labels and network. Do not pull/redeploy the complete Git stack, which still targets the unrelated newer release.

After replacement, verify the actual image identity, successful PostgreSQL and MQTT startup, public API health, WebSocket connectivity and notification routes. Source display still needs a subsequent real hardware event; no source can be reconstructed for an old event that never stored it.
