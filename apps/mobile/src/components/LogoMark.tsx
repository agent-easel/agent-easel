import { Image, View } from "nitro-ui-renderer";
import glyph from "../assets/logo/glyph.svg";
import { Color } from "../theme/tokens.ts";

export function LogoMark({ size }: { size: number }) {
  const unit = size / 128;
  return (
    <View
      layout={{ width: size, height: size, borderWidth: 2 * unit, overflow: "hidden" }}
      style={{ background: Color.background, borderColor: Color.border, cornerRadius: 28 * unit }}
    >
      <Image
        image={glyph}
        layout={{ position: "absolute", top: 0, left: 0, width: size, height: size }}
      />
    </View>
  );
}
