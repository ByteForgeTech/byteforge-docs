# @byteforge/shenyun-open

神运开放平台 Node.js SDK（零依赖，Node 18+）。文档：https://docs.byteforge.cn/shenyun/open/sdk

```js
import { SyOpenClient } from "@byteforge/shenyun-open";
const sy = new SyOpenClient({ accessKeyId: process.env.SY_AK, secret: process.env.SY_SECRET });
const me = await sy.get("/me");
```

测试（签名向量与服务端、Java SDK 共用 `../../../public/shenyun/open/signature-test-vectors.json`）：`npm test`
