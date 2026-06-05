import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checksum, encode, FrameDecoder } from '../src/luba/frame.js';

test('checksum XORs command, length and data', () => {
  // 0x34 ^ 0x04 ^ 0x00 ^ 0x00 ^ 0xFE ^ 0xC8 = 0x06
  assert.equal(checksum(0x34, [0x00, 0x00, 0xfe, 0xc8]), 0x06);
});

test('encode produces a complete framed buffer with SYNC and checksum', () => {
  const buf = encode(52, [0x00, 0x00, 0xfe, 0xc8]);
  assert.deepEqual([...buf], [0x59, 0x34, 0x04, 0x00, 0x00, 0xfe, 0xc8, 0x06]);
});

test('encode handles empty data', () => {
  const buf = encode(40, []);
  // SYNC, CMD, LEN=0, CHECKSUM = 40 ^ 0 = 40
  assert.deepEqual([...buf], [0x59, 40, 0x00, 40]);
});

test('decoder round-trips an encoded frame', () => {
  const frames: { command: number; data: number[] }[] = [];
  const decoder = new FrameDecoder((f) => frames.push(f));
  decoder.push(encode(52, [1, 2, 3]));
  assert.equal(frames.length, 1);
  assert.equal(frames[0].command, 52);
  assert.deepEqual(frames[0].data, [1, 2, 3]);
});

test('decoder handles bytes split across chunks', () => {
  const frames: { command: number; data: number[] }[] = [];
  const decoder = new FrameDecoder((f) => frames.push(f));
  const buf = encode(49, [10, 20, 30, 0x48, 1, 200]);
  decoder.push(buf.subarray(0, 3));
  decoder.push(buf.subarray(3));
  assert.equal(frames.length, 1);
  assert.deepEqual(frames[0].data, [10, 20, 30, 0x48, 1, 200]);
});

test('decoder reports a bad checksum and resynchronizes', () => {
  const frames: unknown[] = [];
  const errors: string[] = [];
  const decoder = new FrameDecoder(
    (f) => frames.push(f),
    (m) => errors.push(m),
  );
  const buf = Buffer.from(encode(52, [1, 2, 3]));
  buf[buf.length - 1] ^= 0xff; // corrupt checksum
  decoder.push(buf);
  assert.equal(frames.length, 0);
  assert.equal(errors.length, 1);
  // A subsequent valid frame still decodes.
  decoder.push(encode(40, []));
  assert.equal(frames.length, 1);
});

test('decoder skips junk before SYNC', () => {
  const frames: unknown[] = [];
  const errors: string[] = [];
  const decoder = new FrameDecoder(
    (f) => frames.push(f),
    (m) => errors.push(m),
  );
  decoder.push(Buffer.from([0x00, 0xff]));
  decoder.push(encode(40, []));
  assert.equal(frames.length, 1);
  assert.equal(errors.length, 2);
});
