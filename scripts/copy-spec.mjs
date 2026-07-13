import { copyFile, mkdir } from "node:fs/promises";

await mkdir(new URL("../dist/", import.meta.url), { recursive: true });
await copyFile(
  new URL("../level-v2-rest-api.json", import.meta.url),
  new URL("../dist/level-v2-rest-api.json", import.meta.url),
);
