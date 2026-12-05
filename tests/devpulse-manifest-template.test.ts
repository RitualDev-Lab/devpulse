import test from "node:test";
import assert from "node:assert/strict";

import { parseDevPulseManifestYaml } from "../src/lib/idp/manifest";
import { buildDevPulseManifestYaml, slugifyServiceName } from "../src/lib/idp/manifest-template";

const base = {
  service: "devshelf",
  owner: "security@ritualdev.in",
  tier: "tier-2",
  ecosystems: ["npm", "github-actions"],
};

test("generated manifest round-trips through the IDP parser", () => {
  const { yaml, errors } = buildDevPulseManifestYaml(base, "https://devpulse.example/docs/devpulse-yaml");
  assert.deepEqual(errors, []);
  assert.ok(yaml);
  const parsed = parseDevPulseManifestYaml(yaml!);
  assert.equal(parsed.service, "devshelf");
  assert.equal(parsed.tier, "tier-2");
  assert.equal(parsed.owner, "security@ritualdev.in");
  assert.deepEqual(parsed.ecosystems, ["npm", "github-actions"]);
  assert.equal(parsed.gates.maxCriticalCves, 0);
  assert.equal(parsed.gates.minCrashFreeRate, 99);
  assert.equal(parsed.gates.requireSlsaProvenance, false);
});

test("empty ecosystems emit an inline empty list that still parses", () => {
  const { yaml } = buildDevPulseManifestYaml({ ...base, ecosystems: [] });
  assert.match(yaml!, /^ecosystems: \[\]$/m);
  assert.deepEqual(parseDevPulseManifestYaml(yaml!).ecosystems, []);
});

test("duplicate ecosystems are collapsed", () => {
  const { yaml } = buildDevPulseManifestYaml({ ...base, ecosystems: ["npm", "npm"] });
  assert.deepEqual(parseDevPulseManifestYaml(yaml!).ecosystems, ["npm"]);
});

test("owner and service values that could break the flat YAML are rejected", () => {
  const newline = buildDevPulseManifestYaml({ ...base, owner: "a@b.in\ngates:\n  maxCriticalCves: 99" });
  assert.equal(newline.yaml, null);
  assert.ok(newline.errors.length > 0);

  const colon = buildDevPulseManifestYaml({ ...base, owner: "team: security" });
  assert.equal(colon.yaml, null);

  const service = buildDevPulseManifestYaml({ ...base, service: "Bad Name!" });
  assert.equal(service.yaml, null);
});

test("unknown ecosystem and tier are rejected", () => {
  const eco = buildDevPulseManifestYaml({ ...base, ecosystems: ["npm", "rubygems"] });
  assert.equal(eco.yaml, null);
  assert.match(eco.errors.join(" "), /rubygems/);

  const tier = buildDevPulseManifestYaml({ ...base, tier: "tier-9" });
  assert.equal(tier.yaml, null);
});

test("slugifyServiceName produces a valid service identifier", () => {
  assert.equal(slugifyServiceName("DevShelf Pro"), "devshelf-pro");
  assert.equal(slugifyServiceName("  --My.App__v2--  "), "my.app__v2");
  assert.equal(slugifyServiceName("!!!"), "");
  const slug = slugifyServiceName("x".repeat(90));
  assert.ok(slug.length <= 63);
  const { yaml } = buildDevPulseManifestYaml({ ...base, service: slug });
  assert.ok(yaml);
});
