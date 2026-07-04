// LAN discovery of Tuya devices via their UDP broadcasts.
//
// Tuya bulbs announce themselves on:
//   - UDP 6666  — plaintext JSON (older / protocol < 3.3)
//   - UDP 6667  — AES-128-ECB encrypted JSON, using a well-known broadcast key
//                 (NOT the device local key) shared by all Tuya devices.
//
// We bind both ports, decode whatever arrives, and return deduped devices.
// Note: discovery yields id + ip + version, but NOT the local key — that still
// has to be extracted from the Tuya cloud (see README / scripts/setup.js).

import dgram from 'node:dgram';
import crypto from 'node:crypto';

// The fixed broadcast key = md5("yGAdlopoPVldABfn").
const UDP_KEY = crypto.createHash('md5').update('yGAdlopoPVldABfn').digest();

function extractJson(str) {
  const start = str.indexOf('{');
  const end = str.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return null;
  try {
    return JSON.parse(str.slice(start, end + 1));
  } catch {
    return null;
  }
}

// Data frames may carry a 15-byte version header ("3.3" + 12 bytes) before the
// ciphertext. Strip it if present so decryption lines up.
function stripVersionHeader(buf) {
  const v = buf.slice(0, 3).toString('latin1');
  if (['3.1', '3.2', '3.3', '3.4', '3.5'].includes(v)) return buf.slice(15);
  return buf;
}

function tryDecrypt(buf) {
  for (const candidate of [buf, stripVersionHeader(buf)]) {
    for (const autoPad of [true, false]) {
      try {
        const d = crypto.createDecipheriv('aes-128-ecb', UDP_KEY, null);
        d.setAutoPadding(autoPad);
        let out = Buffer.concat([d.update(candidate), d.final()]);
        if (!autoPad) {
          const pad = out[out.length - 1];
          if (pad > 0 && pad <= 16) out = out.slice(0, out.length - pad);
        }
        const json = extractJson(out.toString('utf8'));
        if (json) return json;
      } catch {
        /* try next combination */
      }
    }
  }
  return null;
}

// Protocol 3.5 "6699" frame: AES-128-GCM with the well-known UDP key.
// Layout: prefix(4)=0x00006699 | unknown(2) seq(4) cmd(4) len(4) | nonce(12)
//         ciphertext(len-28) tag(16) | suffix(4). The 14 header bytes between
//         prefix and nonce are the GCM additional authenticated data (AAD).
function decode6699(buf) {
  try {
    const HEADER = 18;
    const payloadLen = buf.readUInt32BE(14);
    const aad = buf.subarray(4, 18);
    const nonce = buf.subarray(HEADER, HEADER + 12);
    const cipherEnd = HEADER + payloadLen;
    if (cipherEnd - 16 <= HEADER + 12 || cipherEnd > buf.length) return null;
    const ciphertext = buf.subarray(HEADER + 12, cipherEnd - 16);
    const tag = buf.subarray(cipherEnd - 16, cipherEnd);
    const d = crypto.createDecipheriv('aes-128-gcm', UDP_KEY, nonce);
    d.setAuthTag(tag);
    d.setAAD(aad);
    const dec = Buffer.concat([d.update(ciphertext), d.final()]);
    return extractJson(dec.toString('utf8'));
  } catch {
    return null;
  }
}

function parsePacket(data) {
  // Protocol 3.5 (modern bulbs): 0x00006699 prefix, AES-GCM. Try first.
  if (data.length > 18 && data.readUInt32BE(0) === 0x00006699) {
    const gcm = decode6699(data);
    if (gcm) return gcm;
  }

  // Fast path: already plaintext JSON somewhere in the datagram (port 6666).
  const plain = extractJson(data.toString('utf8'));
  if (plain) return plain;

  // Protocol 3.1–3.4: 0x000055aa frame, AES-128-ECB payload (port 6667).
  if (data.length >= 24 && data.readUInt32BE(0) === 0x000055aa) {
    const len = data.readUInt32BE(12);
    const payload = data.slice(20, 20 + Math.max(0, len - 8)); // drop crc(4)+suffix(4)
    return tryDecrypt(payload);
  }
  return tryDecrypt(data);
}

function normalize(raw) {
  if (!raw) return null;
  const id = raw.gwId || raw.devId || raw.id;
  if (!id) return null;
  return {
    id,
    ip: raw.ip || null,
    version: raw.version ? String(raw.version) : null,
    productKey: raw.productKey || null,
  };
}

/**
 * Listen for ~durationMs and resolve with a deduped array of discovered devices.
 */
export function discover(durationMs = 6000) {
  return new Promise((resolve) => {
    const found = new Map();
    const sockets = [];

    const bind = (port) => {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('message', (msg) => {
        const dev = normalize(parsePacket(msg));
        if (dev) found.set(dev.id, { ...found.get(dev.id), ...dev });
      });
      sock.on('error', () => { /* port busy / no perms — ignore, other port may still work */ });
      try {
        sock.bind(port);
        sockets.push(sock);
      } catch {
        /* ignore */
      }
    };

    bind(6666);
    bind(6667);

    setTimeout(() => {
      for (const s of sockets) { try { s.close(); } catch { /* ignore */ } }
      resolve([...found.values()]);
    }, durationMs);
  });
}
