import type { ReactNode } from "react";
import { Platform } from "nitro-ui-core";
import { Text, View, useSafeAreaInsets } from "nitro-ui-renderer";
import { Color, Spacing } from "../theme/tokens.ts";

const ios = Platform.OS === "ios";

export function CenteredScreen({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  const insets = useSafeAreaInsets();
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
      {children}
      <View layout={{ flex: 1 }} />
      {actions}
    </View>
  );
}

export function ScreenTitle({ children }: { children: string }) {
  return (
    <Text
      fontSize={ios ? 28 : 26}
      fontWeight={ios ? "bold" : "regular"}
      textAlign="center"
      color={Color.foreground}
    >
      {children}
    </Text>
  );
}

export function ScreenBody({ children }: { children: string }) {
  return (
    <Text fontSize={16} textAlign="center" color={Color.mutedForeground}>
      {children}
    </Text>
  );
}
