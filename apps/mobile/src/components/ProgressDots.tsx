import { useEffect, useState } from "react";
import { View } from "nitro-ui-renderer";
import { Color, Radius } from "../theme/tokens.ts";

const DOTS = [0, 1, 2] as const;
const STEP_MS = 400;

export function ProgressDots() {
  const [lit, setLit] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setLit((current) => (current + 1) % DOTS.length), STEP_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <View layout={{ flexDirection: "row", gap: 6 }}>
      {DOTS.map((dot) => (
        <View
          key={dot}
          layout={{ width: 8, height: 8 }}
          style={{
            background: dot === lit ? Color.statusWaiting : Color.border,
            cornerRadius: Radius.pill,
          }}
        />
      ))}
    </View>
  );
}
