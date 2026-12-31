---
title: 统一收银台 · 给指定会员充值
description: 指定到账会员、设置业务标题和返利、跳转 H5 付款、接收通知、原路退款和对账
llms: 场景
---

# 给指定会员充值

**本金进入建单时 `memberId` 指定的会员钱包。** 以粉丝应援为例，粉丝为小北应援 100 积分，同时给自己的钱包充值 100 元。应用服务端从登录会话取粉丝的会员 ID，另存选手与活动的关联。粉丝在收银台核对店铺、到账账号和金额后付款。神运负责入账，应用根据查单结果给小北计分。

::: warning 只入账一次
走收银台后，神运负责收款和入账。不要再调用 `POST /members/{memberId}/recharges`。那个接口用于你已经在外部收款的场景。也不要根据浏览器返回、支付弹窗、钱包当前余额或 `member.wallet_changed` 加分。
:::

## 1. 开通权限与地址

店长在「开放平台 → 应用」为你的应用勾选 `payments:create` 和 `payments:read`，设置服务端出口 IP 白名单、单笔和每日充值上限。要从应用发起原路退款，需另勾选 `payments:refund`，此权限默认关闭。查退款进度沿用 `payments:read`。仅使用收银台无需 `finance:write`。登记通知地址需要 `webhooks:manage`，补拉事件需要 `events:read`。用 [GET /me](../api/me) 核对环境和权限。AK 和 Secret 只放服务端，按[签名规范](../guide/signature)调用。

| 地址 | 谁设置 | 用途 |
| --- | --- | --- |
| 神运收银台 | 神运根据店铺返回 `cashierUrl` | 付款页面使用店铺的 HTTPS 域名。微信授权、支付目录、支付域名和渠道通知由店铺与神运核对。第三方页面只做跳转 |
| 应用返回页 | 店长在应用设置的「收银台返回页」登记 | 每行一个完整 HTTPS 地址，最多 10 个。区分大小写和末尾斜杠，不能带参数、片段、用户信息或端口。可不填 |
| 服务端通知 | 应用服务端调用 [POST /webhooks](../api/webhooks-create) | 保存通知地址的独立密钥，按 [Webhook 指南](../guide/webhooks)发送 `ping` 测试验签。店长可在「通知与投递」查看和重放 |

```js
import { SyOpenClient } from "./shenyun-open.mjs";
const client = new SyOpenClient({ accessKeyId: process.env.SY_AK, secret: process.env.SY_SECRET });
const hook = await client.post("/webhooks", {
  url: "https://rank.example.com/webhook",
  eventTypes: ["recharge.succeeded", "recharge.refunded"]
});
// 在密钥管理系统保存仅返回一次的 hook.secret，接收端用它作为 SY_WHSEC。
```

## 2. 先保存支持记录，再建单

在服务端把活动、支持者和选手映射到唯一的 `outBizNo`、到账会员 `memberId` 与整数分。到账会员必须是本店可用的消费者或陪玩会员。传 `mb_…`，不能传陪玩 ID、内部数字 ID 或昵称。下面示例充值 100 元。

```js
// 以下调用使用神运 Node SDK 的 SyOpenClient 实例 client
const order = await client.post("/payment-orders", {
  "outBizNo": "RANK-20261229-0001",
  "memberId": "mb_1sKVu55B92JYxO8sHKyX1Cd",
  "amountCents": 10000,
  "businessName": "为小北应援 100 积分",
  "skipRechargeActivity": true,
  "returnUrl": "https://rank.example.com/result"
});
```

- `businessName` 是收银台展示的业务标题，最多 96 个字符，使用单行纯文本。标题只用于展示，不能据此判断到账会员或计算积分。
- `skipRechargeActivity` 传 `true` 时只入账本金，跳过充值返利。省略或传 `false` 时沿用店铺的充值活动规则。重试时沿用首次请求的参数，首次省略的可选字段也继续省略。

保存返回的 `paymentId` 和 `expiresAt`。仅在 `pending` 且有 `cashierUrl` 时，把该链接交给本次付款的浏览器直接打开。链接含短期票据，不要拼接、改写、写入日志或交给统计服务。微信内使用 JSAPI，外部手机浏览器按店铺配置显示微信 H5 或支付宝。以收银台实际展示为准。

- [创建支付单](../api/payment-orders-create-payment-order)返回 200 仅表示建单成功。新单占用当日充值额度，未付和退款不返还额度。
- 请求超时，按原业务单号查询。需要取回未过期链接时，用完全相同的参数[重试建单](../guide/idempotency)，不要更换单号。变更会员、金额或返回页会触发 `OUT_BIZ_NO_CONFLICT`。
- 链接可在 30 分钟内发起新支付。已发起的支付可能稍后才到账。消费者点「返回原应用」时，应用从自己的会话找回业务单号并向服务端查单。即使消费者关页也要处理通知。

