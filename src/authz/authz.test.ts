import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DenyAll,
  ForbiddenError,
  Permission,
  requireAuthz,
  type Authorizer,
  type CheckOptions,
  type Decision,
  type Resource,
  type Subject,
} from "./authz.js";

class StubAuthorizer implements Authorizer {
  lastOpts?: CheckOptions;
  constructor(private readonly d: Decision, private readonly err?: Error) {}

  async check(
    _s: Subject,
    _p: Permission | string,
    _r: Resource,
    opts?: CheckOptions
  ): Promise<Decision> {
    this.lastOpts = opts;
    if (this.err) {
      throw this.err;
    }
    return this.d;
  }
}

const alice: Subject = { id: "user:alice" };
const doc: Resource = { type: "document", id: "77" };

describe("authz", () => {
  it("DenyAll denies", async () => {
    await assert.rejects(
      () => requireAuthz(new DenyAll(), alice, Permission.View, doc),
      ForbiddenError
    );
  });

  it("nil authorizer fails closed", async () => {
    await assert.rejects(
      () => requireAuthz(null, alice, Permission.View, doc),
      ForbiddenError
    );
  });

  it("malformed input fails closed even if backend would allow", async () => {
    const allow = new StubAuthorizer({ allowed: true });
    const cases: Array<[string, Subject, string, Resource]> = [
      ["empty subject", { id: "" }, Permission.View, doc],
      ["empty permission", alice, "", doc],
      ["empty resource type", alice, Permission.View, { type: "", id: "1" }],
      ["empty resource id", alice, Permission.View, { type: "case", id: "" }],
    ];
    for (const [name, s, p, r] of cases) {
      await assert.rejects(
        () => requireAuthz(allow, s, p, r),
        ForbiddenError,
        `expected ForbiddenError for ${name}`
      );
    }
  });

  it("backend error fails closed", async () => {
    const boom = new Error("spicedb unavailable");
    await assert.rejects(
      () => requireAuthz(new StubAuthorizer({ allowed: true }, boom), alice, Permission.View, doc),
      (err: unknown) => err instanceof ForbiddenError && err.cause === boom
    );
  });

  it("explicit allow passes", async () => {
    await assert.doesNotReject(() =>
      requireAuthz(new StubAuthorizer({ allowed: true }), alice, Permission.View, doc)
    );
  });

  it("explicit deny is forbidden", async () => {
    await assert.rejects(
      () => requireAuthz(new StubAuthorizer({ allowed: false }), alice, Permission.View, doc),
      ForbiddenError
    );
  });

  it("consistency token is forwarded", async () => {
    const stub = new StubAuthorizer({ allowed: true });
    await requireAuthz(stub, alice, Permission.View, doc, { atLeastAsFresh: "tok-123" });
    assert.equal(stub.lastOpts?.atLeastAsFresh, "tok-123");
  });
});
