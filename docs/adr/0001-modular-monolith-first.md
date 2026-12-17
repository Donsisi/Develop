# ADR-0001: Modular Monolith First, Service Extraction by Measured Criteria

- **Status:** Proposed
- **Date:** 2026-12-14
- **Deciders:** Product owner, lead architect
- **Related:** [Architecture Blueprint](../Architecture_Blueprint.md) sections 1.2 and 6

## Context
The target architecture in the blueprint has about 14 services. The MVP team is small (4 to 8 engineers), domain boundaries are not yet validated by real usage, and the largest risks at this stage are legal and market risks, not scale. A distributed system adds fixed costs that a small team pays on every feature: network failure modes, distributed transactions, contract versioning, per-service CI/CD, tracing, and on-call surface.

## Decision
1. **One deployable `core` (Go) for the MVP**, organized as modules that match the bounded contexts: Identity adapter, User/Profile, Lawyer Verification, Case, Messaging relay, Document Vault (metadata and key handling), Billing, Notification, Audit.
2. **Strict module boundaries, enforced by tooling, not by convention:**
   - One Go package tree per module; other modules call it only through its public interface.
   - Interfaces are defined in Protobuf under `packages/proto` even while calls are in-process, so extraction later does not change contracts.
   - Each module owns its own PostgreSQL **schema** and DB role. No cross-schema reads or joins; cross-module data comes through the interface.
   - Cross-module side effects use domain events written through a **transactional outbox**. The same outbox later feeds Kafka/Redpanda when services are extracted.
   - Architecture tests in CI (for example `go-arch-lint` or `depguard`) fail the build on forbidden imports.
3. **Some components are separate deployables from the day they exist**, because their runtime, hardware, or security boundary differs fundamentally:
   - Keycloak (Java, separate lifecycle).
   - AI workers: embedding, OCR, document processor, LLM serving (Python, GPU, enclave isolation, no inbound access from the internet).
   - Note: this refines blueprint section 6, which listed document-processor extraction in Phase 3. The document processor is born as a separate worker in Phase 2 because it handles plaintext documents and needs isolation.
4. **Extraction criteria.** A module is extracted into its own service when **at least two** of the following are true and measured:
   - Independent scaling profile: more than 3x skew in resource needs versus the rest of `core`.
   - Distinct failure-isolation or security boundary is required (for example, to shrink compliance scope).
   - Different language/runtime is clearly better for the workload.
   - Two or more squads are blocked by shared deploys (deploy lead time or merge-conflict metrics).
   - Release cadence conflict (for example, ML models released weekly while billing releases monthly).
5. **Expected extraction order:** Document Processor (already separate), Messaging relay (connection scaling), Matching (ML cadence), Billing (audit-scope separation).

## Alternatives considered
| Option | Why rejected |
|---|---|
| Microservices from day one | Operational cost and distributed-consistency complexity with no demonstrated scaling need; slows MVP |
| Unstructured monolith | Cheapest now, very expensive to split later; violates the evolutionary-architecture principle |
| Serverless functions | Conflicts with sovereignty and self-hosting constraints, cold starts hurt realtime messaging |

## Consequences
**Positive**
- Fast iteration, local transactions for critical flows (engagement + ledger posting), simple local development and debugging, lower infrastructure cost.
- Contracts and outbox make later extraction mostly mechanical.

**Negative / risks**
- Single blast radius: a defect in one module can take down `core`. Mitigation: per-module resource limits, circuit breakers on external calls, feature flags, canary releases, aggressive timeouts.
- Whole-`core` horizontal scaling only. Mitigation: stateless instances behind the gateway; read replicas; extraction criteria above.
- Boundary erosion under deadline pressure. Mitigation: architecture tests are a blocking CI check; boundary violations require an ADR to waive.

## Revisit triggers
- p95 latency of any module's endpoints is more than 2x its SLO while other modules are healthy.
- Median deploy lead time for `core` exceeds 1 day, or more than 2 squads exist.
- A compliance or audit scope reduction can be achieved only by physical separation (for example, payment-related code).
- Core team size exceeds 12 engineers.
