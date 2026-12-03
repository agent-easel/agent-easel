import { Play } from "lucide-react";
import { expect, it } from "vite-plus/test";
import type { AgentDefinition } from "@agent-easel/contracts";
import {
  paletteCatalog,
  paletteMatchesQuery,
  type PaletteItem,
} from "../src/command-palette-items.ts";

const run: PaletteItem = {
  id: "run",
  kind: "run",
  number: 13,
  label: "Implement search",
  icon: Play,
  keywords: "run Project",
  run: () => undefined,
};

it.each(["EASEL-13", "easel-13", "#EASEL-13", " EASEL-13 ", "13", "#13"])(
  "the Run reference %j finds that Run",
  (query) => {
    // Act
    const matches = paletteMatchesQuery(run, query);

    // Assert
    expect(matches).toBe(true);
  },
);

it.each(["EASEL-0013", "0013", "#0013", "EASEL-0000000000000013"])(
  "the leading-zero reference %j finds Run 13",
  (query) => {
    // Act
    const matches = paletteMatchesQuery(run, query);

    // Assert
    expect(matches).toBe(true);
  },
);

it.each(["EASEL13", "EASEL 13", "E-13", "R-13", "GH-13", "run-13", "Run 13"])(
  "%j is not a Run reference",
  (query) => {
    // Act
    const matches = paletteMatchesQuery(run, query);

    // Assert
    expect(matches).toBe(false);
  },
);

it("a bare number does not find Runs with that number as a prefix", () => {
  // Arrange
  const other = { ...run, number: 130 };

  // Act
  const matches = paletteMatchesQuery(other, "13");

  // Assert
  expect(matches).toBe(false);
});

it.each([
  { digits: "9007199254740991", number: Number.MAX_SAFE_INTEGER, expected: true },
  { digits: "9007199254740993", number: Number.MAX_SAFE_INTEGER + 1, expected: false },
])(
  "EASEL-$digits matches Run $number only within the safe integer range",
  ({ digits, number, expected }) => {
    // Arrange
    const item = { ...run, number };

    // Act
    const matches = paletteMatchesQuery(item, `EASEL-${digits}`);

    // Assert
    expect(matches).toBe(expected);
  },
);

it("a prefixed Run reference does not find Runs with that number as a prefix", () => {
  // Arrange
  const other = { ...run, number: 130 };

  // Act
  const matches = paletteMatchesQuery(other, "EASEL-13");

  // Assert
  expect(matches).toBe(false);
});

it("a Run-number query excludes other Runs with the digits in their titles", () => {
  // Arrange
  const other = { ...run, number: 31, label: "Fix issue 13" };

  // Act
  const matches = paletteMatchesQuery(other, "13");

  // Assert
  expect(matches).toBe(false);
});

it("an absent Run number does not become searchable as null", () => {
  // Arrange
  const older = { ...run, number: null };

  // Act
  const matches = paletteMatchesQuery(older, "null");

  // Assert
  expect(matches).toBe(false);
});

it("a Studio scope that is resynchronizing keeps its cached items without a loading message", () => {
  // Arrange
  const agent = { id: "agent", name: "Reviewer" } as AgentDefinition;
  const navigation = { value: [], synchronized: true, error: null };
  const studio = {
    value: { agents: [agent], flows: [], triggers: [] },
    synchronized: false,
    error: null,
  };

  // Act
  const catalog = paletteCatalog(navigation, studio);

  // Assert
  expect(catalog.loading).toStrictEqual([]);
  expect(catalog.agents).toStrictEqual([agent]);
});