## 3. 接收到账与退款通知

**仅发给建单应用**。神运按店铺和支付记录关联开放支付单。内部自充、旧开放充值页付款及其退款不会触发收银台通知，也不会经通用钱包事件转发。同店其他应用即使订阅 `*` 也收不到这笔收银台订单的事件。

先用 [Webhook 验签示例](../guide/webhooks) 校验时间戳和原始请求体。按事件 `id` 持久化入队，5 秒内回复 2xx。入队失败返回非 2xx 让平台重试。异步消费者根据本地订单查单，核对 `paymentId`、`outBizNo`、`memberId`、本金和应用归属。下面只列出事件信封内的 `data`。

**每个订阅地址最多自动投递 3 次**。钱包流水提交并生成事件后异步首投。第一次失败后等 10 秒，第二次失败后再等 30 秒。收到 2xx 即停止。第三次仍失败时记录为 `DEAD`，可按业务单号查单，或请店长在「通知与投递」重放。调度每 5 秒扫描一次，队列繁忙或地址熔断时可能更晚。重试和重放沿用事件 ID，通知可能乱序。

**储值到账** `recharge.succeeded` 在钱包流水提交后生成。以下是 100 元本金到账的例子。

```json
{
  "paymentId": "pmt_1OZ8rW1CsSxbj8pdWKt0LPv",
  "outBizNo": "RANK-20261229-0001",
  "memberId": "mb_1sKVu55B92JYxO8sHKyX1Cd",
  "rechargeId": "rc_1qBBpfxbnLlLiHX5I50ot4F",
  "amountCents": 10000,
  "creditedAt": "2026-12-29T20:02:00+08:00"
}
```

**成功退款** `recharge.refunded`。本次退 20 元，累计已退 20 元。普通储值退款也使用这个事件名，缺少 `paymentId` 的事件不参与收银台结算。

```json
{
  "paymentId": "pmt_1OZ8rW1CsSxbj8pdWKt0LPv",
  "outBizNo": "RANK-20261229-0001",
  "memberId": "mb_1sKVu55B92JYxO8sHKyX1Cd",
  "rechargeId": "rc_1qBBpfxbnLlLiHX5I50ot4F",
  "refundId": "rf_161vntLuY8XSN70rYwqa6sk",
  "refundAmountCents": 2000,
  "refundedAt": "2026-12-29T20:15:00+08:00",
  "amountCents": 2000,
  "refundedCents": 2000
}
```

