import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { ScreenHeader, SegmentedControl } from "app-platformchrome";
import { createStackNavigator, useNavigation, type StackNavigationProp } from "nitro-ui-navigation";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import bot from "../../assets/icons/bot.svg";
import workflow from "../../assets/icons/workflow.svg";
import { CardRows } from "../../components/Card.tsx";
import { EmptyState, LoadingState } from "../../components/ListState.tsx";
import { NavigationRow, TextRow, ValueRow } from "../../components/Row.tsx";
import { SectionHeading } from "../../components/SectionHeading.tsx";
import { Dimmed, ServerUnreachableBanner } from "../../components/ServerUnreachableBanner.tsx";
import { useServerStatus } from "../../connection/use-server-status.ts";
import { libraryStore } from "../../library/native-library.ts";
import {
  agentDetailSections,
  flowDetailBlocks,
  type AgentListRow,
  type FlowListRow,
} from "../../library/presentation.ts";
import { Color, Spacing } from "../../theme/tokens.ts";
import { barOptions } from "../bar-options.ts";

type LibraryRoutes = {
  LibraryHome: undefined;
  FlowDetail: { flowId: string };
  AgentDetail: { agentId: string };
};

type Segment = "flows" | "agents";

const SEGMENTS = [
  { id: "flows", label: "Flows" },
  { id: "agents", label: "Agents" },
] as const;

const Stack = createStackNavigator<LibraryRoutes>();

const INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR = "always";

function useLibraryData() {
  const state = useSyncExternalStore(libraryStore.subscribe, libraryStore.snapshot);
  const { unreachable, retry } = useServerStatus();
  useEffect(() => {
    void libraryStore.refresh();
  }, []);
  return {
    snapshot: state.library,
    error: state.error,
    server: { unreachable, fetchedAt: state.fetchedAt, retry },
  };
}

type LibraryData = ReturnType<typeof useLibraryData>;

function LibraryContent({
  data: { snapshot, error, server },
  top,
  children,
}: {
  data: LibraryData;
  top?: ReactNode;
  children: ReactNode;
}) {
  return (
    <ScrollView
      layout={{ flex: 1 }}
      contentInsetAdjustmentBehavior={INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR}
    >
      <ScrollViewContent
        layout={{
          alignSelf: "stretch",
          gap: Spacing[4],
          paddingTop: Spacing[2],
          paddingHorizontal: Spacing[4],
          paddingBottom: Spacing[8],
        }}
      >
        {top ?? null}
        {server.unreachable ? (
          <ServerUnreachableBanner fetchedAt={server.fetchedAt} onRetry={server.retry} />
        ) : null}
        <Dimmed dim={server.unreachable} gap={Spacing[4]}>
          {error ? (
            <Text fontSize={15} lineHeight={20} color={Color.destructive}>
              {error}
            </Text>
          ) : null}
          {snapshot === null && !error && !server.unreachable ? <LoadingState /> : null}
          {snapshot === null ? null : children}
        </Dimmed>
      </ScrollViewContent>
    </ScrollView>
  );
}

function FlowList({ flows }: { flows: readonly FlowListRow[] }) {
  const navigation = useNavigation<StackNavigationProp<LibraryRoutes>>();
  if (flows.length === 0) return <EmptyState text="No Flows yet" />;
  return (
    <CardRows
      items={flows}
      keyOf={(row) => row.id}
      render={(row) => (
        <NavigationRow
          icon={workflow}
          title={row.name}
          meta={row.meta}
          trailing={row.runs}
          onPress={() => navigation.navigate("FlowDetail", { flowId: row.id })}
        />
      )}
    />
  );
}

function AgentList({ agents }: { agents: readonly AgentListRow[] }) {
  const navigation = useNavigation<StackNavigationProp<LibraryRoutes>>();
  if (agents.length === 0) return <EmptyState text="No Agents yet" />;
  return (
    <CardRows
      items={agents}
      keyOf={(row) => row.id}
      render={(row) => (
        <NavigationRow
          icon={bot}
          title={row.name}
          meta={row.meta}
          onPress={() => navigation.navigate("AgentDetail", { agentId: row.id })}
        />
      )}
    />
  );
}

function LibraryHome() {
  const data = useLibraryData();
  const [segment, setSegment] = useState<Segment>("flows");
  const onSegment = useCallback((id: string) => {
    setSegment(id as Segment);
  }, []);
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader title="Library" largeTitle tintColor={Color.foreground} />
      <LibraryContent
        data={data}
        top={<SegmentedControl segments={SEGMENTS} selectedId={segment} onSelect={onSegment} />}
      >
        {segment === "flows" ? (
          <FlowList flows={data.snapshot?.flows ?? []} />
        ) : (
          <AgentList agents={data.snapshot?.agents ?? []} />
        )}
      </LibraryContent>
    </View>
  );
}

function LibraryDetail({
  title,
  data,
  children,
}: {
  title: string;
  data: LibraryData;
  children: ReactNode;
}) {
  const navigation = useNavigation<StackNavigationProp<LibraryRoutes>>();
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader title={title} tintColor={Color.foreground} onBack={() => navigation.goBack()} />
      <LibraryContent data={data}>{children}</LibraryContent>
    </View>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[2] }}>
      <SectionHeading label={label} />
      {children}
    </View>
  );
}

function FlowDetailScreen({ route }: { route: { params: LibraryRoutes["FlowDetail"] } }) {
  const data = useLibraryData();
  const flow = data.snapshot?.flowDrafts.get(route.params.flowId);
  return (
    <LibraryDetail title={flow?.name ?? "Flow"} data={data}>
      {flow ? (
        <Section label="Blocks">
          <CardRows
            items={flowDetailBlocks(flow.graph)}
            keyOf={(row) => row.id}
            render={(row) => <TextRow text={row.title} />}
          />
        </Section>
      ) : (
        <EmptyState text="This Flow is no longer in the Library" />
      )}
    </LibraryDetail>
  );
}

function AgentDetailScreen({ route }: { route: { params: LibraryRoutes["AgentDetail"] } }) {
  const data = useLibraryData();
  const agent = data.snapshot?.agentDefinitions.get(route.params.agentId);
  if (!agent) {
    return (
      <LibraryDetail title="Agent" data={data}>
        <EmptyState text="This Agent is no longer in the Library" />
      </LibraryDetail>
    );
  }
  const { execution, exits } = agentDetailSections(agent, data.snapshot?.capabilities ?? null);
  return (
    <LibraryDetail title={agent.name} data={data}>
      <Section label="Execution">
        <CardRows
          items={execution}
          keyOf={(row) => row.label}
          render={(row) => <ValueRow label={row.label} value={row.value} />}
        />
      </Section>
      {exits.length === 0 ? null : (
        <Section label="Exits">
          <CardRows
            items={exits}
            keyOf={(row) => row.id}
            render={(row) => <TextRow text={row.title} />}
          />
        </Section>
      )}
    </LibraryDetail>
  );
}

export function LibraryStack() {
  return (
    <Stack.Navigator screenOptions={barOptions()}>
      <Stack.Screen name="LibraryHome" component={LibraryHome} options={{ title: "Library" }} />
      <Stack.Screen name="FlowDetail" component={FlowDetailScreen} options={{ title: "Flow" }} />
      <Stack.Screen name="AgentDetail" component={AgentDetailScreen} options={{ title: "Agent" }} />
    </Stack.Navigator>
  );
}
