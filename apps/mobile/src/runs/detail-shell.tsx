import type { ReactNode } from "react";
import type { ScreenHeaderAction } from "app-platformchrome";
import { ScreenHeader } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import { EmptyState, LoadingState } from "../components/ListState.tsx";
import { Color, Spacing } from "../theme/tokens.ts";

const ios = Platform.OS === "ios";

const INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR = "always";

export function DetailShell({
  title,
  actions,
  onBack,
  onAction,
  children,
}: {
  title: string;
  actions?: ScreenHeaderAction[];
  onBack: () => void;
  onAction?: (id: string) => void;
  children: ReactNode;
}) {
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title={title}
        tintColor={Color.foreground}
        actions={actions}
        onBack={onBack}
        onAction={onAction}
      />
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior={INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR}
      >
        <ScrollViewContent
          layout={{
            alignSelf: "stretch",
            gap: Spacing[4],
            paddingTop: ios ? Spacing[3] : Spacing[1],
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
  status,
  title,
  meta,
}: {
  status: ReactNode;
  title: string;
  meta: string;
}) {
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[2] }}>
      <View layout={{ flexDirection: "row" }}>{status}</View>
      <Text fontSize={26} lineHeight={32} fontWeight="bold" color={Color.foreground}>
        {title}
      </Text>
      <Text fontSize={14} lineHeight={19} color={Color.mutedForeground}>
        {meta}
      </Text>
    </View>
  );
}

export function StaleNotice({ error }: { error: string }) {
  return (
    <Text fontSize={14} lineHeight={19} color={Color.attention}>
      {`Not updated: ${error}`}
    </Text>
  );
}

export function Unopened({
  subject,
  error,
  unreachable,
}: {
  readonly subject: "Run" | "Subflow";
  readonly error: string | null;
  readonly unreachable: boolean;
}) {
  if (unreachable) {
    return (
      <EmptyState
        text={`This ${subject} is not saved on this phone. Retry once the server is reachable.`}
      />
    );
  }
  return error ? (
    <EmptyState text={`Could not open this ${subject}: ${error}`} />
  ) : (
    <LoadingState />
  );
}
