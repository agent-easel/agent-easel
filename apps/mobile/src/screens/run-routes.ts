import type { StackNavigationProp } from "nitro-ui-navigation";
import type { NewRunParams } from "../runs/NewRunScreen.tsx";

export type RunRoutes = {
  InboxList: undefined;
  RunsList: undefined;
  RunSearch: undefined;
  RunDetail: { readonly runId: string };
  Connection: undefined;
  SubflowTimeline: { readonly runId: string; readonly scope: string };
  NewRun: NewRunParams | undefined;
};

export type RunStack = StackNavigationProp<RunRoutes>;
