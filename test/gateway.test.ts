import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LubaTransport } from '../src/luba/transport.js';
import { DaliGateway, isDaliAnswer, parseDaliAnswer } from '../src/gateway/daliGateway.js';
import { LubaCommand } from '../src/luba/commands.js';
import { DaliDeviceType, DaliOpcode } from '../src/dali/commands.js';
import { answerEvent, FakeLink, noAnswerEvent } from './fakeLink.js';

function makeGateway(): { link: FakeLink; gateway: DaliGateway } {
  const link = new FakeLink();
  const transport = new LubaTransport(link);
  return { link, gateway: new DaliGateway(transport) };
}

test('setLevel writes an Add16Bit DAPC frame', async () => {
  const { link, gateway } = makeGateway();
  await gateway.setLevel(5, 254);
  const frame = link.lastWrite();
  assert.equal(frame.command, LubaCommand.Add16BitDaliFrameToTxBuffer);
  // [line=0, mode=0x01 send, addrByte=0x0a, level=0xfe]
  assert.deepEqual(frame.data, [0, 0x01, 0x0a, 0xfe]);
});

test('on() sends GO TO LAST ACTIVE LEVEL as a command frame', async () => {
  const { link, gateway } = makeGateway();
  await gateway.on(0);
  // command frame: addrByte=(0<<1)|1=0x01, opcode=0x0a
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x01, DaliOpcode.GoToLastActiveLevel]);
});

test('off() sends OFF as a command frame', async () => {
  const { link, gateway } = makeGateway();
  await gateway.off(3);
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x07, DaliOpcode.Off]);
});

test('recallMaxLevel / recallMinLevel / onAndStepUp send their command frames', async () => {
  const { link, gateway } = makeGateway();
  // command frame for address 3: addrByte=(3<<1)|1=0x07
  await gateway.recallMaxLevel(3);
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x07, DaliOpcode.RecallMaxLevel]);

  await gateway.recallMinLevel(3);
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x07, DaliOpcode.RecallMinLevel]);

  await gateway.onAndStepUp(3);
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x07, DaliOpcode.OnAndStepUp]);
});

test('queryLevel resolves with the answered value', async () => {
  const { link, gateway } = makeGateway();
  link.responder = () => link.emit(answerEvent(200));
  const level = await gateway.queryLevel(5);
  assert.equal(level, 200);
  // query uses wait-for-response mode 0x41
  assert.equal(link.lastWrite().data[1], 0x41);
});

test('queryLevel returns undefined on a NO answer', async () => {
  const { link, gateway } = makeGateway();
  link.responder = () => link.emit(noAnswerEvent());
  assert.equal(await gateway.queryLevel(5), undefined);
});

test('queryLevel returns undefined when the device does not answer', async () => {
  const { gateway } = makeGateway();
  // No responder -> request times out internally and resolves undefined.
  assert.equal(await gateway.queryLevel(5), undefined);
});

test('queryDeviceTypes returns a single-element set for a single-type device', async () => {
  const { link, gateway } = makeGateway();
  link.responder = () => link.emit(answerEvent(DaliDeviceType.Colour));
  assert.deepEqual(await gateway.queryDeviceTypes(5), [DaliDeviceType.Colour]);
});

test('queryDeviceTypes returns an empty set on no answer', async () => {
  const { link, gateway } = makeGateway();
  link.responder = () => link.emit(noAnswerEvent());
  assert.deepEqual(await gateway.queryDeviceTypes(5), []);
});

test('queryDeviceTypes enumerates a multi-type device, ending on 0xfe (not 0xff)', async () => {
  const { link, gateway } = makeGateway();
  // 0xff = "more than one"; then QUERY NEXT DEVICE TYPE answers 6, 50, 0xfe (end).
  // Mirrors a real hardware trace (DT6/DT50/... terminated by 0xfe).
  const nextAnswers = [6, 50, 0xfe];
  link.responder = (frame) => {
    const opcode = frame.data[3];
    if (opcode === DaliOpcode.QueryDeviceType) {
      return link.emit(answerEvent(0xff));
    }
    if (opcode === DaliOpcode.QueryNextDeviceType) {
      return link.emit(answerEvent(nextAnswers.shift() ?? 0xfe));
    }
    return link.emit(noAnswerEvent());
  };
  assert.deepEqual(await gateway.queryDeviceTypes(5), [6, 50]);
});

test('queryMinLevel / queryMaxLevel resolve with the answered value', async () => {
  const { link, gateway } = makeGateway();
  link.responder = (frame) =>
    link.emit(answerEvent(frame.data[3] === DaliOpcode.QueryMinLevel ? 85 : 250));
  assert.equal(await gateway.queryMinLevel(5), 85);
  assert.equal(await gateway.queryMaxLevel(5), 250);
});

