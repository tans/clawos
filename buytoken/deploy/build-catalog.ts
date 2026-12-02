import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const output = process.argv[2];
if (!output) throw new Error("Usage: bun buytoken/deploy/build-catalog.ts OUTPUT_DIR");

const origin = "https://buytoken.clawos.cc";
const [page, catalog] = await Promise.all([
  fetch(origin),
  fetch(new URL("/api/products", origin)),
]);
if (!page.ok || !catalog.ok) throw new Error("Failed to read the live BuyToken catalog");

const html = await page.text();
const products = await catalog.json();
const purchaseButton = / onclick="buy\('([a-z0-9.-]+)'\)">立即购买/g;
const visibleIds = [...html.matchAll(purchaseButton)].map((match) => match[1]);
if (!products.ok || !Array.isArray(products.items) || visibleIds.length === 0 ||
    !visibleIds.every((id) => products.items.some((item: { id: string }) => item.id === id))) {
  throw new Error("The live page and product list do not match");
}

const catalogPage = html
  .replaceAll(purchaseButton, ' disabled>暂未开放购买')
  .replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
  .replace(/<div class="tab-bar">[\s\S]*?<\/div>/, "")
  .replace(/<div id="tab-my"[\s\S]*?<\/div>\s*<\/div>/, "")
  .replace(/<ul>[\s\S]*?<\/ul>/, "<p>目前仅开放商品浏览，购买和兑换码领取暂未开放。</p>");

await mkdir(join(output, "api"), { recursive: true });
await Promise.all([
  Bun.write(join(output, "index.html"), catalogPage),
  Bun.write(join(output, "api", "products.json"), JSON.stringify(products)),
]);
