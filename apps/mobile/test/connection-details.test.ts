import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { connectionDetails } from "../src/connection/connection-details.ts";

const paired = {
  step: "paired",
  server: { name: "studio-mac.local", address: "192.168.1.20:4312" },
  label: "iPhone 17",
  origins: ["https://192.168.1.20:4312", "https://studio-mac.local:4312"],
  pairedAt: new Date(2026, 11, 6, 14, 10).toISOString(),
} as const;

test("the Connection screen shows the server and this phone as the design lists them", () => {
  // Act
  const details = connectionDetails(paired, { reachable: true, version: "0.32.0" });

  // Assert
  assert.deepEqual(details, {
    host: "studio-mac.local",
    status: { kind: "connected", label: "Connected" },
    server: [
      { label: "Address", value: "192.168.1.20:4312" },
      { label: "Address 2", value: "studio-mac.local:4312" },
      { label: "Certificate", value: "Verified", verified: true },
      { label: "Version", value: "0.32.0" },
    ],
    phone: [
      { label: "Name", value: "iPhone 17" },
      { label: "Paired", value: "6 Dec 2026, 14:10" },
    ],
  });
});

test("a phone paired over one address has no second address row", () => {
  // Act
  const details = connectionDetails(
    { ...paired, origins: [paired.origins[0]] },
    { reachable: true, version: "0.32.0" },
  );

  // Assert
  assert.deepEqual(
    details.server.map((row) => row.label),
    ["Address", "Certificate", "Version"],
  );
});

test("Connection lists the successful fallback address followed by the other address", () => {
  // Arrange
  const fallback = { ...paired, server: { ...paired.server, address: "studio-mac.local:4312" } };

  // Act
  const details = connectionDetails(fallback, { reachable: true, version: "0.32.0" });

  // Assert
  assert.deepEqual(details.server.slice(0, 2), [
    { label: "Address", value: "studio-mac.local:4312" },
    { label: "Address 2", value: "192.168.1.20:4312" },
  ]);
});

test("an unreachable computer is shown as such, with the version not yet known", () => {
  // Act
  const details = connectionDetails(paired, { reachable: false, version: null });

  // Assert
  assert.deepEqual(details.status, { kind: "unreachable", label: "Not reachable" });
  assert.equal(details.server.at(-1)?.value, "—");
});

test("a check still under way is not shown as Connected", () => {
  // Act
  const details = connectionDetails(paired, { reachable: null, version: null });

  // Assert
  assert.deepEqual(details.status, { kind: "checking", label: "Checking…" });
});

test("a pairing from before the paired date was recorded shows no date", () => {
  // Act
  const { pairedAt: _pairedAt, ...legacy } = paired;
  const details = connectionDetails(legacy, { reachable: true, version: "0.32.0" });

  // Assert
  assert.deepEqual(details.phone.at(-1), { label: "Paired", value: "—" });
});
