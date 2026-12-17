# Smart Water Tank Basic — TNK protocol v1

This is the new firmware contract implemented by the app/server in this change. Existing TNK firmware must implement it before live setup and readings can be verified. It does not define or enable pump/relay control.

## Setup and capacity

- Setup hotspot: `NEURO-TNK-[MAC4]`, for example `NEURO-TNK-AB12`.
- A TNK device belongs to a home; a room is optional. New setup defaults to **Home only (no room)** and must not create a Living room for roof tanks. The device appears in that home's All devices view. Owners may optionally assign an existing room, or remove a room assignment later in Manage device. Setup retries preserve an existing room assignment.
- Names such as **Roof tank** and **Ground sump** describe vessels inside the water configuration; they do not create rooms. Room assignment is app/server metadata (`roomId: null` for home only), so the firmware provisioning JSON needs no room field.
- The app initially offers Tank 1 and optional Sump 1. A blank sump height omits that sump from configuration and the level screen.
- Up to **16 total tanks and sumps per device**, including configurations with five or more. At least one tank is required. Each configured container needs a separate supported sensor; app capacity does not establish the number of sensors physically connected to a board.
- Heights use **centimetres**, from 1 to 10,000, including decimals. Names have 1–40 characters.
- IDs are stable and unique: `tank_1`, `tank_2`, `sump_1`, etc. Firmware must associate these IDs with its sensor inputs. Adding/removing a container must not renumber existing sensors.
- The UI accepts the exact percentage from hardware, including 0, 10, 15, 20, 30, 35, 78 and 100. Scale marks are 0%, 25%, 75% and 100%; they do not round measurements to those bands.

## 1. App → hardware during Wi-Fi provisioning

The phone joins the setup hotspot and sends HTTP JSON to:

```text
POST http://192.168.4.1/api/wifi/configure
Content-Type: application/json
```

Canonical firmware fields, with example values only:

```json
{
  "device_id": "ntab-AB12-TNK",
  "wifi_ssid": "Home Wi-Fi",
  "wifi_password": "<home-wifi-password>",
  "mqtt_host": "<host-returned-by-pairing-config>",
  "mqtt_port": 1887,
  "mqtt_username": "<username-returned-by-pairing-config>",
  "mqtt_password": "<password-returned-by-pairing-config>",
  "water_config_id": "tnk1:tank_1=200;sump_1=150",
  "water_tank_config": {
    "version": 1,
    "vessels": [
      { "id": "tank_1", "kind": "tank", "name": "Roof tank", "height_cm": 200 },
      { "id": "sump_1", "kind": "sump", "name": "Ground sump", "height_cm": 150 }
    ]
  }
}
```

The example host/port are not fixed firmware defaults. Use all broker connection values supplied by setup. Never publish or log Wi-Fi/MQTT passwords in telemetry.

For existing setup handlers the app also sends synchronized aliases: `deviceId`, `ssid`, `password`, `mqttHost`, `mqttPort`, `mqttUsername`, `mqttPassword`, `mqtt_user` and `mqtt_pass`. `water_tank_config` is the canonical new field. The app tries older setup URLs only after an explicit HTTP 404/405, not after a lost reply.

Validate the complete configuration before saving it. Reject unsupported sensor counts or missing sensor mappings with a non-success HTTP response; do not silently ignore extra tanks. On acceptance, save Wi-Fi, broker and vessel configuration, then return:

```json
{ "success": true }
```

After joining home Wi-Fi, connect to the supplied broker with the exact `device_id`. This ID can differ from the hotspot SSID. The app checks for a fresh device report after registration; an HTTP setup acknowledgement alone is not proof the device is online.

The app sends the same configuration to its server as `waterTankConfig` in `POST /devices/provision`, alongside its home ID, model code `TNK`, device ID, MAC4 and Wi-Fi SSID. Broker credentials go to the hardware setup request, not into that registration body. Once setup is sent, a Wi-Fi-only retry keeps the tank configuration frozen. Change heights later in Manage device after reconnecting.

Store `water_config_id` with the vessel configuration and echo it in every level report. It is an opaque calibration identity, not a credential. The app/server derive it from the vessel IDs/heights; firmware can simply save and return the supplied string. A report with an old or missing ID cannot update levels for the new configuration. Names alone do not change calibration identity.

### Tank without a sump

Send only the tank entry:

```json
{
  "version": 1,
  "vessels": [
    { "id": "tank_1", "kind": "tank", "name": "Roof tank", "height_cm": 200 }
  ]
}
```

### Five tanks and one sump

This is a valid `water_tank_config` object:

```json
{
  "version": 1,
  "vessels": [
    { "id": "tank_1", "kind": "tank", "name": "Roof east", "height_cm": 200 },
    { "id": "tank_2", "kind": "tank", "name": "Roof west", "height_cm": 180 },
    { "id": "tank_3", "kind": "tank", "name": "Kitchen tank", "height_cm": 150 },
    { "id": "tank_4", "kind": "tank", "name": "Garden tank", "height_cm": 175 },
    { "id": "tank_5", "kind": "tank", "name": "Utility tank", "height_cm": 220 },
    { "id": "sump_1", "kind": "sump", "name": "Ground sump", "height_cm": 160 }
  ]
}
```

## 2. MQTT topics

Replace `{deviceId}` with the exact ID received during setup.

| Direction | Topic | QoS | Retain | Purpose |
| --- | --- | --- | --- | --- |
| Hardware → server → app | `nt/v1/{deviceId}/stat/telemetry` | 0 | false | Exact tank/sump percentages |
| Hardware → server → app | `devices/{deviceId}/heartbeat` | 0 | false | Connectivity and RSSI |
| Server → hardware | `devices/{deviceId}/config` | 1 | false | Replace saved vessel configuration |
| Server → hardware | `devices/{deviceId}/get` | 1 | false | Request a new level sample |

