import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LubaTransport } from '../src/luba/transport.js';
import { LubaCommand } from '../src/luba/commands.js';
import { encode } from '../src/luba/frame.js';
import { DaliGateway } from '../src/gateway/daliGateway.js';
import { BusMonitor, BusMonitorOptions } from '../src/gateway/busMonitor.js';
import { DiscoveredDevice } from '../src/gateway/daliDevice.js';
import { DaliDeviceType, DaliOpcode } from '../src/dali/commands.js';
import { NO_OP_LOGGER } from '../src/logging.js';
import { answerEvent, decodeOne, FakeLink, receivedFrameEvent } from './fakeLink.js';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

function device(address: number, groups = 0): DiscoveredDevice {
  return { address, deviceTypes: [DaliDeviceType.Led], levelRange: { min: 1, max: 254 }, groups };
}

/** Tight timings so tests stay fast; settle disabled unless a test needs it. */
const FAST: BusMonitorOptions = {
  watchBus: true,
  pollIntervalMs: 0,
  debounceMs: 10,
  maxDebounceWaitMs: 40,
  settleIntervalMs: 20,
  maxSettleQueries: 0,
  pollGapMs: 1,
};

function makeMonitor(
  devices: DiscoveredDevice[],
  options: Partial<BusMonitorOptions> = {},
): { link: FakeLink; monitor: BusMonitor; levels: [number, number][] } {
  const link = new FakeLink();
  const transport = new LubaTransport(link);
  const gateway = new DaliGateway(transport);
  const monitor = new BusMonitor(transport, gateway, devices, NO_OP_LOGGER, { ...FAST, ...options });
  const levels: [number, number][] = [];
  monitor.onLevel((address, level) => levels.push([address, level]));
  return { link, monitor, levels };
}

/** Count QUERY ACTUAL LEVEL frames written for the given short address. */
function levelQueries(link: FakeLink, address: number): number {
  const addrByte = (address << 1) | 1;
  return link.writes
    .map(decodeOne)
    .filter(
      (f) =>
        f.command === LubaCommand.Add16BitDaliFrameToTxBuffer &&
        f.data[2] === addrByte &&
        f.data[3] === DaliOpcode.QueryActualLevel,
    ).length;
}

test('an observed DAPC frame triggers one debounced re-query and notifies the level', async () => {
  const { link, monitor, levels } = makeMonitor([device(5)]);
  link.responder = () => link.emit(answerEvent(200));
  monitor.start();

  link.emit(receivedFrameEvent(0x0a, 0xfe)); // DAPC level 254 to short address 5
  assert.equal(levelQueries(link, 5), 0); // nothing before the debounce elapses
  await delay(30);

  assert.equal(levelQueries(link, 5), 1);
  assert.deepEqual(levels, [[5, 200]]);
  monitor.stop();
});

test('a burst of frames within the debounce window causes a single quick query', async () => {
  const { link, monitor } = makeMonitor([device(5)]);
  link.responder = () => link.emit(answerEvent(120));
  monitor.start();

  for (let i = 0; i < 5; i++) {
    link.emit(receivedFrameEvent(0x0b, DaliOpcode.Off)); // OFF command to address 5
    await delay(1);
  }
  await delay(40);

  assert.equal(levelQueries(link, 5), 1);
  monitor.stop();
});

test('a steady frame stream still queries once the max debounce wait is reached', async () => {
  const { link, monitor } = makeMonitor([device(5)], { debounceMs: 20, maxDebounceWaitMs: 30 });
  link.responder = () => link.emit(answerEvent(80));
  monitor.start();

  // Frames every 5ms for ~100ms would defer a pure trailing-edge debounce forever.
  for (let i = 0; i < 20; i++) {
    link.emit(receivedFrameEvent(0x0a, 0x80));
    await delay(5);
  }
  assert.ok(levelQueries(link, 5) >= 1);
  monitor.stop();
});

test('settle re-queries continue until two consecutive equal readings', async () => {
  const { link, monitor, levels } = makeMonitor([device(5)], { maxSettleQueries: 10 });
  const readings = [100, 150, 150, 150];
  link.responder = () => link.emit(answerEvent(readings.shift() ?? 150));
  monitor.start();

  link.emit(receivedFrameEvent(0x0a, 0x96)); // DAPC starting a fade
  await delay(100);

  // quick query (100) + settle (150, differs) + settle (150, equal -> stop)
  assert.equal(levelQueries(link, 5), 3);
  assert.deepEqual(levels, [
    [5, 100],
    [5, 150],
  ]);
  monitor.stop();
});

