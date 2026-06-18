import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp } from "./index";
import type { CreateRedemptionCodesParams, CreateRedemptionCodesResult } from "./lib/newapi";
import { OrderStore } from "./lib/order-store";
import type { CreateOrderParams } from "./lib/onepay";

interface TestOrder {
  status: "pending" | "paid";
  title?: string;
}

function createTestHarness({
  codes = [],
  orders = {},
  createRedemptionCodesImpl,
}: {
  codes?: Array<{ id: number; code: string; name: string; quota: number; status: 1 | 3 }>;
  orders?: Record<string, TestOrder>;
  createRedemptionCodesImpl?: (params: CreateRedemptionCodesParams) => Promise<CreateRedemptionCodesResult>;
} = {}) {
  const tempDir = mkdtempSync(join(tmpdir(), "buytoken-test-"));
  const store = new OrderStore(join(tempDir, "orders.json"));
  const knownOrders = new Map(Object.entries(orders));
  const createCalls: CreateRedemptionCodesParams[] = [];
  const orderCreateCalls: CreateOrderParams[] = [];

  const app = createApp({
    config: {
      port: 3003,
      baseUrl: "http://127.0.0.1:3003",
      onePayNotifyUrl: "http://127.0.0.1:3003/api/notify",
      dataFile: join(tempDir, "orders.json"),
    },
    orderStore: store,
    createOrder: async (params) => {
      orderCreateCalls.push(params);
      return {
        id: `onepay_${params.outTradeNo}`,
        paymentUrl: `https://pay.example.com/${params.outTradeNo}`,
        fee: params.fee,
        outTradeNo: params.outTradeNo,
      };
    },
    queryOrder: async (_id, outTradeNo) => {
      const order = outTradeNo ? knownOrders.get(outTradeNo) : undefined;
      if (!order || !outTradeNo) {
        return null;
      }
      return {
        id: `onepay_${outTradeNo}`,
        fee: 0,
        outTradeNo,
        status: order.status,
        title: order.title,
      };
    },
    listRedemptionCodes: async () => ({
      ok: true,
      items: codes.map((code) => ({
        ...code,
        createdTime: 0,
      })),
    }),
    createRedemptionCodes: async (params) => {
      createCalls.push(params);
      if (createRedemptionCodesImpl) {
        return createRedemptionCodesImpl(params);
      }

      return {
        ok: false,
        message: "兑换码创建未配置",
        retryable: false,
      };
    },
  });

  return {
    app,
    createCalls,
    orderCreateCalls,
    store,
    tempDir,
    setOrder(orderId: string, order: TestOrder) {
      knownOrders.set(orderId, order);
    },
    cleanup() {
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

async function createOrder(app: ReturnType<typeof createApp>, productId: string) {
  const res = await app.request("/api/create-order", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ productId }),
  });
  return {
    status: res.status,
    json: await res.json() as { ok: boolean; orderId: string; paymentUrl: string },
  };
}

const cleanups: Array<() => void> = [];
const originalProductRules = process.env.BUYTOKEN_PRODUCT_RULES;
const originalProductCreateRules = process.env.BUYTOKEN_PRODUCT_CREATE_RULES;
const originalBaseUrl = process.env.BASE_URL;
const originalOnePayNotifyUrl = process.env.ONEPAY_NOTIFY_URL;
const originalNodeEnv = process.env.NODE_ENV;

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
    return;
  }
  process.env[name] = value;
}

afterEach(() => {
  restoreEnv("BUYTOKEN_PRODUCT_RULES", originalProductRules);
  restoreEnv("BUYTOKEN_PRODUCT_CREATE_RULES", originalProductCreateRules);
  restoreEnv("BASE_URL", originalBaseUrl);
  restoreEnv("ONEPAY_NOTIFY_URL", originalOnePayNotifyUrl);
  restoreEnv("NODE_ENV", originalNodeEnv);
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    cleanup?.();
  }
});

