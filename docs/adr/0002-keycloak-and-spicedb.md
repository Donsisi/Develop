# ADR-0002: Keycloak for Authentication, SpiceDB for Authorization

- **Status:** Proposed
- **Date:** 2026-12-14
- **Deciders:** Product owner, lead architect, security lead
- **Related:** [Architecture Blueprint](../Architecture_Blueprint.md) sections 3.2 and 3.3

## Context
The platform handles privileged legal data where a single authorization mistake (an IDOR, a lawyer seeing a case they were not assigned to) is a severe incident. Access depends on **relationships** (this lawyer is on this case; this client shared this document until Friday), not just on roles. Authentication must support MFA and passkeys, and must be self-hostable because foreign identity SaaS may be unavailable or unacceptable for data residency **[VERIFY]**.

Retrofitting an authorization model after launch is one of the most expensive changes in a system, so the model is chosen up front.

## Decision

### Authentication: Keycloak (self-hosted)
- OIDC with Authorization Code + PKCE for all clients; implicit and password grants disabled.
- One realm for the product; separate public clients for web, mobile, and admin console.
- Factors: WebAuthn/passkeys preferred, TOTP, SMS OTP only as fallback and never as the sole factor for lawyers or admins. Required actions enforce MFA enrollment for lawyers and staff.
- Access tokens: 5 to 10 minutes, audience-restricted. Refresh tokens rotate with reuse detection.
- Token claims stay minimal: `sub`, coarse `roles`, `acr`/`amr` (to prove step-up). **No** case or relationship data in tokens, because it would go stale and leak.
- Step-up authentication (higher `acr`) required for: external document sharing, payout detail changes, data export, approving AI-generated filings, break-glass.

### Authorization: SpiceDB (Zanzibar-style ReBAC), with OPA for coarse policy
- **SpiceDB** answers 'can subject S do permission P on resource R?' for all object-level access. It is the single source of truth for case, document, and conversation access.
- **OPA** (via Envoy ext_authz) handles coarse, stateless checks only: route-level role checks, rate and tenant policy, deny-by-default.
- Services never implement their own object-level rules; they call the `authz` interface in `core`, which wraps SpiceDB. This keeps SpiceDB replaceable (OpenFGA is the fallback).

Schema sketch (not final):

```
definition user {}

definition organization {
  relation admin: user
  relation member: user
}

caveat not_expired(now timestamp, expires_at timestamp) {
  now < expires_at
}

definition case {
  relation client: user
  relation lawyer: user
  relation paralegal: user
  relation org: organization
  relation break_glass: user with not_expired

  permission view = client + lawyer + paralegal + break_glass
  permission manage = lawyer
  permission grant_access = client
}

definition document {
  relation parent: case
  relation shared_with: user with not_expired

  permission view = parent->view + shared_with
  permission share = parent->grant_access
}
```

Important behaviors:
- **Time-boxed sharing and break-glass** are relationships carrying an expiry caveat, so access ends without a cleanup job.
- **Firm admins do not automatically see case content.** `organization#admin` is deliberately not in `case#view`.
- **Support staff** have no case relation by default; break-glass creates a time-limited `break_glass` relation after approval (see the break-glass flow in the blueprint) and notifies the client.

### Consistency and enforcement rules
1. Relationship writes happen in the same business flow as the data change using the transactional outbox (ADR-0001). A reconciliation job compares PostgreSQL case participants with SpiceDB relationships nightly and alerts on drift.
2. After a write that **removes** access, store the returned consistency token (ZedToken) with the resource and use `at_least_as_fresh` on subsequent checks, so revocation is never served from a stale cache.
3. List endpoints use bulk checks or LookupResources with pagination. Fetching a list and then checking each item one by one (N+1) is forbidden by review checklist.
4. Automated authorization tests: for each endpoint, a matrix test asserts that an unrelated user, another client's lawyer, and an expired grant are all denied. These run on every PR.
5. SpiceDB uses its own PostgreSQL instance, separate from application data, with mTLS and its own backup policy.

## Alternatives considered
| Option | Why rejected |
|---|---|
| Auth0 / Cognito / other hosted identity | Data residency and availability risk, foreign dependency, cost at scale |
| Ory Kratos/Hydra | Good components, but more assembly for MFA/passkey UX and admin tooling than Keycloak provides out of the box |
| Plain RBAC with `if` statements in code | Cannot express per-case relationships, high risk of IDOR bugs, no central audit |
| OpenFGA | Credible alternative; SpiceDB chosen for caveats (expiring grants) and explicit consistency tokens. Kept as fallback behind the `authz` interface |
| Custom authorization tables | Reinvents a hard problem; weak at nested/derived permissions and consistency |

## Consequences
**Positive**
- One place to reason about, test, and audit who can access what. Natural fit for legal workflows (delegation, sharing, conflict walls later).
- Authorization changes (for example, adding a paralegal role) are schema changes, not code hunts.

**Negative / risks**
- Two more stateful systems to operate (Keycloak and SpiceDB). Mitigation: managed via GitOps, HA from Phase 1 in staging and production, documented runbooks.
- Keycloak is resource-heavy and upgrade-sensitive. Mitigation: pin versions, test upgrades in staging, keep themes and SPIs minimal.
- Extra network hop on each check (typically low milliseconds). Mitigation: co-locate, enable SpiceDB cache, batch checks.
- Dual-write drift between PostgreSQL and SpiceDB. Mitigation: outbox plus nightly reconciliation and alerting.
- Team learning curve for ReBAC modeling. Mitigation: schema reviews by the security lead, a model test suite.

## Revisit triggers
- p95 authorization check latency above 20 ms at expected load.
- Keycloak operational incidents (for example, more than 2 Sev-2 per quarter attributable to it).
- A required enterprise feature (SAML federation, SCIM) that Keycloak cannot provide acceptably.
- A reconciliation drift rate that cannot be driven to zero.
