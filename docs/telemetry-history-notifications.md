# Telemetry, energy history and local alerts

Incoming MQTT telemetry and heartbeat messages are validated before changing cloud state. Retained messages and MQTT DUP retransmissions remain visible in the bounded OTA ingress diagnostic metadata, but do not refresh liveness, counters, command evidence, history or alerts.

## Event age and ordering

Firmware can supply `measured_at`, `measuredAt`, `ts`, `timestamp`, `reportedAt` or `reported_at` as an ISO timestamp or Unix seconds/milliseconds, and a bounded string `msgId`, `messageId` or `message_id`. The live-state path rejects invalid explicit timestamps, events older than 12 seconds and clocks more than 5 seconds ahead. Delayed energy has a separate path described below. Source timestamps order independently within the heartbeat and telemetry streams. The database row lock serializes ingestion across replicas. The most recent 128 live message IDs per device are persisted for replay suppression across reconnects and process restarts.

The effective report time cannot be later than the server's receipt time. This prevents a frame received before a command, with a slightly fast device clock, from confirming that later command. Liveness uses the greatest accepted report time. An older event in another stream cannot reverse a newer online/offline decision. Command matching requires an eligible channel report timestamp at or after the request; a heartbeat alone does not confirm a switch.

Legacy firmware without timestamps continues to use receipt time for live state. It cannot prove when an event actually occurred. Without source timestamps or a unique message ID, a delayed/replayed frame cannot always be distinguished from a new identical report. Live-stream message-ID suppression is bounded to the recent 128 IDs; energy uses the separate durable ledger below. ISO source timestamps require an explicit Z or timezone offset; Unix seconds/milliseconds are also supported. No firmware change or hardware test was performed for this work.

## Energy accounting

Only finite numeric metrics within their database ranges are saved. Wh-only counters are converted to kWh for history. Arbitrary MQTT payload fields are not copied into `energy_data`.

An append-only energy ledger stores measurement and receipt time separately and suppresses repeated device message IDs or source timestamps durably. Identical untimed receipts can be coalesced, but receipt identity is not proof of a legacy event's age. Timestamped energy up to 24 hours late can enter this ledger without refreshing online status, relay acknowledgements or current power. Ledger, baseline and aggregate changes commit atomically; a failed commit emits no new device state.

The first cumulative reading establishes a baseline. Only ordered, measured intervals whose endpoints belong to the same IST day contribute to allocated daily usage. Intervals across midnight, missing measurement times and clock-skew uncertainty remain unallocated with a visible reason; usage is never apportioned using receipt time. A counter decrease always preserves the high-water mark and flags a discontinuity, even with a newer timestamp. Later increases cannot silently clear that uncertainty or prove a reset. Firmware reset/epoch evidence and physical meter validation remain required; this change does not infer them.

History stores first/last receipt times, measurement time, sample counts, allocated samples, unallocated amounts and quality/gap reasons. Fetch time and the last meter report are separate API fields. Heartbeats do not refresh energy sample times. Missing or malformed readings remain unknown; a measured zero is distinct. Existing aggregates are retained and marked legacy/unverified. Previously recorded totals are not recomputed or claimed to be repaired.

## Notifications

The in-app list contains historical events for locations/devices the account can currently access. An old “came online” entry is not current online status. Reading a notification is acknowledged by the server before the UI marks it read. Duplicate taps coalesce; a stale list response cannot undo an acknowledged read.

System alerts are optional local notifications, not server push. The app polls while running. Foreground activity stays in the in-app list; only new unread background events recorded within two minutes may produce a generic system alert. An account-specific ID watermark prevents replayed/older snapshots from producing duplicates, including after reopen. Resume/focus refreshes notification permissions and history. Platform suspension may pause polling, and a closed app does not receive live push in this version.

Permission requests and API completions are bound to the current account/session generation. Turning alerts off supersedes a pending permission request. Native lifecycle behavior is covered by mocks; real Android/iOS permission prompts, background scheduling and delivery still require device testing.

## Local regression checks

- `node --experimental-strip-types --test test/energy-notifications-ui.test.mjs` evaluates actual React hook/component handlers with mocked APIs, lifecycle events and permissions.
- Server `test/telemetry-timing.test.mjs` tests timestamp/metric policy.
- Server `test/energy-freshness.integration.test.mjs` runs only when `NEURO_TEST_DATABASE_URL` points to a loopback PostgreSQL fixture. It does not connect MQTT or issue hardware commands.
