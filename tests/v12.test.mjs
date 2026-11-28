// Z-TEST-01: všech 54 regresních testů CW QSO Trainer v1.2 musí projít
// nad převzatými a záplatovanými soubory v lib/v12.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runAcceptanceTests } from '../lib/v12/app.js';

test('v1.2: 54/54 akceptačních testů prochází (Z-TEST-01)', async () => {
  const results = await runAcceptanceTests();
  const bad = results.filter(r => r.pass !== true).map(r => `${r.id} ${r.name}: ${r.detail}`);
  assert.equal(results.length, 54, 'počet testů v1.2');
  assert.deepEqual(bad, []);
});
