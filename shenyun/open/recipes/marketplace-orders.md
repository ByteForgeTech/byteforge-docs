---
title: 淘宝 / 闲鱼订单对接
description: 外部平台收款 → 充值储值 → 下单派单 → 退款的完整顺序
llms: 场景
---

# 淘宝 / 闲鱼订单对接

**目标**：顾客在淘宝、闲鱼、抖音等平台下单付款，你的程序把订单同步进神运派给陪玩；顾客退款时把钱原路退回。

**需要的权限范围**：`members:read`、`members:write`、`finance:write`、`catalog:read`、`orders:read`、`orders:write`。

神运里的订单都用会员**储值**支付。所以外部订单分两步进来：**先把外部收到的钱充进储值，再用储值下单**。退款反过来：**先退订单（钱回储值），再退充值（从储值扣回）**，然后你在外部平台给顾客退款。每一步都是一个原子接口，各有自己的幂等单号。

```mermaid
flowchart LR
    A[外部平台付款] --> B["POST /members/{id}/recharges<br/>channel + externalPaymentId"]
    B --> C["POST /orders<br/>outOrderNo"]
    C --> D[陪玩接单 / 服务 / 完成]
    E[外部平台退款申请] --> F["POST /orders/{id}/refunds<br/>outRefundNo"]
    F --> G["POST /recharges/{id}/refunds<br/>externalRefundId"]
    G --> H[外部平台同意退款]
```

## 0. 准备

- 店长在应用设置里选好「开放平台充值入账账户」，并设置每日充值上限 / 单笔上限。
- [`GET /products`](../api/catalog-products) 拿到商品 `productId`，在你的程序里做好「外部商品 → 神运商品」映射。价格由神运按商品和价格方案计算，与 App 下单一致。

## 1. 找到 / 注册会员

```js
const { member } = await sy.post("/members", { phone: buyer.phone, externalUserRef: `taobao:${buyer.nick}` });
```

已经是会员（手机号或 `externalUserRef` 匹配）直接返回，`created: false`。

## 2. 充值

```js
const recharge = await sy.post(`/members/${member.memberId}/recharges`, {
  amountCents: tbOrder.paymentCents,
  channel: "taobao",
  externalPaymentId: tbOrder.tid,          // 淘宝订单号：同一笔钱只会充一次
  triggerActivities: false,                // 外部订单一般不参与店里的充值返利
  remark: `淘宝订单 ${tbOrder.tid}`,
});
```

`channel` 常用值：`taobao` `xianyu` `douyin` `pdd` `meituan` `wechat` `alipay` `offline`，也可以自定义（小写字母数字下划线）。充值进储值账户，店铺财务报表里按「开放平台」收款方式单独统计。

## 3. 下单

```js
const created = await sy.post("/orders", {
  outOrderNo: tbOrder.tid,                 // 同一个外部订单只会下一次
  memberId: member.memberId,
  productId: mapping[tbOrder.itemId],
  quantity: tbOrder.num,
  dispatch: { mode: "hall" },              // 或 { mode: "designated", companionIds: ["cpn_…"] }
  remark: tbOrder.buyerMessage,
});
```

- `mode: "designated"`：指定陪玩，立即返回订单（`paid`，等陪玩接单）。
- `mode: "hall"`：发抢单大厅，返回 `matchTask`；抢满后生成订单并推送 `match_task.fulfilled`（带 `orderIds`），超时推送 `match_task.timed_out`。
- 储值不够返回 409 `INSUFFICIENT_BALANCE`，订单不会创建。

订单进展通过 Webhook 推送：`order.dispatched` → `order.in_service` → `order.completed`。在外部平台点发货 / 确认收货可以挂在这些事件上。

## 4. 退款

顾客在外部平台申请退款时：

```js
// ① 退订单：钱回到会员储值
await sy.post(`/orders/${orderId}/refunds`, {
  outRefundNo: refund.refundId,            // 外部退款单号
  reason: "买家申请退款",
  // amountCents 不传 = 全额；传了 = 部分退款（仅已完成订单）
});

// ② 退充值：从储值扣回，记录外部退款单号
await sy.post(`/recharges/${recharge.rechargeId}/refunds`, {
  externalRefundId: refund.refundId,
  amountCents: refund.amountCents,
  reason: "买家申请退款",
});

// ③ 在外部平台同意退款
```

订单退款会按订单当前状态自动走后台的现有路径：还没完成的整单取消、冻结的储值解冻退回；已完成的走同意退款，陪玩分成从工资扣回。你不需要关心中间状态。

退充值时如果储值已经被花掉（比如订单没退），默认返回 409 `INSUFFICIENT_BALANCE`，`details.availableCents` 给出当前可用储值——这通常说明第 ① 步漏了。确实要扣成负数时传 `allowNegative: true`。

## 5. 对账

- 按外部单号查：[`GET /recharges?channel=taobao&externalPaymentId=…`](../api/recharges-find-recharge)、[`GET /orders?outOrderNo=…`](../api/orders-list)。
- 每天拉一次变化：`GET /orders?updatedAfter=昨天 0 点`。
- 储值流水：[`GET /members/{memberId}/wallet/transactions`](../api/assets-wallet-transactions)。

## 失败处理

每一步都可以安全重试（同一个单号）。程序中途崩溃后重新跑同一个外部订单：已经充过的充值、已经下过的订单都会直接返回原结果，从中断处继续。
