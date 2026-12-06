import { DeviceAccess } from "app-deviceaccess";
import { Platform } from "nitro-ui-core";
import {
  AccessFailure,
  type AccessFailureKind,
  type PinnedRequest,
  type ServerAccess,
} from "./server-access.ts";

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

export const nativeServerAccess: ServerAccess = {
  get deviceLabel() {
    return DeviceAccess.deviceLabel;
  },
  platform: Platform.OS === "android" ? "android" : "ios",
  presentedFingerprint: (origin) => native(() => DeviceAccess.presentedFingerprint(origin)),
  send: ({ store, headers, ...request }: PinnedRequest) =>
    native(() =>
      DeviceAccess.send({
        ...request,
        headers: { ...headers },
        ...(store ? { storeOrigins: [...store.origins], storeRecord: store.record } : {}),
      }),
    ),
  stored: () => native(() => DeviceAccess.stored()),
  updateRecord: (record) => native(() => DeviceAccess.updateRecord(record)),
  forget: () => native(() => DeviceAccess.forget()),
};
