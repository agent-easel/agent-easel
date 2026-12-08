import type { PairingScope } from "./pairing-scope.ts";

export type Reachability = "reachable" | "unreachable";

export type ReachabilityOutcome = "answered" | "unreachable";

export type ReachabilityReport = (outcome: ReachabilityOutcome) => void;

export class ServerReachability {
  private state_: Reachability = "reachable";
  private readonly listeners = new Set<() => void>();
  private readonly scope: PairingScope;

  constructor(scope: PairingScope) {
    this.scope = scope;
    scope.subscribe(() => this.set("reachable"));
  }

  get state(): Reachability {
    return this.state_;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  track = (): ReachabilityReport => {
    const epoch = this.scope.current;
    return (outcome) => {
      if (epoch === this.scope.current)
        this.set(outcome === "answered" ? "reachable" : "unreachable");
    };
  };

  private set(next: Reachability) {
    if (next === this.state_) return;
    this.state_ = next;
    for (const listener of this.listeners) listener();
  }
}
