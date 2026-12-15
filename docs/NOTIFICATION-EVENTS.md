# Hardware source notifications

The MQTT telemetry channel accepts `lastEvent` beside the existing switch snapshot. Example for an eight-gang panel:

```json
{
  "deviceId": "ntoz-7708-TP8",
  "switches": {
    "1": true,
    "2": false,
    "3": false,
    "4": false,
    "5": false,
    "6": false,
    "7": false,
    "8": false
  },
  "lastEvent": {
    "relay": 1,
    "state": true,
    "source": "RELAY_IR"
  }
}
```

The device ID in the MQTT topic is authoritative. `relay` is a one-based, supported switch number, `state` is a boolean, and the matching entry in `switches` must agree. An event is a hardware report, not proof of an appliance's physical operation.

| Firmware source | Meaning shown in the inbox |
| --- | --- |
| `TOUCH` | Touch |
| `RELAY_IR` | IR remote (relay) |
| `TOUCH_IR` | IR remote (touch) |
| `APP` | App / connected service |
| `BOOT` | Device startup |
| `OTHER` | Other |

`APP` cannot distinguish Neuro Touch, Alexa, Google Home, schedules or another connected service. The app does not invent a voice source. A separate agreed firmware field or correlated command identity would be needed to attribute a voice assistant specifically.

Only an accepted, corroborated switch-state change creates a relay notice. A periodic snapshot or a startup report that leaves that switch unchanged does not create another relay action. For reliable event chronology and replay suppression, firmware should also send a unique `msgId` (for example `boot-unique-id:42`) and an accurate UTC `measured_at` timestamp with a timezone. Existing live telemetry validation rejects retained, MQTT duplicate, replayed, stale and invalid reports. For legacy snapshots without event identity, unchanged `lastEvent` reports are coalesced; identical repeated actions cannot always be distinguished from a repeated snapshot.

## Reading and clearing

- Clients that understand source events request `GET /notifications?include=relay`. The default `GET /notifications` preserves the legacy connection/alert feed so older APKs do not reject a new event type. Use APK 1.0.16 or later for source events with this compatible API.
- Mark read acknowledges the selected record on the server before changing the displayed state.
- Mark all as read includes accessible records beyond the currently displayed page.
- Clear log removes existing notifications from the signed-in account's inbox after confirmation and a successful server response. It does not erase another household member's inbox or device/energy history.
- A failed read/clear keeps the entries visible and offers an error message. An older request cannot restore cleared entries or affect another signed-in session.
- These changes require the updated backend. The APK alone cannot add source history to an old server, and historical entries without source data cannot be reconstructed.

System alerts remain best effort while the app is running. The in-app inbox is independent of Android notification permission; this change does not add server push delivery to a closed app.
