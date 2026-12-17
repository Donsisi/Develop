# My Lawyer: Next-Gen LegalTech Platform
## Architecture Blueprint v0.1

> Source brief: [`Software_Architect_Master_Prompt.md`](./Software_Architect_Master_Prompt.md)
> Status: Draft for review. Items marked **[VERIFY]** depend on local legal/regulatory confirmation and must be validated with qualified counsel before implementation.

---

## 0. Scope, Assumptions and Design Principles

### 0.1 Assumptions
| # | Assumption | Impact if wrong |
|---|---|---|
| A1 | Primary market is Iran (Persian/RTL first, Jalali calendar, IRR/IRT currency) | Localization, hosting, payment rails change |
| A2 | Citizen and case data must stay on infrastructure under local jurisdiction **[VERIFY]** | Drives the hybrid-cloud topology (Section 1.3) |
| A3 | Foreign hyperscale cloud and SaaS APIs may be unavailable or unreliable (sanctions, latency) | All critical dependencies must be self-hostable / open-source |
| A4 | Lawyers are licensed professionals whose license status is verifiable **[VERIFY]** | Onboarding and trust model |
| A5 | Attorney-client confidentiality applies to platform communications **[VERIFY]** | Justifies E2EE and strict access design |
| A6 | Team is small at start (MVP: 4 to 8 engineers) | Favors a modular monolith first, then extraction to microservices |

### 0.2 Principles
1. **Security by default**: deny-all, least privilege, encrypt everything, log everything that matters.
2. **Lawyer-in-the-loop AI**: AI assists and never gives final legal advice; every generated output is reviewable and attributable.
3. **Sovereignty and portability**: open standards and self-hostable components; no hard dependency on a single foreign vendor.
4. **Evolutionary architecture**: bounded contexts are defined on day one; physical separation into services happens when load or team size justifies it (Section 6, Phase 1 vs Phase 3).
5. **Auditability**: every access to case data is attributable to an actor, purpose and time.

---

## 1. System Architecture and Scalability

### 1.1 High-Level Architecture Diagram

```mermaid
flowchart TB
  subgraph CLIENTS["Clients"]
    WEB["Client Web App - Next.js"]
    MOB["Mobile App - React Native"]
    LAWC["Lawyer Console - Next.js"]
    ADM["Admin and Compliance Console"]
  end

  subgraph EDGE["Edge and Perimeter"]
    CDN["CDN, WAF and DDoS Shield"]
    GW["API Gateway - Envoy"]
    BFF["BFF - GraphQL"]
    WS["Realtime Gateway - WebSocket"]
  end

  subgraph MESH["Service Mesh - mTLS, SPIFFE identities, OPA policy"]
    IAM["Identity Service - Keycloak"]
    AUTHZ["Authorization Service - ReBAC"]
    USR["User and Profile Service"]
    VER["Lawyer Verification Service"]
    MATCH["Matching Engine"]
    CASE["Case Service - workflow and state machine"]
    MSG["Messaging Service - E2EE relay"]
    DOC["Document Vault Service"]
    DPROC["Document Processor - OCR, parse, risk"]
    GEN["Generative Drafting Service"]
    BILL["Billing and Payments Service"]
    NOTIF["Notification Service"]
    ANA["Analytics Service"]
    AUD["Audit and Compliance Service"]
  end

  subgraph AI["AI Plane - isolated, GPU, confidential compute"]
    EMB["Embedding Service"]
    LLM["LLM Inference - self-hosted"]
    RAG["RAG and Legal Knowledge Index"]
    GUARD["Guardrails and PII Redaction"]
  end

  subgraph DATA["Data Plane"]
    PG[("PostgreSQL - core, RLS")]
    VDB[("Vector DB - pgvector then Qdrant")]
    OS[("OpenSearch - full text, Persian analyzers")]
    OBJ[("Object Store - S3 compatible, encrypted")]
    REDIS[("Redis - cache, rate limits, sessions")]
    BUS[["Event Bus - Kafka or Redpanda"]]
    CH[("ClickHouse - analytics")]
  end

  subgraph SEC["Security Plane"]
    KMS["KMS and HSM"]
    VAULT["Secrets Manager - Vault"]
    SIEM["SIEM and Detection"]
    SCAN["Malware Scan - ClamAV"]
  end

  WEB --> CDN
  MOB --> CDN
  LAWC --> CDN
  ADM --> CDN
  CDN --> GW
  GW --> BFF
  GW --> WS
  BFF -->|gRPC| IAM
  BFF -->|gRPC| USR
  BFF -->|gRPC| MATCH
  BFF -->|gRPC| CASE
  BFF -->|gRPC| DOC
  BFF -->|gRPC| BILL
  WS --> MSG

  IAM --> AUTHZ
  USR --> VER
  MATCH --> EMB
  MATCH --> VDB
  MATCH --> OS
  CASE --> BUS
  DOC --> SCAN
  DOC --> OBJ
  DOC --> KMS
  BUS --> DPROC
  DPROC --> LLM
  DPROC --> RAG
  GEN --> LLM
  GEN --> GUARD
  RAG --> VDB
  BUS --> NOTIF
  BUS --> ANA
  BUS --> AUD
  ANA --> CH
  AUD --> SIEM

  USR --> PG
  CASE --> PG
  BILL --> PG
  MSG --> PG
  IAM --> REDIS
  GW --> REDIS
  MESH -.-> VAULT
```

### 1.2 Service Catalog and Ownership

| Service | Responsibility | Primary store | Scaling driver | Language |
|---|---|---|---|---|
| Identity | AuthN, sessions, MFA, passkeys | PostgreSQL (Keycloak), Redis | Login rate | Keycloak (Java) |
| Authorization | Relationship checks (who can see which case) | SpiceDB/OpenFGA | Request volume | Managed policy engine |
| User and Profile | Client/lawyer profiles, preferences | PostgreSQL | Moderate | Go |
| Lawyer Verification | License checks, KYC, document verification workflow | PostgreSQL, Object store | Low | Go |
| Matching Engine | Candidate retrieval, scoring, ranking, explainability | pgvector/Qdrant, OpenSearch, Redis | CPU, vector QPS | Python (FastAPI) + Go retrieval |
| Case Service | Case lifecycle, tasks, deadlines, state machine | PostgreSQL | Moderate | Go |
| Messaging | E2EE ciphertext relay, delivery, presence | PostgreSQL + Redis | Connection count | Go |
| Document Vault | Upload, versioning, envelope encryption, sharing grants | Object store, PostgreSQL | Storage, I/O | Go |
| Document Processor | OCR, parsing, clause extraction, risk detection | Object store (temp), vector DB | GPU/CPU batch | Python |
| Generative Drafting | Template + LLM drafting with citations | LLM, RAG | GPU | Python |
| Billing and Payments | Fee agreements, invoices, escrow, payouts | PostgreSQL (ledger) | Low, correctness critical | Go |
| Notification | SMS, push, email, in-app | Redis, PostgreSQL | Burst | Node.js |
| Analytics | Metrics, lawyer analytics, product analytics | ClickHouse | Data volume | Python/SQL |
| Audit and Compliance | Immutable audit trail, DSAR tooling, retention | PostgreSQL (append-only), WORM storage | Write volume | Go |

