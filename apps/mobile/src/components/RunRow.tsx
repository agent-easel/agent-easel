import { memo, useMemo } from "react";
import type { RunNavigationEntry } from "@agent-easel/contracts";
import { TapGestureRecognizer, Text, View } from "nitro-ui-renderer";
import { runRowAge, runRowContext, runRowStatus } from "../runs/run-row.ts";
import { Color, Radius, Spacing, type RunStateKind } from "../theme/tokens.ts";
import { RunNumber } from "./RunNumber.tsx";
import { StatusBadge } from "./StatusBadge.tsx";

const contextLine = (run: RunNavigationEntry, now: string) =>
  [run.flowName, runRowContext(run), runRowAge(run.lastActivityAt, now)]
    .filter((part): part is string => !!part)
    .join(" · ");

const ROW = { gap: Spacing[2], padding: Spacing[4] } as const;
const ROW_HEADING = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
} as const;
const CARD = { alignSelf: "stretch", gap: Spacing[0.5] } as const;
const CARD_STYLE = { background: Color.card, cornerRadius: Radius.xl };
const DIVIDER = { alignSelf: "stretch", height: 1, marginHorizontal: Spacing[4] } as const;
const DIVIDER_STYLE = { background: Color.border };
const STRETCHED = { alignSelf: "stretch" } as const;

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
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = () => openRun(runId);
    return [gesture];
  }, [openRun, runId]);
  return (
    <View gestureRecognizers={tap} layout={ROW}>
      <View layout={ROW_HEADING}>
        {number === null ? <View /> : <RunNumber number={number} />}
        <StatusBadge kind={status} />
      </View>
      <Text fontSize={17} lineHeight={22} fontWeight="semibold" color={Color.foreground}>
        {title}
      </Text>
      {context ? (
        <Text fontSize={13} lineHeight={18} color={Color.mutedForeground} numberOfLines={2}>
          {context}
        </Text>
      ) : null}
    </View>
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
    <View layout={CARD} style={CARD_STYLE}>
      {runs.map((run, index) => (
        <View key={run.id} layout={STRETCHED}>
          {index > 0 ? <View layout={DIVIDER} style={DIVIDER_STYLE} /> : null}
          <RunRow
            runId={run.id}
            number={run.number}
            title={run.title}
            status={runRowStatus(run)}
            context={contextLine(run, now)}
            openRun={openRun}
          />
        </View>
      ))}
    </View>
  );
}
