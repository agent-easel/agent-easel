import { NitroModules } from "nitro-core";
import type { Confirmation, NativeDialogs as NativeDialogsSpec } from "./specs/NativeDialogs.nitro";

const NativeDialogs = NitroModules.getHybridClass<typeof NativeDialogsSpec>(
  "app.platformchrome.NativeDialogs",
);

export const confirmDestructive = (confirmation: Confirmation): Promise<boolean> =>
  NativeDialogs.confirm(confirmation);
