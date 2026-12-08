import { useMemo } from "react";
import { TapGestureRecognizer } from "nitro-ui-renderer";

export function useTap(onPress: () => void) {
  return useMemo(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = () => onPress();
    return [gesture];
  }, [onPress]);
}
