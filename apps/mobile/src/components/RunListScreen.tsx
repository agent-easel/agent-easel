import type { ReactNode } from "react";
import { PlatformButton, ScreenHeader, type ScreenHeaderAction } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import { Color, Spacing } from "../theme/tokens.ts";
import { EmptyState, LoadingState } from "./ListState.tsx";
import { ControlIcon } from "./icons.ts";
import { useGrowingRows } from "./use-growing-rows.ts";
import { Dimmed, ServerUnreachableBanner } from "./ServerUnreachableBanner.tsx";

const ios = Platform.OS === "ios";

const INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR = "always";

const FLOATING_BUTTON_CLEARANCE = 56 + 2 * Spacing[4];

export interface ServerStatus {
  readonly unreachable: boolean;
  readonly fetchedAt: string | null;
  readonly retry: () => void;
}

function ListBody({
  empty,
  server,
  failed,
  children,
}: {
  readonly empty: string | null;
  readonly server: ServerStatus;
  readonly failed: boolean;
  readonly children: ReactNode;
}) {
  if (server.fetchedAt === null) return server.unreachable || failed ? null : <LoadingState />;
  return empty === null ? children : <EmptyState text={empty} />;
}

export function RunListScreen({
  title,
  actions,
  error,
  onAction,
  newRun,
  server,
  empty,
  gap = Spacing[3],
  total,
  children,
}: {
  readonly title: string;
  readonly actions?: ScreenHeaderAction[];
  readonly error: string | null;
  readonly onAction?: (id: string) => void;
  readonly newRun: () => void;
  readonly server: ServerStatus;
  readonly empty: string | null;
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
        <ScrollViewContent
          ref={rows.content}
          layout={{
            alignSelf: "stretch",
            gap,
            paddingTop: ios ? Spacing[2] : 0,
            paddingHorizontal: Spacing[4],
            paddingBottom: ios ? Spacing[8] : FLOATING_BUTTON_CLEARANCE,
          }}
        >
          {server.unreachable ? (
            <ServerUnreachableBanner fetchedAt={server.fetchedAt} onRetry={server.retry} />
          ) : null}
          {error ? (
            <Text fontSize={14} lineHeight={20} color={Color.attention}>
              {error}
            </Text>
          ) : null}
          <Dimmed dim={server.unreachable} gap={gap}>
            <ListBody empty={empty} server={server} failed={error !== null}>
              {children(rows.mounted)}
            </ListBody>
          </Dimmed>
        </ScrollViewContent>
      </ScrollView>
      {ios ? null : (
        <PlatformButton
          kind="floating"
          label="New Run"
          {...ControlIcon.newRun}
          enabled={!server.unreachable}
          onPress={newRun}
          layout={{ position: "absolute", right: Spacing[4], bottom: Spacing[4] }}
        />
      )}
    </View>
  );
}
