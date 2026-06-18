import { afterEach, describe, expect, test } from "bun:test";
import { createRedemptionCodes, listRedemptionCodes } from "./newapi";

const originalEnv = {
  NEWAPI_ACCESS_TOKEN: process.env.NEWAPI_ACCESS_TOKEN,
  NEWAPI_USER_ID: process.env.NEWAPI_USER_ID,
  NEWAPI_BASE: process.env.NEWAPI_BASE,
};

afterEach(() => {
  process.env.NEWAPI_ACCESS_TOKEN = originalEnv.NEWAPI_ACCESS_TOKEN;
  process.env.NEWAPI_USER_ID = originalEnv.NEWAPI_USER_ID;
  process.env.NEWAPI_BASE = originalEnv.NEWAPI_BASE;
});

describe("newapi client", () => {
  test("fails fast when the access token is missing", async () => {
    delete process.env.NEWAPI_ACCESS_TOKEN;

    const result = await listRedemptionCodes();
    expect(result).toEqual({
      ok: false,
      message: "NEWAPI_ACCESS_TOKEN 未配置",
      retryable: false,
    });
  });

  test("normalizes key-based response items", async () => {
    process.env.NEWAPI_ACCESS_TOKEN = "test-token";

    const result = await listRedemptionCodes(async () => new Response(JSON.stringify({
      data: {
        items: [
          {
            id: 1,
            key: "CODE-10-A",
            name: "10元 兑换码",
            quota: "10",
            status: 1,
          },
        ],
      },
    })));

    expect(result).toEqual({
      ok: true,
      items: [
        {
          id: 1,
          code: "CODE-10-A",
          name: "10元 兑换码",
          quota: 10,
          createdTime: 0,
          redeemedTime: undefined,
          usedUserId: undefined,
          status: 1,
        },
      ],
    });
  });

  test("treats invalid token responses as non-retryable", async () => {
    process.env.NEWAPI_ACCESS_TOKEN = "bad-token";

    const result = await listRedemptionCodes(async () => new Response(JSON.stringify({
      message: "Unauthorized, invalid access token",
      success: false,
    }), { status: 200 }));

    expect(result).toEqual({
      ok: false,
      message: "兑换码服务鉴权失败，请检查 NEWAPI_ACCESS_TOKEN",
      retryable: false,
      status: 200,
    });
  });

  test("creates a redemption code and resolves its details", async () => {
    process.env.NEWAPI_ACCESS_TOKEN = "test-token";

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const result = await createRedemptionCodes(
      {
        name: "10元 兑换码",
        quota: 5000000,
        count: 1,
      },
      async (input, init) => {
        calls.push({ url: String(input), init });

        if (calls.length === 1) {
          return new Response(JSON.stringify({
            data: ["CODE-CREATED-10"],
            success: true,
          }));
        }

        return new Response(JSON.stringify({
          data: [
            {
              id: 99,
              key: "CODE-CREATED-10",
              name: "10元 兑换码",
              quota: 5000000,
              status: 1,
            },
          ],
        }));
      },
    );

    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toContain("/api/redemption/");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.body).toBe(JSON.stringify({
      name: "10元 兑换码",
      quota: 5000000,
      count: 1,
    }));
    expect(calls[1]?.url).toContain("/api/redemption/search?keyword=CODE-CREATED-10");
    expect(result).toEqual({
      ok: true,
      items: [
        {
          id: 99,
          code: "CODE-CREATED-10",
          name: "10元 兑换码",
          quota: 5000000,
          createdTime: 0,
          redeemedTime: undefined,
          usedUserId: undefined,
          status: 1,
        },
      ],
    });
  });

  test("falls back to listing codes when search indexing lags", async () => {
    process.env.NEWAPI_ACCESS_TOKEN = "test-token";

    const calls: string[] = [];
    const result = await createRedemptionCodes(
      {
        name: "10元 兑换码",
        quota: 5000000,
        count: 1,
      },
      async (input) => {
        const url = String(input);
        calls.push(url);

        if (calls.length === 1) {
          return new Response(JSON.stringify({
            data: ["CODE-LIST-FALLBACK"],
            success: true,
          }));
        }

        if (url.includes("/api/redemption/search")) {
          return new Response(JSON.stringify({
            data: {
              items: [],
            },
          }));
        }

        return new Response(JSON.stringify({
          data: {
            items: [
              {
                id: 101,
                key: "CODE-LIST-FALLBACK",
                name: "10元 兑换码",
                quota: 5000000,
                created_time: 123,
                status: 1,
              },
            ],
          },
        }));
      },
    );

    expect(calls).toHaveLength(3);
    expect(result).toEqual({
      ok: true,
      items: [
        {
          id: 101,
          code: "CODE-LIST-FALLBACK",
          name: "10元 兑换码",
          quota: 5000000,
          createdTime: 123,
          redeemedTime: undefined,
          usedUserId: undefined,
          status: 1,
        },
      ],
    });
  });
});
