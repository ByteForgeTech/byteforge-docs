---
title: 用 AI 写对接代码
description: 把文档交给 AI 编程助手的正确姿势
llms: 场景
---

# 用 AI 写对接代码

这套文档是按「AI 读得懂」写的：每个页面都有 Markdown 原文，接口说明全部来自代码自动生成，签名有测试向量可以自验。

## 给 AI 的资料

| 地址 | 用途 |
|---|---|
| [`/shenyun/open/llms-full.txt`](/shenyun/open/llms-full.txt) | **全部文档拼成一个 Markdown**，直接整个交给 AI。首选 |
| [`/shenyun/open/llms.txt`](/shenyun/open/llms.txt) | 索引（[llms.txt 规范](https://llmstxt.org)），支持按需读取的 AI 用它 |
| 任意页面 + `.md` | 单页原文，如 `https://docs.byteforge.cn/shenyun/open/guide/signature.md` |
| [`/shenyun/open/openapi.json`](/shenyun/open/openapi.json) | OpenAPI 3.1，可以生成类型、客户端 |
| [`/shenyun/open/events.schema.json`](/shenyun/open/events.schema.json) | Webhook 事件的 JSON Schema |
| [`/shenyun/open/signature-test-vectors.json`](/shenyun/open/signature-test-vectors.json) | 签名测试向量 |
| [`/shenyun/open/ai/tools.json`](/shenyun/open/ai/tools.json) | 给你自己的 AI 产品用的只读工具定义 |

## 推荐提示词

```text
请阅读 https://docs.byteforge.cn/shenyun/open/llms-full.txt ，用 <语言/框架> 实现神运开放平台对接：
<你的业务，比如：用户在我们网站输入 CDK 后，给他在神运发一张优惠券>

要求：
1. 签名按文档实现（或用官方 SDK），写一个单测用 signature-test-vectors.json 里的向量验证签名完全一致；
2. 按接口要求保存业务单号。重试时保持原单号及参数不变，每次重试重新签名。收银台退款超时只查原申请进度。
3. Secret 从环境变量读取；memberId 从我们自己的登录会话里取，不能由前端传入；
4. 按接口返回的业务状态更新本地记录。收银台退款要核对原支付单的 refundedCents，不能仅凭 2xx 结算。
```

## 让 AI 自检的要点

- 签名单测是否通过了**全部**测试向量（尤其是查询串里的 `+`、中文、重复参数）。
- 重试时业务单号不变、Nonce 和签名重新生成。
- 是否处理了 `X-Sy-Replayed: true`（重放结果不要再触发自己这边的副作用）。
- Webhook 是否用原始请求体验签、按事件 `id` 去重。

## 如果你在做 AI 产品

让模型直接调用开放接口时（比如官网吉祥物），**会员身份必须由你的后端注入**，不能是工具参数。[`ai/tools.json`](/shenyun/open/ai/tools.json) 已经按这个原则设计：工具参数里没有 `memberId`，`x-sy-endpoint.injectFromSession` 标明哪些值要从会话里取。完整做法见[官网吉祥物查资产](./mascot-assets)。
