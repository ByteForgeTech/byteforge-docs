# 神运开放平台 Java SDK

零依赖（JDK 11+ `java.net.http`）。文档：https://docs.byteforge.cn/shenyun/open/sdk

```java
SyOpenClient sy = SyOpenClient.builder().accessKeyId(System.getenv("SY_AK")).secret(System.getenv("SY_SECRET")).build();
SyResponse me = sy.get("/me");
```

测试（签名向量与服务端、Node SDK 共用 `../../../public/shenyun/open/signature-test-vectors.json`）：`mvn test`
