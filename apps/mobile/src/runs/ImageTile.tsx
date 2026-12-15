import { useMemo } from "react";
import { Image, View } from "nitro-ui-renderer";
import { ImageLoader } from "nitro-ui-renderer/hybrids";
import { Color, Radius } from "../theme/tokens.ts";
import { stagedImageBytes } from "./native-start.ts";

export function ImageTile({ sha256, size }: { readonly sha256: string; readonly size: number }) {
  const loader = useMemo(
    () =>
      new ImageLoader(async () => {
        const bytes = await stagedImageBytes(sha256);
        return bytes.buffer as ArrayBuffer;
      }),
    [sha256],
  );
  return (
    <View
      layout={{ width: size, height: size, overflow: "hidden" }}
      style={{ background: Color.accent, cornerRadius: Radius.lg }}
    >
      <Image
        image={loader}
        resizeMode="cover"
        recyclingKey={sha256}
        layout={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      />
    </View>
  );
}
