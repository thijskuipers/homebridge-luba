/**
 * Standalone hardware smoke test (no Homebridge required).
 *
 *   npx tsx scripts/probe.ts [port]
 *
 * Opens the DALI-2 USB, discovers commissioned devices, reads each one's level,
 * then briefly turns the first one on and off. Use this to validate the
 * serial/LUBA/DALI path before running inside Homebridge.
 */
import { autodetectPort, SerialPortLink } from '../src/luba/link.js';
import { LubaTransport } from '../src/luba/transport.js';
import { DaliGateway } from '../src/gateway/daliGateway.js';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const path = process.argv[2] ?? (await autodetectPort());
  if (!path) {
    console.error('No port given and none auto-detected. Usage: tsx scripts/probe.ts <port>');
    process.exit(1);
  }

  const link = new SerialPortLink({ path });
  link.onError((err) => console.error('link error:', err.message));
  await link.open();
  console.log(`Opened ${path}`);

  const transport = new LubaTransport(link, (m) => console.debug('decode:', m));
  const gateway = new DaliGateway(transport);

  console.log('Discovering…');
  const addresses = await gateway.discover();
  console.log(`Found ${addresses.length} device(s): [${addresses.join(', ')}]`);

  for (const address of addresses) {
    const level = await gateway.queryLevel(address);
    console.log(`  addr ${address}: level = ${level ?? 'unknown'}`);
  }

  if (addresses.length > 0) {
    const first = addresses[0];
    console.log(`Blinking addr ${first}…`);
    await gateway.on(first);
    await delay(1000);
    await gateway.off(first);
  }

  await link.close();
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
