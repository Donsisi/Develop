import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_POLICY,
  InvalidComplexityError,
  InvalidPolicyError,
  InvalidRankError,
  InvalidTierError,
  MAX_BASE,
  MAX_BPS,
  MAX_COMPLEXITY,
  MAX_FEE,
  MIN_COMPLEXITY,
  Tier,
  computeQuote,
  tierForRank,
  validatePolicy,
  type Policy,
} from "./pricing.js";

function testPolicy(): Policy {
  return {
    baseByComplexity: [...DEFAULT_POLICY.baseByComplexity],
    multiplierBPS: [...DEFAULT_POLICY.multiplierBPS],
    rankThresholds: [...DEFAULT_POLICY.rankThresholds],
    roundTo: DEFAULT_POLICY.roundTo,
    minFee: DEFAULT_POLICY.minFee,
    maxFee: DEFAULT_POLICY.maxFee,
  };
}

describe("pricing", () => {
  it("test policy is valid", () => {
    assert.doesNotThrow(() => validatePolicy(testPolicy()));
  });

  it("quotes known values", () => {
    const p = testPolicy();
    const cases: Array<[number, Tier, bigint]> = [
      [1, Tier.Standard, 100_000n],
      [1, Tier.Elite, 200_000n],
      [3, Tier.Plus, 375_000n],
      [5, Tier.Elite, 1_000_000n],
    ];
    for (const [c, t, want] of cases) {
      const q = computeQuote(p, c, t);
      assert.equal(q.fee, want);
      assert.equal(q.clamped, false);
    }
  });

  it("quote breakdown is explainable", () => {
    const q = computeQuote(testPolicy(), 2, Tier.Premium);
    assert.equal(q.base, 200_000n);
    assert.equal(q.multiplierBPS, 15_000);
    assert.equal(q.rounded, 300_000n);
    assert.equal(q.fee, 300_000n);
  });

  it("fee is monotonic in complexity and tier", () => {
    const p = testPolicy();
    for (let tier = Tier.Standard; tier <= Tier.Elite; tier++) {
      let prev = 0n;
      for (let c = MIN_COMPLEXITY; c <= MAX_COMPLEXITY; c++) {
        const q = computeQuote(p, c, tier);
        assert.ok(q.fee >= prev);
        prev = q.fee;
      }
    }
    for (let c = MIN_COMPLEXITY; c <= MAX_COMPLEXITY; c++) {
      let prev = 0n;
      for (let tier = Tier.Standard; tier <= Tier.Elite; tier++) {
        const q = computeQuote(p, c, tier);
        assert.ok(q.fee >= prev);
        prev = q.fee;
      }
    }
  });

  it("fee is always multiple of roundTo", () => {
    const p = testPolicy();
    p.baseByComplexity = [123_457n, 223_457n, 323_457n, 423_457n, 523_457n];
    p.roundTo = 1_000n;
    for (let c = MIN_COMPLEXITY; c <= MAX_COMPLEXITY; c++) {
      for (let tier = Tier.Standard; tier <= Tier.Elite; tier++) {
        const q = computeQuote(p, c, tier);
        assert.equal(q.fee % p.roundTo, 0n);
      }
    }
  });

  it("rounds half up", () => {
    const p = testPolicy();
    p.baseByComplexity = [100_500n, 200_000n, 300_000n, 400_000n, 500_000n];
    p.minFee = 1_000n;
    const q = computeQuote(p, 1, Tier.Standard);
    assert.equal(q.fee, 101_000n);
  });

  it("clamps to min and max", () => {
    const p1 = testPolicy();
    p1.minFee = 150_000n;
    const q1 = computeQuote(p1, 1, Tier.Standard);
    assert.equal(q1.fee, 150_000n);
    assert.equal(q1.clamped, true);

    const p2 = testPolicy();
    p2.maxFee = 600_000n;
    const q2 = computeQuote(p2, 5, Tier.Elite);
    assert.equal(q2.fee, 600_000n);
    assert.equal(q2.clamped, true);
    assert.equal(q2.rounded, 1_000_000n);
  });

  it("maximum valid policy does not overflow", () => {
    const p: Policy = {
      baseByComplexity: [MAX_BASE, MAX_BASE, MAX_BASE, MAX_BASE, MAX_BASE],
      multiplierBPS: [MAX_BPS, MAX_BPS, MAX_BPS, MAX_BPS],
      rankThresholds: [10, 20, 30],
      roundTo: 1n,
      minFee: 0n,
      maxFee: MAX_FEE,
    };
    assert.doesNotThrow(() => validatePolicy(p));
    const q = computeQuote(p, 5, Tier.Elite);
    assert.equal(q.rounded, MAX_BASE * 10n);
    assert.equal(q.fee, MAX_FEE);
  });

  it("rejects invalid complexity and tier inputs", () => {
    const p = testPolicy();
    for (const c of [0, 6, -1]) {
      assert.throws(() => computeQuote(p, c, Tier.Standard), InvalidComplexityError);
    }
    for (const t of [0, 5, -1]) {
      assert.throws(() => computeQuote(p, 1, t), InvalidTierError);
    }
  });

  it("rejects invalid policies", () => {
    const mutations: Array<[string, (p: Policy) => void]> = [
      ["zero base", (p) => (p.baseByComplexity[0] = 0n)],
      ["negative base", (p) => (p.baseByComplexity[2] = -1n)],
      ["base too large", (p) => (p.baseByComplexity[4] = MAX_BASE + 1n)],
      ["base decreases", (p) => (p.baseByComplexity[3] = 1n)],
      ["zero multiplier", (p) => (p.multiplierBPS[0] = 0)],
      ["multiplier too large", (p) => (p.multiplierBPS[3] = MAX_BPS + 1)],
      ["multiplier decreases", (p) => (p.multiplierBPS[2] = 100)],
      ["thresholds equal", (p) => (p.rankThresholds = [40, 40, 85])],
      ["thresholds decrease", (p) => (p.rankThresholds = [70, 65, 85])],
      ["threshold above 100", (p) => (p.rankThresholds[2] = 101)],
      ["threshold NaN", (p) => (p.rankThresholds[0] = Number.NaN)],
      ["zero threshold", (p) => (p.rankThresholds[0] = 0)],
      ["round unit zero", (p) => (p.roundTo = 0n)],
      ["min above max", (p) => ([p.minFee, p.maxFee] = [500_000n, 100_000n])],
      ["negative min", (p) => (p.minFee = -1_000n)],
      ["max too large", (p) => (p.maxFee = MAX_FEE + 1_000n)],
      ["min not multiple", (p) => (p.minFee = 50_500n)],
      ["max not multiple", (p) => (p.maxFee = 2_000_500n)],
    ];
    for (const [name, mutate] of mutations) {
      const p = testPolicy();
      mutate(p);
      assert.throws(() => validatePolicy(p), InvalidPolicyError, name);
      assert.throws(() => computeQuote(p, 1, Tier.Standard), InvalidPolicyError, name);
    }
  });

  it("tierForRank boundaries", () => {
    const p = testPolicy();
    const cases: Array<[number, Tier]> = [
      [0, Tier.Standard],
      [39.99, Tier.Standard],
      [40, Tier.Plus],
      [64.99, Tier.Plus],
      [65, Tier.Premium],
      [84.99, Tier.Premium],
      [85, Tier.Elite],
      [100, Tier.Elite],
    ];
    for (const [score, want] of cases) {
      assert.equal(tierForRank(p, score), want);
    }
  });

  it("tierForRank rejects bad scores", () => {
    const p = testPolicy();
    for (const score of [-0.1, 100.1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.throws(() => tierForRank(p, score), InvalidRankError);
    }
  });
});
