# Physical acceptance still required

Local fixtures and compiled builds do not certify a phone, provider, home network or firmware. Android installation and hardware verification were deferred by the user. Use spare hardware and test accounts; keep these results separate from completed local tests.

## Invitations (NT-11)

The shared HTTPS invitation opens the web flow. The page offers an explicit **Open invitation in the app** custom-scheme link, plus paste and QR alternatives. The current Android manifest registers that scheme; it does not establish a verified HTTPS App Link. iOS Universal Links are also not established. Do not publish association files using an assumed certificate or team ID. If verified direct opening is required, obtain the Play App Signing certificate SHA-256 and Apple team/application identity from their owners, configure each platform and serve verified domain associations before claiming support.

On two real test accounts, run each of these separately and record OS/app revision, date and outcome:

- Open the WhatsApp-shared HTTPS link while signed out; use Open invitation in the app, sign in, review and explicitly join. Repeat with the app closed and running. If handoff is unavailable, paste the original link or scan its QR code.
- Join a view-only invitation; confirm controls and management are denied. Join a separate control invitation; verify the allowed home only. Change to selected-room/device access and confirm other rooms/devices remain inaccessible after reload/resume.
- Try expired, revoked, already-used and wrong-recipient invitations. Retry a home-load failure after successful redemption without redeeming the same invitation again. Switch accounts while a link is pending and confirm the current account must explicitly join.

Existing database-backed permission and handoff fixtures cover their local contracts. Browser/WhatsApp-to-app behavior, camera permission and sign-in return remain unverified on physical devices.

## LED appearance (NT-12)

The editor labels colors as a preview and stored server settings. A successful send means the broker accepted the command; `hardwareConfirmed:false` is mandatory and the UI says the hardware has not confirmed it. Reopening settings reads server persistence, not a physical LED measurement. Appearance applies device-wide to keep every switch in sync.

On one supported spare panel, record model and firmware; change ON color, OFF color and brightness separately and together. Observe two adjacent channels through the faceplate and verify both follow the shared settings. Reopen the editor, reboot the panel and check actual persistence. Capture each result separately from the broker acknowledgement. No hardware LED confirmation was performed by local tests.

## Release gates

Use the CI PostgreSQL 18 service for database suites and require zero skipped database tests. Run web and Android builds, merged release policy and signature/revision checks. Provider delivery, signed-in mobile link handoff, real energy-meter comparisons, scheduler behavior on spare firmware and physical LED persistence remain operator acceptance gates. Do not turn a mocked provider response or broker acknowledgement into a hardware-success claim.
