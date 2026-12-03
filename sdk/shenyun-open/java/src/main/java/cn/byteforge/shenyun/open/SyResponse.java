package cn.byteforge.shenyun.open;

import java.net.http.HttpHeaders;

/** 2xx 响应：{@link #body()} 是 JSON 字符串，用你习惯的 JSON 库解析 */
public final class SyResponse {

    private final int status;
    private final String body;
    private final HttpHeaders headers;

    SyResponse(int status, String body, HttpHeaders headers) {
        this.status = status;
        this.body = body;
        this.headers = headers;
    }

    public int status() {
        return status;
    }

    public String body() {
        return body;
    }

    public HttpHeaders headers() {
        return headers;
    }

    public String requestId() {
        return headers.firstValue("X-Request-Id").orElse(null);
    }

    /** 同一个业务单号的重复请求：返回的是首次操作的当前状态，不要再触发你这边的副作用 */
    public boolean replayed() {
        return "true".equals(headers.firstValue("X-Sy-Replayed").orElse(null));
    }
}
