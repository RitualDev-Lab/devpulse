import test from "node:test";
import assert from "node:assert/strict";

process.env.TURSO_DATABASE_URL = "http://127.0.0.1:9";
process.env.TURSO_AUTH_TOKEN = "test-token";
process.env.STATUS_UNSUBSCRIBE_SECRET = "unit-test-unsubscribe-secret-0123";

type TokenModule = typeof import("../src/lib/status/unsubscribe-token");

test("minted token resolves only while unexpired and correctly signed", async () => {
  const mod: TokenModule = await import("../src/lib/status/unsubscribe-token");
  const subscriber = { id: "ssub_abc123", unsubscribeToken: "legacy" };
  const now = 1_700_000_000;
  const token = await mod.mintUnsubscribeToken(subscriber, now);
  const [id, exp] = token.split(".");
  assert.equal(id, "ssub_abc123");
  assert.equal(Number(exp), now + mod.UNSUBSCRIBE_TOKEN_TTL_SECONDS);

  const expired = await mod.resolveUnsubscribeToken(token, now + mod.UNSUBSCRIBE_TOKEN_TTL_SECONDS + 1);
  assert.equal(expired.status, "expired");
});

test("tampered or malformed tokens are rejected before any database lookup", async () => {
  const mod: TokenModule = await import("../src/lib/status/unsubscribe-token");
  const now = 1_700_000_000;
  const token = await mod.mintUnsubscribeToken({ id: "ssub_abc123", unsubscribeToken: "legacy" }, now);
  const [id, exp, sig] = token.split(".");

  const forgedId = await mod.resolveUnsubscribeToken(`ssub_other.${exp}.${sig}`, now);
  assert.equal(forgedId.status, "invalid");

  const extendedExp = await mod.resolveUnsubscribeToken(`${id}.${Number(exp) + 999_999}.${sig}`, now);
  assert.equal(extendedExp.status, "invalid");

  const badSig = await mod.resolveUnsubscribeToken(`${id}.${exp}.${"0".repeat(64)}`, now);
  assert.equal(badSig.status, "invalid");

  assert.equal((await mod.resolveUnsubscribeToken("", now)).status, "invalid");
  assert.equal((await mod.resolveUnsubscribeToken("a.b", now)).status, "invalid");
  assert.equal((await mod.resolveUnsubscribeToken(`../x.${exp}.${sig}`, now)).status, "invalid");
  assert.equal((await mod.resolveUnsubscribeToken("x".repeat(300), now)).status, "invalid");
});
