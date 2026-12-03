---
title: 官网吉祥物查资产
description: 让官网 AI 吉祥物回答“我还有多少钱 / 有什么券”，并一键跳转店铺 H5
llms: 场景
---

# 官网吉祥物查资产

**目标**：你的官网有一个 AI 吉祥物。已登录的用户问「我还有多少储值」「有什么券快过期了」，吉祥物用神运的数据回答；用户想用券时一键登录店铺 H5。

**需要的权限范围**：`members:read`、`assets:read`；登录跳转还要 `members:write`。

## 1. 把你的用户和神运会员对上

吉祥物的用户是你官网的用户，需要知道他在神运里的 `memberId`，只需要做一次，存进你的用户表：

| 你有什么 | 怎么找 |
|---|---|
| 已验证的手机号 | [`GET /members?phone=…`](../api/members-find) |
| 只有你自己的用户 ID | 第一次时用[短信验证码](../api/sms-send)验证手机号，[校验结果](../api/sms-verify)里直接带 `memberId`；或者 [`POST /members`](../api/members-create) 传 `phone` + `externalUserRef` 注册 / 绑定，之后用 `GET /members?externalUserRef=…` 查 |

```js
// 用户在你官网绑定手机号时
const { verificationId } = await sy.post("/sms-verifications", { phone, scene: "bind_shenyun" });
// …用户输入验证码后
const v = await sy.post(`/sms-verifications/${verificationId}/verify`, { code });
if (v.memberId) await db.users.update(userId, { syMemberId: v.memberId });
```

## 2. 给模型的工具

[`ai/tools.json`](/shenyun/open/ai/tools.json) 是现成的工具定义（function calling 格式，可直接加载），对应只读的资产接口。**关键：`memberId` 不是工具参数**——你的后端从登录会话里取出当前用户的 `memberId`，拼进请求路径，模型无从指定查谁：

```js
import tools from "./tools.json" with { type: "json" };

async function runTool(name, input, session) {
  const tool = tools.tools.find((t) => t.name === name);
  const memberId = session.user.syMemberId;            // ← 来自你的登录会话，不来自模型
  if (!memberId) return { error: "用户还没绑定神运账号" };
  const path = tool["x-sy-endpoint"].path.replace("{memberId}", memberId);
  return sy.get(path, input);                           // 只读接口，input 里只有分页 / 筛选
}
```

最常用的是 `get_member_summary`（[`GET /members/{memberId}/summary`](../api/assets-summary)）：一次返回可用储值、即将过期的券、待核销背包、会员等级和距下一级的成长值，字段带中文 `label`，服务端缓存 10 秒，适合每轮对话都调。

```json
{
  "memberId": "mb_1…",
  "availableBalanceCents": { "label": "可用储值（分）", "value": 12800 },
  "availableCouponCount": { "label": "可用优惠券", "value": 3 },
  "couponsExpiringSoon": [{ "name": "周末双排体验券", "expiresAt": "2026-12-03T23:59:59+08:00" }],
  "memberLevel": { "label": "会员等级", "value": "黄金" },
  "growthToNextLevel": { "label": "距下一级还差成长值", "value": 320 }
}
```

## 3. 一键去用

用户说「帮我去用这张券」：**在用户点击时**为他生成一次性登录链接，浏览器打开后直接以他的身份进入店铺 H5 的「我的资产」：

```js
const { url } = await sy.post(`/members/${memberId}/login-tickets`, { landing: "my_assets" });
res.redirect(url);   // 60 秒有效、只能用一次
```

不要提前生成链接放在页面上；有员工 / 管理角色的账号不能签发（422 `MEMBER_ROLE_NOT_ALLOWED`）。

## 4. 想做互动奖励？

吉祥物每日互动送券、送背包物品，见 [CDK 兑换](./cdk)——同样的发放接口，单号用「用户 ID + 日期」即可保证每天只发一次：`outBizNo: "daily-" + userId + "-" + "2026-12-01"`。
