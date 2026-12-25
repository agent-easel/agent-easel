# Review findings

The defects that most often sent a pull request back for another round, most frequent first. They come from the 90 pull requests
merged up to 25 December 2026; the numbers name examples.

Sweep the diff once per class before you hand it over, and again after every correction. A class is clear when you can point, for
each place it applies to, at the line or test that handles it.

1. **Stale after an `await`.** Something read before the `await` decides what happens after it, while the Run was stopped, archived,
   answered or restarted in between, or a late T3 Code response belongs to an earlier attempt. Read the state again in the
   transaction that writes, and match a response to the attempt that asked for it. (#885, #898, #935)
2. **Text matched by a pattern.** A regular expression or substring decides about XML, shell, workflow files or model output. Use a
   parser or a typed field, and refuse what it cannot read. (#929, #931, #869)
3. **Unknown taken for an answer.** `null`, `undefined`, an empty string, a failed read or an unfamiliar T3 Code status counts as
   "no", "finished" or "unchanged". Give unknown its own branch. (#882, #935, #941)
4. **The unfixed sibling.** The reported path is fixed while another caller, event, platform or Block type keeps the defect. Search
   for every caller of what you changed and every other place with the same shape. (#882, #935, #941)
5. **A test that stays green.** Break the behaviour and watch the new test go red. (#925, #931, #942)
6. **State from before the upgrade.** Rows the previous version wrote, and work still pending when the app restarts into the new one.
   Migrate a populated database from the previous schema, as `apps/backend/test/*migration*.test.ts` do. (#885, #935, #941)
7. **Half done already.** A workflow job runs again, or a request is retried, after its first attempt uploaded, tagged or sent
   something. Start the second attempt from what exists. (#843, #879, #892, #923)
8. **An entry that is never removed.** A `Map` or `Set` that lives as long as the process gains one entry per Run, thread or phone.
   Remove it when its subject ends. (#870, #898, #956)
9. **A dropped rejection.** `void promise` satisfies the linter, but a rejection stops the backend process. Handle it where the
   promise is dropped. (#843, #953, #956)
10. **A Block named `finish`.** That id is legal. A connection reaches Finish when it has a `targetEndingId`, whatever its
    `targetBlockId`. (#870, #933)

## When a correction draws the next finding

A second finding on the same invariant means the approach is wrong, not that one more case is missing. The long loops ended when the
approach changed:

- store the fact when it happens instead of inferring it later (#935);
- parse instead of matching (#931);
- refuse ambiguous input instead of guessing (#929);
- drop the part of the feature that cannot be made safe, and say so in the pull request (#830).
