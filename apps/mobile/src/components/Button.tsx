import { PlatformButton } from "app-platformchrome";
import { Color, Spacing } from "../theme/tokens.ts";
import type { ControlIcon } from "./icons.ts";

type Icon = (typeof ControlIcon)[keyof typeof ControlIcon];

interface ButtonProps {
  readonly label: string;
  readonly icon?: Icon;
  readonly enabled?: boolean;
  readonly onPress: () => void;
}

export function Button({
  variant,
  ...button
}: ButtonProps & { readonly variant: "primary" | "secondary" }) {
  const { icon, ...props } = button;
  return <PlatformButton kind={variant} {...props} {...icon} layout={{ alignSelf: "stretch" }} />;
}

export function SmallButton({ icon, ...props }: ButtonProps) {
  return <PlatformButton kind="small" {...props} {...icon} />;
}

export function LinkButton({ icon, ...props }: ButtonProps) {
  return (
    <PlatformButton
      kind="plain"
      {...props}
      {...icon}
      iconTrailing={icon !== undefined}
      tintColor={Color.statusWaiting}
      layout={{ alignSelf: "flex-start", marginVertical: -Spacing[2] }}
    />
  );
}

export function IconButton({ icon, ...props }: ButtonProps & { readonly icon: Icon }) {
  return <PlatformButton kind="icon" {...props} {...icon} tintColor={Color.mutedForeground} />;
}
