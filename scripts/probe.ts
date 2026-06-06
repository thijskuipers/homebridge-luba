/**
 * Standalone hardware smoke test (no Homebridge required).
 *
 *   npx tsx scripts/probe.ts [port] [--enable-bus-power]
 *
 * Opens the DALI-2 USB, optionally enables the integrated bus power supply,
 * checks for a bus voltage error, discovers commissioned devices, reads each
 * one's level, then briefly turns the first one on and off. Use this to
 * validate the serial/LUBA/DALI path before running inside Homebridge.
 *
 * Pass --enable-bus-power ONLY when there is no separate DALI power supply on
 * the line — two active supplies will conflict.
 */
import { autodetectPort, SerialPortLink } from '../src/luba/link.js';
import { LubaTransport } from '../src/luba/transport.js';
import { LubaInterface } from '../src/luba/device.js';
import { DaliGateway } from '../src/gateway/daliGateway.js';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const enableBusPower = args.includes('--enable-bus-power');
  const path = args.find((a) => !a.startsWith('--')) ?? (await autodetectPort());
  if (!path) {
    console.error('No port given and none auto-detected. Usage: tsx scripts/probe.ts <port>');
    process.exit(1);
  }

  const link = new SerialPortLink({ path });
  link.onError((err) => console.error('link error:', err.message));
  await link.open();
  console.log(`Opened ${path}`);

  const transport = new LubaTransport(link, (m) => console.debug('decode:', m));
  const iface = new LubaInterface(transport);
  const gateway = new DaliGateway(transport);

  if (enableBusPower) {
    const on = await iface.setBusPower(true);
    console.log(`Integrated bus power: ${on ? 'enabled' : 'not supported'}`);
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
      `[${devices.map((d) => `${d.address}:DT${d.deviceType}`).join(', ')}]`,
  );

  for (const { address, deviceType, levelRange } of devices) {
    const level = await gateway.queryLevel(address);
    console.log(
      `  addr ${address}: type=DT${deviceType}, ` +
        `range=${levelRange.min}-${levelRange.max}, level=${level ?? 'unknown'}`,
    );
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
