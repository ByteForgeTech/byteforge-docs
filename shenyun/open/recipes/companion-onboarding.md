---
title: 自建陪玩入驻
description: 用你自己的招聘系统收陪玩申请、三级审核、入驻通过
llms: 场景
---

# 自建陪玩入驻

**目标**：你有自己的招聘系统（表单、面试、考核），审核通过的人自动成为店里的陪玩，审核记录同步在神运后台。

**需要的权限范围**：`members:read`、`members:write`、`companions:read`、`companions:write`。

神运的入驻流程是**三级审核**：招募（`recruit`）→ 考官（`examiner`）→ 监考（`invigilator`）→ 入驻通过。开放平台和店铺后台用的是同一套状态机——你可以三级都自己审，也可以只审招募、剩下的交给店铺在后台审，两边不会冲突。

```mermaid
sequenceDiagram
    participant P as 新陪玩
    participant B as 你的招聘系统
    participant S as 神运开放平台
    B->>S: GET /companion-application-form（按店铺配置渲染表单）
    P->>B: 填写申请
    B->>S: POST /members（没有会员时注册）
    B->>S: POST /companion-applications {memberId, fields, skillCertIds, externalRef}
    B->>S: POST /companion-applications/{id}/reviews {stage: recruit, approved: true}
    B->>S: POST /companion-applications/{id}/reviews {stage: examiner, approved: true}
    B->>S: POST /companion-applications/{id}/reviews {stage: invigilator, approved: true}
    B->>S: POST /companion-applications/{id}/approve-entry {pledgeType: none}
    S-->>B: Webhook companion.application.entry_approved（含 companionId）
    B->>S: POST /members/{memberId}/login-tickets {landing: grab_hall}
    B-->>P: 「去抢单」链接
```

## 1. 表单

[`GET /companion-application-form`](../api/companion-applications-form) 返回本店启用的字段（`key`、`label`、`type`、是否必填）和申请时可自选的证书。**按它渲染你的表单**，店长在后台改了字段配置你不用改代码。

图片类字段（`type: oss_ids`）开放接口暂不支持上传，建议请店长把它们设为非必填，需要时在神运后台补录。

## 2. 提交申请

```js
const { member } = await sy.post("/members", { phone, nickname });   // 已是会员直接返回
const app = await sy.post("/companion-applications", {
  memberId: member.memberId,
  fields: { realNameInfo: "张三", wechat: "zhangsan_01", jobType: 1 },
  skillCertIds: ["cert_1…"],
  externalRef: "HR-2026-1130-07",       // 你的招聘单号，幂等键
});
// app.status === "RECRUIT_PENDING"
```

`fields` 里出现表单之外的 key 会直接拒绝；必填字段按店铺配置校验。已是陪玩的会员不能再申请。

## 3. 三级审核

```js
for (const stage of ["recruit", "examiner", "invigilator"]) {
  await sy.post(`/companion-applications/${app.applicationId}/reviews`, { stage, approved: true, opinion: "通过" });
}
```

- `stage` 必须等于申请当前所处的阶段，否则 409 `APPLICATION_STATE_INVALID`（比如店铺后台刚审过）。遇到它就[查一下申请](../api/companion-applications-get)看 `currentStage`。
- 驳回：`approved: false`，申请进入 `REJECTED`（`rejectedStage` 是驳回的阶段）。重新提交用新的 `externalRef` 再调「提交申请」，会回到被驳回的阶段继续审。
- 审核记录的操作人显示「开放平台 · 应用名 · 操作人」，带上 `X-Sy-Operator` 头可以写明是哪位面试官。

## 4. 入驻通过

```js
const done = await sy.post(`/companion-applications/${app.applicationId}/approve-entry`, { pledgeType: "none" });
// done.status === "ENTRY_APPROVED"，done.companionId 就是陪玩 ID
```

`pledgeType`：`none` 免押 / `full` 全额缴纳（押金钱包余额须已够）/ `salary_deduction` 工资抵扣。入驻通过会授陪玩角色、授申请里的证书、进审核群，与后台点「入驻通过」完全一样。

## 5. 之后的管理

| 操作 | 接口 |
|---|---|
| 启用 / 停用、改标签 | [`PATCH /companions/{companionId}`](../api/companions-update) |
| 授证 / 撤证 | [`POST /companions/{companionId}/certs`](../api/companions-certs) `{add: [...], remove: [...]}` |
| 让陪玩一键进 App 抢单 | [`POST /members/{memberId}/login-tickets`](../api/members-login-ticket) `{landing: "grab_hall"}` |

想知道店铺后台审了什么：订阅 `companion.application.*` 事件（见[事件类型](../reference/events)）。
