# ADR-0008: Client-Paid Connection Fee, Free Lawyer Panel

- **Status:** Proposed
- **Date:** 2026-12-14
- **Deciders:** Product owner, lead architect
- **Related:** [Product Reference Model](../Product_Reference_Model.md), refines [Architecture Blueprint](../Architecture_Blueprint.md) section 8.2, adds the `marketplace` module to [ADR-0001](./0001-modular-monolith-first.md)

## Context
The product owner decided that lawyers use the panel for free with no signup fee, and that clients sign up for free but pay the platform, through a payment gateway, when they select a lawyer, with the amount depending on the case and the lawyer's rank. The reference marketplace (LegalMatch) charges lawyers a membership instead, so this model is deliberately the reverse and needs its own safeguards: clients must trust the price, and the platform must not be tempted to rank by revenue.

## Decision
1. **Revenue source:** a one-time **connection fee** paid by the client to unlock one lawyer's offer. Lawyers pay nothing to join, receive briefs, or send offers.
2. **Order:** offer-first. Lawyers respond to an anonymized brief; the client chooses an offer and pays; contact, chat and consultation booking then unlock. (Request-first, pay before the lawyer accepts, is rejected because it creates frequent refunds.)
3. **Price:** `Fee = clamp(round(base(case complexity) x multiplier(lawyer rank tier)), min, max)`, computed by `billing/internal/pricing` from a validated, versioned `Policy` loaded from configuration. The fee is **locked** when the offer is created and shown before payment. No personalized or demand-based pricing.
4. **State machine:** `marketplace/internal/connection` is the single source of truth for whether money is earned (`Unlocked`) or owed back (`RefundDue`). A payment that arrives after the connection closed always goes to `RefundDue`. Events are idempotent.
5. **Payments:** behind a `Gateway` interface (create, verify, refund). Callbacks are untrusted; the server verifies the amount against the locked fee. Daily reconciliation against the provider's settlement report.
6. **Ledger:** double-entry in its own schema, immutable entries, reversing entries for refunds.
7. **Fairness:** the rank score never uses price or revenue; offers are ordered by relevance; no paid placement in the MVP; each quote records the policy version; monthly audit of revenue-versus-position correlation.
8. **Scope limits for the MVP:** the lawyer's own fee is agreed outside the platform; no internal wallet or stored value (refunds go back through the gateway).

## Alternatives considered
| Option | Why not (now) |
|---|---|
| Lawyer subscription like the reference | Contradicts the owner's decision; kept as a later optional tier (analytics, tools) |
| Percentage commission on the lawyer's fee | Needs the platform in the money flow of legal fees and raises fee-splitting risk **[VERIFY]** |
| Request-first payment | Frequent refunds, worse client trust, more gateway reversals |
| Dynamic or auction pricing | Perceived as unfair, hard to explain, conflicts with the transparency principle |
| Internal wallet for refunds | May require a stored-value license **[VERIFY]** |

## Consequences
**Positive:** free supply side speeds lawyer onboarding; clients pay only for a lawyer who already said yes; prices are explainable; the money-critical logic is small, pure and exhaustively tested.

**Negative / risks:**
- Higher-tier lawyers earn the platform more, which creates a conflict of interest. Mitigated by the fairness controls above, and the rank definition must be reviewed by counsel and the lawyer panel.
- Disintermediation after unlock. Mitigated by making the platform the best place to work together.
- Gateway capabilities (reversals, settlement) are unconfirmed **[VERIFY]**; refunds may start as a manual process.
- Legal acceptability of a client-paid introduction fee is unconfirmed **[VERIFY]**.

## Revisit triggers
- Offer-to-pay conversion stays below the pilot target, or refund rate exceeds 10 percent of unlocks.
- Counsel advises that the fee model is not permissible, or requires a different structure.
- The chosen gateway cannot support reversals.
- Evidence that rank tier and revenue are influencing result ordering.
