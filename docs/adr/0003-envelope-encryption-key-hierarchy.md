# ADR-0003: Envelope Encryption and Key Hierarchy

- **Status:** Proposed
- **Date:** 2026-12-14
- **Deciders:** Product owner, lead architect, security lead
- **Related:** [Architecture Blueprint](../Architecture_Blueprint.md) section 3.4; ADR-0004 (E2EE, planned)

## Context
Case documents and narratives are the most sensitive assets. Requirements:
- Protect data at rest against storage compromise, stolen backups, and curious operators.
- Support per-tenant isolation, key rotation without bulk re-encryption, and erasure on request or at retention end.
- Work in an in-country, self-hosted environment where cloud KMS services may not be available **[VERIFY hosting options]**.
- Be implementable by a small team using audited libraries only (no custom cryptography).

This ADR covers **server-managed** encryption (Phase 1 and 2). End-to-end encrypted messaging keys are a separate concern (ADR-0004). Optional client-held-key documents, which would conflict with server-side AI processing, are explicitly out of scope here.

## Decision

### 1. Key hierarchy

| Level | Key | Where it lives | Rotation |
|---|---|---|---|
| L0 | Root key | HSM (target) or Shamir-split unseal shares (interim) | Ceremony-based, rare |
| L1 | Master KEK per environment | Vault Transit, protected by L0 | Annual |
| L2 | Tenant KEK (tenant = client account or firm) | Vault Transit key, one per tenant | Annual, plus on suspected compromise |
| L3 | DEK per document version, and per field-group per tenant | Stored **wrapped** by the L2 key next to the ciphertext | Per new version |

### 2. Algorithms and libraries
- Data encryption: **AES-256-GCM** through an audited library. Use **Tink Streaming AEAD** (AES256_GCM_HKDF family) for large files, which provides chunked encryption, per-chunk nonces, and truncation protection. No hand-rolled nonce management.
- DEK wrapping: Vault Transit (`aes256-gcm96` key type) via the generate-data-key / encrypt operations.
- **Associated data (AAD)** binds each ciphertext to its identity: `tenant_id | document_id | version_no`. A ciphertext copied to another record fails authentication.
- Randomness only from the OS CSPRNG. DEKs are never derived from user passwords.

### 3. Write and read paths
- **Write:** Vault Transit issues a fresh DEK (plaintext + wrapped). `core` encrypts the stream, stores ciphertext in the object store and the wrapped DEK, key version, algorithm id, and content hash in PostgreSQL. Plaintext DEK is zeroed from memory immediately.
- **Read:** `core` authorizes (ADR-0002), asks Vault Transit to unwrap the DEK under the tenant KEK, decrypts the stream. DEKs may be cached in memory for at most 5 minutes (LRU, never written to disk or logs).
- **Every unwrap** emits an audit event (actor, purpose, document, result) to the hash-chained audit log.

### 4. Field-level encryption
Highest-sensitivity columns (national ID, phone, bank details, case narrative) are encrypted with a tenant-scoped field DEK. Where equality lookup is needed (for example, find a user by phone), use a **blind index**: an HMAC with a separate index key, truncated to reduce linkage, never the encryption key itself.

### 5. Rotation
- **KEK rotation (annual):** rotate the Vault key, then lazily `rewrap` stored wrapped DEKs in a background job (data is not re-encrypted). Raise the minimum decrypt version only after rewrap completes and is verified.
- **DEK:** new DEK on every new document version; no in-place re-encryption of old versions unless a compromise is suspected.
- **Emergency rotation runbook** (suspected key compromise): rotate L2 for affected tenants, rewrap, re-encrypt affected documents with new DEKs, invalidate caches. Rehearsed twice a year.

### 6. Erasure by crypto-shredding
Deleting a tenant KEK makes all wrapped DEKs, and thus all documents of that tenant, unrecoverable.
- Allowed only when retention has expired, no `legal_hold` is set, and two authorized people approve. Destruction is scheduled with a 30-day grace period.
- **Backup caveat:** Vault snapshots contain the KEK. Shredding is effective only after every snapshot containing the key has expired, so Vault snapshots have a bounded retention (target 35 days) and the user-facing erasure SLA states this honestly.

### 7. Root of trust, interim and target
- **Target (by Phase 3):** HSM-backed root with quorum-controlled operations.
- **Interim (MVP), if an in-country HSM is not procurable:** Vault with Shamir unseal shares (for example 3-of-5) held by named, separate custodians, with an offline encrypted escrow copy. This is a **documented accepted risk**, reviewed at each phase gate. Whether auto-unseal against an HSM is available depends on the Vault/OpenBao edition used **[VERIFY before choosing]**.

### 8. Access control to keys
- Each service gets its own Vault policy through its workload identity (SPIFFE or Kubernetes auth). Only `core` (vault module) and the document processor (via attested access, see below) may unwrap DEKs.
- Decrypt rate limits and anomaly alerts: a spike in unwraps, or unwraps outside business patterns, pages security.
- **Document processor (AI):** receives a short-lived, single-document, single-purpose unwrap grant bound to a client consent record. In Phase 2 with confidential-computing hardware, the release is conditional on enclave attestation; without it, the processor runs in an isolated network segment with egress denied and plaintext purged after the job.

## Alternatives considered
| Option | Why rejected |
|---|---|
| Disk/TDE encryption only | Does not protect against a compromised application, DB dump with access, or give per-tenant erasure |
| One global key for all data | One compromise exposes everything; no tenant-level shredding |
| Per-document passphrase from user | Poor UX and recovery, breaks AI processing and sharing; belongs to a future optional zero-knowledge vault |
| Cloud KMS (AWS/GCP/Azure) | Likely unavailable or non-compliant for sensitive-tier data in this market **[VERIFY]** |
| Hand-written AES-GCM with custom nonce scheme | Nonce reuse is catastrophic; use Tink streaming AEAD instead |
| Per-case KEKs | Finer erasure, but multiplies keys and operational complexity. Revisit if the product needs case-level crypto-shredding |

## Consequences
**Positive**
- Stolen storage or backups are ciphertext without the tenant keys. Tenant offboarding and erasure requests become a key operation.
- Rotation cost is metadata-only (rewrap), not bulk data re-encryption.
- Every key use is attributable in the audit log.

**Negative / risks**
- **Server-side keys mean the platform can decrypt.** A compromised `core` with legitimate Vault access can read data; envelope encryption does not defend against that. Mitigations: narrow Vault policies, unwrap audit and rate limits, break-glass controls, and E2EE for messages (ADR-0004).
- Vault becomes a critical dependency: if it is down, documents cannot be read. Mitigation: HA cluster across both data centers, tested restore, bounded DEK cache for brief outages.
- Performance overhead on each unwrap (milliseconds); mitigated by the DEK cache.
- Key custodian turnover and ceremony discipline are organizational risks. Mitigation: documented procedures, access reviews every quarter.

## Revisit triggers
- An in-country HSM becomes available (move L0 to HSM, drop interim Shamir arrangement).
- A customer or regulator requires client-held keys (BYOK/HYOK, planned for Phase 4) or case-level shredding.
- Unwrap latency or Vault load becomes a measurable bottleneck.
- A change in law on retention, lawful access, or key custody **[VERIFY]**.
