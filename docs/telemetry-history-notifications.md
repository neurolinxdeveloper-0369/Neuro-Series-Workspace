# Telemetry, energy history and local alerts

Incoming MQTT telemetry and heartbeat messages are validated before changing cloud state. Retained messages and MQTT DUP retransmissions remain visible in the bounded OTA ingress diagnostic metadata, but do not refresh liveness, counters, command evidence, history or alerts.

## Event age and ordering

Firmware can supply `ts`, `timestamp`, `reportedAt` or `reported_at` as an ISO timestamp or Unix seconds/milliseconds, and a bounded string `msgId`, `messageId` or `message_id`. Invalid explicit timestamps, events older than 12 seconds and clocks more than 5 seconds ahead are rejected. Source timestamps order independently within the heartbeat and telemetry streams. The database row lock serializes ingestion across replicas. The most recent 128 message IDs per device are persisted for replay suppression across reconnects and process restarts.

The effective report time cannot be later than the server's receipt time. This prevents a frame received before a command, with a slightly fast device clock, from confirming that later command. Liveness uses the greatest accepted report time. An older event in another stream cannot reverse a newer online/offline decision. Command matching requires an eligible channel report timestamp at or after the request; a heartbeat alone does not confirm a switch.

Legacy firmware without timestamps continues to use receipt time. It cannot prove when an event actually occurred. Without source timestamps or a unique message ID, a delayed/replayed frame cannot always be distinguished from a new identical report. Message-ID suppression is bounded to the recent 128 IDs; it is not an unlimited event ledger. No firmware change or hardware test was performed for this work.

## Energy accounting

Only finite numeric metrics within their database ranges are saved. Wh-only counters are converted to kWh for history. Arbitrary MQTT payload fields are not copied into `energy_data`.

The first cumulative reading establishes the baseline. Accepted increases are assigned to the next report's IST day; gaps are not interpolated. A decrease with a newer, valid source timestamp establishes a new baseline. A timestamp-free decrease preserves the previous high-water baseline, excluding a replayed rise from being counted again. After an actual legacy counter reset this conservatively undercounts until the previous counter is reached; firmware timestamps are needed to distinguish that reset from a replay.

History stores first/last report times, sample count and timestamped-sample count. Fetch time and last accepted meter report time are separate API fields. Heartbeats do not refresh energy sample times. Existing rows without report metadata are left unknown. Previously recorded totals are not recomputed or claimed to be repaired.

## Notifications

The in-app list contains historical events for locations/devices the account can currently access. An old “came online” entry is not current online status. Reading a notification is acknowledged by the server before the UI marks it read. Duplicate taps coalesce; a stale list response cannot undo an acknowledged read.

System alerts are optional local notifications, not server push. The app polls while running. Foreground activity stays in the in-app list; only new unread background events recorded within two minutes may produce a generic system alert. An account-specific ID watermark prevents replayed/older snapshots from producing duplicates, including after reopen. Resume/focus refreshes notification permissions and history. Platform suspension may pause polling, and a closed app does not receive live push in this version.

Permission requests and API completions are bound to the current account/session generation. Turning alerts off supersedes a pending permission request. Native lifecycle behavior is covered by mocks; real Android/iOS permission prompts, background scheduling and delivery still require device testing.

## Local regression checks

- `node --experimental-strip-types --test test/energy-notifications-ui.test.mjs` evaluates actual React hook/component handlers with mocked APIs, lifecycle events and permissions.
- Server `test/telemetry-timing.test.mjs` tests timestamp/metric policy.
- Server `test/energy-freshness.integration.test.mjs` runs only when `NEURO_TEST_DATABASE_URL` points to a loopback PostgreSQL fixture. It does not connect MQTT or issue hardware commands.
