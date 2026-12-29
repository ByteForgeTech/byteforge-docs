// 从 shenyun-boot 导出的 public/shenyun/open/*.json 生成：接口参考页、错误码 / 事件 / 权限范围页、openapi.yaml、ai/tools.json，
// 并校验「每个接口都有请求 / 响应示例、示例能通过 Schema」（--check 时校验失败退出码 1）。
// 手写的只有 shenyun/open/guide、shenyun/open/recipes；接口说明的唯一来源是 shenyun-boot 代码里的 @OpenEndpoint 和对外 record。
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import YAML from "yaml";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pub = join(root, "public/shenyun/open");
// 下载版沿用官方 SDK 源码，避免教程与签名实现分叉。
writeFileSync(join(pub, "shenyun-open.mjs"), readFileSync(join(root, "sdk/shenyun-open/node/src/index.js")));
const read = (f) => JSON.parse(readFileSync(join(pub, f), "utf8"));
const api = read("openapi.json");
const errors = read("errors.json");
const scopes = read("scopes.json");
const events = read("events.json");
const overrides = JSON.parse(readFileSync(join(root, "shenyun/open/examples.json"), "utf8"));
const check = process.argv.includes("--check");
const problems = [];

// ───────────── 示例生成 ─────────────
const schemas = api.components.schemas;
const deref = (s) => (s && s.$ref ? schemas[s.$ref.split("/").pop()] : s);

function fakeId(prefix, seed) {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const h = createHash("sha256").update(prefix + ":" + seed).digest();
  let s = "";
  for (let i = 0; i < 22; i++) s += alphabet[h[i] % 62];
  return `${prefix}_1${s}`;
}

const WORDS = {
  phone: "13812345678", nickname: "小明", name: "周末双排体验券", reason: "吉祥物每日互动 CDK 兑换", remark: "淘宝订单 TB-20261130-0001",
  outBizNo: "CDK-8K2D-77QX-1", outOrderNo: "TB-20261130-0001", outRefundNo: "TB-20261130-0001-R1", externalPaymentId: "TB-20261130-0001",
  externalRefundId: "TB-20261130-0001-R1", externalUserRef: "u_10086", externalRef: "HR-2026-1130-07", channel: "taobao",
  url: "https://example.com/sy-webhook", imageUrl: "https://example.com/item.png", avatarUrl: "https://example.com/avatar.png",
  iconUrl: "https://example.com/icon.png", icon: "https://example.com/level.png", h5Url: "https://demo.sybb.pw",
  description: "说明文字", opinion: "资料齐全，通过", subject: "订单消费", summary: "招募审核", operator: "开放平台 · 吉祥物 · 小美",
  workNo: "P1024", code: "246810", label: "可用储值", typeLabel: "余额充值", appName: "吉祥物", productName: "王者荣耀 · 陪玩一小时",
  landing: "my_assets", source: "开放平台",
};

function example(schema, name = "", depth = 0) {
  schema = deref(schema) || {};
  if (depth > 6) return null;
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0];
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  if (type === "object" || schema.properties) {
    const out = {};
    for (const [k, v] of Object.entries(schema.properties || {})) out[k] = example(v, k, depth + 1);
    return out;
  }
  if (type === "array") return [example(schema.items || {}, name.replace(/s$/, ""), depth + 1)];
  if (type === "boolean") return !/^(allowNegative|anonymous|forceAnonymous)$/.test(name);
  if (type === "integer" || type === "number") {
    if (/Cents$/.test(name)) return /^(creditLimit|refunded|frozen|frozenBalance)Cents$/.test(name) ? 0 : 10000;
    if (schema.minimum !== undefined && schema.minimum > 0) return Math.max(1, schema.minimum);
    if (/count|Count|quantity|Quantity/.test(name)) return 1;
    return { delta: 100, level: 2, sort: 1, discountRate: 8.5, ratioPercent: 20, validDays: 30 }[name] ?? 1;
  }
  if (type === "string") {
    if (schema.format === "date-time") return "2026-11-30T20:15:00+08:00";
    const m = /（([a-z]+)_…）/.exec(schema.description || "");
    if (m) return fakeId(m[1], name);
    if (schema.pattern && /^\^[a-z]+_/.test(schema.pattern)) return fakeId(/^\^([a-z]+)_/.exec(schema.pattern)[1], name);
    if (WORDS[name] !== undefined) return WORDS[name];
    // 说明以「值 中文 / 值 中文」开头的枚举型字段：取第一个值
    const first = /^([a-z][a-z0-9_]*|[A-Z][A-Z0-9_]+) /.exec(schema.description || "");
    if (first && /( \/ |→)/.test(schema.description)) return first[1];
    if (/Id$/.test(name)) return fakeId("x", name);
    if (/status/i.test(name)) return "available";
    return "string";
  }
  return null;
}

