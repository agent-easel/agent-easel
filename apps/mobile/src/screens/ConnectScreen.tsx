import { useNavigation, type StackNavigationProp } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";
import { usePairing } from "../access/pairing-context.ts";
import { Button } from "../components/Button.tsx";
import { CenteredScreen, ScreenBody, ScreenTitle } from "../components/CenteredScreen.tsx";
import { Card } from "../components/Card.tsx";
import { ControlIcon } from "../components/icons.ts";
import { LogoMark } from "../components/LogoMark.tsx";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import { useFollowPairing, type Routes } from "./routes.ts";

const CONNECT_STEPS = [
  "Open AgentEasel on your computer",
  "Settings → Devices & access",
  "Click “Pair a phone” to show the code",
] as const;

const STEP_NUMBER = 28;

export function ConnectScreen() {
  const { state } = usePairing();
  useFollowPairing(state);
  const navigation = useNavigation<StackNavigationProp<Routes>>();
  const message = state.step === "idle" ? state.message : undefined;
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
            icon={ControlIcon.scan}
            onPress={() => navigation.navigate("Scan")}
          />
          <Button
            variant="secondary"
            label="Enter address"
            icon={ControlIcon.keyboard}
            onPress={() => navigation.navigate("EnterAddress")}
          />
        </>
      }
    >
      <LogoMark size={79.36} />
      <ScreenTitle>Connect to AgentEasel</ScreenTitle>
      <ScreenBody>The app talks to AgentEasel on your computer. Your Runs stay there.</ScreenBody>
      <Card>
        <View layout={{ gap: Spacing[4], padding: Spacing[4] }}>
          {CONNECT_STEPS.map((step, index) => (
            <View
              key={step}
              layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[3] }}
            >
              <View
                layout={{
                  width: STEP_NUMBER,
                  height: STEP_NUMBER,
                  alignItems: "center",
                  justifyContent: "center",
                }}
                style={{ background: Color.border, cornerRadius: Radius.pill }}
              >
                <Text fontSize={13} fontWeight="semibold" color={Color.mutedForeground}>
                  {String(index + 1)}
                </Text>
              </View>
              <Text fontSize={15} lineHeight={20} color={Color.foreground} layout={{ flex: 1 }}>
                {step}
              </Text>
            </View>
          ))}
        </View>
      </Card>
    </CenteredScreen>
  );
}
