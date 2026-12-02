/** @jsxImportSource hono/jsx */

import { Hono } from "hono";
import { createRedemptionCodes, listRedemptionCodes, type RedemptionCode } from "./lib/newapi";
import { OrderStore, type AssignedCode, type OrderRecord } from "./lib/order-store";
import { createOrder, queryOrder, type OrderDetail } from "./lib/onepay";
import {
  PRODUCTS,
  getProduct,
  getProductByName,
  getProductCreateRules,
  getProductMatchRules,
  matchesRedemptionValue,
  type Product,
  type ProductCreateRule,
  type ProductMatchRule,
} from "./lib/products";

const LS_KEY = "buytoken_codes";
const PUBLIC_BASE_URL = "https://buytoken.clawos.cc";

interface AppConfig {
  port: number;
  baseUrl: string;
  onePayNotifyUrl: string;
  dataFile: string;
  createOnly?: boolean;
}

interface AppDependencies {
  createOrder: typeof createOrder;
  queryOrder: typeof queryOrder;
  listRedemptionCodes: typeof listRedemptionCodes;
  createRedemptionCodes: typeof createRedemptionCodes;
  orderStore: OrderStore;
  config: AppConfig;
}

type ClaimCodeResult =
  | {
      ok: true;
      assignment: AssignedCode;
    }
  | {
      ok: false;
      status: number;
      error: string;
      retryable: boolean;
    };

let assignmentQueue = Promise.resolve();

function isTestProductsRequest(url: URL): boolean {
  return url.searchParams.get("test") === "1";
}

function getVisibleProducts(showTestProducts: boolean): Product[] {
  return showTestProducts ? PRODUCTS : PRODUCTS.filter((product) => product.id !== "token-0.1");
}

function withAssignmentLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = assignmentQueue.then(fn, fn);
  assignmentQueue = run.then(() => undefined, () => undefined);
  return run;
}

function getAppConfig(): AppConfig {
  const port = parseInt(process.env.PORT || "3003", 10);
  const fallbackBaseUrl = process.env.NODE_ENV === "production" ? PUBLIC_BASE_URL : `http://127.0.0.1:${port}`;
  const baseUrl = (process.env.BASE_URL?.trim() || fallbackBaseUrl).replace(/\/+$/, "");
  return {
    port,
    baseUrl,
    onePayNotifyUrl: process.env.ONEPAY_NOTIFY_URL?.trim() || `${baseUrl}/api/notify`,
    dataFile: process.env.BUYTOKEN_DATA_FILE?.trim() || "./data/orders.json",
    createOnly: process.env.BUYTOKEN_CREATE_ONLY === "1",
  };
}

function createDefaultDependencies(): AppDependencies {
  const config = getAppConfig();
  return {
    createOrder,
    queryOrder,
    listRedemptionCodes,
    createRedemptionCodes,
    orderStore: new OrderStore(config.dataFile),
    config,
  };
}

