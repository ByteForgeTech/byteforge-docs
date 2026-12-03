package cn.byteforge.shenyun.open;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Webhook 验签（https://docs.byteforge.cn/shenyun/open/guide/webhooks#验签） */
public final class SyWebhook {

    private SyWebhook() {
    }

    /** {@code v1=hex(HMAC-SHA256(whsec, timestamp + "." + 原始请求体))} */
    public static String signature(String secret, String timestamp, byte[] rawBody) {
        byte[] prefix = (timestamp + ".").getBytes(StandardCharsets.UTF_8);
        byte[] data = new byte[prefix.length + rawBody.length];
        System.arraycopy(prefix, 0, data, 0, prefix.length);
        System.arraycopy(rawBody, 0, data, prefix.length, rawBody.length);
        return "v1=" + SyOpenSigner.hex(SyOpenSigner.hmac(secret.getBytes(StandardCharsets.UTF_8), data));
    }

    /**
     * @param rawBody         原始请求体字节（不要先解析成 JSON）
     * @param signatureHeader X-Sy-Signature（轮换期间可能有两个，逗号分隔，任意一个对上即可）
     * @return 签名正确且时间戳在 ±300 秒内
     */
    public static boolean verify(String secret, String timestamp, byte[] rawBody, String signatureHeader) {
        return verify(secret, timestamp, rawBody, signatureHeader, System.currentTimeMillis() / 1000, 300);
    }

    public static boolean verify(String secret, String timestamp, byte[] rawBody, String signatureHeader, long nowSeconds, long toleranceSeconds) {
        if (timestamp == null || signatureHeader == null) {
            return false;
        }
        long ts;
        try {
            ts = Long.parseLong(timestamp.trim());
        } catch (NumberFormatException e) {
            return false;
        }
        if (Math.abs(nowSeconds - ts) > toleranceSeconds) {
            return false;
        }
        byte[] expected = signature(secret, timestamp.trim(), rawBody).getBytes(StandardCharsets.UTF_8);
        boolean ok = false;
        for (String s : signatureHeader.split(",")) {
            ok |= MessageDigest.isEqual(expected, s.trim().getBytes(StandardCharsets.UTF_8));
        }
        return ok;
    }
}
