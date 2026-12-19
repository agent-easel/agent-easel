import { expect, it } from "vite-plus/test";
import {
  definitionLink,
  desktopLinkMaxLength,
  flowBlockLink,
  parseDefinitionLink,
  SUBFLOW_EXPANDED_BLOCKS_LIMIT,
} from "@agent-easel/contracts";
import { definitionActivityRoute } from "../src/definition-links.ts";

it.each([
  [33, "p"],
  [SUBFLOW_EXPANDED_BLOCKS_LIMIT, "p"],
  [SUBFLOW_EXPANDED_BLOCKS_LIMIT, "界"],
] as const)(
  "depth %i retains full-size %s placement IDs and every Flow UUID through native delivery",
  (depth, character) => {
    // Arrange
    const placementFlowIds = Array.from(
      { length: depth },
      (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );
    const target = {
      kind: "flow-block",
      id: "root",
      serverId: "server",
      projectId: null,
      blockId: "review",
      blockFlowId: placementFlowIds.at(-1)!,
      placementPath: Array.from({ length: depth }, () => character.repeat(200)),
      placementFlowIds,
      blockName: "Review",
    } as const;
    // Act
    const link = flowBlockLink(target, "Root", []);
    const delivered = definitionActivityRoute("NSUserActivityTypeBrowsingWeb", {
      webpageURL: link.url,
    });
    // Assert
    expect(link.url.length).toBeGreaterThan(8192);
    expect(link.url.length).toBeLessThanOrEqual(desktopLinkMaxLength);
    expect(delivered).toEqual({ kind: "link", url: link.url });
    expect(parseDefinitionLink(link.url)).toEqual(target);
  },
);

it("native intake and parser enforce the same finite wire ceiling without retaining an oversized payload", () => {
  // Arrange
  const prefix = "https://agenteasel.app/open#";
  const atLimit = prefix + "x".repeat(desktopLinkMaxLength - prefix.length);
  const overLimit = atLimit + "x";
  // Act
  const admitted = definitionActivityRoute("NSUserActivityTypeBrowsingWeb", {
    webpageURL: atLimit,
  });
  const rejected = definitionActivityRoute("NSUserActivityTypeBrowsingWeb", {
    webpageURL: overLimit,
  });
  // Assert
  expect(admitted).toEqual({ kind: "link", url: atLimit });
  expect(parseDefinitionLink(atLimit)).toBeNull();
  expect(rejected).toEqual({ kind: "link", url: "" });
  expect(parseDefinitionLink(overLimit)).toBeNull();
  expect(
    definitionActivityRoute("NSUserActivityTypeBrowsingWeb", {
      webpageURL: `https://other.invalid/#${overLimit}`,
    }),
  ).toBeNull();
});

it("native intake also bounds a raw Unicode URL that expands beyond the encoded ceiling", () => {
  // Arrange
  const url =
    "https://agenteasel.app/open#v1/flow/f?serverId=s&projectId=&name=" + "界".repeat(500_000);
  // Act
  const route = definitionActivityRoute("NSUserActivityTypeBrowsingWeb", { webpageURL: url });
  // Assert
  expect(url.length).toBeLessThan(desktopLinkMaxLength);
  expect(new URL(url).href.length).toBeGreaterThan(desktopLinkMaxLength);
  expect(route).toEqual({ kind: "link", url: "" });
  expect(parseDefinitionLink(url)).toBeNull();
});

it.each(["new", "flow-input", ".", "..", "review/👩‍👩‍👧‍👦", "a\u0000b", "x".repeat(200)])(
  "saved Block identity %s survives the navigation contract",
  (blockId) => {
    // Arrange
    const target = {
      kind: "run-block",
      id: "run",
      serverId: "s",
      projectId: "p",
      blockId,
      invocationId: null,
    } as const;
    // Act
    const link = definitionLink(target, "Review");
    // Assert
    expect(parseDefinitionLink(link.url)).toEqual(target);
  },
);

it("a readable Block name can contain Unicode joiners", () => {
  // Arrange
  const target = {
    kind: "flow-block",
    id: "flow",
    serverId: "s",
    projectId: null,
    blockId: "new",
    blockFlowId: "flow",
    placementPath: [],
    placementFlowIds: [],
    blockName: "Review 👩‍👩‍👧‍👦",
  } as const;
  // Act
  const link = flowBlockLink(target, "Flow", []);
  // Assert
  expect(parseDefinitionLink(link.url)).toEqual(target);
});

it.each([
  "v1/unsupported/../flow/f",
  "v1/unsupported/%2e%2e/flow/f",
  "v1/./flow/f",
  "v1/%2e/flow/f",
  "v1\\flow\\f",
  "v1/flow/f/../f",
  "v1/flow/f/%2e%2e/f",
])("rejects a malformed fragment path before URL normalization: %s", (path) => {
  // Arrange
  const url = `https://agenteasel.app/open#${path}?serverId=s&projectId=`;
  // Act
  const target = parseDefinitionLink(url);
  // Assert
  expect(target).toBeNull();
});

it.each([null, "invocation/2"])(
  "a historical Block link binds its Run and invocation %s",
  (invocationId) => {
    // Arrange
    const target = {
      kind: "run-block",
      id: "run/one",
      serverId: "server-1",
      projectId: "project-2",
      blockId: "block/one",
      invocationId,
    } as const;
    // Act
    const link = definitionLink(target, "EASEL-18 · Review · Code review", "My clone");
    // Assert
    expect(parseDefinitionLink(link.url)).toEqual(target);
    expect(link.label).toBe("EASEL-18 · Review · Code review · Run Block · Project My clone");
    expect(link.url.split("#")[0]).toBe("https://agenteasel.app/open");
  },
);

it("a Run link preserves its exact execution and Project using the shared private transport", () => {
  // Arrange
  const target = {
    kind: "run",
    id: "run/one",
    serverId: "server-1",
    projectId: "project-2",
  } as const;
  // Act
  const link = definitionLink(target, "EASEL-18 · Review", "My clone");
  // Assert
  expect(link.url).toBe(
    "https://agenteasel.app/open#v1/run/run%2Fone?serverId=server-1&projectId=project-2",
  );
  expect(link.label).toBe("EASEL-18 · Review · Run · Project My clone");
  expect(parseDefinitionLink(link.url)).toEqual(target);
  expect(
    parseDefinitionLink("https://agenteasel.app/open#v1/run/r?serverId=s&projectId="),
  ).toBeNull();
});

it("Block links preserve reserved identities and exact nested placement through native delivery", () => {
  // Arrange
  const target = {
    kind: "flow-block",
    id: "parent/☃",
    serverId: "server",
    projectId: null,
    blockId: "review/1",
    blockFlowId: "leaf",
    placementPath: ["second/placement", "nested"],
    placementFlowIds: ["intermediate", "leaf"],
    blockName: "Security review",
  } as const;
  const link = flowBlockLink(target, "Parent", ["Second", "Nested"]);
  // Act
  const delivered = definitionActivityRoute("NSUserActivityTypeBrowsingWeb", {
    webpageURL: link.url,
  });
  // Assert
  expect(delivered).toEqual({ kind: "link", url: link.url });
  expect(parseDefinitionLink(link.url)).toEqual(target);
  expect(link.url.split("#")[0]).toBe("https://agenteasel.app/open");
  expect(parseDefinitionLink(link.url.replace("blockId=review%2F1", "blockId=%FF"))).toBeNull();
  expect(parseDefinitionLink(`${link.url}&blockId=other`)).toBeNull();
  const deep = {
    ...target,
    placementPath: Array.from({ length: 33 }, () => "placement"),
    placementFlowIds: Array.from({ length: 33 }, () => "leaf"),
  };
  expect(parseDefinitionLink(flowBlockLink(deep, "Parent", []).url)).toEqual(deep);
});

it.each([
  ["placementPath", '["ok",4]'],
  ["placementPath", "{}"],
  ["placementFlowIds", '["unrelated"]'],
  ["placementFlowIds", "{}"],
  ["placementFlowIds", "[4]"],
  ["blockFlowId", "unrelated"],
  [
    "placementPath",
    JSON.stringify(Array.from({ length: SUBFLOW_EXPANDED_BLOCKS_LIMIT + 1 }, () => "x")),
  ],
  ["blockId", ""],
  ["blockName", "\u0000"],
  ["token", "secret"],
])("rejects malformed Block context %s=%s", (key, value) => {
  // Arrange
  const fragment = new URL(
    "https://fragment.invalid/v1/flow-block/root?serverId=server&projectId=&blockId=block&blockFlowId=root&placementPath=%5B%5D&placementFlowIds=%5B%5D&blockName=Review",
  );
  fragment.searchParams.set(key, value);
  // Act
  const target = parseDefinitionLink(
    `https://agenteasel.app/open#${fragment.pathname.slice(1)}${fragment.search}`,
  );
  // Assert
  expect(target).toBeNull();
});

it("the external navigation contract preserves identity and scope, not the readable name", () => {
  // Arrange
  const target = {
    kind: "flow",
    id: "flow/with space",
    serverId: "server-1",
    projectId: "project/2",
  } as const;
  // Act
  const link = definitionLink(target, "Review", "My clone");
  // Assert
  expect(link.url).toBe(
    "https://agenteasel.app/open#v1/flow/flow%2Fwith%20space?serverId=server-1&projectId=project%2F2",
  );
  expect(link.url.split("#")[0]).toBe("https://agenteasel.app/open");
  expect(parseDefinitionLink(link.url)).toEqual(link.target);
  expect(link.label).toBe("Review · Flow · Project My clone");
});

it.each([
  "https://agenteasel.app/open#v1/flow/f?serverId=s&projectId=p&blockId=b&invocationId=i",
  "https://agenteasel.app/open#v1/agent/a?serverId=s&projectId=p&blockId=b&invocationId=i",
  "https://agenteasel.app/open#v1/run/r?serverId=s&projectId=p&blockId=b&invocationId=i",
  "https://agenteasel.app/open#v1/flow-block/f?serverId=s&projectId=p&blockId=b&invocationId=i",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=p&blockId=b&blockFlowId=f&placementPath=%5B%5D&blockName=Review",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=p&blockId=b&invocationId=i&placementPath=%5B%5D",
  "https://agenteasel.app/open#v1/flow-block/f?serverId=s&projectId=p&blockId=b&blockFlowId=f&placementPath=%5B%5D&blockName=Review&invocationId=i",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=p&blockId=%FF&invocationId=i",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=p&blockId=b&invocationId=%FF",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=p&blockId=b",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=p&blockId=&invocationId=",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=&blockId=b&invocationId=i",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=p&blockId=b&invocationId=i&invocationId=j",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=p&blockId=b&invocationId=i&start=true",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=p&blockId=b&invocationId=new",
  "https://agenteasel.app/open#v1/run-block/r?serverId=s&projectId=p&blockId=b&invocationId=%00",
  "https://agenteasel.app/open#v1/run/r?serverId=s&projectId=",
  "https://agenteasel.app/open#v1/run/r?serverId=s&projectId=p&start=true",
  "https://agenteasel.app/open#v1/run/r?serverId=s&projectId=p&runId=other",
  "https://agenteasel.app/open#v1/run/r?serverId=s&projectId=p&blockId=b",
  "https://agenteasel.app/open#v1/run/new?serverId=s&projectId=p",
  "https://agenteasel.app/open#v1/run/%00?serverId=s&projectId=p",
  "https://agenteasel.app/open#v1/run/r?serverId=s&projectId=p&projectId=other",
  "https://agenteasel.app/open#v1/flow/f?serverId=s",
  "https://agenteasel.app/open#v1/flow/f?serverId=s&projectId=&projectId=p",
  "https://agenteasel.app/open#v1/flow/f?serverId=s&projectId=&token=secret",
  "https://agenteasel.app/open#v1/flow/f?serverId=s&projectId=#start",
  "https://user@agenteasel.app/open#v1/flow/f?serverId=s&projectId=",
  "https://agenteasel.app:42/open#v1/flow/f?serverId=s&projectId=",
  "https://agenteasel.app/open#v2/flow/f?serverId=s&projectId=",
  "https://agenteasel.app/open#v1/flow/%ZZ?serverId=s&projectId=",
  "https://agenteasel.app/open#v1/flow/%00?serverId=s&projectId=",
  "https://agenteasel.app/open#v1/flow/new?serverId=s&projectId=",
  "https://agenteasel.app/open?token=secret#v1/flow/f?serverId=s&projectId=",
  "https://agenteasel.app/other#v1/flow/f?serverId=s&projectId=",
  "https://agenteasel.app.evil.test/open#v1/flow/f?serverId=s&projectId=",
  "http://agenteasel.app/open#v1/flow/f?serverId=s&projectId=",
  "https://agenteasel.app/open#//evil.test/v1/flow/f?serverId=s&projectId=",
  "agenteasel://open/v1/flow/f?serverId=s&projectId=",
  "factory://app/studio/flows/f",
  "https://example.com/",
  "not a link",
])("rejects malformed or action-bearing target %s", (url) => {
  // Arrange
  const externalUrl = url;
  // Act
  const target = parseDefinitionLink(externalUrl);
  // Assert
  expect(target).toBeNull();
});

it("native browsing activity preserves the HTTPS fragment verbatim and leaves malformed owned targets for UI feedback", () => {
  // Arrange
  const url = "https://agenteasel.app/open#v1/agent/a%2F%E2%98%83?serverId=s&projectId=";
  // Act
  const route = definitionActivityRoute("NSUserActivityTypeBrowsingWeb", { webpageURL: url });
  const malformed = definitionActivityRoute("NSUserActivityTypeBrowsingWeb", {
    webpageURL: "https://agenteasel.app/open#not-a-target",
  });
  // Assert
  expect(route).toEqual({ kind: "link", url });
  expect(parseDefinitionLink(url)).toEqual({
    kind: "agent",
    id: "a/☃",
    serverId: "s",
    projectId: null,
  });
  expect(malformed).toEqual({ kind: "link", url: "https://agenteasel.app/open#not-a-target" });
});

it("an oversized owned activity yields bounded failure feedback instead of retaining the payload", () => {
  // Arrange
  const url = "https://agenteasel.app/open#" + "x".repeat(desktopLinkMaxLength);
  // Act
  const route = definitionActivityRoute("NSUserActivityTypeBrowsingWeb", { webpageURL: url });
  // Assert
  expect(route).toEqual({ kind: "link", url: "" });
});

it.each([
  { type: "another-activity", details: { webpageURL: "https://agenteasel.app/open#v1/flow/f" } },
  { type: "NSUserActivityTypeBrowsingWeb", details: { webpageURL: "https://elsewhere.test/open" } },
  {
    type: "NSUserActivityTypeBrowsingWeb",
    details: { webpageURL: "https://agenteasel.app/other" },
  },
  { type: "NSUserActivityTypeBrowsingWeb", details: { webpageURL: "agenteasel://open/v1/flow/f" } },
  { type: "NSUserActivityTypeBrowsingWeb", details: { webpageURL: 12 } },
  { type: "NSUserActivityTypeBrowsingWeb", details: null },
])("ignores an unrelated or invalid native activity: $type $details", ({ type, details }) => {
  // Arrange
  const activityType = type;
  // Act
  const route = definitionActivityRoute(activityType, details);
  // Assert
  expect(route).toBeNull();
});
