package pricing

import (
	"errors"
	"math"
	"testing"
)

// testPolicy uses ILLUSTRATIVE numbers for tests only. They are not business prices.
func testPolicy() Policy {
	return Policy{
		BaseByComplexity: [5]Rial{100_000, 200_000, 300_000, 400_000, 500_000},
		MultiplierBPS:    [4]int{10_000, 12_500, 15_000, 20_000},
		RankThresholds:   [3]float64{40, 65, 85},
		RoundTo:          1_000,
		MinFee:           50_000,
		MaxFee:           2_000_000,
	}
}

func TestTestPolicyIsValid(t *testing.T) {
	if err := testPolicy().Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestQuoteKnownValues(t *testing.T) {
	p := testPolicy()
	cases := []struct {
		c    Complexity
		tier Tier
		want Rial
	}{
		{1, TierStandard, 100_000},
		{1, TierElite, 200_000},
		{3, TierPlus, 375_000},
		{5, TierElite, 1_000_000},
	}
	for _, tc := range cases {
		q, err := p.Quote(tc.c, tc.tier)
		if err != nil {
			t.Fatal(err)
		}
		if q.Fee != tc.want {
			t.Errorf("Quote(%d,%d).Fee = %d, want %d", tc.c, tc.tier, q.Fee, tc.want)
		}
		if q.Clamped {
			t.Errorf("Quote(%d,%d) unexpectedly clamped", tc.c, tc.tier)
		}
	}
}

func TestQuoteBreakdownIsExplainable(t *testing.T) {
	q, err := testPolicy().Quote(2, TierPremium)
	if err != nil {
		t.Fatal(err)
	}
	if q.Base != 200_000 || q.MultiplierBPS != 15_000 || q.Rounded != 300_000 || q.Fee != 300_000 {
		t.Fatalf("unexpected breakdown: %+v", q)
	}
}

func TestFeeIsMonotonicInComplexityAndTier(t *testing.T) {
	p := testPolicy()
	for tier := TierStandard; tier <= TierElite; tier++ {
		var prev Rial
		for c := MinComplexity; c <= MaxComplexity; c++ {
			q, err := p.Quote(c, tier)
			if err != nil {
				t.Fatal(err)
			}
			if q.Fee < prev {
				t.Errorf("fee decreased with complexity at tier %d, complexity %d", tier, c)
			}
			prev = q.Fee
		}
	}
	for c := MinComplexity; c <= MaxComplexity; c++ {
		var prev Rial
		for tier := TierStandard; tier <= TierElite; tier++ {
			q, _ := p.Quote(c, tier)
			if q.Fee < prev {
				t.Errorf("fee decreased with tier at complexity %d, tier %d", c, tier)
			}
			prev = q.Fee
		}
	}
}

func TestFeeIsAlwaysMultipleOfRoundTo(t *testing.T) {
	p := testPolicy()
	p.BaseByComplexity = [5]Rial{123_457, 223_457, 323_457, 423_457, 523_457}
	p.RoundTo = 1_000
	for c := MinComplexity; c <= MaxComplexity; c++ {
		for tier := TierStandard; tier <= TierElite; tier++ {
			q, err := p.Quote(c, tier)
			if err != nil {
				t.Fatal(err)
			}
			if q.Fee%p.RoundTo != 0 {
				t.Errorf("fee %d is not a multiple of %d", q.Fee, p.RoundTo)
			}
		}
	}
}

func TestRoundingHalfUp(t *testing.T) {
	p := testPolicy()
	p.BaseByComplexity = [5]Rial{100_500, 200_000, 300_000, 400_000, 500_000}
	p.MinFee = 1_000
	q, err := p.Quote(1, TierStandard)
	if err != nil {
		t.Fatal(err)
	}
	if q.Fee != 101_000 {
		t.Fatalf("100500 should round half up to 101000, got %d", q.Fee)
	}
}

func TestClampingToMinAndMax(t *testing.T) {
	p := testPolicy()
	p.MinFee = 150_000
	q, _ := p.Quote(1, TierStandard)
	if q.Fee != 150_000 || !q.Clamped {
		t.Fatalf("expected clamp to min, got %+v", q)
	}
	p = testPolicy()
	p.MaxFee = 600_000
	q, _ = p.Quote(5, TierElite)
	if q.Fee != 600_000 || !q.Clamped || q.Rounded != 1_000_000 {
		t.Fatalf("expected clamp to max, got %+v", q)
	}
}

func TestMaximumValidPolicyDoesNotOverflow(t *testing.T) {
	p := Policy{
		BaseByComplexity: [5]Rial{maxBase, maxBase, maxBase, maxBase, maxBase},
		MultiplierBPS:    [4]int{maxBPS, maxBPS, maxBPS, maxBPS},
		RankThresholds:   [3]float64{10, 20, 30},
		RoundTo:          1,
		MinFee:           0,
		MaxFee:           maxFee,
	}
	if err := p.Validate(); err != nil {
		t.Fatal(err)
	}
	q, err := p.Quote(5, TierElite)
	if err != nil {
		t.Fatal(err)
	}
	if q.Rounded != maxBase*10 || q.Fee != maxFee {
		t.Fatalf("overflow or wrong result: %+v", q)
	}
}

func TestInvalidInputs(t *testing.T) {
	p := testPolicy()
	for _, c := range []Complexity{0, 6, -1} {
		if _, err := p.Quote(c, TierStandard); !errors.Is(err, ErrInvalidComplexity) {
			t.Errorf("complexity %d: got %v", c, err)
		}
	}
	for _, tier := range []Tier{0, 5, -1} {
		if _, err := p.Quote(1, tier); !errors.Is(err, ErrInvalidTier) {
			t.Errorf("tier %d: got %v", tier, err)
		}
	}
}

func TestInvalidPoliciesAreRejected(t *testing.T) {
	mutate := map[string]func(*Policy){
		"zero base":            func(p *Policy) { p.BaseByComplexity[0] = 0 },
		"negative base":        func(p *Policy) { p.BaseByComplexity[2] = -1 },
		"base too large":       func(p *Policy) { p.BaseByComplexity[4] = maxBase + 1 },
		"base decreases":       func(p *Policy) { p.BaseByComplexity[3] = 1 },
		"zero multiplier":      func(p *Policy) { p.MultiplierBPS[0] = 0 },
		"multiplier too large": func(p *Policy) { p.MultiplierBPS[3] = maxBPS + 1 },
		"multiplier decreases": func(p *Policy) { p.MultiplierBPS[2] = 100 },
		"thresholds equal":     func(p *Policy) { p.RankThresholds = [3]float64{40, 40, 85} },
		"thresholds decrease":  func(p *Policy) { p.RankThresholds = [3]float64{70, 65, 85} },
		"threshold above 100":  func(p *Policy) { p.RankThresholds[2] = 101 },
		"threshold NaN":        func(p *Policy) { p.RankThresholds[0] = math.NaN() },
		"zero threshold":       func(p *Policy) { p.RankThresholds[0] = 0 },
		"round unit zero":      func(p *Policy) { p.RoundTo = 0 },
		"min above max":        func(p *Policy) { p.MinFee, p.MaxFee = 500_000, 100_000 },
		"negative min":         func(p *Policy) { p.MinFee = -1_000 },
		"max too large":        func(p *Policy) { p.MaxFee = maxFee + 1_000 },
		"min not multiple":     func(p *Policy) { p.MinFee = 50_500 },
		"max not multiple":     func(p *Policy) { p.MaxFee = 2_000_500 },
	}
	for name, m := range mutate {
		t.Run(name, func(t *testing.T) {
			p := testPolicy()
			m(&p)
			if err := p.Validate(); !errors.Is(err, ErrInvalidPolicy) {
				t.Fatalf("expected ErrInvalidPolicy, got %v", err)
			}
			if _, err := p.Quote(1, TierStandard); !errors.Is(err, ErrInvalidPolicy) {
				t.Fatalf("Quote must refuse an invalid policy, got %v", err)
			}
		})
	}
}

func TestTierForRankBoundaries(t *testing.T) {
	p := testPolicy()
	cases := []struct {
		score float64
		want  Tier
	}{
		{0, TierStandard},
		{39.99, TierStandard},
		{40, TierPlus},
		{64.99, TierPlus},
		{65, TierPremium},
		{84.99, TierPremium},
		{85, TierElite},
		{100, TierElite},
	}
	for _, tc := range cases {
		got, err := p.TierForRank(tc.score)
		if err != nil {
			t.Fatal(err)
		}
		if got != tc.want {
			t.Errorf("TierForRank(%v) = %d, want %d", tc.score, got, tc.want)
		}
	}
}

func TestTierForRankRejectsBadScores(t *testing.T) {
	p := testPolicy()
	for _, s := range []float64{-0.1, 100.1, math.NaN(), math.Inf(1), math.Inf(-1)} {
		if _, err := p.TierForRank(s); !errors.Is(err, ErrInvalidRank) {
			t.Errorf("score %v: got %v", s, err)
		}
	}
}