test('group commands fan out to member devices only', async () => {
  const member = device(3, 1 << 2);
  const nonMember = device(7);
  const { link, monitor } = makeMonitor([member, nonMember]);
  link.responder = () => link.emit(answerEvent(0));
  monitor.start();

  link.emit(receivedFrameEvent(0x85, DaliOpcode.Off)); // OFF to group 2
  await delay(30);

  assert.equal(levelQueries(link, 3), 1);
  assert.equal(levelQueries(link, 7), 0);
  monitor.stop();
});

test('noteLocalChange re-queries a short address (our own frame is filtered from the bus)', async () => {
  const { link, monitor, levels } = makeMonitor([device(5)]);
  link.responder = () => link.emit(answerEvent(170));
  monitor.start();

  monitor.noteLocalChange({ kind: 'short', address: 5 });
  await delay(30);

  assert.equal(levelQueries(link, 5), 1);
  assert.deepEqual(levels, [[5, 170]]);
  monitor.stop();
});

test('noteLocalChange for a group re-queries its members so they catch up', async () => {
  const member = device(3, 1 << 9);
  const nonMember = device(7);
  const { link, monitor } = makeMonitor([member, nonMember]);
  link.responder = () => link.emit(answerEvent(50));
  monitor.start();

  monitor.noteLocalChange({ kind: 'group', group: 9 });
  await delay(30);

  assert.equal(levelQueries(link, 3), 1);
  assert.equal(levelQueries(link, 7), 0);
  monitor.stop();
});

test('broadcast commands re-query every known device', async () => {
  const { link, monitor } = makeMonitor([device(3), device(7)]);
  link.responder = () => link.emit(answerEvent(0));
  monitor.start();

  link.emit(receivedFrameEvent(0xff, DaliOpcode.Off)); // broadcast OFF
  await delay(40);

  assert.equal(levelQueries(link, 3), 1);
  assert.equal(levelQueries(link, 7), 1);
  monitor.stop();
});

test('non-level frames and non-16-bit events are ignored', async () => {
  const { link, monitor, levels } = makeMonitor([device(5)]);
  link.responder = () => link.emit(answerEvent(50));
  monitor.start();

  link.emit(receivedFrameEvent(0x0b, DaliOpcode.QueryActualLevel)); // observed query
  link.emit(receivedFrameEvent(0x0b, 0x60)); // ADD TO GROUP 0 (config, not level)
  // 8-bit backward frame observed on the bus: type 2 (0x80) with info 8
  link.emit(encode(LubaCommand.EventMessage, [0, 0, 0, 0x88, 0x42]));
  await delay(30);

  assert.equal(levelQueries(link, 5), 0);
  assert.deepEqual(levels, []);
  monitor.stop();
});

test('frames addressed to unknown short addresses are ignored', async () => {
  const { link, monitor } = makeMonitor([device(5)]);
  link.responder = () => link.emit(answerEvent(50));
  monitor.start();

  link.emit(receivedFrameEvent(0x14, 0x80)); // DAPC to address 10, not discovered
  await delay(30);

  assert.equal(link.writes.length, 0);
  monitor.stop();
});

test('the fallback poll sweeps all devices and stop() halts it', async () => {
  const { link, monitor, levels } = makeMonitor([device(3), device(7)], {
    watchBus: false,
    pollIntervalMs: 30,
  });
  link.responder = () => link.emit(answerEvent(90));
  monitor.start();

  await delay(100);
  assert.ok(levelQueries(link, 3) >= 1);
  assert.ok(levelQueries(link, 7) >= 1);
  // Each device notifies once; later identical readings are suppressed.
  assert.deepEqual(levels, [
    [3, 90],
    [7, 90],
  ]);

  monitor.stop();
  const after = link.writes.length;
  await delay(60);
  assert.equal(link.writes.length, after);
});

test('pollIntervalMs 0 disables the fallback poll', async () => {
  const { link, monitor } = makeMonitor([device(3)], { watchBus: false, pollIntervalMs: 0 });
  monitor.start();
  await delay(50);
  assert.equal(link.writes.length, 0);
  monitor.stop();
});
