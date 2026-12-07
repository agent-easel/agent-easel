import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeBase64, encodeBase64, UnusableBase64 } from "../src/access/base64.ts";

const KNOWN: readonly [number[], string][] = [
  [[], ""],
  [[102], "Zg=="],
  [[102, 111], "Zm8="],
  [[102, 111, 111], "Zm9v"],
  [[102, 111, 111, 0], "Zm9vAA=="],
  [[255, 254, 253, 0, 1, 2], "//79AAEC"],
];

const refusedLengths = (bytes: Uint8Array) => {
  const refused: number[] = [];
  for (let length = 0; length <= bytes.length; length += 1) {
    const part = bytes.subarray(0, length);
    const text = encodeBase64(part);
    if (text.length % 4 !== 0 || !sameBytes(decodeBase64(text), part)) refused.push(length);
  }
  return refused;
};

const sameBytes = (left: Uint8Array, right: Uint8Array) =>
  left.length === right.length && left.every((byte, index) => byte === right[index]);

await test("every byte length encodes to the Base64 its decoder reads back", () => {
  // Arrange
  const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);

  // Act
  const refused = refusedLengths(bytes);

  // Assert
  assert.deepEqual(refused, []);
});

for (const [raw, text] of KNOWN) {
  await test(`bytes ${String(raw)} are the Base64 ${text}`, () => {
    // Arrange
    const bytes = Uint8Array.from(raw);

    // Act
    const encoded = encodeBase64(bytes);

    // Assert
    assert.equal(encoded, text);
    assert.deepEqual([...decodeBase64(text)], raw);
  });
}

const refusedText = (text: string) => {
  try {
    decodeBase64(text);
    return "";
  } catch (cause: unknown) {
    return cause instanceof UnusableBase64 ? text : `other: ${text}`;
  }
};

await test("text that is not Base64 is refused, not half read", () => {
  // Arrange
  const notBase64 = ["Zm9", "Zm9*", "Zm9v="];

  // Act
  const refused = notBase64.map(refusedText);

  // Assert
  assert.deepEqual(refused, notBase64);
});
