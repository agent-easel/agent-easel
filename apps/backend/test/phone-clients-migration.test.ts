import { expect, it } from "@effect/vitest";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const directory = new URL("../src/migrations/", import.meta.url);
const PHONE_CLIENTS = "135_phone_clients.sql";

function apply(database: DatabaseSync, file: string) {
  for (const statement of readFileSync(new URL(file, directory), "utf8")
    .split(/^-- statement-breakpoint\s*$/m)
    .filter((part) => part.trim()))
    database.exec(statement);
}

function upgradedWithClients() {
  const database = new DatabaseSync(":memory:");
  for (const file of readdirSync(directory)
    .filter((name) => name.endsWith(".sql") && name < PHONE_CLIENTS)
    .sort())
    apply(database, file);
  database.exec(`INSERT INTO client_grants
    (id, label, kind, status, secret_hash, verification_code, requested_at, decided_at, last_seen_at)
    VALUES
    ('5d3c2b1a-0f9e-4d8c-b7a6-958473625140', 'Studio', 'desktop', 'approved', 'a1', '123 456',
      '2026-11-01T08:00:00.000Z', '2026-11-01T08:01:00.000Z', '2026-12-05T21:40:00.000Z'),
    ('6e4d3c2b-1a0f-4e9d-8c7b-a69584736251', 'Office browser', 'browser', 'revoked', 'b2', '654 321',
      '2026-11-02T09:00:00.000Z', '2026-11-03T10:00:00.000Z', NULL),
    ('7f5e4d3c-2b1a-4f0e-9d8c-b7a695847362', 'Old laptop', 'desktop', 'pending', 'c3', '000 111',
      '2026-12-06T08:00:00.000Z', NULL, NULL)`);
  const clients = () =>
    database
      .prepare("SELECT rowid, * FROM client_grants ORDER BY rowid")
      .all()
      .map(({ platform: _platform, ...row }) => ({ ...row }));
  return { database, clients };
}

const phone = (kind: string, platform: string | null) =>
  `INSERT INTO client_grants
    (id, label, kind, platform, status, secret_hash, verification_code, requested_at)
    VALUES ('8a6f5e4d-3c2b-4a1f-8e9d-c8b7a6958473', 'iPhone 17', '${kind}',
      ${platform === null ? "NULL" : `'${platform}'`}, 'pending', 'd4', '377 200',
      '2026-12-06T09:00:00.000Z')`;

it("an upgrade keeps every desktop and browser client unchanged, without a platform", () => {
  // Arrange
  const { database, clients } = upgradedWithClients();
  const before = clients();

  // Act
  apply(database, PHONE_CLIENTS);

  // Assert
  expect(clients()).toStrictEqual(before);
  expect(before).toHaveLength(3);
  expect(
    database
      .prepare("SELECT platform FROM client_grants")
      .all()
      .map((row) => row.platform),
  ).toStrictEqual([null, null, null]);
  database.close();
});

it("after the upgrade the client table stores a phone with its platform", () => {
  // Arrange
  const { database } = upgradedWithClients();
  apply(database, PHONE_CLIENTS);

  // Act
  database.exec(phone("phone", "ios"));

  // Assert
  expect({
    ...database.prepare("SELECT kind, platform FROM client_grants WHERE label = 'iPhone 17'").get(),
  }).toStrictEqual({ kind: "phone", platform: "ios" });
  database.close();
});

it.for([
  ["a phone without a platform", phone("phone", null)],
  ["a phone on an unknown platform", phone("phone", "windows")],
  ["a desktop with a platform", phone("desktop", "android")],
] as const)("after the upgrade the client table refuses %s", ([_case, insert]) => {
  // Arrange
  const { database } = upgradedWithClients();
  apply(database, PHONE_CLIENTS);

  // Act
  const write = () => database.exec(insert);

  // Assert
  expect(write).toThrow(/CHECK constraint failed/);
  database.close();
});
