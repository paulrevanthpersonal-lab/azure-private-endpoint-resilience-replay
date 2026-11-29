import { readFile } from "node:fs/promises";
import { renderReport } from "./core.mjs";

const path = process.argv[2];
if (!path) {
  console.error("Usage: node analyze.mjs <evidence.json>");
  process.exitCode = 2;
} else {
  try {
    const report = renderReport(JSON.parse(await readFile(path, "utf8")));
    process.stdout.write(report);
  } catch (error) {
    console.error(`Could not analyze evidence: ${error.message}`);
    process.exitCode = 1;
  }
}
