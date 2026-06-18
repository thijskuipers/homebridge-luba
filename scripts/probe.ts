/**
 * Standalone hardware smoke test (no Homebridge required).
 *
 *   npx tsx scripts/probe.ts [port] [--enable-bus-power | --disable-bus-power] [--monitor]
 *
 * Opens the DALI-2 USB, optionally enables the integrated bus power supply,
 * checks for a bus voltage error, discovers commissioned devices, reads each
 * one's level, then briefly turns the first one on and off. Use this to
 * validate the serial/LUBA/DALI path before running inside Homebridge.
 *
 * Pass --enable-bus-power ONLY when there is no separate DALI power supply on
 * the line — two active supplies will conflict.
 *
 * --monitor: instead of the blink test, keep the port open and dump every DALI
 * frame observed on the bus (use a wall dimmer / another controller to generate
 * traffic). Verifies the received-frame event layout assumed by bus monitoring.
 */
import { autodetectPort, SerialPortLink } from '../src/luba/link.js';
import { LubaTransport } from '../src/luba/transport.js';
import { LubaInterface } from '../src/luba/device.js';
import { DaliGateway } from '../src/gateway/daliGateway.js';
import { formatDeviceTypes } from '../src/gateway/daliDevice.js';
import { parseReceivedDaliFrame } from '../src/gateway/eventMessage.js';
import { decodeForwardFrame, isLevelChangingFrame } from '../src/dali/codec.js';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The transport/gateway take a `Logger` ({ debug }); route their traces to the console.
const consoleLogger = { debug: (m: string, ...p: unknown[]) => console.debug('decode:', m, ...p) };

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const enableBusPower = args.includes('--enable-bus-power');
  const disableBusPower = args.includes('--disable-bus-power');
  const monitor = args.includes('--monitor');
  const path = args.find((a) => !a.startsWith('--')) ?? (await autodetectPort());
  if (!path) {
    console.error(
      'No port given and none auto-detected. Usage: tsx scripts/probe.ts <port> ' +
        '[--enable-bus-power | --disable-bus-power] [--monitor]',
    );
    process.exit(1);
  }

  const link = new SerialPortLink({ path });
  link.onError((err) => console.error('link error:', err.message));
  await link.open();
  console.log(`Opened ${path}`);

  const transport = new LubaTransport(link, consoleLogger);
  const iface = new LubaInterface(transport);
  const gateway = new DaliGateway(transport);

  if (enableBusPower || disableBusPower) {
    // --enable-bus-power wins if both flags are passed.
    const on = await iface.setBusPower(enableBusPower);
    console.log(`Integrated bus power: ${on ? 'enabled' : 'disabled'}`);
    if (on) {
      await delay(2500);
    }
  }

  if (await iface.hasBusVoltageError()) {
    console.error(
      'Bus voltage error: the DALI bus is not powered. Re-run with --enable-bus-power ' +
        '(if no external supply) or connect external bus power.',
    );
    await link.close();
    process.exit(1);
  }

  console.log('Discovering…');
  const devices = await gateway.discover();
  console.log(
    `Found ${devices.length} device(s): ` +
      `[${devices.map((d) => `${d.address}:${formatDeviceTypes(d.deviceTypes)}`).join(', ')}]`,
  );

  for (const { address, deviceTypes, levelRange, identity } of devices) {
    const level = await gateway.queryLevel(address);
    console.log(
      `  addr ${address}: type=${formatDeviceTypes(deviceTypes)}, ` +
        `range=${levelRange.min}-${levelRange.max}, level=${level ?? 'unknown'}`,
    );
    if (identity) {
      console.log(
        `    identity: serial=${identity.serialNumber ?? '?'} ` +
          `fw=${identity.firmwareVersion ?? '?'} hw=${identity.hardwareVersion ?? '?'} ` +
          `gtin=${identity.gtin ?? '?'}`,
      );
    } else {
      console.log('    identity: memory bank 0 not readable');
    }
  }

  if (monitor) {
    const enabled = await iface.enableBusMonitorEvents();
    console.log(`Received-frame events: ${enabled ? 'enabled' : 'COULD NOT ENABLE'}`);
    console.log('Monitoring bus traffic — actuate another controller; Ctrl-C to stop.');
    transport.onFrame((frame) => {
      const received = parseReceivedDaliFrame(frame);
      if (!received) {
        return;
      }
      const hex = (n: number) => `0x${n.toString(16).padStart(2, '0')}`;
      const decoded = decodeForwardFrame(received.addressByte, received.dataByte);
      const meaning = decoded
        ? `${JSON.stringify(decoded.target)} ${decoded.type}=${decoded.value}` +
          `${isLevelChangingFrame(decoded) ? ' (level-changing)' : ''}`
        : 'special/reserved';
      console.log(`RX ${hex(received.addressByte)} ${hex(received.dataByte)}  ${meaning}`);
    });
    await new Promise(() => {}); // run until interrupted
  }

  if (devices.length > 0) {
    const first = devices[0].address;
    console.log(`Blinking addr ${first}…`);
    await gateway.off(first);
    await delay(1000);
    await gateway.on(first);
  }

  await link.close();
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
