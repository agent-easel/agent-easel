import { Platform } from "nitro-ui-core";
import { useNavigation, type StackNavigationProp } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";
import { usePairing } from "../access/pairing-context.ts";
import keyboard from "../assets/icons/keyboard.svg";
import search from "../assets/icons/search.svg";
import { Button } from "../components/Button.tsx";
import { CenteredScreen, ScreenBody, ScreenTitle } from "../components/CenteredScreen.tsx";
import { LogoMark } from "../components/LogoMark.tsx";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import { useFollowPairing, type Routes } from "./routes.ts";

const CONNECT_STEPS = [
  "Open AgentEasel on your computer",
  "Settings → Devices & access",
  "Click “Pair a phone” to show the code",
] as const;

export function ConnectScreen() {
  const { state } = usePairing();
  useFollowPairing(state);
  const navigation = useNavigation<StackNavigationProp<Routes>>();
  const message = state.step === "idle" ? state.message : undefined;
  const ios = Platform.OS === "ios";
  return (
    <CenteredScreen
      actions={
        <>
          {message ? (
            <Text fontSize={15} textAlign="center" color={Color.attention}>
              {message}
            </Text>
          ) : null}
          <Button
            variant="primary"
            label="Scan pairing code"
            icon={search}
            iconSize={16}
            onPress={() => navigation.navigate("Scan")}
          />
          <Button
            variant="secondary"
            label="Enter address"
            icon={keyboard}
            onPress={() => navigation.navigate("EnterAddress")}
          />
        </>
      }
    >
      <LogoMark size={79.36} />
      <ScreenTitle>Connect to AgentEasel</ScreenTitle>
      <ScreenBody>The app talks to AgentEasel on your computer. Your Runs stay there.</ScreenBody>
      <View
        layout={{ alignSelf: "stretch", gap: 14, padding: Spacing[4], borderWidth: 1 }}
        style={{
          background: Color.card,
          borderColor: Color.border,
          cornerRadius: ios ? 22 : Spacing[4],
        }}
      >
        {CONNECT_STEPS.map((step, index) => (
          <View key={step} layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[3] }}>
            <View
              layout={{ paddingHorizontal: 9, paddingVertical: Spacing[1] }}
              style={{ background: Color.accent, cornerRadius: Radius.pill }}
            >
              <Text fontSize={13} fontWeight="semibold" color={Color.mutedForeground}>
                {String(index + 1)}
              </Text>
            </View>
            <Text fontSize={15} color={Color.mutedForeground} layout={{ flex: 1 }}>
              {step}
            </Text>
          </View>
        ))}
      </View>
    </CenteredScreen>
  );
}
