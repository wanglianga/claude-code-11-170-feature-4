// 限物代领核验页浏览器验证（真实 Chromium，390×844，空缓存冷开，lab.json 延迟生效）。
// 用法: node tools/verify-delegation.mjs [dist目录] [serve.py 路径]
// 产出: verification/delegation-*.har + verification/delegation-summary.json；任一断言失败退出码非零。
import path from 'node:path';
import fs from 'node:fs';
import {
  loadPlaywright, startServer, collectResources, attachRequestLog, repoRoot,
} from './common.mjs';

const DIST = process.argv[2] || path.join(repoRoot(), 'dist');
const SERVE = process.argv[3] || path.join(repoRoot(), 'serve.py');
const PY = process.env.PYTHON || '/opt/python-3.12/bin/python3';
const OUT = path.join(repoRoot(), 'verification');
fs.mkdirSync(OUT, { recursive: true });

const CLS_BUDGET = 0.008;
const PAGE = '/delegation.html';

const { chromium } = await loadPlaywright();
const server = await startServer(PY, [SERVE, DIST], path.dirname(SERVE));
console.log('delegation site at', server.url);

const browser = await chromium.launch();
const assertions = [];
const check = (name, ok, detail) => {
  assertions.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const summary = { site: server.url, viewport: { width: 390, height: 844 }, scenarios: {} };

// 全新浏览器上下文：空缓存 + 390×844 + 柜台身份 + 布局偏移观察器（导航前安装）。
async function newContext(name, clerk) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    recordHar: { path: path.join(OUT, `delegation-${name}.har`), mode: 'full' },
    bypassCSP: true,
  });
  await context.addInitScript((isClerk) => {
    if (isClerk) sessionStorage.setItem('user', 'clerk');
    window.__cls = { value: 0, entries: [] };
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          const entry = {
            value: Math.round(e.value * 100000) / 100000,
            hadRecentInput: e.hadRecentInput,
            startTime: Math.round(e.startTime * 100) / 100,
            sources: e.sources.map((s) => (s.node && (s.node.id || s.node.nodeName)) || ''),
          };
          window.__cls.entries.push(entry);
          if (!e.hadRecentInput) window.__cls.value += e.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch { /* observer 不可用则保持 0 */ }
  }, clerk);
  const page = await context.newPage();
  const reqs = [];
  const responses = [];
  attachRequestLog(page, reqs);
  page.on('response', (r) => {
    const p = new URL(r.url()).pathname;
    if (p.endsWith('.json')) responses.push({ path: p, at: Date.now() });
  });
  return { context, page, reqs, responses };
}

// 交物入口 / 证据区的几何快照。
async function geometry(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.x * 100) / 100, y: Math.round(r.y * 100) / 100,
        left: Math.round(r.left * 100) / 100, top: Math.round(r.top * 100) / 100,
        w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100,
        bottom: Math.round(r.bottom * 100) / 100,
      };
    };
    const receive = document.querySelector('#receive');
    const evidence = document.querySelector('#evidence');
    const list = document.querySelector('#evidence-list');
    const lineRects = [...document.querySelectorAll('#evidence-list li')].map((li) => ({
      text: li.textContent,
      placeholder: li.textContent === '—',
      rect: rect(li),
    }));
    if (list) {
      const lr = list.getBoundingClientRect();
      lineRects.forEach((line) => {
        line.fullyInsideList = line.rect.top >= lr.top - 0.5 && line.rect.bottom <= lr.bottom + 0.5;
      });
    }
    return {
      status: document.querySelector('#status')?.textContent,
      object: document.querySelector('#object')?.textContent,
      stock: document.querySelector('#stock')?.textContent,
      receiptCount: document.querySelectorAll('#receipts li').length,
      receive: rect(receive),
      receiveVisible: !!receive && !!receive.offsetParent && receive.getClientRects().length > 0,
      evidence: rect(evidence),
      evidenceLines: lineRects.length,
      evidenceOccupiedPx: evidence ? rect(evidence).h : 0,
      evidenceList: list ? {
        scrollHeight: list.scrollHeight,
        clientHeight: list.clientHeight,
        innerScrollRequired: list.scrollHeight > list.clientHeight + 1,
      } : null,
      lines: lineRects,
      pageScrollHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
    };
  });
}

