// Conservative gate: count the entire raw bundle, including lazy chunks.
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
async function bytes(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const sizes = await Promise.all(entries.map(e => e.isDirectory() ? bytes(join(dir,e.name)) : stat(join(dir,e.name)).then(s=>s.size)));
  return sizes.reduce((sum,n)=>sum+n,0);
}
const total = await bytes('client/dist');
if (total > 5_000_000) throw Error(`资源包超过 5 MB：${total} bytes`);
console.log(`构建资源：${total} / 5000000 bytes`);
