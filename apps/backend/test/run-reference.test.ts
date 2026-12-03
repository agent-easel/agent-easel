import { expect, it } from "@effect/vitest";
import { parseRunReference, referenceOf } from "../src/runner/run-reference.ts";

it.each([
  ["EASEL-12", 12, "prefixed", "12"],
  ["#EASEL-12", 12, "prefixed", "12"],
  ["  easel-12 ", 12, "prefixed", "12"],
  ["EASEL-0012", 12, "prefixed", "0012"],
  ["12", 12, "bare", "12"],
  ["#12", 12, "prefixed", "12"],
  ["EASEL-0000000000000012", 12, "prefixed", "0000000000000012"],
  ["0012", 12, "bare", "0012"],
  ["EASEL-9007199254740991", Number.MAX_SAFE_INTEGER, "prefixed", "9007199254740991"],
])("%j identifies Run %i and preserves its form", (input, number, form, digits) => {
  // Arrange
  const expected = { number, form, digits };

  // Act
  const reference = parseRunReference(input);

  // Assert
  expect(reference).toStrictEqual(expected);
});

it.each([
  "EASEL18",
  "EASEL 18",
  "E-18",
  "R-18",
  "GH-18",
  "run-18",
  "Run 18",
  "EASEL-",
  "EASEL-1a",
  "EASEL-9007199254740992",
  "",
])("%j is not a Run reference", (input) => {
  // Act
  const reference = parseRunReference(input);

  // Assert
  expect(reference).toBeNull();
});

it.each([
  { input: "EASEL-7", expected: { number: 7 } },
  { input: " run_abc ", expected: { id: "run_abc" } },
  { input: "EASEL-9007199254740992", expected: { id: "EASEL-9007199254740992" } },
])("lookup uses the Run number or id for $input", ({ input, expected }) => {
  // Act
  const target = referenceOf(input);

  // Assert
  expect(target).toStrictEqual(expected);
});
