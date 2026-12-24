import { Platform } from "nitro-ui-core";
import { Color } from "../theme/tokens.ts";

export const barOptions = (title?: string) => ({
  title,
  headerShown: Platform.OS === "ios",
  headerTintColor: Color.foreground,
});
