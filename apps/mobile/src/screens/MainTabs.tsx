import { ScreenHeader, type ScreenHeaderAction } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { createBottomTabNavigator, createStackNavigator } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import bell from "../assets/icons/bell.svg";
import history from "../assets/icons/history.svg";
import search from "../assets/icons/search.svg";
import workflow from "../assets/icons/workflow.svg";
import { Color } from "../theme/tokens.ts";
import { LibraryStack } from "./library/LibraryStack.tsx";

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

function tabStack(title: Exclude<TabName, "Library">, actions: ScreenHeaderAction[]) {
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

const InboxStack = tabStack("Inbox", INBOX_ACTIONS);
const RunsStack = tabStack("Runs", TAB_ACTIONS);
const SearchStack = tabStack("Search", []);

export function MainTabs() {
  return (
    <Tab.Navigator>
      <Tab.Screen
        name="Inbox"
        component={InboxStack}
        options={{ tabBarIcon: Platform.select({ ios: { sfSymbol: "bell" }, android: bell }) }}
      />
      <Tab.Screen
        name="Runs"
        component={RunsStack}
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
        <Tab.Screen name="Search" component={SearchStack} options={{ tabBarRole: "search" }} />
      ) : null}
    </Tab.Navigator>
  );
}
