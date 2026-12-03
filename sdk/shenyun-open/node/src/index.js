// 神运开放平台 Node.js SDK（零依赖，Node 18+）。文档：https://docs.byteforge.cn/shenyun/open/sdk
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const DEFAULT_BASE_URL = "https://api.sybb.pw/open/v1";
const SCHEME = "SY-HMAC-SHA256";
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

/** 严格编码：只保留 A-Za-z0-9-._~，其余 UTF-8 字节 %XX（大写） */
export function encode(s) {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function decode(s) {
  try {
    return decodeURIComponent(s); // + 保持为字面加号
  } catch {
    throw new TypeError(`查询串编码不正确：${s}`);
  }
}

/** 规范化查询串（https://docs.byteforge.cn/shenyun/open/guide/signature#规范化查询串） */
export function canonicalQuery(raw) {
  if (!raw) return "";
  const pairs = [];
  for (const seg of raw.split("&")) {
    if (!seg) continue;
    const i = seg.indexOf("=");
    pairs.push([encode(decode(i < 0 ? seg : seg.slice(0, i))), encode(decode(i < 0 ? "" : seg.slice(i + 1)))]);
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  pairs.sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]));
  return pairs.map(([n, v]) => `${n}=${v}`).join("&");
}

/** 由参数对象构造查询串（值为 null / undefined 的跳过，数组展开为重复参数） */
export function buildQuery(params) {
  if (!params) return "";
  const parts = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    for (const item of Array.isArray(v) ? v : [v]) parts.push(`${encode(k)}=${encode(item instanceof Date ? item.toISOString() : String(item))}`);
  }
  return parts.join("&");
}

export function sha256Hex(data) {
  return createHash("sha256").update(data ?? "").digest("hex");
}

export function stringToSign({ timestamp, nonce, method, path, query = "", contentType = "", operator = "", body = "" }) {
  return [SCHEME, String(timestamp), nonce, method.toUpperCase(), path, canonicalQuery(query), contentType ?? "", operator ?? "", sha256Hex(body)].join("\n");
}

/** 计算 Authorization 头 */
export function authorization({ accessKeyId, secret, timestamp = Math.floor(Date.now() / 1000), nonce = randomBytes(16).toString("hex"), ...req }) {
  const signature = createHmac("sha256", secret).update(stringToSign({ timestamp, nonce, ...req })).digest("hex");
  return `${SCHEME} Credential=${accessKeyId}, Timestamp=${timestamp}, Nonce=${nonce}, Signature=${signature}`;
}

/** Webhook 签名：v1=hex(HMAC-SHA256(whsec, timestamp + "." + 原始请求体)) */
export function webhookSignature(secret, timestamp, rawBody) {
  return "v1=" + createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex");
}

export class SyOpenError extends Error {
  constructor(status, body, headers) {
    const err = body && body.error ? body.error : {};
    super(err.message || `HTTP ${status}`);
    this.name = "SyOpenError";
    this.status = status;
    this.code = err.code || (status ? `HTTP_${status}` : "NETWORK_ERROR");
    this.requestId = err.requestId || headers?.get?.("x-request-id") || null;
    this.details = err.details || null;
    this.retryAfter = Number(headers?.get?.("retry-after")) || null;
    this.body = body;
  }
}

export class SyWebhookError extends Error {}

/**
 * 校验 Webhook 并返回解析后的事件；失败抛 SyWebhookError。
 * @param rawBody   原始请求体（Buffer 或字符串，不要先 JSON.parse）
 * @param headers   请求头（对象或 Headers）
 */
