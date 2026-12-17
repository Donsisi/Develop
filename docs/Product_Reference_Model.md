# Product Reference Model and Monetization Design

> Status: Draft v0.1. Decisions marked **[CONFIRM]** need product-owner confirmation; items marked **[VERIFY]** need local legal confirmation. Related: [Architecture Blueprint](./Architecture_Blueprint.md), [ADR-0008](./adr/0008-client-paid-connection-fee.md).

---

## 1. Which foreign product do we mirror?

**What the evidence says.** No source I found ranks legal marketplaces by popularity. A [Smokeball overview of legal marketplaces](https://www.smokeball.com/blog/legal-marketplaces-everything-you-need-to-know) lists Avvo, UpCounsel, Lawyer.com, LegalMatch, LegalShield, LegalZoom, Loio and Rocket Lawyer, and calls LegalZoom and Rocket Lawyer popular with individuals and small businesses. Those two sell documents and legal plans, which is a different mechanic from ours (a citizen with a case choosing a lawyer).

The closest mechanic to our product is the **request-and-respond marketplace** represented by [LegalMatch](https://www.legalmatch.com/how-it-works/how-it-works.html): the client describes the case, matched lawyers respond with offers, the client compares and chooses. Rating-and-profile directories such as Avvo supply the **profile and rank layer** (a numeric lawyer rating). I could not verify Avvo's current rating details because its help page redirected, so the rank layer here is a design concept, not a copy of Avvo's formula.

**Decision [CONFIRM].** Mirror LegalMatch's request-and-respond flow, add an Avvo-style profile and rank layer, and use **our own monetization** (below), which is the reverse of the reference.

| | Reference (LegalMatch) | Our product |
|---|---|---|
| Client pays to submit a case | No ([source](https://www.legalmatch.com/how-it-works/how-it-works.html)) | No |
| Lawyer pays | Membership fees, customized by location and practice area, starting at $455 per month per its [attorney page](https://www.legalmatch.com/attorneys/how-it-works.html) | **No. Lawyer panel is free, no signup fee** |
| Client pays the platform | Not described | **Yes: a connection fee at the lawyer-selection step, set by case complexity and lawyer rank** |

Because our revenue comes from clients, the design must show the price before payment, refund reliably, and keep lawyer ranking independent of price (Section 4.6).

---

## 2. Flow parity

| # | Reference behavior | Our implementation | Owner module |
|---|---|---|---|
| 1 | Client describes the issue through guided questions, free | Guided intake wizard (free), produces practice area, complexity tier 1 to 5, urgency | `cases` |
| 2 | Pre-screened lawyers in the practice area are notified; client identity stays hidden; lawyers have about 24 hours to review | Hard filters then matching engine; lawyers get an **anonymized brief**; offer window is configurable (default 24 h) | `marketplace`, matching engine |
| 3 | Interested lawyers send an offer with a personal message and a profile showing experience, fee structure, background and ratings | **Offer** = message + profile snapshot + fee structure text; no contact details inside the offer | `marketplace` |
| 4 | Client compares offers, then contacts the lawyer and books an initial consultation | Client compares offers (price of connection shown per offer), **pays the connection fee**, then contact, chat and consultation booking **unlock** | `marketplace`, `billing`, `messaging` |

**Order of payment.** We use the **offer-first** order (lawyers respond, then the client pays to unlock one), which matches the reference order. It also means the client only pays for a lawyer who already said yes, so refunds are rare. The alternative, **request-first** (client picks a lawyer, pays, then the lawyer accepts), forces a refund every time a lawyer declines or ignores the request. Offer-first still satisfies the requirement that payment happens in the lawyer-selection step. **[CONFIRM]**

---

## 3. Screen and entity parity

**Client app:** case intake wizard, offers list with compare view, lawyer profile (credentials, practice areas, years, fee structure, rank tier, ratings, reviews, typical response time), unlock and payment screen with price breakdown, inbox and chat, consultation booking, case tracker, document vault.

**Lawyer panel (free):** brief inbox (anonymized cases matching their practice), offer composer, profile editor, availability and capacity settings, reviews and rank explanation, performance (response time, acceptance and unlock rates).

**Core entities:** `Case`, `Offer`/`Connection` (the unit that gets paid for), `LawyerProfile`, `RankScore`, `Review`, `Payment`, `Refund`, `LedgerEntry`. Ratings and reviews only come from clients who unlocked a connection through the platform.

---

## 4. Monetization design

### 4.1 Principles
1. Lawyers: free panel, no signup or subscription fee.
2. Clients: free signup and free case submission; they pay only to unlock a specific lawyer's offer.
3. Price is shown **before** payment, is **locked** at offer time, and is **explainable** (case complexity and lawyer tier).
4. The fee is a platform service fee. It is not a share of the lawyer's legal fee, which is agreed directly between client and lawyer in the MVP **[VERIFY: referral and fee-splitting rules]**.
5. Money is only kept when the unlock was delivered. Every other path ends in a refund.

### 4.2 Pay moment and states

```mermaid
stateDiagram-v2
  [*] --> Offered
  Offered --> AwaitingPayment: client selects offer
  Offered --> Unlocked: late payment, offer still open
  Offered --> Expired: offer expires
  Offered --> Withdrawn: lawyer withdraws
  Offered --> Cancelled: client cancels
  AwaitingPayment --> Unlocked: payment confirmed
  AwaitingPayment --> Offered: payment window expired
  AwaitingPayment --> Expired: offer expires
  AwaitingPayment --> Withdrawn: lawyer withdraws
  AwaitingPayment --> Cancelled: client cancels
  Unlocked --> RefundDue: dispute upheld
  Expired --> RefundDue: late payment
  Withdrawn --> RefundDue: late payment
  Cancelled --> RefundDue: late payment
  RefundDue --> Refunded: refund issued
```

Implemented and tested in `services/core/internal/modules/marketplace/internal/connection`. Properties enforced by tests: only a confirmed payment can unlock; contact details are visible only in `Unlocked`; a payment that arrives after the connection closed always leads to `RefundDue`; repeated callbacks are harmless; every undefined transition is rejected without side effects.

### 4.3 Pricing function

For case complexity $c \in \{1,\dots,5\}$ and lawyer rank tier $t \in \{1,\dots,4\}$:

$$
\text{Fee}(c,t) = \operatorname{clamp}\!\left(\operatorname{round}_u\!\left(\frac{B_c \cdot m_t}{10000}\right),\; F_{\min},\; F_{\max}\right)
$$

- $B_c$: base fee for complexity $c$, positive and non-decreasing in $c$.
- $m_t$: rank multiplier in basis points, non-decreasing in $t$.
- $u$: rounding unit (for example 1000 rials); $F_{\min}, F_{\max}$: floor and cap.
- Lawyer tier $t$ comes from a rank score in $[0,100]$ and policy thresholds.

Implemented in `services/core/internal/modules/billing/internal/pricing`. The package ships **no prices**: a `Policy` is loaded from configuration and validated at startup (monotonicity, bounds, overflow safety), and each `Quote` records the base, multiplier and whether clamping applied, so any price can be explained to a client or an auditor. **The numbers are a business decision, to be set from pilot data (Section 4.8).**

### 4.4 Refund rules (defaults) **[CONFIRM] [VERIFY consumer-protection law]**
| Situation | Money | Result |
|---|---|---|
| Offer closes unpaid (expired, withdrawn, cancelled) | None taken | Nothing to refund |
| Payment arrives after the connection closed | Taken | **Automatic full refund** |
| Payment arrives late but the offer is still open | Taken | Honoured, unlock (fee was locked) |
| After unlock, lawyer does not respond within the SLA (default 48 h) or identity does not match the profile | Taken | Dispute upheld, **full refund**, lawyer's response score penalized |
| Client changes their mind after unlock | Taken | No refund (service delivered); stated clearly before payment |

### 4.5 Payment gateway contract
The core talks to an interface, not to a specific provider, so the gateway can be replaced:

```go
type Gateway interface {
    Create(ctx context.Context, r CreateRequest) (Redirect, error) // IdempotencyKey, AmountRial, CallbackURL, ClientRef
    Verify(ctx context.Context, authority string, expectedRial int64) (Result, error)
    Refund(ctx context.Context, refID string, amountRial int64) error // availability depends on provider [VERIFY]
}
```
Rules:
1. The browser callback is **never trusted**. The server calls `Verify` with the locked fee and compares the amount.
2. `authority` (provider transaction id) is unique in the database; processing is idempotent.
3. A timer emits `payment_expired` when the payment window ends.
4. Daily reconciliation compares the provider's settlement report with the ledger and alerts on any difference.
5. Card data never touches our servers; users pay on the provider's hosted page.
6. Which provider, whether it supports reversals and holds, and settlement terms are open items **[VERIFY]**.

### 4.6 Ledger
Double-entry in a separate schema. On unlock: debit `gateway_clearing`, credit `unlock_revenue` (plus a `tax_payable` line if a transaction tax applies **[VERIFY]**). Refund: reversing entries. Gateway fees are booked as expense on settlement. Entries are immutable.

### 4.7 Fairness safeguards
Charging more for higher-ranked lawyers creates an incentive to push clients toward them. Controls:
1. The rank score is computed only from quality inputs (verified credentials, experience, response behavior, client outcomes and reviews). **It never uses price or revenue.**
2. Offers are ordered by match relevance, not by fee. There is no paid placement in the MVP.
3. Every quote stores the policy version, so prices are reproducible.
4. Monthly audit of the correlation between revenue per result and result position.
5. Lawyers see why they were ranked and how to improve it.

### 4.8 Unit economics and calibration
Contribution margin per unlock, with fee $F$, gateway fee $g(F)$, tax pass-through $v(F)$, support cost $s$ and refund rate $r$:

$$
\text{CM} = F - g(F) - v(F) - s - r \cdot F
$$

Revenue per submitted case:

$$
\mathbb{E}[\text{Revenue}] = P(\ge 1\text{ offer}) \cdot P(\text{pay} \mid \text{offers}) \cdot \bar{F}
$$

Calibrate $B_c$ and $m_t$ in a pilot using offer-to-pay conversion by tier, refund rate, and complexity-level willingness to pay. Keep prices fixed per (complexity, tier) during a test period; do not personalize prices by client.

### 4.9 Legal and regulatory checklist **[VERIFY with counsel]**
- Whether a client-paid introduction fee is acceptable under lawyer professional rules, and how it must be described.
- Consumer-protection rules for price disclosure, refunds and invoices.
- Transaction tax and invoicing obligations for the platform fee.
- Stored-value rules: refunds are designed to go back through the gateway. An internal wallet or credit balance may need a license, so it is **not** in the MVP.
- Rules on advertising of lawyers and on publishing ratings and reviews.

### 4.10 Known risks
| Risk | Mitigation |
|---|---|
| Disintermediation (client and lawyer move off-platform after unlock) | Make the platform the best place to work: chat, vault, tracker, consultation booking, verified reviews only for platform-engaged cases |
| Rank gaming by lawyers | Outcome and review verification, anomaly detection, penalties |
| Client perceives pay-to-reach as unfair | Free submission, price before payment, refund guarantee, no hidden fees |
| Gateway cannot reverse payments | Decide before build; fall back to a manual refund process with an SLA until supported |

---

## 5. Skeleton status

| Piece | Location | Status |
|---|---|---|
| Fail-closed authorization | `internal/authz` | Done, tested |
| Pricing engine | `internal/modules/billing/internal/pricing` | Done, tested |
| Offer-first unlock state machine | `internal/modules/marketplace/internal/connection` | Done, tested |
| `marketplace` module added to the module list | ADR-0001 refined | Documented here |
| Gateway interface and adapter | `billing` | Next |
| Persistence (PostgreSQL schema, outbox) | all modules | Next |
| Identity (Keycloak) and profile | `identity`, `profile` | Next |

## 6. Open decisions
1. Confirm the reference model (Section 1) and offer-first order (Section 2). **[CONFIRM]**
2. Fee scope: one fee per lawyer unlocked (default) or one fee per case covering several lawyers.
3. Offer window, payment window and lawyer SLA durations.
4. What feeds the rank score and how outcomes are verified.
5. Payment provider and refund capability. **[VERIFY]**
6. Whether the lawyer's own fee is ever collected through the platform (not in the MVP).
