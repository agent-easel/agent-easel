import { fileURLToPath } from "node:url";
import {
  pairingLinkTest,
  pairPhoneTo,
  PhoneHostWorld,
  startPhoneHost,
  withAndroidReverse,
} from "./phone-host.ts";

interface QuestionAddress {
  readonly hostPort: number;
  readonly remotePort: number;
  readonly controlPort: number;
  readonly runTitle: string;
}

class PhoneQuestionWorld extends PhoneHostWorld {
  constructor(private readonly questionAddress: QuestionAddress) {
    super(questionAddress);
  }

  get runTitle(): string {
    return this.questionAddress.runTitle;
  }

  answerQuestion(): Promise<void> {
    return this.control("/question", {});
  }
}

export const questionTest = pairingLinkTest.extend<
  { pairPhone: () => Promise<void> },
  { phoneQuestion: PhoneQuestionWorld }
>({
  phoneQuestion: [
    async ({ device, platform }, use) => {
      const { address, stop } = await startPhoneHost<QuestionAddress>(
        fileURLToPath(new URL("./phone-question-host.ts", import.meta.url)),
        "phone-question-host ready ",
        "The phone question host exited before it seeded its Run.",
      );
      try {
        await withAndroidReverse(device.unstable_raw.deviceId, platform, address.remotePort, () =>
          use(new PhoneQuestionWorld(address)),
        );
      } finally {
        await stop();
      }
    },
    { scope: "worker" },
  ],
  pairPhone: async ({ app, openPairingLink, phoneQuestion, platform, screen }, use) => {
    await use(() => pairPhoneTo(phoneQuestion, app, platform, screen, openPairingLink));
  },
});
