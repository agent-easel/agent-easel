export interface LastViewed {
  readonly at: ReadonlyMap<string, string>;
}

let view: LastViewed = { at: new Map() };
const listeners = new Set<() => void>();

export function lastViewed(): LastViewed {
  return view;
}

export function markRunViewed(runId: string, at = new Date().toISOString()) {
  view = { at: new Map(view.at).set(runId, at) };
  for (const listener of listeners) listener();
}

export function subscribeLastViewed(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
