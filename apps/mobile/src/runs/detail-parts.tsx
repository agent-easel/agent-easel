import { useMemo, type ReactNode } from "react";
import { Linking } from "nitro-ui-core";
import { TapGestureRecognizer, Text, View } from "nitro-ui-renderer";
import { Color, Radius, Spacing } from "../theme/tokens.ts";

const cardRadius = Radius.xl;

export function DetailCard({ children }: { children: ReactNode }) {
  return (
    <View
      layout={{ alignSelf: "stretch", gap: Spacing[2] }}
      style={{ background: Color.card, cornerRadius: cardRadius }}
    >
      {children}
    </View>
  );
}

export function CardHeading({ title, trailing }: { title: string; trailing?: ReactNode }) {
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing[2],
        paddingHorizontal: Spacing[4],
        paddingTop: Spacing[4],
      }}
    >
      <Text
        layout={{ flex: 1 }}
        fontSize={17}
        lineHeight={22}
        fontWeight="semibold"
        color={Color.foreground}
      >
        {title}
      </Text>
      {trailing ?? null}
    </View>
  );
}

export function CardText({ text }: { text: string }) {
  return (
    <Text
      layout={{ paddingHorizontal: Spacing[4] }}
      fontSize={15}
      lineHeight={21}
      color={Color.foreground}
    >
      {text}
    </Text>
  );
}

export function CardLabel({ text }: { text: string }) {
  return (
    <Text
      layout={{ paddingHorizontal: Spacing[4], paddingTop: Spacing[2] }}
      fontSize={11}
      lineHeight={14}
      fontWeight="semibold"
      color={Color.subtleForeground}
    >
      {text.toUpperCase()}
    </Text>
  );
}

export function GhostButton({ label, onPress }: { label: string; onPress: () => void }) {
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = onPress;
    return [gesture];
  }, [onPress]);
  return (
    <View
      gestureRecognizers={tap}
      layout={{ paddingHorizontal: Spacing[2], paddingVertical: Spacing[1] }}
      style={{ cornerRadius: Radius.md }}
    >
      <Text fontSize={13} fontWeight="semibold" color={Color.statusWaiting}>
        {label}
      </Text>
    </View>
  );
}

function openExternally(url: string) {
  void Linking.openURL(url).catch(() => undefined);
}

export function OpenLink({ label, url }: { label: string; url: string }) {
  return <GhostButton label={label} onPress={() => openExternally(url)} />;
}

export function LabelledRow({
  label,
  value,
  accent = false,
  url = null,
  onPress = null,
}: {
  label: string;
  value: string;
  accent?: boolean;
  url?: string | null;
  onPress?: (() => void) | null;
}) {
  const opens = onPress !== null || url !== null;
  const tap = useMemo(() => {
    if (!opens) return undefined;
    const gesture = new TapGestureRecognizer();
    gesture.onTap = () => (onPress ? onPress() : openExternally(url!));
    return [gesture];
  }, [onPress, url, opens]);
  return (
    <View
      gestureRecognizers={tap}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing[3],
        paddingHorizontal: Spacing[4],
        paddingVertical: Spacing[3],
      }}
    >
      <Text fontSize={14} color={Color.mutedForeground}>
        {label}
      </Text>
      <Text
        layout={{ flex: 1 }}
        textAlign="end"
        fontSize={14}
        numberOfLines={1}
        color={accent ? Color.statusWaiting : Color.foreground}
      >
        {value}
      </Text>
      {opens ? (
        <Text fontSize={16} color={Color.subtleForeground}>
          ›
        </Text>
      ) : null}
    </View>
  );
}

export function RowDivider() {
  return <View layout={{ height: 1 }} style={{ background: Color.border }} />;
}

export function Notice({ text, tone = "muted" }: { text: string; tone?: "muted" | "problem" }) {
  return (
    <Text
      fontSize={14}
      lineHeight={20}
      color={tone === "problem" ? Color.destructive : Color.mutedForeground}
    >
      {text}
    </Text>
  );
}
