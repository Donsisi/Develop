# Architecture Decision Records (ADR)

This folder records significant architecture decisions for My Lawyer, with the context, the options considered, and the consequences accepted. Source of the decisions: [Architecture Blueprint](../Architecture_Blueprint.md).

## Rules
1. One decision per file, numbered sequentially: `NNNN-short-title.md`.
2. Lifecycle: `Proposed` -> `Accepted` -> (`Superseded by ADR-XXXX` | `Deprecated`). Only the product owner / lead architect moves a record to `Accepted`.
3. An accepted ADR is not edited except for typos and status. To change a decision, write a new ADR that supersedes it.
4. Every ADR lists **revisit triggers**: measurable conditions that force a re-evaluation.
5. Anything depending on local law is marked **[VERIFY]** and needs counsel sign-off before acceptance.

## Index

| ID | Title | Status |
|---|---|---|
| [0001](./0001-modular-monolith-first.md) | Modular monolith first, extraction by measured criteria | Proposed |
| [0002](./0002-keycloak-and-spicedb.md) | Keycloak for authentication, SpiceDB for authorization | Proposed |
| [0003](./0003-envelope-encryption-key-hierarchy.md) | Envelope encryption and key hierarchy | Proposed |
| 0004 | E2EE protocol choice (Double Ratchet vs MLS) and phasing | Planned |
| 0005 | LLM hosting, model selection and evaluation policy | Planned |
| 0006 | Hosting topology and data residency | Planned |
| 0007 | Money representation and ledger design | Planned |
| [0008](./0008-client-paid-connection-fee.md) | Client-paid connection fee, free lawyer panel | Proposed |

## Template

```markdown
# ADR-NNNN: Title

- **Status:** Proposed
- **Date:** YYYY-MM-DD
- **Deciders:**
- **Related:**

## Context
Forces, constraints, assumptions.

## Decision
What we will do, stated in active voice.

## Alternatives considered
Option, why rejected.

## Consequences
Positive, negative, risks, mitigations.

## Revisit triggers
Measurable conditions.
```
