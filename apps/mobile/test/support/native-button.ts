import { screen } from "nitro-ui-testing-library";

export function nativeButton(label: string) {
  const [button] = screen.container.queryAll((instance) => instance.props.label === label);
  if (!button) throw new Error(`There is no button labelled ${label}.`);
  return button.props as { readonly enabled: boolean; readonly onPress: () => void };
}
