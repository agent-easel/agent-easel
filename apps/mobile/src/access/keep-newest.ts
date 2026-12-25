export function keepNewest<V>(held: Map<string, V>, key: string, value: V, limit: number) {
  held.delete(key);
  held.set(key, value);
  for (const oldest of held.keys()) {
    if (held.size <= limit) return;
    held.delete(oldest);
  }
}
