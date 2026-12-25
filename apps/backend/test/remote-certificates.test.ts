import { expect, it, type TestContext } from "@effect/vitest";
import { X509Certificate } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureRemoteCertificate } from "../src/remote-certificates.ts";

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

async function issue(context: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "agenteasel-certificates-"));
  context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const issued = await ensureRemoteCertificate(directory, {
    dns: ["localhost"],
    ips: ["127.0.0.1"],
  });
  return {
    leaf: new X509Certificate(issued.cert),
    authority: new X509Certificate(issued.trustAnchor),
  };
}

it("a device whose clock runs hours behind accepts a certificate issued just now", async (context) => {
  // Arrange
  const deviceTime = Date.now() - 12 * HOUR_MS;

  // Act
  const { leaf, authority } = await issue(context);

  // Assert
  expect(Date.parse(leaf.validFrom)).toBeLessThan(deviceTime);
  expect(Date.parse(authority.validFrom)).toBeLessThan(deviceTime);
});

it("an issued certificate names this host under its own authority for 397 days", async (context) => {
  // Arrange
  const validDays = (certificate: X509Certificate) =>
    Math.round((Date.parse(certificate.validTo) - Date.parse(certificate.validFrom)) / DAY_MS);

  // Act
  const { leaf, authority } = await issue(context);

  // Assert
  expect(leaf.verify(authority.publicKey)).toBe(true);
  expect(leaf.checkIssued(authority)).toBe(true);
  expect(authority.ca).toBe(true);
  expect(leaf.ca).toBe(false);
  expect(leaf.subjectAltName).toBe("DNS:localhost, IP Address:127.0.0.1");
  expect(validDays(leaf)).toBe(397);
  expect(validDays(authority)).toBe(3650);
});
