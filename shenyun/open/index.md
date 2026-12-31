---
title: 开放平台
description: 神运开放平台是什么、能做什么、怎么开始
llms: 概览
---

# 神运开放平台

让店铺自己的系统直接读写神运数据：

| 能力 | 典型用法 |
|---|---|
| 会员 | 按手机号 / 你自己的用户 ID 查会员、注册会员、生成一次性登录链接 |
| 资产查询 | 储值、流水、优惠券、背包、会员等级、一次拿全的资产摘要（给 AI 用） |
| 资产发放 | 发券、作废券、发背包物品、取消背包、赠送储值、冲销、加减成长值 |
| [统一收银台](./recipes/cashier) | 指定会员充值、到账通知、[原路退款与进度查询](./recipes/cashier#refund) |
| 储值 | 外部平台收款后充值、充值退款 |
| 订单 | 商品与价格、下单（指定陪玩 / 发抢单大厅）、取消、退款 |
| 陪玩 | 提交入驻申请、三级审核、入驻通过、启停、授证撤证 |
| 事件 | Webhook 推送和拉取，覆盖收银台到账、退款、订单、储值、陪玩申请和抢单任务等 |

**设计原则：原子能力，自己组合。** 每个接口对应店铺后台已有的一个操作（发一张券、充一笔值、审一个阶段）。神运不替你编排流程——CDK 兑换、淘宝订单同步、自建招聘系统，都是用这些接口按你的业务顺序拼起来。

## 怎么开始

1. 店铺需要是**终极版**。店长在神运后台「开放平台 → 应用」里创建应用、勾选权限范围，得到 `AccessKey ID`（`ak_…`）和 `Secret`（`sy_sk_live_…`，只显示一次）。
2. 照[快速开始](./guide/quickstart)跑通 `GET /me`。
3. 读[签名](./guide/signature)和[幂等与重试](./guide/idempotency)。按接口要求保存业务单号，退款结果不明时先查进度。
4. 找最接近你需求的[场景教程](./recipes/cdk)，照着组合接口。

## 给 AI 的入口

用 AI 写对接代码时，把这一个地址交给它就够了：

```
https://docs.byteforge.cn/shenyun/open/llms-full.txt
```

另有 [llms.txt](/shenyun/open/llms.txt)（索引）、[openapi.json](/shenyun/open/openapi.json)、[事件 Schema](/shenyun/open/events.schema.json)、[AI 工具定义](/shenyun/open/ai/tools.json)、[签名测试向量](/shenyun/open/signature-test-vectors.json)。每个文档页地址后加 `.md` 就是它的 Markdown 原文。详见[用 AI 写对接](./recipes/ai-coding)。

## 基本约定

| 项 | 约定 |
|---|---|
| 接口地址 | `https://api.sybb.pw/open/v1` |
| 调用方式 | 服务器对服务器，HTTPS，请求和响应都是 JSON（UTF-8） |
| 鉴权 | AK / Secret + HMAC-SHA256 [请求签名](./guide/signature)，可选 IP 白名单 |
| 店铺 | 由凭证决定，禁止传入 `tenantId`。活动登录的 `shop` 仅用于核对归属 |
| ID | 不透明字符串，带类型前缀（`mb_` 会员、`ord_` 订单……），只能原样使用，不能自己拼 |
| 金额 | 一律是**分**（整数），字段名以 `Cents` 结尾 |
| 时间 | RFC 3339，带时区，如 `2026-11-30T20:15:00+08:00` |
| 分页 | [游标分页](./guide/pagination)，`cursor` + `limit` |
| 错误 | `{"error": {"code", "message", "requestId", "details"}}`，[错误码](./reference/errors) |