test('queryMinLevel / queryMaxLevel fall back to defaults on no answer', async () => {
  const { gateway } = makeGateway();
  assert.equal(await gateway.queryMinLevel(5), 1);
  assert.equal(await gateway.queryMaxLevel(5), 254);
});

test('discover returns present devices with type, level range and groups', async () => {
  const present = new Set([3, 7, 42]);
  const { link, gateway } = makeGateway();
  link.responder = (frame) => {
    const opcode = frame.data[3];
    const address = frame.data[2] >> 1; // command frame address byte -> short address
    switch (opcode) {
      case DaliOpcode.QueryControlGearPresent:
        return link.emit(present.has(address) ? answerEvent(0xff) : noAnswerEvent());
      case DaliOpcode.QueryDeviceType:
        return link.emit(answerEvent(DaliDeviceType.Led));
      case DaliOpcode.QueryMinLevel:
        return link.emit(answerEvent(85));
      case DaliOpcode.QueryMaxLevel:
        return link.emit(answerEvent(254));
      case DaliOpcode.QueryGroups0To7:
        return link.emit(answerEvent(0x04)); // member of group 2
      case DaliOpcode.QueryGroups8To15:
        return link.emit(answerEvent(0x01)); // member of group 8
      default:
        return link.emit(noAnswerEvent());
    }
  };
  const found = await gateway.discover();
  const expected = { deviceTypes: [DaliDeviceType.Led], levelRange: { min: 85, max: 254 }, groups: 0x0104 };
  assert.deepEqual(found, [
    { address: 3, ...expected },
    { address: 7, ...expected },
    { address: 42, ...expected },
  ]);
});

test('queryGroups combines both halves into a 16-bit mask, treating 0xff as valid', async () => {
  const { link, gateway } = makeGateway();
  link.responder = (frame) =>
    link.emit(answerEvent(frame.data[3] === DaliOpcode.QueryGroups0To7 ? 0xff : 0x80));
  // member of all of groups 0-7 (0xff is a mask value for level queries, not here)
  assert.equal(await gateway.queryGroups(5), 0x80ff);
});

test('queryGroups treats a missing answer as no memberships', async () => {
  const { link, gateway } = makeGateway();
  link.responder = () => link.emit(noAnswerEvent());
  assert.equal(await gateway.queryGroups(5), 0);
});

test('discover skips MIN/MAX queries for switching gear', async () => {
  const { link, gateway } = makeGateway();
  const opcodes: number[] = [];
  link.responder = (frame) => {
    const opcode = frame.data[3];
    opcodes.push(opcode);
    switch (opcode) {
      case DaliOpcode.QueryControlGearPresent:
        return link.emit((frame.data[2] >> 1) === 2 ? answerEvent(0xff) : noAnswerEvent());
      case DaliOpcode.QueryDeviceType:
        return link.emit(answerEvent(DaliDeviceType.Switching));
      default:
        return link.emit(noAnswerEvent());
    }
  };
  const found = await gateway.discover();
  assert.deepEqual(found, [
    { address: 2, deviceTypes: [DaliDeviceType.Switching], levelRange: { min: 1, max: 254 }, groups: 0 },
  ]);
  assert.ok(!opcodes.includes(DaliOpcode.QueryMinLevel));
  assert.ok(!opcodes.includes(DaliOpcode.QueryMaxLevel));
});

test('getControl produces a handle that drives on/off and raw level', async () => {
  const { link, gateway } = makeGateway();
  const control = gateway.getControl(9);
  assert.equal(control.address, 9);

  await control.setOn(true);
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x13, DaliOpcode.GoToLastActiveLevel]);

  await control.setLevel(127);
  // DAPC addr byte 9<<1=0x12, raw level 127 (no percent conversion here)
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x12, 127]);

  await control.setOn(false);
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x13, DaliOpcode.Off]);

  await control.recallMaxLevel();
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x13, DaliOpcode.RecallMaxLevel]);

  await control.recallMinLevel();
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x13, DaliOpcode.RecallMinLevel]);

  await control.onAndStepUp();
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x13, DaliOpcode.OnAndStepUp]);
});

test('getGroupControl drives a group via group-addressed frames', async () => {
  const { link, gateway } = makeGateway();
  const control = gateway.getGroupControl(2);
  assert.equal(control.group, 2);
  // group 2 command addr byte = 0x80 | (2<<1) | 1 = 0x85; DAPC = 0x84
  await control.setOn(true);
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x85, DaliOpcode.GoToLastActiveLevel]);

  await control.setOn(false);
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x85, DaliOpcode.Off]);

  await control.setLevel(127);
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x84, 127]);

  await control.recallMaxLevel();
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x85, DaliOpcode.RecallMaxLevel]);

  await control.recallMinLevel();
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x85, DaliOpcode.RecallMinLevel]);

  await control.onAndStepUp();
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x85, DaliOpcode.OnAndStepUp]);
});

