import { useCallback, useState } from "react";
import { ScreenHeader } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { useNavigation, type StackNavigationProp } from "nitro-ui-navigation";
import { Text, TextInput, View, useKeyboardInset, useSafeAreaInsets } from "nitro-ui-renderer";
import { usePairing } from "../access/pairing-context.ts";
import { readPairingInput } from "../access/pairing-input.ts";
import back from "../assets/icons/arrow-left.svg";
import keyboard from "../assets/icons/keyboard.svg";
import { Button } from "../components/Button.tsx";
import { Color, Spacing } from "../theme/tokens.ts";
import { useFollowPairing, type Routes } from "./routes.ts";

export function EnterAddressScreen() {
  const { session, state } = usePairing();
  useFollowPairing(state);
  const navigation = useNavigation<StackNavigationProp<Routes>>();
  const insets = useSafeAreaInsets();
  const keyboardInset = useKeyboardInset();
  const ios = Platform.OS === "ios";
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();

  const goBack = useCallback(() => navigation.goBack(), [navigation]);
  const submit = useCallback(() => {
    const input = readPairingInput(text);
    if (input.kind === "invalid") {
      setProblem(input.message);
      return;
    }
    setProblem(undefined);
    session.submit(text);
  }, [session, text]);

  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title="Enter address"
        tintColor={Color.foreground}
        navigation={ios ? undefined : { id: "back", label: "Back", icon: back }}
        onAction={goBack}
      />
      <View
        layout={{
          flex: 1,
          gap: Spacing[4],
          paddingTop: ios ? insets.top + 56 : Spacing[4],
          paddingHorizontal: Spacing[6],
          paddingBottom: Math.max(insets.bottom, keyboardInset) + Spacing[4],
        }}
      >
        <Text fontSize={16} color={Color.mutedForeground}>
          Type the address shown in Settings → Devices & access on your computer, or paste the
          pairing link.
        </Text>
        <TextInput
          placeholder="https://factory.tail.example:4312"
          onTextChanged={(change) => setText(change.text)}
          layout={{ height: 52, paddingHorizontal: Spacing[4], borderWidth: 1 }}
          style={{
            background: Color.card,
            borderColor: problem ? Color.destructive : Color.border,
            cornerRadius: ios ? 14 : Spacing[2],
          }}
        />
        {problem ? (
          <Text fontSize={14} color={Color.destructive}>
            {problem}
          </Text>
        ) : (
          <Text fontSize={14} color={Color.subtleForeground}>
            Before anything is sent, the phone shows the server's certificate fingerprint for you to
            compare.
          </Text>
        )}
        <View layout={{ flex: 1 }} />
        <Button variant="primary" label="Continue" icon={keyboard} onPress={submit} />
      </View>
    </View>
  );
}
