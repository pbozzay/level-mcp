import type { Tool } from "@modelcontextprotocol/sdk/types.js";

export type JsonSchema = Record<string, unknown>;

export interface OpenApiDocument {
  info?: { title?: string; version?: string };
  servers?: Array<{ url?: string }>;
  paths?: Record<string, Record<string, unknown>>;
  components?: { schemas?: Record<string, JsonSchema> };
}

interface OpenApiParameter {
  name: string;
  in: "path" | "query" | "header" | "cookie";
  required?: boolean;
  description?: string;
  schema?: JsonSchema;
}

interface OpenApiOperation {
  operationId?: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: OpenApiParameter[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: JsonSchema }>;
  };
  responses?: Record<string, unknown>;
  security?: Array<Record<string, string[]>>;
}

export interface OperationDefinition {
  name: string;
  method: string;
  path: string;
  parameters: OpenApiParameter[];
  bodyPropertyNames: string[];
  bodyAllowsAdditionalProperties: boolean;
  bodyUsesWrapper: boolean;
  hasRequestBody: boolean;
  requestBodyRequired: boolean;
  requiresApiKey: boolean;
  tool: Tool;
}

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);

function jsonPointer(document: OpenApiDocument, reference: string): unknown {
  if (!reference.startsWith("#/")) {
    throw new Error(`Only local OpenAPI references are supported: ${reference}`);
  }

  return reference
    .slice(2)
    .split("/")
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
    .reduce<unknown>((current, part) => {
      if (!current || typeof current !== "object" || !(part in current)) {
        throw new Error(`OpenAPI reference does not exist: ${reference}`);
      }
      return (current as Record<string, unknown>)[part];
    }, document);
}

function normalizeSchema(
  schema: unknown,
  document: OpenApiDocument,
  resolving = new Set<string>(),
): unknown {
  if (Array.isArray(schema)) {
    return schema.map((item) => normalizeSchema(item, document, resolving));
  }
  if (!schema || typeof schema !== "object") return schema;

  const source = schema as JsonSchema;
  if (typeof source.$ref === "string") {
    if (resolving.has(source.$ref)) return { ...source };
    const nextResolving = new Set(resolving).add(source.$ref);
    const resolved = normalizeSchema(jsonPointer(document, source.$ref), document, nextResolving);
    if (!resolved || typeof resolved !== "object" || Array.isArray(resolved)) return resolved;
    const siblings = Object.fromEntries(Object.entries(source).filter(([key]) => key !== "$ref"));
    return { ...(resolved as JsonSchema), ...normalizeSchema(siblings, document, resolving) as JsonSchema };
  }

  const normalized = Object.fromEntries(
    Object.entries(source)
      .filter(([key]) => key !== "nullable")
      .map(([key, value]) => [key, normalizeSchema(value, document, resolving)]),
  ) as JsonSchema;

  if (source.nullable === true) {
    return { anyOf: [normalized, { type: "null" }] };
  }
  return normalized;
}

function parameterSchema(parameter: OpenApiParameter, document: OpenApiDocument): JsonSchema {
  const schema = normalizeSchema(parameter.schema ?? {}, document) as JsonSchema;
  return parameter.description && !schema.description
    ? { ...schema, description: parameter.description }
    : schema;
}

function operationRequiresApiKey(operation: OpenApiOperation): boolean {
  if (!operation.security || operation.security.length === 0) return false;
  return !operation.security.some((requirement) => Object.keys(requirement).length === 0);
}

function annotations(method: string): NonNullable<Tool["annotations"]> {
  const readOnly = method === "GET";
  return {
    readOnlyHint: readOnly,
    destructiveHint: method === "DELETE",
    idempotentHint: readOnly || method === "DELETE" || method === "PATCH",
    openWorldHint: true,
  };
}

function makeOperation(
  document: OpenApiDocument,
  path: string,
  method: string,
  pathItem: Record<string, unknown>,
  operation: OpenApiOperation,
): OperationDefinition {
  if (!operation.operationId) {
    throw new Error(`OpenAPI operation ${method.toUpperCase()} ${path} has no operationId`);
  }

  const parameters = [
    ...((pathItem.parameters as OpenApiParameter[] | undefined) ?? []),
    ...(operation.parameters ?? []),
  ].filter((parameter) => parameter.in === "path" || parameter.in === "query");
  const properties: Record<string, JsonSchema> = {};
  const required = new Set<string>();

  for (const parameter of parameters) {
    properties[parameter.name] = parameterSchema(parameter, document);
    if (parameter.required) required.add(parameter.name);
  }

  const requestBodySchema = operation.requestBody?.content?.["application/json"]?.schema;
  const normalizedBody = requestBodySchema
    ? normalizeSchema(requestBodySchema, document) as JsonSchema
    : undefined;
  const bodyUsesWrapper = Boolean(normalizedBody && normalizedBody.type !== "object");
  const bodyProperties = !bodyUsesWrapper
    ? (normalizedBody?.properties as Record<string, JsonSchema> | undefined) ?? {}
    : {};
  const bodyPropertyNames = Object.keys(bodyProperties);

  if (bodyUsesWrapper && normalizedBody) {
    properties.body = normalizedBody;
    if (operation.requestBody?.required) required.add("body");
  } else {
    Object.assign(properties, bodyProperties);
    for (const name of (normalizedBody?.required as string[] | undefined) ?? []) required.add(name);
  }

  const bodyAdditionalProperties = normalizedBody?.additionalProperties;
  const bodyAllowsAdditionalProperties = Boolean(
    normalizedBody && bodyAdditionalProperties && bodyAdditionalProperties !== false,
  );
  const inputSchema: JsonSchema = {
    type: "object",
    properties,
    additionalProperties: bodyAllowsAdditionalProperties
      ? normalizeSchema(bodyAdditionalProperties, document)
      : false,
  };
  if (required.size > 0) inputSchema.required = [...required];

  const upperMethod = method.toUpperCase();
  const summary = operation.summary ?? operation.operationId;
  const description = [
    `${summary}.`,
    operation.description,
    `Level API endpoint: ${upperMethod} ${path}`,
  ].filter(Boolean).join(" ");

  return {
    name: operation.operationId,
    method: upperMethod,
    path,
    parameters,
    bodyPropertyNames,
    bodyAllowsAdditionalProperties,
    bodyUsesWrapper,
    hasRequestBody: Boolean(requestBodySchema),
    requestBodyRequired: Boolean(operation.requestBody?.required),
    requiresApiKey: operationRequiresApiKey(operation),
    tool: {
      name: operation.operationId,
      title: summary,
      description,
      inputSchema: inputSchema as Tool["inputSchema"],
      annotations: annotations(upperMethod),
    },
  };
}

export function buildOperations(document: OpenApiDocument): OperationDefinition[] {
  const operations: OperationDefinition[] = [];
  for (const [path, pathItemValue] of Object.entries(document.paths ?? {})) {
    const pathItem = pathItemValue as Record<string, unknown>;
    for (const [method, operationValue] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(method)) continue;
      operations.push(makeOperation(
        document,
        path,
        method,
        pathItem,
        operationValue as OpenApiOperation,
      ));
    }
  }

  const names = new Set<string>();
  for (const operation of operations) {
    if (names.has(operation.name)) throw new Error(`Duplicate operationId: ${operation.name}`);
    names.add(operation.name);
  }
  return operations;
}
