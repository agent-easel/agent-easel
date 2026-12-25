import type { ReactNode } from "react";
import { ScreenHeader, type ScreenHeaderAction } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import { useGrowingRows } from "./use-growing-rows.ts";
import { useTap } from "./use-tap.ts";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import { Dimmed, ServerUnreachableBanner } from "./ServerUnreachableBanner.tsx";

const ios = Platform.OS === "ios";

const INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR = "always";

const DISABLED_OPACITY = 0.4;

function NewRunButton({
  enabled,
  onPress,
}: {
  readonly enabled: boolean;
  readonly onPress: () => void;
}) {
  const tap = useTap(enabled ? onPress : noop);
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
      style={{
        background: Color.primary,
        cornerRadius: Radius.pill,
        opacity: enabled ? 1 : DISABLED_OPACITY,
      }}
    >
      <Text fontSize={17} lineHeight={22} fontWeight="semibold" color={Color.primaryForeground}>
        + New Run
      </Text>
    </View>
  );
}

const noop = () => undefined;

export interface ServerStatus {
  readonly unreachable: boolean;
  readonly fetchedAt: string | null;
  readonly retry: () => void;
}

export function RunListScreen({
  title,
  actions,
  error,
  onAction,
  newRun,
  server,
  gap = Spacing[3],
  total,
  children,
}: {
  readonly title: string;
  readonly actions?: ScreenHeaderAction[];
  readonly error: string | null;
  readonly onAction?: (id: string) => void;
  readonly newRun?: () => void;
  readonly server: ServerStatus;
  readonly gap?: number;
  readonly total: number;
  readonly children: (mounted: number) => ReactNode;
}) {
  const rows = useGrowingRows(total);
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
        ref={rows.scroll}
        onScroll={rows.onScroll}
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior={INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR}
      >
        <ScrollViewContent ref={rows.content} layout={{ alignSelf: "stretch" }}>
          <View
            layout={{
              gap,
              paddingTop: ios ? Spacing[2] : 0,
              paddingHorizontal: Spacing[4],
              paddingBottom: Spacing[8],
            }}
          >
            {server.unreachable ? (
              <ServerUnreachableBanner fetchedAt={server.fetchedAt} onRetry={server.retry} />
            ) : null}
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
            <Dimmed dim={server.unreachable} gap={gap}>
              {children(rows.mounted)}
            </Dimmed>
          </View>
        </ScrollViewContent>
      </ScrollView>
      {newRun && !ios ? <NewRunButton enabled={!server.unreachable} onPress={newRun} /> : null}
    </View>
  );
}