export function verifyWebhook(rawBody, headers, secret, { toleranceSeconds = 300, now = Date.now() } = {}) {
  const get = (h) => (typeof headers.get === "function" ? headers.get(h) : headers[h] ?? headers[h.toLowerCase()]);
  const ts = get("X-Sy-Timestamp") ?? get("x-sy-timestamp");
  const header = get("X-Sy-Signature") ?? get("x-sy-signature") ?? "";
  if (!ts || Math.abs(now / 1000 - Number(ts)) > toleranceSeconds) throw new SyWebhookError("时间戳缺失或超出允许范围");
  const expected = Buffer.from(webhookSignature(secret, ts, rawBody));
  const ok = String(header).split(",").some((s) => {
    const given = Buffer.from(s.trim());
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) throw new SyWebhookError("签名不正确");
  return JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SyOpenClient {
  /**
   * @param {object} o
   * @param {string} o.accessKeyId
   * @param {string} o.secret
   * @param {string} [o.baseUrl]
   * @param {number} [o.maxRetries]  网络错误 / 429 / 5xx 的重试次数（每次重新签名，请求体不变 → 业务单号保证不重复执行）
   * @param {number} [o.timeoutMs]
   * @param {typeof fetch} [o.fetch]
   */
  constructor({ accessKeyId, secret, baseUrl = DEFAULT_BASE_URL, maxRetries = 3, timeoutMs = 10_000, fetch: f = globalThis.fetch } = {}) {
    if (!accessKeyId || !secret) throw new TypeError("accessKeyId 和 secret 必填");
    const url = new URL(baseUrl);
    this.origin = url.origin;
    this.basePath = url.pathname.replace(/\/$/, "");
    Object.defineProperty(this, "secret", { value: secret, enumerable: false });
    this.accessKeyId = accessKeyId;
    this.maxRetries = maxRetries;
    this.timeoutMs = timeoutMs;
    this.fetch = f;
    this.lastResponse = null;
  }

  get(path, query, options) { return this.request("GET", path, { query, ...options }); }
  post(path, body, options) { return this.request("POST", path, { body, ...options }); }
  patch(path, body, options) { return this.request("PATCH", path, { body, ...options }); }
  del(path, options) { return this.request("DELETE", path, options); }

  verifyWebhook(rawBody, headers, secret, options) { return verifyWebhook(rawBody, headers, secret, options); }

  /**
   * 上传文件（图片 / PDF，≤ 10 MB），返回 { fileId, contentType, sizeBytes, sha256, createdAt }。
   * @param {Uint8Array} content 文件原始字节（如 fs.readFileSync 的结果）
   * @param {object} o
   * @param {string} o.contentType image/jpeg | image/png | image/webp | application/pdf
   * @param {string} [o.filename]
   */
  upload(content, { contentType, filename, ...options } = {}) {
    if (!(content instanceof Uint8Array)) throw new TypeError("content 须为 Buffer / Uint8Array");
    if (!contentType) throw new TypeError("contentType 必填");
    return this.request("POST", "/files", { body: content, contentType, query: filename ? { filename } : undefined, ...options });
  }

  /**
   * @param {string} method
   * @param {string} path      如 "/members/mb_xxx/coupons"（可带 ?查询串；不含 /open/v1 前缀）
   * @param {object} [o]
   * @param {object} [o.query] 查询参数对象
   * @param {any}    [o.body]  对象（序列化一次，签名与发送用同一字符串）、已序列化的字符串，或二进制（Buffer / Uint8Array，配合 contentType）
   * @param {string} [o.contentType] 二进制请求体的类型（JSON 请求体不用填）
   * @param {string} [o.operator] 操作人（自动 UTF-8 百分号编码）
   * @param {string} [o.requestId] 自己的请求号（X-Request-Id）
   */
  async request(method, path, { query, body, operator, requestId, contentType: binaryType } = {}) {
    let [p, rawQuery = ""] = path.split("?");
    const extra = buildQuery(query);
    rawQuery = [rawQuery, extra].filter(Boolean).join("&");
    const fullPath = this.basePath + (p.startsWith("/") ? p : "/" + p);
    const binary = body instanceof Uint8Array;
    const payload = body === undefined || body === null ? "" : binary || typeof body === "string" ? body : JSON.stringify(body);
    const contentType = binary ? binaryType || "application/octet-stream" : payload ? "application/json" : "";
    const op = operator ? encode(operator) : "";
    const url = this.origin + fullPath + (rawQuery ? "?" + rawQuery : "");

    for (let attempt = 0; ; attempt++) {
      const headers = {
        Authorization: authorization({ accessKeyId: this.accessKeyId, secret: this.secret, method, path: fullPath, query: rawQuery, contentType, operator: op, body: payload }),
        Accept: "application/json",
      };
      if (contentType) headers["Content-Type"] = contentType;
      if (op) headers["X-Sy-Operator"] = op;
      if (requestId) headers["X-Request-Id"] = requestId;
      let res, text;
      try {
        res = await this.fetch(url, { method, headers, body: payload.length ? payload : undefined, signal: AbortSignal.timeout(this.timeoutMs) });
        text = await res.text();
      } catch (e) {
        if (attempt < this.maxRetries) { await sleep(backoff(attempt)); continue; }
        const err = new SyOpenError(0, null, null);
        err.message = `网络错误：${e.message}`;
        err.cause = e;
        throw err;
      }
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      this.lastResponse = { status: res.status, headers: res.headers, requestId: res.headers.get("x-request-id"), replayed: res.headers.get("x-sy-replayed") === "true" };
      if (res.ok) return data;
      const code = data?.error?.code;
      const retryable = RETRYABLE_STATUS.has(res.status) || code === "TIMESTAMP_EXPIRED" || code === "NONCE_REUSED";
      if (retryable && attempt < this.maxRetries) {
        const ra = Number(res.headers.get("retry-after"));
        await sleep(ra > 0 ? Math.min(ra, 60) * 1000 : backoff(attempt));
        continue;
      }
      throw new SyOpenError(res.status, data, res.headers);
    }
  }
}

function backoff(attempt) {
  const base = Math.min(1000 * 2 ** attempt, 30_000);
  return base / 2 + Math.random() * (base / 2);
}
