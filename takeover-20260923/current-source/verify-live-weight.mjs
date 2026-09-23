// Read-only deployment probe. Never imports a publisher or emits credentials.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import ts from 'typescript';
const require = createRequire(import.meta.url);
const root = dirname(fileURLToPath(import.meta.url));
function compile(name, overrides = {}) {
  const source = readFileSync(join(root, 'lib/listing', `${name}.ts`), 'utf8');
  const code = ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
  const module = {exports:{}};
  new Function('require','module','exports', code)((id) => Object.hasOwn(overrides,id) ? overrides[id] : require(id),module,module.exports);
  return module.exports;
}
const credentials = compile('credentials');
const cache = JSON.parse(readFileSync(join(root,'app/data/listing_product_cache.json'),'utf8'));
const {lookupProduct} = compile('lingxing',{'./credentials':credentials,'@/app/data/listing_product_cache.json':cache});
try {
  const p = await lookupProduct('TO-LS-01');
  const live = p.source === 'lingxing';
  const found = typeof p.packageWeightG === 'number' && p.packageWeightG > 0;
  console.log(JSON.stringify({check:'lingxing_weight',companySku:p.companySku,source:p.source,packageWeightG:p.packageWeightG ?? null,result:live && found ? 'LIVE_WEIGHT_OK' : 'WEIGHT_NOT_CONFIRMED'}));
} catch {
  console.log(JSON.stringify({check:'lingxing_weight',companySku:'TO-LS-01',result:'LIVE_LOOKUP_UNAVAILABLE'}));
}
