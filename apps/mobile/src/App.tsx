import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { DeviceAccess } from "app-deviceaccess";
import { NavigationContainer, createStackNavigator } from "nitro-ui-navigation";
import { Platform } from "nitro-ui-core";
import { Appearance } from "nitro-ui-renderer";
import { nativeServerAccess } from "./access/native-server-access.ts";
import { serverReachability } from "./access/native-offline.ts";
import { watchPairedReachability, watchPairedRejections } from "./access/paired-client.ts";
import { pairingScope } from "./access/pairing-scope.ts";
import { PairingContext } from "./access/pairing-context.ts";
import { PairingSession } from "./access/pairing-session.ts";
import { watchRecovery } from "./connection/retry-server.ts";
import { lastViewed } from "./inbox/native-last-viewed.ts";
import { ConnectScreen } from "./screens/ConnectScreen.tsx";
import { EnterAddressScreen } from "./screens/EnterAddressScreen.tsx";
import { MainTabs } from "./screens/MainTabs.tsx";
import { PairingScreen } from "./screens/PairingScreen.tsx";
import { ScanScreen } from "./screens/ScanScreen.tsx";
import { routeFor, type Routes } from "./screens/routes.ts";
import { Color } from "./theme/tokens.ts";

Appearance.setColorScheme("dark");

const Root = createStackNavigator<Routes>();

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

const session = new PairingSession(nativeServerAccess, { wait, scope: pairingScope });

watchPairedRejections((pairing) => session.credentialRejected(pairing));
watchPairedReachability(serverReachability.track);
watchRecovery();

function receiveLink(link: string) {
  if (session.state.step !== "paired") session.submit(link);
}

const subscribe = (listener: () => void) => session.subscribe(listener);
const isPaired = () => session.state.step === "paired";

export function App({ onReady }: { onReady: () => void }) {
  const [initialRoute, setInitialRoute] = useState<keyof Routes>();
  const paired = useSyncExternalStore(subscribe, isPaired);

  useEffect(() => {
    void session
      .restore()
      .catch(() => undefined)
      .then(() => lastViewed.sync().catch(() => undefined))
      .then(() => {
        setInitialRoute(routeFor(session.state) ?? "Connect");
        const pending = DeviceAccess.takeLink();
        if (pending) receiveLink(pending);
        DeviceAccess.setLinkListener(receiveLink);
      });
    return () => DeviceAccess.setLinkListener(undefined);
  }, []);

  useLayoutEffect(() => {
    if (initialRoute) onReady();
  }, [initialRoute, onReady]);

  if (!initialRoute) return null;
  return (
    <PairingContext value={session}>
      {paired ? (
        <NavigationContainer key="main">
          <MainTabs />
        </NavigationContainer>
      ) : (
        <NavigationContainer key="pairing">
          <Root.Navigator initialRouteName={initialRoute} screenOptions={{ headerShown: false }}>
            <Root.Screen name="Connect" component={ConnectScreen} />
            <Root.Screen name="Scan" component={ScanScreen} />
            <Root.Screen
              name="EnterAddress"
              component={EnterAddressScreen}
              options={{
                headerShown: Platform.OS === "ios",
                title: "Enter address",
                headerTintColor: Color.foreground,
              }}
            />
            <Root.Screen name="Pairing" component={PairingScreen} />
          </Root.Navigator>
        </NavigationContainer>
      )}
    </PairingContext>
  );
}
