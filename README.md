# My Lawyer

A LegalTech platform that makes legal help easy to reach: citizens describe their case, get matched to a verified lawyer, and manage the case, documents and communication in one secure place.

**Status:** early design and scaffolding. Nothing here is production-ready.

## Documentation
- [Master prompt (project brief)](docs/Software_Architect_Master_Prompt.md)
- [Architecture Blueprint v0.1](docs/Architecture_Blueprint.md)
- [Product reference model and monetization](docs/Product_Reference_Model.md)
- [Architecture Decision Records](docs/adr/README.md)
- [Working from a phone (Termux and Acode)](docs/DEV_ON_PHONE.md)
- [Security policy](SECURITY.md)

## Repository layout

```
docs/                    Blueprint, reference model and ADRs
services/core/           Go modular monolith (see ADR-0001)
infra/docker/            Local development stack
.github/                 CODEOWNERS and CI
```

Planned (not created yet): `apps/web`, `apps/mobile`, `packages/proto`, `packages/ui`, `infra/terraform`, `infra/k8s`.

## Quick start (local)

Requirements: Go 1.24+, Docker with Compose.

```bash
make test        # format check, vet, and race-enabled tests for the core service
make run         # starts core on 127.0.0.1:8080
curl -s localhost:8080/healthz

cp infra/docker/.env.example infra/docker/.env   # then edit the values
make dev-up      # PostgreSQL, Redis, MinIO, Keycloak, SpiceDB (bound to localhost only)
make dev-down
```

## Ground rules
1. **No real client data, credentials or keys in this repository, ever.** Use synthetic data only.
2. Every object-level access goes through `authz.Require`; the system fails closed.
3. Architecture changes are recorded as ADRs.
4. Anything depending on local law is marked **[VERIFY]** until counsel confirms it.
