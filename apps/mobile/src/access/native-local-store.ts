import { DeviceAccess } from "app-deviceaccess";
import type { LocalStore } from "./local-store.ts";

export const nativeLocalStore: LocalStore = {
  read: (key) => Promise.resolve(DeviceAccess.readLocal(key)),
  write: (key, value) => Promise.resolve(DeviceAccess.writeLocal(key, value)),
};
