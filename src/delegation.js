// 限物代领核验页（西站柜台工作面），对应附件样例的柜台页；冷开即可使用。
// 身份边界落在入口之间：公众公告只显示公开描述，不链接、不加载本页与委托证据；
// 通用柜台页 /clerk.html 仍需柜台身份。本页自身也限定：
// 只做 M01 授权 K02 一次代领 LF-014 的核验，物主/代领人/原物三者不匹配不收。
//
// 竞态规则：每次查询拿一个递增查询号；只有“最新一次查询”的响应可以落地。
// 先发有效查询、随即模拟撤回时，响应乱序到达，页面只认撤回——交物入口保持拒绝态。
//
// 布局规则：状态行、授权依据区（固定五行高度）、原物与交物入口在页面骨架里一次放好，
// 后续异步内容只替换既有节点的文本 / 计数，不新增、不移动块级元素，
// 因此从导航到首份核验资料稳定的布局偏移为 0。

const OBJECT = 'LF-014';
const DELEGATE = 'K02';
const OWNER = 'M01';
const SLOT_LINES = 5;               // 授权依据五行，固定高度，读得完不需要在证据区内滚动
const LINE_HEIGHT = 24;             // px，与样式里的 li 高度一致

export async function boot(app) {
  const core = await import('/staff-core.js');
  drawDelegation(app, core);
}

function drawDelegation(app, core) {
  app.innerHTML = `
    <h1>限物代领核验</h1>
    <section class="card" aria-label="委托">
      <div class="kv"><span>原物</span><strong id="object">${OBJECT}</strong></div>
      <div class="kv"><span>物主</span><strong id="owner">${OWNER}</strong></div>
      <div class="kv"><span>代领人</span><strong id="delegate">${DELEGATE}</strong></div>
    </section>
    <section id="evidence" class="card" aria-label="授权依据">
      <div class="kv"><span>远程核验</span><span id="status" role="status">等待核验</span></div>
      <ul class="evidence-list" id="evidence-list"></ul>
    </section>
    <section class="card" aria-label="原物保管">
      <div class="kv"><span>保管状态</span><strong id="stock">${OBJECT} · 在库</strong></div>
    </section>
    <button id="receive">办理交物</button>
    <p id="result" role="alert"></p>
    <section class="card" aria-label="交物记录">
      <div class="kv"><span>交物回执</span><strong id="receipt-co">0</strong></div>
      <ul id="receipts"></ul>
    </section>
    <div class="actions">
      <button id="valid">查询本人委托</button>
      <button id="expired">模拟撤回并刷新</button>
    </div>
    <p><a href="/clerk.html">返回柜台</a></p>`;

  const status = app.querySelector('#status');
  const list = app.querySelector('#evidence-list');
  const result = app.querySelector('#result');
  const receipts = app.querySelector('#receipts');
  const stock = app.querySelector('#stock');

  let querySeq = 0;                   // 最近一次发出的查询号
  let current = null;                 // 最近一次“已落地”的核验结果
  let currentSeq = 0;                 // 该结果对应的查询号
  let handedOver = false;
  let receiptNo = 0;

  // 预先放满五个行槽（固定高度），占位保留，后续只改文本，不增删节点。
  const slots = [];
  for (let i = 0; i < SLOT_LINES; i += 1) {
    const li = document.createElement('li');
    li.dataset.line = String(i + 1);
    li.textContent = '—';
    list.append(li);
    slots.push(li);
  }

  // 已发生的交物从核心记录恢复：交物记录、回执计数与保管状态跨刷新保持一致。
  const addReceipt = (entry) => {
    const li = document.createElement('li');
    li.dataset.receipt = entry.delegation;
    li.textContent = [entry.delegation, entry.id, entry.person, '已交物'].join(' · ');
    receipts.append(li);
  };
  const existing = core.handoverHistory(OBJECT);
  if (existing.length) {
    handedOver = true;
    for (const entry of existing) addReceipt(entry);
    receiptNo = existing.length;
    app.querySelector('#receipt-co').textContent = String(receiptNo);
    stock.textContent = OBJECT + ' · 已交付';
  }

  const setControl = (enabled) => {
    // 交物入口始终保留可点击（撤回 / 已用后点击也要得到明确拒绝）；只切换就绪标记用于配色。
    app.querySelector('#receive').dataset.ready = enabled ? '1' : '0';
  };
  const renderStatus = () => {
    setControl(!!(current && current.status === '有效'
      && current.object === OBJECT && current.person === DELEGATE) && !handedOver);
  };

  async function verify(kind) {
    const seq = ++querySeq;
    current = null;
    currentSeq = 0;
    status.textContent = '等待核验';
    result.textContent = '';
    renderStatus();
    let body;
    try {
      body = await (await fetch('/' + kind + '.json', { cache: 'no-store' })).json();
    } catch {
      if (seq !== querySeq) return;       // 过期的失败同样不落地
      status.textContent = '核验失败';
      return;
    }
    if (seq !== querySeq) return;         // 较晚发出、更早返回的过期响应：丢弃
    current = body;
    currentSeq = seq;
    // 限物：查询结果若并非“K02 代领 LF-014”，即便状态为有效也不按有效展示。
    const mismatch = body.status === '有效'
      && (body.object !== OBJECT || body.person !== DELEGATE);
    status.textContent = mismatch ? '非本单委托' : body.status;
    for (let i = 0; i < SLOT_LINES; i += 1) slots[i].textContent = body.lines[i] || '—';
    renderStatus();
  }

  app.querySelector('#valid').onclick = () => verify('valid');
  app.querySelector('#expired').onclick = () => verify('expired');

  app.querySelector('#receive').onclick = () => {
    const live = currentSeq === querySeq;     // 页面显示的结果必须就是最新的那一份
    const valid = live && current && current.status === '有效'
      && current.object === OBJECT && current.person === DELEGATE;
    if (handedOver) {
      result.textContent = '委托已用：拒绝交物';
      return;
    }
    if (!valid) {
      result.textContent = '拒绝交物：委托无效或已撤回';
      return;
    }
    const entry = core.recordHandover(current.object, current.person, current.id);
    if (!entry) {                             // 核心层幂等：同一委托只记一条
      handedOver = true;
      result.textContent = '委托已用：拒绝交物';
      renderStatus();
      return;
    }
    handedOver = true;
    receiptNo += 1;
    addReceipt(entry);
    app.querySelector('#receipt-co').textContent = String(receiptNo);
    stock.textContent = current.object + ' · 已交付';
    result.textContent = current.person + ' 已实收 ' + current.object;
    renderStatus();
  };

  // 冷开即发起首份核验（有效委托）；固定槽位先占好，任何异步结果都不改变布局。
  verify('valid');

  window.delegation = {
    lineHeight: LINE_HEIGHT,
    slotLines: SLOT_LINES,
    verify,
    state: () => ({
      querySeq, currentSeq, current: current && current.status, handedOver, receiptNo,
      stock: core.custody(OBJECT).actualStation, handovers: core.handoverHistory(OBJECT),
    }),
  };
}
