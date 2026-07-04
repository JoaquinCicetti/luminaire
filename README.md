# tuya-light

Control your Tuya smart lights on the **local network** — no cloud round-trip, no
vendor app — from a small Node backend and a web dashboard. Turn lights on/off,
set brightness and colour temperature, pick colours, group lights, and save
scenes, all over your LAN.

- **Backend:** Node + Express (`server.js`), talking to bulbs via
  [`tuyapi`](https://github.com/codetheweb/tuyapi).
- **Frontend:** static dashboard served from `public/` at
  <http://localhost:3000>.
- **Config:** devices in `config/devices.json`, groups in `config/groups.json`.

See [`API.md`](./API.md) for the full HTTP contract.

---

## The catch: you need each device's local key

Tuya bulbs speak an encrypted local protocol. To talk to one you need **three**
things:

| Value | How you get it |
| ----- | -------------- |
| device **id** | LAN discovery (`npm run discover`) or the Tuya cloud |
| device **ip** | LAN discovery, or your router |
| **local key** | **Tuya IoT cloud only** — see below |

The **local key** is a per-device secret. It is **not** broadcast on the
network, so discovery alone can never give it to you. You extract it once from
the Tuya IoT Platform.

### Extracting local keys (step by step)

1. **Create a Tuya IoT Platform account** (free) at
   <https://iot.tuya.com>. This is the *developer* portal, separate from the
   Smart Life / Tuya Smart phone app.
2. **Create a Cloud project:** *Cloud → Development → Create Cloud Project*.
   - Give it any name.
   - Pick the **data-center region that matches your phone app** (e.g. Western
     Europe, US, China, India). Getting this wrong is the #1 cause of "no
     devices found" later.
   - Enable the **IoT Core** and **Authorization** APIs when prompted.
3. **Link your app account:** open the project → *Devices → Link Tuya App
   Account → Add App Account*, then in the **Smart Life / Tuya Smart** app tap
   *Me → the scan icon* and scan the QR code. Every device already paired in the
   app now shows up under the cloud project.
4. **Run the wizard** to dump every device's id + local key:

   ```bash
   npx @tuyapi/cli wizard
   ```

   It asks for your project's **Access ID / Access Secret** (*Cloud project →
   Overview → Authorization Key*) and your app account's **region**, then prints
   each device with its `id`, `name`, `ip`, `version`, and **`key`** — that
   `key` is the local key.

   > The package is **`@tuyapi/cli`** (binary `tuya-cli`). You can also install
   > it globally: `npm i -g @tuyapi/cli` then run `tuya-cli wizard`.

5. Feed those values into `npm run setup` (below), or paste them straight into
   `config/devices.json`.

> **Keys rotate.** If you remove and re-pair a device in the phone app, its
> local key **changes**. Re-run the wizard and update your config.

---

## Quick start

```bash
# 1. install deps
npm install

# 2. find devices broadcasting on your LAN (ids + ips, but not keys)
npm run discover

# 3. interactive setup: walkthrough + enter/merge devices into config
npm run setup

# 4. run it
npm start
# then open http://localhost:3000
```

`npm run dev` runs the server with `--watch` for auto-restart during
development.

### Configuring by hand

Copy the examples and fill in real values:

```bash
cp config/devices.example.json config/devices.json
cp config/groups.example.json  config/groups.json   # optional
```

A device entry looks like:

```json
{
  "id": "bf1234567890abcdef",
  "name": "Living Room Bulb",
  "ip": "192.168.1.42",
  "key": "0123456789abcdef",
  "version": "3.3",
  "type": "rgb"
}
```

- `type`: `"rgb"` (colour + white) or `"white"` (dimmable / CCT only).
- `version`: the local protocol version (see below).
- `config/devices.json` and `config/groups.json` are git-ignored so your keys
  never get committed — only the `*.example.json` templates are tracked.

---

## Features

- **Dashboard** — every configured light in one place: power, brightness,
  colour temperature, colour picker, and live on/offline state.
- **Discovery** — passive UDP scan (`npm run discover`, and *Discover* in the
  UI via `GET /api/discover`) to find device ids + ips on the LAN and fill in /
  update addresses.
- **Groups** — a named set of devices; a single command (power, brightness,
  temperature, colour) fans out to all of them.
- **Scenes** — save the current look of your lights and re-apply it later.
  Scenes are stored client-side in the browser's `localStorage`.

---

## Protocol versions (3.1 – 3.5)

Tuya's local protocol has several versions and **each device speaks exactly
one** — you must set the right `version` in config or you'll get decrypt errors.

- **3.1** — oldest; some early bulbs.
- **3.2 / 3.3** — the most common for Wi-Fi bulbs sold in the last several
  years. `3.3` is a good default guess.
- **3.4 / 3.5** — newer firmware; uses a slightly different framing/handshake.

**How to tell which:** the `tuya-cli wizard` output and `npm run discover` both
report a `version` for each device — use that. If discovery doesn't show one,
start at `3.3`; if the device won't respond or throws decrypt errors, try `3.4`
then `3.5` (and `3.1`/`3.2` for older hardware).

---

## Troubleshooting

- **Decrypt errors / garbage responses / "data length" errors.** Almost always
  a **wrong local key** or the **wrong protocol `version`**. Re-check the key
  from the wizard (they rotate on re-pair), then try adjacent versions.
- **Device works, then goes silent from the app / from here.** Tuya bulbs
  generally accept **one local client connection at a time**. If the Smart Life
  app (or another instance of this server) is actively holding the connection,
  this app can't connect. Close the other client, or don't run two controllers
  against the same bulb at once.
- **"No devices found" in discovery.** Run on the **same subnet/Wi-Fi** as the
  bulbs (VLAN/guest-network isolation blocks the broadcasts), power-cycle a bulb
  so it re-broadcasts, and make sure a firewall isn't blocking UDP **6666/6667**.
- **Discovery finds the device but there's no key.** Expected — discovery can't
  reveal the key. Get it from the Tuya IoT portal / wizard (see above).
- **Wrong region when linking.** If the wizard shows *no* devices, the cloud
  project's data center doesn't match your app account's region. Recreate the
  project in the correct region (or add the region under *Link App Account*).
- **Key changed unexpectedly.** Re-pairing a device rotates its local key —
  re-run the wizard and update `config/devices.json`.

---

## License

MIT
