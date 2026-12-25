import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { SUBFLOW_EXPANDED_BLOCKS_LIMIT } from "@agent-easel/contracts";

const settingsTabs = [
  "connection",
  "agent-reporting",
  "devices",
  "server-updates",
  "diagnostics",
  "run-titles",
  "run-images",
  "appearance",
  "keyboard",
  "desktop",
  "chat-model",
  "chat-discord",
] as const;
type SettingsTab = (typeof settingsTabs)[number];
/**
 * `from`: the section a cross-section link opened this one over. It stays open underneath with its
 * unsaved edits, and Esc or ✕ returns to it.
 */
export type SettingsSelection = { tab: SettingsTab; from?: SettingsTab };
/** A known Settings section, or undefined for removed and unknown ones. */
function settingsTab(value: unknown): SettingsTab | undefined {
  return settingsTabs.find((tab) => tab === value);
}
type TriggerSelection = { tab: "triggers"; triggerId?: string };

export type FlowBlockFocus = {
  blockId: string;
  blockFlowId: string;
  blockName: string;
  placementPath: readonly string[];
  placementFlowIds: readonly string[];
  request: number;
  revision: number;
};

export type StudioSelection =
  | { tab: "flows"; flowId?: string; fromTrigger?: string; blockFocus?: FlowBlockFocus }
  /** A Flow and its optional Trigger stay open beneath the Agent. */
  | { tab: "agents"; agentId?: string; fromFlow?: string; fromTrigger?: string }
  | TriggerSelection;
type AppSearch = { settings?: SettingsSelection; studio?: StudioSelection };

function searchRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
function studioSelection(value: unknown): StudioSelection | undefined {
  const selection = searchRecord(value);
  if (selection.tab === "flows")
    return {
      tab: "flows",
      ...(typeof selection.flowId === "string" && {
        flowId: selection.flowId,
        ...(typeof selection.fromTrigger === "string" && { fromTrigger: selection.fromTrigger }),
        ...(flowBlockFocus(selection.blockFocus) && {
          blockFocus: flowBlockFocus(selection.blockFocus)!,
        }),
      }),
    };
  if (selection.tab === "agents")
    return {
      tab: "agents",
      ...(typeof selection.agentId === "string" ? { agentId: selection.agentId } : {}),
      ...(typeof selection.fromFlow === "string" && {
        fromFlow: selection.fromFlow,
        ...(typeof selection.fromTrigger === "string" && { fromTrigger: selection.fromTrigger }),
      }),
    };
  if (selection.tab === "triggers") {
    return {
      tab: "triggers",
      ...(typeof selection.triggerId === "string" && { triggerId: selection.triggerId }),
    };
  }
  return undefined;
}

function flowBlockFocus(value: unknown): FlowBlockFocus | undefined {
  const focus = searchRecord(value);
  if (
    typeof focus.blockId !== "string" ||
    typeof focus.blockFlowId !== "string" ||
    typeof focus.blockName !== "string" ||
    !Array.isArray(focus.placementPath) ||
    focus.placementPath.length > SUBFLOW_EXPANDED_BLOCKS_LIMIT ||
    !focus.placementPath.every((part) => typeof part === "string") ||
    !Array.isArray(focus.placementFlowIds) ||
    focus.placementFlowIds.length !== focus.placementPath.length ||
    !focus.placementFlowIds.every((part) => typeof part === "string") ||
    typeof focus.request !== "number" ||
    !Number.isSafeInteger(focus.request) ||
    typeof focus.revision !== "number" ||
    !Number.isSafeInteger(focus.revision)
  )
    return undefined;
  return {
    blockId: focus.blockId,
    blockFlowId: focus.blockFlowId,
    blockName: focus.blockName,
    placementPath: focus.placementPath,
    placementFlowIds: focus.placementFlowIds,
    request: focus.request,
    revision: focus.revision,
  };
}
export function validateAppSearch(search: Record<string, unknown>): AppSearch {
  const studio = studioSelection(search.studio);
  const settings = searchRecord(search.settings);
  const tab = settingsTab(settings.tab);
  const from = settingsTab(settings.from);
  return {
    ...(studio && { studio }),
    ...(tab && { settings: { tab, ...(from && from !== tab && { from }) } }),
  };
}

