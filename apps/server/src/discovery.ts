// LAN discovery of Tuya devices via their UDP beacons.
//
//   - UDP 6666: plaintext JSON (protocol < 3.3)
//   - UDP 6667: AES-128-ECB JSON in a 0x000055aa frame (protocol 3.3 / 3.4), or
//               AES-128-GCM in a 0x00006699 frame (protocol 3.5)
//
// Both ciphers use a well-known key shared by every Tuya device, not the
// per-device local key, so discovery yields id, ip and version but never the key.

import crypto from 'node:crypto';
import dgram from 'node:dgram';
import type { DiscoveredDevice } from '@luminaire/core';

export const DISCOVERY_PORTS = [6666, 6667];
export const UDP_KEY = crypto.createHash('md5').update('yGAdlopoPVldABfn').digest();

const PREFIX_55AA = 0x000055aa;
const PREFIX_6699 = 0x00006699;

function extractJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end < start) return null;
  try {
    const value: unknown = JSON.parse(text.slice(start, end + 1));
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function decryptEcb(buf: Buffer): Record<string, unknown> | null {
  if (buf.length === 0 || buf.length % 16 !== 0) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-128-ecb', UDP_KEY, null);
    return extractJson(Buffer.concat([decipher.update(buf), decipher.final()]).toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Protocol 3.5 frame:
 *   prefix(4) | unknown(2) seq(4) cmd(4) len(4) | nonce(12) ciphertext tag(16) | suffix(4)
 * `len` covers nonce + ciphertext + tag; the 14 header bytes after the prefix
 * are the GCM additional authenticated data.
 */
function decode6699(buf: Buffer): Record<string, unknown> | null {
  const HEADER = 18;
  const NONCE = 12;
  const TAG = 16;
  try {
    const end = HEADER + buf.readUInt32BE(14);
    if (end > buf.length || end - TAG <= HEADER + NONCE) return null;
    const decipher = crypto.createDecipheriv('aes-128-gcm', UDP_KEY, buf.subarray(HEADER, HEADER + NONCE));
    decipher.setAuthTag(buf.subarray(end - TAG, end));
    decipher.setAAD(buf.subarray(4, HEADER));
    const plain = Buffer.concat([decipher.update(buf.subarray(HEADER + NONCE, end - TAG)), decipher.final()]);
    return extractJson(plain.toString('utf8'));
  } catch {
    return null;
  }
}

/** Decode one beacon datagram into its JSON payload, or null if it is not one. */
export function decodeBeacon(buf: Buffer): Record<string, unknown> | null {
  if (buf.length > 18 && buf.readUInt32BE(0) === PREFIX_6699) return decode6699(buf);

  const plain = extractJson(buf.toString('utf8'));
  if (plain) return plain;

  if (buf.length >= 28 && buf.readUInt32BE(0) === PREFIX_55AA) {
    // prefix(4) seq(4) cmd(4) len(4) [retcode(4)] payload crc(4) suffix(4)
    return decryptEcb(buf.subarray(20, buf.length - 8)) ?? decryptEcb(buf.subarray(16, buf.length - 8));
  }
  return decryptEcb(buf);
}

/** Pick the fields we care about out of a beacon payload. */
export function toDiscovered(beacon: Record<string, unknown> | null, sourceIp?: string): DiscoveredDevice | null {
  if (!beacon) return null;
  const id = beacon.gwId ?? beacon.devId ?? beacon.id;
  if (typeof id !== 'string' || !id) return null;
  return {
    id,
    ip: typeof beacon.ip === 'string' && beacon.ip ? beacon.ip : (sourceIp ?? null),
    version: beacon.version ? String(beacon.version) : null,
    productKey: typeof beacon.productKey === 'string' ? beacon.productKey : null,
  };
}

export interface DiscoverOptions {
  durationMs?: number;
  /** Called for every datagram, decoded or not (the CLI's verbose mode). */
  onPacket?: (info: { port: number; from: string; bytes: number; device: DiscoveredDevice | null; head: string }) => void;
  /** Called when a port cannot be bound. */
  onPortError?: (port: number, error: Error) => void;
}

/** Listen for beacons and resolve with the devices heard, deduplicated by id. */
export function discover({ durationMs = 6000, onPacket, onPortError }: DiscoverOptions = {}): Promise<DiscoveredDevice[]> {
  return new Promise((resolve) => {
    const found = new Map<string, DiscoveredDevice>();
    const sockets = DISCOVERY_PORTS.map((port) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('message', (message, remote) => {
        const device = toDiscovered(decodeBeacon(message), remote.address);
        onPacket?.({ port, from: remote.address, bytes: message.length, device, head: message.subarray(0, 8).toString('hex') });
        if (!device) return;
        const previous = found.get(device.id);
        // Beacons vary in completeness; keep the best value seen for each field.
        found.set(device.id, {
          id: device.id,
          ip: device.ip ?? previous?.ip ?? null,
          version: device.version ?? previous?.version ?? null,
          productKey: device.productKey ?? previous?.productKey ?? null,
        });
      });
      // A busy port is not fatal: the other one may still hear the device.
      socket.on('error', (error) => onPortError?.(port, error));
      socket.bind(port);
      return socket;
    });

    setTimeout(() => {
      for (const socket of sockets) {
        try {
          socket.close();
        } catch {
          // Never bound.
        }
      }
      resolve([...found.values()].sort((a, b) => a.id.localeCompare(b.id)));
    }, durationMs);
  });
}
