import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ScreenHeader, SegmentedControl, type ScreenHeaderAction } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { createStackNavigator, useNavigation, type StackNavigationProp } from "nitro-ui-navigation";
import { ScrollView, ScrollViewContent, TapGestureRecognizer, Text, View } from "nitro-ui-renderer";
import { Dimmed, ServerUnreachableBanner } from "../../components/ServerUnreachableBanner.tsx";
import { useServerStatus } from "../../connection/use-server-status.ts";
import { libraryStore } from "../../library/native-library.ts";
import {
  agentDetailSections,
  flowDetailBlocks,
  type AgentListRow,
  type DetailRow,
  type FlowListRow,
} from "../../library/presentation.ts";
import back from "../../assets/icons/arrow-left.svg";
import search from "../../assets/icons/search.svg";
import { Color, Radius, Spacing } from "../../theme/tokens.ts";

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

const ios = Platform.OS === "ios";
const SEARCH_ACTION: ScreenHeaderAction = { id: "search", label: "Search", icon: search };
const HEADER_ACTIONS: ScreenHeaderAction[] = ios ? [] : [SEARCH_ACTION];
const cardRadius = ios ? 22 : Radius.xl;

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

function StaleLibrary({
  server,
  children,
}: {
  server: { unreachable: boolean; fetchedAt: string | null; retry: () => void };
  children: ReactNode;
}) {
  return (
    <>
      {server.unreachable ? (
        <ServerUnreachableBanner fetchedAt={server.fetchedAt} onRetry={server.retry} />
      ) : null}
      <Dimmed dim={server.unreachable} gap={Spacing[4]}>
        {children}
      </Dimmed>
    </>
  );
}

function CardShell({ children }: { children: ReactNode }) {
  return (
    <View
      layout={{ overflow: "hidden" }}
      style={{ background: Color.card, cornerRadius: cardRadius }}
    >
      {children}
    </View>
  );
}

function SeparatedRows<Item>({
  items,
  keyOf,
  render,
}: {
  items: readonly Item[];
  keyOf: (item: Item) => string;
  render: (item: Item) => ReactNode;
}) {
  return (
    <>
      {items.map((item, index) => (
        <View key={keyOf(item)}>
          {index > 0 ? (
            <View
              layout={{ height: 1, marginLeft: Spacing[4] }}
              style={{ background: Color.border }}
            />
          ) : null}
          {render(item)}
        </View>
      ))}
    </>
  );
}

function Row({
  title,
  meta,
  trailing,
  onPress,
}: {
  title: string;
  meta: string;
  trailing?: string;
  onPress: () => void;
}) {
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = onPress;
    return [gesture];
  }, [onPress]);
  return (
    <View
      gestureRecognizers={tap}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing[3],
        paddingVertical: Spacing[3],
        paddingHorizontal: Spacing[4],
      }}
    >
      <View layout={{ flex: 1, gap: Spacing[0.5] }}>
        <Text fontSize={16} fontWeight="semibold" color={Color.foreground} numberOfLines={1}>
          {title}
        </Text>
        <Text fontSize={13} color={Color.mutedForeground} numberOfLines={2}>
          {meta}
        </Text>
      </View>
      {trailing ? (
        <Text fontSize={13} color={Color.subtleForeground}>
          {trailing}
        </Text>
      ) : null}
      <Text fontSize={18} color={Color.subtleForeground}>
        ›
      </Text>
    </View>
  );
}

function SectionHeading({ label }: { label: string }) {
  return (
    <Text fontSize={13} fontWeight="semibold" color={Color.subtleForeground}>
      {label}
    </Text>
  );
}

function DetailLines({ rows }: { rows: readonly DetailRow[] }) {
  return (
    <SeparatedRows
      items={rows}
      keyOf={(row) => row.id}
      render={(row) => (
        <Text
          fontSize={16}
          color={Color.foreground}
          layout={{ paddingHorizontal: Spacing[4], paddingVertical: Spacing[3] }}
        >
          {row.title}
        </Text>
      )}
    />
  );
}

function ListCard<Item extends { id: string }>({
  items,
  loaded,
  empty,
  render,
}: {
  items: readonly Item[];
  loaded: boolean;
  empty: string;
  render: (item: Item) => ReactNode;
}) {
  return (
    <CardShell>
      <SeparatedRows items={items} keyOf={(item) => item.id} render={render} />
      {loaded && items.length === 0 ? (
        <Text fontSize={15} color={Color.mutedForeground} layout={{ padding: Spacing[4] }}>
          {empty}
        </Text>
      ) : null}
    </CardShell>
  );
}

function FlowList({ flows, loaded }: { flows: readonly FlowListRow[]; loaded: boolean }) {
  const navigation = useNavigation<StackNavigationProp<LibraryRoutes>>();
  return (
    <ListCard
      items={flows}
      loaded={loaded}
      empty="No Flows yet"
      render={(row) => (
        <Row
          title={row.name}
          meta={row.meta}
          trailing={row.runs}
          onPress={() => navigation.navigate("FlowDetail", { flowId: row.id })}
        />
      )}
    />
  );
}

function AgentList({ agents, loaded }: { agents: readonly AgentListRow[]; loaded: boolean }) {
  const navigation = useNavigation<StackNavigationProp<LibraryRoutes>>();
  return (
    <ListCard
      items={agents}
      loaded={loaded}
      empty="No Agents yet"
      render={(row) => (
        <Row
          title={row.name}
          meta={row.meta}
          onPress={() => navigation.navigate("AgentDetail", { agentId: row.id })}
        />
      )}
    />
  );
}