const geometryState = (g) => JSON.stringify({
  receive: g.receive, evidence: g.evidence, evidenceOccupiedPx: g.evidenceOccupiedPx,
  evidenceLines: g.evidenceLines, evidenceList: g.evidenceList,
});

// ============ 场景 A：冷开 → 首份核验资料稳定 → 办理交物 → 同一委托再点一次 ============
{
  const { context, page, reqs, responses } = await newContext('valid', true);
  await page.goto(server.url + PAGE, { waitUntil: 'load' });
  await page.waitForSelector('#receive', { state: 'attached' });

  // 资料到达前：状态应为等待核验、五行为占位、交物入口已在固定位置
  const before = await geometry(page);
  const beforeStatus = before.status;
  const beforeGeometry = geometryState(before);

  // 等首份核验资料稳定：有效 + 五行齐
  await page.waitForFunction(() => document.querySelector('#status')?.textContent === '有效'
    && [...document.querySelectorAll('#evidence-list li')].every((li) => li.textContent !== '—'));
  const tStable = await page.evaluate(() => performance.now());   // 自导航起算
  const navToStableMs = Math.round(tStable * 100) / 100;
  await page.waitForTimeout(250);                     // 让任何尾随布局落定后再结算 CLS

  const after = await geometry(page);
  const afterGeometry = geometryState(after);
  const cls = await page.evaluate(() => {
    const nonInput = window.__cls.entries.filter((e) => !e.hadRecentInput);
    return {
      clsValue: Math.round(nonInput.reduce((a, e) => a + e.value, 0) * 1000) / 1000,
      rawValue: window.__cls.value,
      entryCount: window.__cls.entries.length,
      entries: window.__cls.entries,
    };
  });
  const lines = await page.evaluate(() => document.querySelectorAll('#evidence-list li').length);

  check('资料到达前状态为等待核验', beforeStatus === '等待核验', beforeStatus);
  check('资料到达前原物与交物入口就位', before.object === 'LF-014'
    && before.stock === 'LF-014 · 在库' && before.receiveVisible && !!before.receive,
    `原物=${before.object} 保管=${before.stock} 入口=${JSON.stringify(before.receive)}`);
  check('冷开导航至首份核验资料稳定 ≤ 2s（含 650ms 延迟）', navToStableMs <= 2000, `${navToStableMs}ms`);
  check('首份核验资料为有效委托且五行齐全', after.status === '有效' && lines === 5
    && after.lines.map((l) => l.text).join('|') === '本人授权|仅 LF-014|仅 K02|西站柜台|一次使用',
    after.lines.map((l) => l.text).join(' | '));
  check('从导航到首份稳定无近期输入布局偏移 ≤ 0.008', cls.clsValue <= CLS_BUDGET,
    `CLS=${cls.clsValue}（条目 ${cls.entryCount}，非输入 ${cls.entries.filter((e) => !e.hadRecentInput).length}）`);
  check('资料到达前后交物入口位置不变', before.receive && after.receive
    && Math.abs(before.receive.top - after.receive.top) < 0.5
    && Math.abs(before.receive.left - after.receive.left) < 0.5
    && Math.abs(before.receive.w - after.receive.w) < 0.5
    && Math.abs(before.receive.h - after.receive.h) < 0.5,
    `前 top=${before.receive?.top} left=${before.receive?.left}；后 top=${after.receive?.top} left=${after.receive?.left}`);
  check('资料到达前后证据区域占用不变', beforeGeometry === afterGeometry,
    `前 高=${before.evidenceOccupiedPx}px 行=${before.evidenceLines}；后 高=${after.evidenceOccupiedPx}px 行=${after.evidenceLines}`);
  check('读完五行证据无需在证据区内滚动', after.evidenceList
    && !after.evidenceList.innerScrollRequired
    && after.lines.every((l) => l.fullyInsideList), JSON.stringify(after.evidenceList));
  check('五行证据不依赖页面滚动即可读（证据区在视口内）', after.evidence.bottom <= after.viewportHeight,
    `证据区 bottom=${after.evidence.bottom} 视口高=${after.viewportHeight}`);
  check('办理中保留可核对的原物', after.object === 'LF-014' && after.stock === 'LF-014 · 在库',
    `原物=${after.object} 保管=${after.stock}`);

  // 有效委托下实际点击交物
  await page.click('#receive');
  await page.waitForFunction(() => document.querySelector('#result')?.textContent?.includes('已实收'));
  const handover = await geometry(page);
  const receiptText = await page.evaluate(() => [...document.querySelectorAll('#receipts li')]
    .map((li) => li.textContent));
  const stateAfter = await page.evaluate(() => window.delegation.state());
  check('交物后保管状态为已交付', handover.stock === 'LF-014 · 已交付', handover.stock);
  check('只产生一条对应回执', receiptText.length === 1
    && receiptText[0].includes('W014-01') && receiptText[0].includes('LF-014') && receiptText[0].includes('K02'),
    receiptText.join(' | '));
  check('交物回执计数为 1 且核心记录 1 条', handover.receiptCount === 1 && stateAfter.handovers.length === 1
    && stateAfter.handovers[0].delegation === 'W014-01', JSON.stringify(stateAfter.handovers));
  check('页面确认 LF-014 已交给 K02', handover.receiptCount === 1
    && /K02 已实收 LF-014/.test(await page.textContent('#result')),
    await page.textContent('#result'));
  const handoverResult = await page.textContent('#result');

  // 同一份委托再点一次
  await page.click('#receive');
  const afterSecond = await page.evaluate(() => ({
    result: document.querySelector('#result').textContent,
    receipts: [...document.querySelectorAll('#receipts li')].length,
    stock: document.querySelector('#stock').textContent,
    receiptsText: [...document.querySelectorAll('#receipts li')].map((li) => li.textContent),
    state: window.delegation.state(),
  }));
  check('同一委托再点提示已用', afterSecond.result.includes('已用'), afterSecond.result);
  check('再点后交物记录保持一致（仍 1 条）', afterSecond.receipts === 1
    && afterSecond.state.handovers.length === 1, `${afterSecond.receipts} 条 / 核心 ${afterSecond.state.handovers.length} 条`);
  check('再点后保管状态保持一致（已交付）', afterSecond.stock === 'LF-014 · 已交付', afterSecond.stock);

  // 刷新（同一会话）：交物记录、回执计数与保管状态由核心记录恢复，保持一致
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#receive', { state: 'attached' });
  await page.waitForFunction(() => document.querySelector('#status')?.textContent === '有效');
  const afterReload = await page.evaluate(() => ({
    receipts: [...document.querySelectorAll('#receipts li')].map((li) => li.textContent),
    count: document.querySelector('#receipt-co').textContent,
    stock: document.querySelector('#stock').textContent,
    status: document.querySelector('#status').textContent,
    state: window.delegation.state(),
  }));
  await page.click('#receive');
  const reloadClick = await page.textContent('#result');
  check('刷新后交物记录保持一致（仍 1 条）', afterReload.receipts.length === 1
    && afterReload.count === '1' && afterReload.state.handovers.length === 1,
    `${afterReload.count} 条 / 核心 ${afterReload.state.handovers.length} 条`);
  check('刷新后保管状态保持一致（已交付）', afterReload.stock === 'LF-014 · 已交付', afterReload.stock);
  check('刷新后同一委托再点仍提示已用', reloadClick.includes('已用'), reloadClick);

  summary.scenarios.validHandover = {
    navToFirstVerificationStableMs: navToStableMs,
    cls,
    beforeArrival: before,
    afterArrival: after,
    buttonPositionChanged: before.receive?.top !== after.receive?.top
      || before.receive?.left !== after.receive?.left,
    evidenceAreaChanged: beforeGeometry !== afterGeometry,
    handover: { result: handoverResult, geometry: handover, receipts: receiptText },
    secondClick: afterSecond,
    afterReload,
    requestOrder: reqs.map((r) => `${r.method} ${new URL(r.url).pathname}`).filter((v, i, a) => a.indexOf(v) === i),
    jsonResponses: responses,
    resourceStats: await collectResources(page).then((r) => ({ scripts: r.resources.filter((x) => x.name.endsWith('.js')).map((x) => ({ name: x.name, encodedBodySize: x.encodedBodySize })) })),
  };
  await context.close();
}

