---
title: 错误处理
description: 错误响应格式、HTTP 状态码分类、按错误码处理
llms: 指南
---

# 错误处理

## 格式

```json
{
  "error": {
    "code": "INSUFFICIENT_BALANCE",
    "message": "储值余额不足",
    "requestId": "7c1d0a6e4f3b2a19",
    "details": { "availableCents": 3500 }
  }
}
```

- `code`：稳定的错误码，**程序只按它判断**；只增不改。
- `message`：中文说明，可以直接给客服看，可能会调整措辞。
- `requestId`：同响应头 `X-Request-Id`，联系我们时提供。
- `details`：可选的附加信息。参数错误时是 `{"fields": [{"field": "amountCents", "message": "至少 1 分"}]}`。

响应头同时带 `X-Sy-Error-Code`。

## 分类

| HTTP | 含义 | 重试 |
|---|---|---|
| 400 | 请求格式错误 | 否，改请求 |
| 401 | 签名 / 时间戳 / Nonce 不对 | 修好后重新签名 |
| 403 | 没权限（范围、IP、应用暂停、套餐） | 否，找店长 |
| 404 | 资源不存在或不属于本店（两者不区分） | 否 |
| 409 | 状态冲突（余额不足、单号冲突、状态不对、超上限） | 否，按 code 处理 |
| 413 / 415 | 请求体太大（JSON 1 MB、上传文件 10 MB）/ 类型不对 | 否 |
| 422 | 业务规则不满足（`message` 说明原因） | 否 |
| 429 | 限流 | 按 `Retry-After` |
| 5xx | 我们的问题或依赖暂时不可用 | 是，同一个业务单号 |

[收银台退款](../recipes/cashier#refund)遇到超时或 5xx 时，请按原申请号查进度。查询暂时返回 404 也不能证明退款未执行。全部错误码见[错误码表](../reference/errors)。

## 需要特别处理的错误

| code | 场景 | 建议 |
|---|---|---|
| `INSUFFICIENT_BALANCE` | 下单、退充值、冲销赠送时储值不够 | 若返回 `details.availableCents`，该值为可用储值。收银台退款时请核对消费和冻结金额 |
| `DAILY_LIMIT_EXCEEDED` | 超过店长设置的每日 / 单笔上限 | 次日恢复，或请店长调高 |
| `OUT_BIZ_NO_CONFLICT` | 单号被参数不同的请求用过 | 检查是不是单号生成逻辑有 bug |
| `APPLICATION_STATE_INVALID` | 陪玩申请不在你要审的阶段 | 查申请详情看当前阶段（可能店铺后台已经审过） |
| `ORDER_STATE_INVALID` | 订单当前状态不能取消 / 退款 | 查订单详情 |
| `TIMESTAMP_EXPIRED` | 时钟偏差超过 300 秒 | `details.serverTime` 是服务器时间，校准时钟 |