// ───────────── 校验 ─────────────
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: "openapi", components: api.components });
const validate = (schema, value) => {
  const wrapped = JSON.parse(JSON.stringify(schema).replaceAll('"#/components/', '"openapi#/components/'));
  const fn = ajv.compile(wrapped);
  return fn(value) ? null : ajv.errorsText(fn.errors);
};

// ───────────── 页面 ─────────────
const slug = (opId) => (([a, b]) => (a.toLowerCase() === b.toLowerCase() ? a : opId))(opId.split("_")).replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/_/g, "-").toLowerCase();
const json = (v) => "```json\n" + JSON.stringify(v, null, 2) + "\n```";
const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ").replace(/</g, "&lt;");
const typeName = (s) => {
  if (!s) return "";
  if (s.$ref) return `[${s.$ref.split("/").pop()}](#schema-${s.$ref.split("/").pop().toLowerCase()})`;
  const t = Array.isArray(s.type) ? s.type.filter((x) => x !== "null").join(" \\| ") : s.type;
  if (t === "array") return `${typeName(s.items)}[]`;
  if (s.enum) return `${t}（${s.enum.join(" / ")}）`;
  if (t === "object" && s.additionalProperties) return "object（键值）";
  return t ?? "any";
};
const constraints = (s) => {
  const c = [];
  if (s.minLength !== undefined && s.minLength > 1) c.push(`≥${s.minLength} 字`);
  if (s.maxLength !== undefined) c.push(`≤${s.maxLength} 字`);
  if (s.minimum !== undefined) c.push(`≥${s.minimum}`);
  if (s.maximum !== undefined) c.push(`≤${s.maximum}`);
  if (s.minItems !== undefined) c.push(`至少 ${s.minItems} 项`);
  if (s.maxItems !== undefined) c.push(`最多 ${s.maxItems} 项`);
  if (s.pattern && !/^\^[a-z]+_/.test(s.pattern)) c.push("格式 `" + s.pattern.replace(/^\^\(\?:/, "").replace(/\)\$$/, "") + "`");
  return c.join("，");
};

function schemaTables(rootSchema) {
  // 广度优先展开引用到的模型，每个模型一张表
  const seen = new Set(), queue = [], out = [];
  const enqueue = (s) => {
    if (!s) return;
    if (s.$ref) { const n = s.$ref.split("/").pop(); if (!seen.has(n) && n !== "Error") { seen.add(n); queue.push(n); } return; }
    if (s.items) enqueue(s.items);
    if (s.additionalProperties && typeof s.additionalProperties === "object") enqueue(s.additionalProperties);
    for (const v of Object.values(s.properties || {})) enqueue(v);
  };
  enqueue(rootSchema);
  while (queue.length) {
    const n = queue.shift(), s = schemas[n];
    const req = new Set(s.required || []);
    out.push(`#### ${n} {#schema-${n.toLowerCase()}}\n`);
    if (s.description) out.push(s.description + "\n");
    out.push("| 字段 | 类型 | 必填 | 说明 |\n|---|---|---|---|");
    for (const [k, v] of Object.entries(s.properties || {})) {
      const c = constraints(v);
      out.push(`| \`${k}\` | ${typeName(v)} | ${req.has(k) ? "是" : ""} | ${esc(v.description)}${c ? "（" + esc(c) + "）" : ""} |`);
      enqueue(v);
    }
    out.push("");
  }
  return out.join("\n");
}

