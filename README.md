# byteforge-docs

ByteForge 统一文档站 `docs.byteforge.cn`（VitePress，纯静态，放 OBS + EdgeOne）。只放**对外公开**的文档；内部设计文档留在各代码仓库。

按「产品 / 文档套」两级组织，每套文档自带独立的 `llms.txt`、`llms-full.txt`，根目录 `/llms.txt` 只做目录：

```
index.md                     站点首页（各产品入口）
shenyun/index.md             神运：各套文档入口
shenyun/open/                神运开放平台：guide/ 指南、recipes/ 场景教程（手写）
  api/ reference/            ← 由 scripts/gen-open.mjs 生成，不要手改
public/shenyun/open/         openapi.json / errors.json / scopes.json / events.json / events.schema.json
                             ← 由 shenyun-boot 导出（见下）；signature-test-vectors.json 是正本（SDK 与服务端单测共用，
                               shenyun-boot 的 src/test/resources 里有一份副本）
sdk/shenyun-open/{node,java} 神运开放平台官方 SDK（@byteforge/shenyun-open、cn.byteforge:shenyun-open-sdk）
scripts/gen-open.mjs         生成接口参考页、openapi.yaml、ai/tools.json，并校验示例符合 Schema、链接存在
scripts/llms.mjs             构建后输出每页 .md、/shenyun/open/llms.txt、/shenyun/open/llms-full.txt、/llms.txt
```

以后加别的产品（如神运碰碰）：新建 `<产品>/<文档套>/`，在 `.vitepress/config.mts` 加侧边栏、在首页和 `scripts/llms.mjs` 的根目录 llms.txt 里加一条。

## 更新神运开放平台的接口文档

接口、错误码、权限范围、事件的唯一来源是 shenyun-boot 代码（`@OpenEndpoint`、对外 record 的 Javadoc、`OpenError`、`Scope`、`OpenEventType`）。**等 boot 部署到生产后，用生产上那个版本导出**，避免文档先于接口上线：

```bash
# 在 shenyun-boot 里导出到本仓库（两个仓库并排放在同一目录下时）
OPEN_DOCS_OUT=../byteforge-docs/public/shenyun/open mvn -pl ruoyi-modules/shenyun-open-api -am test -DskipTests=false -Dtest=OpenApiExportTest -Dsurefire.failIfNoSpecifiedTests=false
# 本仓库
npm run check     # 生成 + 校验（示例过 Schema、链接存在）
npm run build     # 产物在 .vitepress/dist
```

接口示例默认按 Schema 自动生成；需要更真实的示例时写进 `shenyun/open/examples.json`（键是 operationId，值 `{request, response, query}`），同样会被 Schema 校验。

## 收银台示例

`npm run check` 同步 Node SDK 源文件到 `public/shenyun/open/shenyun-open.mjs`，并离线运行 `cashier-demo.mjs demo`。教程在 `shenyun/open/recipes/cashier.md`。发布时保留这两个 .mjs 文件，按 JavaScript 类型提供下载。

## 部署

`.vitepress/dist` 整体上传到 OBS；`llms*.txt`、`*.json`、`*.md` 设 5 分钟缓存。与各产品后端互不依赖，单独发布。
