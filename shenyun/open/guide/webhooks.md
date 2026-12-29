---
title: Webhook
description: 登记通知地址、事件格式、验签、重试与去重
llms: 指南
---

# Webhook

店里发生的变化（订单状态、储值变动、陪玩申请推进……）会实时 POST 到你登记的地址。所有事件类型见[事件类型](../reference/events)。

[统一收银台](../recipes/cashier)请订阅 `recharge.succeeded` 和 `recharge.refunded`。收银台事件仅发给建单应用，补拉同样受限。原有开放储值接口退款也会使用后一个事件名，请先检查 `data.paymentId`，再按本地订单查单核对。 内部充值、旧开放充值页付款及其退款不触发收银台通知，也不通过 `member.wallet_changed` 或 `recharge.refunded` 广播。

## 登记地址

应用服务端用 `webhooks:manage` 权限调用 [`POST /webhooks`](../api/webhooks-create) 登记地址。店长在后台「开放平台 → 通知与投递」查看地址、启停或重放。

```js
const wh = await client.post("/webhooks", {
  url: "https://example.com/sy-webhook",
  eventTypes: ["order.completed", "order.refunded", "member.wallet_changed"],   // ["*"] 或不传 = 全部
});
saveSecret(wh.secret);   // whsec_…，只返回这一次
```

- 必须是 `https`（测试凭证可以用 `http`），端口只能 443 / 80 / 8443，不能指向内网地址。
- 一个应用最多 5 个地址；新增或修改地址时店长会收到提醒。
- 登记后调 [`POST /webhooks/{id}/test`](../api/webhooks-test) 发一条 `ping` 事件，确认验签代码正确。

## 请求格式

```http
POST /sy-webhook HTTP/1.1
Content-Type: application/json
User-Agent: Shenyun-Webhook/1.0
X-Sy-Event-Id: evt_1Hk…
X-Sy-Event-Type: order.completed
X-Sy-Timestamp: 1796035500
X-Sy-Signature: v1=5d1c…
X-Sy-Delivery-Attempt: 1

{"id":"evt_1Hk…","type":"order.completed","apiVersion":"v1","occurredAt":"2026-11-30T20:15:00+08:00","source":{"kind":"system"},"data":{"orderId":"ord_1…","memberId":"mb_1…","status":"completed","outOrderNo":"TB-20261130-0001"}}
```

事件信封的 JSON Schema：[events.schema.json](/shenyun/open/events.schema.json)。`source.kind` 说明是谁触发的：`open_app`（某个开放平台应用，带 `appId`）/ `admin`（店铺后台）/ `app`（会员在 App 里）/ `system`。

## 验签

```text
X-Sy-Signature = "v1=" + lowercase_hex( HMAC-SHA256( key = whsec 的 UTF-8 字节, data = X-Sy-Timestamp + "." + 原始请求体 ) )
```

- 用**原始请求体字节**验签，不要先解析成 JSON 再序列化。
- 轮换密钥后 24 小时内头里有两个签名，逗号分隔（`v1=新,v1=旧`），**任意一个对上即可**。
- 拒绝 `X-Sy-Timestamp` 与当前时间相差超过 300 秒的请求（防重放）。

::: code-group

```js [Node.js（Express）]
import { createHmac, timingSafeEqual } from "node:crypto";

app.post("/sy-webhook", express.raw({ type: "application/json" }), async (req, res) => {
  const ts = req.get("X-Sy-Timestamp");
  const expected = "v1=" + createHmac("sha256", process.env.SY_WHSEC).update(`${ts}.`).update(req.body).digest("hex");
  const ok = (req.get("X-Sy-Signature") ?? "").split(",")
    .some((s) => s.length === expected.length && timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
  if (!ok || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return res.sendStatus(401);

  const event = JSON.parse(req.body);
  await queue.push(event);             // 持久化入队，消费者按 event.id 去重
  res.sendStatus(200);                 // 入队成功再确认
});
```

```java [Java]
boolean verify(String whsec, String timestamp, byte[] rawBody, String signatureHeader) throws Exception {
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(whsec.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
    mac.update((timestamp + ".").getBytes(StandardCharsets.UTF_8));
    byte[] expected = ("v1=" + HexFormat.of().formatHex(mac.doFinal(rawBody))).getBytes(StandardCharsets.UTF_8);
    boolean match = false;
    for (String s : signatureHeader == null ? new String[0] : signatureHeader.split(",")) {
        match |= MessageDigest.isEqual(expected, s.trim().getBytes(StandardCharsets.UTF_8));
    }
    return match && Math.abs(System.currentTimeMillis() / 1000 - Long.parseLong(timestamp)) <= 300;
}
```

```python [Python]
import hmac, hashlib, time

def verify(whsec: str, timestamp: str, raw_body: bytes, signature_header: str) -> bool:
    expected = "v1=" + hmac.new(whsec.encode(), timestamp.encode() + b"." + raw_body, hashlib.sha256).hexdigest()
    ok = any(hmac.compare_digest(expected, s.strip()) for s in (signature_header or "").split(","))
    return ok and abs(time.time() - int(timestamp)) <= 300
```

:::

验签测试向量见 [signature-test-vectors.json](/shenyun/open/signature-test-vectors.json) 的 `webhook` 部分。

## 响应与重试

- **5 秒内返回任意 2xx** 视为成功；响应体会被忽略。耗时的处理请放到队列里异步做。
- **收银台支付单**的到账和退款事件（含 `data.paymentId`）按每个订阅地址最多自动投递 3 次。首次投递在钱包入账或退款提交并生成事件后异步发出。非 2xx、超时或连接失败时，第一次失败后等 10 秒，第二次失败后再等 30 秒，成功即停。到期任务每 5 秒扫描，繁忙或熔断时会推迟。第三次仍失败则标为 `DEAD`，用[查单](../recipes/cashier)补偿或请店长手动重放。
- **其他事件**失败（非 2xx、超时、连接失败）按 10 秒、30 秒、2 分、10 分、30 分、1 小时、3 小时、6 小时、12 小时、24 小时重试，约 2 天后放弃，店长可以在后台「投递记录」里手动重发。
- 一个地址连续失败 20 次会暂停 5 分钟只发探测；**连续 3 天全部失败自动停用**（`status: auto_disabled`）并提醒店长，修好后 `PATCH /webhooks/{id}` 传 `enabled: true` 重新启用。
- 同一个事件重试时 `id` 不变——**按 `id` 去重**。
- **不保证顺序**：可能先收到 `order.completed` 再收到 `order.dispatched`。需要准确状态时以事件里的 `status` 加 `occurredAt` 判断，或回查详情接口。

## 拉取（备用）

没有公网地址，或者想补齐漏掉的事件：[`GET /events`](../api/events-list) 返回本应用可见的本店最近 7 天事件，载荷与推送的完全相同。

```js
let after = loadCheckpoint();
for (;;) {
  const page = await client.get("/events", { after, limit: 100 });
  for (const e of page.items) { handle(e); after = e.id; }
  saveCheckpoint(after);
  if (!page.nextCursor) break;
}
```
