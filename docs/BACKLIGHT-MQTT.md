# Device-wide hex backlight configuration

Publish to `devices/{deviceId}/config`, with QoS 1 and `retain: false`:

```json
{
  "v": 1,
  "ts": "2026-12-15T05:13:23Z",
  "msgId": "cfg_001",
  "payload": {
    "backlight": {
      "brightness": 100,
      "color_on": "#FF5500",
      "color_off": "#002244"
    }
  }
}
```

The timestamp and ID above are examples. The backend generates a current UTC timestamp and a unique `msgId` for every actual command. Do not reuse a fixed timestamp or ID.

The previous flat form `{ "brightness": 100, "color_on": "#FF5500", "color_off": "#002244" }` did not match this firmware contract. The corrected publisher uses the envelope above for single-device, home/group and legacy display-config entry points.

All switches on one panel share these settings; no switch/channel field is sent. Individual controls send only the changed field inside `payload.backlight`. For example, brightness-only updates contain `"backlight": { "brightness": 0 }`. The backend preserves omitted saved values; partial updates require firmware to preserve omitted backlight fields. Sending all three settings includes all three fields. Brightness is an integer from 0 to 100, including zero; colors are six-digit hex strings with a leading `#`.

The MQTT broker's publish acknowledgement means the broker accepted the request. The saved preset is desired/server configuration and is not proof of the physical LED color or brightness.

Firmware identifies the acknowledgement topic as `devices/{deviceId}/config/ack` when a `msgId` is supplied. Its complete response JSON and positive/negative outcome fields have not yet been provided. This change does not infer acknowledgement semantics or mark hardware confirmed from the topic alone. Firmware ACK correlation requires the exact response contract; physical LED/persistence verification requires a supported device.

No real MQTT configuration command was issued during the local regression tests. The updated backend must be running before the app can use this publisher.