export function studioMask(selection: StudioSelection) {
  if (selection.tab === "flows")
    return selection.flowId
      ? { to: "/studio/flows/$flowId" as const, params: { flowId: selection.flowId } }
      : { to: "/studio/flows" as const };
  if (selection.tab === "agents")
    return selection.agentId
      ? { to: "/studio/agents/$agentId" as const, params: { agentId: selection.agentId } }
      : { to: "/studio/agents" as const };
  if (selection.triggerId === "new") return { to: "/studio/triggers/new/github-issues" as const };
  return selection.triggerId
    ? { to: "/studio/triggers/$triggerId" as const, params: { triggerId: selection.triggerId } }
    : { to: "/studio/triggers" as const };
}
export function settingsMask(selection: SettingsSelection) {
  return {
    to: "/settings/$" as const,
    params: {
      _splat:
        selection.tab === "chat-model"
          ? "chat-control/model"
          : selection.tab === "chat-discord"
            ? "chat-control/discord"
            : selection.tab,
    },
  };
}
/** The Settings section a location shows, named by its search or masked path. */
export function settingsTabAt(location: { pathname: string; search: unknown }) {
  return (
    validateAppSearch(searchRecord(location.search)).settings?.tab ??
    settingsTabs.find(
      (tab) => `/settings/${settingsMask({ tab }).params._splat}` === location.pathname,
    )
  );
}
/** Whether the Settings section `tab` stays open at a location: shown, or open beneath it. */
export function settingsKeepsTab(
  location: { pathname: string; search: unknown },
  tab: SettingsTab,
) {
  const from = validateAppSearch(searchRecord(location.search)).settings?.from;
  return settingsTabAt(location) === tab || from === tab;
}
export function useSettings() {
  return useSearch({ from: "__root__", select: (search) => search.settings });
}
export function useStudio() {
  return useSearch({ from: "__root__", select: (search) => search.studio });
}
export function useSettingsOptions(selection: SettingsSelection) {
  const pathname = useLocation({ select: (location) => location.pathname });
  const studio = useStudio();
  return {
    to: pathname,
    search: { ...(studio && { studio }), settings: selection },
    mask: settingsMask(selection),
    resetScroll: false,
  };
}
export function useStudioOptions(selection: StudioSelection) {
  const pathname = useLocation({ select: (location) => location.pathname });
  return {
    to: pathname,
    search: { studio: selection },
    mask: studioMask(selection),
    resetScroll: false,
  };
}
export function useStudioNavigation() {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  return (selection: StudioSelection | undefined) =>
    navigate({
      to: pathname,
      search: selection ? { studio: selection } : {},
      ...(selection ? { mask: studioMask(selection) } : {}),
      resetScroll: false,
    });
}
/**
 * Opens Studio from the keyboard or palette. Opening an open Studio again does nothing, so it
 * keeps its selection and history; choosing a Flow or Agent shows it.
 */
export function useOpenStudio() {
  const studioOpen = !!useStudio();
  const navigate = useStudioNavigation();
  return (selection: StudioSelection) => {
    const definition =
      selection.tab === "flows"
        ? selection.flowId
        : selection.tab === "agents"
          ? selection.agentId
          : selection.triggerId;
    if (studioOpen && !definition) return;
    void navigate(selection);
  };
}
export function useSettingsNavigation() {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const studio = useStudio();
  return (selection: SettingsSelection | undefined) =>
    navigate({
      to: pathname,
      search: { ...(studio && { studio }), ...(selection && { settings: selection }) },
      ...(selection
        ? { mask: settingsMask(selection) }
        : studio
          ? { mask: studioMask(studio) }
          : {}),
      resetScroll: false,
    });
}
