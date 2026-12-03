---
title: 分页
description: 游标分页、limit、增量同步
llms: 指南
---

# 分页

列表接口统一用游标分页：

```json
{ "items": [ … ], "nextCursor": "cur_1Hk…" }
```

- 第一页不传 `cursor`；之后把上一页的 `nextCursor` **原样**作为 `cursor` 传回。
- `nextCursor` 为 `null` 表示没有下一页。
- `limit`：每页条数，1~100，默认 20。
- 游标是不透明字符串，不要解析或自己构造；只能用于产生它的那个查询（同样的筛选条件）。
- 默认按 ID 倒序（最新的在前）。

```js
let cursor = null;
do {
  const page = await client.get("/members/" + memberId + "/coupons", { status: "available", cursor, limit: 100 });
  handle(page.items);
  cursor = page.nextCursor;
} while (cursor);
```

返回固定小集合的接口（商品分类、券模板、证书定义、通知地址）不分页，形如 `{ "items": [ … ] }`。

## 增量同步

- **订单**：`GET /orders?updatedAfter=…` 拉全店在某个时间之后有变化的订单，适合每天对账。
- **全部变化**：优先用 [Webhook](./webhooks) 实时接收；没有公网地址时用 [`GET /events`](../api/events-list) 拉取最近 7 天的事件（按事件 ID 升序，`after` 传上一页最后一个事件的 `id`）。
