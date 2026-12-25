import { readFile, rename, writeFile } from "node:fs/promises";

export async function openJsonFile<A>(
  path: string,
  parse: (raw: unknown) => A | undefined,
): Promise<{ readonly value?: A; readonly keptAt?: string }> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return {};
  }
  let value: A | undefined;
  try {
    value = parse(JSON.parse(text));
  } catch {
    value = undefined;
  }
  if (value) return { value };
  const keptAt = `${path}.unreadable-${Date.now()}`;
  await rename(path, keptAt);
  return { keptAt };
}

export async function replaceJsonFile(path: string, json: string) {
  await writeFile(`${path}.next`, `${json}\n`, { mode: 0o600 });
  await rename(`${path}.next`, path);
}
