import { readFile } from "node:fs/promises";
import { Ajv, type ErrorObject, type ValidateFunction } from "ajv";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";
import { LevelApiError, LevelClient, type LevelClientOptions, type LevelResponse } from "./level-client.js";
import { buildOperations, type OpenApiDocument, type OperationDefinition } from "./openapi.js";

export interface LevelMcpServer {
  server: Server;
  operations: OperationDefinition[];
}

async function readDefaultSpec(): Promise<OpenApiDocument> {
  const candidates = [
    new URL("./level-v2-rest-api.json", import.meta.url),
    new URL("../level-v2-rest-api.json", import.meta.url),
  ];
  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      return JSON.parse(await readFile(candidate, "utf8")) as OpenApiDocument;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function validationMessage(errors: ErrorObject[] | null | undefined): string {
  return (errors ?? [])
    .map((error) => `${error.instancePath || "arguments"} ${error.message ?? "is invalid"}`)
    .join("; ");
}

function successResult(response: LevelResponse): CallToolResult {
  if (response.data === undefined) {
    return { content: [{ type: "text", text: `Level API request succeeded (${response.status} ${response.statusText}).` }] };
  }
  const text = typeof response.data === "string"
    ? response.data
    : JSON.stringify(response.data, null, 2);
  const result: CallToolResult = { content: [{ type: "text", text }] };
  if (response.data && typeof response.data === "object" && !Array.isArray(response.data)) {
    result.structuredContent = response.data as Record<string, unknown>;
  }
  return result;
}

function errorResult(error: unknown): CallToolResult {
  const message = error instanceof LevelApiError
    ? error.message
    : error instanceof Error
      ? `Unexpected error: ${error.message}`
      : `Unexpected error: ${String(error)}`;
  return { isError: true, content: [{ type: "text", text: message }] };
}

export async function createLevelMcpServer(
  options: LevelClientOptions & { document?: OpenApiDocument | undefined } = {},
): Promise<LevelMcpServer> {
  const document = options.document ?? await readDefaultSpec();
  const operations = buildOperations(document);
  const operationMap = new Map(operations.map((operation) => [operation.name, operation]));
  const client = new LevelClient(options);
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validators = new Map<string, ValidateFunction>(
    operations.map((operation) => [operation.name, ajv.compile(operation.tool.inputSchema)]),
  );

  const server = new Server(
    { name: "level-mcp", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: operations.map((operation) => operation.tool),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const operation = operationMap.get(request.params.name);
    if (!operation) return errorResult(new LevelApiError(`Unknown tool: ${request.params.name}`));

    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    const validate = validators.get(operation.name);
    if (!validate?.(args)) {
      return errorResult(new LevelApiError(`Invalid arguments: ${validationMessage(validate?.errors)}`));
    }

    try {
      return successResult(await client.call(operation, args));
    } catch (error) {
      return errorResult(error);
    }
  });

  return { server, operations };
}
