package cn.byteforge.shenyun.open;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 与服务端、Node SDK、文档签名页共用同一份测试向量 */
class SyOpenSignerTest {

    static JsonNode vectors() throws Exception {
        return new ObjectMapper().readTree(Files.readString(Path.of("../../../public/shenyun/open/signature-test-vectors.json")));
    }

    static String text(JsonNode n) {
        return n == null || n.isNull() ? null : n.asText();
    }

    @Test
    void signingVectors() throws Exception {
        JsonNode v = vectors();
        for (JsonNode c : v.path("signing")) {
            String name = c.path("name").asText();
            assertEquals(c.path("canonicalQuery").asText(), SyOpenSigner.canonicalQuery(text(c.get("query"))), name);
            byte[] body = c.path("body").asText().getBytes(StandardCharsets.UTF_8);
            assertEquals(c.path("bodySha256").asText(), SyOpenSigner.sha256Hex(body), name);
            String sts = SyOpenSigner.stringToSign(c.path("timestamp").asLong(), c.path("nonce").asText(), c.path("method").asText(),
                c.path("path").asText(), text(c.get("query")), text(c.get("contentType")), text(c.get("operator")), body);
            assertEquals(c.path("stringToSign").asText(), sts, name);
            String sig = SyOpenSigner.sign(v.path("secret").asText(), sts);
            assertEquals(c.path("signature").asText(), sig, name);
            assertEquals(c.path("authorization").asText(),
                SyOpenSigner.authorization(v.path("accessKeyId").asText(), c.path("timestamp").asLong(), c.path("nonce").asText(), sig), name);
        }
    }

    @Test
    void canonicalQueryVectors() throws Exception {
        JsonNode v = vectors();
        for (JsonNode c : v.path("canonicalQuery")) {
            assertEquals(c.path("canonical").asText(), SyOpenSigner.canonicalQuery(c.path("raw").asText()), c.path("raw").asText());
        }
        for (JsonNode c : v.path("canonicalQueryInvalid")) {
            assertThrows(IllegalArgumentException.class, () -> SyOpenSigner.canonicalQuery(c.asText()), c.asText());
        }
    }

    @Test
    void webhookVectors() throws Exception {
        for (JsonNode c : vectors().path("webhook")) {
            byte[] body = c.path("body").asText().getBytes(StandardCharsets.UTF_8);
            String ts = c.path("timestamp").asText();
            assertEquals(c.path("signature").asText(), SyWebhook.signature(c.path("secret").asText(), ts, body));
            long now = Long.parseLong(ts);
            assertTrue(SyWebhook.verify(c.path("secret").asText(), ts, body, "v1=bad, " + c.path("signature").asText(), now, 300));
            assertFalse(SyWebhook.verify(c.path("secret").asText(), ts, body, c.path("signature").asText(), now + 301, 300));
            assertFalse(SyWebhook.verify("whsec_other", ts, body, c.path("signature").asText(), now, 300));
        }
    }
}
