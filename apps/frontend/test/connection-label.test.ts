import { expect, it } from "vite-plus/test";
import { connectionLabel } from "../src/connection-label.ts";

it.each([
  ["agent", "Ready for review"],
  ["ending", "Shipped"],
] as const)("shows the named %s exit %s", (source, name) => {
  // Arrange
  const exit = { id: "exit", source, name };

  // Act
  const label = connectionLabel(exit);

  // Assert
  expect(label).toEqual({ text: name, struck: false });
});

it.each([
  ["wait", "", "after the wait"],
  ["join", "", "output"],
  ["continuation", "", "response"],
  ["agent", "", "Unnamed exit"],
  ["condition", "", "Unnamed output"],
] as const)("shows the %s output label %s as %s", (source, name, text) => {
  // Arrange
  const exit = { id: "output", source, name };

  // Act
  const label = connectionLabel(exit);

  // Assert
  expect(label).toEqual({ text, struck: false });
});

it.each([
  ["hidden", "Hidden review", "Hidden review"],
  ["removed", "", "stored-exit"],
] as const)("strikes through a %s exit", (unavailable, name, text) => {
  // Arrange
  const exit = { id: "stored-exit", source: "agent", name, unavailable } as const;

  // Act
  const label = connectionLabel(exit);

  // Assert
  expect(label).toEqual({ text, struck: true });
});

it("omits the label for a wire without an exit", () => {
  // Arrange
  const exit = null;

  // Act
  const label = connectionLabel(exit);

  // Assert
  expect(label).toBeNull();
});
