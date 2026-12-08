// 发布构建：src/ -> dist/。零依赖，Node 22 直接运行：node build.mjs
// 入口与核心逻辑文件来自 src/ 根；柜台指引数据等冻结资产来自 src/assets/（与题目附件字节一致）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const SRC = path.join(ROOT, 'src');
const OUT = path.join(ROOT, 'dist');

const ENTRY_FILES = ['index.html', 'clerk.html', 'delegation.html', 'public.js', 'clerk.js', 'staff-core.js', 'delegation.js'];
// 本轮新增：valid.json / expired.json 取自题目附件（延时输入），lab.json 在同一份延迟语义上并入二者的延迟。
const ASSET_FILES = ['handover.js', 'inventory.js', 'staff-reference.txt', 'lab.json', 'valid.json', 'expired.json'];

// 题目附件清单中的冻结资产哈希（同一套资产，构建时必须字节一致）。
const FROZEN_SHA256 = {
  'handover.js': 'dbb1c637d1955bc2af93ecc99cf0e2f134a5074a944fd4eec0a9b659d04a954b',
  'inventory.js': '2acf4e958f56c2156ab11e7d1042a7f442b7d006e2c3a38bcc2c010a06c59faa',
  'staff-reference.txt': '322c5654640ab975f677ceb9f5503ee335c5626fb917265a7a0f8b77e03c7223',
  'valid.json': '76007cc99adeffcd03426d275342d8d6cb753b2dd15e48c6eca7c43b2fb17c66',
  'expired.json': '5f92d7311ca0ccb0f6080269b78cdae239f613fc4f49b2628523f453f69a81dd',
};

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
let fail = 0;

for (const name of [...ENTRY_FILES, ...ASSET_FILES]) {
  const from = path.join(SRC, ENTRY_FILES.includes(name) ? name : path.join('assets', name));
  const buf = fs.readFileSync(from);
  fs.writeFileSync(path.join(OUT, name), buf);
  const digest = sha(buf);
  const frozen = FROZEN_SHA256[name];
  const mark = frozen ? (digest === frozen ? 'frozen-ok' : 'FROZEN-MISMATCH') : 'revised';
  if (frozen && digest !== frozen) fail++;
  console.log(`${mark.padEnd(15)} ${name}  ${buf.length}B  sha256=${digest}`);
}

if (fail) {
  console.error(`构建失败：${fail} 个冻结资产与题目附件不一致`);
  process.exit(1);
}
console.log(`dist/ 构建完成：${ENTRY_FILES.length + ASSET_FILES.length} 个文件`);
