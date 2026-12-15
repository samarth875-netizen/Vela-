import { fuzz } from "../src/fuzz/harness.ts";

const count = Number(process.argv[2] ?? "500");
const startSeed = Number(process.argv[3] ?? "1");

const started = Date.now();
const failures = fuzz(count, startSeed);
const elapsed = Date.now() - started;

if (failures.length === 0) {
  console.log(`ok: ${count} generated programs agree (${elapsed}ms, seeds ${startSeed}..${startSeed + count - 1})`);
} else {
  console.log(`${failures.length} failure(s) in ${count} programs`);
  for (const failure of failures.slice(0, 3)) {
    console.log(`\n--- seed ${failure.seed} ---\n${failure.source}`);
    console.log(`--- interp ---\n${failure.interpreted}`);
    console.log(`--- vm ---\n${failure.executed}`);
  }
  process.exitCode = 1;
}
