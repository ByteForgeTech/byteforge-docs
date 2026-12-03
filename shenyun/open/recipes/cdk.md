---
title: CDK 兑换发券 / 发背包
description: 用户在你的系统输入兑换码，自动给他发券、背包物品或储值
llms: 场景
---

# CDK 兑换发券 / 发背包

**目标**：你生成一批兑换码（CDK）发出去，用户在你的页面输入后，自动在神运给他发优惠券 / 背包物品 / 赠送储值。

**需要的权限范围**：`members:read`、`assets:read`（查券模板）、`assets:write`。

## 准备

1. [`GET /coupon-templates`](../api/assets-coupon-templates) 找到要发的券模板 `templateId`（`ctpl_…`），配到你的 CDK 批次上。背包物品不需要模板，发放时直接给名称、描述、图片、有效期。
2. 请店长在应用设置里给「每日赠送储值上限」设一个值（如果你要发储值）。

## 兑换流程

```mermaid
sequenceDiagram
    participant U as 用户
    participant Y as 你的系统
    participant S as 神运开放平台
    U->>Y: 输入 CDK
    Y->>Y: 校验 CDK 有效、未核销（加锁）
    Y->>S: POST /members/{memberId}/coupons {templateId, count, outBizNo: CDK, reason}
    S-->>Y: 200 发放结果（重复请求返回同一批券）
    Y->>Y: 标记 CDK 已核销
    Y-->>U: 兑换成功
```

```js
async function redeem(userId, code) {
  const cdk = await db.cdks.lockForUpdate(code);
  if (!cdk || cdk.redeemedAt) throw new Error("兑换码无效或已使用");
  const memberId = await memberIdOf(userId);            // 见「官网吉祥物」第 1 步

  // CDK 码本身就是业务单号：超时、5xx 时原样重试，永远不会多发
  const result = await sy.post(`/members/${memberId}/coupons`, {
    templateId: cdk.templateId,
    count: 1,
    outBizNo: `CDK-${code}`,
    reason: `CDK 兑换 ${cdk.batchName}`,
  });

  await db.cdks.markRedeemed(code, userId, result.coupons.map((c) => c.couponId));
  return result;
}
```

**只有拿到 2xx 才核销 CDK。** SDK 默认会对网络错误、5xx、429 用同一个请求重试；如果最终还是失败，CDK 保持未核销，用户可以再试，再试时同一个 `outBizNo` 不会重复发。

## 其他奖励

| 奖励 | 接口 | 说明 |
|---|---|---|
| 背包物品 | [`POST /members/{memberId}/backpack-items`](../api/asset-grants-issue-backpack-items) | `{name, description, imageUrl, expireAt, count, outBizNo, reason}`；线下核销的权益（如「免费体验一局」），店员在后台核销 |
| 赠送储值 | [`POST /members/{memberId}/gifts`](../api/asset-grants-gift) | `{amountCents, outBizNo, reason}`；受店铺「每日赠送上限」约束 |
| 成长值 | [`POST /members/{memberId}/growth`](../api/asset-grants-growth) | `{delta, outBizNo, reason}`；会触发升级 |

一个 CDK 发多样东西时，每个接口用不同的单号后缀：`CDK-${code}-coupon`、`CDK-${code}-item`。

## 撤销

| 发错了 | 接口 |
|---|---|
| 券 | [`POST /coupons/{couponId}/void`](../api/asset-grants-void-coupon)（已用的券不能作废） |
| 背包物品 | [`POST /backpack-items/{itemId}/cancel`](../api/asset-grants-cancel-backpack-item)（已核销的不能取消） |
| 赠送储值 | [`POST /gifts/{giftId}/reverse`](../api/asset-grants-reverse-gift)（储值已花掉时默认 409，可传 `allowNegative: true` 扣成负数） |
