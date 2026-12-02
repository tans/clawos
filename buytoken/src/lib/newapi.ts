/**
 * NewAPI Redemption Code API Client
 * Docs:
 * - https://docs.newapi.pro/zh/docs/api/management/redemption/redemption-get
 * - https://docs.newapi.pro/zh/docs/api/management/redemption/redemption-post
 * - https://docs.newapi.pro/zh/docs/api/management/redemption/redemption-search-get
 */

const DEFAULT_NEWAPI_BASE = "https://token.minapp.xin";
const DEFAULT_NEWAPI_USER_ID = "1";
const CREATED_CODE_LOOKUP_RETRIES = 12;
const CREATED_CODE_LOOKUP_DELAY_MS = 500;

export interface RedemptionCode {
  id: number;
  code: string;
  name: string;
  quota: number;
  createdTime: number;
  redeemedTime?: number;
  usedUserId?: number;
  status: 1 | 3;
}

export type ListRedemptionCodesResult =
  | {
      ok: true;
      items: RedemptionCode[];
    }
  | {
      ok: false;
      message: string;
      retryable: boolean;
      status?: number;
    };

export interface CreateRedemptionCodesParams {
  name: string;
  quota: number;
  count: number;
  reuseExactName?: boolean;
}

export type CreateRedemptionCodesResult = ListRedemptionCodesResult;

interface NewApiError {
  message?: string;
  success?: boolean;
}

interface RawRedemptionCode {
  id?: number;
  code?: string;
  key?: string;
  name?: string;
  quota?: number | string;
  value?: number | string;
  createdTime?: number;
  created_time?: number;
  redeemedTime?: number;
  redeemed_time?: number;
  usedUserId?: number;
  used_user_id?: number;
  status?: number | string;
}

interface NewApiConfig {
  baseUrl: string;
  accessToken: string;
  userId: string;
}

function getNewApiConfig(): NewApiConfig {
  return {
    baseUrl: process.env.NEWAPI_BASE?.trim() || DEFAULT_NEWAPI_BASE,
    accessToken: process.env.NEWAPI_ACCESS_TOKEN?.trim() || "",
    userId: process.env.NEWAPI_USER_ID?.trim() || DEFAULT_NEWAPI_USER_ID,
  };
}

