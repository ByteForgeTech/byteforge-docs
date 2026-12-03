import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { authorization, canonicalQuery, stringToSign, sha256Hex, webhookSignature, verifyWebhook, SyOpenClient, SyOpenError, buildQuery } from "../src/index.js";

// 与服务端单测、文档签名页共用同一份向量
const V = JSON.parse(readFileSync(new URL("../../../../public/shenyun/open/signature-test-vectors.json", import.meta.url), "utf8"));

test("签名测试向量", () => {
  for (const c of V.signing) {
    assert.equal(canonicalQuery(c.query), c.canonicalQuery, c.name);
    assert.equal(sha256Hex(c.body), c.bodySha256, c.name);
    const req = { method: c.method, path: c.path, query: c.query ?? "", contentType: c.contentType ?? "", operator: c.operator ?? "", body: c.body, timestamp: c.timestamp, nonce: c.nonce };
    assert.equal(stringToSign(req), c.stringToSign, c.name);
    assert.equal(authorization({ accessKeyId: V.accessKeyId, secret: V.secret, ...req }), c.authorization, c.name);
  }
});

test("规范化查询串向量", () => {
  for (const c of V.canonicalQuery) assert.equal(canonicalQuery(c.raw), c.canonical, c.raw);
  for (const raw of V.canonicalQueryInvalid) assert.throws(() => canonicalQuery(raw), raw);
});

test("Webhook 验签向量", () => {
  for (const c of V.webhook) {
    assert.equal(webhookSignature(c.secret, c.timestamp, c.body), c.signature);
    const event = verifyWebhook(c.body, { "x-sy-timestamp": c.timestamp, "x-sy-signature": "v1=bad," + c.signature }, c.secret, { now: Number(c.timestamp) * 1000 });
    assert.equal(event.type, "order.completed");
    assert.throws(() => verifyWebhook(c.body + " ", { "x-sy-timestamp": c.timestamp, "x-sy-signature": c.signature }, c.secret, { now: Number(c.timestamp) * 1000 }));
    assert.throws(() => verifyWebhook(c.body, { "x-sy-timestamp": c.timestamp, "x-sy-signature": c.signature }, c.secret, { now: (Number(c.timestamp) + 301) * 1000 }));
  }
});

test("查询参数对象：时间里的 + 编码为 %2B", () => {
  assert.equal(buildQuery({ updatedAfter: "2026-11-30T20:00:00+08:00", memberId: null, limit: 20 }), "updatedAfter=2026-11-30T20%3A00%3A00%2B08%3A00&limit=20");
});

function fakeFetch(responses) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json", ...(r.headers || {}) } });
  };
  return { f, calls };
}

test("客户端：签名头、请求体只序列化一次、重试时重新签名且请求体不变", async () => {
  const { f, calls } = fakeFetch([
    new Error("ECONNRESET"),
    { status: 503, body: { error: { code: "TEMPORARILY_UNAVAILABLE", message: "x", requestId: "r1" } }, headers: { "retry-after": "0" } },
    { status: 200, body: { ok: true }, headers: { "x-sy-replayed": "true", "x-request-id": "r3" } },
  ]);
  const client = new SyOpenClient({ accessKeyId: V.accessKeyId, secret: V.secret, fetch: f, maxRetries: 3 });
  const res = await client.post("/members/mb_1/coupons", { outBizNo: "A", count: 1 }, { operator: "小美" });
  assert.deepEqual(res, { ok: true });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, "https://api.sybb.pw/open/v1/members/mb_1/coupons");
  const bodies = new Set(calls.map((c) => c.init.body));
  assert.equal(bodies.size, 1);
  const nonces = new Set(calls.map((c) => /Nonce=([^,]+)/.exec(c.init.headers.Authorization)[1]));
  assert.equal(nonces.size, 3, "每次重试都重新签名");
  assert.equal(calls[0].init.headers["X-Sy-Operator"], "%E5%B0%8F%E7%BE%8E");
  assert.equal(client.lastResponse.replayed, true);
});

test("客户端：业务错误不重试，抛 SyOpenError", async () => {
  const { f, calls } = fakeFetch([{ status: 409, body: { error: { code: "INSUFFICIENT_BALANCE", message: "储值余额不足", requestId: "r", details: { availableCents: 3 } } } }]);
  const client = new SyOpenClient({ accessKeyId: V.accessKeyId, secret: V.secret, fetch: f });
  await assert.rejects(client.post("/orders", { outOrderNo: "1" }), (e) => e instanceof SyOpenError && e.code === "INSUFFICIENT_BALANCE" && e.details.availableCents === 3);
  assert.equal(calls.length, 1);
});

test("上传：原始字节原样签名、原样发送", async () => {
  const { f, calls } = fakeFetch([{ status: 200, body: { fileId: "file_1x" } }]);
  const client = new SyOpenClient({ accessKeyId: V.accessKeyId, secret: V.secret, fetch: f });
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]);
  const r = await client.upload(png, { contentType: "image/png", filename: "身份证.png" });
  assert.equal(r.fileId, "file_1x");
  const init = calls[0].init;
  assert.equal(calls[0].url, "https://api.sybb.pw/open/v1/files?filename=%E8%BA%AB%E4%BB%BD%E8%AF%81.png");
  assert.equal(init.headers["Content-Type"], "image/png");
  assert.ok(Buffer.from(init.body).equals(png), "请求体不被转成字符串");
  const m = /Timestamp=(\d+), Nonce=([^,]+), Signature=([0-9a-f]+)/.exec(init.headers.Authorization);
  const expected = authorization({ accessKeyId: V.accessKeyId, secret: V.secret, method: "POST", path: "/open/v1/files",
    query: "filename=%E8%BA%AB%E4%BB%BD%E8%AF%81.png", contentType: "image/png", body: png, timestamp: Number(m[1]), nonce: m[2] });
  assert.ok(expected.endsWith(m[3]), "签名按原始字节计算");
});

test("客户端：GET 查询串参与签名", async () => {
  const { f, calls } = fakeFetch([{ status: 200, body: { items: [] } }]);
  const client = new SyOpenClient({ accessKeyId: V.accessKeyId, secret: V.secret, fetch: f });
  await client.get("/orders", { updatedAfter: "2026-11-30T20:00:00+08:00" });
  assert.equal(calls[0].url, "https://api.sybb.pw/open/v1/orders?updatedAfter=2026-11-30T20%3A00%3A00%2B08%3A00");
  assert.equal(calls[0].init.headers["Content-Type"], undefined);
});
