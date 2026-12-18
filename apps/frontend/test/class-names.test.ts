import { expect, it } from "vite-plus/test";
import { cn } from "../src/lib/utils.ts";

it("a design-system font size keeps the color it is combined with", () => {
  // Arrange
  const variant = "text-2xs text-link";

  // Act
  const classes = cn(variant, "text-label");

  // Assert
  expect(classes).toBe("text-link text-label");
});

it("the step chip keeps its 8.5 px font token alongside its urgency color", () => {
  // Arrange
  const size = "text-step-chip";

  // Act
  const classes = cn(size, "text-attention");

  // Assert
  expect(classes).toBe("text-step-chip text-attention");
});
