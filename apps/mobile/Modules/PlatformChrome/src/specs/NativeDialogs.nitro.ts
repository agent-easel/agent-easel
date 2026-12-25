import { Android, iOS, type HybridObject } from "nitro-core";

export * from "#nitro/NativeDialogs";

export interface Confirmation {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
}

@Android({
  language: "kotlin",
  implementation: { className: "HybridNativeDialogs" },
})
@iOS({
  language: "swift",
  implementation: { className: "HybridNativeDialogs" },
})
export declare class NativeDialogs extends HybridObject {
  static confirm(confirmation: Confirmation): Promise<boolean>;
}
