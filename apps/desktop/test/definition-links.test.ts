import { expect, it } from "vite-plus/test";
import { definitionLink, parseDefinitionLink } from "@agent-easel/contracts";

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
  expect(parseDefinitionLink(link.url)).toEqual(link.target);
  expect(link.label).toBe("Review · Flow · Project My clone");
});

it.each([
  "agenteasel://open/v1/flow/f?serverId=s",
  "agenteasel://open/v1/flow/f?serverId=s&projectId=&projectId=p",
  "agenteasel://open/v1/flow/f?serverId=s&projectId=&token=secret",
  "agenteasel://open/v1/flow/f?serverId=s&projectId=#start",
  "agenteasel://user@open/v1/flow/f?serverId=s&projectId=",
  "agenteasel://open:42/v1/flow/f?serverId=s&projectId=",
  "agenteasel://open/v2/flow/f?serverId=s&projectId=",
  "agenteasel://open/v1/flow/%ZZ?serverId=s&projectId=",
  "agenteasel://open/v1/flow/%00?serverId=s&projectId=",
  "agenteasel://open/v1/flow/new?serverId=s&projectId=",
  "agenteasel://pair?token=secret",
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
