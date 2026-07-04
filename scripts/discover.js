#!/usr/bin/env node
/**
 * discover.js — passive LAN discovery for Tuya devices.
 *
 * Tuya devices periodically broadcast a small UDP "beacon" so apps can find
 * them on the local network. This script listens for those beacons and prints
 * the device id, ip and protocol version of everything it hears.
 *
 * Two broadcast ports are used in the wild (see codetheweb/tuyapi):
 *   - 6666: older, PLAINTEXT JSON payload.
 *   - 6667: newer, payload AES-128-ECB encrypted with a well-known UDP key.
 *
 * IMPORTANT: discovery gives you the device id, ip and version — but NOT the
 * per-device local `key`. The key is a cloud secret and must be extracted via
 * the Tuya IoT portal (`npm run setup` walks you through it).
 *
 * Run standalone:  npm run discover   (or: node scripts/discover.js)
 */

import dgram from "node:dgram";
import crypto from "node:crypto";

const PORTS = [6666, 6667];
const LISTEN_MS = 10_000;
// -v / --verbose logs every UDP packet received (great for debugging silence
// vs. "heard but couldn't decode" vs. wrong-subnet situations).
const VERBOSE = process.argv.includes("-v") || process.argv.includes("--verbose");

let packetCount = 0;
const log = (...a) => console.log(...a);
const vlog = (...a) => VERBOSE && console.log(...a);

// Well-known key Tuya uses to encrypt 6667 UDP broadcasts: md5 of a fixed string.
const UDP_KEY = crypto
  .createHash("md5")
  .update("yGAdlopoPVldABfn", "utf8")
  .digest();

