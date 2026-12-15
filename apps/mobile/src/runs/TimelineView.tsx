import { DashedBorder } from "app-platformchrome";
import { useLayoutEffect, useMemo } from "react";
import type {
  ProgressJoin,
  ProgressRow,
  ProgressSubflow,
  ProgressVisit,
} from "@agent-easel/domain-validation";
import { Image, TapGestureRecognizer, Text, View } from "nitro-ui-renderer";
import finished from "../assets/icons/status-finished.svg";
import needsInput from "../assets/icons/status-needs-input.svg";
import problem from "../assets/icons/status-problem.svg";
import stopped from "../assets/icons/status-stopped.svg";
import waiting from "../assets/icons/status-waiting.svg";
import working from "../assets/icons/status-working.svg";
import { phone } from "../theme/scale.ts";
import { Color, Radius, Spacing, runState, type RunStateKind } from "../theme/tokens.ts";
import { parallelLabel, progressRowView } from "./progress-view.ts";
import { clockTime } from "./time-labels.ts";

const NODE = phone(22);

const icons = {
  working,
  waiting,
  "needs-input": needsInput,
  problem,
  finished,
  stopped,
} satisfies Record<RunStateKind, unknown>;

function Node({ kind }: { kind: RunStateKind }) {
  const { color, tint } = runState(kind);
  return (
    <View
      layout={{
        width: NODE,
        height: NODE,
        alignItems: "center",
        justifyContent: "center",
      }}
      style={{ background: tint, cornerRadius: NODE / 2 }}
    >
      <Image
        image={icons[kind]}
        layout={{ width: phone(12), height: phone(12) }}
        style={{ tintColor: color }}
      />
    </View>
  );
}

function Chip({ text, color = Color.mutedForeground }: { text: string; color?: number }) {
  return (
    <View
      layout={{ paddingHorizontal: phone(5), paddingVertical: phone(1) }}
      style={{ background: Color.accent, cornerRadius: Radius.sm }}
    >
      <Text
        fontSize={phone(10)}
        lineHeight={phone(13)}
        fontWeight="medium"
        color={color}
        numberOfLines={1}
      >
        {text}
      </Text>
    </View>
  );
}

type BlockRow = ProgressVisit | ProgressJoin | ProgressSubflow;

function TimelineRow({
  row,
  last,
  onOpenSubflow,
}: {
  row: BlockRow;
  last: boolean;
  onOpenSubflow: (row: ProgressSubflow) => void;
}) {
  const view = progressRowView(row);
  const opensSubflow = row.kind === "subflow";
  const tap = useMemo(
    () => (opensSubflow ? [new TapGestureRecognizer()] : undefined),
    [opensSubflow],
  );
  useLayoutEffect(() => {
    const gesture = tap?.[0];
    if (gesture && row.kind === "subflow") gesture.onTap = () => onOpenSubflow(row);
  }, [onOpenSubflow, row, tap]);
  return (
    <View layout={{ flexDirection: "row", gap: Spacing[3] }}>
      <View layout={{ width: NODE, alignItems: "center" }}>
        <Node kind={view.state} />
        {last ? null : (
          <View layout={{ width: 1, flexGrow: 1 }} style={{ background: Color.border }} />
        )}
      </View>
      <View
        gestureRecognizers={tap}
        layout={{ flex: 1, gap: Spacing[1], paddingBottom: last ? 0 : Spacing[4] }}
      >
        <View layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[2] }}>
          <Text
            layout={{ flex: 1 }}
            fontSize={15}
            lineHeight={20}
            fontWeight="semibold"
            color={Color.foreground}
          >
            {view.title}
          </Text>
          {view.visits ? <Chip text={view.visits} color={Color.statusWaiting} /> : null}
          <Text fontSize={12} color={Color.subtleForeground}>
            {clockTime(view.at)}
          </Text>
          {view.opens ? (
            <Text fontSize={16} color={Color.subtleForeground}>
              ›
            </Text>
          ) : null}
        </View>
        {view.progress ? (
          <Text fontSize={13} lineHeight={18} color={Color.statusWaiting}>
            {view.progress}
          </Text>
        ) : null}
        {view.exit ? <Chip text={`→ ${view.exit}`} /> : null}
      </View>
    </View>
  );
}

function ParallelGroup({
  at,
  branches,
  onOpenSubflow,
}: {
  at: string;
  branches: readonly (readonly ProgressRow[])[];
  onOpenSubflow: (row: ProgressSubflow) => void;
}) {
  return (
    <View layout={{ flexDirection: "row", gap: Spacing[3] }}>
      <View layout={{ width: NODE, alignItems: "center" }}>
        <Node kind="waiting" />
        <View layout={{ width: 1, flexGrow: 1 }} style={{ background: Color.border }} />
      </View>
      <View
        layout={{
          flex: 1,
          gap: Spacing[3],
          marginBottom: Spacing[4],
          padding: Spacing[3],
        }}
        style={{ cornerRadius: Radius.lg }}
      >
        <View layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[2] }}>
          <Text fontSize={11} lineHeight={14} fontWeight="semibold" color={Color.subtleForeground}>
            {parallelLabel(branches.length).toUpperCase()}
          </Text>
          <Text layout={{ flex: 1 }} textAlign="end" fontSize={12} color={Color.subtleForeground}>
            {clockTime(at)}
          </Text>
        </View>
        {branches.map((lane, laneIndex) => (
          <View key={`lane-${String(laneIndex)}`} layout={{ gap: Spacing[3] }}>
            <Text
              fontSize={11}
              lineHeight={14}
              fontWeight="semibold"
              color={Color.subtleForeground}
            >
              {`Lane ${String(laneIndex + 1)}`}
            </Text>
            <TimelineEntries rows={lane} onOpenSubflow={onOpenSubflow} />
          </View>
        ))}
        <DashedBorder color={Color.border} cornerRadius={Radius.lg} />
      </View>
    </View>
  );
}

function TimelineEntries({
  rows,
  onOpenSubflow,
}: {
  rows: readonly ProgressRow[];
  onOpenSubflow: (row: ProgressSubflow) => void;
}) {
  return (
    <View layout={{ alignSelf: "stretch" }}>
      {rows.map((row, index) =>
        row.kind === "parallel" ? (
          <ParallelGroup
            key={row.key}
            at={row.at}
            branches={row.branches}
            onOpenSubflow={onOpenSubflow}
          />
        ) : (
          <TimelineRow
            key={progressRowView(row).key}
            row={row}
            last={index === rows.length - 1}
            onOpenSubflow={onOpenSubflow}
          />
        ),
      )}
    </View>
  );
}

export function TimelineView({
  rows,
  empty,
  onOpenSubflow,
}: {
  rows: readonly ProgressRow[];
  empty: string;
  onOpenSubflow: (row: ProgressSubflow) => void;
}) {
  if (rows.length === 0) {
    return (
      <Text fontSize={14} lineHeight={20} color={Color.mutedForeground}>
        {empty}
      </Text>
    );
  }
  return <TimelineEntries rows={rows} onOpenSubflow={onOpenSubflow} />;
}
