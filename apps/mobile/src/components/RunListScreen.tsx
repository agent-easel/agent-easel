import type { ReactNode } from "react";
import { ScreenHeader, type ScreenHeaderAction } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import { useTap } from "./use-tap.ts";
import { Color, Radius, Spacing } from "../theme/tokens.ts";

const ios = Platform.OS === "ios";

const INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR = "always";

function NewRunButton({ onPress }: { readonly onPress: () => void }) {
  const tap = useTap(onPress);
  return (
    <View
      gestureRecognizers={tap}
      layout={{
        position: "absolute",
        right: Spacing[4],
        bottom: Spacing[6],
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing[2],
        paddingHorizontal: Spacing[5],
        height: 52,
      }}
      style={{ background: Color.primary, cornerRadius: Radius.pill }}
    >
      <Text fontSize={17} lineHeight={22} fontWeight="semibold" color={Color.primaryForeground}>
        + New Run
      </Text>
    </View>
  );
}

export function RunListScreen({
  title,
  actions,
  error,
  onAction,
  newRun,
  gap = Spacing[3],
  children,
}: {
  readonly title: string;
  readonly actions?: ScreenHeaderAction[];
  readonly error: string | null;
  readonly onAction?: (id: string) => void;
  readonly newRun?: () => void;
  readonly gap?: number;
  readonly children: ReactNode;
}) {
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title={title}
        largeTitle
        tintColor={Color.foreground}
        actions={actions}
        onAction={onAction}
      />
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior={INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR}
      >
        <ScrollViewContent layout={{ alignSelf: "stretch" }}>
          <View
            layout={{
              gap,
              paddingTop: ios ? Spacing[2] : 0,
              paddingHorizontal: Spacing[4],
              paddingBottom: Spacing[8],
            }}
          >
            {error ? (
              <Text
                fontSize={13}
                color={Color.attention}
                layout={{ alignSelf: "stretch", padding: Spacing[3], borderWidth: 1 }}
                style={{
                  background: Color.card,
                  borderColor: Color.border,
                  cornerRadius: Radius.lg,
                }}
              >
                {error}
              </Text>
            ) : null}
            {children}
          </View>
        </ScrollViewContent>
      </ScrollView>
      {newRun && !ios ? <NewRunButton onPress={newRun} /> : null}
    </View>
  );
}
