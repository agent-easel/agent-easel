import type { ReactNode } from "react";
import type { ScreenHeaderAction } from "app-platformchrome";
import { ScreenHeader } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import back from "../assets/icons/arrow-left.svg";
import { Color, Radius, Spacing } from "../theme/tokens.ts";

const ios = Platform.OS === "ios";

const INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR = "always";

export type HeaderAction = ScreenHeaderAction;

export const backNavigation = ios
  ? { id: "back", label: "Back", sfSymbol: "chevron.left" }
  : { id: "back", label: "Back", icon: back };

export function DetailShell({
  title,
  actions,
  navigation,
  onAction,
  children,
}: {
  title: string;
  actions?: readonly HeaderAction[];
  navigation?: typeof backNavigation;
  onAction?: (id: string) => void;
  children: ReactNode;
}) {
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title={title}
        tintColor={Color.foreground}
        actions={actions as HeaderAction[] | undefined}
        navigation={navigation}
        onAction={onAction}
      />
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior={INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR}
      >
        <ScrollViewContent
          layout={{
            alignSelf: "stretch",
            gap: Spacing[3],
            paddingTop: ios ? Spacing[6] : Spacing[4],
            paddingHorizontal: Spacing[4],
            paddingBottom: Spacing[8],
          }}
        >
          {children}
        </ScrollViewContent>
      </ScrollView>
    </View>
  );
}

export function DetailHeading({
  leading,
  title,
  meta,
  trailing,
}: {
  leading?: ReactNode;
  title: string;
  meta: string;
  trailing?: ReactNode;
}) {
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[2] }}>
      {leading ? (
        <View layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[2] }}>
          {leading}
          {trailing ?? null}
        </View>
      ) : null}
      <Text fontSize={22} lineHeight={28} fontWeight="semibold" color={Color.foreground}>
        {title}
      </Text>
      <Text fontSize={13} lineHeight={18} color={Color.mutedForeground}>
        {meta}
      </Text>
    </View>
  );
}

export function DetailPlaceholder({ text }: { text: string }) {
  return (
    <View
      layout={{ alignSelf: "stretch", padding: Spacing[4], borderWidth: 1 }}
      style={{ background: Color.card, borderColor: Color.border, cornerRadius: Radius.xl }}
    >
      <Text fontSize={14} lineHeight={20} color={Color.mutedForeground}>
        {text}
      </Text>
    </View>
  );
}

export function StaleNotice({ error }: { error: string }) {
  return (
    <Text fontSize={13} lineHeight={18} color={Color.attention}>
      {`Not updated: ${error}`}
    </Text>
  );
}

export function unopenedText(
  subject: "Run" | "Subflow",
  error: string | null,
  unreachable: boolean,
) {
  if (unreachable)
    return `This ${subject} is not saved on this phone. Retry once the server is reachable.`;
  return error ? `Could not open this ${subject}: ${error}` : `Loading ${subject}…`;
}