const tagOrder = ["店铺", "会员", "资产", "储值", "商品", "订单", "陪玩", "事件", "工具"];
const ops = [];
for (const [path, item] of Object.entries(api.paths)) {
  for (const [method, op] of Object.entries(item)) ops.push({ path, method: method.toUpperCase(), op, slug: slug(op.operationId) });
}
const tagIndex = (t) => (tagOrder.indexOf(t) < 0 ? 99 : tagOrder.indexOf(t));
ops.sort((a, b) => tagIndex(a.op.tags[0]) - tagIndex(b.op.tags[0]) || a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

const apiDir = join(root, "shenyun/open/api");
rmSync(apiDir, { recursive: true, force: true });
mkdirSync(apiDir, { recursive: true });

for (const o of ops) {
  const { op, path, method } = o;
  const ov = overrides[op.operationId] || {};
  const params = op.parameters || [];
  const query = params.filter((p) => p.in === "query");
  const pathParams = params.filter((p) => p.in === "path");
  const bodySchema = op.requestBody?.content?.["application/json"]?.schema;
  // 二进制请求体（文件上传）：没有 JSON Schema，列出允许的 Content-Type
  const binaryTypes = op.requestBody && !bodySchema ? Object.keys(op.requestBody.content) : null;
  const respSchema = op.responses["200"]?.content?.["application/json"]?.schema;

  const reqExample = bodySchema ? ov.request ?? example(bodySchema) : undefined;
  const respExample = respSchema ? ov.response ?? example(respSchema) : undefined;
  if (bodySchema) { const e = validate(bodySchema, reqExample); if (e) problems.push(`${op.operationId} 请求示例不符合 Schema：${e}`); }
  if (respSchema) { const e = validate(respSchema, respExample); if (e) problems.push(`${op.operationId} 响应示例不符合 Schema：${e}`); }
  if (!op.summary) problems.push(`${op.operationId} 缺少 summary`);

  const pathExample = path.replace(/\{(\w+)\}/g, (_, n) => {
    const p = pathParams.find((x) => x.name === n);
    const prefix = /\^([a-z]+)_/.exec(p?.schema?.pattern || "")?.[1];
    return prefix ? fakeId(prefix, n) : "xxx";
  });
  const queryExample = ov.query ?? "";
  const sdkArgs = [`"${pathExample}${queryExample ? "?" + queryExample : ""}"`];
  if (reqExample !== undefined) sdkArgs.push(JSON.stringify(reqExample, null, 2).replace(/\n/g, "\n"));

  const lines = [];
  lines.push("---", `title: "${op.summary}"`, `description: "${method} ${path}，需要 ${op["x-scope"] ?? "任意有效凭证"}${op["x-idempotent-by"] ? "，" + op["x-idempotent-by"] + " 幂等" : ""}"`, "outline: [2, 3]", "---", "");
  lines.push(`# ${op.summary}`, "", `\`${method} ${path}\``, "");
  lines.push(`| 权限范围 | 幂等 | operationId |`, "|---|---|---|");
  lines.push(`| ${op["x-scope"] ? "`" + op["x-scope"] + "`" : "任意有效凭证"} | ${op["x-idempotent-by"] ? "`" + op["x-idempotent-by"] + "`" : method === "GET" ? "只读" : "本身幂等"} | \`${op.operationId}\` |`, "");
  lines.push(op.description.replace(/\*\*权限范围\*\*[^\n]*\n*/, ""), "");
  if (pathParams.length || query.length) {
    lines.push("## 参数", "", "| 名称 | 位置 | 类型 | 必填 | 说明 |", "|---|---|---|---|---|");
    for (const p of [...pathParams, ...query]) {
      const def = p.schema?.default !== undefined ? `（默认 \`${p.schema.default}\`）` : "";
      lines.push(`| \`${p.name}\` | ${p.in === "path" ? "路径" : "查询"} | ${typeName(p.schema)} | ${p.required ? "是" : ""} | ${esc(p.description)}${def} |`);
    }
    lines.push("");
  }
  if (bodySchema) {
    lines.push("## 请求体", "", schemaTables(bodySchema));
  }
  if (binaryTypes) {
    lines.push("## 请求体", "", `${op.requestBody.description}。\`Content-Type\` 取：${binaryTypes.map((t) => "`" + t + "`").join("、")}。`, "");
  }
  lines.push("## 示例", "", "::: code-group", "", "```js [Node SDK]");
  if (binaryTypes) {
    lines.push(`const res = await client.upload(readFileSync("idcard.jpg"), { contentType: "image/jpeg", filename: "idcard.jpg" });`, "```", "");
  } else {
    lines.push(`const res = await client.${method.toLowerCase() === "delete" ? "del" : method.toLowerCase()}(${sdkArgs.join(", ")});`, "```", "");
  }
  lines.push("```http [HTTP]");
  lines.push(`${method} /open/v1${pathExample}${queryExample ? "?" + queryExample : ""} HTTP/1.1`, "Host: api.sybb.pw",
    "Authorization: SY-HMAC-SHA256 Credential=ak_…, Timestamp=1796035200, Nonce=…, Signature=…");
  if (reqExample !== undefined) lines.push("Content-Type: application/json", "", JSON.stringify(reqExample, null, 2));
  if (binaryTypes) lines.push("Content-Type: image/jpeg", "", "<文件的原始字节>");
  lines.push("```", "", ":::", "");
  if (respExample !== undefined) lines.push("响应 `200`：", "", json(respExample), "");
  if (respSchema) lines.push("## 响应", "", schemaTables(respSchema) || `类型：${typeName(respSchema)}`, "");
  const errText = Object.fromEntries(errors.map((e) => [e.code, e]));
  const own = op["x-errors"] || [];
  lines.push("## 错误", "");
  if (own.length) {
    lines.push("| HTTP | 错误码 | 含义 |", "|---|---|---|");
    for (const c of own) lines.push(`| ${errText[c].status} | [\`${c}\`](../reference/errors#${c.toLowerCase().replace(/_/g, "-")}) | ${esc(errText[c].message)} |`);
    lines.push("");
  }
  lines.push("签名、权限、限流等通用错误见[错误处理](../guide/errors)。", "");
  writeFileSync(join(apiDir, o.slug + ".md"), lines.join("\n"));
}

// 接口目录页 + 侧边栏
const byTag = new Map();
for (const o of ops) { const t = o.op.tags[0]; if (!byTag.has(t)) byTag.set(t, []); byTag.get(t).push(o); }
const index = ["---", "title: 接口参考", "description: 全部开放接口，按领域分组", "---", "", "# 接口参考", "",
  `接口地址 \`${api.servers[0].url}\`，所有接口都要[签名](../guide/signature)。机器可读版本：[openapi.json](/shenyun/open/openapi.json) · [openapi.yaml](/shenyun/open/openapi.yaml)。`, ""];
for (const [tag, list] of byTag) {
  index.push(`## ${tag}`, "", "| 接口 | 说明 | 权限范围 |", "|---|---|---|");
  for (const o of list) index.push(`| [\`${o.method} ${o.path}\`](./${o.slug}) | ${o.op.summary} | ${o.op["x-scope"] ? "`" + o.op["x-scope"] + "`" : "—"} |`);
  index.push("");
}
writeFileSync(join(apiDir, "index.md"), index.join("\n"));
mkdirSync(join(root, "shenyun/open/.generated"), { recursive: true });
writeFileSync(join(root, "shenyun/open/.generated/api-sidebar.json"), JSON.stringify([...byTag].map(([tag, list]) => ({
  text: tag, collapsed: true, items: list.map((o) => ({ text: o.op.summary, link: `/shenyun/open/api/${o.slug}` })),
})), null, 2));
writeFileSync(join(root, "shenyun/open/.generated/api-list.json"), JSON.stringify(ops.map((o) => ({
  slug: o.slug, method: o.method, path: o.path, summary: o.op.summary, scope: o.op["x-scope"] ?? null, idempotentBy: o.op["x-idempotent-by"] ?? null,
})), null, 2));

// 错误码（reference/ 下全是生成文件、被 gitignore，新克隆的仓库里没有这个目录）
mkdirSync(join(root, "shenyun/open/reference"), { recursive: true });
const retryText = { true: "是（同一业务单号）", false: "否" };
const errMd = ["---", "title: 错误码", "description: 全部错误码、HTTP 状态和是否可重试（由代码生成）", "---", "", "# 错误码", "",
  "错误响应统一为 `{\"error\": {\"code\", \"message\", \"requestId\", \"details\"}}`，响应头也带 `X-Sy-Error-Code`。程序按 `code` 判断，`message` 给人看。重试规则见[错误处理](../guide/errors)。", "",
  "| HTTP | code | 含义 | 可重试 |", "|---|---|---|---|"];
for (const e of errors) errMd.push(`| ${e.status} | <a id="${e.code.toLowerCase().replace(/_/g, "-")}"></a>\`${e.code}\` | ${esc(e.message)} | ${retryText[e.retryable]} |`);
writeFileSync(join(root, "shenyun/open/reference/errors.md"), errMd.join("\n") + "\n");

// 权限范围
const scMd = ["---", "title: 权限范围", "description: 每个权限范围能调哪些接口（由代码生成）", "---", "", "# 权限范围", "",
  "店铺在后台创建应用时勾选权限范围，一个接口只对应一个权限范围。新建应用默认勾选全部只读范围；标 ⚠ 的是敏感范围，店铺会看到额外提示。", ""];
for (const s of scopes) {
  scMd.push(`## \`${s.code}\`${s.sensitive ? " ⚠" : ""} {#${s.code.replace(":", "-")}}`, "", `${s.group} · ${s.description}${s.defaultChecked ? "（默认勾选）" : ""}`, "");
  if (s.endpoints.length) { for (const e of s.endpoints) scMd.push(`- \`${e.split(" · ")[0]}\` ${e.split(" · ")[1]}`); scMd.push(""); }
  else scMd.push("只影响返回字段，没有单独的接口。", "");
}
writeFileSync(join(root, "shenyun/open/reference/scopes.md"), scMd.join("\n"));

// 事件
const evMd = ["---", "title: 事件类型", "description: 全部事件类型和 data 字段（由代码生成）", "---", "", "# 事件类型", "",
  "所有事件共用同一个信封（[events.schema.json](/shenyun/open/events.schema.json)），`data` 按类型不同。接收方式见 [Webhook](../guide/webhooks)；拉取见 [`GET /events`](../api/events-list)。", "",
  json({ id: fakeId("evt", "e"), type: "order.completed", apiVersion: "v1", occurredAt: "2026-11-30T20:15:00+08:00",
    source: { kind: "system" }, data: { orderId: fakeId("ord", "o"), memberId: fakeId("mb", "m"), status: "completed", outOrderNo: "TB-20261130-0001" } }), "",
  "- `source.kind`：`open_app` 本应用或其他开放应用调用 / `admin` 店铺后台 / `app` 会员在 App 操作 / `system` 系统自动；",
  "- 同一事件重试时 `id` 不变，按 `id` 去重；不保证顺序，以资源当前状态为准（需要时回查详情接口）。", "",
  "| 类型 | 何时发生 | data 字段 |", "|---|---|---|"];
for (const e of events) evMd.push(`| \`${e.type}\` | ${esc(e.description)} | ${e.data.map((d) => "`" + d + "`").join("、")} |`);
writeFileSync(join(root, "shenyun/open/reference/events.md"), evMd.join("\n") + "\n");

// openapi.yaml
writeFileSync(join(pub, "openapi.yaml"), YAML.stringify(api, { aliasDuplicateObjects: false, lineWidth: 0 }));

// ai/tools.json：只读会员工具（吉祥物直接加载）。memberId 不是工具参数——由你的后端从登录会话里取出后注入。
const pick = (opId) => ops.find((o) => o.op.operationId === opId);
const toolDefs = [
  ["get_member_summary", "Assets_summary", "查询当前用户在店里的资产摘要：可用储值、冻结储值、可用优惠券数量和即将过期的券、待核销背包物品、会员等级和距下一级的成长值。用户问“我还有多少钱 / 有什么券 / 什么等级”时优先用它。"],
  ["get_wallet", "Assets_wallet", "查询当前用户的储值余额（单位：分）。"],
  ["list_wallet_transactions", "Assets_walletTransactions", "查询当前用户最近的储值流水（充值、消费、退款、赠送）。"],
  ["list_coupons", "Assets_coupons", "查询当前用户的优惠券。"],
  ["list_backpack_items", "Assets_backpackItems", "查询当前用户背包里的物品（线下核销的权益）。"],
  ["get_membership", "Assets_membership", "查询当前用户的会员等级、付费会员和成长值。"],
];
const tools = [];
for (const [name, opId, desc] of toolDefs) {
  const o = pick(opId);
  if (!o) { problems.push(`ai/tools.json 引用的接口 ${opId} 不存在`); continue; }
  const props = {}, required = [];
  for (const p of (o.op.parameters || []).filter((p) => p.in === "query" && p.name !== "cursor")) {
    props[p.name] = { ...p.schema, description: p.description };
    if (p.required) required.push(p.name);
  }
  tools.push({ name, description: desc, input_schema: { type: "object", properties: props, required },
    "x-sy-endpoint": { method: o.method, path: o.path, injectFromSession: ["memberId"] } });
}
mkdirSync(join(pub, "ai"), { recursive: true });
writeFileSync(join(pub, "ai/tools.json"), JSON.stringify({
  description: "神运开放平台只读会员工具（function calling / tool use 定义）。memberId 不在参数里：你的后端从自己的登录会话取出会员 ID 后拼进 x-sy-endpoint.path 再调用，绝不能让模型填写。",
  docs: "https://docs.byteforge.cn/shenyun/open/recipes/mascot-assets", tools,
}, null, 2) + "\n");

// 签名页引用的测试向量（与 public/shenyun/open/signature-test-vectors.json 同源）
const vectors = read("signature-test-vectors.json");
const v1 = vectors.signing[0];
writeFileSync(join(root, "shenyun/open/.generated/vector-1.md"), [
  "```text", v1.stringToSign, "```", "", "期望的签名：", "", "```text", v1.signature, "```", "",
  "完整的 Authorization 头（AccessKey ID 为 `" + vectors.accessKeyId + "`）：", "", "```text", v1.authorization, "```", "",
].join("\n"));

// 手写页里引用的接口链接必须存在
const slugs = new Set(ops.map((o) => o.slug));
import("node:fs").then(({ readdirSync }) => {
  for (const dir of ["guide", "recipes"]) {
    for (const f of readdirSync(join(root, "shenyun", "open", dir))) {
      const text = readFileSync(join(root, "shenyun", "open", dir, f), "utf8");
      for (const m of text.matchAll(/\]\(\.\.\/api\/([a-z0-9-]+)\)/g)) if (!slugs.has(m[1])) problems.push(`shenyun/open/${dir}/${f} 链接了不存在的接口页 api/${m[1]}`);
    }
  }
  if (problems.length) {
    console.error("✗ " + problems.join("\n✗ "));
    if (check) process.exit(1);
  }
  console.log(`✓ ${ops.length} 个接口页、${errors.length} 个错误码、${events.length} 种事件、${scopes.length} 个权限范围、${tools.length} 个 AI 工具`);
});
