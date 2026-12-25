import "nitro-ui-testing-library/vitest-setup";
import { act, render, screen } from "nitro-ui-testing-library";
import { expect, test, vi } from "vite-plus/test";
import { ServerUnreachableBanner } from "../src/components/ServerUnreachableBanner.tsx";
import { nativeButton } from "./support/native-button.ts";

test("the offline banner offers Retry when data has never loaded", async () => {
  // Arrange
  const retry = vi.fn();
  await render(<ServerUnreachableBanner fetchedAt={null} onRetry={retry} />);

  // Act
  await act(() => nativeButton("Retry").onPress());

  // Assert
  expect(screen.getByText("Server unreachable")).toBeMounted();
  expect(screen.getByText("Nothing loaded yet")).toBeMounted();
  expect(retry).toHaveBeenCalledOnce();
});
