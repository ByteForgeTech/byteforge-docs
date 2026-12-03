package cn.byteforge.shenyun.open;

/**
 * 开放接口返回非 2xx（或网络失败且重试用尽）。程序按 {@link #getCode()} 判断，见 https://docs.byteforge.cn/shenyun/open/reference/errors 。
 */
public class SyOpenException extends RuntimeException {

    private final int status;
    private final String code;
    private final String requestId;
    private final String body;

    public SyOpenException(int status, String code, String message, String requestId, String body, Throwable cause) {
        super(message, cause);
        this.status = status;
        this.code = code;
        this.requestId = requestId;
        this.body = body;
    }

    /** HTTP 状态；网络失败为 0 */
    public int getStatus() {
        return status;
    }

    /** 错误码，如 INSUFFICIENT_BALANCE；网络失败为 NETWORK_ERROR */
    public String getCode() {
        return code;
    }

    public String getRequestId() {
        return requestId;
    }

    /** 原始响应体（JSON，含 error.details），用你习惯的 JSON 库解析 */
    public String getBody() {
        return body;
    }
}
