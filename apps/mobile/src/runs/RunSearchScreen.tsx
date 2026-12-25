import { useMemo, useState } from "react";
import { ScreenHeader } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { ScrollView, ScrollViewContent, View } from "nitro-ui-renderer";
import { EmptyState } from "../components/ListState.tsx";
import { useGrowingRows } from "../components/use-growing-rows.ts";
import { RunListCard } from "../components/RunRow.tsx";
import { Dimmed, ServerUnreachableBanner } from "../components/ServerUnreachableBanner.tsx";
import { Color, Spacing } from "../theme/tokens.ts";
import { searchRuns } from "./search-runs.ts";
import { useRunRows } from "./use-run-rows.ts";

const ios = Platform.OS === "ios";

export function RunSearchScreen() {
  const { rows, now, openRun, goBack, server } = useRunRows();
  const [query, setQuery] = useState("");
  const found = useMemo(() => searchRuns(rows, query), [rows, query]);
  const { mounted, scroll, content, onScroll } = useGrowingRows(found.length);
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title="Search"
        largeTitle={ios}
        tintColor={Color.foreground}
        onBack={goBack}
        search={{ placeholder: "Title, Flow or EASEL-N", onChange: setQuery }}
      />
      <ScrollView
        ref={scroll}
        onScroll={onScroll}
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior="always"
      >
        <ScrollViewContent
          ref={content}
          layout={{
            alignSelf: "stretch",
            gap: Spacing[3],
            paddingTop: ios ? Spacing[2] : 0,
            paddingHorizontal: Spacing[4],
            paddingBottom: Spacing[8],
          }}
        >
          {server.unreachable ? (
            <ServerUnreachableBanner fetchedAt={server.fetchedAt} onRetry={server.retry} />
          ) : null}
          <Dimmed dim={server.unreachable} gap={Spacing[3]}>
            {found.slice(0, mounted).map((run) => (
              <RunListCard key={run.id} runs={[run]} now={now} openRun={openRun} />
            ))}
          </Dimmed>
          {query !== "" && found.length === 0 ? (
            <EmptyState text="No Run matches that search" />
          ) : null}
        </ScrollViewContent>
      </ScrollView>
    </View>
  );
}
