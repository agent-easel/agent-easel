import { useCallback, useEffect, useState } from "react";
import { QrScannerView, type ScannerStatus } from "app-deviceaccess";
import { ScreenHeader } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { useNavigation, type StackNavigationProp } from "nitro-ui-navigation";
import { Image, Text, View, useSafeAreaInsets } from "nitro-ui-renderer";
import { usePairing } from "../access/pairing-context.ts";
import { readPairingInput } from "../access/pairing-input.ts";
import frame from "../assets/icons/scan-frame.svg";
import { Button } from "../components/Button.tsx";
import { ControlIcon } from "../components/icons.ts";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import { useFollowPairing, type Routes } from "./routes.ts";

const HINT = "Point at the code in Settings → Devices & access";

const statusHints: Partial<Record<ScannerStatus, string>> = {
  denied: "Camera access is off. Allow it in Settings, or enter the address instead.",
  unavailable: "This device can't scan codes. Enter the address instead.",
};

const NOT_A_PAIRING_CODE =
  "That isn't an AgentEasel pairing code. Point at the code in Settings → Devices & access.";

const FRAME = 248;
const HINT_SCRIM = 0x000000a3;
const BUTTON_OVER_CAMERA =
  Platform.OS === "ios" ? {} : { background: Color.card, cornerRadius: Radius.pill };

function useFocused(navigation: StackNavigationProp<Routes>) {
  const [focused, setFocused] = useState(true);
  useEffect(() => {
    const unsubscribe = [
      navigation.addListener("focus", () => setFocused(true)),
      navigation.addListener("blur", () => setFocused(false)),
    ];
    return () => unsubscribe.forEach((stop) => stop());
  }, [navigation]);
  return focused;
}

export function ScanScreen() {
  const { session, state } = usePairing();
  useFollowPairing(state);
  const navigation = useNavigation<StackNavigationProp<Routes>>();
  const focused = useFocused(navigation);
  const insets = useSafeAreaInsets();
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

  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title="Scan pairing code"
        tintColor={Color.foreground}
        onClose={() => navigation.goBack()}
      />
      <View layout={{ flex: 1 }}>
        <QrScannerView
          active={focused && state.step === "idle"}
          onCode={onCode}
          onStatus={setStatus}
          layout={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <View layout={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Image image={frame} layout={{ width: FRAME, height: FRAME }} />
        </View>
        <View
          layout={{
            alignItems: "center",
            gap: Spacing[4],
            paddingHorizontal: Spacing[6],
            paddingBottom: insets.bottom + Spacing[2],
          }}
        >
          <View
            layout={{ paddingHorizontal: Spacing[4], paddingVertical: Spacing[2] }}
            style={{ background: HINT_SCRIM, cornerRadius: Radius.card }}
          >
            <Text fontSize={15} lineHeight={20} textAlign="center" color={Color.foreground}>
              {hint}
            </Text>
          </View>
          <View layout={{ alignSelf: "stretch" }} style={BUTTON_OVER_CAMERA}>
            <Button
              variant="secondary"
              label="Enter address instead"
              icon={ControlIcon.keyboard}
              onPress={() => navigation.navigate("EnterAddress")}
            />
          </View>
        </View>
      </View>
    </View>
  );
}
