import type { OperationDefinition } from "./openapi.js";

export interface LevelClientOptions {
  apiKey?: string | undefined;
  baseUrl?: string | undefined;
  timeoutMs?: number | undefined;
  fetch?: typeof globalThis.fetch | undefined;
}

export interface LevelResponse {
  status: number;
  statusText: string;
  data: unknown;
}

export class LevelApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "LevelApiError";
  }
}

function positiveTimeout(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 30_000;
}

function responseBody(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export class LevelClient {
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: LevelClientOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.LEVEL_API_KEY;
    this.baseUrl = (options.baseUrl ?? process.env.LEVEL_API_BASE_URL ?? "https://api.level.io")
      .replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? positiveTimeout(process.env.LEVEL_API_TIMEOUT_MS);
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  async call(operation: OperationDefinition, args: Record<string, unknown>): Promise<LevelResponse> {
    if (operation.requiresApiKey && !this.apiKey) {
      throw new LevelApiError(
        "LEVEL_API_KEY is required for this Level API operation. Configure it in the MCP server environment.",
      );
    }

    let requestPath = operation.path;
    for (const parameter of operation.parameters.filter((item) => item.in === "path")) {
      const value = args[parameter.name];
      if (value === undefined || value === null || value === "") {
        throw new LevelApiError(`Missing required path parameter: ${parameter.name}`);
      }
      requestPath = requestPath.replace(`{${parameter.name}}`, encodeURIComponent(String(value)));
    }

    const url = new URL(requestPath, `${this.baseUrl}/`);
    for (const parameter of operation.parameters.filter((item) => item.in === "query")) {
      const value = args[parameter.name];
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) url.searchParams.append(parameter.name, String(item));
      } else {
        url.searchParams.set(parameter.name, value === null ? "null" : String(value));
      }
    }

    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.apiKey) headers.Authorization = this.apiKey;

    let body: string | undefined;
    if (operation.hasRequestBody) {
      let bodyValue: unknown;
      if (operation.bodyUsesWrapper) {
        bodyValue = args.body;
      } else {
        const parameterNames = new Set(operation.parameters.map((parameter) => parameter.name));
        const selectedNames = operation.bodyAllowsAdditionalProperties
          ? Object.keys(args).filter((name) => !parameterNames.has(name))
          : operation.bodyPropertyNames;
        const bodyObject = Object.fromEntries(
          selectedNames
            .filter((name) => args[name] !== undefined)
            .map((name) => [name, args[name]]),
        );
        if (operation.requestBodyRequired || Object.keys(bodyObject).length > 0) bodyValue = bodyObject;
      }
      if (bodyValue !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(bodyValue);
      }
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: operation.method,
        headers,
        ...(body === undefined ? {} : { body }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new LevelApiError(`Level API request failed: ${message}`);
    }

    const data = responseBody(await response.text());
    if (!response.ok) {
      const detail = typeof data === "string" ? data : JSON.stringify(data);
      throw new LevelApiError(
        `Level API returned ${response.status} ${response.statusText}${detail ? `: ${detail}` : ""}`,
        response.status,
        data,
      );
    }
    return { status: response.status, statusText: response.statusText, data };
  }
}
