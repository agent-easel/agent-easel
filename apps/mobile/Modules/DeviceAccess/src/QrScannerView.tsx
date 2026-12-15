import { NitroModules } from "nitro-core";
import { registerView, viewPropsSetters, type SharedViewProps } from "nitro-ui-renderer";
import type { QrScanner, ScannerStatus } from "./specs/QrScanner.nitro";

const NativeQrScanner = NitroModules.getHybridClass<typeof QrScanner>("app.deviceaccess.QrScanner");

export interface QrScannerViewProps extends SharedViewProps {
  active: boolean;
  onCode: ((code: string) => void) | undefined;
  onStatus: ((status: ScannerStatus) => void) | undefined;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    DeviceAccessQrScanner: { view: QrScanner; props: QrScannerViewProps };
  }
}

export const QrScannerView = registerView("DeviceAccessQrScanner", () => new NativeQrScanner(), {
  ...viewPropsSetters,
  active: (view: QrScanner, active: boolean) => {
    view.active = active;
  },
  onCode: (view: QrScanner, onCode: ((code: string) => void) | undefined) => {
    view.onCode = onCode;
  },
  onStatus: (view: QrScanner, onStatus: ((status: ScannerStatus) => void) | undefined) => {
    view.onStatus = onStatus;
  },
});
