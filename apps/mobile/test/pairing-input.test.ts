import assert from "node:assert/strict";
import { test } from "node:test";
import { readPairingInput } from "../src/access/pairing-input.ts";

const TOKEN = "q7Lr0d3HcW2b8tZgK5pXvN1mYsE4aJ6uF9iO0eR3TyU";
const FINGERPRINT = "72BD".repeat(16);
const COLON_FINGERPRINT = FINGERPRINT.match(/../g)!.join(":");

await test("a pasted pairing link is read as the host's pairing payload", () => {
  // Act
  const input = readPairingInput(
    `  agenteasel://pair?address=https%3A%2F%2F192.168.1.20%3A4312&address=https%3A%2F%2Fstudio.tail.example%3A4312&fingerprint=${FINGERPRINT}&token=${TOKEN}\n`,
  );

  // Assert
  assert.deepEqual(input, {
    kind: "payload",
    payload: {
      addresses: ["https://192.168.1.20:4312", "https://studio.tail.example:4312"],
      fingerprint: COLON_FINGERPRINT,
      token: TOKEN,
    },
  });
});

await test("a typed server address is reduced to its https origin", () => {
  // Act
  const input = readPairingInput("https://studio.tail.example:4312/settings");

  // Assert
  assert.deepEqual(input, {
    kind: "address",
    origin: "https://studio.tail.example:4312",
    expectedFingerprint: null,
  });
});

await test("an address copied from the host panel carries the fingerprint to compare", () => {
  // Act
  const input = readPairingInput(`https://192.168.1.20:4312#sha256=${COLON_FINGERPRINT}`);

  // Assert
  assert.deepEqual(input, {
    kind: "address",
    origin: "https://192.168.1.20:4312",
    expectedFingerprint: COLON_FINGERPRINT,
  });
});

await test("anything but an https server or a valid pairing link is refused before any request", () => {
  // Act
  const kinds = [
    "http://192.168.1.20:4312",
    "https://owner:secret@192.168.1.20:4312",
    `agenteasel://pair?address=http%3A%2F%2F192.168.1.20%3A4312&fingerprint=${FINGERPRINT}&token=${TOKEN}`,
    `agenteasel://pair?address=https%3A%2F%2F192.168.1.20%3A4312&fingerprint=${FINGERPRINT}&token=short`,
    "studio.tail.example",
    "",
  ].map((text) => readPairingInput(text));

  // Assert
  assert.deepEqual(
    kinds.map((input) => input.kind),
    ["invalid", "invalid", "invalid", "invalid", "invalid", "invalid"],
  );
  assert.deepEqual(kinds[0], {
    kind: "invalid",
    message:
      "Enter the server's https:// address, for example https://factory.tail.example:4312, or paste the pairing link.",
  });
  assert.deepEqual(kinds[2], {
    kind: "invalid",
    message:
      "This pairing link is not valid. Choose New code on the AgentEasel host and try again.",
  });
});