function renderShell({ title, products }: { title: string; products: Product[] }) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; color: #333; }
    .container { max-width: 900px; margin: 0 auto; padding: 40px 20px; }
    h1 { font-size: 28px; margin-bottom: 8px; }
    .subtitle { color: #666; margin-bottom: 32px; }
    .products { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 20px; }
    .product { background: white; border-radius: 12px; padding: 24px; box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
    .product-name { font-size: 18px; font-weight: 600; margin-bottom: 8px; }
    .product-desc { font-size: 14px; color: #666; line-height: 1.6; margin-bottom: 16px; }
    .product-price { font-size: 24px; font-weight: 700; color: #e55a00; margin-bottom: 16px; }
    .product-price span { font-size: 14px; font-weight: 400; color: #999; }
    .btn { display: inline-block; background: #e55a00; color: white; padding: 10px 20px; border-radius: 8px; text-decoration: none; font-size: 14px; cursor: pointer; border: none; width: 100%; text-align: center; }
    .btn:hover { background: #cc4e00; }
    .tips { background: #fffbe6; border: 1px solid #ffe58f; border-radius: 8px; padding: 16px; margin-top: 32px; font-size: 14px; color: #8a6600; }
    .tips h3 { font-size: 15px; margin-bottom: 8px; }
    .tips li { margin-bottom: 4px; }
    .tab-bar { display: flex; gap: 0; border-bottom: 2px solid #eee; margin-bottom: 28px; }
    .tab { padding: 10px 24px; border: none; background: none; cursor: pointer; font-size: 15px; color: #666; border-bottom: 2px solid transparent; margin-bottom: -2px; border-radius: 6px 6px 0 0; }
    .tab:hover { color: #333; }
    .tab.active { color: #e55a00; border-bottom-color: #e55a00; font-weight: 600; }
    .codes-empty { background: white; border-radius: 12px; padding: 48px; text-align: center; color: #999; box-shadow: 0 2px 8px rgba(0,0,0,0.06); }
    .codes-empty p { margin-bottom: 20px; }
    .code-card { background: white; border-radius: 12px; padding: 20px 24px; margin-bottom: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.06); display: flex; align-items: center; gap: 16px; }
    .code-info { flex: 1; min-width: 0; }
    .code-name { font-size: 15px; font-weight: 600; margin-bottom: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .code-meta { font-size: 13px; color: #999; }
    .copy-btn { background: #f5f5f5; border: 1px solid #ddd; padding: 7px 16px; border-radius: 6px; cursor: pointer; font-size: 13px; white-space: nowrap; }
    .copy-btn:hover { background: #eee; }
    .copy-btn.copied { background: #d4edda; border-color: #c3e6cb; color: #155724; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>🎫 兑换码购买</h1>
      <p class="subtitle">购买兑换码，永久有效，支持 token.minapp.xin 账户充值</p>
    </div>

    <div class="tab-bar">
      <button class="tab" id="tab-btn-buy" onclick="showTab('buy')">📦 购买商品</button>
      <button class="tab" id="tab-btn-my" onclick="showTab('my')">🎁 我的兑换码</button>
    </div>

    <div id="tab-buy" class="tab-content">
      <div class="products">
        ${products.map((p) => `
          <div class="product">
            <div class="product-name">${p.name}</div>
            <div class="product-desc">${p.description}</div>
            <div class="product-price">¥${(p.priceCents / 100).toFixed(2)} <span>面值 ¥${p.redemptionValue}</span></div>
            <button class="btn" onclick="buy('${p.id}')">立即购买</button>
          </div>
        `).join("")}
      </div>
      <div class="tips">
        <h3>💡 使用说明</h3>
        <ul>
          <li>支付成功后，兑换码自动存入「我的兑换码」</li>
          <li>复制兑换码，前往 token.minapp.xin 账户充值</li>
          <li>兑换码永久有效，不限次数使用</li>
          <li>遇到问题联系客服 tianshe00</li>
        </ul>
      </div>
    </div>

    <div id="tab-my" class="tab-content" style="display:none">
      <div id="my-codes-list"></div>
    </div>
  </div>

  <script>
    const LS_KEY = "${LS_KEY}";

    function showTab(name) {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.style.display = 'none');
      document.getElementById('tab-btn-' + name).classList.add('active');
      document.getElementById('tab-' + name).style.display = 'block';
      if (name === 'my') renderMyCodes();
    }

    async function buy(productId) {
      const btn = event.target;
      btn.textContent = '正在跳转支付...';
      btn.disabled = true;
      try {
        const res = await fetch('/api/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productId }),
        });
        const data = await res.json();
        if (data.paymentUrl) {
          window.location.href = data.paymentUrl;
        } else {
          alert('创建订单失败: ' + (data.error || '未知错误'));
          btn.textContent = '立即购买';
          btn.disabled = false;
        }
      } catch {
        alert('网络错误，请重试');
        btn.textContent = '立即购买';
        btn.disabled = false;
      }
    }

    function getCodes() {
      try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); }
      catch { return []; }
    }

    function saveCode(code, name, value) {
      const codes = getCodes();
      if (codes.some(c => c.code === code)) return;
      codes.unshift({ code, name: name || '', value: value || 0, date: new Date().toISOString().slice(0, 10) });
      localStorage.setItem(LS_KEY, JSON.stringify(codes));
    }

    function copyCode(btn, code) {
      navigator.clipboard.writeText(code).then(() => {
        btn.textContent = '已复制 ✓';
        btn.classList.add('copied');
        setTimeout(() => {
          btn.textContent = '复制';
          btn.classList.remove('copied');
        }, 2000);
      });
    }

    function renderMyCodes() {
      const codes = getCodes();
      const el = document.getElementById('my-codes-list');
      if (codes.length === 0) {
        el.innerHTML = '<div class="codes-empty"><p>暂无兑换码</p><button class="btn" onclick="showTab(\\'buy\\')" style="width:auto;padding:10px 28px;">去购买</button></div>';
        return;
      }
      el.innerHTML = codes.map(c => \`
        <div class="code-card">
          <div class="code-info">
            <div class="code-name">\${c.name}</div>
            <div class="code-meta">购买日期：\${c.date}｜面值 ¥\${c.value}</div>
          </div>
          <button class="copy-btn" onclick="copyCode(this, '\${c.code}')">复制</button>
        </div>
      \`).join('');
    }

    (function autoSaveFromUrl() {
      const params = new URLSearchParams(window.location.search);
      const saved = params.get('saved');
      if (saved) {
        try {
          const d = JSON.parse(decodeURIComponent(saved));
          if (d.code) saveCode(d.code, d.name || '', d.value || 0);
        } catch {}
      }
    })();

    showTab('buy');
  </script>
</body>
</html>`;
}

function renderSuccessPage({ orderId, productName }: { orderId: string; productName: string }) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>支付中...</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, sans-serif; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; background:#f5f5f5; }
    .box { background:white; border-radius:16px; padding:48px; text-align:center; box-shadow:0 4px 16px rgba(0,0,0,0.1); max-width:420px; width:90%; }
    h2 { margin-bottom:12px; }
    p { color:#666; margin-bottom:24px; line-height: 1.6; }
    .spinner { width:40px; height:40px; border:4px solid #e55a00; border-top-color:transparent; border-radius:50%; animation:spin 1s linear infinite; margin:0 auto 24px; }
    @keyframes spin { to{transform:rotate(360deg)} }
    .result-card { margin-top:24px; text-align:left; }
    .result-card h3 { color:#155724; font-size:16px; margin-bottom:12px; }
    .result-code { background:#f7f7f7; font-size:18px; font-weight:700; letter-spacing:2px; padding:14px; border-radius:8px; word-break:break-all; margin:8px 0 12px; }
    .result-meta { font-size:13px; color:#999; margin-bottom:20px; }
    .result-btn { display:inline-block; background:#e55a00; color:white; padding:10px 24px; border-radius:8px; text-decoration:none; font-size:14px; }
    .error { color:#c00; }
  </style>
</head>
<body>
  <div class="box">
    <div id="loading">
      <div class="spinner"></div>
      <h2>支付完成后自动显示兑换码</h2>
      <p id="loading-text">请在收银台完成支付，页面将自动更新</p>
    </div>
    <div id="result" style="display:none"></div>
  </div>
  <script>
    const LS_KEY = "${LS_KEY}";
    const orderId = ${JSON.stringify(orderId).replaceAll("<", "\\u003c")};
    const productName = ${JSON.stringify(productName).replaceAll("<", "\\u003c")};
    let finished = false;
    let orderAttempts = 0;

    function setLoadingText(text) {
      const el = document.getElementById('loading-text');
      if (el) el.textContent = text;
    }

    function saveCode(code, name, value) {
      try {
        const codes = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
        if (!codes.some(c => c.code === code)) {
          codes.unshift({ code, name: name || '', value: value || 0, date: new Date().toISOString().slice(0, 10) });
          localStorage.setItem(LS_KEY, JSON.stringify(codes));
        }
      } catch {}
    }

    function showError(message) {
      finished = true;
      document.getElementById('loading').style.display = 'none';
      const d = document.getElementById('result');
      d.style.display = 'block';
      d.innerHTML = '<p class="error">' + message + '</p>';
    }

    function showCode(order) {
      finished = true;
      saveCode(order.code, order.name || productName, order.value || 0);
      document.getElementById('loading').style.display = 'none';
      const d = document.getElementById('result');
      d.style.display = 'block';
      d.innerHTML = \`
        <div class="result-card">
          <h3>✅ 支付成功！</h3>
          <div class="result-code">\${order.code}</div>
          <div class="result-meta">面值 ¥\${order.value || ''}｜永久有效</div>
          <a class="result-btn" href="https://token.minapp.xin">去 token.minapp.xin 充值 →</a>
        </div>
      \`;
    }

    async function fetchOrder() {
      if (finished) return;
      setLoadingText('支付已确认，正在分配兑换码...');
      try {
        const r = await fetch('/api/order/' + orderId);
        const order = await r.json();
        if (order.ok && order.code) {
          showCode(order);
          return;
        }

        if (order.retryable === true && orderAttempts < 30) {
          orderAttempts += 1;
          setTimeout(fetchOrder, 2000);
          return;
        }

        showError(order.error || '获取兑换码失败，请联系客服');
      } catch {
        if (orderAttempts < 30) {
          orderAttempts += 1;
          setTimeout(fetchOrder, 2000);
          return;
        }
        showError('获取兑换码失败，请联系客服');
      }
    }

    async function check() {
      if (finished) return;
      try {
        const res = await fetch('/api/check/' + orderId);
        const data = await res.json();
        if (data.paid === true || data.status === true || data.status === 'paid') {
          await fetchOrder();
        } else {
          setTimeout(check, 2000);
        }
      } catch {
        setTimeout(check, 2000);
      }
    }

    check();
  </script>
</body>
</html>`;
}

function buildStoredOrder(orderId: string, product: Product): OrderRecord {
  return {
    orderId,
    productId: product.id,
    productName: product.name,
    redemptionValue: product.redemptionValue,
    priceCents: product.priceCents,
    createdAt: new Date().toISOString(),
  };
}

function ensureStoredOrder(
  orderId: string,
  order: OrderDetail | null,
  orderStore: OrderStore,
): OrderRecord | null {
  const existing = orderStore.getOrder(orderId);
  if (existing) {
    return existing;
  }

  if (!order?.title) {
    return null;
  }

  const product = getProductByName(order.title);
  if (!product) {
    return null;
  }

  return orderStore.upsertOrder(buildStoredOrder(orderId, product));
}

function pickMatchingCode(
  codes: RedemptionCode[],
  product: Product,
  reservedCodes: Set<string>,
): RedemptionCode | undefined {
  const rules = getProductMatchRules();
  const rule = rules[product.id];
  return codes.find((code) => (
    code.status === 1
    && codeMatchesProduct(code, product, rule)
    && !reservedCodes.has(code.code)
  ));
}

function codeMatchesProduct(
  code: RedemptionCode,
  product: Product,
  rule?: ProductMatchRule,
): boolean {
  const exactValueMatch = matchesRedemptionValue(code.quota, product.redemptionValue);
  const exactNameMatch = code.name.trim() === product.name;
  const configuredQuotaMatch = rule?.rawQuotas?.some((quota) => matchesRedemptionValue(code.quota, quota)) ?? false;
  const configuredNameMatch = rule?.names?.some((name) => code.name.trim() === name) ?? false;

  return exactValueMatch || exactNameMatch || configuredQuotaMatch || configuredNameMatch;
}

async function createCodeForProduct(
  product: Product,
  rule: ProductCreateRule | undefined,
  deps: AppDependencies,
  orderId?: string,
): Promise<
  | {
      ok: true;
      item: RedemptionCode;
    }
  | {
      ok: false;
      status: number;
      error: string;
      retryable: boolean;
    }
> {
  if (rule?.rawQuota === undefined) {
    return {
      ok: false,
      status: 409,
      error: "当前面额兑换码暂时缺货，请联系客服",
      retryable: false,
    };
  }

  const createResult = await deps.createRedemptionCodes({
    name: orderId ? `bm-${orderId.slice(3, 20)}` : rule.name ?? product.name,
    quota: rule.rawQuota,
    count: 1,
    ...(orderId && { reuseExactName: true }),
  });
  if (!createResult.ok) {
    console.error("[newapi]", createResult.message);
    return {
      ok: false,
      status: createResult.retryable ? 502 : 500,
      error: createResult.retryable
        ? "兑换码创建失败，请稍后重试"
        : "兑换码服务配置错误，请联系管理员",
      retryable: createResult.retryable,
    };
  }

  const item = createResult.items[0];
  if (!item) {
    return {
      ok: false,
      status: 502,
      error: "兑换码创建失败，请稍后重试",
      retryable: true,
    };
  }

  return {
    ok: true,
    item,
  };
}

async function claimOrderCode(
  orderId: string,
  order: OrderDetail,
  deps: AppDependencies,
): Promise<ClaimCodeResult> {
  return withAssignmentLock(async () => {
    const storedOrder = deps.config.createOnly
      ? deps.orderStore.getOrder(orderId)
      : ensureStoredOrder(orderId, order, deps.orderStore);
    if (!storedOrder || (deps.config.createOnly &&
        (order.outTradeNo !== orderId || order.fee !== storedOrder.priceCents))) {
      return {
        ok: false,
        status: deps.config.createOnly ? 400 : 500,
        error: deps.config.createOnly ? "订单信息不符，无法分配兑换码" : "订单信息不完整，无法匹配兑换码",
        retryable: false,
      };
    }

    if (storedOrder.assignedCode) {
      return {
        ok: true,
        assignment: storedOrder.assignedCode,
      };
    }

    const product = getProduct(storedOrder.productId);
    if (!product) {
      return {
        ok: false,
        status: 500,
        error: "商品配置不存在，无法分配兑换码",
        retryable: false,
      };
    }

    const createRules = getProductCreateRules();
    let assignedCodeSource: RedemptionCode | undefined;
    if (!deps.config.createOnly) {
      const listResult = await deps.listRedemptionCodes();
      if (!listResult.ok) {
        console.error("[newapi]", listResult.message);
        return {
          ok: false,
          status: listResult.retryable ? 502 : 500,
          error: listResult.retryable
            ? "兑换码服务暂时不可用，请稍后重试"
            : "兑换码服务配置错误，请联系管理员",
          retryable: listResult.retryable,
        };
      }

      assignedCodeSource = pickMatchingCode(listResult.items, product, deps.orderStore.listReservedCodes());
    }
    if (!assignedCodeSource) {
      const created = await createCodeForProduct(
        product,
        createRules[product.id],
        deps,
        deps.config.createOnly ? orderId : undefined,
      );
      if (!created.ok) {
        return created;
      }
      assignedCodeSource = created.item;
    }

    const assigned = deps.orderStore.assignCode(orderId, {
      code: assignedCodeSource.code,
      name: assignedCodeSource.name || storedOrder.productName,
      value: storedOrder.redemptionValue,
      redemptionId: assignedCodeSource.id,
      assignedAt: new Date().toISOString(),
    });

    return {
      ok: true,
      assignment: assigned.assignedCode as AssignedCode,
    };
  });
}

export function createApp(overrides: Partial<AppDependencies> = {}) {
  const defaults = createDefaultDependencies();
  const deps: AppDependencies = {
    ...defaults,
    ...overrides,
    config: overrides.config ?? defaults.config,
    orderStore: overrides.orderStore ?? defaults.orderStore,
  };

  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true, service: "buytoken" }));

  app.get("/api/products", (c) => {
    const products = getVisibleProducts(isTestProductsRequest(new URL(c.req.url)));
    return c.json({ ok: true, items: products });
  });

  app.post("/api/create-order", async (c) => {
    const { productId } = await c.req.json().catch(() => ({}));
    const product = getProduct(productId);
    if (!product) {
      return c.json({ ok: false, error: "产品不存在" }, 400);
    }

    if (deps.config.createOnly && !getProductCreateRules()[product.id]?.rawQuota) {
      return c.json({ ok: false, error: "当前商品暂时无法购买" }, 503);
    }

    const outTradeNo = `bt_${crypto.randomUUID().replaceAll("-", "")}`;
    deps.orderStore.upsertOrder(buildStoredOrder(outTradeNo, product));

    const redirectUrl = `${deps.config.baseUrl}/success?orderId=${outTradeNo}&productName=${encodeURIComponent(product.name)}`;
    const order = await deps.createOrder({
      fee: product.priceCents,
      title: product.name,
      outTradeNo,
      redirectUrl,
      notifyUrl: deps.config.onePayNotifyUrl,
    });

    if (!order) {
      return c.json({ ok: false, error: "创建订单失败，请重试" }, 500);
    }

    return c.json({ ok: true, orderId: outTradeNo, paymentUrl: order.paymentUrl });
  });

  app.get("/api/check/:orderId", async (c) => {
    const { orderId } = c.req.param();
    if (deps.config.createOnly && (!/^bt_[0-9a-f]{32}$/.test(orderId) || !deps.orderStore.getOrder(orderId))) {
      return c.json({ ok: false, error: "订单不存在" }, 404);
    }
    const order = await deps.queryOrder(undefined, orderId);
    if (order?.status === "paid") {
      return c.json({ ok: true, status: "paid", paid: true });
    }
    return c.json({ ok: true, status: "pending", paid: false });
  });

  app.get("/success", (c) => {
    const orderId = c.req.query("orderId") || "";
    const productName = c.req.query("productName") || "";
    return c.html(renderSuccessPage({ orderId, productName }));
  });

  app.get("/api/order/:orderId", async (c) => {
    const { orderId } = c.req.param();
    if (deps.config.createOnly && (!/^bt_[0-9a-f]{32}$/.test(orderId) || !deps.orderStore.getOrder(orderId))) {
      return c.json({ ok: false, error: "订单不存在" }, 404);
    }
    const order = await deps.queryOrder(undefined, orderId);
    if (!order || order.status !== "paid") {
      return c.json({ ok: false, error: "订单未支付或不存在", retryable: false }, 400);
    }

    const claim = await claimOrderCode(orderId, order, deps);
    if (!claim.ok) {
      return c.json({ ok: false, error: claim.error, retryable: claim.retryable }, claim.status);
    }

    return c.json({
      ok: true,
      code: claim.assignment.code,
      value: claim.assignment.value,
      name: claim.assignment.name,
    });
  });

  app.post("/api/notify", async (c) => {
    try {
      const body = await c.req.json();
      console.log("[notify] OnePay callback:", JSON.stringify(body));
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false, error: "解析失败" }, 400);
    }
  });

  app.get("/*", async (c) => {
    if (deps.config.createOnly && c.req.path !== "/") return c.notFound();
    const path = c.req.path === "/" ? "/index.html" : c.req.path;
    const file = Bun.file(`./public${path}`);
    if (await file.exists()) {
      return new Response(file);
    }
    const products = getVisibleProducts(isTestProductsRequest(new URL(c.req.url)));
    return c.html(renderShell({ title: "兑换码购买", products }));
  });

  return app;
}

const app = createApp();

if (import.meta.main) {
  const config = getAppConfig();
  console.log(`[buytoken] starting on http://127.0.0.1:${config.port}`);
  console.log(`[buytoken] base url: ${config.baseUrl}`);
  console.log(`[buytoken] data file: ${config.dataFile}`);
  Bun.serve({ hostname: process.env.BUYTOKEN_HOST, port: config.port, fetch: app.fetch });
}

export { app };
