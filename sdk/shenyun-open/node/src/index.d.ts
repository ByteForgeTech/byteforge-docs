export declare const DEFAULT_BASE_URL: string;
export declare function encode(s: string): string;
export declare function canonicalQuery(raw?: string | null): string;
export declare function buildQuery(params?: Record<string, unknown> | null): string;
export declare function sha256Hex(data: string | Uint8Array): string;
export interface SignInput {
  method: string; path: string; query?: string; contentType?: string; operator?: string; body?: string | Uint8Array;
  timestamp?: number; nonce?: string;
}
export declare function stringToSign(input: SignInput & { timestamp: number; nonce: string }): string;
export declare function authorization(input: SignInput & { accessKeyId: string; secret: string }): string;
export declare function webhookSignature(secret: string, timestamp: string, rawBody: string | Uint8Array): string;

export interface SyEvent<T = Record<string, unknown>> {
  id: string; type: string; apiVersion: "v1"; occurredAt: string;
  source: { kind: "open_app" | "admin" | "app" | "system"; appId?: string }; data: T;
}
export declare class SyWebhookError extends Error {}
export declare function verifyWebhook<T = Record<string, unknown>>(rawBody: string | Uint8Array, headers: Record<string, string | undefined> | Headers,
  secret: string, options?: { toleranceSeconds?: number; now?: number }): SyEvent<T>;

export declare class SyOpenError extends Error {
  status: number; code: string; requestId: string | null; details: Record<string, unknown> | null; retryAfter: number | null; body: unknown;
}

export interface RequestOptions { query?: Record<string, unknown>; body?: unknown; operator?: string; requestId?: string; contentType?: string }
export interface UploadedFile { fileId: string; contentType: string; sizeBytes: number; sha256: string; createdAt: string }
export interface ClientOptions { accessKeyId: string; secret: string; baseUrl?: string; maxRetries?: number; timeoutMs?: number; fetch?: typeof fetch }

export declare class SyOpenClient {
  constructor(options: ClientOptions);
  lastResponse: { status: number; headers: Headers; requestId: string | null; replayed: boolean } | null;
  get<T = any>(path: string, query?: Record<string, unknown>, options?: Omit<RequestOptions, "query" | "body">): Promise<T>;
  post<T = any>(path: string, body?: unknown, options?: Omit<RequestOptions, "query" | "body">): Promise<T>;
  patch<T = any>(path: string, body?: unknown, options?: Omit<RequestOptions, "query" | "body">): Promise<T>;
  del<T = any>(path: string, options?: Omit<RequestOptions, "query" | "body">): Promise<T>;
  request<T = any>(method: string, path: string, options?: RequestOptions): Promise<T>;
  verifyWebhook<T = Record<string, unknown>>(rawBody: string | Uint8Array, headers: Record<string, string | undefined> | Headers, secret: string,
    options?: { toleranceSeconds?: number; now?: number }): SyEvent<T>;
  upload(content: Uint8Array, options: { contentType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf"; filename?: string;
    operator?: string; requestId?: string }): Promise<UploadedFile>;
}
