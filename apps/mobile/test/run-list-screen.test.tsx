import "nitro-ui-testing-library/vitest-setup";
import { render, screen } from "nitro-ui-testing-library";
import { Text } from "nitro-ui-renderer";
import { expect, test } from "vite-plus/test";
import { RunListScreen } from "../src/components/RunListScreen.tsx";

const show = (list: { fetchedAt: string | null; empty: string | null; error?: string }) =>
  render(
    <RunListScreen
      title="Runs"
      error={list.error ?? null}
      newRun={() => undefined}
      server={{ unreachable: false, fetchedAt: list.fetchedAt, retry: () => undefined }}
      empty={list.empty}
      total={1}
    >
      {() => <Text>A Run</Text>}
    </RunListScreen>,
  );

test("a list that has not loaded yet does not say it is empty", async () => {
  // Act
  await show({ fetchedAt: null, empty: "No Runs yet" });

  // Assert
  expect(screen.queryByText("No Runs yet")).toBeNull();
});

test("a loaded list without Runs says so", async () => {
  // Act
  await show({ fetchedAt: "2026-12-06T10:00:00.000Z", empty: "No Runs yet" });

  // Assert
  expect(screen.getByText("No Runs yet")).toBeMounted();
  expect(screen.queryByText("A Run")).toBeNull();
});

test("a loaded list shows its Runs", async () => {
  // Act
  await show({ fetchedAt: "2026-12-06T10:00:00.000Z", empty: null });

  // Assert
  expect(screen.getByText("A Run")).toBeMounted();
});

test("a first load that failed shows the reason instead of a spinner", async () => {
  // Act
  await show({ fetchedAt: null, empty: "No Runs yet", error: "The host closed the connection." });

  // Assert
  expect(screen.getByText("The host closed the connection.")).toBeMounted();
  expect(screen.queryByText("No Runs yet")).toBeNull();
});