function LibraryStatus({ loaded, error }: { loaded: boolean; error: string | null }) {
  if (error)
    return (
      <Text fontSize={15} color={Color.destructive}>
        {error}
      </Text>
    );
  if (loaded) return null;
  return (
    <Text fontSize={15} color={Color.mutedForeground}>
      Loading Library…
    </Text>
  );
}

function LibraryHome() {
  const { snapshot, error, server } = useLibraryData();
  const [segment, setSegment] = useState<Segment>("flows");
  const onSegment = useCallback((id: string) => {
    setSegment(id as Segment);
  }, []);
  const loaded = snapshot !== null;
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title="Library"
        largeTitle
        tintColor={Color.foreground}
        actions={HEADER_ACTIONS}
      />
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior={INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR}
      >
        <ScrollViewContent
          layout={{
            paddingHorizontal: Spacing[4],
            paddingTop: ios ? Spacing[2] : Spacing[3],
            paddingBottom: Spacing[10],
            gap: Spacing[4],
          }}
        >
          <SegmentedControl segments={SEGMENTS} selectedId={segment} onSelect={onSegment} />
          <StaleLibrary server={server}>
            <LibraryStatus loaded={loaded} error={error} />
            {segment === "flows" ? (
              <FlowList flows={snapshot?.flows ?? []} loaded={loaded} />
            ) : (
              <AgentList agents={snapshot?.agents ?? []} loaded={loaded} />
            )}
          </StaleLibrary>
        </ScrollViewContent>
      </ScrollView>
    </View>
  );
}

function DetailHeader({ title }: { title: string }) {
  const navigation = useNavigation<StackNavigationProp<LibraryRoutes>>();
  return (
    <ScreenHeader
      title={title}
      tintColor={Color.foreground}
      navigation={
        ios
          ? { id: "back", label: "Back", sfSymbol: "chevron.left" }
          : { id: "back", label: "Back", icon: back }
      }
      onAction={(id) => {
        if (id === "back") navigation.goBack();
      }}
    />
  );
}

function FlowDetailScreen({ route }: { route: { params: LibraryRoutes["FlowDetail"] } }) {
  const { snapshot, server } = useLibraryData();
  const flow = snapshot?.flowDrafts.get(route.params.flowId);
  const blocks = flow ? flowDetailBlocks(flow.graph) : [];
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <DetailHeader title={flow?.name ?? "Flow"} />
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior={INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR}
      >
        <ScrollViewContent layout={{ padding: Spacing[4], gap: Spacing[3] }}>
          <StaleLibrary server={server}>
            <SectionHeading label="BLOCKS" />
            <CardShell>
              <DetailLines rows={blocks} />
              {!flow ? (
                <Text fontSize={15} color={Color.mutedForeground} layout={{ padding: Spacing[4] }}>
                  Loading…
                </Text>
              ) : null}
            </CardShell>
          </StaleLibrary>
        </ScrollViewContent>
      </ScrollView>
    </View>
  );
}

function AgentDetailScreen({ route }: { route: { params: LibraryRoutes["AgentDetail"] } }) {
  const { snapshot, server } = useLibraryData();
  const agent = snapshot?.agentDefinitions.get(route.params.agentId);
  const sections = agent
    ? agentDetailSections(agent, snapshot?.capabilities ?? null)
    : { execution: [], exits: [] };
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <DetailHeader title={agent?.name ?? "Agent"} />
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior={INSET_SHORT_CONTENT_BELOW_NAVIGATION_BAR}
      >
        <ScrollViewContent layout={{ padding: Spacing[4], gap: Spacing[4] }}>
          <StaleLibrary server={server}>
            <View layout={{ gap: Spacing[2] }}>
              <SectionHeading label="EXECUTION" />
              <CardShell>
                <SeparatedRows
                  items={sections.execution}
                  keyOf={(row) => row.label}
                  render={(row) => (
                    <View
                      layout={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        gap: Spacing[3],
                        paddingHorizontal: Spacing[4],
                        paddingVertical: Spacing[3],
                      }}
                    >
                      <Text fontSize={15} color={Color.mutedForeground}>
                        {row.label}
                      </Text>
                      <Text fontSize={15} color={Color.foreground} numberOfLines={1}>
                        {row.value}
                      </Text>
                    </View>
                  )}
                />
              </CardShell>
            </View>
            <View layout={{ gap: Spacing[2] }}>
              <SectionHeading label="EXITS" />
              <CardShell>
                <DetailLines rows={sections.exits} />
                {agent && sections.exits.length === 0 ? (
                  <Text
                    fontSize={15}
                    color={Color.mutedForeground}
                    layout={{ padding: Spacing[4] }}
                  >
                    No exits
                  </Text>
                ) : null}
              </CardShell>
            </View>
          </StaleLibrary>
        </ScrollViewContent>
      </ScrollView>
    </View>
  );
}

export function LibraryStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: ios, headerTintColor: Color.foreground }}>
      <Stack.Screen name="LibraryHome" component={LibraryHome} options={{ title: "Library" }} />
      <Stack.Screen name="FlowDetail" component={FlowDetailScreen} options={{ title: "Flow" }} />
      <Stack.Screen name="AgentDetail" component={AgentDetailScreen} options={{ title: "Agent" }} />
    </Stack.Navigator>
  );
}
