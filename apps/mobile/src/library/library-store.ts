import type { AgentDefinition, FlowDraft } from "@agent-easel/contracts";
import type { CacheSlot } from "../access/offline-cache.ts";
import { PairedResource, type ResourceCodec } from "../access/paired-resource.ts";
import type { PairingScope } from "../access/pairing-scope.ts";
import type { LibrarySnapshot } from "./load-library.ts";

export type { LibrarySnapshot } from "./load-library.ts";

interface LibraryState {
  readonly library: LibrarySnapshot | null;
  readonly error: string | null;
  readonly fetchedAt: string | null;
  readonly refreshing: boolean;
}

export interface SerializedLibrary extends Omit<
  LibrarySnapshot,
  "flowDrafts" | "agentDefinitions"
> {
  readonly flowDrafts: readonly (readonly [string, FlowDraft])[];
  readonly agentDefinitions: readonly (readonly [string, AgentDefinition])[];
}

const codec: ResourceCodec<LibrarySnapshot, SerializedLibrary> = {
  pack: (library) => ({
    ...library,
    flowDrafts: [...library.flowDrafts],
    agentDefinitions: [...library.agentDefinitions],
  }),
  unpack: (stored) => ({
    ...stored,
    flowDrafts: new Map(stored.flowDrafts),
    agentDefinitions: new Map(stored.agentDefinitions),
  }),
};

export class LibraryStore {
  private readonly resource: PairedResource<LibrarySnapshot, SerializedLibrary>;
  private seen: unknown;
  private state: LibraryState = { library: null, error: null, fetchedAt: null, refreshing: false };

  constructor(options: {
    readonly load: (current: () => void) => Promise<LibrarySnapshot>;
    readonly scope: PairingScope;
    readonly cache?: CacheSlot<SerializedLibrary>;
  }) {
    this.resource = new PairedResource({
      ...options,
      codec,
      fallbackError: "Couldn’t load Library.",
    });
  }

  snapshot = (): LibraryState => {
    const current = this.resource.snapshot();
    if (current !== this.seen) {
      this.seen = current;
      const { data, ...rest } = current;
      this.state = { library: data, ...rest };
    }
    return this.state;
  };

  subscribe = (listener: () => void) => this.resource.subscribe(listener);

  refresh = (): Promise<void> => this.resource.refresh(true);
}
