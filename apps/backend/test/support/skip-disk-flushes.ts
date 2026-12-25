import fs from "node:fs";
import { open } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

Object.assign(fs, { fsyncSync: () => {} });
syncBuiltinESMExports();

const file = await open(new URL(import.meta.url), "r");
Object.assign(Object.getPrototypeOf(file) as object, { sync: () => Promise.resolve() });
await file.close();
