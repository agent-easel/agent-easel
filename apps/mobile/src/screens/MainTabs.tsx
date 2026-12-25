import type { ScreenHeaderAction } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { createBottomTabNavigator, createStackNavigator } from "nitro-ui-navigation";
import type { ReactNode } from "react";
import bell from "../assets/icons/bell.svg";
import history from "../assets/icons/history.svg";
import workflow from "../assets/icons/workflow.svg";
import { ControlIcon } from "../components/icons.ts";
import { barOptions } from "./bar-options.ts";
import { ConnectionScreen } from "./ConnectionScreen.tsx";
import { InboxScreen } from "../inbox/InboxScreen.tsx";
import { NewRunScreen } from "../runs/NewRunScreen.tsx";
import { RunDetailScreen } from "../runs/RunDetailScreen.tsx";
import { RunSearchScreen } from "../runs/RunSearchScreen.tsx";
import { SubflowTimelineScreen } from "../runs/SubflowTimelineScreen.tsx";
import { RunsScreen } from "../runs/RunsScreen.tsx";
import { Color } from "../theme/tokens.ts";
import { LibraryStack } from "./library/LibraryStack.tsx";
import type { RunRoutes } from "./run-routes.ts";

type TabName = "Inbox" | "Runs" | "Library" | "Search";

const ios = Platform.OS === "ios";

const SETTINGS_ACTION: ScreenHeaderAction = {
  id: "settings",
  label: "Settings",
  ...ControlIcon.settings,
};

const RUNS_ACTIONS: ScreenHeaderAction[] = ios
  ? []
  : [{ id: "search", label: "Search", ...ControlIcon.search }];

const INBOX_ACTIONS: ScreenHeaderAction[] = ios
  ? [
      SETTINGS_ACTION,
      { id: "new-run", label: "New Run", ...ControlIcon.newRun, tintColor: Color.primary },
    ]
  : [...RUNS_ACTIONS, SETTINGS_ACTION];

const Tab = createBottomTabNavigator<Record<TabName, undefined>>();

const RunStack = createStackNavigator<RunRoutes>();

function RunTabRoot({ list }: { readonly list?: RunTabList }) {
  return (
    <RunStack.Navigator screenOptions={barOptions()}>
      {list ? (
        <RunStack.Screen name={list.name} options={barOptions(list.title)}>
          {list.screen}
        </RunStack.Screen>
      ) : null}
      <RunStack.Screen name="RunSearch" options={barOptions("Search")}>
        {() => <RunSearchScreen />}
      </RunStack.Screen>
      <RunStack.Screen name="RunDetail" options={barOptions("Run")}>
        {() => <RunDetailScreen />}
      </RunStack.Screen>
      <RunStack.Screen name="Connection" options={barOptions("Connection")}>
        {() => <ConnectionScreen />}
      </RunStack.Screen>
      <RunStack.Screen name="SubflowTimeline" options={barOptions("Subflow")}>
        {() => <SubflowTimelineScreen />}
      </RunStack.Screen>
      <RunStack.Screen
        name="NewRun"
        options={{
          ...barOptions("New Run"),
          presentation: "modal",
          sheetAllowedDetents: [0.9],
          sheetGrabberVisible: ios,
        }}
      >
        {() => <NewRunScreen />}
      </RunStack.Screen>
    </RunStack.Navigator>
  );
}

type RunTabList = {
  readonly name: "InboxList" | "RunsList";
  readonly title: string;
  readonly screen: () => ReactNode;
};

const InboxTab = () => (
  <RunTabRoot
    list={{
      name: "InboxList",
      title: "Inbox",
      screen: () => <InboxScreen actions={INBOX_ACTIONS} />,
    }}
  />
);

const RunsTab = () => (
  <RunTabRoot
    list={{ name: "RunsList", title: "Runs", screen: () => <RunsScreen actions={RUNS_ACTIONS} /> }}
  />
);

const SearchTab = () => <RunTabRoot />;

export function MainTabs() {
  return (
    <Tab.Navigator>
      <Tab.Screen
        name="Inbox"
        component={InboxTab}
        options={{ tabBarIcon: Platform.select({ ios: { sfSymbol: "bell" }, android: bell }) }}
      />
      <Tab.Screen
        name="Runs"
        component={RunsTab}
        options={{
          tabBarIcon: Platform.select({
            ios: { sfSymbol: "clock.arrow.circlepath" },
            android: history,
          }),
        }}
      />
      <Tab.Screen
        name="Library"
        component={LibraryStack}
        options={{
          tabBarIcon: Platform.select({ ios: { sfSymbol: "flowchart" }, android: workflow }),
        }}
      />
      {ios ? (
        <Tab.Screen name="Search" component={SearchTab} options={{ tabBarRole: "search" }} />
      ) : null}
    </Tab.Navigator>
  );
}
