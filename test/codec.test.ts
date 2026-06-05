import { test } from 'node:test';
import assert from 'node:assert/strict';

import { encodeCommand, encodeDapc } from '../src/dali/codec.js';
import { DaliOpcode } from '../src/dali/commands.js';

test('encodeDapc sets the address byte to addr<<1 and carries the level', () => {
  assert.deepEqual(encodeDapc(5, 254), [0x0a, 0xfe]);
  assert.deepEqual(encodeDapc(0, 0), [0x00, 0x00]);
  assert.deepEqual(encodeDapc(63, 128), [0x7e, 0x80]);
});

test('encodeCommand sets the low bit of the address byte and carries the opcode', () => {
  assert.deepEqual(encodeCommand(5, DaliOpcode.QueryActualLevel), [0x0b, 0xa0]);
  assert.deepEqual(encodeCommand(0, DaliOpcode.Off), [0x01, 0x00]);
  assert.deepEqual(encodeCommand(63, DaliOpcode.GoToLastActiveLevel), [0x7f, 0x0a]);
});

test('encoders reject out-of-range short addresses', () => {
  assert.throws(() => encodeDapc(-1, 0), RangeError);
  assert.throws(() => encodeDapc(64, 0), RangeError);
  assert.throws(() => encodeCommand(64, 0), RangeError);
});

test('encodeDapc rejects out-of-range levels', () => {
  assert.throws(() => encodeDapc(0, -1), RangeError);
  assert.throws(() => encodeDapc(0, 255), RangeError);
});
