import { Platform } from "nitro-ui-core";
import { Text, View, useSafeAreaInsets } from "nitro-ui-renderer";
import keyboard from "../assets/icons/keyboard.svg";
import search from "../assets/icons/search.svg";
import { Button } from "../components/Button.tsx";
import { LogoMark } from "../components/LogoMark.tsx";
import { Color, Radius, Spacing } from "../theme/tokens.ts";

const CONNECT_STEPS = [
  "Open AgentEasel on your computer",
  "Settings → Devices & access",
  "Click “Pair a phone” to show the code",
] as const;

type ConnectScreenProps = {
  onScan?: () => void;
  onEnterAddress?: () => void;
};

export function ConnectScreen({ onScan, onEnterAddress }: ConnectScreenProps) {
  const insets = useSafeAreaInsets();
  const ios = Platform.OS === "ios";
  return (
    <View
      layout={{
        flex: 1,
        alignItems: "center",
        gap: Spacing[4],
        paddingTop: insets.top + Spacing[2],
        paddingBottom: insets.bottom + Spacing[2],
        paddingHorizontal: Spacing[6],
      }}
      style={{ background: Color.background }}
    >
      <View layout={{ flex: 1 }} />
      <LogoMark size={79.36} />
      <Text
        fontSize={ios ? 28 : 26}
        fontWeight={ios ? "bold" : "regular"}
        textAlign="center"
        color={Color.foreground}
      >
        Connect to AgentEasel
      </Text>
      <Text fontSize={16} textAlign="center" color={Color.mutedForeground}>
        The app talks to AgentEasel on your computer. Your Runs stay there.
      </Text>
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
      <View layout={{ flex: 1 }} />
      <Button
        variant="primary"
        label="Scan pairing code"
        icon={search}
        iconSize={16}
        onPress={onScan}
      />
      <Button variant="secondary" label="Enter address" icon={keyboard} onPress={onEnterAddress} />
    </View>
  );
}
