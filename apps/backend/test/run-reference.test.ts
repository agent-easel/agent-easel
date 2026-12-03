import { expect, it } from "@effect/vitest";
import { referenceOf } from "../src/runner/run-reference.ts";
import { parseRunReference } from "@agent-easel/contracts";

it.each([
  { input: "EASEL-12", form: "prefixed", digits: "12" },
  { input: "#EASEL-12", form: "prefixed", digits: "12" },
  { input: "  easel-12 ", form: "prefixed", digits: "12" },
  { input: "EASEL-0012", form: "prefixed", digits: "0012" },
  { input: "12", form: "bare", digits: "12" },
  { input: "#12", form: "prefixed", digits: "12" },
  { input: "EASEL-0000000000000012", form: "prefixed", digits: "0000000000000012" },
  { input: "0012", form: "bare", digits: "0012" },
])("$input is Run 12 written in the $form form", ({ input, form, digits }) => {
  expect(parseRunReference(input)).toStrictEqual({ number: 12, form, digits });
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
  "",
])("%j is not a Run reference", (input) => {
  expect(parseRunReference(input)).toBeNull();
  expect(referenceOf(input)).toStrictEqual({ id: input.trim() });
});

it("a reference resolves to the Run number and any other text to a Run id", () => {
  expect(referenceOf("EASEL-7")).toStrictEqual({ number: 7 });
  expect(referenceOf("run_abc")).toStrictEqual({ id: "run_abc" });
});
