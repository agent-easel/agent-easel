import { DeviceAccess } from "app-deviceaccess";
import { Platform } from "nitro-ui-core";
import { bridgeServerAccess, type DeviceBridge } from "./native-bridge.ts";
import { AccessFailure, type AccessFailureKind, type ServerAccess } from "./server-access.ts";

const failureKinds: readonly AccessFailureKind[] = ["untrusted", "unreachable", "no-credential"];

function accessFailure(cause: unknown): unknown {
  const message = cause instanceof Error ? cause.message : String(cause);
  const kind = failureKinds.find((candidate) => message.includes(`DeviceAccess:${candidate}`));
  return kind ? new AccessFailure(kind) : cause;
}

async function native<A>(call: () => Promise<A>): Promise<A> {
  try {
    return await call();
  } catch (cause) {
    throw accessFailure(cause);
  }
}

const bridge: DeviceBridge = {
  send: (request) => native(() => DeviceAccess.send(request)),
  sendBinary: (request, body) => native(() => DeviceAccess.sendBinary(request, body)),
};

export const nativeServerAccess: ServerAccess = bridgeServerAccess({
  ...bridge,
  get deviceLabel() {
    return DeviceAccess.deviceLabel;
  },
  platform: Platform.OS === "android" ? "android" : "ios",
  presentedFingerprint: (origin) => native(() => DeviceAccess.presentedFingerprint(origin)),
  stored: () => native(() => DeviceAccess.stored()),
  updateRecord: (record) => native(() => DeviceAccess.updateRecord(record)),
  forget: () => native(() => DeviceAccess.forget()),
});
