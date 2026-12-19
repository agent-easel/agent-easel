import { expect, it } from "vite-plus/test";
import { routeDelivery } from "../src/route-delivery.ts";

it("keeps the latest external route behind the connection gate and delivers it once when ready", () => {
  // Arrange
  const delivery = routeDelivery();
  delivery.receive({ kind: "link", url: "first" });
  delivery.receive({ kind: "link", url: "latest" });
  const received: unknown[] = [];
  // Act
  const unsubscribe = delivery.subscribe((route) => received.push(route));
  // Assert
  expect(received).toEqual([{ kind: "link", url: "latest" }]);
  unsubscribe();
  delivery.receive({ kind: "link", url: "while disconnected" });
  const close = delivery.subscribe((route) => received.push(route));
  expect(received).toEqual([
    { kind: "link", url: "latest" },
    { kind: "link", url: "while disconnected" },
  ]);
  close();
  delivery.subscribe((route) => received.push(route));
  expect(received).toHaveLength(2);
});
