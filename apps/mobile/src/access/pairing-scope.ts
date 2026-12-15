export class PairingChanged extends Error {
  constructor() {
    super("This phone's pairing changed.");
  }
}

export class PairingScope {
  private current_ = 0;
  private readonly listeners = new Set<() => void>();

  get current() {
    return this.current_;
  }

  advance() {
    this.current_++;
    for (const listener of this.listeners) listener();
  }

  bind(): () => void {
    const epoch = this.current_;
    return () => {
      if (epoch !== this.current_) throw new PairingChanged();
    };
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const pairingScope = new PairingScope();
