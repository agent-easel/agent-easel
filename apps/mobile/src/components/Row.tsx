import type { ReactNode } from "react";
import { Pressable } from "app-platformchrome";
import { Image, Text, View, type ImageProps } from "nitro-ui-renderer";
import chevron from "../assets/icons/chevron-right.svg";
import { Color, Radius, Spacing } from "../theme/tokens.ts";

const ROW_LAYOUT = {
  alignSelf: "stretch",
  flexDirection: "row",
  alignItems: "center",
  gap: Spacing[3],
  paddingHorizontal: Spacing[4],
  paddingVertical: Spacing[3],
} as const;

export function Chevron() {
  return (
    <Image
      image={chevron}
      layout={{ width: 16, height: 16 }}
      style={{ tintColor: Color.subtleForeground }}
    />
  );
}

function IconTile({ image }: { readonly image: ImageProps["image"] }) {
  return (
    <View
      layout={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}
      style={{ background: Color.accent, cornerRadius: Radius.lg }}
    >
      <Image
        image={image}
        layout={{ width: 18, height: 18 }}
        style={{ tintColor: Color.statusWaiting }}
      />
    </View>
  );
}

export function NavigationRow({
  icon,
  title,
  meta,
  trailing,
  onPress,
}: {
  readonly icon: ImageProps["image"];
  readonly title: string;
  readonly meta: string;
  readonly trailing?: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} layout={ROW_LAYOUT}>
      <IconTile image={icon} />
      <View layout={{ flex: 1, gap: Spacing[0.5] }}>
        <Text
          fontSize={16}
          lineHeight={21}
          fontWeight="medium"
          color={Color.foreground}
          numberOfLines={1}
        >
          {title}
        </Text>
        <Text fontSize={13} lineHeight={18} color={Color.mutedForeground} numberOfLines={2}>
          {meta}
        </Text>
      </View>
      {trailing ? (
        <Text fontSize={13} lineHeight={18} color={Color.subtleForeground} numberOfLines={1}>
          {trailing}
        </Text>
      ) : null}
      <Chevron />
    </Pressable>
  );
}

export function ValueRow({
  icon,
  label,
  value,
  valueColor = Color.foreground,
  onPress,
}: {
  readonly icon?: ReactNode;
  readonly label: string;
  readonly value: string;
  readonly valueColor?: number;
  readonly onPress?: () => void;
}) {
  const content = (
    <>
      {icon ?? null}
      <Text fontSize={16} lineHeight={21} color={Color.mutedForeground} numberOfLines={1}>
        {label}
      </Text>
      <Text
        layout={{ flex: 1 }}
        textAlign="end"
        fontSize={16}
        lineHeight={21}
        numberOfLines={1}
        color={valueColor}
      >
        {value}
      </Text>
    </>
  );
  if (!onPress) return <View layout={ROW_LAYOUT}>{content}</View>;
  return (
    <Pressable onPress={onPress} layout={ROW_LAYOUT}>
      {content}
      <Chevron />
    </Pressable>
  );
}

export function DestructiveRow({
  icon,
  label,
  onPress,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} layout={ROW_LAYOUT}>
      {icon}
      <Text
        layout={{ flex: 1 }}
        fontSize={16}
        lineHeight={21}
        fontWeight="medium"
        color={Color.destructive}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function RowIcon({ image }: { readonly image: ImageProps["image"] }) {
  return <Image image={image} layout={{ width: 18, height: 18 }} />;
}

export function TextRow({ text }: { readonly text: string }) {
  return (
    <View layout={ROW_LAYOUT}>
      <Text layout={{ flex: 1 }} fontSize={16} lineHeight={21} color={Color.foreground}>
        {text}
      </Text>
    </View>
  );
}
