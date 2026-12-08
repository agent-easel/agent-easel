import { useCallback } from "react";
import { Application, ViewController, Window, renderRoot } from "nitro-ui-renderer";
import { App } from "./App.tsx";
import { Color } from "./theme/tokens.ts";

const IOS_LAUNCH_STORYBOARD = "LaunchScreen";

function HideSplashWhenReady({ window }: { window: Window }) {
  const onReady = useCallback(() => window.hideSplashScreen(), [window]);
  return <App onReady={onReady} />;
}

Application.registerRoot((scene) => {
  const controller = new ViewController();
  controller.view.setBackgroundColor(Color.background);
  const window = new Window(scene, controller);
  window.showSplashScreen(IOS_LAUNCH_STORYBOARD);
  renderRoot(<HideSplashWhenReady window={window} />, controller);
  return window;
});
