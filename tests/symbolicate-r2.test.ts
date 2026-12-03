import assert from "node:assert/strict";
import test from "node:test";
import { extractStackTraceFromR2Payload } from "../src/lib/telemetry/symbolicator";

test("extractStackTraceFromR2Payload handles JSON and text/plain R2 payloads", () => {
  const inline = "Error: short";
  const longerPlain = "Error: full plain trace\n    at handler (dist/app.js:12:4)\n    at main (dist/app.js:90:1)";
  assert.equal(extractStackTraceFromR2Payload(longerPlain, inline), longerPlain);

  const jsonPayload = JSON.stringify({
    stackTrace: "TypeError: boom\n    at processRequest (dist/api.js:44:9)",
  });
  assert.equal(
    extractStackTraceFromR2Payload(jsonPayload, inline),
    "TypeError: boom\n    at processRequest (dist/api.js:44:9)",
  );

  // When inline stack is already more detailed than a short R2 string, keep inline
  assert.equal(extractStackTraceFromR2Payload("tiny", longerPlain), longerPlain);
});
