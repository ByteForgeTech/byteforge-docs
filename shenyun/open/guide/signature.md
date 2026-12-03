---
title: 签名
description: 待签字符串、规范化规则、示例代码和测试向量
llms: 指南
---

# 签名

每个请求都用 Secret 做 HMAC-SHA256 签名。Secret 本身不在网络上传输；截获的请求不能重放；请求体被改动签名就不对。

## Authorization 头

```http
Authorization: SY-HMAC-SHA256 Credential=ak_7Fq2LkR9xB3m, Timestamp=1796035200, Nonce=6f1c0e2a9b7d4c3e8f0a1b2c, Signature=28b28976…
```

| 字段 | 规则 |
|---|---|
| `Credential` | AccessKey ID |
| `Timestamp` | 当前 Unix 时间（秒）。与服务器相差超过 **300 秒**拒绝 |
| `Nonce` | 16~64 位 `[A-Za-z0-9_-]`，**每次请求都要新生成**（10 分钟内不能重复），推荐 32 位随机十六进制 |
| `Signature` | 64 位小写十六进制，见下 |

## 待签字符串

9 行，用 `\n`（LF）连接，最后一行后面**没有**换行：

```text
SY-HMAC-SHA256
{Timestamp}
{Nonce}
{HTTP 方法，大写}
{路径}
{规范化查询串，没有为空}
{Content-Type 头原值，没有为空}
{X-Sy-Operator 头原值，没有为空}
{请求体的 SHA-256，小写十六进制}
```

```text
Signature = lowercase_hex( HMAC-SHA256( key = Secret 的 UTF-8 字节, data = 待签字符串的 UTF-8 字节 ) )
```

逐行说明：

- **路径**：完整路径，**包含 `/open/v1` 前缀**，如 `/open/v1/members/mb_1xyz/coupons`。路径只能含 `A-Za-z0-9-._~/`，不能有 `//`、`.`、`..` 段、分号、编码斜杠（我们的 ID 都满足）。
- **规范化查询串**：见下节。没有查询串时为空行。
- **Content-Type**：和你实际发送的头**逐字符相同**（`application/json` 和 `application/json; charset=utf-8` 是两个不同的值，都可以，但签的和发的要一致）。GET 不带就是空行。
- **X-Sy-Operator**：发送的**编码后**原值，不带就是空行。
- **请求体哈希**：对**实际发送的字节**算 SHA-256（[上传文件](../api/files-upload)时就是文件内容本身）。没有请求体时是空字节串的哈希 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`。先把 JSON 序列化成字符串、对这个字符串签名、再把**同一个字符串**作为请求体发送——不要让 HTTP 库再序列化一次。

## 规范化查询串

只从**原始查询串**构造（不要从解析后的参数对象重建）：

1. 按 `&` 切分，空段忽略；
2. 每段按**第一个** `=` 切成名和值（没有 `=` 视为值为空）；
3. 名和值分别**先解码**（`%XX`；**`+` 就是字面加号，不是空格**），**再严格编码**：只保留 `A-Z a-z 0-9 - . _ ~`，其余按 UTF-8 字节编码为 `%XX`（十六进制**大写**）；
4. 按名、再按值的字典序（按字节）排序；
5. 用 `name=value` 和 `&` 连接。

| 原始查询串 | 规范化结果 |
|---|---|
| `b=1&&a` | `a=&b=1` |
| `q=a+b%20c` | `q=a%2Bb%20c` |
| `k=%e4%b8%ad` | `k=%E4%B8%AD` |
| `a=2&b=0&a=1` | `a=1&a=2&b=0` |
| `a=b=c` | `a=b%3Dc` |
| `name=小明` | `name=%E5%B0%8F%E6%98%8E` |

::: warning 时间参数里的加号
`updatedAfter=2026-11-30T20:00:00+08:00` 里的 `+` 会被当成字面加号签名，但很多 HTTP 库 / 网关会把它当空格。**发送时把 `+` 编码成 `%2B`**：`updatedAfter=2026-11-30T20%3A00%3A00%2B08%3A00`。SDK 会自动处理。
:::

非法的百分号编码（如 `%zz`、截断的 UTF-8）直接 400。

## 示例代码

::: code-group

```js [Node.js]
import { createHash, createHmac, randomBytes } from "node:crypto";

const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const dec = (s) => decodeURIComponent(s); // 注意：不要把 + 换成空格

export function canonicalQuery(raw = "") {
  return raw.split("&").filter(Boolean)
    .map((seg) => { const i = seg.indexOf("="); return i < 0 ? [seg, ""] : [seg.slice(0, i), seg.slice(i + 1)]; })
    .map(([n, v]) => [enc(dec(n)), enc(dec(v))])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([n, v]) => `${n}=${v}`).join("&");
}

export function authorization({ ak, secret, method, path, query = "", contentType = "", operator = "", body = "",
                                ts = Math.floor(Date.now() / 1000), nonce = randomBytes(16).toString("hex") }) {
  const bodyHash = createHash("sha256").update(body).digest("hex");
  const toSign = ["SY-HMAC-SHA256", ts, nonce, method.toUpperCase(), path, canonicalQuery(query), contentType, operator, bodyHash].join("\n");
  const sig = createHmac("sha256", secret).update(toSign).digest("hex");
  return `SY-HMAC-SHA256 Credential=${ak}, Timestamp=${ts}, Nonce=${nonce}, Signature=${sig}`;
}
```

```java [Java（JDK 17，无依赖）]
static String canonicalQuery(String raw) {
    if (raw == null || raw.isEmpty()) return "";
    List<String[]> pairs = new ArrayList<>();
    for (String seg : raw.split("&")) {
        if (seg.isEmpty()) continue;
        int i = seg.indexOf('=');
        pairs.add(new String[]{enc(dec(i < 0 ? seg : seg.substring(0, i))), enc(dec(i < 0 ? "" : seg.substring(i + 1)))});
    }
    pairs.sort(Comparator.<String[], String>comparing(p -> p[0]).thenComparing(p -> p[1]));
    return pairs.stream().map(p -> p[0] + "=" + p[1]).collect(Collectors.joining("&"));
}
// URLDecoder 会把 + 变空格，所以先把 + 换成 %2B
static String dec(String s) { return URLDecoder.decode(s.replace("+", "%2B"), StandardCharsets.UTF_8); }
static String enc(String s) {
    return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20").replace("*", "%2A").replace("%7E", "~");
}

