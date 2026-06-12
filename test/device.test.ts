import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LubaTransport } from '../src/luba/transport.js';
import { LubaInterface } from '../src/luba/device.js';
import { LubaCommand } from '../src/luba/commands.js';
import { FakeLink } from './fakeLink.js';
import { encode } from '../src/luba/frame.js';

function makeInterface(): { link: FakeLink; iface: LubaInterface } {
  const link = new FakeLink();
  return { link, iface: new LubaInterface(new LubaTransport(link)) };
}

test('readSettings parses the three settings bytes', async () => {
  const { link, iface } = makeInterface();
  link.responder = () => link.emit(encode(LubaCommand.AnswerReadWriteSettings, [0x01, 0x02, 0x80]));
  const settings = await iface.readSettings();
  assert.deepEqual(settings, { mode: 0x01, eventFilter: 0x02, hardware: 0x80 });
});

test('setBusPower preserves other settings and sets the power bit', async () => {
  const { link, iface } = makeInterface();
  link.responder = (frame) => {
    if (frame.data.length === 0) {
      // read: power currently off, other settings non-zero
      link.emit(encode(LubaCommand.AnswerReadWriteSettings, [0x05, 0x0a, 0x00]));
    } else {
      // write: echo back what was written
      link.emit(encode(LubaCommand.AnswerReadWriteSettings, frame.data));
    }
  };
  const on = await iface.setBusPower(true);
  assert.equal(on, true);
  // last write must carry mode/eventFilter unchanged and hardware bit 7 set
  assert.deepEqual(link.lastWrite().data, [0x05, 0x0a, 0x80]);
});

test('setBusPower(false) clears the power bit', async () => {
  const { link, iface } = makeInterface();
  link.responder = (frame) => {
    if (frame.data.length === 0) {
      link.emit(encode(LubaCommand.AnswerReadWriteSettings, [0x00, 0x00, 0x80]));
    } else {
      link.emit(encode(LubaCommand.AnswerReadWriteSettings, frame.data));
    }
  };
  const on = await iface.setBusPower(false);
  assert.equal(on, false);
  assert.deepEqual(link.lastWrite().data, [0x00, 0x00, 0x00]);
});

test('enableBusMonitorEvents enables RX events and suppresses own-TX events', async () => {
  const { link, iface } = makeInterface();
  link.responder = (frame) => {
    if (frame.data.length === 0) {
      // current filter: everything deactivated, mode/hardware non-zero
      link.emit(encode(LubaCommand.AnswerReadWriteSettings, [0x05, 0xbf, 0x80]));
    } else {
      link.emit(encode(LubaCommand.AnswerReadWriteSettings, frame.data));
    }
  };
  const enabled = await iface.enableBusMonitorEvents();
  assert.equal(enabled, true);
  // 0xbf with all-off/received/tick/line bits cleared and sent-off set -> 0x53
  assert.deepEqual(link.lastWrite().data, [0x05, 0x53, 0x80]);
});

test('enableBusMonitorEvents reports false when the device does not confirm', async () => {
  const { link, iface } = makeInterface();
  link.responder = (frame) => {
    if (frame.data.length === 0) {
      link.emit(encode(LubaCommand.AnswerReadWriteSettings, [0x00, 0x00, 0x00]));
    } else {
      // device refuses: echoes received-frame events still deactivated
      link.emit(encode(LubaCommand.AnswerReadWriteSettings, [frame.data[0], 0x20, frame.data[2]]));
    }
  };
  assert.equal(await iface.enableBusMonitorEvents(), false);
});

test('hasBusVoltageError reads status bit 7', async () => {
  const { link, iface } = makeInterface();
  // status byte (index 5) = 0x80 -> bus voltage error
  link.responder = () => link.emit(encode(LubaCommand.AnswerReadStatus, [0, 0xc0, 0x13, 0x00, 0x00, 0x80]));
  assert.equal(await iface.hasBusVoltageError(), true);
});

test('hasBusVoltageError is false when status bit 7 is clear', async () => {
  const { link, iface } = makeInterface();
  link.responder = () => link.emit(encode(LubaCommand.AnswerReadStatus, [0, 0xc0, 0x13, 0x00, 0x00, 0x00]));
  assert.equal(await iface.hasBusVoltageError(), false);
});
