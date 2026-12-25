import { memo } from "react";
import { Pressable } from "app-platformchrome";
import type { RunNavigationEntry } from "@agent-easel/contracts";
import { Text, View } from "nitro-ui-renderer";
import { runRowAge, runRowContext, runRowStatus } from "../runs/run-row.ts";
import { Color, Spacing, type RunStateKind } from "../theme/tokens.ts";
import { CardRows } from "./Card.tsx";
import { RunNumber } from "./RunNumber.tsx";
import { StatusBadge } from "./StatusBadge.tsx";

const unbroken = (text: string) => text.replaceAll(" ", "\u00a0");

const contextLine = (run: RunNavigationEntry, now: string) =>
  [run.flowName, runRowContext(run), unbroken(runRowAge(run.lastActivityAt, now))]
    .filter((part): part is string => !!part)
    .join(" · ");

const ROW = { alignSelf: "stretch", gap: Spacing[1.5], padding: Spacing[4] } as const;
const ROW_HEADING = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
} as const;

const RunRow = memo(function RunRow({
  runId,
  number,
  title,
  status,
  context,
  openRun,
}: {
  runId: string;
  number: number | null;
  title: string;
  status: RunStateKind;
  context: string;
  openRun: (runId: string) => void;
}) {
  return (
    <Pressable onPress={() => openRun(runId)} layout={ROW}>
      <View layout={ROW_HEADING}>
        {number === null ? <View /> : <RunNumber number={number} />}
        <StatusBadge kind={status} />
      </View>
      <Text fontSize={17} lineHeight={22} fontWeight="medium" color={Color.foreground}>
        {title}
      </Text>
      {context ? (
        <Text fontSize={14} lineHeight={19} color={Color.mutedForeground} numberOfLines={2}>
          {context}
        </Text>
      ) : null}
    </Pressable>
  );
});

export function RunListCard({
  runs,
  now,
  openRun,
}: {
  runs: readonly RunNavigationEntry[];
  now: string;
  openRun: (runId: string) => void;
}) {
  return (
    <CardRows
      items={runs}
      keyOf={(run) => run.id}
      render={(run) => (
        <RunRow
          runId={run.id}
          number={run.number}
          title={run.title}
          status={runRowStatus(run)}
          context={contextLine(run, now)}
          openRun={openRun}
        />
      )}
    />
  );
}
