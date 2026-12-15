const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const VALUES: number[] = [];
for (const [index, character] of ALPHABET.split("").entries())
  VALUES[character.charCodeAt(0)] = index;

const letter = (sixBits: number) => ALPHABET[sixBits] ?? "";

const byteAt = (bytes: Uint8Array, index: number) => bytes[index] ?? 0;

export function encodeBase64(bytes: Uint8Array): string {
  let text = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const remaining = bytes.length - index;
    const group =
      (byteAt(bytes, index) << 16) | (byteAt(bytes, index + 1) << 8) | byteAt(bytes, index + 2);
    text += letter((group >> 18) & 63) + letter((group >> 12) & 63);
    text += remaining > 1 ? letter((group >> 6) & 63) : "=";
    text += remaining > 2 ? letter(group & 63) : "=";
  }
  return text;
}

export class UnusableBase64 extends Error {
  constructor() {
    super("That answer is not Base64 bytes.");
  }
}

function valueOf(character: string | undefined): number {
  const value = character === undefined ? undefined : VALUES[character.charCodeAt(0)];
  if (value === undefined) throw new UnusableBase64();
  return value;
}

export function decodeBase64(text: string): Uint8Array {
  if (text === "") return new Uint8Array();
  if (text.length % 4 !== 0) throw new UnusableBase64();
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const bytes = new Uint8Array((text.length / 4) * 3 - padding);
  const last = text.length - 4;
  let written = 0;
  for (let index = 0; index < last; index += 4) {
    const group = sextetGroup(text, index);
    bytes[written++] = (group >> 16) & 255;
    bytes[written++] = (group >> 8) & 255;
    bytes[written++] = group & 255;
  }
  const group =
    (valueOf(text[last]) << 18) |
    (valueOf(text[last + 1]) << 12) |
    (padding < 2 ? valueOf(text[last + 2]) << 6 : 0) |
    (padding === 0 ? valueOf(text[last + 3]) : 0);
  bytes[written++] = (group >> 16) & 255;
  if (padding < 2) bytes[written++] = (group >> 8) & 255;
  if (padding === 0) bytes[written++] = group & 255;
  return bytes;
}

function sextetGroup(text: string, index: number): number {
  return (
    (valueOf(text[index]) << 18) |
    (valueOf(text[index + 1]) << 12) |
    (valueOf(text[index + 2]) << 6) |
    valueOf(text[index + 3])
  );
}
