import { useLayoutEffect } from "react";
import { Application, ViewController, Window, renderRoot } from "nitro-ui-renderer";
import { App } from "./App.tsx";
import { Color } from "./theme/tokens.ts";

const IOS_LAUNCH_STORYBOARD = "LaunchScreen";

function HideSplashOnFirstLayout({ window }: { window: Window }) {
  useLayoutEffect(() => {
    window.hideSplashScreen();
  }, [window]);
  return <App />;
}

Application.registerRoot((scene) => {
  const controller = new ViewController();
  controller.view.setBackgroundColor(Color.background);
  const window = new Window(scene, controller);
  window.showSplashScreen(IOS_LAUNCH_STORYBOARD);
  renderRoot(<HideSplashOnFirstLayout window={window} />, controller);
  return window;
});
