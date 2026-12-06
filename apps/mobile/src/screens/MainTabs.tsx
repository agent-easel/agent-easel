import { ScreenHeader, type ScreenHeaderAction } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { createBottomTabNavigator, createStackNavigator } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import type { ReactNode } from "react";
import { InboxScreen } from "../inbox/InboxScreen.tsx";
import bell from "../assets/icons/bell.svg";
import history from "../assets/icons/history.svg";
import search from "../assets/icons/search.svg";
import workflow from "../assets/icons/workflow.svg";
import { RunDetailScreen } from "../runs/RunDetailScreen.tsx";
import { RunSearchScreen } from "../runs/RunSearchScreen.tsx";
import { RunsScreen } from "../runs/RunsScreen.tsx";
import { Color } from "../theme/tokens.ts";
import type { RunRoutes } from "./run-routes.ts";

type TabName = "Inbox" | "Runs" | "Library" | "Search";

const ios = Platform.OS === "ios";

const SEARCH_ACTION: ScreenHeaderAction = { id: "search", label: "Search", icon: search };

const INBOX_ACTIONS: ScreenHeaderAction[] = ios
  ? [
      { id: "settings", label: "Settings", sfSymbol: "gearshape" },
      { id: "new-run", label: "New Run", sfSymbol: "plus", tintColor: Color.primary },
    ]
  : [SEARCH_ACTION];

const TAB_ACTIONS: ScreenHeaderAction[] = ios ? [] : [SEARCH_ACTION];

const Tab = createBottomTabNavigator<Record<TabName, undefined>>();

const RunStack = createStackNavigator<RunRoutes>();

function runScreenOptions(title: string) {
  return { title, headerShown: ios, headerTintColor: Color.foreground };
}

function tabStack(title: TabName, actions: ScreenHeaderAction[]) {
  const Stack = createStackNavigator<Record<string, undefined>>();
  function TabRoot() {
    return (
      <View layout={{ flex: 1 }} style={{ background: Color.background }}>
        <ScreenHeader title={title} largeTitle tintColor={Color.foreground} actions={actions} />
      </View>
    );
  }
  return function TabStack() {
    return (
      <Stack.Navigator screenOptions={{ headerShown: ios, headerTintColor: Color.foreground }}>
        <Stack.Screen name={title} component={TabRoot} options={{ title }} />
      </Stack.Navigator>
    );
  };
}

function RunTabRoot({ list }: { readonly list?: RunTabList }) {
  return (
    <RunStack.Navigator screenOptions={{ headerShown: ios, headerTintColor: Color.foreground }}>
      {list ? (
        <RunStack.Screen name={list.name} options={runScreenOptions(list.title)}>
          {list.screen}
        </RunStack.Screen>
      ) : null}
      <RunStack.Screen name="RunSearch" options={runScreenOptions("Search Runs")}>
        {() => <RunSearchScreen />}
      </RunStack.Screen>
      <RunStack.Screen name="RunDetail" options={runScreenOptions("Run")}>
        {() => <RunDetailScreen />}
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
    list={{ name: "RunsList", title: "Runs", screen: () => <RunsScreen actions={TAB_ACTIONS} /> }}
  />
);

const SearchTab = () => <RunTabRoot />;

const LibraryStack = tabStack("Library", TAB_ACTIONS);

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
          tabBarIcon: Platform.select({ ios: { sfSymbol: "square.on.square" }, android: workflow }),
        }}
      />
      {ios ? (
        <Tab.Screen name="Search" component={SearchTab} options={{ tabBarRole: "search" }} />
      ) : null}
    </Tab.Navigator>
  );
}
