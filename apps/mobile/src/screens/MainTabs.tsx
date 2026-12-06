import { Platform } from "nitro-ui-core";
import { createBottomTabNavigator, createStackNavigator } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import bell from "../assets/icons/bell.svg";
import history from "../assets/icons/history.svg";
import workflow from "../assets/icons/workflow.svg";
import { Color } from "../theme/tokens.ts";

const TABS = ["Inbox", "Runs", "Library"] as const;

const Tab = createBottomTabNavigator<Record<(typeof TABS)[number], undefined>>();

function Placeholder() {
  return <View layout={{ flex: 1 }} style={{ background: Color.background }} />;
}

function tabStack(title: string) {
  const Stack = createStackNavigator<Record<string, undefined>>();
  return function TabStack() {
    return (
      <Stack.Navigator screenOptions={{ headerTintColor: Color.foreground }}>
        <Stack.Screen name={title} component={Placeholder} options={{ title }} />
      </Stack.Navigator>
    );
  };
}

const InboxStack = tabStack("Inbox");
const RunsStack = tabStack("Runs");
const LibraryStack = tabStack("Library");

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
    </Tab.Navigator>
  );
}
