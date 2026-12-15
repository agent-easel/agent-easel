import { useCallback, useMemo, useState } from "react";
import { QrScannerView, type ScannerStatus } from "app-deviceaccess";
import { ScreenHeader } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { LiquidGlassView } from "nitro-ui-glass";
import { useNavigation, type StackNavigationProp } from "nitro-ui-navigation";
import { Image, TapGestureRecognizer, Text, View, useSafeAreaInsets } from "nitro-ui-renderer";
import { usePairing } from "../access/pairing-context.ts";
import { readPairingInput } from "../access/pairing-input.ts";
import close from "../assets/icons/x.svg";
import { TextLink } from "../components/TextLink.tsx";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import { useFollowPairing, type Routes } from "./routes.ts";

const HINT = "Point at the code in Settings → Devices & access";

const statusHints: Partial<Record<ScannerStatus, string>> = {
  denied: "Camera access is off. Allow it in Settings, or enter the address instead.",
  unavailable: "This device can't scan codes. Enter the address instead.",
};

const NOT_A_PAIRING_CODE =
  "That isn't an AgentEasel pairing code. Point at the code in Settings → Devices & access.";

export function ScanScreen() {
  const { session, state } = usePairing();
  useFollowPairing(state);
  const navigation = useNavigation<StackNavigationProp<Routes>>();
  const insets = useSafeAreaInsets();
  const ios = Platform.OS === "ios";
  const [status, setStatus] = useState<ScannerStatus>("starting");
  const [rejected, setRejected] = useState(false);
  const hint = statusHints[status] ?? (rejected ? NOT_A_PAIRING_CODE : HINT);

  const onCode = useCallback(
    (code: string) => {
      if (readPairingInput(code).kind !== "payload") {
        setRejected(true);
        return;
      }
      session.submit(code);
    },
    [session],
  );
  const goBack = useCallback(() => navigation.goBack(), [navigation]);
  const enterAddress = useCallback(() => navigation.replace("EnterAddress"), [navigation]);
  const closeTap = useMemo(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = goBack;
    return [gesture];
  }, [goBack]);

  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      {ios ? null : (
        <ScreenHeader
          title="Scan pairing code"
          tintColor={Color.foreground}
          navigation={{ id: "close", label: "Close", icon: close }}
          onAction={goBack}
        />
      )}
      <View layout={{ flex: 1 }}>
        <QrScannerView
          active={state.step === "idle"}
          onCode={onCode}
          onStatus={setStatus}
          layout={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <View
          layout={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: Spacing[6],
          }}
        >
          <View
            layout={{ width: 240, height: 240, borderWidth: 3 }}
            style={{ borderColor: Color.foreground, cornerRadius: 28 }}
          />
        </View>
        <View
          layout={{
            alignItems: "center",
            gap: Spacing[3],
            paddingHorizontal: Spacing[6],
            paddingBottom: insets.bottom + Spacing[4],
          }}
        >
          {ios ? (
            <View
              layout={{ paddingHorizontal: Spacing[4], paddingVertical: 10 }}
              style={{ background: 0x000000a3, cornerRadius: Radius.pill }}
            >
              <Text fontSize={15} textAlign="center" color={Color.foreground}>
                {hint}
              </Text>
            </View>
          ) : (
            <Text fontSize={15} textAlign="center" color={Color.foreground}>
              {hint}
            </Text>
          )}
          <TextLink label="Enter address instead" onPress={enterAddress} />
        </View>
        {ios ? (
          <LiquidGlassView
            interactive
            effect="regular"
            colorScheme="dark"
            gestureRecognizers={closeTap}
            layout={{
              position: "absolute",
              top: insets.top + Spacing[2],
              left: Spacing[4],
              width: 44,
              height: 44,
              alignItems: "center",
              justifyContent: "center",
            }}
            style={{ cornerRadius: 22 }}
          >
            <Image
              image={close}
              layout={{ width: 20, height: 20 }}
              style={{ tintColor: Color.foreground }}
            />
          </LiquidGlassView>
        ) : null}
      </View>
    </View>
  );
}
