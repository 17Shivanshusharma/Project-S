// Runs every test: build first, then the browser tests and the Worker test.
const { execFileSync } = require("child_process");
const path = require("path");
const here = __dirname;
execFileSync(process.execPath, ["build.cjs"], { cwd: path.join(here, ".."), stdio: "inherit" });
const tests = ["test-core.cjs", "test-study.cjs", "test-pwa.cjs", "test-sync.cjs", "test-check.cjs", "test-speed.cjs", "../../backend/test-worker.mjs"];
let failed = 0;
for (const t of tests) {
  console.log(`\n=== ${t} ===`);
  try {
    execFileSync(process.execPath, [path.join(here, t)], { cwd: path.dirname(path.join(here, t)), stdio: "inherit" });
  } catch {
    failed++;
  }
}
console.log(failed ? `\n${failed} test file(s) failed` : "\nAll test files passed");
process.exitCode = failed ? 1 : 0;
