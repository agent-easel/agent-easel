import { useMemo, useState } from "react";
import { ScreenHeader } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import {
  ScrollView,
  ScrollViewContent,
  Text,
  TextInput,
  View,
  useSafeAreaInsets,
} from "nitro-ui-renderer";
import back from "../assets/icons/arrow-left.svg";
import { useGrowingRows } from "../components/use-growing-rows.ts";
import { RunListCard } from "../components/RunRow.tsx";
import { Dimmed, ServerUnreachableBanner } from "../components/ServerUnreachableBanner.tsx";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import { searchRuns } from "./search-runs.ts";
import { useRunRows } from "./use-run-rows.ts";

const ios = Platform.OS === "ios";

export function RunSearchScreen() {
  const { rows, now, openRun, goBack, server } = useRunRows();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const found = useMemo(() => searchRuns(rows, query), [rows, query]);
  const { mounted, scroll, content, onScroll } = useGrowingRows(found.length);
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title="Search Runs"
        tintColor={Color.foreground}
        navigation={ios ? undefined : { id: "back", label: "Back", icon: back }}
        onAction={goBack}
      />
      <View
        layout={{
          gap: Spacing[3],
          paddingTop: ios ? insets.top + 56 : Spacing[3],
          paddingHorizontal: Spacing[4],
        }}
      >
        <TextInput
          placeholder="Title, Flow or EASEL-N"
          onTextChanged={(change) => setQuery(change.text)}
          layout={{
            alignSelf: "stretch",
            height: 44,
            paddingHorizontal: Spacing[3],
            borderWidth: 1,
          }}
          style={{ background: Color.card, borderColor: Color.border, cornerRadius: Radius.lg }}
        />
        {server.unreachable ? (
          <ServerUnreachableBanner fetchedAt={server.fetchedAt} onRetry={server.retry} />
        ) : null}
      </View>
      <ScrollView ref={scroll} onScroll={onScroll} layout={{ flex: 1 }}>
        <ScrollViewContent ref={content} layout={{ alignSelf: "stretch" }}>
          <View
            layout={{
              gap: Spacing[3],
              paddingTop: Spacing[3],
              paddingHorizontal: Spacing[4],
              paddingBottom: Spacing[8],
            }}
          >
            <Dimmed dim={server.unreachable} gap={Spacing[3]}>
              {found.slice(0, mounted).map((run) => (
                <RunListCard key={run.id} runs={[run]} now={now} openRun={openRun} />
              ))}
            </Dimmed>
            {query !== "" && found.length === 0 ? (
              <Text fontSize={13} color={Color.mutedForeground}>
                No Run matches that search.
              </Text>
            ) : null}
          </View>
        </ScrollViewContent>
      </ScrollView>
    </View>
  );
}
