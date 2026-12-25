import { createLink } from "@tanstack/react-router";
import { forwardRef, type ComponentProps } from "react";
import { TextLink } from "@/components/ui/text-link";
import { cn } from "@/lib/utils";
import {
  useSettingsOptions,
  useStudioOptions,
  useStudio,
  type StudioSelection,
  type SettingsSelection,
} from "../settings-navigation.ts";

const StyledAnchor = forwardRef<HTMLAnchorElement, ComponentProps<"a">>(function StyledAnchor(
  { className, ...props },
  ref,
) {
  return (
    <a
      ref={ref}
      className={cn(
        "rounded-sm text-link underline-offset-4 outline-none hover:underline focus-ring",
        className,
      )}
      {...props}
    />
  );
});
export const AppLink = createLink(StyledAnchor);

export function SettingsLink({
  selection,
  ...props
}: {
  selection: SettingsSelection;
  children: React.ReactNode;
  className?: string;
  "aria-label"?: string;
}) {
  const options = useSettingsOptions(selection);
  return <AppLink {...options} {...props} />;
}

type StudioLinkProps = {
  selection: StudioSelection;
  children: React.ReactNode;
  className?: string;
  "aria-current"?: ComponentProps<"a">["aria-current"];
  "aria-label"?: string;
  "aria-describedby"?: ComponentProps<"a">["aria-describedby"];
};

export function StudioLink({ selection, ...props }: StudioLinkProps) {
  const options = useStudioOptions(selection);
  return <AppLink {...options} {...props} />;
}

type TextLinkLook = Pick<ComponentProps<typeof TextLink>, "tone" | "trailingIcon" | "className">;

export function SettingsTextLink({
  selection,
  children,
  ...look
}: TextLinkLook & { selection: SettingsSelection; children: React.ReactNode }) {
  return (
    <TextLink asChild {...look}>
      <SettingsLink selection={selection}>{children}</SettingsLink>
    </TextLink>
  );
}

export function StudioTextLink({
  selection,
  children,
  ...look
}: TextLinkLook & { selection: StudioSelection; children: React.ReactNode }) {
  return (
    <TextLink asChild {...look}>
      <StudioLink selection={selection}>{children}</StudioLink>
    </TextLink>
  );
}

/** Opens an Agent over the current Flow and any Trigger that opened that Flow. */
export function FlowAgentLink({
  agentId,
  flowId,
  ...props
}: Omit<StudioLinkProps, "selection"> & { agentId: string; flowId: string }) {
  const studio = useStudio();
  const fromTrigger = studio?.tab === "flows" ? studio.fromTrigger : undefined;
  return (
    <StudioLink
      selection={{ tab: "agents", agentId, fromFlow: flowId, ...(fromTrigger && { fromTrigger }) }}
      {...props}
    />
  );
}
