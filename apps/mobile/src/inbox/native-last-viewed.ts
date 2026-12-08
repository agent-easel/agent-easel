import { nativeLocalStore } from "../access/native-local-store.ts";
import { nativeServerAccess } from "../access/native-server-access.ts";
import { LastViewed } from "./last-viewed.ts";

export const lastViewed = new LastViewed({ local: nativeLocalStore, pairing: nativeServerAccess });
