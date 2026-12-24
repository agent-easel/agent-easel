import { Pressable } from "app-platformchrome";
import type { RunNavigationEntry } from "@agent-easel/contracts";
import { Text, View } from "nitro-ui-renderer";
import { runRowAge, runRowContext, runRowStatus } from "../runs/run-row.ts";
import { Color, Spacing } from "../theme/tokens.ts";
import { CardRows } from "./Card.tsx";
import { RunNumber } from "./RunNumber.tsx";
import { StatusBadge } from "./StatusBadge.tsx";

const unbroken = (text: string) => text.replaceAll(" ", "\u00a0");

const contextLine = (run: RunNavigationEntry, now: string) =>
  [run.flowName, runRowContext(run), unbroken(runRowAge(run.lastActivityAt, now))]
    .filter((part): part is string => !!part)
    .join(" · ");

function RunRow({
  run,
  now,
  onPress,
}: {
  run: RunNavigationEntry;
  now: string;
  onPress: () => void;
}) {
  const context = contextLine(run, now);
  return (
    <Pressable
      onPress={onPress}
      layout={{ alignSelf: "stretch", gap: Spacing[1.5], padding: Spacing[4] }}
    >
      <View
        layout={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
      >
        {run.number === null ? <View /> : <RunNumber number={run.number} />}
        <StatusBadge kind={runRowStatus(run)} />
      </View>
      <Text fontSize={17} lineHeight={22} fontWeight="medium" color={Color.foreground}>
        {run.title}
      </Text>
      {context ? (
        <Text fontSize={14} lineHeight={19} color={Color.mutedForeground} numberOfLines={2}>
          {context}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function RunListCard({
  runs,
  now,
  openRun,
}: {
  runs: readonly RunNavigationEntry[];
  now: string;
  openRun: (run: RunNavigationEntry) => void;
}) {
  return (
    <CardRows
      items={runs}
      keyOf={(run) => run.id}
      render={(run) => <RunRow run={run} now={now} onPress={() => openRun(run)} />}
    />
  );
}
