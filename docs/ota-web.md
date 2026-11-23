# Web OTA firmware administration

URL: `https://neurolinx.in/neuro-series/OTA` (case-sensitive).
The normal Android/iOS interface has no OTA navigation or update controls.

## Deployment

Set `OTA_ACCESS_CODE_HASH` on the API service through the Portainer stack's environment variables.
It must contain a random 16-byte salt (32 hex characters), a colon, then a 64-byte scrypt hash (128 hex characters).
Generate it from an operator-provided access code with Node's `crypto.scryptSync(code, salt, 64)`.
Never put the plain code, the hash configuration, or login session tokens in Git or frontend environment variables.
The API service mapping is included in `docker-compose.yml`; apply the updated stack configuration and re-pull the image.
With this configuration missing, the page is visible but unlock returns 503 and all device/upload/job endpoints stay locked.

The code grants access to every user's registered devices. The portal requires no app account, email or phone number.
Sessions have their own JWT audience and expire in 30 minutes. App account tokens cannot authorize OTA and OTA tokens cannot authorize normal app APIs.
The API permits at most six code attempts per minute per API instance. It never logs the code.

## Database administration

The **Database** tab uses the same OTA access-code session; no email or mobile login is required.
Its default **Browse by user** view lets an operator find a user by email or phone number, select one of their owned homes, then browse that home's rooms and devices.
Homes shared with a user through membership are excluded from this hierarchy; selecting a user identifies the home owner, not every home that user can access in the app.
The **All records** view preserves the searchable, paginated **Users**, **Rooms** and **Devices** tables.
Both views use allowlisted API queries.
It is not a SQL console and does not expose Wi-Fi passwords, verification codes, authentication identities, access-code hashes or firmware download capabilities.

In **Browse by user**:

1. Search for a user and select them from the user list. Contact filters narrow the user list; they do not grant or change access.
2. Select the intended owned home. A user with multiple homes must be reviewed home by home; the selected home determines the room and device lists.
3. Select **All rooms** to see every device in that home, a room to see its assigned devices, or **Unassigned devices** to see devices with no room.
4. Use **Review deletion** for a user, room or device to open the existing confirmation flow. Home selection is for navigation; this portal does not add home deletion.

A user with no owned homes has no home, room or device results in this view, even if they are a member of another person's home.
An empty home can have no rooms or devices. A room with no devices shows an empty result, while unassigned devices remain available under their home.
Changing the user or home clears dependent selections. Requests from an earlier selection are ignored so records from different users or homes are not mixed.

Select **Review deletion** beside a record to load its deletion preview. Review the affected records and warnings, type the exact record ID shown, then confirm.
The server verifies a short-lived, signed preview and rechecks its impact before committing the deletion; a changed record requires a fresh preview.
Deletion is permanent in the active database. It does not factory-reset physical equipment or erase credentials already stored on hardware.
Deleting a room leaves its devices unassigned. Deleting a user also affects their owned homes and devices; the preview explains these cascades.
Surviving routines that refer to removed records are disabled for review, and removed-device actions are pruned.
Active firmware updates block affected deletions. An unconfirmed OTA job also blocks deletion while its download link remains valid.
Keep this shared administration code restricted to trusted operators. Development and automated tests use disposable records, never production deletions.

Database API routes (all below `/neuro-series/api/ota`):

- `GET /database/browse/users?search=&contact=all&page=1&pageSize=50`
- `GET /database/browse/users/:userId/homes`
- `GET /database/browse/users/:userId/homes/:homeId/rooms`
- `GET /database/browse/users/:userId/homes/:homeId/devices?roomId=all&page=1&pageSize=50`
- `GET /database/:kind?search=&page=1&pageSize=25`
- `POST /database/:kind/:id/preview`
- `DELETE /database/:kind/:id` with JSON `{ "confirmation": "<record UUID>", "previewToken": "<signed preview>" }`

`:kind` is restricted to `users`, `rooms` or `devices`.
User browsing accepts `contact=all`, `email` or `phone`. Email and phone filters include only users with that contact field and search only that field; `all` searches names, email addresses, phone numbers and user IDs.
Device browsing accepts `roomId=all`, `unassigned` or a room UUID. A room UUID must belong to the selected owned home.
The hierarchy rejects missing records or mismatched user/home/room combinations with 404, and malformed identifiers or query parameters with 400.
User and device pages contain at most 50 records. Homes and rooms belong to the selected hierarchy and are not combined across users or homes.

`OTA_PUBLIC_BASE_URL` defaults to `https://neurolinx.in/neuro-series/api/ota`.
This address must be reachable by hardware, with TLS supported by the deployed firmware. Do not point it at a container-only hostname.
Firmware and job state live in PostgreSQL; no extra container volume is required. Include them in database capacity/backup planning.

## Operator flow

1. Unlock with the access code.
2. Select the exact hardware model, enter a version, and choose/drop one `.bin` image.
3. Upload. This stores the image and SHA-256 digest; it does not issue a command.
4. Search the all-users device table and select matching online devices (maximum 20).
5. Verify binary/flash compatibility, confirm, and submit.
6. Watch progress and the device's report. After success, wait for a fresh heartbeat to show reconnection.

The ESP image header, filename, size (32 bytes–4 MiB), model metadata and digest are checked.
These checks do not authenticate the firmware's publisher or prove that its flash layout is compatible with a device.
Upload only a tested application firmware binary, not a filesystem/flash dump, bootloader or merged image.

## Wire protocol

Before dispatch, the API subscribes to `devices/{deviceId}/ota/stat` at QoS 0 and waits for SUBACK.
It publishes exactly `{"url":"<per-job download URL>"}` to `devices/{deviceId}/ota` at QoS 1, retain=false.
The firmware URL is a random 256-bit per-job capability, expires in 30 minutes and returns the original binary with a Content-Length header.
Anonymous downloads without the correct capability fail. Administrative endpoints always require an OTA session.

Accepted hardware reports:

```json
{"status":"downloading","progress":0}
{"status":"downloading","progress":45}
{"status":"success","progress":100}
{"status":"failed","progress":-1}
```

The server ignores retained status messages, malformed payloads and progress regressions.
Only one active job per device is allowed by a database unique index.
Because the hardware report has no job identifier, reports apply only to the newest active/unconfirmed job; do not restart immediately while an earlier flash may still be running.
No report for three minutes becomes **unconfirmed**, not success. No automatic retry occurs.
Publish uncertainty is also shown as unconfirmed because MQTT delivery may already have occurred.
Late device reports can resolve the newest unconfirmed job. Terminal success/failure is not overwritten by stale reports.
Failure details are generic because the supplied firmware protocol does not include a reason field.

An independently authenticated WebSocket (`OTA_AUTH`) sends `OTA_UPDATE` events only to OTA sessions.
The page also polls every 2.5 seconds to recover lost events and refresh connectivity/history across reloads.
Normal household WebSocket sessions never receive OTA events.

## Verification boundaries

Automated tests use a mock broker; database integration tests run in CI with PostgreSQL.
They do not flash real hardware. A real update must be tested with a known-compatible binary and selected test device.
Do not use a production device as a test target without the operator's selection and confirmation.
