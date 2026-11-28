// Spustí původních 54 akceptačních testů CW QSO Trainer v1.2
// nad převzatými (minimálně záplatovanými) soubory v lib/v12.
// Použití: node tools/run-v12-tests.mjs
import { runAcceptanceTests } from '../lib/v12/app.js';

const results = await runAcceptanceTests();
const pass = results.filter(r => r.pass === true).length;
const fail = results.filter(r => r.pass === false);
const skip = results.filter(r => r.pass === null);
for (const r of results) {
  const mark = r.pass === null ? 'SKIP' : r.pass ? 'PASS' : 'FAIL';
  console.log(`${mark} ${String(r.id).padStart(2)} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
}
console.log(`\nVýsledek: ${pass} / ${results.length} prošlo, ${fail.length} selhalo, ${skip.length} nepodporováno`);
process.exit(fail.length || skip.length || results.length !== 54 ? 1 : 0);
