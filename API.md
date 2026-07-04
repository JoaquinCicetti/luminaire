# tuya-light — HTTP API contract

Backend: Express, base URL `http://localhost:3000`. All request/response bodies are JSON.
Static frontend is served from `/` (files in `public/`).

Device config is persisted server-side in `config/devices.json`.
Groups are persisted server-side in `config/groups.json`.
Scenes are stored **client-side** in `localStorage` (key: `tuya-light.scenes`).

## Device object

```json
{
  "id": "bf1234567890abcdef",
  "name": "Living Room Bulb",
  "ip": "192.168.1.42",
  "key": "abcdef0123456789",
  "version": "3.3",
  "type": "rgb",
  "online": true,
  "state": {
    "on": true,
    "mode": "colour",
    "brightness": 80,
    "temperature": 50,
    "color": { "h": 210, "s": 90, "v": 80 }
  }
}
```

- `type`: `"rgb"` (colour + white) or `"white"` (dimmable/CCT only).
- `brightness`, `temperature`, `s`, `v`: normalized **0–100**. `h`: **0–360**.
- `state` may be `null` / fields `null` when the device is offline or hasn't been polled.
- The `key` (local key) is secret; the frontend shows it masked but sends it back on edit.

## Endpoints

### Devices
- `GET /api/devices` → `{ "devices": [Device, ...] }` (cached state; does not force a poll)
- `POST /api/devices` — add or update. Body: `{ id, name, ip, key, version, type }` → `{ "device": Device }`
- `DELETE /api/devices/:id` → `{ "ok": true }`
- `GET /api/devices/:id/state` — force a live refresh → `{ "device": Device }`

### Control (all return `{ "device": Device }` with refreshed state)
- `POST /api/devices/:id/power` — Body: `{ "on": true|false }`. Omit `on` to toggle.
- `POST /api/devices/:id/brightness` — Body: `{ "brightness": 0-100 }`
- `POST /api/devices/:id/temperature` — Body: `{ "temperature": 0-100 }`
- `POST /api/devices/:id/color` — Body: `{ "h": 0-360, "s": 0-100, "v": 0-100 }`
- `POST /api/devices/:id/raw` — Body: `{ "dps": { "20": true, "22": 500 } }` (escape hatch)

### Discovery
- `GET /api/discover` — passive UDP scan (~6s). → `{ "found": [ { "id", "ip", "version", "productKey" } ] }`
  Frontend matches `found[].id` against configured devices to fill in / update IPs.

### Groups (a group = named set of device IDs; commands fan out to all)
- `GET /api/groups` → `{ "groups": [ { "id", "name", "deviceIds": [] } ] }`
- `POST /api/groups` — add/update. Body: `{ id?, name, deviceIds: [] }` → `{ "group": Group }`
- `DELETE /api/groups/:id` → `{ "ok": true }`
- `POST /api/groups/:id/command` — Body: `{ "action": "power"|"brightness"|"temperature"|"color", "payload": { ... } }`
  `payload` matches the corresponding device control body. → `{ "results": [ { "id", "ok", "error"? } ] }`

## Errors
Non-2xx responses: `{ "error": "message" }`. Device-offline control attempts return `503`.
