import { writeFile } from "node:fs/promises";

const source = "https://levelapi.readme.io/openapi/level-v2-rest-api.json";
const response = await fetch(source);
if (!response.ok) {
  throw new Error(`Could not download Level OpenAPI spec: ${response.status} ${response.statusText}`);
}

const text = await response.text();
JSON.parse(text);
await writeFile(new URL("../level-v2-rest-api.json", import.meta.url), `${text.trim()}\n`);
process.stdout.write(`Updated level-v2-rest-api.json from ${source}\n`);
