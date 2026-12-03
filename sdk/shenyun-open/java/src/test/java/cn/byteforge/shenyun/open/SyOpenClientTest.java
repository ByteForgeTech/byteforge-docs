package cn.byteforge.shenyun.open;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 用本地 HTTP 服务端按文档规则验签，确认客户端发出的请求能通过服务端校验，并覆盖重试与错误 */
class SyOpenClientTest {

    static final String AK = "ak_ClientTest0001";
    static final String SK = "sy_sk_test_ClientTestSecretClientTestSecret";
    static final Pattern AUTH = Pattern.compile("SY-HMAC-SHA256 Credential=(\\S+), Timestamp=(\\d+), Nonce=(\\S+), Signature=([0-9a-f]{64})");

    HttpServer server;
    final Deque<int[]> plan = new ArrayDeque<>();
    final List<Map<String, String>> seen = new ArrayList<>();
    SyOpenClient client;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            byte[] body = ex.getRequestBody().readAllBytes();
            Map<String, String> r = new LinkedHashMap<>();
            r.put("method", ex.getRequestMethod());
            r.put("path", ex.getRequestURI().getRawPath());
            r.put("query", ex.getRequestURI().getRawQuery());
            r.put("body", new String(body, StandardCharsets.ISO_8859_1));
            r.put("operator", ex.getRequestHeaders().getFirst("X-Sy-Operator"));
            r.put("contentType", ex.getRequestHeaders().getFirst("Content-Type"));
            Matcher m = AUTH.matcher(String.valueOf(ex.getRequestHeaders().getFirst("Authorization")));
            boolean valid = m.matches() && m.group(1).equals(AK) && SyOpenSigner.sign(SK, SyOpenSigner.stringToSign(Long.parseLong(m.group(2)),
                m.group(3), r.get("method"), r.get("path"), r.get("query"), r.get("contentType"), r.get("operator"), body)).equals(m.group(4));
            r.put("nonce", m.matches() ? m.group(3) : null);
            seen.add(r);
            int[] step = plan.isEmpty() ? new int[]{200} : plan.poll();
            int status = valid ? step[0] : 401;
            String resp = status == 200 ? "{\"ok\":true}"
                : "{\"error\":{\"code\":\"" + (valid ? (status == 409 ? "INSUFFICIENT_BALANCE" : "TEMPORARILY_UNAVAILABLE") : "SIGNATURE_INVALID")
                + "\",\"message\":\"储值余额不足\",\"requestId\":\"rq1\"}}";
            if (status == 200 && step.length > 1) {
                ex.getResponseHeaders().add("X-Sy-Replayed", "true");
            }
            if (status == 503) {
                ex.getResponseHeaders().add("Retry-After", "1");
            }
            ex.getResponseHeaders().add("X-Request-Id", "rq1");
            byte[] out = resp.getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(status, out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        server.start();
        client = SyOpenClient.builder().accessKeyId(AK).secret(SK)
            .baseUrl("http://127.0.0.1:" + server.getAddress().getPort() + "/open/v1")
            .clock(new SyOpenClient.Clock() {
                @Override
                public long nowSeconds() {
                    return System.currentTimeMillis() / 1000;
                }

                @Override
                public void sleep(long millis) {
                }
            })
            .build();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void signedRequestsPassServerVerification() {
        SyResponse r = client.get("/orders", Map.of("updatedAfter", "2026-11-30T20:00:00+08:00"));
        assertEquals(200, r.status());
        assertEquals("updatedAfter=2026-11-30T20%3A00%3A00%2B08%3A00", seen.get(0).get("query"));

        r = client.post("/members/mb_1/coupons", "{\"outBizNo\":\"A\",\"reason\":\"中文\"}", SyOpenClient.Options.operator("小美"));
        assertEquals(200, r.status());
        assertEquals("%E5%B0%8F%E7%BE%8E", seen.get(1).get("operator"));
        assertEquals("/open/v1/members/mb_1/coupons", seen.get(1).get("path"));
    }

    @Test
    void retriesWithSameBodyAndFreshSignature() {
        plan.add(new int[]{503});
        plan.add(new int[]{500});
        plan.add(new int[]{200, 1});
        SyResponse r = client.post("/orders", "{\"outOrderNo\":\"TB-1\"}");
        assertEquals(200, r.status());
        assertTrue(r.replayed());
        assertEquals(3, seen.size());
        Set<String> bodies = new HashSet<>();
        Set<String> nonces = new HashSet<>();
        seen.forEach(s -> {
            bodies.add(s.get("body"));
            nonces.add(s.get("nonce"));
        });
        assertEquals(1, bodies.size());
        assertEquals(3, nonces.size());
    }

    @Test
    void businessErrorsAreNotRetried() {
        plan.add(new int[]{409});
        SyOpenException e = assertThrows(SyOpenException.class, () -> client.post("/orders", "{\"outOrderNo\":\"TB-2\"}"));
        assertEquals(409, e.getStatus());
        assertEquals("INSUFFICIENT_BALANCE", e.getCode());
        assertEquals("储值余额不足", e.getMessage());
        assertEquals("rq1", e.getRequestId());
        assertEquals(1, seen.size());
    }

    @Test
    void uploadSignsRawBytes() {
        byte[] png = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, (byte) 0xFF, 0};
        SyResponse r = client.upload(png, "image/png", "身份证.png");
        assertEquals(200, r.status(), "服务端按原始字节验签通过");
        assertEquals("image/png", seen.get(0).get("contentType"));
        assertEquals("filename=%E8%BA%AB%E4%BB%BD%E8%AF%81.png", seen.get(0).get("query"));
        assertEquals(new String(png, StandardCharsets.ISO_8859_1), seen.get(0).get("body"), "二进制原样发送");
    }

    @Test
    void wrongSecretIsRejectedByServer() {
        SyOpenClient bad = SyOpenClient.builder().accessKeyId(AK).secret("sy_sk_test_wrong").maxRetries(0)
            .baseUrl("http://127.0.0.1:" + server.getAddress().getPort() + "/open/v1").build();
        SyOpenException e = assertThrows(SyOpenException.class, () -> bad.get("/me"));
        assertEquals("SIGNATURE_INVALID", e.getCode());
    }
}
