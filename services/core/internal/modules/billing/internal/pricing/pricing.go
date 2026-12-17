// Package pricing computes the client-paid connection fee (see docs/adr/0008-client-paid-connection-fee.md).
//
// The fee depends only on two inputs: the complexity tier of the case and the rank tier
// of the lawyer. It never depends on who the client is, on demand, or on the platform's
// revenue goals, so the same inputs always produce the same, explainable price.
//
// This package contains no business numbers. A Policy is supplied by configuration and
// is validated before use, so a mistaken policy fails at startup rather than at checkout.
package pricing

import (
	"errors"
	"fmt"
	"math"
)

// Rial is an amount in IRR. Whole rials only; there is no fractional unit.
type Rial int64

// Complexity is the case complexity tier assigned at intake, from 1 (simple) to 5 (very complex).
type Complexity int

// Tier is the lawyer rank band derived from the lawyer's rank score.
type Tier int

// Complexity bounds.
const (
	MinComplexity Complexity = 1
	MaxComplexity Complexity = 5
)

// Lawyer rank tiers, lowest to highest.
const (
	TierStandard Tier = iota + 1
	TierPlus
	TierPremium
	TierElite
)

const (
	complexityLevels = 5
	tierLevels       = 4

	bpsDenominator = 10_000

	// Guards that keep base * multiplier within int64 for any validated policy:
	// maxBase * maxBPS = 1e13 * 1e5 = 1e18 < 9.22e18.
	maxBase Rial = 10_000_000_000_000
	maxBPS       = 100_000
	maxFee  Rial = maxBase * 10
)

// Policy is the pricing configuration.
type Policy struct {
	// BaseByComplexity[i] is the base fee for complexity i+1. Must be positive and non-decreasing.
	BaseByComplexity [complexityLevels]Rial
	// MultiplierBPS[i] is the rank multiplier for tier i+1 in basis points (10000 = 1.0x).
	// Must be positive and non-decreasing.
	MultiplierBPS [tierLevels]int
	// RankThresholds are the minimum rank scores (0-100) for Plus, Premium and Elite.
	// Scores below the first threshold are Standard. Must be strictly increasing.
	RankThresholds [tierLevels - 1]float64
	// RoundTo is the rounding unit (for example 1000 rials). Fees are multiples of it.
	RoundTo Rial
	// MinFee and MaxFee clamp the final fee. Both must be multiples of RoundTo.
	MinFee Rial
	MaxFee Rial
}

// Quote is the full, explainable result of a pricing computation.
type Quote struct {
	Complexity    Complexity
	Tier          Tier
	Base          Rial
	MultiplierBPS int
	// Rounded is the fee after multiplier and rounding, before clamping.
	Rounded Rial
	// Fee is the amount to charge. It is what the client is shown and what the gateway receives.
	Fee Rial
	// Clamped reports whether MinFee or MaxFee changed the amount.
	Clamped bool
}

// Errors returned by this package.
var (
	ErrInvalidPolicy     = errors.New("pricing: invalid policy")
	ErrInvalidComplexity = errors.New("pricing: complexity out of range")
	ErrInvalidTier       = errors.New("pricing: tier out of range")
	ErrInvalidRank       = errors.New("pricing: rank score must be a number between 0 and 100")
)

// Validate checks the policy invariants. Callers must validate at startup.
func (p Policy) Validate() error {
	for i, b := range p.BaseByComplexity {
		if b <= 0 || b > maxBase {
			return fmt.Errorf("%w: base for complexity %d must be in (0, %d]", ErrInvalidPolicy, i+1, maxBase)
		}
		if i > 0 && b < p.BaseByComplexity[i-1] {
			return fmt.Errorf("%w: base must not decrease with complexity (level %d)", ErrInvalidPolicy, i+1)
		}
	}
	for i, m := range p.MultiplierBPS {
		if m <= 0 || m > maxBPS {
			return fmt.Errorf("%w: multiplier for tier %d must be in (0, %d] bps", ErrInvalidPolicy, i+1, maxBPS)
		}
		if i > 0 && m < p.MultiplierBPS[i-1] {
			return fmt.Errorf("%w: multiplier must not decrease with tier (tier %d)", ErrInvalidPolicy, i+1)
		}
	}
	prev := 0.0
	for i, th := range p.RankThresholds {
		if math.IsNaN(th) || th <= prev || th > 100 {
			return fmt.Errorf("%w: rank thresholds must be strictly increasing within (0, 100] (index %d)", ErrInvalidPolicy, i)
		}
		prev = th
	}
	if p.RoundTo < 1 {
		return fmt.Errorf("%w: RoundTo must be at least 1", ErrInvalidPolicy)
	}
	if p.MinFee < 0 || p.MaxFee < p.MinFee || p.MaxFee > maxFee {
		return fmt.Errorf("%w: need 0 <= MinFee <= MaxFee <= %d", ErrInvalidPolicy, maxFee)
	}
	if p.MinFee%p.RoundTo != 0 || p.MaxFee%p.RoundTo != 0 {
		return fmt.Errorf("%w: MinFee and MaxFee must be multiples of RoundTo", ErrInvalidPolicy)
	}
	return nil
}

// TierForRank maps a rank score in [0, 100] to a lawyer tier.
func (p Policy) TierForRank(score float64) (Tier, error) {
	if math.IsNaN(score) || score < 0 || score > 100 {
		return 0, ErrInvalidRank
	}
	switch {
	case score >= p.RankThresholds[2]:
		return TierElite, nil
	case score >= p.RankThresholds[1]:
		return TierPremium, nil
	case score >= p.RankThresholds[0]:
		return TierPlus, nil
	default:
		return TierStandard, nil
	}
}

// Quote computes the fee for a case complexity and lawyer tier:
//
//	fee = clamp(roundTo(base(c) * multiplier(t) / 10000), MinFee, MaxFee)
func (p Policy) Quote(c Complexity, t Tier) (Quote, error) {
	if err := p.Validate(); err != nil {
		return Quote{}, err
	}
	if c < MinComplexity || c > MaxComplexity {
		return Quote{}, ErrInvalidComplexity
	}
	if t < TierStandard || t > TierElite {
		return Quote{}, ErrInvalidTier
	}

	base := p.BaseByComplexity[c-1]
	bps := p.MultiplierBPS[t-1]

	// Round half up at each division. Cannot overflow for a validated policy.
	raw := (int64(base)*int64(bps) + bpsDenominator/2) / bpsDenominator
	unit := int64(p.RoundTo)
	rounded := Rial(((raw + unit/2) / unit) * unit)

	fee, clamped := rounded, false
	if fee < p.MinFee {
		fee, clamped = p.MinFee, true
	}
	if fee > p.MaxFee {
		fee, clamped = p.MaxFee, true
	}
	return Quote{
		Complexity:    c,
		Tier:          t,
		Base:          base,
		MultiplierBPS: bps,
		Rounded:       rounded,
		Fee:           fee,
		Clamped:       clamped,
	}, nil
}
