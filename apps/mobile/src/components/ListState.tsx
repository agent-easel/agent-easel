import { Spinner } from "app-platformchrome";
import { Text, View } from "nitro-ui-renderer";
import { Color, Spacing } from "../theme/tokens.ts";

const STATE_LAYOUT = {
  alignSelf: "stretch",
  alignItems: "center",
  paddingHorizontal: Spacing[6],
  paddingVertical: Spacing[10],
} as const;

export function EmptyState({ text }: { readonly text: string }) {
  return (
    <View layout={STATE_LAYOUT}>
      <Text fontSize={16} lineHeight={22} textAlign="center" color={Color.mutedForeground}>
        {text}
      </Text>
    </View>
  );
}

export function LoadingState() {
  return (
    <View layout={STATE_LAYOUT}>
      <Spinner color={Color.mutedForeground} />
    </View>
  );
}
