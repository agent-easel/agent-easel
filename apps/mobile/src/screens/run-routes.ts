import type { StackNavigationProp } from "nitro-ui-navigation";

export type RunRoutes = {
  InboxList: undefined;
  RunsList: undefined;
  RunSearch: undefined;
  RunDetail: { readonly runId: string };
  Connection: undefined;
  SubflowTimeline: { readonly runId: string; readonly scope: string };
};

export type RunStack = StackNavigationProp<RunRoutes>;
