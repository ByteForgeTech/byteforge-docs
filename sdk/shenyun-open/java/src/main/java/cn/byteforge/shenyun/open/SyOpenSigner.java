package cn.byteforge.shenyun.open;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.ByteArrayOutputStream;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * 神运开放平台请求签名（https://docs.byteforge.cn/shenyun/open/guide/signature）。无状态、线程安全。
 */
public final class SyOpenSigner {

    public static final String SCHEME = "SY-HMAC-SHA256";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private SyOpenSigner() {
    }

    /** 待签字符串（9 行，LF 分隔，末尾无换行） */
    public static String stringToSign(long timestamp, String nonce, String method, String path, String rawQuery, String contentType,
                                      String operator, byte[] body) {
        return String.join("\n", SCHEME, Long.toString(timestamp), nonce, method.toUpperCase(Locale.ROOT), path,
            canonicalQuery(rawQuery), nz(contentType), nz(operator), sha256Hex(body == null ? new byte[0] : body));
    }

    public static String sign(String secret, String stringToSign) {
        return hex(hmac(secret.getBytes(StandardCharsets.UTF_8), stringToSign.getBytes(StandardCharsets.UTF_8)));
    }

    public static String authorization(String accessKeyId, long timestamp, String nonce, String signature) {
        return SCHEME + " Credential=" + accessKeyId + ", Timestamp=" + timestamp + ", Nonce=" + nonce + ", Signature=" + signature;
    }

    public static String newNonce() {
        byte[] b = new byte[16];
        RANDOM.nextBytes(b);
        return hex(b);
    }

    /**
     * 规范化查询串：按 &amp; 切分（空段忽略）、按第一个 = 切名和值、先解码（+ 是字面加号）再严格编码（十六进制大写）、
     * 按名再按值排序。
     */
    public static String canonicalQuery(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        List<String[]> pairs = new ArrayList<>();
        for (String seg : raw.split("&", -1)) {
            if (seg.isEmpty()) {
                continue;
            }
            int i = seg.indexOf('=');
            pairs.add(new String[]{encode(decode(i < 0 ? seg : seg.substring(0, i))), encode(decode(i < 0 ? "" : seg.substring(i + 1)))});
        }
        pairs.sort(Comparator.<String[], String>comparing(p -> p[0]).thenComparing(p -> p[1]));
        StringBuilder sb = new StringBuilder();
        for (String[] p : pairs) {
            if (sb.length() > 0) {
                sb.append('&');
            }
            sb.append(p[0]).append('=').append(p[1]);
        }
        return sb.toString();
    }

    /** 严格编码：只保留 A-Za-z0-9-._~ */
    public static String encode(String s) {
        StringBuilder sb = new StringBuilder();
        for (byte b : s.getBytes(StandardCharsets.UTF_8)) {
            int c = b & 0xff;
            if (c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '.' || c == '_' || c == '~') {
                sb.append((char) c);
            } else {
                sb.append('%').append(Character.toUpperCase(HEX[c >> 4])).append(Character.toUpperCase(HEX[c & 15]));
            }
        }
        return sb.toString();
    }

    static String decode(String s) {
        if (s.indexOf('%') < 0) {
            return s;
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (int i = 0; i < s.length(); ) {
            char c = s.charAt(i);
            if (c == '%') {
                if (i + 3 > s.length()) {
                    throw new IllegalArgumentException("查询串百分号编码不完整：" + s);
                }
                int hi = Character.digit(s.charAt(i + 1), 16);
                int lo = Character.digit(s.charAt(i + 2), 16);
                if (hi < 0 || lo < 0) {
                    throw new IllegalArgumentException("查询串百分号编码不正确：" + s);
                }
                out.write(hi << 4 | lo);
                i += 3;
            } else {
                byte[] bytes = String.valueOf(c).getBytes(StandardCharsets.UTF_8);
                if (Character.isHighSurrogate(c) && i + 1 < s.length()) {
                    bytes = s.substring(i, i + 2).getBytes(StandardCharsets.UTF_8);
                    i++;
                }
                out.write(bytes, 0, bytes.length);
                i++;
            }
        }
        try {
            return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(java.nio.ByteBuffer.wrap(out.toByteArray())).toString();
        } catch (CharacterCodingException e) {
            throw new IllegalArgumentException("查询串不是合法的 UTF-8：" + s, e);
        }
    }

    public static String sha256Hex(byte[] data) {
        try {
            return hex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static byte[] hmac(byte[] key, byte[] data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(data);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static String hex(byte[] b) {
        char[] out = new char[b.length * 2];
        for (int i = 0; i < b.length; i++) {
            out[i * 2] = HEX[(b[i] >> 4) & 15];
            out[i * 2 + 1] = HEX[b[i] & 15];
        }
        return new String(out);
    }

    private static String nz(String s) {
        return s == null ? "" : s;
    }
}
