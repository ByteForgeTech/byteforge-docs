---
title: 快速开始
description: 五分钟跑通 GET /me
llms: 指南
---

# 快速开始

目标：用你的凭证签名调用 `GET /me`，看到应用名、店铺名和权限范围。

## 1. 拿到凭证

店长在神运后台 **开放平台 → 应用 → 新建应用**，勾选需要的权限范围后得到：

| 名称 | 样子 | 说明 |
|---|---|---|
| AccessKey ID | `ak_7Fq2LkR9xB3m` | 放在 `Authorization` 头里，不是秘密 |
| Secret | `sy_sk_live_…` / `sy_sk_test_…` | **只显示一次**，放服务端配置或密钥管理里，绝不能出现在前端、App、仓库 |

`sy_sk_test_` 开头的是测试凭证，请求会落到这家店的[测试店铺](./test-store)，可以放心试。

## 2. 直接调用（推荐）

:::info SDK 暂未发布
官方 SDK（`@byteforge/shenyun-open` / `cn.byteforge:shenyun-open-sdk`）**尚未发布到 npm / Maven Central**，请直接用 fetch / HttpClient 配合签名函数接入，详见下方"不用 SDK"。

**如用 AI 辅助生成对接代码**，请告知 AI「SDK 暂未发布，不要写 npm install 或 Maven 坐标，直接实现签名调用」。
:::

## 2b. SDK 预览（发布后可用）

::: code-group

```js [Node.js 18+]
// npm i @byteforge/shenyun-open
import { SyOpenClient } from "@byteforge/shenyun-open";

const client = new SyOpenClient({
  accessKeyId: process.env.SY_AK,
  secret: process.env.SY_SECRET,
});

const me = await client.get("/me");
console.log(me.appName, me.store.name, me.scopes);
```

```java [Java 11+]
// cn.byteforge:shenyun-open-sdk
SyOpenClient client = SyOpenClient.builder()
    .accessKeyId(System.getenv("SY_AK"))
    .secret(System.getenv("SY_SECRET"))
    .build();

SyResponse me = client.get("/me");
System.out.println(me.body());
```

:::

## 3. 不用 SDK

签名只用到 SHA-256 和 HMAC-SHA256，任何语言 20 行内能写完。完整规则见[签名](./signature)；写完用[测试向量](/shenyun/open/signature-test-vectors.json)自验。

```bash
AK=ak_xxx; SK=sy_sk_test_xxx
TS=$(date +%s); NONCE=$(openssl rand -hex 16)
BODY_HASH=$(printf '' | openssl dgst -sha256 -hex | awk '{print $NF}')
STS=$(printf 'SY-HMAC-SHA256\n%s\n%s\nGET\n/open/v1/me\n\n\n\n%s' "$TS" "$NONCE" "$BODY_HASH")
SIG=$(printf '%s' "$STS" | openssl dgst -sha256 -hmac "$SK" -hex | awk '{print $NF}')
curl -s https://api.sybb.pw/open/v1/me \
  -H "Authorization: SY-HMAC-SHA256 Credential=$AK, Timestamp=$TS, Nonce=$NONCE, Signature=$SIG"
```

成功返回：

```json
{
  "appId": "app_1…",
  "appName": "吉祥物",
  "environment": "test",
  "store": { "name": "某某电竞", "h5Url": "https://demo.sybb.pw" },
  "scopes": ["store:read", "members:read", "assets:read"],
  "fundLimits": { "dailyRechargeLimitCents": null, "dailyGiftLimitCents": null, "singleLimitCents": null, "todayRechargeCents": 0, "todayGiftCents": 0 },
  "quota": { "dailyCalls": 100000, "todayCalls": 1 },
  "rateLimit": { "readPerSecond": 50, "writePerSecond": 10 }
}
```

## 4. 常见问题

| 返回 | 原因 |
|---|---|
| 401 `SIGNATURE_INVALID` | 待签字符串不对。最常见：路径没带 `/open/v1` 前缀、查询串没有规范化、`Content-Type` 签的和发的不一样、请求体签名后又被 HTTP 库改写（重新序列化、加了换行） |
| 401 `TIMESTAMP_EXPIRED` | 服务器时间偏差超过 300 秒，`details.serverTime` 是我们的时间 |
| 401 `NONCE_REUSED` | 重试时复用了上一次的 Nonce。每次发送（包括重试）都要重新生成时间戳、Nonce 和签名 |
| 403 `FEATURE_NOT_ENABLED` | 店铺不是终极版 |
| 403 `SCOPE_REQUIRED` | 应用没有这个接口要的权限范围，让店长在后台勾上 |

下一步：[核心概念](./concepts)。
