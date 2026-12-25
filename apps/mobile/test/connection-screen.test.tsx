import "nitro-ui-testing-library/vitest-setup";
import { act, render, screen } from "nitro-ui-testing-library";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { PairingContext } from "../src/access/pairing-context.ts";
import { ConnectionScreen } from "../src/screens/ConnectionScreen.tsx";
import { Host } from "./support/host.ts";
import { LAN, PINNED, pairApproved, settled } from "./support/pairing-harness.ts";

const confirm = vi.hoisted(() => vi.fn<() => Promise<boolean>>());

vi.mock("app-platformchrome", async (original) => ({
  ...(await original<typeof import("app-platformchrome")>()),
  confirmDestructive: confirm,
}));
vi.mock("nitro-ui-navigation", () => ({ useNavigation: () => ({ goBack: () => undefined }) }));
vi.mock("../src/connection/use-connection-check.ts", () => ({
  useConnectionCheck: () => ({ reachable: true, version: "1.0.0" }),
}));

const FAILED = "Couldn’t disconnect this phone. Try again.";

beforeEach(() => confirm.mockReset());

async function showConnection() {
  const host = new Host().listen(LAN, PINNED);
  const { pairing } = await pairApproved(host);
  await render(
    <PairingContext value={pairing}>
      <ConnectionScreen />
    </PairingContext>,
  );
  const disconnect = () =>
    act(async () => {
      const [row] = screen.container.queryAll(({ props }) => typeof props.onPress === "function");
      if (!row) throw new Error("The Connection screen has no Disconnect row.");
      (row.props as { onPress: () => void }).onPress();
      await settled();
      await settled();
    });
  return { host, pairing, disconnect };
}

test("cancelling the confirmation keeps the phone connected", async () => {
  // Arrange
  confirm.mockResolvedValue(false);
  const { pairing, disconnect } = await showConnection();

  // Act
  await disconnect();

  // Assert
  expect(pairing.state.step).toBe("paired");
  expect(screen.queryByText(FAILED)).toBeNull();
});

test("a confirmed disconnect ends this phone's access", async () => {
  // Arrange
  confirm.mockResolvedValue(true);
  const { host, pairing, disconnect } = await showConnection();

  // Act
  await disconnect();

  // Assert
  expect(pairing.state.step).toBe("idle");
  expect(host.storedCredential()).toBeUndefined();
});

test("a disconnect that fails says so and keeps the phone connected", async () => {
  // Arrange
  confirm.mockResolvedValue(true);
  const { host, pairing, disconnect } = await showConnection();
  vi.spyOn(host, "forget").mockRejectedValue(new Error("Keystore is locked."));

  // Act
  await disconnect();

  // Assert
  expect(screen.getByText(FAILED)).toBeMounted();
  expect(pairing.state.step).toBe("paired");
});

test("a failed disconnect can be tried again", async () => {
  // Arrange
  confirm.mockResolvedValue(true);
  const { host, pairing, disconnect } = await showConnection();
  vi.spyOn(host, "forget").mockRejectedValueOnce(new Error("Keystore is locked."));
  await disconnect();

  // Act
  await disconnect();

  // Assert
  expect(pairing.state.step).toBe("idle");
});
