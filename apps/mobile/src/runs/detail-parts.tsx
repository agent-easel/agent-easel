import { useState, type ReactNode } from "react";
import { Linking } from "nitro-ui-core";
import { Text, View } from "nitro-ui-renderer";
import { nativeClipboard } from "../access/native-clipboard.ts";
import { IconButton, LinkButton } from "../components/Button.tsx";
import { ControlIcon } from "../components/icons.ts";
import { Color, Spacing } from "../theme/tokens.ts";

const COPY_BUTTON_HEIGHT = 44;

export function CardHeading({
  children,
  copyText,
}: {
  readonly children: ReactNode;
  readonly copyText: string | null;
}) {
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing[2],
        minHeight: COPY_BUTTON_HEIGHT,
        paddingLeft: Spacing[4],
        paddingRight: Spacing[1.5],
        paddingTop: Spacing[1],
      }}
    >
      <View layout={{ flex: 1, flexDirection: "row", alignItems: "center", gap: Spacing[2] }}>
        {children}
      </View>
      {copyText ? <CopyButton text={copyText} /> : null}
    </View>
  );
}

export function CardBody({ children }: { readonly children: ReactNode }) {
  return (
    <View layout={{ gap: Spacing[3], paddingHorizontal: Spacing[4], paddingBottom: Spacing[4] }}>
      {children}
    </View>
  );
}

export function CardText({
  text,
  color = Color.foreground,
}: {
  readonly text: string;
  readonly color?: number;
}) {
  return (
    <Text fontSize={16} lineHeight={22} color={color}>
      {text}
    </Text>
  );
}

export function openExternally(url: string) {
  void Linking.openURL(url).catch(() => undefined);
}

export function OpenLink({ label, url }: { label: string; url: string }) {
  return (
    <LinkButton label={label} icon={ControlIcon.external} onPress={() => openExternally(url)} />
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      label={copied ? "Copied" : "Copy"}
      icon={copied ? ControlIcon.copied : ControlIcon.copy}
      onPress={() => {
        void nativeClipboard.copy(text).then(() => setCopied(true));
      }}
    />
  );
}

export function Notice({ text, tone = "muted" }: { text: string; tone?: "muted" | "problem" }) {
  return (
    <Text
      fontSize={15}
      lineHeight={20}
      color={tone === "problem" ? Color.destructive : Color.mutedForeground}
    >
      {text}
    </Text>
  );
}
