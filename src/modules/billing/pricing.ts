// Module pricing computes the client-paid connection fee (see docs/adr/0008-client-paid-connection-fee.md).
//
// The fee depends only on two inputs: the complexity tier of the case and the rank tier
// of the lawyer. It never depends on who the client is, on demand, or on the platform's
// revenue goals, so the same inputs always produce the same, explainable price.

export type Rial = bigint;
export type Complexity = 1 | 2 | 3 | 4 | 5;

export const MIN_COMPLEXITY = 1;
export const MAX_COMPLEXITY = 5;

export enum Tier {
  Standard = 1,
  Plus = 2,
  Premium = 3,
  Elite = 4,
}

export const COMPLEXITY_LEVELS = 5;
export const TIER_LEVELS = 4;
export const BPS_DENOMINATOR = 10_000n;

// Guards that keep base * multiplier within int64 for any validated policy:
// maxBase * maxBPS = 1e13 * 1e5 = 1e18 < 9.22e18.
export const MAX_BASE: Rial = 10_000_000_000_000n;
export const MAX_BPS = 100_000;
export const MAX_FEE: Rial = MAX_BASE * 10n;

export interface Policy {
  baseByComplexity: [Rial, Rial, Rial, Rial, Rial];
  multiplierBPS: [number, number, number, number];
  rankThresholds: [number, number, number];
  roundTo: Rial;
  minFee: Rial;
  maxFee: Rial;
}

export interface Quote {
  complexity: Complexity;
  tier: Tier;
  base: Rial;
  multiplierBPS: number;
  rounded: Rial;
  fee: Rial;
  clamped: boolean;
}

export class InvalidPolicyError extends Error {
  constructor(message: string) {
    super(`pricing: invalid policy: ${message}`);
    this.name = "InvalidPolicyError";
  }
}

export class InvalidComplexityError extends Error {
  constructor() {
    super("pricing: complexity out of range");
    this.name = "InvalidComplexityError";
  }
}

export class InvalidTierError extends Error {
  constructor() {
    super("pricing: tier out of range");
    this.name = "InvalidTierError";
  }
}

export class InvalidRankError extends Error {
  constructor() {
    super("pricing: rank score must be a number between 0 and 100");
    this.name = "InvalidRankError";
  }
}

export function validatePolicy(p: Policy): void {
  if (!Array.isArray(p.baseByComplexity) || p.baseByComplexity.length !== COMPLEXITY_LEVELS) {
    throw new InvalidPolicyError("baseByComplexity must have 5 entries");
  }
  for (let i = 0; i < p.baseByComplexity.length; i++) {
    const b = p.baseByComplexity[i];
    if (b <= 0n || b > MAX_BASE) {
      throw new InvalidPolicyError(`base for complexity ${i + 1} must be in (0, ${MAX_BASE}]`);
    }
    if (i > 0 && b < p.baseByComplexity[i - 1]) {
      throw new InvalidPolicyError(`base must not decrease with complexity (level ${i + 1})`);
    }
  }

  if (!Array.isArray(p.multiplierBPS) || p.multiplierBPS.length !== TIER_LEVELS) {
    throw new InvalidPolicyError("multiplierBPS must have 4 entries");
  }
  for (let i = 0; i < p.multiplierBPS.length; i++) {
    const m = p.multiplierBPS[i];
    if (!Number.isInteger(m) || m <= 0 || m > MAX_BPS) {
      throw new InvalidPolicyError(`multiplier for tier ${i + 1} must be in (0, ${MAX_BPS}] bps`);
    }
    if (i > 0 && m < p.multiplierBPS[i - 1]) {
      throw new InvalidPolicyError(`multiplier must not decrease with tier (tier ${i + 1})`);
    }
  }

  if (!Array.isArray(p.rankThresholds) || p.rankThresholds.length !== TIER_LEVELS - 1) {
    throw new InvalidPolicyError("rankThresholds must have 3 entries");
  }
  let prev = 0.0;
  for (let i = 0; i < p.rankThresholds.length; i++) {
    const th = p.rankThresholds[i];
    if (typeof th !== "number" || Number.isNaN(th) || th <= prev || th > 100) {
      throw new InvalidPolicyError(
        `rank thresholds must be strictly increasing within (0, 100] (index ${i})`
      );
    }
    prev = th;
  }

  if (p.roundTo < 1n) {
    throw new InvalidPolicyError("RoundTo must be at least 1");
  }
  if (p.minFee < 0n || p.maxFee < p.minFee || p.maxFee > MAX_FEE) {
    throw new InvalidPolicyError(`need 0 <= MinFee <= MaxFee <= ${MAX_FEE}`);
  }
  if (p.minFee % p.roundTo !== 0n || p.maxFee % p.roundTo !== 0n) {
    throw new InvalidPolicyError("MinFee and MaxFee must be multiples of RoundTo");
  }
}

export function tierForRank(p: Policy, score: number): Tier {
  if (typeof score !== "number" || Number.isNaN(score) || !Number.isFinite(score) || score < 0 || score > 100) {
    throw new InvalidRankError();
  }
  if (score >= p.rankThresholds[2]) {
    return Tier.Elite;
  }
  if (score >= p.rankThresholds[1]) {
    return Tier.Premium;
  }
  if (score >= p.rankThresholds[0]) {
    return Tier.Plus;
  }
  return Tier.Standard;
}

export function computeQuote(p: Policy, c: number, t: number): Quote {
  validatePolicy(p);
  if (!Number.isInteger(c) || c < MIN_COMPLEXITY || c > MAX_COMPLEXITY) {
    throw new InvalidComplexityError();
  }
  if (!Number.isInteger(t) || t < Tier.Standard || t > Tier.Elite) {
    throw new InvalidTierError();
  }

  const complexity = c as Complexity;
  const tier = t as Tier;
  const base = p.baseByComplexity[complexity - 1];
  const bps = p.multiplierBPS[tier - 1];

  // Round half up at each division using exact BigInt arithmetic.
  const raw = (base * BigInt(bps) + BPS_DENOMINATOR / 2n) / BPS_DENOMINATOR;
  const unit = p.roundTo;
  const rounded = ((raw + unit / 2n) / unit) * unit;

  let fee = rounded;
  let clamped = false;
  if (fee < p.minFee) {
    fee = p.minFee;
    clamped = true;
  }
  if (fee > p.maxFee) {
    fee = p.maxFee;
    clamped = true;
  }

  return {
    complexity,
    tier,
    base,
    multiplierBPS: bps,
    rounded,
    fee,
    clamped,
  };
}

// Default illustrative policy matching the Go test policy (configurable at startup; not business pricing).
export const DEFAULT_POLICY: Policy = {
  baseByComplexity: [100_000n, 200_000n, 300_000n, 400_000n, 500_000n],
  multiplierBPS: [10_000, 12_500, 15_000, 20_000],
  rankThresholds: [40, 65, 85],
  roundTo: 1_000n,
  minFee: 50_000n,
  maxFee: 2_000_000n,
};
