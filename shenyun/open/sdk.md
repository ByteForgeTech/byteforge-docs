---
title: SDK
description: 官方 Java / Node.js SDK：签名、重试、错误
llms: 指南
---

# SDK

Node.js 18+ 可直接下载[官方 SDK 源文件](/shenyun/open/shenyun-open.mjs)，与[收银台示例](./recipes/cashier)放在同一目录运行。

:::warning SDK 暂未发布
`@byteforge/shenyun-open`（npm）和 `cn.byteforge:shenyun-open-sdk`（Maven）**尚未发布到公共包仓库**，暂时无法通过包管理器安装。

**推荐做法：直接按[签名](./guide/signature)文档自行实现调用层**，签名逻辑只需 20 行，所有语言通用，用[测试向量](/shenyun/open/signature-test-vectors.json)自验即可。SDK 发布后会在此页和 [Changelog](./changelog) 更新。

> **AI 辅助集成提示**：如果你在用 AI 生成对接代码，请告知 AI「SDK 暂未发布，不要生成 `npm i @byteforge/shenyun-open` 或 Maven 坐标的安装步骤，直接用 fetch/HttpClient 配合签名函数实现」，避免 AI 生成无法安装的依赖。
:::

[收银台原路退款](./recipes/cashier#refund)建议为提交申请单独创建 `maxRetries: 0` 的 Node 客户端。提交超时后，通过 `payments:read` 查询申请进度与原单累计已退金额。

官方 SDK 只做三件事：**签名、重试、把错误变成异常**。接口本身直接按路径调用，不需要等 SDK 更新就能用新接口。

| 语言 | 安装 | 状态 | 源码 |
|---|---|---|---|
| Node.js 18+ | `npm i @byteforge/shenyun-open` | ⚠ 暂未发布 | `sdk/shenyun-open/node` |
| Java 11+ | Maven `cn.byteforge:shenyun-open-sdk` | ⚠ 暂未发布 | `sdk/shenyun-open/java` |
| Python / PHP | — | 见[签名示例](./guide/signature) | — |

## Node.js

```js
import { SyOpenClient, SyOpenError } from "@byteforge/shenyun-open";

const sy = new SyOpenClient({
  accessKeyId: process.env.SY_AK,
  secret: process.env.SY_SECRET,
  // baseUrl: "https://api.sybb.pw/open/v1",   默认
  // maxRetries: 3,                            网络错误 / 5xx / 429 自动重试（同一请求体，重新签名）
  // timeoutMs: 10000,
});

try {
  const r = await sy.post(`/members/${memberId}/coupons`, { templateId, count: 1, outBizNo, reason },
    { operator: "小美" });                      // X-Sy-Operator，SDK 负责编码
  console.log(r.coupons, sy.lastResponse.replayed);
} catch (e) {
  if (e instanceof SyOpenError && e.code === "INSUFFICIENT_BALANCE") { /* … */ }
  throw e;
}

// 查询参数传对象，SDK 负责编码（包括时间里的 +）
const page = await sy.get("/orders", { updatedAfter: "2026-11-30T00:00:00+08:00", limit: 100 });

// 上传文件（图片 / PDF ≤ 10 MB），拿 fileId 用在陪玩申请的图片字段
const { fileId } = await sy.upload(readFileSync("idcard.jpg"), { contentType: "image/jpeg" });

// 验证 Webhook
const event = sy.verifyWebhook(rawBody, req.headers, process.env.SY_WHSEC);   // 失败抛错
```

## Java

```java
SyOpenClient sy = SyOpenClient.builder()
    .accessKeyId(System.getenv("SY_AK"))
    .secret(System.getenv("SY_SECRET"))
    .build();

SyResponse r = sy.post("/members/" + memberId + "/coupons",
    "{\"templateId\":\"" + templateId + "\",\"count\":1,\"outBizNo\":\"" + outBizNo + "\",\"reason\":\"CDK 兑换\"}",
    SyOpenClient.Options.operator("小美"));
String json = r.body();          // 用你习惯的 JSON 库解析
boolean replayed = r.replayed();

SyResponse page = sy.get("/orders", Map.of("updatedAfter", "2026-11-30T00:00:00+08:00"));

SyResponse file = sy.upload(Files.readAllBytes(Path.of("idcard.jpg")), "image/jpeg", "idcard.jpg");   // {"fileId":"file_…",…}

// 错误：SyOpenException#getCode() / getStatus() / getRequestId() / getBody()
// Webhook：SyWebhook.verify(whsec, timestamp, rawBody, signatureHeader)
```

Java SDK 不依赖任何第三方库（JDK 11 `java.net.http`），请求体就是你传的 JSON 字符串，原样签名、原样发送。
