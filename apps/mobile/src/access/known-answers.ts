import { keepNewest } from "./keep-newest.ts";
import { pairingIdentity } from "./pairing-record.ts";
import type { ServerAccess, StoredConnection } from "./server-access.ts";

interface KnownAnswer {
  readonly etag: string;
  readonly value: unknown;
}

const ANSWER_LIMIT = 64;

export class KnownAnswers {
  private readonly held = new Map<string, KnownAnswer>();

  find(path: string): KnownAnswer | undefined {
    const known = this.held.get(path);
    if (known) this.keep(path, known);
    return known;
  }

  keep(path: string, answer: KnownAnswer) {
    keepNewest(this.held, path, answer, ANSWER_LIMIT);
  }
}

const answersByPairing = new WeakMap<ServerAccess, { pairing: string; answers: KnownAnswers }>();

export function answersKnownUnder(access: ServerAccess, stored: StoredConnection): KnownAnswers {
  const pairing = pairingIdentity(stored);
  const current = answersByPairing.get(access);
  if (current?.pairing === pairing) return current.answers;
  const answers = new KnownAnswers();
  answersByPairing.set(access, { pairing, answers });
  return answers;
}
