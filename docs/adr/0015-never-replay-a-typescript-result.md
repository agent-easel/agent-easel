# Never replay a TypeScript result

`pnpm check:static` and the `pnpm check` that runs before every push could pass on code that does not compile. The task runner
replays a finished command while the files it read are unchanged. It learns which files those are by loading a library into the
command. The TypeScript 7 compiler is a native program signed with Apple's hardened runtime, and macOS removes such a library from
it while System Integrity Protection is on. The runner then records a compiler that read nothing, so no edit ever invalidates its
first pass.

Every Run worktree made on the owner's Mac between 26 November and 22 December 2026 held only such empty records for the compiler,
and complete ones for the tests, the linter and fallow. #898 and #941 each reached review with a type error their agent's checks had
passed, and each needed another round. The worktrees made after that protection was turned off on 23 December recorded the
compiler's files. We did not turn it on again to repeat the comparison.

Commands from `package.json` are therefore no longer replayed by default, which is the runner's own default. The backend build,
which also runs the compiler, opts out. The test suites opt back in, because their files are recorded correctly and they are the
slow part. The static check `check:gate-cache` fails if any compiler step of the push gate could be replayed. It is never replayed
itself, so it does not depend on the recording it guards against.

The gate now finishes the build before it starts the tests. The package builds write their output on every run, and the script tests
read some of it.

The cost is small: all typechecks take about 2 seconds and the whole static gate about 10. An unchanged repeat used to take under
one second.

## Considered Options

- **List the compiler's input files for each task.** The replay would be sound only while every list is complete, for every compiler
  task and for the generated and dependency types it loads. A missing entry fails in the same silent way.
- **Turn the cache off everywhere.** Every push would run all the test suites again, though nothing is wrong with their records.
- **Rely on hosted checks.** They start from an empty cache and did catch both errors, but only after the change had been handed over
  for review.
