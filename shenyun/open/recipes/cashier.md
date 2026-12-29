---
title: 统一收银台 · 给指定会员充值
description: 应用建单、跳转 H5 付款、接收储值到账和退款通知、查单补偿与对账
llms: 场景
---

# 给指定会员充值

消费者在你的应用选好选手和金额，手机浏览器跳转到神运收银台。消费者核对店铺、到账账号和金额，确认协议后付款。**本金进入选手在该店的储值钱包**，消费者无需安装 App。神运通知你的服务端，你的应用决定怎么计分、展示排名。

::: warning 只入账一次
走收银台后，神运负责收款和入账。不要再调用 `POST /members/{memberId}/recharges`。那个接口用于你已经在外部收款的场景。也不要根据浏览器返回、支付弹窗、钱包当前余额或 `member.wallet_changed` 加分。
:::

## 1. 开通权限与地址

店长在「开放平台 → 应用」为你的应用勾选 `payments:create` 和 `payments:read`，设置服务端出口 IP 白名单、单笔和每日充值上限。只接收银台无需 `finance:write`。登记通知地址需要 `webhooks:manage`，补拉事件需要 `events:read`。用 [GET /me](../api/me) 核对环境和权限。AK 和 Secret 只放服务端，按[签名规范](../guide/signature)调用。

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

在服务端把活动、支持者和选手映射到唯一的 `outBizNo`、到账会员 `memberId` 与整数分。选手必须绑定本店可用的消费者或陪玩会员。传 `mb_…`，不能传陪玩 ID、内部数字 ID 或昵称。下面示例充值 100 元。

```js
// 以下调用使用神运 Node SDK 的 SyOpenClient 实例 client
const order = await client.post("/payment-orders", {
  "outBizNo": "RANK-20261229-0001",
  "memberId": "mb_1sKVu55B92JYxO8sHKyX1Cd",
  "amountCents": 10000,
  "returnUrl": "https://rank.example.com/result"
});
```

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

退款事件中 `amountCents` 为兼容字段，与本次 `refundAmountCents` 相同。原充值本金从支付单读取。需要退款时由店铺授权人员在神运核对原支付并申请原路退款，不能使用外部储值退款接口。余额不足、退款在途或失败时先联系店铺核实，以成功流水为准。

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

## 5. 运行示例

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