function normalizeQuota(value: number | string | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function normalizeStatus(value: number | string | undefined): 1 | 3 | null {
  const numeric = typeof value === "number" ? value : Number(value);
  return numeric === 1 || numeric === 3 ? numeric : null;
}

function normalizeRedemptionCode(raw: RawRedemptionCode): RedemptionCode | null {
  const code = typeof raw.code === "string" && raw.code.trim() !== ""
    ? raw.code.trim()
    : typeof raw.key === "string" && raw.key.trim() !== ""
      ? raw.key.trim()
      : "";
  const quota = normalizeQuota(raw.quota ?? raw.value);
  const status = normalizeStatus(raw.status);

  if (!code || quota === null || status === null || typeof raw.id !== "number") {
    return null;
  }

  return {
    id: raw.id,
    code,
    name: typeof raw.name === "string" ? raw.name : "",
    quota,
    createdTime: typeof raw.createdTime === "number"
      ? raw.createdTime
      : typeof raw.created_time === "number"
        ? raw.created_time
        : 0,
    redeemedTime: typeof raw.redeemedTime === "number"
      ? raw.redeemedTime
      : typeof raw.redeemed_time === "number"
        ? raw.redeemed_time
        : undefined,
    usedUserId: typeof raw.usedUserId === "number"
      ? raw.usedUserId
      : typeof raw.used_user_id === "number"
        ? raw.used_user_id
        : undefined,
    status,
  };
}

function parseItems(payload: unknown): RedemptionCode[] {
  const json = payload as { data?: { items?: RawRedemptionCode[] } | RawRedemptionCode[] };
  const rawItems = Array.isArray(json.data)
    ? json.data
    : Array.isArray(json.data?.items)
      ? json.data.items
      : [];

  return rawItems
    .map((item) => normalizeRedemptionCode(item))
    .filter((item): item is RedemptionCode => item !== null);
}

function parseCreatedCodes(payload: unknown): string[] {
  const json = payload as { data?: unknown };
  const rawItems = Array.isArray(json?.data)
    ? json.data
    : typeof json?.data === "string"
      ? [json.data]
      : [];

  return rawItems
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function getAuthHeaders(config: NewApiConfig): Record<string, string> {
  return {
    "Authorization": `Bearer ${config.accessToken}`,
    "New-Api-User": config.userId,
    "Content-Type": "application/json",
  };
}

function getFailureResult(message: string, retryable: boolean, status?: number) {
  return {
    ok: false as const,
    message,
    retryable,
    status,
  };
}

function normalizeFailureMessage(message: string | undefined, status?: number) {
  if (status === 401 || status === 403) {
    return getFailureResult("兑换码服务鉴权失败，请检查 NEWAPI_ACCESS_TOKEN", false, status);
  }

  const rawMessage = message?.trim() || (status ? `兑换码服务请求失败（HTTP ${status}）` : "兑换码服务返回错误");
  const normalized = rawMessage.toLowerCase();
  const invalidToken = normalized.includes("invalid access token")
    || normalized.includes("access token")
    || normalized.includes("unauthorized")
    || normalized.includes("forbidden");

  return getFailureResult(
    invalidToken ? "兑换码服务鉴权失败，请检查 NEWAPI_ACCESS_TOKEN" : rawMessage,
    invalidToken ? false : (status ? status >= 500 || status === 429 : true),
    status,
  );
}

function extractMessage(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") {
    return undefined;
  }

  return typeof (payload as { message?: unknown }).message === "string"
    ? ((payload as { message: string }).message)
    : undefined;
}

async function parseResponseBody(res: Response): Promise<{ json: unknown; text: string }> {
  const text = await res.text();
  if (!text) {
    return { json: null, text: "" };
  }

  try {
    return {
      json: JSON.parse(text) as unknown,
      text,
    };
  } catch {
    return { json: null, text };
  }
}

async function requestNewApi(
  path: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
): Promise<
  | {
      ok: true;
      json: unknown;
    }
  | {
      ok: false;
      message: string;
      retryable: boolean;
      status?: number;
    }
> {
  const config = getNewApiConfig();

  if (!config.accessToken) {
    return getFailureResult("NEWAPI_ACCESS_TOKEN 未配置", false);
  }

  try {
    const res = await fetchImpl(`${config.baseUrl}${path}`, {
      ...init,
      headers: {
        ...getAuthHeaders(config),
        ...(init.headers ?? {}),
      },
    });
    const { json, text } = await parseResponseBody(res);

    if (!res.ok) {
      return normalizeFailureMessage(extractMessage(json) ?? text, res.status);
    }

    if (json && typeof json === "object" && "success" in json && (json as NewApiError).success === false) {
      return normalizeFailureMessage(extractMessage(json), res.status);
    }

    return {
      ok: true,
      json,
    };
  } catch (err) {
    return getFailureResult(`[newapi] fetch error: ${(err as Error).message}`, true);
  }
}

async function searchRedemptionCodes(
  keyword: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ListRedemptionCodesResult> {
  const result = await requestNewApi(
    `/api/redemption/search?keyword=${encodeURIComponent(keyword)}`,
    {
      method: "GET",
    },
    fetchImpl,
  );

  if (!result.ok) {
    return result;
  }

  return {
    ok: true,
    items: parseItems(result.json),
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function resolveCreatedCode(
  code: string,
  fetchImpl: typeof fetch,
): Promise<
  | {
      ok: true;
      item: RedemptionCode;
    }
  | {
      ok: false;
      message: string;
      retryable: boolean;
      status?: number;
    }
> {
  for (let attempt = 0; attempt < CREATED_CODE_LOOKUP_RETRIES; attempt += 1) {
    const searchResult = await searchRedemptionCodes(code, fetchImpl);
    if (!searchResult.ok) {
      return searchResult;
    }

    const searchMatch = searchResult.items.find((candidate) => candidate.code === code);
    if (searchMatch) {
      return {
        ok: true,
        item: searchMatch,
      };
    }

    const listResult = await listRedemptionCodes(fetchImpl);
    if (!listResult.ok) {
      return listResult;
    }

    const listMatch = listResult.items.find((candidate) => candidate.code === code);
    if (listMatch) {
      return {
        ok: true,
        item: listMatch,
      };
    }

    if (attempt < CREATED_CODE_LOOKUP_RETRIES - 1) {
      await delay(CREATED_CODE_LOOKUP_DELAY_MS);
    }
  }

  return getFailureResult("兑换码创建成功，但查询兑换码详情失败", true);
}

export async function listRedemptionCodes(
  fetchImpl: typeof fetch = fetch,
): Promise<ListRedemptionCodesResult> {
  const result = await requestNewApi(
    "/api/redemption/",
    {
      method: "GET",
    },
    fetchImpl,
  );

  if (!result.ok) {
    return result;
  }

  return {
    ok: true,
    items: parseItems(result.json),
  };
}

export async function createRedemptionCodes(
  params: CreateRedemptionCodesParams,
  fetchImpl: typeof fetch = fetch,
): Promise<CreateRedemptionCodesResult> {
  if (params.reuseExactName) {
    const existing = await searchRedemptionCodes(params.name, fetchImpl);
    if (!existing.ok) return existing;
    const match = existing.items.find((item) => item.name === params.name && item.quota === params.quota);
    if (match) return { ok: true, items: [match] };
  }

  const result = await requestNewApi(
    "/api/redemption/",
    {
      method: "POST",
      body: JSON.stringify({
        name: params.name.trim(),
        quota: params.quota,
        count: params.count,
      }),
    },
    fetchImpl,
  );

  if (!result.ok) {
    return result;
  }

  const createdCodes = parseCreatedCodes(result.json);
  if (createdCodes.length === 0) {
    return getFailureResult("兑换码创建成功，但接口未返回兑换码", true);
  }

  const items: RedemptionCode[] = [];
  for (const code of createdCodes) {
    const resolved = await resolveCreatedCode(code, fetchImpl);
    if (!resolved.ok) {
      return resolved;
    }
    items.push(resolved.item);
  }

  return {
    ok: true,
    items,
  };
}
