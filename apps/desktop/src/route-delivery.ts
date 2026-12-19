import type { DesktopRoute } from "@agent-easel/contracts/desktop-bridge";

export function routeDelivery() {
  const listeners = new Set<(route: DesktopRoute) => void>();
  let pending: DesktopRoute | null = null;
  return {
    receive(route: DesktopRoute) {
      if (listeners.size === 0) pending = route;
      else for (const listener of listeners) listener(route);
    },
    subscribe(listener: (route: DesktopRoute) => void) {
      listeners.add(listener);
      if (pending) {
        const route = pending;
        pending = null;
        listener(route);
      }
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
