import fs from "node:fs";
import path from "node:path";
import { generateOpenApiDocument } from "../src/lib/openapi/generator";

const repoRoot = path.resolve(__dirname, "..");
const outPath = path.join(repoRoot, "public/openapi.json");
const checkOnly = process.argv.includes("--check");

const doc = generateOpenApiDocument(repoRoot);
const formatted = `${JSON.stringify(doc, null, 2)}\n`;

if (checkOnly) {
  if (!fs.existsSync(outPath)) {
    console.error("public/openapi.json is missing. Run `npm run openapi:generate`.");
    process.exit(1);
  }
  const existing = fs.readFileSync(outPath, "utf8").replace(/\r\n/g, "\n");
  if (existing !== formatted) {
    console.error("public/openapi.json is out of sync with Zod schemas & API routes! Run `npm run openapi:generate`.");
    process.exit(1);
  }
  console.log(
    `OpenAPI ${doc.openapi} verified (${Object.keys(doc.paths).length} paths, ${Object.keys(doc.components.securitySchemes).length} securitySchemes).`
  );
  process.exit(0);
}

fs.writeFileSync(outPath, formatted, "utf8");
console.log(
  `Generated public/openapi.json (${Object.keys(doc.paths).length} paths, ${Object.keys(doc.components.securitySchemes).length} securitySchemes).`
);