退款事件中 `amountCents` 为兼容字段，与本次 `refundAmountCents` 相同。原充值本金从支付单读取。应用可按下文流程[发起原路退款](#refund)。一次成功退款可能由店铺直接办理，处理通知时不要假设本地一定有申请记录。

## 4. 查单、补偿与计分

```js
const byRef = await client.get("/payment-orders", { outBizNo: "RANK-20261229-0001" });
const latest = await client.get("/payment-orders/" + byRef.paymentId);
```

[按业务单号查询](../api/payment-orders-find-payment-order)和[按支付单查询](../api/payment-orders-get-payment-order)只返回当前应用的订单。查单不返回支付链接。

| status | 如何处理 |
| --- | --- |
| `pending` | 等待消费者付款 |
| `processing` | 支付或入账待确认，退避查单。不要重复收款或提前加分 |
| `closed` | 订单关闭，不能再发起支付 |
| `succeeded` | 本金到账，保存 `rechargeId` 和 `creditedAt` |
| `partially_refunded` | 已部分退回，按 `refunds` 逐笔核对 |
| `refunded` | 已全退，净本金为零 |

1. 回调、用户返回和定时补查都走同一个处理函数。在事务中锁定本地订单，以 `paymentId` 唯一保存一笔到账，以 `refundId` 唯一保存每笔退款。并发时拒绝累计退款变小的旧快照。
2. 后三个状态才计算净本金。用查单的 `amountCents - refundedCents` **覆盖该笔贡献**。本例 10000 − 2000 = 8000 分，即 80 元。若活动每元计 1 积分，贡献 80 积分。重复通知、退款先到和重放都不会再加一遍。赠金和后续消费不参与。
3. 通知丢失时按本地订单定时查单，或用 [GET /events](../api/events-list) 补拉近 7 天的事件。收银台事件只向发起应用提供。每日核对已到账和已退款订单，退款明细之和与累计值不符时重新查单，仍不符则保留单号联系店铺。

## 5. 原路退款与进度查询 {#refund}

| 原来的收款方式 | 退款接口 | 发起权限 |
| --- | --- | --- |
| 神运收银台在线支付 | [POST /payment-orders/{paymentId}/refunds](../api/payment-orders-refund-payment) | `payments:refund` |
| 应用已在外部收款，调用储值接口入账 | [POST /recharges/{rechargeId}/refunds](../api/recharges-refund) | `finance:write` |

收银台只允许建单应用操作本应用已到账的正式支付单。先在应用服务端校验操作员权限，再按原业务单号查询支付单，核对会员、金额及累计退款。会员可用储值必须足够扣回本次退款，不能透支。测试凭证不能发起或查询真实退款。

### 申请退回 20 元

假设上面的 100 元已经到账，此前未退款。操作员核对并确认退款 20 元。提交前将原支付单号、退款申请号、操作员、原因、金额及**确认时的累计已退金额**一起持久化。同一原单有未确认的申请时，先查进度。

```js
// 单独关闭退款写请求的自动重试。若响应丢失，按已保存的申请号查询。
const refunds = new SyOpenClient({
  accessKeyId: process.env.SY_AK, secret: process.env.SY_SECRET, maxRetries: 0
});
const path = "/payment-orders/" + latest.paymentId + "/refunds";
const request = {
  externalRefundId: "RANK-20261229-0001-R1",
  amountCents: 2000,
  expectedRefundedCents: 0,
  reason: "会员申请部分退款"
};
if (!["succeeded", "partially_refunded"].includes(latest.status) ||
    latest.refundedCents !== request.expectedRefundedCents ||
    request.amountCents > latest.amountCents - latest.refundedCents) {
  throw new Error("原单状态或金额已变化，请重新核对");
}
const result = await refunds.post(path, request);
```

- `amountCents` 是**本次**退款的整数分。全退也要明确填写剩余可退金额。首次退 2000 分成功后，若再退全部余额，新申请应填 `amountCents=8000`、`expectedRefundedCents=2000`。
- `externalRefundId` 在本应用内唯一，使用 1 至 64 位可见 ASCII 字符。同号同参返回该申请当前进度，同号异参返回 `OUT_BIZ_NO_CONFLICT`。每一次新的部分退款使用独立单号。
- `reason` 必填，最多 120 个字符，使用单行纯文本。不要填写联系方式等个人信息。

### 查进度并对账

[按申请号查退款](../api/payment-orders-read-payment-refund)使用 `payments:read`。查询可在另一个任务里执行，从已保存的申请还原 `path` 和 `request`，无需等待 POST 响应。核对返回的支付单号、申请号和金额。

```js
const progress = await client.get(path, { externalRefundId: request.externalRefundId });
if (progress.paymentId !== latest.paymentId ||
    progress.externalRefundId !== request.externalRefundId ||
    progress.amountCents !== request.amountCents) {
  throw new Error("退款申请与返回结果不一致，请人工核对");
}
```

| `status` | 下一步 |
| --- | --- |
| `processing` | 渠道处理中，稍后按原申请号查询 |
| `unconfirmed` | 结果不明，保留原申请并查进度，禁止换号重退 |
| `success` | 渠道成功，重查原支付单。确认累计退款已包含本次金额，再按原单的 `refundedCents` 重算净贡献 |
| `failed` | 该申请未成功，核对原支付单和失败原因后由操作员决定下一步 |

**HTTP 2xx 不能证明退款已经完成。** 超时、响应丢失或暂时查不到申请时，保留原申请，只查进度和原支付单。长期无法确认，请携带 `paymentId`、`externalRefundId`、时间和可用的 `requestId` 联系平台核实。

遇到 `SCOPE_REQUIRED` 请店长核对授权。`INSUFFICIENT_BALANCE` 表示会员可用储值不足。`ORDER_STATE_INVALID` 时重新核对已退金额、入账和在途退款。`BUSINESS_RULE` 时核对原支付渠道和商户退款权限。不要改用其他接口扣减钱包或线下重复退款。

## 6. 运行示例

下载 [收银台示例](/shenyun/open/cashier-demo.mjs) 和 [Node SDK](/shenyun/open/shenyun-open.mjs) 到同一目录，使用 Node.js 18 或更高版本。无需安装依赖。

```bash
node cashier-demo.mjs demo
```

默认离线自测，不访问网络。它会验证签名、金额和会员，模拟退款先到、重复通知、旧快照及全退补查。要连[测试店铺](../guide/test-store)，在两个终端安全设置同一组环境变量 `SY_AK`、`SY_SECRET` 和通知地址密钥 `SY_WHSEC`，把自己的 HTTPS 通知地址代理到本机 `127.0.0.1:8787/webhook`。

```bash
# 终端一保持运行
node cashier-demo.mjs listen

# 终端二换成实际测试会员 ID，金额单位为分
node cashier-demo.mjs create RANK-TEST-001 mb_REPLACE 10000
node cashier-demo.mjs query RANK-TEST-001
```

测试凭证只支持建单、打开页面、查单和通知连通性测试，不扣款、不入账。真实渠道须另行验收。示例使用当前目录下的本地文件保存订单和待处理通知，仅供单进程联调。正式系统应使用持久化队列、数据库事务和唯一约束。
