# HTTP API

Base URL `http://localhost:3000/api`. Bodies and responses are JSON. When `API_TOKEN`
is set, send `Authorization: Bearer <token>` (or `?token=` for the event stream).

Errors are `{ "error": "message", "code": "..." }` with these statuses:

| Status | Code                | Meaning                                                    |
| ------ | ------------------- | ---------------------------------------------------------- |
| 400    | `validation`        | The request body is malformed                              |
| 401    |                     | Missing or wrong token                                     |
| 403    |                     | Foreign `Origin` or unexpected `Host`                      |
| 404    | `not_found`         | Unknown device, room, scene, schedule or effect            |
| 409    | `no_key`, `bad_key` | The device has no usable local key                         |
| 422    | `unsupported`       | The device cannot do that (colour on a plug, for instance) |
| 503    | `offline`           | The device did not answer                                  |

## State

- `GET /snapshot` returns everything the dashboard shows: `devices`, `groups`, `scenes`,
  `presets`, `effects` (running), `effectCatalog`, `schedules`, `settings`, `sun`, `demo`.
- `GET /events` is a server-sent event stream. The first message is
  `{ "type": "snapshot", "snapshot": ... }`; after that, `{ "type": "device", "device": ... }`
  for each device change and a fresh snapshot whenever anything else changes.

A device looks like this. The local key is never included.

```json
{
  "id": "bf1234567890abcdef",
  "name": "Sofa lamp",
  "ip": "192.168.1.42",
  "version": "3.5",
  "type": "rgb",
  "hasKey": true,
  "online": true,
  "error": null,
  "effectId": null,
  "suggestedType": null,
  "state": { "kind": "light", "on": true, "mode": "colour", "brightness": 85, "temperature": 25, "color": { "h": 24, "s": 88, "v": 85 } }
}
```

Plug state: `{ "kind": "plug", "on", "outlets": [true, false], "countdown", "power", "voltage", "current" }`
with power in watts, voltage in volts, current in milliamps, and `null` where the plug has no meter.

Brightness, temperature, saturation and value are 0 to 100; hue is 0 to 360.
Temperature 0 is the warmest white.

## Control

`POST /command` with `{ "targets": [...], "command": {...} }` returns
`{ "results": [{ "id", "ok", "error"? }] }`, one entry per device.

Targets are device ids, `group:<id>`, `all`, `lights` or `plugs`.

| Command       | Fields                                                                  |
| ------------- | ----------------------------------------------------------------------- |
| `power`       | `on?` (omit to toggle), `outlet?` (1-based, plugs)                      |
| `brightness`  | `value`                                                                 |
| `temperature` | `value` (switches the light to white)                                   |
| `color`       | `h`, `s`, `v?` (switches the light to colour)                           |
| `look`        | `look: { on, brightness?, temperature?, color? }`, applied in one write |
| `countdown`   | `seconds` (0 cancels), `outlet?`. Plugs only                            |
| `raw`         | `dps: { "20": true }` for data points the profiles do not cover         |

```bash
curl -X POST localhost:3000/api/command -H 'Content-Type: application/json' \
  -d '{"targets":["group:grp-living"],"command":{"type":"brightness","value":40}}'
```

## Devices

- `POST /devices` adds or updates: `{ id, name?, ip?, key?, version?, type? }`. Omitted
  fields keep their stored value, so an empty `key` never erases one.
- `DELETE /devices/:id` also removes the device from rooms, scenes and schedules.
- `POST /devices/:id/refresh` forces a live read.
- `GET /discover` listens for about six seconds: `{ "found": [{ id, ip, version, productKey }] }`.

## Rooms, scenes, presets

- `POST /groups` `{ id?, name, deviceIds }`, `DELETE /groups/:id`
- `POST /scenes` `{ id?, name, entries: [{ deviceId, look }] }`
- `POST /scenes/capture` `{ name, targets? }` saves the current state of the targets
- `POST /scenes/:id/apply`, `DELETE /scenes/:id`
- `POST /presets/:id/apply` `{ targets }`

## Effects

- `POST /effects` `{ kind, targets, speed?, durationMin? }` with kind one of `colorloop`,
  `breathe`, `candle`, `aurora`, `party`, `sunrise`
- `DELETE /effects/:id`, `DELETE /effects` (all)

Sending any command to a light takes it out of its effect.

## Schedules

`POST /schedules` `{ id?, name, enabled?, trigger, days?, action }`, `DELETE /schedules/:id`

- `trigger`: `{ type: "time", time: "HH:MM" }`, `{ type: "sun", event: "sunrise" | "sunset", offsetMin }`
  or `{ type: "once", at: <epoch ms> }` (removed after it runs)
- `days`: weekdays, 0 is Sunday
- `action`: `{ type: "power", targets, on }`, `{ type: "scene", sceneId }`,
  `{ type: "preset", presetId, targets }`, `{ type: "effect", kind, targets, speed, durationMin? }`
  or `{ type: "stopEffects" }`

## Energy and settings

- `GET /energy` returns per-plug totals, the last 24 hours by hour, the last 7 days by day,
  and about 30 minutes of live draw.
- `PUT /settings` `{ latitude, longitude, tariff, currency }` (coordinates may be `null`).