**Bounded contexts** (DDD): Identity and Access, Marketplace (profiles + matching), Case Management, Communications, Document Intelligence, Commerce (billing), Governance (audit + compliance). Cross-context communication happens through events and explicit gRPC contracts only, and no service reads another service's tables.

### 1.3 Hybrid Cloud Topology

```mermaid
flowchart LR
  subgraph REGION_A["Primary DC - in-country"]
    K1["Kubernetes cluster A"]
    DB1[("PostgreSQL primary")]
    GPU1["GPU pool"]
    HSM1["HSM"]
  end
  subgraph REGION_B["Secondary DC - in-country, different provider and AZ"]
    K2["Kubernetes cluster B"]
    DB2[("PostgreSQL standby")]
  end
  subgraph PUBLIC["Public edge - elastic"]
    EDGE["CDN, WAF, static assets, public marketing site"]
  end
  subgraph COLD["Cold backup - encrypted, offline-capable"]
    BK["Immutable backups, key escrow"]
  end
  EDGE --> K1
  EDGE --> K2
  DB1 -- streaming replication --> DB2
  DB1 -- encrypted snapshots --> BK
  K1 <-- cluster mesh --> K2
```

**Placement rules**
- **Sensitive tier** (case data, documents, messages, keys, identity): only on in-country infrastructure under direct contractual control. No third-party SaaS ever receives plaintext.
- **Elastic tier** (public marketing pages, static assets, CDN): can use public edge providers because it holds no personal case data.
- **AI plane**: GPU nodes sit inside the sensitive tier. No prompts or documents leave the perimeter.

**Availability and DR targets (proposed)**
| Tier | Availability SLO | RPO | RTO |
|---|---|---|---|
| Auth, Gateway, Case read | 99.9% | <= 1 min | <= 15 min |
| Messaging | 99.9% | <= 1 min (ciphertext) | <= 15 min |
| Document Vault | 99.9% | <= 5 min | <= 1 h |
| AI services | 99.5% (degrade gracefully) | n/a (stateless) | <= 4 h |
| Billing ledger | 99.95% | 0 (synchronous replication) | <= 30 min |

DR drills: quarterly failover game days; backup restore verified automatically every week (a backup that has never been restored is not a backup).

### 1.4 Communication Protocols

| Path | Protocol | Notes |
|---|---|---|
| Client to edge | HTTPS (TLS 1.3), HTTP/2 or HTTP/3 | HSTS, certificate pinning in mobile app |
| Edge to BFF | GraphQL over HTTPS | Persisted queries only in production, depth and cost limits |
| Public integrations | REST + OpenAPI 3.1, webhooks (HMAC-signed) | Versioned (`/v1`), rate-limited per API key |
| Service to service (sync) | gRPC over mTLS | Protobuf contracts in a shared registry, `buf` breaking-change checks in CI |
| Service to service (async) | Kafka/Redpanda events | Schema Registry (Avro/Protobuf), outbox pattern for reliability, idempotent consumers |
| Realtime | WebSocket (authenticated, per-connection token rotation) | Carries ciphertext only for messaging |
| Long-running AI jobs | Event bus + job state in PostgreSQL | Client polls or subscribes to status |

**Reliability patterns**: transactional outbox, idempotency keys on all mutating endpoints, circuit breakers and bulkheads in the mesh, timeouts with jitter, dead-letter queues with replay tooling, saga orchestration for multi-step flows (engagement, payment, escrow release).

---

## 2. Intelligence Layer

### 2.1 Semantic Matching Engine

**Goal**: given a client's case intake, return a ranked, explainable shortlist of lawyers.

```mermaid
flowchart LR
  A["Intake: free text + structured form"] --> B["Case understanding - NLP"]
  B --> C["Case vector + features"]
  C --> D["Stage 1: Hard filters"]
  D --> E["Stage 2: Candidate retrieval - ANN + BM25 hybrid"]
  E --> F["Stage 3: Feature scoring"]
  F --> G["Stage 4: Re-ranking - business rules and fairness"]
  G --> H["Top-K with explanations"]
  H --> I["Client choice, outcome and feedback"]
  I --> J["Feedback store and training data"]
  J --> F
```

**Stage 0: Case understanding.** An LLM-assisted classifier (with a constrained JSON schema) extracts: practice area (taxonomy), sub-issue, jurisdiction/court level, urgency, parties, estimated complexity tier (1 to 5), and language. Output is validated against the taxonomy; low-confidence results trigger a clarifying question to the client instead of a guess.

**Stage 1: Hard filters (boolean, never traded off).**
- License active and in good standing for the relevant jurisdiction **[VERIFY]**
- Practice area and court-level eligibility
- Conflict-of-interest check against the lawyer's existing parties
- Language and availability constraints
- Lawyer capacity (open-caseload cap)

**Stage 2: Retrieval.** Hybrid search: dense vectors (multilingual embedding model fine-tuned on Persian legal text) plus BM25 on OpenSearch with Persian analyzers; results are fused with Reciprocal Rank Fusion. Lawyer profile vectors are built from structured expertise tags, anonymized case summaries, and published materials.

**Stage 3: Multi-dimensional scoring.** For case $c$ and lawyer $\ell$:

$$
S(c,\ell) = \sum_{i=1}^{6} w_i \, f_i(c,\ell), \qquad \sum_i w_i = 1,\; f_i \in [0,1]
$$

