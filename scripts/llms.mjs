// 构建后处理（§13.1 / §13.3）：
//   - 每个页面输出同名 .md（去掉 frontmatter，<!--@include--> 展开）：/shenyun/open/guide/signature → /shenyun/open/guide/signature.md
//   - /shenyun/open/llms.txt：索引（llms.txt 规范），/shenyun/open/llms-full.txt：全部页面拼成一个 Markdown
//   - /llms.txt：站点总目录，只列各套文档自己的 llms.txt
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, ".vitepress/dist");
const SITE = "https://docs.byteforge.cn";

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f.startsWith(".") && f !== ".generated") return [];
    return statSync(p).isDirectory() ? (f === ".generated" ? [] : walk(p)) : f.endsWith(".md") ? [p] : [];
  });
}

function parse(file) {
  let text = readFileSync(file, "utf8");
  const meta = {};
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (fm) {
    for (const line of fm[1].split("\n")) {
      const m = /^(\w+):\s*(.*)$/.exec(line);
      if (m) meta[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
    text = text.slice(fm[0].length);
  }
  text = text.replace(/<!--@include: (.+?)-->/g, (_, inc) => readFileSync(join(dirname(file), inc), "utf8"));
  // 站内相对链接改成绝对 .md 地址，AI 可以直接跟过去
  const rel = relative(root, file).replace(/\\/g, "/");
  const base = "/" + rel.replace(/index\.md$/, "").replace(/\.md$/, "");
  text = text.replace(/\]\((\.{1,2}\/[^)#\s]*|\/shenyun\/[^)#\s]*)(#[^)\s]*)?\)/g, (all, href, hash = "") => {
    if (/\.(json|txt|yaml|mjs)$/.test(href)) return `](${SITE}${href.startsWith("/") ? href : new URL(href, SITE + base).pathname}${hash})`;
    const abs = href.startsWith("/") ? href : new URL(href, SITE + (base.endsWith("/") ? base : base + "/../x")).pathname;
    const clean = abs.endsWith("/") ? abs + "index" : abs;
    return `](${SITE}${clean}.md${hash})`;
  });
  return { meta, text: text.trim() + "\n", url: base.endsWith("/") ? base + "index" : base };
}

const docs = walk(join(root, "shenyun", "open")).map((f) => ({ file: f, ...parse(f) }));
// 产品目录页也出 .md（不进开放平台的 llms 文件）
const extra = [join(root, "shenyun", "index.md")].map((f) => ({ file: f, ...parse(f) }));
for (const d of [...docs, ...extra]) {
  const out = join(dist, d.url + ".md");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, d.text);
}

const ORDER = ["概览", "指南", "场景", "接口", "参考", "可选"];
const section = (d) => d.meta.llms || (d.url.startsWith("/shenyun/open/api/") ? "接口" : d.url.startsWith("/shenyun/open/reference/") ? "参考" : "可选");
const guideOrder = ["quickstart", "concepts", "signature", "idempotency", "errors", "pagination", "rate-limits", "webhooks", "test-store", "security"];
const rank = (d) => { const i = guideOrder.indexOf(d.url.split("/").pop()); return i < 0 ? 99 : i; };
const sorted = [...docs].sort((a, b) => ORDER.indexOf(section(a)) - ORDER.indexOf(section(b)) || rank(a) - rank(b) || a.url.localeCompare(b.url));

const intro = [
  "# 神运开放平台", "",
  "> 让店铺自己的系统读写神运数据：会员与资产查询、发券 / 背包 / 赠送储值、储值充值与退款、下单派单与退款、陪玩入驻与证书、事件通知。服务器对服务器调用，HMAC-SHA256 签名，接口地址 https://api.sybb.pw/open/v1 。", "",
  "写代码前先读「签名」和「幂等与重试」两页。所有写接口都要带业务单号，失败用同一个单号重试。金额单位是分。不要把 memberId 交给模型生成。", "",
];
const llms = [...intro];
for (const sec of ORDER) {
  const list = sorted.filter((d) => section(d) === sec && d.url !== "/shenyun/open/index");
  if (!list.length && sec !== "可选") continue;
  llms.push(`## ${sec}`, "");
  for (const d of list) llms.push(`- [${d.meta.title || d.url}](${SITE}${d.url}.md): ${d.meta.description || ""}`);
  if (sec === "可选") {
    llms.push(`- [OpenAPI 3.1](${SITE}/shenyun/open/openapi.json): 全部接口的机器可读定义`,
      `- [事件 JSON Schema](${SITE}/shenyun/open/events.schema.json): Webhook 事件信封`,
      `- [签名测试向量](${SITE}/shenyun/open/signature-test-vectors.json): 固定输入 → 待签字符串 → 签名`,
      `- [AI 工具定义](${SITE}/shenyun/open/ai/tools.json): 只读会员工具（function calling）`);
  }
  llms.push("");
}
writeFileSync(join(dist, "shenyun/open/llms.txt"), llms.join("\n"));

const full = [...intro, `本文件是 ${SITE}/shenyun/open/ 全部 ${sorted.length} 页文档的合集，生成于 ${new Date().toISOString().slice(0, 10)}。`, ""];
for (const d of sorted) full.push("---", "", `<!-- 来源：${SITE}${d.url}.md -->`, "", d.text);
writeFileSync(join(dist, "shenyun/open/llms-full.txt"), full.join("\n"));

writeFileSync(join(dist, "llms.txt"), [
  "# ByteForge 文档", "",
  "> ByteForge 的对外文档站，按产品分目录。每套文档有自己独立的 llms.txt 和 llms-full.txt，按需要只读其中一套。", "",
  "## 神运（陪玩店 SaaS）", "",
  `- [神运开放平台](${SITE}/shenyun/open/llms.txt): 给开发者 / AI 的接口文档——会员与资产、发券、充值、下单、陪玩入驻、Webhook。全量：${SITE}/shenyun/open/llms-full.txt`, "",
].join("\n"));

const size = (f) => (statSync(join(dist, f)).size / 1024).toFixed(0) + " KB";
console.log(`✓ ${docs.length} 个 .md、shenyun/open/llms.txt ${size("shenyun/open/llms.txt")}、shenyun/open/llms-full.txt ${size("shenyun/open/llms-full.txt")}`);
