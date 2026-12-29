// Node 18+。将官方 shenyun-open.mjs 与本文件放在同一目录。默认仅运行离线自测。
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync, unlinkSync } from "node:fs";
import { SyOpenClient, verifyWebhook, webhookSignature, sha256Hex } from "./shenyun-open.mjs";

const types = new Set(["recharge.succeeded", "recharge.refunded"]);

// 查单、通知和补偿共用。每笔单覆盖写一条净本金，老快照不能覆盖新退款。
function settle(local, remote) {
  for (const key of ["paymentId", "outBizNo", "memberId", "amountCents"]) {
    assert.equal(remote[key], local[key], key + " 不匹配");
  }
  if (!["succeeded", "partially_refunded", "refunded"].includes(remote.status)) return local;
  assert.ok(remote.rechargeId && remote.creditedAt);
  assert.ok(Number.isSafeInteger(remote.refundedCents) && remote.refundedCents >= 0 && remote.refundedCents <= local.amountCents);
  const ids = new Set();
  let total = 0;
  for (const item of remote.refunds) {
    assert.ok(item.refundId && !ids.has(item.refundId));
    ids.add(item.refundId);
    assert.ok(Number.isSafeInteger(item.refundAmountCents) && item.refundAmountCents > 0);
    total += item.refundAmountCents;
  }
  assert.equal(total, remote.refundedCents);
  if (total < local.refundedCents) return local;
  return { ...local, rechargeId: remote.rechargeId, creditedAt: remote.creditedAt,
    refunds: remote.refunds, refundedCents: total, netCents: local.amountCents - total };
}

function receive(raw, headers, key) {
  const event = verifyWebhook(raw, headers, key);
  if (!types.has(event.type) || !event.data?.paymentId) return null;
  assert.ok(event.id && event.data.outBizNo);
  return event;
}

function demo() {
  const key = randomBytes(32).toString("hex");
  const ts = String(Math.floor(Date.now() / 1000));
  const local = { paymentId: "pmt_demo", outBizNo: "RANK-1", memberId: "mb_demo", amountCents: 10000 };
  const paid = { ...local, status: "succeeded", creditedAt: new Date().toISOString(), rechargeId: "rc_demo", refundedCents: 0, refunds: [] };
  const partial = { ...paid, status: "partially_refunded", refundedCents: 2000, refunds: [{ refundId: "rf_1", refundAmountCents: 2000 }] };
  const raw = JSON.stringify({ id: "evt_demo", type: "recharge.refunded", data: partial });
  const headers = { "x-sy-signature": webhookSignature(key, ts, raw), "x-sy-timestamp": ts };
  assert.throws(() => receive(raw + " ", headers, key));
  assert.equal(receive(raw, headers, key).data.paymentId, local.paymentId);
  const result = settle(settle(settle(local, partial), partial), paid);
  assert.equal(result.netCents, 8000);
  assert.throws(() => settle(local, { ...paid, memberId: "mb_other" }));
  assert.throws(() => settle(local, { ...paid, amountCents: 1 }));
  const full = { ...partial, status: "refunded", refundedCents: 10000,
    refunds: [...partial.refunds, { refundId: "rf_2", refundAmountCents: 8000 }] };
  assert.equal(settle(result, full).netCents, 0);
  console.log("离线自测通过。验签、归属、重复和乱序通知后为 8000 分，全退补查后为 0 分。");
}

// 单机、单进程联调。正式系统使用数据库唯一键、行锁和持久化队列。
function save(file, value) {
  writeFileSync(file + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}
const load = file => JSON.parse(readFileSync(file, "utf8"));
const [mode = "demo", outBizNo, memberId, cents, returnUrl] = process.argv.slice(2);
if (mode === "demo") {
  demo();
} else {
  const { SY_AK: accessKeyId, SY_SECRET: secret, SY_WHSEC: whsec } = process.env;
  const client = new SyOpenClient({ accessKeyId, secret });
  const dir = "./cashier-data-" + sha256Hex(accessKeyId).slice(0, 16) + "/";
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const orderFile = ref => dir + "order-" + sha256Hex(ref) + ".json";
  async function reconcile(ref, id) {
    const file = orderFile(ref);
    const local = load(file);
    if (id) assert.equal(id, local.paymentId);
    const remote = await client.get("/payment-orders", { outBizNo: ref });
    save(file, settle(local, remote));
    console.log(ref, remote.status, "已确认净本金（分）", load(file).netCents ?? 0);
  }
  if (mode === "create") {
    assert.ok(outBizNo && memberId && Number.isSafeInteger(Number(cents)) && Number(cents) > 0);
    const request = { outBizNo, memberId, amountCents: Number(cents), returnUrl };
    const order = await client.post("/payment-orders", request);
    const file = orderFile(outBizNo);
    try {
      writeFileSync(file, JSON.stringify({ ...request, paymentId: order.paymentId }), { flag: "wx", mode: 0o600 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      assert.equal(load(file).paymentId, order.paymentId);
    }
    // 只在本机终端展示临时链接，勿将输出采集到日志。
    console.log(order.paymentId, order.status, order.cashierUrl ?? "");
  } else if (mode === "query") {
    await reconcile(outBizNo);
  } else if (mode === "listen") {
    assert.ok(whsec, "缺少 SY_WHSEC");
    let processing = false;
    async function drain() {
      if (processing) return;
      processing = true;
      try {
        for (const name of readdirSync(dir).filter(n => n.startsWith("event-") && n.endsWith(".json"))) {
          const file = dir + name;
          try {
            const { data } = load(file);
            await reconcile(data.outBizNo, data.paymentId);
            unlinkSync(file);
          } catch (e) { console.warn("保留事件，稍后重试", name, e.code); }
        }
      } finally { processing = false; }
    }
    setInterval(drain, 5000);
    createServer(async (req, res) => {
      if (req.method !== "POST" || req.url !== "/webhook") return res.writeHead(404).end();
      try {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 65536) return res.writeHead(413).end();
          chunks.push(chunk);
        }
        const event = receive(Buffer.concat(chunks), req.headers, whsec);
        if (event) save(dir + "event-" + sha256Hex(event.id) + ".json", event);
        res.writeHead(204).end();
      } catch (e) {
        res.writeHead(e.code ? 503 : 401).end();
      }
    }).listen(8787, "127.0.0.1", () => console.log("监听 127.0.0.1:8787/webhook"));
  } else throw new Error("用法见接入教程。支持 demo、create、query、listen");
}