| $f_i$ | Dimension | Definition |
|---|---|---|
| $f_1$ | Semantic expertise fit | Cosine similarity between case vector and lawyer expertise vector, calibrated per practice area |
| $f_2$ | Complexity fit | $1 - \lvert \kappa_c - \kappa_\ell \rvert / 4$ where $\kappa_c$ is the case tier and $\kappa_\ell$ is the highest tier the lawyer has handled with good outcomes |
| $f_3$ | Track record | Bayesian-smoothed success rate in the same practice area and tier (below) |
| $f_4$ | Budget fit | Overlap between client budget interval and lawyer's expected fee interval |
| $f_5$ | Responsiveness and availability | Normalized median response time and calendar availability |
| $f_6$ | Client satisfaction | Smoothed rating with recency decay |

**Track record with small-sample protection.** Raw win rates mislead when a lawyer has few cases. Use a Beta prior (shrinkage):

$$
\hat{p}_{\ell,a,t} = \frac{s_{\ell,a,t} + \alpha_{a,t}}{n_{\ell,a,t} + \alpha_{a,t} + \beta_{a,t}}
$$

where $s$ = successful outcomes, $n$ = cases, and $(\alpha, \beta)$ are fitted from the platform-wide distribution for that practice area and tier. "Success" must be defined per practice area (for example settlement within client's stated range, case closed as client-favorable, or client-confirmed objective met), because win/loss is not meaningful in every area. Outcome data is self-reported plus verified where possible, and must never be shown as a guarantee.

**Budget fit** for client interval $[b_{lo}, b_{hi}]$ and lawyer interval $[r_{lo}, r_{hi}]$:

$$
f_4 = \frac{\lvert [b_{lo}, b_{hi}] \cap [r_{lo}, r_{hi}] \rvert}{\lvert [b_{lo}, b_{hi}] \rvert}
$$

**Weights**: start with expert-set weights per practice area (a lawyer panel calibrates them). Once enough outcome data exists (target: thousands of completed matches), switch to learning-to-rank (LambdaMART or a small neural ranker) trained on engagement-accepted and outcome-satisfied labels, while keeping the interpretable score as a fallback and as an explanation source.

**Stage 4: Re-ranking and fairness.**
- Exposure fairness: prevent a few top lawyers absorbing all demand (round-robin boost for new, qualified lawyers using an epsilon-greedy or Thompson-sampling exploration budget).
- Ban use of protected attributes (gender, ethnicity, religion) as features; audit rankings for disparate impact monthly.
- Paid promotion, if ever offered, must be labeled and must not override hard filters.

**Explainability.** Every result includes top contributing factors ("Handled 14 similar tenancy disputes", "Fee range overlaps your budget"). Clients can see why; lawyers can see why they were or were not shown.

**Cold start.** New lawyers: borrow prior from practice-area average, verified credentials weight, and an onboarding case-sample questionnaire. New clients: short adaptive questionnaire.

**Performance targets**: p95 end-to-end matching < 800 ms (retrieval < 150 ms, scoring < 100 ms, LLM understanding done asynchronously on intake and cached).

**Metrics**: match acceptance rate, time-to-first-response, engagement conversion, 30/90-day client satisfaction, lawyer utilization balance (Gini coefficient), and ranking NDCG@5 against labeled data.

### 2.2 AI-Driven Document Intelligence

```mermaid
sequenceDiagram
  autonumber
  participant C as Client or Lawyer
  participant DV as Document Vault
  participant AV as Malware Scan
  participant K as KMS
  participant BUS as Event Bus
  participant DP as Document Processor (TEE)
  participant RAG as Legal Knowledge Index
  participant LLM as LLM (self-hosted)
  participant CS as Case Service

  C->>DV: Upload (TLS), declares case and purpose
  DV->>AV: Scan stream
  AV-->>DV: Clean
  DV->>K: Request data key (DEK) wrapped by tenant KEK
  K-->>DV: DEK (plaintext in memory) + wrapped DEK
  DV->>DV: Encrypt (AES-256-GCM), store ciphertext + wrapped DEK
  DV->>BUS: DocumentStored event (no plaintext)
  C->>DV: Grant AI analysis (scoped, time-boxed consent)
  DV->>BUS: AnalysisRequested event + consent token
  BUS->>DP: Job
  DP->>K: Attested decrypt request
  K-->>DP: DEK released only to attested enclave
  DP->>DP: OCR, layout parse, language detect, PII tagging
  DP->>RAG: Retrieve relevant statutes and precedents
  DP->>LLM: Structured extraction and risk prompts with citations
  LLM-->>DP: Clauses, obligations, risks, deadlines
  DP->>DV: Store analysis (encrypted), purge plaintext
  DP->>CS: Deadlines and tasks proposed
  CS-->>C: Review results (human confirmation required)
```

**Pipeline stages**
1. **Ingestion**: type sniffing, size limits, malware scan, deduplication by content hash.
2. **OCR and layout**: Persian-capable OCR (for example Tesseract fas + a layout model); handle scanned handwriting with a confidence score and human review for low confidence.
3. **Structure parsing**: segment into clauses and articles; build a clause graph (definitions, cross-references).
4. **Extraction**: parties, dates, amounts, obligations, termination and penalty clauses, jurisdiction and dispute-resolution clauses.
5. **Risk detection**: rule-based checks (missing mandatory clauses, ambiguous deadlines, unbalanced penalties) plus LLM review against a risk taxonomy. Each finding has severity, rationale and **source citation** (page, clause, retrieved statute).
6. **Generative drafting**: template-first generation (the lawyer's approved clause library), LLM fills and adapts, never free-form invention of clause text without citation. Redlining view for lawyer approval. Output carries watermark "AI-assisted draft, reviewed by <lawyer>".
7. **Quality and safety**: grounding check (every legal assertion must map to a retrieved source), hallucination detector, prompt-injection defenses (documents are treated as untrusted data, not instructions), PII redaction before any model call not running inside the enclave.

**Model strategy**
- Self-hosted open-weight LLM for sovereignty; sized by task (small model for classification and extraction, larger for drafting).
- Persian legal corpus RAG: statutes, regulations, court-published rulings, bar guidance **[VERIFY licensing of each source]**.
- Evaluation harness: golden set of annotated contracts and cases built with lawyer panel; regression-tested on each model or prompt change. Track extraction F1, citation accuracy, and unsupported-claim rate.
- Human-in-the-loop: no AI output becomes an official document, filing or client-facing advice without lawyer confirmation.

---

## 3. Security and Privacy Protocol Specification

### 3.1 Threat Model Summary (STRIDE)

| Threat | Example | Primary controls |
|---|---|---|
| Spoofing | Fake lawyer, account takeover | License verification, MFA/passkeys, device binding, risk-based step-up |
| Tampering | Altered document or ledger entry | Content hashing, append-only audit with hash chain, signed documents, ledger invariants |
| Repudiation | "I never agreed to that fee" | Signed engagement records, timestamped audit, e-signature **[VERIFY]** |
| Information disclosure | Insider reads case, breach of storage | E2EE, envelope encryption, ReBAC, break-glass with approval, DLP, field-level encryption |
| Denial of service | Volumetric attack, expensive GraphQL query | CDN/WAF, rate limiting, query cost limits, autoscaling, queue backpressure |
| Elevation of privilege | IDOR to another client's case | Central authorization on every request, object-level checks, automated authz tests |
| AI-specific | Prompt injection via document, data leakage through model | Untrusted-content handling, tool-less LLM calls, enclave isolation, output filtering, no training on customer data |

### 3.2 Zero-Trust Architecture

Principle: **never trust, always verify**, regardless of network location.

1. **Workload identity**: every service gets a SPIFFE ID (SPIRE), short-lived X.509 SVIDs (rotated <= 1 h).
2. **Mutual TLS** between all services via the mesh (Linkerd or Istio). Plaintext east-west traffic is blocked at the CNI level (default-deny NetworkPolicies).
3. **Policy decision on every call**: Envoy ext_authz to OPA, evaluating (caller identity, target resource, action, context). Policies are code, versioned in Git, tested in CI.
4. **User context propagation**: end-user token (JWT, 5 to 10 min lifetime, audience-restricted) is forwarded and verified at each hop; services also check *service* identity (both must be valid).
5. **Device and session posture**: device attestation for mobile (Play Integrity / App Attest equivalents where available), anomaly detection (impossible travel, new device), session binding to device key.
6. **Micro-segmentation**: data plane (databases, object store) reachable only from owning service identity; no human network path. Admin access via just-in-time, audited bastion with session recording.
7. **Supply chain**: signed images (Cosign), SBOM per build, admission controller blocks unsigned or vulnerable images, dependency pinning.

### 3.3 Identity and Access Management

**Authentication**
- OAuth 2.1 / OpenID Connect via self-hosted Keycloak. Authorization Code + PKCE for all clients; no implicit flow.
- Factors: passkeys/WebAuthn (preferred), TOTP, SMS OTP as fallback only (SIM-swap risk), recovery codes. Lawyers and admins: MFA mandatory, hardware key recommended for admins.
- Step-up authentication for sensitive actions: sharing documents externally, changing payout details, approving AI-generated filings, exporting data.
- Session policy: short access tokens, rotating refresh tokens with reuse detection, device-bound.

**Authorization: RBAC + ReBAC (+ ABAC context)**

Roles are coarse; *relationships* decide object access.

| Role | Examples of capability |
|---|---|
| `client` | Own profile, own cases, grant/revoke access to their lawyer |
| `lawyer` | Cases where a `lawyer_on_case` relationship exists |
| `firm_admin` | Manage firm members, firm billing, not case content by default |
| `paralegal` | Delegated subset of lawyer's cases |
| `verifier` | Review license documents (no case content) |
| `support` | Metadata only; case content only via approved break-glass |
| `auditor` | Read-only audit logs |
| `platform_admin` | Infrastructure; no application-level case access |

Example relationship tuples (SpiceDB/OpenFGA style):
```
case:123#client@user:alice
case:123#lawyer@user:bob
document:77#parent_case@case:123
document:77#viewer: case:123#lawyer   (derived)
```
ABAC overlays: time-boxed grants, purpose binding ("consultation" vs "representation"), jurisdiction, and conflict-wall rules inside firms.

**Break-glass**: support/admin access to case content requires (a) client consent or legal order, (b) second-person approval, (c) time-limited token, (d) mandatory justification; every use alerts the security team and the client is notified.

### 3.4 Data Protection

#### 3.4.1 Encryption in transit
TLS 1.3 only at edge; mTLS internally; HSTS preload; certificate transparency monitoring; mobile apps pin to a rotating set of public keys.

#### 3.4.2 Encryption at rest: envelope encryption and key hierarchy

```mermaid
flowchart TB
  ROOT["Root key - HSM, never exported, M-of-N quorum"] --> MK["Master KEK per environment"]
  MK --> TK["Tenant KEK per firm or per client"]
  TK --> DEK1["DEK per document"]
  TK --> DEK2["DEK per DB field group"]
  DEK1 --> OBJ["Ciphertext in object store - AES-256-GCM"]
  DEK2 --> COL["Field-level encrypted columns"]
```

- **Document vault**: one random 256-bit DEK per document version; AES-256-GCM; wrapped DEK stored next to ciphertext; AAD binds ciphertext to `document_id`, `version`, `tenant_id` (prevents swapping).
- **Database**: disk/TDE encryption underneath; plus **field-level encryption** for the highest-sensitivity columns (national ID, phone, bank details, case narrative).
- **Key rotation**: KEKs rotate annually (re-wrap only, no bulk re-encryption); DEKs on document update; emergency rotation runbook tested.
- **BYOK/HYOK** (Enterprise phase): large firms hold their own tenant KEK in their HSM.
- **Crypto-shredding**: deleting a tenant KEK renders its data unrecoverable, which supports erasure requests and offboarding.
- **Backups** inherit encryption; backup keys are escrowed offline with quorum recovery.

#### 3.4.3 End-to-end encrypted messaging

- **Protocol**: Signal-style X3DH key agreement + Double Ratchet (forward secrecy and post-compromise security), libsignal-based or equivalent audited implementation. Do not invent custom crypto.
- **Keys**: identity key pair per user device; signed pre-keys and one-time pre-keys uploaded to the key directory; server stores only public keys and ciphertext.
- **Multi-device and groups**: per-device sessions; group chats (client + lawyer + paralegal) use sender-key or MLS (RFC 9420) for scalability.
- **Attachments**: encrypted client-side with a random key sent inside the E2EE message; stored as opaque blobs.
- **Metadata minimization**: server sees sender, recipient, timestamp, size; padding of message sizes; no content, no previews in push notifications by default.
- **Verification**: safety-number / QR verification between client and lawyer.
- **Trade-offs (explicit)**: E2EE prevents server-side search and AI processing of chat content. Design response: client-side search index; AI analysis of chat only on-device or via explicit, per-conversation, revocable user consent where the client shares selected decrypted excerpts into the enclave.
- **Lawful/regulatory access** **[VERIFY]**: the platform cannot decrypt; if law demands retention or access, the compliance position must be decided with counsel *before* launch because it changes the architecture. A possible compromise is client-side escrow export on user request.

#### 3.4.4 Data classification and handling

| Class | Examples | At rest | In use | Retention |
|---|---|---|---|---|
| C4 Restricted | Case content, messages, documents, legal strategy | Envelope + field-level, tenant keys | Enclave / client only | Per engagement + legal hold policy |
| C3 Confidential | National ID, phone, bank details | Field-level encryption | Masked in UI, logged access | Minimum necessary |
| C2 Internal | Ratings, analytics aggregates | TDE | Normal | Defined schedule |
| C1 Public | Verified lawyer public profile | Normal | Normal | While active |

### 3.5 Application and Platform Security Controls
- Secure SDLC: threat modeling per epic, SAST/DAST, dependency and container scanning, secret scanning, mandatory code review, security champions.
- Input handling: strict schema validation at gateway, output encoding, CSP with nonces, file upload sandboxing, content-disarm for office/PDF documents.
- API security: OAuth scopes, per-object authorization tests (BOLA/IDOR checklist in CI), rate limits, bot defense, GraphQL introspection off in production.
- Secrets: Vault with dynamic DB credentials (TTL <= 1 h); no secrets in env files or images.
- Logging and detection: structured logs without plaintext PII, OpenTelemetry traces, SIEM correlation rules (mass download, privilege changes, break-glass usage), 24x7 alerting roadmap by Phase 3.
- Incident response: runbooks, severity matrix, breach-notification workflow with legal timelines **[VERIFY]**, annual tabletop exercise.
- Penetration testing: before launch, then at least annually and after major architecture changes; bug bounty program (Phase 4).

### 3.6 Immutable Audit Trail
Append-only `audit_event` table with hash chaining:

$$
h_n = H(h_{n-1} \,\Vert\, \text{canonical}(e_n))
$$

Periodic anchor of the latest hash to WORM storage (and optionally an external timestamping authority) makes tampering detectable. Every record: actor, acting-as, resource, action, purpose, result, request-id, IP/device hash. Clients can view "who accessed my case" (transparency report).

### 3.7 Compliance Mapping

| Framework | Relevant controls in this design |
|---|---|
| GDPR (as design benchmark) | Lawful basis and consent ledger, data minimization, DSAR export/erasure tooling, DPIA before launch, privacy by design, breach notification, processor agreements |
| ISO/IEC 27001 | ISMS scope, risk register, Annex A mapped to controls above, internal audits; certification target by end of Phase 3 |
| ISO/IEC 27701, 27018 | Privacy extension and cloud PII controls (optional later) |
| Local data sovereignty and privacy law **[VERIFY]** | In-country hosting for sensitive tier, local legal basis for processing, lawyer professional-secrecy rules, e-signature and e-commerce regulations, payment-system regulations |
| PCI DSS | Avoided by design: card data handled only by licensed payment gateway (hosted payment page), the platform never stores PAN |

---

## 4. Technology Stack Recommendations

Selection criteria: self-hostable, mature, strong Persian/RTL support, hireable talent, and security track record.

### 4.1 Frontend
| Concern | Choice | Rationale |
|---|---|---|
| Web framework | Next.js (React, TypeScript) | SSR for SEO on lawyer directory, strong ecosystem |
| Mobile | React Native (Expo) with shared TypeScript domain code; alternative Flutter | One team, shared validation/crypto bindings |
| UI system | Tailwind + Radix primitives + internal design system (Storybook) | Apple-grade minimalism, accessibility (WCAG 2.2 AA) |
| Localization | i18next, full RTL, Jalali calendar (jalaali-js), Persian digits, Vazirmatn font | First-class Persian experience |
| State/data | TanStack Query + GraphQL client (urql/Apollo) | Cache and optimistic updates |
| Client crypto | libsignal bindings / WebCrypto, `libsodium` | E2EE and client-side encryption |
| Offline and PWA | Service worker, secure local storage with OS keystore | Spotty connectivity |

### 4.2 Backend
| Concern | Choice | Rationale |
|---|---|---|
| Core services | Go (gRPC) | Performance, small footprint, strong concurrency |
| BFF / GraphQL | TypeScript (NestJS) | Fast product iteration, schema stitching |
| AI/ML services | Python (FastAPI, PyTorch) | ML ecosystem |
| Workflow orchestration | Temporal | Reliable sagas (engagement, payment, escrow) |
| API gateway | Envoy (Envoy Gateway) | ext_authz, rate limit, gRPC-web |
| Service mesh | Linkerd (simpler) or Istio | mTLS, retries, observability |
| Identity | Keycloak | OIDC, WebAuthn, self-hosted |
| Authorization | SpiceDB or OpenFGA + OPA | Relationship-based access + policy as code |
| Contract-first | Protobuf + buf, OpenAPI 3.1, GraphQL schema registry | Prevent breaking changes |

### 4.3 Data Layer
| Concern | Choice | Rationale |
|---|---|---|
| Relational (system of record) | PostgreSQL 16+ with RLS, Patroni HA | Strong integrity, JSONB, mature |
| Vector search | pgvector (MVP) then Qdrant or Milvus | Start simple; scale when vector count/QPS demands |
| Full-text | OpenSearch with Persian analyzers | Hybrid retrieval, legal text search |
| Cache/limits | Redis (Valkey) cluster | Sessions, rate limits, ephemeral state |
| Event streaming | Redpanda or Kafka + Schema Registry | Durable events, replay |
| Object storage | MinIO or Ceph RGW (S3 API), object lock for WORM | Self-hostable, encrypted |
| Analytics | ClickHouse | Lawyer analytics, product metrics |
| Time series | Prometheus + VictoriaMetrics | Metrics |

### 4.4 AI Stack
| Concern | Choice | Rationale |
|---|---|---|
| LLM serving | vLLM on GPU nodes; open-weight models selected by Persian legal eval | Sovereignty, cost control |
| Embeddings | Multilingual embedding model (for example bge-m3 or multilingual-e5 class) fine-tuned on legal Persian | Cross-lingual, strong retrieval |
| OCR/layout | Tesseract (fas) + layout model; evaluate commercial/self-hosted alternatives | Scanned documents |
| RAG | Chunking by legal structure (article/clause), hybrid retrieval, citation tracking | Grounded answers |
| Guardrails | Output schema validation, grounding checks, PII redaction (Presidio-style), injection filters | Safety |
| MLOps | MLflow, DVC, model registry, eval harness in CI, shadow deployments | Reproducibility |
| Confidential compute | TEE-capable nodes (AMD SEV-SNP / Intel TDX) when hardware available; otherwise hardened isolated enclave network + strict egress deny | Plaintext protection during processing |

### 4.5 DevOps and Platform
| Concern | Choice |
|---|---|
| Orchestration | Kubernetes (RKE2 or upstream), multi-cluster |
| IaC | Terraform/OpenTofu + Ansible for bare metal |
| GitOps | Argo CD, Kustomize/Helm |
| CI | GitHub Actions (with self-hosted runners inside perimeter for sensitive builds) |
| Supply chain | Cosign, Syft SBOM, Trivy/Grype, Kyverno admission policies |
| Secrets/PKI | HashiCorp Vault (or OpenBao), cert-manager, SPIRE |
| Observability | OpenTelemetry, Prometheus, Grafana, Loki, Tempo, Alertmanager |
| Security monitoring | Wazuh or Elastic Security (SIEM), Falco (runtime) |
| Backup/DR | Velero, pgBackRest, restic to immutable storage |
| Feature flags | OpenFeature + Unleash/Flagsmith |
| Environments | dev, staging (synthetic data only), prod; no prod data in lower environments |

---

## 5. UX/UI and Dashboard Ecosystem

**Design language**: calm, high-trust minimalism (generous whitespace, one accent color, plain-language legal explanations); progressive disclosure; every sensitive action explains what happens to the data. RTL-native, not mirrored afterthought.

### 5.1 Client Dashboard ("High-Trust and Minimalist")
| Module | Details |
|---|---|
| Guided intake | Conversational + structured; saves progress; plain-language case summary the client confirms |
| Match results | 3 to 5 lawyers with explanations, fee range, response time, verified badge |
| Case lifecycle tracker | Timeline: Intake, Matched, Engaged, In progress, Hearing/Negotiation, Resolution, Closed; next step and deadline highlighted |
| Secure digital vault | Folders per case, version history, per-document access list, "who viewed" log, expiring share links |
| Encrypted chat | E2EE, attachments, safety-number verification, read receipts optional |
| Legal Readiness indicator | Score and checklist showing missing documents and information needed for the lawyer to act; improves with each completed item |
| Payments | Fee agreement, milestones, invoices, escrow status |
| Privacy center | Consents, access log, export and delete requests |

**Legal Readiness (definition)**: weighted completeness of required items for the case type, $R = \sum_j v_j \cdot \mathbb{1}[\text{item}_j \text{ complete}]$ with $\sum v_j = 1$; weights come from the practice-area checklist maintained by lawyers.

### 5.2 Professional Dashboard ("High-Productivity and Automation")
| Module | Details |
|---|---|
| Smart inbox | New matches ranked, conflict check preview, one-click accept/decline with reasons |
| Caseload management | Kanban + calendar; auto-deadlines from documents and court dates; SLA timers |
| AI drafting workspace | Clause library, template engine, AI suggestions with citations, redline and approve flow |
| Document intelligence | Upload, auto-summary, risk report, comparison between versions |
| Billing and invoicing | Time tracking, fixed/hourly/milestone fees, auto-invoices, payment reconciliation, trust/escrow ledger |
| Analytics | Win/settlement rates by area, time-to-resolution, revenue, pipeline conversion, client satisfaction trends |
| Firm tools | Team roles, conflict walls, delegation, approval workflows |
| Compliance | Audit view for their own cases, retention and legal hold controls |

### 5.3 Non-functional UX requirements
WCAG 2.2 AA, p75 LCP < 2.5 s on mid-range Android over 3G/4G, offline draft saving, full Persian and English, dark mode, plain-language mode for non-lawyers, inclusive design review before launch.

---

## 6. Core Feature Roadmap

Strategy: **modular monolith first** with strict module boundaries and an event bus, extract hot paths (matching, document processor, messaging) into services as load and team size demand. This reduces operational risk during MVP while keeping the target architecture reachable.

| Phase | Window (indicative) | Goal | Key deliverables | Exit criteria |
|---|---|---|---|---|
| **0. Foundation** | Weeks 0 to 6 | De-risk legal and technical unknowns | Legal opinion (licensing, confidentiality, data hosting, e-signature, referral-fee rules) **[VERIFY]**; threat model; hosting decision; design system; lawyer panel recruited; data taxonomy (practice areas) | Signed-off compliance memo; infra baseline (K8s, CI/CD, observability, Vault) running |
| **1. MVP** | Months 2 to 5 | Prove that citizens get matched to a suitable verified lawyer | Auth (Keycloak, MFA), lawyer onboarding + license verification, profiles, guided intake, rule-based matching (hard filters + weighted score, explainable), consult request/accept, basic case tracker, vault with envelope encryption, transport-encrypted messaging, notifications (SMS/push), admin console, audit log v1, payment gateway integration for consultation fees | 50 to 100 verified lawyers; 500 completed matches; match acceptance > 40%; zero critical security findings in pen test |
| **2. Trust and Intelligence** | Months 6 to 9 | Differentiate with security and AI | E2EE messaging (Signal-style), client-side encrypted attachments, AI document parsing + risk report (lawyer-reviewed), legal-readiness indicator, ratings and verified outcomes, escrow/milestone payments, embeddings-based hybrid retrieval, privacy center and DSAR tooling | AI extraction F1 >= target on golden set; satisfaction >= 4.3/5; incident-response drill passed |
| **3. Productivity Suite** | Months 10 to 15 | Make lawyers' daily work happen on the platform | AI drafting with clause library and redlining, caseload and deadline automation, time tracking + invoicing, lawyer analytics, learning-to-rank matching, extraction of services from monolith (matching, doc processor, messaging), multi-region DR, ISO 27001 readiness | p95 matching < 800 ms; DR failover verified; ISO 27001 Stage 1 audit passed |
| **4. Enterprise** | Months 16+ | Serve firms, institutions, legal-aid orgs | Multi-tenant firm accounts, SSO (SAML/OIDC), BYOK/HYOK, conflict walls, SLAs, public API and webhooks, e-discovery-style search, advanced analytics/BI, bug bounty, optional on-prem/private deployment, integrations (court/e-filing systems where available **[VERIFY]**) | Enterprise pilot customers; ISO 27001 certified; formal SLA reporting |

**Deliberately postponed**: fully automated legal advice to citizens, outcome predictions presented as probabilities to clients, and any AI action that files or signs on behalf of a user.

---

## 7. Data Schema Strategy

### 7.1 High-Level ERD

```mermaid
erDiagram
  USER ||--o| CLIENT_PROFILE : has
  USER ||--o| LAWYER_PROFILE : has
  LAWYER_PROFILE ||--o{ LICENSE : holds
  LAWYER_PROFILE }o--o{ PRACTICE_AREA : covers
  ORGANIZATION ||--o{ MEMBERSHIP : has
  USER ||--o{ MEMBERSHIP : joins
  CLIENT_PROFILE ||--o{ CASE : opens
  CASE ||--o{ CASE_PARTICIPANT : includes
  USER ||--o{ CASE_PARTICIPANT : acts_as
  CASE ||--o{ CASE_EVENT : logs
  CASE ||--o{ MATCH : generates
  LAWYER_PROFILE ||--o{ MATCH : receives
  MATCH ||--o| ENGAGEMENT : becomes
  ENGAGEMENT ||--o{ INVOICE : bills
  INVOICE ||--o{ INVOICE_ITEM : contains
  INVOICE ||--o{ PAYMENT : settled_by
  CASE ||--o{ DOCUMENT : stores
  DOCUMENT ||--o{ DOCUMENT_VERSION : versions
  DOCUMENT_VERSION ||--o{ DOCUMENT_ANALYSIS : analyzed_by
  CASE ||--o{ CONVERSATION : has
  CONVERSATION ||--o{ MESSAGE : contains
  USER ||--o{ CONSENT : grants
  USER ||--o{ AUDIT_EVENT : generates
  MATCH ||--o{ MATCH_FEEDBACK : receives

  USER {
    uuid id PK
    string status
    timestamptz created_at
    int version
  }
  LAWYER_PROFILE {
    uuid id PK
    uuid user_id FK
    string verification_status
    numeric fee_min
    numeric fee_max
    vector expertise_embedding
  }
  LICENSE {
    uuid id PK
    uuid lawyer_id FK
    string license_no_enc
    string issuer
    date valid_until
    string status
  }
  CASE {
    uuid id PK
    uuid client_id FK
    string practice_area_code
    int complexity_tier
    string status
    bytea summary_enc
    boolean legal_hold
  }
  MATCH {
    uuid id PK
    uuid case_id FK
    uuid lawyer_id FK
    numeric score
    jsonb explanation
    string model_version
    string status
  }
  ENGAGEMENT {
    uuid id PK
    uuid match_id FK
    string fee_model
    string signed_hash
    string status
  }
  DOCUMENT_VERSION {
    uuid id PK
    uuid document_id FK
    int version_no
    string content_sha256
    bytea wrapped_dek
    string storage_key
  }
  PAYMENT {
    uuid id PK
    uuid invoice_id FK
    bigint amount_minor
    string currency
    string idempotency_key
    string status
  }
  AUDIT_EVENT {
    bigint seq PK
    uuid actor_id
    string action
    string resource
    string prev_hash
    string hash
  }
```

### 7.2 Storage Strategy per Data Type
| Data | Store | Notes |
|---|---|---|
| Identity, profiles, cases, engagements | PostgreSQL | Row-Level Security by tenant and relationship |
| Money / ledger | PostgreSQL, separate schema | Double-entry; serializable transactions for postings |
| Messages (ciphertext) | PostgreSQL (partitioned by time) | Server never sees plaintext |
| Documents (ciphertext) | Object store | Metadata and wrapped DEKs in PostgreSQL |
| Embeddings | pgvector then Qdrant | Rebuildable from source; versioned by model |
| Search index | OpenSearch | Derived data, rebuildable |
| Audit | PostgreSQL append-only + WORM export | Hash-chained |
| Analytics | ClickHouse | Pseudonymized, no C4 data |

### 7.3 Data Integrity Rules
1. **Identifiers**: UUIDv7 (time-ordered) primary keys; no sequential public IDs.
2. **Referential integrity**: enforced with foreign keys in the owning service's database; cross-service references are IDs validated via events/gRPC, never cross-DB joins.
3. **State machines**: `case.status`, `engagement.status`, `invoice.status`, `verification_status` are finite state machines; allowed transitions enforced in code and by DB `CHECK`/trigger; illegal transition attempts are logged.
4. **Money**: integer minor units (`bigint`) + ISO currency code; explicit handling of Rial vs Toman (store Rial, display conversion only); rounding policy documented; ledger entries are immutable, corrections via reversing entries.
5. **Idempotency**: unique `(idempotency_key, tenant)` on all payment and engagement mutations.
6. **Concurrency**: optimistic locking via `version` column; serializable isolation for ledger postings.
7. **Immutability**: signed engagements and published document versions are write-once; changes create a new version linked by `supersedes_id`.
8. **Tenant isolation**: `tenant_id` on every tenant-scoped table; PostgreSQL RLS policies enforce it; automated tests attempt cross-tenant reads on every release.
9. **Soft delete and legal hold**: `deleted_at` + `legal_hold` flags; physical purge by retention job only when no hold; crypto-shredding for erasure.
10. **Retention**: policy table per data class (for example, messages/documents follow the engagement retention agreed in terms and legal minimums **[VERIFY]**); automated, audited purge.
11. **PII minimization and separation**: PII in dedicated tables/columns with field-level encryption; analytics receives pseudonymous IDs (HMAC with rotating salt).
12. **Validation**: schema validation at API edge, DB constraints (NOT NULL, CHECK, UNIQUE, exclusion constraints for overlapping bookings), enumerations from reference tables.
13. **Event contracts**: versioned schemas, backward-compatible evolution, outbox ensures an event is published if and only if the transaction commits.
14. **Consent ledger**: every processing purpose (AI analysis, analytics, marketing) has an explicit, timestamped, revocable consent row checked at runtime.
15. **Model provenance**: every AI output stores `model_version`, `prompt_version`, `retrieval_ids`, reviewer, and review outcome for auditability.

### 7.4 Scaling and Partitioning
- Time-partition `message`, `audit_event`, `case_event`; hash-partition large tenant tables by `tenant_id` when a single node saturates.
- Read replicas for analytics-adjacent reads; CQRS read models for dashboards.
- Vector index sharding by practice area first (natural locality), then by hash.

---

## 8. Financial and Legal-Contractual Implications

### 8.1 Cost Structure (qualitative; numbers to be filled from vendor quotes)
| Driver | Notes | Control lever |
|---|---|---|
| GPU inference and training | Largest variable cost with AI features | Small models for routine tasks, batching, caching, quantization, async processing |
| Storage and bandwidth | Documents accumulate | Tiering, dedup by hash, retention policy |
| KMS/HSM and security tooling | Fixed, front-loaded | Shared HSM, open-source stack |
| Compliance (pen tests, ISO 27001 audit, legal counsel) | Periodic, significant | Plan per phase, reuse evidence |
| Support and lawyer verification | Scales with onboarding | Automation of document checks, tiered verification |
| Payment gateway fees | Variable per transaction | Fee pass-through policy |

### 8.2 Revenue Model Options
1. **Lawyer SaaS subscription** (practice management, AI drafting): predictable recurring revenue.
2. **Platform service fee** on engagements (fixed or percentage), only if permitted by professional rules **[VERIFY]**.
3. **Pay-per-use AI document analysis** for clients.
4. **Enterprise/firm licenses** (SSO, BYOK, SLAs, API).

Unit economics to track (formulas):

$$
\text{LTV} = \text{ARPU} \cdot \frac{\text{Gross Margin}}{\text{Churn rate}}, \qquad
\text{CAC payback (months)} = \frac{\text{CAC}}{\text{ARPU} \cdot \text{Gross Margin}}
$$

$$
\text{AI gross-margin impact} = \frac{\text{GPU hours} \times \text{cost per hour}}{\text{Revenue from AI features}}
$$

Two-sided marketplace metrics: liquidity (share of cases that receive >= 1 accepted match within 24 h), take rate, repeat-engagement rate, supply concentration (Gini).

### 8.3 Legal and Contractual Checklist **[VERIFY with counsel]**
| Area | Question to resolve | Architectural consequence |
|---|---|---|
| Lawyer licensing and advertising rules | What may a platform say about lawyers? Are rankings or paid placement allowed? | Ranking transparency, labeling, no pay-to-rank |
| Referral / fee-splitting restrictions | Can the platform take a percentage of legal fees? | Subscription-only vs commission model |
| Unauthorized practice of law | When does AI output count as legal advice? | Lawyer-in-the-loop, disclaimers, scoping of citizen-facing AI |
| Professional secrecy / privilege | Does platform operation endanger privilege? | E2EE, access controls, subpoena handling policy |
| Data protection and localization | Hosting location, cross-border transfer, retention minimums | Hybrid topology, retention engine |
| Electronic signature and contracts | Legal weight of e-signed fee agreements | Signed hash, timestamp authority, evidence package |
| Payments and escrow | Licensing for holding client funds | Use licensed gateway/escrow partner; do not custody funds directly |
| Liability allocation | Platform vs lawyer vs client | Terms of Service, lawyer agreement, limitation clauses, insurance |
| Terms for AI use | Consent to process documents, no-training guarantees | Consent ledger, DPA templates |
| Tender/procurement for infrastructure vendors | Contracts for hosting, HSM, SMS gateway | SLAs, exit clauses, data return/destruction, audit rights |

---

## 9. Risk Register (Top Items)

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | Regulatory uncertainty on platform model (fees, AI, privilege) | High | High | Phase 0 legal opinion; configurable business rules; modular revenue model |
| R2 | Infrastructure dependency/sanctions on key vendors | High | High | Self-hostable open-source stack; multi-provider in-country DR |
| R3 | Cold-start marketplace (not enough lawyers or clients) | High | High | Start with one city and 2 to 3 practice areas; lawyer-first onboarding; manual concierge matching at first |
| R4 | AI hallucination in legal context | Medium | High | Grounded generation with citations, lawyer approval, eval harness, scope limits |
| R5 | Data breach of case data | Low-Medium | Critical | E2EE, envelope encryption, ReBAC, break-glass, pen tests, incident drills |
| R6 | Persian legal NLP quality | Medium | Medium | Fine-tuning on curated corpus, lawyer-annotated evals, fall back to rules |
| R7 | Over-engineering for team size | Medium | Medium | Modular monolith in MVP; extract services on measured need |
| R8 | E2EE vs required regulatory access conflict | Medium | High | Decide policy in Phase 0; design export/escrow options early |

---

## 10. Open Decisions for the Product Owner

1. Launch geography and first practice areas (suggest: tenancy, family, contracts/commercial).
2. Revenue model (subscription vs fee share) after legal opinion.
3. Hosting providers shortlist and GPU availability.
4. E2EE scope in MVP vs Phase 2 (this blueprint defers it to Phase 2 to ship sooner; confirm risk appetite).
5. Lawyer verification source of truth (bar association, judiciary registries, manual document review).
6. Which AI features are citizen-facing vs lawyer-only.

---

## Appendix A: Suggested Repository Layout

```
My-Lawyer/
  docs/
    Software_Architect_Master_Prompt.md
    Architecture_Blueprint.md
    adr/                 # Architecture Decision Records (0001-...)
  apps/
    web/                 # Next.js client + lawyer console
    mobile/              # React Native
  services/
    core/                # modular monolith (Go) for MVP
    matching/            # Python, extracted in Phase 3
    doc-processor/       # Python, extracted in Phase 3
  packages/
    proto/               # protobuf contracts
    ui/                  # design system
    crypto/              # client crypto wrappers
  infra/
    terraform/  k8s/  policies/ (OPA, Kyverno)
  .github/workflows/
```

## Appendix B: First Architecture Decision Records to Write
- ADR-0001 Modular monolith first, service extraction criteria
- ADR-0002 Keycloak + SpiceDB for identity and authorization
- ADR-0003 Envelope encryption and key hierarchy
- ADR-0004 E2EE protocol choice (Double Ratchet vs MLS) and phasing
- ADR-0005 LLM hosting, model selection and evaluation policy
- ADR-0006 Hosting topology and data residency
- ADR-0007 Money representation and ledger design
