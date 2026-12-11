# Luminaire

A local control desk for Tuya lights and smart plugs. A small Node server talks to
your devices directly over the LAN, and a web dashboard gives you faders, scenes,
animated effects, schedules and an energy view. No cloud is involved at runtime,
and nothing leaves your network.

**[Try the live demo](https://luminaire.joaquincicetti.com.ar)**: the same code on simulated devices, running in your browser.

![The Luminaire home page with lights and plugs](docs/screenshots/home.jpg)

## What it does

- **Lights**: power, brightness, white temperature and colour, per light or per room.
- **Plugs**: on/off, individual outlets on power strips, countdown timers, live watts, volts and amps.
- **Scenes**: nine built-in presets (Sunset, Movie night, Focus, Ocean and more) plus snapshots of your own setup.
- **Effects**: colour loop, breathe, candle, aurora, party, and a sunrise that fades up over minutes.
- **Schedules**: at a time of day, relative to sunrise or sunset, or as a one-off timer.
- **Energy**: consumption per hour and per day, live draw and estimated cost for metering plugs.
- **Live updates**: every open tab follows the devices over server-sent events.
- **Command palette**: press <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>K</kbd> and type.
- **Discovery**: finds devices on the network, including protocol 3.5 beacons.

| Scenes                                        | Energy                                        |
| --------------------------------------------- | --------------------------------------------- |
| ![Scene presets](docs/screenshots/scenes.jpg) | ![Energy charts](docs/screenshots/energy.jpg) |

## Try it without any hardware

```bash
git clone https://github.com/JoaquinCicetti/luminaire.git
cd luminaire
npm install
npm run build
npm run demo        # http://localhost:3000, nine simulated devices
```

The demo runs the real application code against a simulator that speaks the same
data points as Tuya hardware. `npm run build:demo` produces a static version of the
same thing in `apps/web/dist-demo` that runs entirely in the browser and can be
hosted anywhere.

## Use it with your own devices

You need Node 20 or newer, and a computer on the same network as the devices.

```bash
npm install
npm run build
npm run discover    # lists the id, address and protocol version of each device
npm run setup       # walks you through entering devices and their keys
npm start           # http://localhost:3000
```

You can also skip `setup` and use **Find devices** in the dashboard.

### The local key

Tuya devices encrypt their local protocol with a per-device **local key**. It is not
broadcast, so discovery can find a device but cannot control it. You fetch each key
once from Tuya's developer platform:

1. Create a free account at <https://iot.tuya.com> (this is separate from the phone app).
2. **Cloud → Development → Create Cloud Project.** Choose the data centre that matches
   your Smart Life / Tuya Smart account's region, and enable the **IoT Core** and
   **Authorization** APIs.
3. In the project, open **Devices → Link Tuya App Account** and scan the QR code with
   the phone app (**Me → scan icon**).
4. Run the wizard with the project's Access ID and Access Secret
   (**Overview → Authorization Key**):

   ```bash
   npx @tuyapi/cli wizard
   ```

   It prints every device with its `id` and `key`. The key is always 16 characters.

5. Enter the key in **Settings → Edit** for that device, or in `npm run setup`.

Removing a device from the phone app and pairing it again gives it a new key.

### Configuration

Devices are stored in `config/devices.json`; rooms, scenes, schedules and settings sit
next to it, and energy history goes to `data/`. Both directories are git-ignored
because the device file contains your keys. `config/*.example.json` show the format.

| Field     | Values                                                                           |
| --------- | -------------------------------------------------------------------------------- |
| `type`    | `rgb` (colour light), `white` (dimmable or tunable white), `plug`                |
| `version` | `3.1` to `3.5`. Discovery reports it. `3.3` is the usual guess for older devices |
| `ip`      | Leave empty to let the server find the device by its broadcasts                  |

Server options go in `.env` (see `.env.example`):

| Variable    | Default     | Purpose                                                     |
| ----------- | ----------- | ----------------------------------------------------------- |
| `PORT`      | `3000`      | Port to listen on                                           |
| `HOST`      | `127.0.0.1` | Set to `0.0.0.0` to reach the dashboard from other machines |
| `API_TOKEN` | none        | When set, the dashboard and API ask for it                  |
| `DEMO`      | none        | `1` runs on simulated devices                               |

By default the server only accepts connections from the computer it runs on. If you
open it to the network with `HOST=0.0.0.0`, set `API_TOKEN` too: anyone who can reach
the port can otherwise control your devices. Connections are plain HTTP, so treat the
token as protection against other people on your home network, not against someone
who can read its traffic.

## How it is built

```
packages/core   Platform-neutral logic: device profiles, the hub, scenes, effects,
                the scheduler, energy accounting and the simulator. No Node APIs.
apps/server     Express API and event stream, the tuyapi driver, UDP discovery,
                JSON file storage, and the discover/setup command-line tools.
apps/web        The React dashboard (Vite).
```

```
 browser ──HTTP + SSE──▶ apps/server ──▶ Luminaire (core) ──▶ Hub ──▶ TuyaDriver ──TCP 6668──▶ devices
                                                              └────▶ SimDriver  (demo)
 browser (static demo) ─────────────────▶ Luminaire (core) ──▶ Hub ──▶ SimDriver
```

A few decisions worth knowing about:

- **One core, two shells.** Everything the app can do is a method on the `Luminaire`
  class. The server exposes those methods over HTTP; the static demo calls them in the
  page. The simulator implements the same `DeviceDriver` interface as real hardware
  and speaks raw Tuya data points, so the demo exercises the real code paths.
- **Profiles are chosen by device type, not guessed.** Data point 20 is "power" on a
  bulb and "voltage" on a metering plug, so sniffing data points is unsafe. The live
  data is only used to warn when a device looks mislabelled.
- **The hub keeps connections open.** It polls in the background, reconnects with
  backoff, and queues commands per device so two writes never interleave.
- **Keys stay on the server.** The API reports `hasKey` and never returns a key.
- **The API rejects other websites.** Requests with a foreign `Origin` or an unexpected
  `Host` are refused, which blocks cross-site requests and DNS rebinding against
  `localhost`.

See [docs/API.md](docs/API.md) for the HTTP API.

## Development

```bash
npm run dev         # server with reload + Vite dev server on http://localhost:5173
npm run dev:demo    # the same, on simulated devices
npm test            # unit and API tests (Vitest)
npm run typecheck
npm run lint
npm run format
```

## Troubleshooting

- **A device stays offline.** The dashboard shows the reason under Settings. A wrong
  key or protocol version usually shows up as a timeout; check the key first (they
  change when a device is re-paired), then try the neighbouring versions.
- **A device drops out while the phone app is open.** Many Tuya devices accept only
  one local connection. Close the app, or any other local controller.
- **Discovery finds nothing.** The computer must be on the same subnet as the devices.
  Guest networks, IoT VLANs and "client isolation" on the router block the broadcasts,
  and a firewall must allow incoming UDP on ports 6666 and 6667.
- **A plug shows "no meter".** That model does not report power. It still switches.
- **A plug or light has the wrong controls.** Settings flags devices whose data looks
  like a different type and offers to change it.

## Limitations

- Tested against simulated devices and the protocol decoders' own test vectors. Real
  hardware varies; the `raw` command (see the API) is there for data points the
  profiles do not cover.
- Effects are driven from the server at a few updates per second, which suits ambience
  rather than music sync.
- There are no user accounts: one optional shared token.

## Licence

MIT
