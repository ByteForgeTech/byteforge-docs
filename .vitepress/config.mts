import { defineConfig } from "vitepress";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const generated = fileURLToPath(new URL("../shenyun/open/.generated/api-sidebar.json", import.meta.url));
const apiSidebar = existsSync(generated) ? JSON.parse(readFileSync(generated, "utf8")) : [];

const openSidebar = [
  { text: "开始", items: [
    { text: "概览", link: "/shenyun/open/" },
    { text: "快速开始", link: "/shenyun/open/guide/quickstart" },
    { text: "核心概念", link: "/shenyun/open/guide/concepts" },
  ] },
  { text: "指南", items: [
    { text: "签名", link: "/shenyun/open/guide/signature" },
    { text: "幂等与重试", link: "/shenyun/open/guide/idempotency" },
    { text: "错误处理", link: "/shenyun/open/guide/errors" },
    { text: "分页", link: "/shenyun/open/guide/pagination" },
    { text: "限流与配额", link: "/shenyun/open/guide/rate-limits" },
    { text: "Webhook", link: "/shenyun/open/guide/webhooks" },
    { text: "测试店铺", link: "/shenyun/open/guide/test-store" },
    { text: "安全清单", link: "/shenyun/open/guide/security" },
  ] },
  { text: "场景教程", items: [
    { text: "统一收银台 · 给指定会员充值", link: "/shenyun/open/recipes/cashier" },
    { text: "官网吉祥物查资产", link: "/shenyun/open/recipes/mascot-assets" },
    { text: "CDK 兑换发券 / 发背包", link: "/shenyun/open/recipes/cdk" },
    { text: "自建陪玩入驻", link: "/shenyun/open/recipes/companion-onboarding" },
    { text: "淘宝 / 闲鱼订单对接", link: "/shenyun/open/recipes/marketplace-orders" },
    { text: "用 AI 写对接代码", link: "/shenyun/open/recipes/ai-coding" },
  ] },
  { text: "参考", items: [
    { text: "错误码", link: "/shenyun/open/reference/errors" },
    { text: "权限范围", link: "/shenyun/open/reference/scopes" },
    { text: "事件类型", link: "/shenyun/open/reference/events" },
    { text: "SDK", link: "/shenyun/open/sdk" },
    { text: "更新日志", link: "/shenyun/open/changelog" },
  ] },
  { text: "接口参考", link: "/shenyun/open/api/", items: apiSidebar },
];

export default defineConfig({
  lang: "zh-CN",
  title: "ByteForge 文档",
  description: "ByteForge 对外文档：神运开放平台等",
  cleanUrls: true,
  lastUpdated: false,
  srcExclude: ["**/.generated/**", "README.md", "sdk/**", "**/node_modules/**"],
  head: [["link", { rel: "alternate", type: "text/plain", href: "/llms.txt", title: "llms.txt" }]],
  markdown: { lineNumbers: false },
  themeConfig: {
    nav: [
      { text: "神运开放平台", link: "/shenyun/open/", activeMatch: "^/shenyun/open/" },
      { text: "llms.txt", link: "/shenyun/open/llms.txt", target: "_blank" },
    ],
    sidebar: { "/shenyun/open/": openSidebar },
    outline: { level: [2, 3], label: "本页" },
    search: { provider: "local", options: { translations: { button: { buttonText: "搜索" } } } },
    docFooter: { prev: "上一页", next: "下一页" },
    darkModeSwitchLabel: "外观",
    returnToTopLabel: "回到顶部",
    sidebarMenuLabel: "目录",
    footer: { message: "ByteForge · 神运开放平台接口地址 https://api.sybb.pw/open/v1" },
  },
});
