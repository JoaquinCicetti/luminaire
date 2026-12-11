import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { UDP_KEY, decodeBeacon, toDiscovered } from '../src/discovery.js';

const beacon = { ip: '192.168.1.42', gwId: 'bf1234567890abcdef', active: 2, encrypt: true, productKey: 'keyabc', version: '3.3' };
const json = Buffer.from(JSON.stringify(beacon));

function frame55aa(payload: Buffer, returnCode = true): Buffer {
  const head = Buffer.alloc(16);
  head.writeUInt32BE(0x000055aa, 0);
  head.writeUInt32BE(0x13, 8);
  const code = returnCode ? Buffer.alloc(4) : Buffer.alloc(0);
  head.writeUInt32BE(code.length + payload.length + 8, 12);
  const tail = Buffer.alloc(8);
  tail.writeUInt32BE(0x0000aa55, 4);
  return Buffer.concat([head, code, payload, tail]);
}

function frame6699(payload: Buffer): Buffer {
  const nonce = crypto.randomBytes(12);
  const header = Buffer.alloc(18);
  header.writeUInt32BE(0x00006699, 0);
  header.writeUInt32BE(0x13, 10);
  header.writeUInt32BE(nonce.length + payload.length + 16, 14);
  const cipher = crypto.createCipheriv('aes-128-gcm', UDP_KEY, nonce);
  cipher.setAAD(header.subarray(4));
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(0x00009966, 0);
  return Buffer.concat([header, nonce, encrypted, cipher.getAuthTag(), tail]);
}

const ecb = (payload: Buffer): Buffer => {
  const cipher = crypto.createCipheriv('aes-128-ecb', UDP_KEY, null);
  return Buffer.concat([cipher.update(payload), cipher.final()]);
};

describe('decodeBeacon', () => {
  it('reads a plaintext beacon (port 6666)', () => {
    expect(decodeBeacon(frame55aa(json))).toEqual(beacon);
  });

  it('reads an AES-ECB beacon (protocol 3.3 / 3.4)', () => {
    expect(decodeBeacon(frame55aa(ecb(json)))).toEqual(beacon);
    expect(decodeBeacon(frame55aa(ecb(json), false))).toEqual(beacon);
  });

  it('reads an AES-GCM beacon (protocol 3.5)', () => {
    expect(decodeBeacon(frame6699(json))).toEqual(beacon);
  });

  it('rejects a tampered 3.5 beacon', () => {
    const frame = frame6699(json);
    frame[40] = frame[40]! ^ 0xff;
    expect(decodeBeacon(frame)).toBeNull();
  });

  it('ignores unrelated traffic', () => {
    expect(decodeBeacon(Buffer.from('M-SEARCH * HTTP/1.1\r\n'))).toBeNull();
    expect(decodeBeacon(crypto.randomBytes(64))).toBeNull();
    expect(decodeBeacon(Buffer.alloc(0))).toBeNull();
  });
});

describe('toDiscovered', () => {
  it('keeps the fields the app uses', () => {
    expect(toDiscovered(beacon)).toEqual({ id: 'bf1234567890abcdef', ip: '192.168.1.42', version: '3.3', productKey: 'keyabc' });
  });

  it('falls back to the sender address', () => {
    expect(toDiscovered({ devId: 'abc' }, '10.0.0.9')).toEqual({ id: 'abc', ip: '10.0.0.9', version: null, productKey: null });
  });

  it('needs an id', () => {
    expect(toDiscovered({ ip: '1.2.3.4' })).toBeNull();
    expect(toDiscovered(null)).toBeNull();
  });
});
