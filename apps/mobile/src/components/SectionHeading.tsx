import { Text } from "nitro-ui-renderer";
import { Color } from "../theme/tokens.ts";

export function SectionHeading({ label }: { readonly label: string }) {
  return (
    <Text fontSize={12} lineHeight={16} fontWeight="semibold" color={Color.mutedForeground}>
      {label.toUpperCase()}
    </Text>
  );
}
