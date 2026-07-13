import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createLevelMcpServer } from "../src/server.js";

async function connectedClient(fetchImpl: typeof fetch, apiKey = "test-key") {
  const { server } = await createLevelMcpServer({ fetch: fetchImpl, apiKey });
  const client = new Client({ name: "level-mcp-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, server };
}

const openServers: Array<{ close(): Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(openServers.splice(0).map((server) => server.close()));
  vi.restoreAllMocks();
});

describe("Level MCP server", () => {
  it("publishes every operation in the Level v2 specification", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const { client, server } = await connectedClient(fetchImpl);
    openServers.push(client, server);

    const { tools } = await client.listTools();

    expect(tools).toHaveLength(35);
    expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining([
      "listDevices",
      "resolveAlert",
      "updateCustomFieldValue",
      "assignGroupDevices",
      "triggerWebhook",
    ]));
    const createGroup = tools.find((tool) => tool.name === "createGroup");
    expect(createGroup?.inputSchema.required).toContain("name");
    expect(createGroup?.annotations?.readOnlyHint).toBe(false);
    const listDevices = tools.find((tool) => tool.name === "listDevices");
    expect(listDevices?.annotations?.readOnlyHint).toBe(true);
    expect(listDevices?.inputSchema.additionalProperties).toBe(false);
  });

  it("maps path and query arguments and keeps the API key out of tool inputs", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(
      JSON.stringify({ id: "device/one", hostname: "host-1" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));
    const { client, server } = await connectedClient(fetchImpl, "secret-api-key");
    openServers.push(client, server);

    const result = await client.callTool({
      name: "showDevice",
      arguments: { id: "device/one", include_security: true },
    });

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual({ id: "device/one", hostname: "host-1" });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://api.level.io/v2/devices/device%2Fone?include_security=true");
    expect((init?.headers as Record<string, string>).Authorization).toBe("secret-api-key");
    const tools = await client.listTools();
    expect(tools.tools.find((tool) => tool.name === "showDevice")?.inputSchema.properties)
      .not.toHaveProperty("apiKey");
  });

  it("builds JSON request bodies without leaking path parameters into them", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(
      JSON.stringify({ id: "group-1", name: "Renamed" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));
    const { client, server } = await connectedClient(fetchImpl);
    openServers.push(client, server);

    await client.callTool({
      name: "updateGroup",
      arguments: { id: "group-1", name: "Renamed", parent_id: null },
    });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://api.level.io/v2/groups/group-1");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ name: "Renamed", parent_id: null });
  });

  it("passes webhook variables through as additional body properties", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(
      JSON.stringify({ runs: [] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));
    const { client, server } = await connectedClient(fetchImpl, "");
    openServers.push(client, server);

    const result = await client.callTool({
      name: "triggerWebhook",
      arguments: { token: "hook", device_ids: ["device-1"], email: "user@example.com" },
    });

    expect(result.isError).not.toBe(true);
    const [, init] = fetchImpl.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({
      device_ids: ["device-1"],
      email: "user@example.com",
    });
  });

  it("returns validation and Level API failures as MCP tool errors", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(
      JSON.stringify({ error: "not found" }),
      { status: 404, statusText: "Not Found", headers: { "Content-Type": "application/json" } },
    ));
    const { client, server } = await connectedClient(fetchImpl);
    openServers.push(client, server);

    const invalid = await client.callTool({ name: "showDevice", arguments: {} });
    expect(invalid.isError).toBe(true);
    expect(invalid.content).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining("required property 'id'") }),
    ]));

    const apiError = await client.callTool({ name: "showDevice", arguments: { id: "missing" } });
    expect(apiError.isError).toBe(true);
    expect(apiError.content).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining("404 Not Found") }),
    ]));
  });
});
