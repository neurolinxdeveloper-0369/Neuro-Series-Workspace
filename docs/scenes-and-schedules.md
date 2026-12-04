# Scene delivery and scheduled windows

Manual scenes run when the owner explicitly taps Run. Their icon and saved schedule fields do not make them automatic. Schedules run only at their saved ON/OFF minutes in IST, on the configured weekdays. Overnight OFF belongs to the preceding ON day. Saving or enabling a schedule does not send an immediate command.

## Per-action results

Each scene action retains its device, switch/channel, target and delivery result. Broker acceptance is distinct from matching telemetry and from current physical state. History may later show a matching report alongside an earlier uncertain delivery result; that does not rewrite the original receipt or claim the device is still in that state.

Known non-publication and uncertain delivery remain separate. No failed-action subset retry is offered: the current API does not provide a separately reviewed, durable subset intent. A lost reply keeps its original request ID, so checking the same request cannot blindly replay the scene. Starting a new request after an abandoned uncertain run requires explicit review, because it can repeat commands that already arrived.

## Conservative missed-window policy

The scheduler never initiates catch-up ON or OFF commands for expired minutes. A durable minute/target claim deduplicates concurrent ticks and process restarts. The claim is bound to the selected schedule revision. Before a scheduled action publishes, it locks and rechecks that revision, permission and due minute. A final synchronous guard runs after the awaited device/ACL/activity preparation and immediately before the MQTT publication starts.

Scheduled preparation and its activity writes use the same bounded transaction connection as the routine lock. An edit or pause committed first prevents publication. An edit waiting behind an action that is already publishing takes effect afterward; it cannot cancel a command already handed to MQTT. Lock waits, database statements and idle transactions are bounded. A database failure after broker acceptance reports missing history while preserving the known broker receipt.

The scan checkpoint and separate audited-through watermark survive restarts. On return, expired events for an unchanged, known revision are recorded as skipped, with a distinct reason. Auditing examines at most seven days. Older intervals and intervals whose previous schedule revision cannot be reconstructed produce a coverage-gap notice, not invented action results. A new installation starts its coverage at the first scan; it does not manufacture history for time before that checkpoint existed. A backwards server-clock minute pauses dispatch until the previous checked minute is reached.

A claimed earlier request with no complete result is marked uncertain and never automatically resent. Interrupted skipped-history inserts are repaired from the durable claim. Completed result records are preserved. Routine history displays missed-window, changed-schedule, uncertainty and coverage notices separately from per-action delivery/telemetry.

## Limits

The minute guard bounds when the server starts publication. It cannot guarantee when a broker or device ultimately delivers/applies a queued message; the firmware protocol has no enforced command expiry. A transaction rollback after uncertain MQTT delivery can remove that command's detailed activity row. The run history still retains the uncertain outcome, but a later device report may not be correlated to that command. No physical success or safe resend is inferred from missing history.

All regression publications use mocks against local fixtures. Real hardware commands, production state and deployments were not used for these checks.
