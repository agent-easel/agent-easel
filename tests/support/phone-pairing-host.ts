import { remoteFactory } from "./fixture/remote-access.ts";
import { seedPhoneLibrary } from "./phone-library-seed.ts";
import { READY } from "./phone-pairing-shared.ts";
import { stopOnSignal } from "./stop-on-signal.ts";

const factory = await remoteFactory({ uiDirectory: null });
await seedPhoneLibrary(factory.server.factory);
const remote = factory.server.remoteAccess.address();
if (!remote) throw new Error("The fixture's remote access listener did not start.");

process.stdout.write(
  `${READY}${JSON.stringify({ host: `http://127.0.0.1:${factory.server.address.port}`, remotePort: remote.port })}\n`,
);

stopOnSignal(() => factory.close(), "Phone pairing host shutdown failed.");
