import type { ReactNode } from "react";
import { Image, Text, View } from "nitro-ui-renderer";
import unplug from "../assets/icons/unplug.svg";
import { clockTime } from "../runs/time-labels.ts";
import { Color, Radius, STALE_OPACITY, Spacing } from "../theme/tokens.ts";
import { SmallButton } from "./Button.tsx";

export function ServerUnreachableBanner({
  fetchedAt,
  onRetry,
}: {
  readonly fetchedAt: string | null;
  readonly onRetry: () => void;
}) {
  return (
    <View
      layout={{
        alignSelf: "stretch",
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing[3],
        paddingLeft: 14,
        paddingRight: Spacing[2],
        paddingVertical: Spacing[2],
        borderWidth: 1,
      }}
      style={{
        background: Color.attentionTint,
        borderColor: Color.attentionOutline,
        cornerRadius: Radius.pill,
      }}
    >
      <Image
        image={unplug}
        layout={{ width: 18, height: 18 }}
        style={{ tintColor: Color.attention }}
      />
      <View layout={{ flex: 1, gap: 1 }}>
        <Text fontSize={15} fontWeight="semibold" color={Color.attention}>
          Server unreachable
        </Text>
        <Text fontSize={13} color={Color.mutedForeground}>
          {fetchedAt === null ? "Nothing loaded yet" : `Showing data from ${clockTime(fetchedAt)}`}
        </Text>
      </View>
      <SmallButton label="Retry" onPress={onRetry} />
    </View>
  );
}

export function Dimmed({
  dim,
  gap,
  children,
}: {
  readonly dim: boolean;
  readonly gap: number;
  readonly children: ReactNode;
}) {
  return (
    <View layout={{ alignSelf: "stretch", gap }} style={{ opacity: dim ? STALE_OPACITY : 1 }}>
      {children}
    </View>
  );
}
