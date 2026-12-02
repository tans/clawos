import { readFileSync } from "node:fs";

/**
 * 产品定义
 * 每个产品对应一种兑换码面额
 */

export interface Product {
  id: string;
  name: string;
  description: string;
  priceCents: number; // 价格（分）
  redemptionValue: number; // 兑换码面值（元）
  stock: number; // 库存（-1 表示不限制）
}

export interface ProductMatchRule {
  names?: string[];
  rawQuotas?: number[];
}

export interface ProductCreateRule {
  name?: string;
  rawQuota?: number;
}

const defaultProducts: Product[] = [
  {
    id: "token-0.1",
    name: "0.1元 兑换码",
    description: "可充值到 token.minapp.xin 账户，抵扣 API 调用费用。面额 0.1 元，永久有效。",
    priceCents: 10,
    redemptionValue: 0.1,
    stock: -1,
  },
  {
    id: "token-10",
    name: "10元 兑换码",
    description: "可充值到 token.minapp.xin 账户，抵扣 API 调用费用。面额 10 元，永久有效。",
    priceCents: 1000,
    redemptionValue: 10,
    stock: -1,
  },
  {
    id: "token-30",
    name: "30元 兑换码",
    description: "可充值到 token.minapp.xin 账户，抵扣 API 调用费用。面额 30 元，永久有效。",
    priceCents: 3000,
    redemptionValue: 30,
    stock: -1,
  },
  {
    id: "token-50",
    name: "50元 兑换码",
    description: "可充值到 token.minapp.xin 账户，抵扣 API 调用费用。面额 50 元，永久有效。",
    priceCents: 4800,
    redemptionValue: 50,
    stock: -1,
  },
  {
    id: "token-100",
    name: "100元 兑换码",
    description: "可充值到 token.minapp.xin 账户，抵扣 API 调用费用。面额 100 元，永久有效。",
    priceCents: 9500,
    redemptionValue: 100,
    stock: -1,
  },
  {
    id: "token-500",
    name: "500元 兑换码",
    description: "可充值到 token.minapp.xin 账户，抵扣 API 调用费用。面额 500 元，永久有效。",
    priceCents: 45000,
    redemptionValue: 500,
    stock: -1,
  },
];

const catalogFile = process.env.BUYTOKEN_CATALOG_FILE;
export const PRODUCTS: Product[] = catalogFile
  ? JSON.parse(readFileSync(catalogFile, "utf8"))
  : defaultProducts;

export function getProduct(id: string): Product | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

export function getProductByName(name: string): Product | undefined {
  const normalized = name.trim();
  return PRODUCTS.find((p) => p.name === normalized);
}

export function matchesRedemptionValue(left: number, right: number): boolean {
  return Math.abs(left - right) < 1e-9;
}

function normalizeStringList(value: unknown): string[] | undefined {
  if (typeof value === "string" && value.trim() !== "") {
    return [value.trim()];
  }

  if (Array.isArray(value)) {
    const items = value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
    return items.length > 0 ? items : undefined;
  }

  return undefined;
}

function normalizeString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();
  return normalized === "" ? undefined : normalized;
}

function normalizeNumberList(value: unknown): number[] | undefined {
  const rawItems = typeof value === "number" || typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value
      : [];

  const items = rawItems
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item));
  return items.length > 0 ? items : undefined;
}

export function getProductMatchRules(): Record<string, ProductMatchRule> {
  const raw = process.env.BUYTOKEN_PRODUCT_RULES?.trim();
  if (!raw) {
    return {};
  }

  try {
    const parsed = JSON.parse(raw) as Record<string, { names?: unknown; rawQuotas?: unknown }>;
    const rules: Record<string, ProductMatchRule> = {};

    for (const [productId, rule] of Object.entries(parsed)) {
      const names = normalizeStringList(rule?.names);
      const rawQuotas = normalizeNumberList(rule?.rawQuotas);
      if (names || rawQuotas) {
        rules[productId] = { names, rawQuotas };
      }
    }

    return rules;
  } catch {
    console.error("[buytoken] failed to parse BUYTOKEN_PRODUCT_RULES");
    return {};
  }
}

export function getProductCreateRules(): Record<string, ProductCreateRule> {
  const raw = process.env.BUYTOKEN_PRODUCT_CREATE_RULES?.trim();
  if (!raw) {
    return {};
  }

  try {
    const parsed = JSON.parse(raw) as Record<string, { name?: unknown; rawQuota?: unknown }>;
    const rules: Record<string, ProductCreateRule> = {};

    for (const [productId, rule] of Object.entries(parsed)) {
      const name = normalizeString(rule?.name);
      const rawQuota = normalizeNumberList(rule?.rawQuota)?.[0];
      if (name || rawQuota !== undefined) {
        rules[productId] = { name, rawQuota };
      }
    }

    return rules;
  } catch {
    console.error("[buytoken] failed to parse BUYTOKEN_PRODUCT_CREATE_RULES");
    return {};
  }
}
