import { NavigationContainer, createStackNavigator } from "nitro-ui-navigation";
import { Appearance } from "nitro-ui-renderer";
import { ConnectScreen } from "./screens/ConnectScreen.tsx";
import { MainTabs } from "./screens/MainTabs.tsx";

Appearance.setColorScheme("dark");

type Routes = { Connect: undefined; Main: undefined };

const Root = createStackNavigator<Routes>();

export function App() {
  return (
    <NavigationContainer>
      <Root.Navigator initialRouteName="Connect" screenOptions={{ headerShown: false }}>
        <Root.Screen name="Connect" component={ConnectScreen} />
        <Root.Screen name="Main" component={MainTabs} />
      </Root.Navigator>
    </NavigationContainer>
  );
}