/** Try to parse the first {...} JSON object found in a string. */
function tryJSON(str) {
  const start = str.indexOf("{");
  const end = str.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return null;
  try {
    return JSON.parse(str.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Extract the JSON beacon from a raw UDP packet.
 * Tuya frames look like: prefix(4) seq(4) cmd(4) len(4) [retcode(4)] data crc(4) suffix(4).
 * Rather than depend on exact framing across firmware versions, we try a few
 * candidate slices, each as plaintext and as AES-128-ECB ciphertext.
 */
function decodeBeacon(buf) {
  // Protocol 3.5 frame: prefix 0x00006699 + AES-128-GCM payload. This is what
  // modern (2023+) Tuya bulbs broadcast, so try it first.
  if (buf.length > 18 && buf.readUInt32BE(0) === 0x00006699) {
    const gcm = decode6699(buf);
    if (gcm) return gcm;
  }

  // Protocol 3.1–3.4 frame: prefix 0x000055aa + plaintext (6666) or AES-128-ECB
  // (6667) payload. Try a few candidate slices as plaintext and as ciphertext.
  const candidates = [];
  if (buf.length > 24) {
    candidates.push(buf.subarray(16, buf.length - 8)); // no return code
    candidates.push(buf.subarray(20, buf.length - 8)); // with return code
  }
  candidates.push(buf); // last resort: whole packet

  for (const data of candidates) {
    const plain = tryJSON(data.toString("utf8"));
    if (plain) return plain;

    try {
      const decipher = crypto.createDecipheriv("aes-128-ecb", UDP_KEY, null);
      const dec = Buffer.concat([decipher.update(data), decipher.final()]);
      const j = tryJSON(dec.toString("utf8"));
      if (j) return j;
    } catch {
      // not this slice / not encrypted with the well-known key — keep trying
    }
  }
  return null;
}

/**
 * Decode a Tuya protocol-3.5 "6699" frame (AES-128-GCM, well-known UDP key).
 * Layout: prefix(4)=0x00006699 | unknown(2) seq(4) cmd(4) len(4) | nonce(12)
 *         ciphertext(len-28) tag(16) | suffix(4)=0x00009966.
 * The 14 header bytes between prefix and nonce are the GCM AAD.
 */
function decode6699(buf) {
  try {
    const HEADER = 18; // prefix(4) + unknown(2) + seq(4) + cmd(4) + len(4)
    const payloadLen = buf.readUInt32BE(14);
    const aad = buf.subarray(4, 18);
    const nonce = buf.subarray(HEADER, HEADER + 12);
    const cipherEnd = HEADER + payloadLen; // includes the 16-byte tag
    if (cipherEnd - 16 <= HEADER + 12 || cipherEnd > buf.length) return null;
    const ciphertext = buf.subarray(HEADER + 12, cipherEnd - 16);
    const tag = buf.subarray(cipherEnd - 16, cipherEnd);
    const decipher = crypto.createDecipheriv("aes-128-gcm", UDP_KEY, nonce);
    decipher.setAuthTag(tag);
    decipher.setAAD(aad);
    const dec = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return tryJSON(dec.toString("utf8"));
  } catch {
    return null;
  }
}

/** Bind one UDP socket to a broadcast port and feed beacons to onDevice. */
function listen(port, onDevice) {
  return new Promise((resolve) => {
    const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });

    sock.on("message", (msg, rinfo) => {
      packetCount++;
      const beacon = decodeBeacon(msg);
      vlog(
        `  [udp:${port}] ${rinfo.address}:${rinfo.port} ${msg.length}B ` +
          (beacon
            ? `decoded -> ${beacon.gwId || beacon.devId || beacon.id || "(no id)"}`
            : `UNDECODED (first bytes: ${msg.subarray(0, 8).toString("hex")})`),
      );
      if (!beacon) return;
      const id = beacon.gwId || beacon.devId || beacon.id;
      if (!id) return;
      onDevice({
        id,
        ip: beacon.ip || rinfo.address,
        version: beacon.version || "",
        productKey: beacon.productKey || "",
      });
    });

    sock.on("error", (err) => {
      console.warn(`  (port ${port}: ${err.message})`);
      try {
        sock.close();
      } catch {}
      resolve();
    });

    sock.bind(port, () => {
      try {
        sock.setBroadcast(true);
      } catch {}
      vlog(`  bound UDP :${port}`);
      resolve(sock);
    });
  });
}

function printTable(devices) {
  if (devices.length === 0) {
    if (packetCount > 0) {
      console.log(
        `\nHeard ${packetCount} UDP packet(s) but decoded no Tuya beacon.`,
      );
      console.log(
        "Re-run with -v to see the raw packets. If they're on 6667 and stay",
      );
      console.log(
        "UNDECODED, the firmware may frame beacons differently than expected.",
      );
    } else {
      console.log("\nNo Tuya devices heard on the LAN (0 packets received).");
      console.log(
        "Tips: be on the SAME subnet/Wi-Fi as the bulbs (not a guest/IoT VLAN),",
      );
      console.log(
        "power-cycle a bulb so it re-broadcasts, allow node to accept incoming",
      );
      console.log(
        "connections in macOS firewall, and disable AP/client isolation on the router.",
      );
    }
    return;
  }

  const rows = devices.map((d) => ({
    id: d.id,
    ip: d.ip || "?",
    version: d.version || "?",
    productKey: d.productKey || "",
  }));

  const cols = ["id", "ip", "version", "productKey"];
  const widths = {};
  for (const c of cols) {
    widths[c] = Math.max(c.length, ...rows.map((r) => String(r[c]).length));
  }
  const line = (r) =>
    cols.map((c) => String(r[c]).padEnd(widths[c])).join("  ");

  console.log(`\nFound ${devices.length} device(s):\n`);
  console.log(line(Object.fromEntries(cols.map((c) => [c, c.toUpperCase()]))));
  console.log(cols.map((c) => "-".repeat(widths[c])).join("  "));
  for (const r of rows) console.log(line(r));
  console.log(
    "\nNext: run `npm run setup` and paste each id + ip. You still need each",
  );
  console.log(
    "device's local KEY (a cloud secret) — setup explains how to get it.",
  );
}

async function main() {
  const found = new Map(); // id -> device

  console.log(
    `Listening for Tuya broadcasts on UDP ${PORTS.join(", ")} for ${LISTEN_MS / 1000}s...`,
  );

  const sockets = (
    await Promise.all(
      PORTS.map((port) =>
        listen(port, (dev) => {
          const prev = found.get(dev.id);
          // Keep the most complete record we have seen for this id.
          found.set(dev.id, {
            ...prev,
            ...dev,
            version: dev.version || prev?.version || "",
            productKey: dev.productKey || prev?.productKey || "",
          });
        }),
      ),
    )
  ).filter(Boolean);

  await new Promise((r) => setTimeout(r, LISTEN_MS));

  for (const sock of sockets) {
    try {
      sock.close();
    } catch {}
  }

  printTable([...found.values()].sort((a, b) => a.id.localeCompare(b.id)));
  process.exit(0);
}

main().catch((err) => {
  console.error("discover failed:", err);
  process.exit(1);
});