Publish heartbeat and level telemetry at least every **5 seconds** while connected. Repeat current measurements even when the percentage is unchanged. The app considers connectivity/individual level freshness stale after 12 seconds without the corresponding report. A heartbeat does not refresh a tank's measurement time.

## 3. Hardware → app level JSON

Publish to `nt/v1/ntab-AB12-TNK/stat/telemetry`:

```json
{
  "online": true,
  "rssi": -58,
  "measured_at": "2026-12-14T10:00:00.000Z",
  "msgId": "boot-a1:42",
  "water_config_id": "tnk1:tank_1=200;sump_1=150",
  "water_levels": {
    "tank_1": 35,
    "sump_1": 78
  }
}
```

Use the current UTC measurement timestamp, not the sample date shown above or device uptime. Every new measurement needs a new `msgId` (up to 128 letters, numbers, `_`, `.`, `:`, `-`). The server ignores retained/replayed messages and explicitly old/future timestamps. Timestamp-free legacy reports use receipt time, which cannot establish the measurement's true age.

Values must be JSON numbers in the inclusive range 0–100. Do not send `"35"`, `"35%"`, distances or litres as `water_levels`. Only configured vessel IDs are accepted. Firmware computes the percentage from the matching height and its sensor calibration. For a calibrated top-mounted distance sensor whose empty distance is `height_cm` and full distance is zero:

```text
level_percent = clamp(100 * (height_cm - measured_distance_cm) / height_cm, 0, 100)
```

Apply sensor mounting/dead-zone offsets in firmware before that calculation. Height alone does not identify a physical sensor pin.

Partial reports are supported: sending only `tank_1` preserves the last known sump reading and its original timestamp. To report a sensor failure explicitly:

```json
{
  "online": true,
  "measured_at": "2026-12-14T10:00:05.000Z",
  "msgId": "boot-a1:43",
  "water_config_id": "tnk1:tank_1=200;sump_1=150",
  "water_levels": { "tank_1": null }
}
```

`null` shows **No reading**. Zero is a real empty-tank reading. Missing/invalid values never become a fabricated zero. Offline/stale readings are labelled last known and stop the decorative waves; reduced-motion and kiosk settings also stop waves.

Heartbeat example, published to `devices/ntab-AB12-TNK/heartbeat`:

```json
{ "online": true, "rssi": -58, "uptime_sec": 120 }
```

The server stores levels and their individual report timestamps and forwards them over the authenticated app WebSocket. The mobile app does not connect directly to the MQTT broker.

## 4. Commands after setup

### Replace height/container configuration

The owner uses **Manage device → Tanks and sumps → Save tank configuration**. The server publishes to `devices/{deviceId}/config`:

```json
{
  "request_id": "94cbaad7-4930-4fd2-b233-d5629913c5c1",
  "water_config_id": "tnk1:tank_1=210;sump_1=150",
  "water_tank_config": {
    "version": 1,
    "vessels": [
      { "id": "tank_1", "kind": "tank", "name": "Roof tank", "height_cm": 210 },
      { "id": "sump_1", "kind": "sump", "name": "Ground sump", "height_cm": 150 }
    ]
  }
}
```

Firmware must validate, save and replace the complete configuration and its `water_config_id`, then take new readings. Omitted vessels are removed. Handle repeated `request_id` values idempotently. Do not interpret this message as a pump command. Changing heights or vessel IDs clears old app readings until new hardware measurements with the matching configuration ID arrive. Renaming a vessel preserves its readings.

### Request fresh readings

**Refresh water levels** publishes to `devices/{deviceId}/get`:

```json
{
  "request_id": "7136c410-56e5-44dc-9c4e-0a245d408c83",
  "request": "water_levels"
}
```

Firmware samples its configured sensors and responds on the telemetry topic above with current `water_levels`, a new timestamp and a new `msgId`. MQTT publish acceptance does not change the displayed reading or confirm a physical measurement.

### Authenticated app API

Paths below are relative to the configured app API base (production: `https://neurolinx.in/neuro-series/api`). Use the user's existing Bearer token, never broker credentials.

| Request | Body | Access |
| --- | --- | --- |
| `GET /devices/{id}/water-tank-config` | none | User with access to this device |
| `POST /devices/{id}/water-tank-config` | `{ "config": { "version": 1, "vessels": [...] } }` | Home owner |
| `POST /devices/{id}/water-levels/request` | `{}` | User with access to this device |

`{id}` may be the registered UUID or hardware device ID. Command responses report `delivery: "broker_accepted"` and `hardwareConfirmed: false`; they do not assert that firmware applied the settings. Devices must be online for configuration/read requests. Requests are not automatically retried after an uncertain delivery.

## Firmware acceptance checks

1. Provision one tank with no sump; verify no sump card or sump report is required.
2. Provision a tank and sump; report 0%, 15%, 35%, 78% and 100% and verify exact fill levels.
3. Provision five tanks and at least one sump; verify stable sensor IDs and individual heights.
4. Reject unsupported sensor counts before acknowledging setup; never silently ignore vessels.
5. Exercise missing sensors (`null`), partial reports, duplicate message IDs, stale timestamps, Wi-Fi loss and reconnection.
6. Change a height, reboot the controller and verify persisted configuration and fresh recalculated readings.

App/server tests use fictional devices and fake MQTT publishers. They do not verify physical sensor wiring, firmware persistence or an OTA update.
