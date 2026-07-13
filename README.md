# level-mcp

[![CI](https://github.com/pbozzay/level-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/pbozzay/level-mcp/actions/workflows/ci.yml)

An MCP server for the [Level v2 REST API](https://levelapi.readme.io/reference/). It exposes all 35 operations in Level's published OpenAPI specification as typed MCP tools.

## What it supports

- Alerts: list, inspect, and resolve
- Automations: list automations and webhooks, inspect runs, and trigger webhooks
- Custom fields and values: list, create, update, and delete
- Devices: list, inspect, update, and delete
- Groups: list, create, update, delete, assign devices, and remove devices
- Tags: list, create, update, delete, apply to devices, and remove from devices
- Updates: list and inspect

Tool inputs are generated from the checked-in Level OpenAPI document, including required fields, enums, nullable values, pagination cursors, and webhook variables. The API key is read only from the server environment and is never exposed as a tool argument.

## Requirements

- Node.js 20 or newer
- A Level API key. In Level, create one under **Settings → API Keys**. Prefer a read-only key unless the MCP client needs mutation tools.

## Install and run

```sh
npm install
npm run build
```

Set `LEVEL_API_KEY` to the value Level expects in its `Authorization` header, then start the stdio server:

```sh
LEVEL_API_KEY="your-api-key" npm start
```

PowerShell:

```powershell
$env:LEVEL_API_KEY = "your-api-key"
npm start
```

## MCP client configuration

Use the absolute path to the built entry point. A typical MCP client configuration is:

```json
{
  "mcpServers": {
    "level": {
      "command": "node",
      "args": ["C:/absolute/path/to/level-mcp/dist/index.js"],
      "env": {
        "LEVEL_API_KEY": "your-api-key"
      }
    }
  }
}
```

Restart the MCP client after changing its server configuration. Keep the configuration file private because it contains the API key.

You can also run the published repository directly with `npx`:

```json
{
  "mcpServers": {
    "level": {
      "command": "npx",
      "args": ["--yes", "github:pbozzay/level-mcp"],
      "env": {
        "LEVEL_API_KEY": "your-api-key"
      }
    }
  }
}
```

## Configuration

| Environment variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `LEVEL_API_KEY` | Yes for authenticated operations | — | Value sent in the `Authorization` header |
| `LEVEL_API_BASE_URL` | No | `https://api.level.io` | Alternate API origin for a proxy or test server |
| `LEVEL_API_TIMEOUT_MS` | No | `30000` | Per-request timeout in milliseconds |

The webhook trigger endpoint can be configured by Level not to require authentication. The server therefore permits `triggerWebhook` without `LEVEL_API_KEY`; when a key is configured, it is sent.

## Development

```sh
npm run check
npm test
npm run build
```

Refresh the checked-in API document from Level and rerun the tests whenever Level publishes schema changes:

```sh
npm run spec:update
```

The implementation uses MCP over stdio. API failures and argument validation failures are returned as MCP tool errors, while successful JSON responses are returned as both readable text and structured content.
