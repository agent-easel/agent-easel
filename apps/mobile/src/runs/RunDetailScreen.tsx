import { useEffect, useMemo } from "react";
import { ScreenHeader } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import back from "../assets/icons/arrow-left.svg";
import { markRunViewed } from "../inbox/last-viewed.ts";
import { RunNumber } from "../components/RunNumber.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import type { RunStack } from "../screens/run-routes.ts";
import { runRowStatus } from "./run-row.ts";
import { useRuns } from "./use-runs.ts";

const ios = Platform.OS === "ios";

const runIdOf = (params: unknown) => (params as { readonly runId?: string } | undefined)?.runId;

export function RunDetailScreen() {
  const navigation = useNavigation<RunStack>();
  const { rows } = useRuns();
  const runId = runIdOf(useRoute().params);
  const run = useMemo(() => rows.find((row) => row.id === runId) ?? null, [rows, runId]);
  useEffect(() => {
    if (run && runId) markRunViewed(runId);
  }, [run, runId]);
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title="Run"
        tintColor={Color.foreground}
        navigation={ios ? undefined : { id: "back", label: "Back", icon: back }}
        onAction={() => navigation.goBack()}
      />
      <ScrollView layout={{ flex: 1 }}>
        <ScrollViewContent layout={{ alignSelf: "stretch" }}>
          <View
            layout={{
              gap: Spacing[3],
              paddingTop: ios ? Spacing[6] : Spacing[4],
              paddingHorizontal: Spacing[4],
              paddingBottom: Spacing[8],
            }}
          >
            {run ? (
              <View
                layout={{
                  alignSelf: "stretch",
                  gap: Spacing[2],
                  padding: Spacing[4],
                  borderWidth: 1,
                }}
                style={{
                  background: Color.card,
                  borderColor: Color.border,
                  cornerRadius: Radius.xl,
                }}
              >
                <View
                  layout={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  {run.number === null ? <View /> : <RunNumber number={run.number} />}
                  <StatusBadge kind={runRowStatus(run)} />
                </View>
                <Text fontSize={22} lineHeight={28} fontWeight="semibold" color={Color.foreground}>
                  {run.title}
                </Text>
                <Text fontSize={13} color={Color.mutedForeground}>
                  {`${run.flowName} · ${run.project.title}`}
                </Text>
                <Text fontSize={13} color={Color.subtleForeground}>
                  Progress, Result and Input are not on the phone yet.
                </Text>
              </View>
            ) : (
              <Text fontSize={13} color={Color.mutedForeground}>
                This Run is no longer listed.
              </Text>
            )}
          </View>
        </ScrollViewContent>
      </ScrollView>
    </View>
  );
}
