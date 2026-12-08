// 复现原始附件（dist/app.js 代领核验样例）在 390×844 冷开时的布局问题：
// 授权资料到达后向空的 #details 追加五个段落，把交物按钮向下推走；同时记录 CLS 与证据区滚动。
// 用法: node tools/repro-delegation-original.mjs [fixture dist目录] [fixture lab.py 路径]
// 产出: verification/delegation-original.har + delegation-original.json
import path from 'node:path';
import fs from 'node:fs';
import { loadPlaywright, startServer, repoRoot } from './common.mjs';

const DIST = process.argv[2] || '/tmp/fixture/dist';
const LAB = process.argv[3] || '/tmp/fixture/lab.py';
const PY = process.env.PYTHON || '/opt/python-3.12/bin/python3';
const OUT = path.join(repoRoot(), 'verification');
fs.mkdirSync(OUT, { recursive: true });

const { chromium } = await loadPlaywright();
const server = await startServer(PY, [LAB, DIST], path.dirname(LAB));
console.log('original delegation sample at', server.url);

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  recordHar: { path: path.join(OUT, 'delegation-original.har'), mode: 'full' },
});
await context.addInitScript(() => {
  window.__cls = 0;
  window.__entries = [];
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        window.__entries.push({ value: e.value, hadRecentInput: e.hadRecentInput });
        if (!e.hadRecentInput) window.__cls += e.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch { /* ignore */ }
});
const p = await context.newPage();
await p.goto(server.url + '/', { waitUntil: 'load' });

const snap = (label) => p.evaluate((tag) => {
  const r = document.querySelector('#receive').getBoundingClientRect();
  const d = document.querySelector('#details').getBoundingClientRect();
  return {
    label: tag,
    status: document.querySelector('output').textContent,
    receive: { top: r.top, left: r.left, width: r.width, height: r.height },
    details: {
      top: d.top, height: d.height,
      lines: document.querySelectorAll('#details p').length,
      clientHeight: document.querySelector('#details').clientHeight,
      scrollHeight: document.querySelector('#details').scrollHeight,
      innerScrollRequired: document.querySelector('#details').scrollHeight
        > document.querySelector('#details').clientHeight + 1,
    },
    pageScroll: document.documentElement.scrollHeight,
    viewport: window.innerHeight,
    clsSoFar: window.__cls,
  };
}, label);

const before = await snap('before');
await p.waitForFunction(() => [...document.querySelectorAll('#details p')].length > 0);
await p.waitForTimeout(250);
const after = await snap('after');
const events = await p.evaluate(() => ({
  cls: window.__cls,
  entries: window.__entries,
  status: document.querySelector('output').textContent,
  lines: [...document.querySelectorAll('#details p')].map((n) => n.textContent),
}));

await context.close();
await browser.close();
server.proc.kill('SIGTERM');

const report = {
  site: server.url,
  viewport: { width: 390, height: 844 },
  sample: '附件 dist/app.js 原始代领核验样例',
  before,
  after,
  buttonShiftPx: +(after.receive.top - before.receive.top).toFixed(2),
  detailsHeightChangePx: +(after.details.height - before.details.height).toFixed(2),
  cls: +events.cls.toFixed(5),
  layoutShiftEntries: events.entries,
  status: events.status,
  lines: events.lines,
  conclusion: '原始样例的 #details 在资料到达后由空区域追加五行，交物按钮被向下推开；'
    + '证据区高度随内容增长。本仓库修订页把五行槽位预先占好，按钮与证据区位置不变。',
};
fs.writeFileSync(path.join(OUT, 'delegation-original.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  before: before.receive, after: after.receive, shift: report.buttonShiftPx,
  details: { before: before.details, after: after.details },
  cls: report.cls, lines: events.lines,
}, null, 2));
