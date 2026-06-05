import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LubaTransport } from '../src/luba/transport.js';
import {
  DaliGateway,
  levelToPercent,
  percentToLevel,
  parseDaliAnswer,
} from '../src/gateway/daliGateway.js';
import { LubaCommand } from '../src/luba/commands.js';
import { DaliOpcode } from '../src/dali/commands.js';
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

test('discover returns only addresses that report present', async () => {
  const present = new Set([3, 7, 42]);
  const { link, gateway } = makeGateway();
  link.responder = (frame) => {
    // command frame address byte -> short address
    const address = frame.data[2] >> 1;
    link.emit(present.has(address) ? answerEvent(0xff) : noAnswerEvent());
  };
  const found = await gateway.discover();
  assert.deepEqual(found, [3, 7, 42]);
});

test('getLight produces a handle that drives on/off and brightness', async () => {
  const { link, gateway } = makeGateway();
  const light = gateway.getLight(9);
  assert.equal(light.address, 9);

  await light.setOn(true);
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x13, DaliOpcode.GoToLastActiveLevel]);

  await light.setBrightness(50);
  // 50% -> round(0.5*254)=127, DAPC addr byte 9<<1=0x12
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x12, 127]);

  await light.setBrightness(0);
  // 0% -> off command
  assert.deepEqual(link.lastWrite().data, [0, 0x01, 0x13, DaliOpcode.Off]);
});

test('brightness <-> level mapping is consistent at the extremes', () => {
  assert.equal(percentToLevel(0), 0);
  assert.equal(percentToLevel(100), 254);
  assert.equal(levelToPercent(0), 0);
  assert.equal(levelToPercent(254), 100);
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
