import { DeviceAccess } from "app-deviceaccess";

export const nativeClipboard = {
  copy: (text: string) => {
    DeviceAccess.copyText(text);
    return Promise.resolve();
  },
};