/**
 * Install a responder that answers READ MEMORY LOCATION queries with successive
 * bytes of `mb0` (the memory-bank-0 identity span starting at offset 0x03). DTR0/DTR1
 * special-command sends are fire-and-forget and need no answer.
 */
function respondWithMemoryBank0(link: FakeLink, mb0: number[]): void {
  let index = 0;
  link.responder = (frame) => {
    if (frame.data[3] === DaliOpcode.ReadMemoryLocation) {
      link.emit(answerEvent(mb0[index++] ?? 0));
    }
  };
}

test('queryIdentity reads and parses memory bank 0', async () => {
  const { link, gateway } = makeGateway();
  // span 0x03..0x14: GTIN(6) firmware(2) serial(8) hardware(2)
  const mb0 = [
    0, 0, 0, 0, 0, 10, // GTIN -> "10"
    1, 4, // firmware -> "1.4"
    0, 0, 0, 0, 0, 0, 0, 42, // serial -> "42"
    2, 1, // hardware -> "2.1"
  ];
  respondWithMemoryBank0(link, mb0);
  assert.deepEqual(await gateway.queryIdentity(5), {
    gtin: '10',
    firmwareVersion: '1.4',
    serialNumber: '42',
    hardwareVersion: '2.1',
  });
});

test('queryIdentity returns undefined when memory bank 0 is unreadable', async () => {
  const { link, gateway } = makeGateway();
  link.responder = () => link.emit(noAnswerEvent());
  assert.equal(await gateway.queryIdentity(5), undefined);
});

test('queryIdentity treats all-0xff fields as absent', async () => {
  const { link, gateway } = makeGateway();
  const mb0 = [
    0, 0, 0, 0, 0, 7, // GTIN -> "7"
    2, 0, // firmware -> "2.0"
    0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, // serial unimplemented -> absent
    0xff, 0xff, // hardware unimplemented -> absent
  ];
  respondWithMemoryBank0(link, mb0);
  assert.deepEqual(await gateway.queryIdentity(5), { gtin: '7', firmwareVersion: '2.0' });
});

test('discover with readIdentity:false issues no READ MEMORY LOCATION', async () => {
  const { link, gateway } = makeGateway();
  const opcodes: number[] = [];
  link.responder = (frame) => {
    opcodes.push(frame.data[3]);
    const opcode = frame.data[3];
    if (opcode === DaliOpcode.QueryControlGearPresent) {
      return link.emit((frame.data[2] >> 1) === 1 ? answerEvent(0xff) : noAnswerEvent());
    }
    if (opcode === DaliOpcode.QueryDeviceType) {
      return link.emit(answerEvent(DaliDeviceType.Led));
    }
    return link.emit(answerEvent(0));
  };
  const found = await gateway.discover({ readIdentity: false });
  assert.equal(found.length, 1);
  assert.equal(found[0].identity, undefined);
  assert.ok(!opcodes.includes(DaliOpcode.ReadMemoryLocation));
});

test('isDaliAnswer matches only event-type-1 EVENT MESSAGEs', () => {
  assert.equal(isDaliAnswer({ command: LubaCommand.EventMessage, data: [0, 0, 0, 0x48] }), true);
  // wrong command
  assert.equal(isDaliAnswer({ command: 0, data: [0, 0, 0, 0x48] }), false);
  // too short to hold a status byte
  assert.equal(isDaliAnswer({ command: LubaCommand.EventMessage, data: [0, 0, 0] }), false);
  // event type 0 (frame sent), not a response
  assert.equal(isDaliAnswer({ command: LubaCommand.EventMessage, data: [0, 0, 0, 0x01] }), false);
});

test('parseDaliAnswer classifies event types', () => {
  assert.deepEqual(parseDaliAnswer({ command: 49, data: [0, 0, 0, 0x48, 1, 123] }), {
    kind: 'value',
    value: 123,
  });
  assert.deepEqual(parseDaliAnswer({ command: 49, data: [0, 0, 0, 0x40, 1] }), { kind: 'no' });
  assert.deepEqual(parseDaliAnswer({ command: 49, data: [0, 0, 0, 0x7f, 1] }), { kind: 'yes' });
  // event type 0 (frame sent) is not a response
  assert.deepEqual(parseDaliAnswer({ command: 49, data: [0, 0, 0, 0x01, 1] }), { kind: 'other' });
});
