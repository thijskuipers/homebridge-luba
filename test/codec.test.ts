import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  decodeForwardFrame,
  encodeCommand,
  encodeDapc,
  encodeGroupCommand,
  encodeGroupDapc,
  encodeSpecialCommand,
  isLevelChangingFrame,
} from '../src/dali/codec.js';
import { DaliOpcode, DaliSpecialCommand } from '../src/dali/commands.js';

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

test('encodeSpecialCommand puts the selector in the address byte and value in the data byte', () => {
  // Verified against python-dali: DTR0 = [0xa3, value], DTR1 = [0xc3, value].
  assert.deepEqual(encodeSpecialCommand(DaliSpecialCommand.Dtr0, 0x09), [0xa3, 0x09]);
  assert.deepEqual(encodeSpecialCommand(DaliSpecialCommand.Dtr1, 0), [0xc3, 0x00]);
  // values are masked to a byte
  assert.deepEqual(encodeSpecialCommand(DaliSpecialCommand.Dtr0, 0x1ff), [0xa3, 0xff]);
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

test('encodeGroupDapc/encodeGroupCommand build the 100AAAAS address byte', () => {
  // group 2: 0b1000_0100 (DAPC) / 0b1000_0101 (command)
  assert.deepEqual(encodeGroupDapc(2, 100), [0x84, 100]);
  assert.deepEqual(encodeGroupCommand(2, DaliOpcode.Off), [0x85, DaliOpcode.Off]);
  // group 0 and group 15 (top and bottom of the range)
  assert.deepEqual(encodeGroupCommand(0, DaliOpcode.RecallMaxLevel), [0x81, DaliOpcode.RecallMaxLevel]);
  assert.deepEqual(encodeGroupDapc(15, 254), [0x9e, 0xfe]);
});

test('group encoders round-trip through decodeForwardFrame', () => {
  assert.deepEqual(decodeForwardFrame(...encodeGroupDapc(7, 200)), {
    target: { kind: 'group', group: 7 },
    type: 'dapc',
    value: 200,
  });
  assert.deepEqual(decodeForwardFrame(...encodeGroupCommand(7, DaliOpcode.GoToLastActiveLevel)), {
    target: { kind: 'group', group: 7 },
    type: 'command',
    value: DaliOpcode.GoToLastActiveLevel,
  });
});

test('group encoders reject out-of-range groups and levels', () => {
  assert.throws(() => encodeGroupDapc(-1, 0), RangeError);
  assert.throws(() => encodeGroupDapc(16, 0), RangeError);
  assert.throws(() => encodeGroupCommand(16, 0), RangeError);
  assert.throws(() => encodeGroupDapc(0, 255), RangeError);
});

test('decodeForwardFrame decodes short-address DAPC and command frames', () => {
  assert.deepEqual(decodeForwardFrame(0x0a, 0xfe), {
    target: { kind: 'short', address: 5 },
    type: 'dapc',
    value: 254,
  });
  assert.deepEqual(decodeForwardFrame(0x0b, DaliOpcode.Off), {
    target: { kind: 'short', address: 5 },
    type: 'command',
    value: DaliOpcode.Off,
  });
  // decode inverts encode
  assert.deepEqual(decodeForwardFrame(...encodeDapc(63, 128)), {
    target: { kind: 'short', address: 63 },
    type: 'dapc',
    value: 128,
  });
});

test('decodeForwardFrame decodes group frames (100AAAAS)', () => {
  // group 2, command: 0b1000_0101
  assert.deepEqual(decodeForwardFrame(0x85, DaliOpcode.Off), {
    target: { kind: 'group', group: 2 },
    type: 'command',
    value: DaliOpcode.Off,
  });
  // group 15, DAPC: 0b1001_1110
  assert.deepEqual(decodeForwardFrame(0x9e, 100), {
    target: { kind: 'group', group: 15 },
    type: 'dapc',
    value: 100,
  });
});

test('decodeForwardFrame decodes broadcast (and broadcast unaddressed) frames', () => {
  for (const addressByte of [0xfc, 0xfe]) {
    assert.deepEqual(decodeForwardFrame(addressByte, 50), {
      target: { kind: 'broadcast' },
      type: 'dapc',
      value: 50,
    });
  }
  for (const addressByte of [0xfd, 0xff]) {
    assert.deepEqual(decodeForwardFrame(addressByte, DaliOpcode.RecallMaxLevel), {
      target: { kind: 'broadcast' },
      type: 'command',
      value: DaliOpcode.RecallMaxLevel,
    });
  }
});

test('decodeForwardFrame returns undefined for special/reserved address patterns', () => {
  assert.equal(decodeForwardFrame(0xa5, 0x00), undefined); // INITIALISE
  assert.equal(decodeForwardFrame(0xa1, 0x00), undefined); // TERMINATE area
  assert.equal(decodeForwardFrame(0xc1, 0x00), undefined); // special commands
});

test('isLevelChangingFrame accepts DAPC and output-changing opcodes only', () => {
  const short = (type: 'dapc' | 'command', value: number) => ({
    target: { kind: 'short' as const, address: 1 },
    type,
    value,
  });
  assert.equal(isLevelChangingFrame(short('dapc', 200)), true);
  assert.equal(isLevelChangingFrame(short('command', DaliOpcode.Off)), true);
  assert.equal(isLevelChangingFrame(short('command', 0x1f)), true); // GO TO SCENE 15
  assert.equal(isLevelChangingFrame(short('command', 0x20)), true); // RESET
  assert.equal(isLevelChangingFrame(short('command', 0x60)), false); // ADD TO GROUP 0
  assert.equal(isLevelChangingFrame(short('command', DaliOpcode.QueryActualLevel)), false);
});
