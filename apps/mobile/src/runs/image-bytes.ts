import type { PairingScope } from "../access/pairing-scope.ts";

const BYTE_BUDGET = 24 * 1024 * 1024;

export class ImageBytesCache {
  private readonly scope: PairingScope;
  private readonly budget: number;
  private held = new Map<string, Uint8Array>();
  private bytes = 0;
  private epoch: number;

  constructor(scope: PairingScope, budget = BYTE_BUDGET) {
    this.scope = scope;
    this.budget = budget;
    this.epoch = scope.current;
    scope.subscribe(() => this.empty());
  }

  async read(sha256: string, load: () => Promise<Uint8Array>): Promise<Uint8Array> {
    const known = this.held.get(sha256);
    if (known) return known;
    const started = this.epoch;
    const data = await load();
    if (started === this.epoch) this.keep(sha256, data);
    return data;
  }

  private keep(sha256: string, data: Uint8Array) {
    this.held.set(sha256, data);
    this.bytes += data.byteLength;
    for (const [key, value] of this.held) {
      if (this.bytes <= this.budget || key === sha256) break;
      this.held.delete(key);
      this.bytes -= value.byteLength;
    }
  }

  private empty() {
    this.epoch = this.scope.current;
    this.held = new Map();
    this.bytes = 0;
  }
}