describe("buytoken app", () => {
  test("uses the public success URL by default in production", async () => {
    delete process.env.BASE_URL;
    delete process.env.ONEPAY_NOTIFY_URL;
    process.env.NODE_ENV = "production";

    const tempDir = mkdtempSync(join(tmpdir(), "buytoken-test-"));
    const orderCreateCalls: CreateOrderParams[] = [];
    cleanups.push(() => rmSync(tempDir, { recursive: true, force: true }));

    const app = createApp({
      orderStore: new OrderStore(join(tempDir, "orders.json")),
      createOrder: async (params) => {
        orderCreateCalls.push(params);
        return {
          id: `onepay_${params.outTradeNo}`,
          paymentUrl: `https://pay.example.com/${params.outTradeNo}`,
          fee: params.fee,
          outTradeNo: params.outTradeNo,
        };
      },
    });

    const created = await createOrder(app, "token-10");

    expect(created.status).toBe(200);
    expect(orderCreateCalls[0].redirectUrl).toBe(
      `https://buytoken.clawos.cc/success?orderId=${created.json.orderId}&productName=${encodeURIComponent("10元 兑换码")}`,
    );
    expect(orderCreateCalls[0].notifyUrl).toBe("https://buytoken.clawos.cc/api/notify");
  });

  test("returns structured paid status for polling", async () => {
    const harness = createTestHarness();
    cleanups.push(() => harness.cleanup());

    const created = await createOrder(harness.app, "token-10");
    harness.setOrder(created.json.orderId, { status: "paid", title: "10元 兑换码" });

    const res = await harness.app.request(`/api/check/${created.json.orderId}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      status: "paid",
      paid: true,
    });
  });

  test("hides the 0.1 yuan package by default in product listings", async () => {
    const harness = createTestHarness();
    cleanups.push(() => harness.cleanup());

    const apiRes = await harness.app.request("/api/products");
    expect(apiRes.status).toBe(200);
    expect(await apiRes.json()).toMatchObject({
      ok: true,
      items: expect.not.arrayContaining([
        expect.objectContaining({ id: "token-0.1" }),
      ]),
    });

    const pageRes = await harness.app.request("/");
    const html = await pageRes.text();
    expect(html).not.toContain("0.1元 兑换码");
  });

  test("shows the 0.1 yuan package when test=1", async () => {
    const harness = createTestHarness();
    cleanups.push(() => harness.cleanup());

    const apiRes = await harness.app.request("/api/products?test=1");
    expect(apiRes.status).toBe(200);
    expect(await apiRes.json()).toMatchObject({
      ok: true,
      items: expect.arrayContaining([
        expect.objectContaining({ id: "token-0.1" }),
      ]),
    });

    const pageRes = await harness.app.request("/?test=1");
    const html = await pageRes.text();
    expect(html).toContain("0.1元 兑换码");
  });

  test("allows creating the 0.1 yuan package order directly", async () => {
    const harness = createTestHarness();
    cleanups.push(() => harness.cleanup());

    const created = await createOrder(harness.app, "token-0.1");

    expect(created.status).toBe(200);
    expect(harness.orderCreateCalls[0]).toMatchObject({
      fee: 10,
      title: "0.1元 兑换码",
    });
  });

  test("creates the 30 yuan package order", async () => {
    const harness = createTestHarness();
    cleanups.push(() => harness.cleanup());

    const created = await createOrder(harness.app, "token-30");

    expect(created.status).toBe(200);
    expect(harness.orderCreateCalls[0]).toMatchObject({
      fee: 3000,
      title: "30元 兑换码",
    });
    expect(harness.orderCreateCalls[0].redirectUrl).toContain(
      `productName=${encodeURIComponent("30元 兑换码")}`,
    );
  });

  test("assigns a matching code and keeps it stable on repeated fetches", async () => {
    const harness = createTestHarness({
      codes: [
        { id: 1, code: "CODE-10-A", name: "10元 兑换码", quota: 10, status: 1 },
        { id: 2, code: "CODE-50-A", name: "50元 兑换码", quota: 50, status: 1 },
      ],
    });
    cleanups.push(() => harness.cleanup());

    const created = await createOrder(harness.app, "token-10");
    harness.setOrder(created.json.orderId, { status: "paid", title: "10元 兑换码" });

    const first = await harness.app.request(`/api/order/${created.json.orderId}`);
    const second = await harness.app.request(`/api/order/${created.json.orderId}`);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await first.json()).toEqual({
      ok: true,
      code: "CODE-10-A",
      value: 10,
      name: "10元 兑换码",
    });
    expect(await second.json()).toEqual({
      ok: true,
      code: "CODE-10-A",
      value: 10,
      name: "10元 兑换码",
    });
  });

  test("does not hand the same code to two paid orders", async () => {
    const harness = createTestHarness({
      codes: [
        { id: 1, code: "CODE-10-A", name: "10元 兑换码", quota: 10, status: 1 },
        { id: 2, code: "CODE-10-B", name: "10元 兑换码", quota: 10, status: 1 },
      ],
    });
    cleanups.push(() => harness.cleanup());

    const firstOrder = await createOrder(harness.app, "token-10");
    const secondOrder = await createOrder(harness.app, "token-10");
    harness.setOrder(firstOrder.json.orderId, { status: "paid", title: "10元 兑换码" });
    harness.setOrder(secondOrder.json.orderId, { status: "paid", title: "10元 兑换码" });

    const firstCode = await (await harness.app.request(`/api/order/${firstOrder.json.orderId}`)).json();
    const secondCode = await (await harness.app.request(`/api/order/${secondOrder.json.orderId}`)).json();

    expect(firstCode).toMatchObject({ ok: true, code: "CODE-10-A" });
    expect(secondCode).toMatchObject({ ok: true, code: "CODE-10-B" });
  });

  test("matches the purchased redemption value", async () => {
    const harness = createTestHarness({
      codes: [
        { id: 1, code: "CODE-10-A", name: "10元 兑换码", quota: 10, status: 1 },
        { id: 2, code: "CODE-50-A", name: "50元 兑换码", quota: 50, status: 1 },
      ],
    });
    cleanups.push(() => harness.cleanup());

    const created = await createOrder(harness.app, "token-50");
    harness.setOrder(created.json.orderId, { status: "paid", title: "50元 兑换码" });

    const res = await harness.app.request(`/api/order/${created.json.orderId}`);
    expect(await res.json()).toMatchObject({
      ok: true,
      code: "CODE-50-A",
      value: 50,
    });
  });

  test("supports env-configured upstream matching rules and preserves display value", async () => {
    process.env.BUYTOKEN_PRODUCT_RULES = JSON.stringify({
      "token-100": {
        names: ["杰哥会员体验卡"],
        rawQuotas: [50000000],
      },
    });

    const harness = createTestHarness({
      codes: [
        { id: 1, code: "CODE-RAW-100", name: "杰哥会员体验卡", quota: 50000000, status: 1 },
      ],
    });
    cleanups.push(() => harness.cleanup());

    const created = await createOrder(harness.app, "token-100");
    harness.setOrder(created.json.orderId, { status: "paid", title: "100元 兑换码" });

    const res = await harness.app.request(`/api/order/${created.json.orderId}`);
    expect(await res.json()).toEqual({
      ok: true,
      code: "CODE-RAW-100",
      value: 100,
      name: "杰哥会员体验卡",
    });
  });

  test("auto-creates an upstream code when no matching stock exists", async () => {
    process.env.BUYTOKEN_PRODUCT_CREATE_RULES = JSON.stringify({
      "token-10": {
        name: "10元 兑换码",
        rawQuota: 5000000,
      },
    });

    const harness = createTestHarness({
      createRedemptionCodesImpl: async ({ name, quota, count }) => ({
        ok: true,
        items: [
          {
            id: 99,
            code: "CODE-CREATED-10",
            name,
            quota,
            createdTime: 0,
            status: 1,
          },
        ].slice(0, count),
      }),
    });
    cleanups.push(() => harness.cleanup());

    const created = await createOrder(harness.app, "token-10");
    harness.setOrder(created.json.orderId, { status: "paid", title: "10元 兑换码" });

    const res = await harness.app.request(`/api/order/${created.json.orderId}`);
    expect(res.status).toBe(200);
    expect(harness.createCalls).toEqual([
      {
        name: "10元 兑换码",
        quota: 5000000,
        count: 1,
      },
    ]);
    expect(await res.json()).toEqual({
      ok: true,
      code: "CODE-CREATED-10",
      value: 10,
      name: "10元 兑换码",
    });
    expect(harness.store.getOrder(created.json.orderId)?.assignedCode).toMatchObject({
      code: "CODE-CREATED-10",
      redemptionId: 99,
    });
  });

  test("can recover old paid orders from onepay title when local order data is missing", async () => {
    const harness = createTestHarness({
      codes: [
        { id: 1, code: "CODE-10-A", name: "10元 兑换码", quota: 10, status: 1 },
      ],
      orders: {
        legacy_paid_order: {
          status: "paid",
          title: "10元 兑换码",
        },
      },
    });
    cleanups.push(() => harness.cleanup());

    const res = await harness.app.request("/api/order/legacy_paid_order");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      code: "CODE-10-A",
    });
    expect(harness.store.getOrder("legacy_paid_order")).toMatchObject({
      productId: "token-10",
    });
  });

  test("surfaces a non-retryable upstream configuration failure", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "buytoken-test-"));
    cleanups.push(() => rmSync(tempDir, { recursive: true, force: true }));

    const app = createApp({
      config: {
        port: 3003,
        baseUrl: "http://127.0.0.1:3003",
        onePayNotifyUrl: "http://127.0.0.1:3003/api/notify",
        dataFile: join(tempDir, "orders.json"),
      },
      orderStore: new OrderStore(join(tempDir, "orders.json")),
      createOrder: async ({ fee, outTradeNo }) => ({
        id: `onepay_${outTradeNo}`,
        paymentUrl: `https://pay.example.com/${outTradeNo}`,
        fee,
        outTradeNo,
      }),
      queryOrder: async (_id, outTradeNo) => outTradeNo
        ? {
            id: `onepay_${outTradeNo}`,
            fee: 0,
            outTradeNo,
            status: "paid",
            title: "10元 兑换码",
          }
        : null,
      listRedemptionCodes: async () => ({
        ok: false,
        message: "兑换码服务鉴权失败，请检查 NEWAPI_ACCESS_TOKEN",
        retryable: false,
      }),
    });

    const created = await createOrder(app, "token-10");
    const res = await app.request(`/api/order/${created.json.orderId}`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      ok: false,
      error: "兑换码服务配置错误，请联系管理员",
      retryable: false,
    });
  });

  test("success page polls paid status using the new response shape", async () => {
    const harness = createTestHarness();
    cleanups.push(() => harness.cleanup());

    const res = await harness.app.request("/success?orderId=bt_test&productName=test");
    const html = await res.text();
    expect(html).toContain("data.paid === true || data.status === true || data.status === 'paid'");
    expect(html).toContain("order.retryable === true");
    expect(html).toContain("去 token.minapp.xin 充值");
    expect(html).not.toContain("ClawOS Token");
  });
});
