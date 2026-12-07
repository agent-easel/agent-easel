import { useState } from "react";
import type { RunDetail } from "@agent-easel/contracts";
import type { ProgressRow, ProgressSubflow } from "@agent-easel/domain-validation";
import { Text, View } from "nitro-ui-renderer";
import { nativeClipboard } from "../access/native-clipboard.ts";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import {
  CardHeading,
  CardLabel,
  CardText,
  DetailCard,
  GhostButton,
  LabelledRow,
  Notice,
  OpenLink,
  RowDivider,
} from "./detail-parts.tsx";
import { inputView, type InputViewOptions } from "./input-view.ts";
import { progressRows, type RunDetailBundle } from "./run-detail.ts";
import { resultView } from "./result-view.ts";
import { TimelineView } from "./TimelineView.tsx";

export function ProgressPanel({
  bundle,
  scope,
  empty,
  onOpenSubflow,
}: {
  bundle: RunDetailBundle | null;
  scope: readonly string[];
  empty: string;
  onOpenSubflow: (row: ProgressSubflow) => void;
}) {
  if (!bundle) {
    return (
      <Text fontSize={14} color={Color.mutedForeground}>
        Loading Run…
      </Text>
    );
  }
  let rows: readonly ProgressRow[] = [];
  let failure: string | null = null;
  try {
    rows = progressRows(bundle, scope);
  } catch (cause) {
    failure = cause instanceof Error ? cause.message : "This timeline is unavailable.";
  }
  if (failure) return <Notice text={failure} tone="problem" />;
  return <TimelineView rows={rows} empty={empty} onOpenSubflow={onOpenSubflow} />;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <GhostButton
      label={copied ? "Copied" : "Copy"}
      onPress={() => {
        void nativeClipboard.copy(text).then(() => setCopied(true));
      }}
    />
  );
}

export function ResultPanel({ run }: { run: RunDetail }) {
  const view = resultView(run);
  if (view.state !== "reached") {
    return (
      <View layout={{ alignSelf: "stretch", gap: Spacing[1] }}>
        <Text fontSize={15} lineHeight={20} fontWeight="semibold" color={Color.mutedForeground}>
          {view.title}
        </Text>
        <Text fontSize={13} lineHeight={18} color={Color.subtleForeground}>
          {view.body ?? ""}
        </Text>
      </View>
    );
  }
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[3] }}>
      <DetailCard>
        <CardHeading
          title={view.title}
          trailing={view.copyText ? <CopyButton text={view.copyText} /> : null}
        />
        {view.flag ? (
          <View layout={{ paddingHorizontal: Spacing[4] }}>
            <Notice text={view.flag} tone="problem" />
          </View>
        ) : null}
        {view.body ? <CardText text={view.body} /> : null}
        {view.openUrl ? (
          <View layout={{ paddingHorizontal: Spacing[4], paddingBottom: Spacing[4] }}>
            <OpenLink label="Open in T3 Code ↗" url={view.openUrl} />
          </View>
        ) : null}
      </DetailCard>
      {view.artefacts.length > 0 ? (
        <DetailCard>
          {view.artefacts.map((artefact, index) => (
            <View key={`${artefact.label}-${artefact.value}`}>
              {index > 0 ? <RowDivider /> : null}
              <LabelledRow label={artefact.label} value={artefact.value} url={artefact.url} />
            </View>
          ))}
        </DetailCard>
      ) : null}
    </View>
  );
}

export function InputPanel({ run, options }: { run: RunDetail; options: InputViewOptions }) {
  const view = inputView(run, options);
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[3] }}>
      <DetailCard>
        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            gap: Spacing[2],
            paddingTop: Spacing[2],
          }}
        >
          <View layout={{ flex: 1 }}>
            <CardLabel text="Prompt" />
          </View>
          <View layout={{ paddingRight: Spacing[4] }}>
            <CopyButton text={view.prompt} />
          </View>
        </View>
        <CardText text={view.prompt} />
        {view.images.length > 0 ? (
          <View
            layout={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: Spacing[2],
              paddingHorizontal: Spacing[4],
            }}
          >
            {view.images.map((image) => (
              <View
                key={image.label}
                layout={{
                  width: 150,
                  height: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  paddingHorizontal: Spacing[2],
                }}
                style={{ background: Color.accent, cornerRadius: Radius.md }}
              >
                <Text fontSize={11} lineHeight={14} color={Color.mutedForeground} numberOfLines={2}>
                  {image.label}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </DetailCard>
      <DetailCard>
        {view.rows.map((row, index) => (
          <View key={row.label}>
            {index > 0 ? <RowDivider /> : null}
            <LabelledRow label={row.label} value={row.value} accent={row.accent} url={null} />
          </View>
        ))}
        {view.originUrl ? (
          <View layout={{ paddingHorizontal: Spacing[4], paddingBottom: Spacing[4] }}>
            <OpenLink label="Open the issue ↗" url={view.originUrl} />
          </View>
        ) : null}
      </DetailCard>
      <View layout={{ alignSelf: "stretch" }} style={{ opacity: 0.5 }}>
        <Text
          layout={{ alignSelf: "stretch", paddingVertical: Spacing[3] }}
          textAlign="center"
          fontSize={15}
          fontWeight="semibold"
          color={Color.mutedForeground}
        >
          ↺ Start again with this input
        </Text>
      </View>
    </View>
  );
}
