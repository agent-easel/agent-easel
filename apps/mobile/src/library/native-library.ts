import { offlineCache } from "../access/native-offline.ts";
import { nativeServerAccess } from "../access/native-server-access.ts";
import { pairingScope } from "../access/pairing-scope.ts";
import { LibraryStore, type SerializedLibrary } from "./library-store.ts";
import { loadLibrary } from "./load-library.ts";

export const libraryStore = new LibraryStore({
  scope: pairingScope,
  load: (current) => loadLibrary(nativeServerAccess, current),
  cache: offlineCache.slot<SerializedLibrary>("library"),
});