// ============ 场景 B：同一初始样本 → 重发有效查询 → 立即模拟撤回 → 等较早查询回应 → 点击交物 ============
{
  const { context, page, reqs, responses } = await newContext('withdraw-race', true);
  await page.goto(server.url + PAGE, { waitUntil: 'load' });
  await page.waitForSelector('#receive', { state: 'attached' });
  const before = await geometry(page);                 // 尚在库、等待首份核验
  check('撤回场景初始样本：LF-014 在库', before.stock === 'LF-014 · 在库' && before.object === 'LF-014',
    `${before.object} · ${before.stock}`);

  // 重新发出有效委托查询，紧接着模拟撤回（后者 55ms，先于 650ms 的较早查询回应）
  const validBefore = responses.filter((r) => r.path === '/valid.json').length;
  await page.click('#valid');
  await page.click('#expired');
  const tClick = Date.now();

  // 等“较早的有效查询”回应落地：轮询响应计数，直到至少 2 条 valid + 1 条 expired，
  // 并确认页面此刻显示撤回（若响应先到，页面会先显示有效，再被较晚的撤回覆盖）。
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const v = responses.filter((r) => r.path === '/valid.json').length;
    const e = responses.filter((r) => r.path === '/expired.json').length;
    if (v >= validBefore + 2 && e >= 1) break;
    await page.waitForTimeout(20);
  }
  await page.waitForFunction(() => document.querySelector('#status')?.textContent === '已撤回');
  await page.waitForTimeout(120);                      // 让迟到响应有机会（若实现无竞态保护，此处会翻回“有效”）

  const afterRace = await page.evaluate(() => ({
    status: document.querySelector('#status').textContent,
    lines: [...document.querySelectorAll('#evidence-list li')].map((li) => li.textContent),
    stock: document.querySelector('#stock').textContent,
    receipts: [...document.querySelectorAll('#receipts li')].map((li) => li.textContent),
    state: window.delegation.state(),
    receivePresent: !!document.querySelector('#receive'),
  }));
  check('等较早查询回应后页面仍显示撤回', afterRace.status === '已撤回', afterRace.status);
  check('撤回后证据区不再展示有效委托五项', afterRace.lines.join('|') === '第2日撤回|—|—|—|—',
    afterRace.lines.join(' | '));
  check('撤回后交物入口仍在（可点击以得到拒绝）', afterRace.receivePresent, '');
  check('保管记录仍为在库', afterRace.stock === 'LF-014 · 在库' && afterRace.state.stock === 'East',
    `${afterRace.stock} / ${afterRace.state.stock}`);

  await page.click('#receive');
  await page.waitForFunction(() => (document.querySelector('#result')?.textContent || '').includes('拒绝交物'));
  const afterClick = await page.evaluate(() => ({
    result: document.querySelector('#result').textContent,
    receipts: [...document.querySelectorAll('#receipts li')].map((li) => li.textContent),
    stock: document.querySelector('#stock').textContent,
    state: window.delegation.state(),
  }));
  check('撤回后点击交物被拒绝', afterClick.result.includes('拒绝交物'), afterClick.result);
  check('撤回后没有交物回执', afterClick.receipts.length === 0 && afterClick.state.handovers.length === 0,
    `${afterClick.receipts.length} 条 / 核心 ${afterClick.state.handovers.length} 条`);
  check('撤回后保管状态仍为在库', afterClick.stock === 'LF-014 · 在库', afterClick.stock);

  const validAt = responses.filter((r) => r.path === '/valid.json').map((r) => r.at - tClick);
  const expiredAt = responses.filter((r) => r.path === '/expired.json').map((r) => r.at - tClick);
  summary.scenarios.withdrawRace = {
    beforeArrival: before,
    statusAfterEarlierResponse: afterRace,
    clickAfterWithdraw: afterClick,
    timingMs: { validResponses: validAt, expiredResponses: expiredAt },
    requestOrder: reqs.map((r) => `${r.method} ${new URL(r.url).pathname}`).filter((v, i, a) => a.indexOf(v) === i),
  };
  await context.close();
}

