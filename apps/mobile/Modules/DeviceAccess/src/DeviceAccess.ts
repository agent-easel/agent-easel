import { NitroModules } from "nitro-core";
import type { DeviceAccess as DeviceAccessSpec } from "./specs/DeviceAccess.nitro";

export const DeviceAccess = NitroModules.getHybridClass<typeof DeviceAccessSpec>(
  "app.deviceaccess.DeviceAccess",
);