static String sign(String secret, long ts, String nonce, String method, String path, String query,
                   String contentType, String operator, byte[] body) throws Exception {
    String bodyHash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body));
    String toSign = String.join("\n", "SY-HMAC-SHA256", Long.toString(ts), nonce, method.toUpperCase(Locale.ROOT), path,
        canonicalQuery(query), contentType == null ? "" : contentType, operator == null ? "" : operator, bodyHash);
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
    return HexFormat.of().formatHex(mac.doFinal(toSign.getBytes(StandardCharsets.UTF_8)));
}
```

```python [Python 3]
import hashlib, hmac, secrets, time
from urllib.parse import quote, unquote_to_bytes

def canonical_query(raw: str = "") -> str:
    pairs = []
    for seg in (raw or "").split("&"):
        if not seg:
            continue
        n, _, v = seg.partition("=")
        d = lambda s: unquote_to_bytes(s).decode("utf-8")   # + 保持为字面加号
        pairs.append((quote(d(n), safe="-._~"), quote(d(v), safe="-._~")))
    return "&".join(f"{n}={v}" for n, v in sorted(pairs))

def authorization(ak, secret, method, path, query="", content_type="", operator="", body=b"", ts=None, nonce=None):
    ts = ts or int(time.time())
    nonce = nonce or secrets.token_hex(16)
    to_sign = "\n".join(["SY-HMAC-SHA256", str(ts), nonce, method.upper(), path, canonical_query(query),
                         content_type, operator, hashlib.sha256(body).hexdigest()])
    sig = hmac.new(secret.encode(), to_sign.encode(), hashlib.sha256).hexdigest()
    return f"SY-HMAC-SHA256 Credential={ak}, Timestamp={ts}, Nonce={nonce}, Signature={sig}"
```

```php [PHP 8]
function sy_canonical_query(string $raw = ''): string {
    $pairs = [];
    foreach (explode('&', $raw) as $seg) {
        if ($seg === '') continue;
        [$n, $v] = array_pad(explode('=', $seg, 2), 2, '');
        $pairs[] = [rawurlencode(rawurldecode($n)), rawurlencode(rawurldecode($v))]; // rawurldecode 不把 + 当空格
    }
    usort($pairs, fn($a, $b) => strcmp($a[0], $b[0]) ?: strcmp($a[1], $b[1]));
    return implode('&', array_map(fn($p) => $p[0] . '=' . $p[1], $pairs));
}

function sy_authorization(string $ak, string $secret, string $method, string $path, string $query = '',
                          string $contentType = '', string $operator = '', string $body = ''): string {
    $ts = time();
    $nonce = bin2hex(random_bytes(16));
    $toSign = implode("\n", ['SY-HMAC-SHA256', $ts, $nonce, strtoupper($method), $path, sy_canonical_query($query),
        $contentType, $operator, hash('sha256', $body)]);
    $sig = hash_hmac('sha256', $toSign, $secret);
    return "SY-HMAC-SHA256 Credential=$ak, Timestamp=$ts, Nonce=$nonce, Signature=$sig";
}
```

:::

## 测试向量

写完签名代码后，用固定的时间戳和 Nonce 跑下面这组输入，**待签字符串和签名必须逐字符一致**。完整向量（4 组签名、10 组查询串、Webhook 验签）在 [signature-test-vectors.json](/shenyun/open/signature-test-vectors.json)，官方 SDK 和服务端都用它做单测。

| 输入 | 值 |
|---|---|
| Secret | `sy_sk_test_4f7wZ0bq9V1sXcR2mN8kLp3TyU6eHj5aGd0oQiWv` |
| 方法 / 路径 | `POST` `/open/v1/members/mb_1xyz/coupons` |
| 原始查询串 | `b=2&a=1&a=0` |
| Content-Type | `application/json` |
| X-Sy-Operator | `%E5%90%89%E7%A5%A5%E7%89%A9`（「吉祥物」编码后） |
| Timestamp / Nonce | `1796035200` / `6f1c0e2a9b7d4c3e8f0a1b2c` |
| 请求体 | `{"templateId":"ctpl_1AbC","count":1,"outBizNo":"CDK-8K2D-77QX-1","reason":"吉祥物每日互动 CDK 兑换"}` |

期望的待签字符串：

<!--@include: ../.generated/vector-1.md-->

## 常见错误

- 路径漏了 `/open/v1`，或者签的是完整 URL。
- 查询串用了解析后的对象重建，顺序 / 编码和规范化结果不一致；或把 `+` 当成了空格。
- 签名后 HTTP 库又改了请求体（重新序列化 JSON、改了键顺序、加了 BOM / 换行）。
- 重试时复用了上一次的 Nonce → `NONCE_REUSED`。**每次发送都重新签名**，但业务单号保持不变。
- 服务器时钟不准 → `TIMESTAMP_EXPIRED`，开启 NTP。
