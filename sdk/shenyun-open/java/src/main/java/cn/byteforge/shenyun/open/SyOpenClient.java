package cn.byteforge.shenyun.open;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 神运开放平台客户端：签名、重试、错误。线程安全，全局复用一个实例。
 * <p>
 * 网络错误、429、5xx（以及时间戳 / Nonce 类 401）自动重试：每次重新签名、请求体原样不变——写接口靠业务单号保证不重复执行。
 */
public final class SyOpenClient {

    public static final String DEFAULT_BASE_URL = "https://api.sybb.pw/open/v1";
    private static final Set<Integer> RETRYABLE = Set.of(429, 500, 502, 503, 504);
    private static final Pattern CODE = Pattern.compile("\"code\"\\s*:\\s*\"([A-Z0-9_]+)\"");
    private static final Pattern MESSAGE = Pattern.compile("\"message\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");

    private final String accessKeyId;
    private final String secret;
    private final URI base;
    private final int maxRetries;
    private final Duration timeout;
    private final HttpClient http;
    private final Clock clock;

    interface Clock {
        long nowSeconds();

        void sleep(long millis) throws InterruptedException;
    }

    private SyOpenClient(Builder b) {
        this.accessKeyId = Objects.requireNonNull(b.accessKeyId, "accessKeyId");
        this.secret = Objects.requireNonNull(b.secret, "secret");
        String url = b.baseUrl.endsWith("/") ? b.baseUrl.substring(0, b.baseUrl.length() - 1) : b.baseUrl;
        this.base = URI.create(url);
        this.maxRetries = b.maxRetries;
        this.timeout = b.timeout;
        this.http = b.httpClient != null ? b.httpClient
            : HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).version(HttpClient.Version.HTTP_1_1).build();
        this.clock = b.clock != null ? b.clock : new Clock() {
            @Override
            public long nowSeconds() {
                return System.currentTimeMillis() / 1000;
            }

            @Override
            public void sleep(long millis) throws InterruptedException {
                Thread.sleep(millis);
            }
        };
    }

    public static Builder builder() {
        return new Builder();
    }

    public SyResponse get(String path) {
        return request("GET", path, null, null, Options.NONE);
    }

    public SyResponse get(String path, Map<String, ?> query) {
        return request("GET", path, query, null, Options.NONE);
    }

    public SyResponse post(String path, String jsonBody) {
        return request("POST", path, null, jsonBody, Options.NONE);
    }

    public SyResponse post(String path, String jsonBody, Options options) {
        return request("POST", path, null, jsonBody, options);
    }

    /**
     * 上传文件（图片 / PDF，≤ 10 MB），响应体是 {@code {"fileId": "file_…", ...}}。
     *
     * @param contentType image/jpeg、image/png、image/webp、application/pdf
     * @param filename    可空
     */
    public SyResponse upload(byte[] content, String contentType, String filename) {
        Objects.requireNonNull(content, "content");
        Objects.requireNonNull(contentType, "contentType");
        return send("POST", "/files", filename == null ? null : Map.of("filename", filename), content, contentType, Options.NONE);
    }

    public SyResponse patch(String path, String jsonBody) {
        return request("PATCH", path, null, jsonBody, Options.NONE);
    }

    public SyResponse delete(String path) {
        return request("DELETE", path, null, null, Options.NONE);
    }

    /**
     * @param path     如 {@code /members/mb_xxx/coupons}（不含 /open/v1；可带 ?查询串）
     * @param query    查询参数（值为 null 的跳过），SDK 负责严格编码
     * @param jsonBody 请求体 JSON 字符串（原样签名、原样发送）；没有传 null
     */
    public SyResponse request(String method, String path, Map<String, ?> query, String jsonBody, Options options) {
        byte[] body = jsonBody == null ? new byte[0] : jsonBody.getBytes(StandardCharsets.UTF_8);
        return send(method, path, query, body, body.length > 0 ? "application/json" : null, options);
    }

    private SyResponse send(String method, String path, Map<String, ?> query, byte[] body, String contentType, Options options) {
        String p = path;
        String rawQuery = "";
        int q = p.indexOf('?');
        if (q >= 0) {
            rawQuery = p.substring(q + 1);
            p = p.substring(0, q);
        }
        String extra = buildQuery(query);
        rawQuery = rawQuery.isEmpty() ? extra : extra.isEmpty() ? rawQuery : rawQuery + "&" + extra;
        String fullPath = base.getRawPath() + (p.startsWith("/") ? p : "/" + p);
        String operator = options.operator == null ? null : SyOpenSigner.encode(options.operator);
        URI uri = URI.create(base.getScheme() + "://" + base.getRawAuthority() + fullPath + (rawQuery.isEmpty() ? "" : "?" + rawQuery));

        for (int attempt = 0; ; attempt++) {
            long ts = clock.nowSeconds();
            String nonce = SyOpenSigner.newNonce();
            String sig = SyOpenSigner.sign(secret, SyOpenSigner.stringToSign(ts, nonce, method, fullPath, rawQuery, contentType, operator, body));
            HttpRequest.Builder rb = HttpRequest.newBuilder(uri).timeout(timeout)
                .header("Authorization", SyOpenSigner.authorization(accessKeyId, ts, nonce, sig))
                .header("Accept", "application/json")
                .method(method, body.length == 0 ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofByteArray(body));
            if (contentType != null) {
                rb.header("Content-Type", contentType);
            }
            if (operator != null) {
                rb.header("X-Sy-Operator", operator);
            }
            if (options.requestId != null) {
                rb.header("X-Request-Id", options.requestId);
            }
            HttpResponse<String> resp;
            try {
                resp = http.send(rb.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            } catch (IOException e) {
                if (attempt < maxRetries) {
                    pause(backoff(attempt));
                    continue;
                }
                throw new SyOpenException(0, "NETWORK_ERROR", "网络错误：" + e.getMessage(), null, null, e);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new SyOpenException(0, "NETWORK_ERROR", "请求被中断", null, null, e);
            }
            int status = resp.statusCode();
            if (status >= 200 && status < 300) {
                return new SyResponse(status, resp.body(), resp.headers());
            }
            String text = resp.body();
            String code = resp.headers().firstValue("X-Sy-Error-Code").orElseGet(() -> find(CODE, text, "HTTP_" + status));
            boolean retryable = RETRYABLE.contains(status) || "TIMESTAMP_EXPIRED".equals(code) || "NONCE_REUSED".equals(code);
            if (retryable && attempt < maxRetries) {
                long retryAfter = resp.headers().firstValue("Retry-After").map(SyOpenClient::parseLong).orElse(-1L);
                pause(retryAfter > 0 ? Math.min(retryAfter, 60) * 1000 : backoff(attempt));
                continue;
            }
            throw new SyOpenException(status, code, unescape(find(MESSAGE, text, "HTTP " + status)),
                resp.headers().firstValue("X-Request-Id").orElse(null), text, null);
        }
    }

    static String buildQuery(Map<String, ?> query) {
        if (query == null || query.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, ?> e : query.entrySet()) {
            Object v = e.getValue();
            if (v == null) {
                continue;
            }
            Iterable<?> items = v instanceof Iterable<?> ? (Iterable<?>) v : java.util.List.of(v);
            for (Object item : items) {
                if (sb.length() > 0) {
                    sb.append('&');
                }
                sb.append(SyOpenSigner.encode(e.getKey())).append('=').append(SyOpenSigner.encode(String.valueOf(item)));
            }
        }
        return sb.toString();
    }

    private void pause(long millis) {
        try {
            clock.sleep(millis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new SyOpenException(0, "NETWORK_ERROR", "请求被中断", null, null, e);
        }
    }

    private static long backoff(int attempt) {
        long base = Math.min(1000L << Math.min(attempt, 5), 30_000L);
        return base / 2 + ThreadLocalRandom.current().nextLong(base / 2 + 1);
    }

    private static String find(Pattern p, String text, String fallback) {
        if (text == null) {
            return fallback;
        }
        Matcher m = p.matcher(text);
        return m.find() ? m.group(1) : fallback;
    }

    private static String unescape(String s) {
        return s.replace("\\\"", "\"").replace("\\\\", "\\");
    }

    private static Long parseLong(String s) {
        try {
            return Long.parseLong(s.trim());
        } catch (NumberFormatException e) {
            return -1L;
        }
    }

    /** 单次请求的可选项 */
    public static final class Options {
        static final Options NONE = new Options(null, null);
        final String operator;
        final String requestId;

        private Options(String operator, String requestId) {
            this.operator = operator;
            this.requestId = requestId;
        }

        /** 操作人（如客服名字，1~20 字），店铺后台显示为「开放平台 · 应用名 · 操作人」；SDK 负责 UTF-8 百分号编码 */
        public static Options operator(String operator) {
            return new Options(operator, null);
        }

        public Options requestId(String requestId) {
            return new Options(operator, requestId);
        }
    }

    public static final class Builder {
        private String accessKeyId;
        private String secret;
        private String baseUrl = DEFAULT_BASE_URL;
        private int maxRetries = 3;
        private Duration timeout = Duration.ofSeconds(10);
        private HttpClient httpClient;
        private Clock clock;

        public Builder accessKeyId(String v) {
            this.accessKeyId = v;
            return this;
        }

        public Builder secret(String v) {
            this.secret = v;
            return this;
        }

        public Builder baseUrl(String v) {
            this.baseUrl = v;
            return this;
        }

        public Builder maxRetries(int v) {
            this.maxRetries = v;
            return this;
        }

        public Builder timeout(Duration v) {
            this.timeout = v;
            return this;
        }

        public Builder httpClient(HttpClient v) {
            this.httpClient = v;
            return this;
        }

        Builder clock(Clock v) {
            this.clock = v;
            return this;
        }

        public SyOpenClient build() {
            return new SyOpenClient(this);
        }
    }

    @Override
    public String toString() {
        return "SyOpenClient{" + base + ", " + accessKeyId + "}";
    }
}
