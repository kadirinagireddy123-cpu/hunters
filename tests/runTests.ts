import { runAllDeterministicTests } from '../src/shared/selfTests.ts';

const results = runAllDeterministicTests();
let failed = 0;

for (const r of results) {
  const tag = r.passed ? 'PASS' : 'FAIL';
  console.log(`[${tag}] ${r.name} -> ${r.detail}`);
  if (!r.passed) failed++;
}

console.log(`\nTotal: ${results.length}, Passed: ${results.length - failed}, Failed: ${failed}`);
if (failed > 0) {
  process.exit(1);
}
