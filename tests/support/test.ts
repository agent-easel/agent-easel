import type { TestOptions } from "e2e";
import { test as web } from "@e2e-dev/web";
import { fixtureHandles, resetFixture, type Fixture } from "./fixture/handle.ts";

/**
 * Every journey's `test`: the fixture returns to its start-of-journey baseline before the
 * journey's hooks run, and `fixture` holds its typed handles.
 */
const journey = web.extend<{ fixture: Fixture }>({
  fixture: [
    async ({ app }, use) => {
      await resetFixture(app);
      await use(fixtureHandles(app));
    },
    { auto: true },
  ],
});

type JourneyFn = Parameters<typeof journey.only>[1];

const desktopOnly = { platforms: ["web"] } satisfies TestOptions;

function registerJourney(title: string, fn: JourneyFn): void {
  journey(title, desktopOnly, fn);
}

export const test = Object.assign(registerJourney, { beforeEach: journey.beforeEach });

export const { beforeEach, afterEach } = journey;