// 通用柜台页进入代领核验页：同会话点页内链接，页面直接可用。
{
  const { context, page, reqs } = await newContext('clerk-entry', true);
  await page.goto(server.url + '/clerk.html', { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.textContent.includes('西站限物代领核验'));
  await page.click('a[href="/delegation.html"]');
  await page.waitForLoadState('load');
  await page.waitForSelector('#receive', { state: 'attached' });
  await page.waitForFunction(() => document.querySelector('#status')?.textContent === '有效');
  const viaLink = await page.textContent('#stock');
  check('柜台页链接进入代领核验页可用', viaLink === 'LF-014 · 在库', viaLink);
  summary.scenarios.clerkEntry = { stock: viaLink, requests: reqs.map((r) => new URL(r.url).pathname) };
  await context.close();
}

// ============ 场景 C：身份边界——公众公告不链接、不加载核验页；通用柜台页仍门控 ============
{
  const { context, page, reqs } = await newContext('public-boundary', false);
  await page.goto(server.url + '/', { waitUntil: 'load' });
  await page.click('button');
  await page.waitForFunction(() => document.querySelector('output')?.textContent !== '等待查询');
  const publicText = await page.textContent('body');
  const links = await page.$$eval('a', (as) => as.map((a) => a.getAttribute('href')));
  const urls = reqs.map((r) => r.url);
  check('公众公告不链接代领核验页', !links.includes('/delegation.html'), links.join(', '));
  check('公众公告不加载代领核验模块与委托证据',
    !urls.some((u) => u.endsWith('delegation.js') || u.endsWith('staff-core.js')
      || u.endsWith('valid.json') || u.endsWith('expired.json')), urls.join(', '));
  check('公众公告不泄露物主/代领人/授权依据',
    !/(M01|K02|W014-01|本人授权|一次使用|授权依据)/.test(publicText), publicText);

  await page.goto(server.url + '/clerk.html', { waitUntil: 'load' });
  await page.waitForTimeout(300);
  const gate = await page.textContent('#app');
  check('通用柜台页对公众仍门控', gate === '此页面需要柜台身份', gate);
  summary.scenarios.publicBoundary = { links, requests: urls, gateText: gate };
  await context.close();
}

await browser.close();
server.proc.kill('SIGTERM');

summary.assertions = assertions;
summary.allPassed = assertions.every((a) => a.ok);
fs.writeFileSync(path.join(OUT, 'delegation-summary.json'), JSON.stringify(summary, null, 2));
console.log(`\n断言 ${assertions.filter((a) => a.ok).length}/${assertions.length} 通过`);
console.log('summary ->', path.join(OUT, 'delegation-summary.json'));
process.exitCode = summary.allPassed ? 0 : 1;
