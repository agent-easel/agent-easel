import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export const READY = "phone-pairing-host ready ";

export const PASTED_LINK_SECRET = "phone-pairing-link";

export const pastedLinkFile = resolve(".e2e/phone-pairing/pasted-link");

export const readPastedLink = () => readFile(pastedLinkFile, "utf8");
