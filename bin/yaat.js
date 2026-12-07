#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
// yaat runs straight from its TypeScript sources (Node >= 22.18 strips types).
import { main } from '../src/cli.ts';

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error(`yaat: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  },
);
