export function stopOnSignal(stop: () => Promise<void>, failure: string) {
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      void stop().then(
        () => process.exit(0),
        (cause: unknown) => {
          process.stderr.write(`${new Error(failure, { cause }).stack}\n`);
          process.exit(1);
        },
      );
    });
}
