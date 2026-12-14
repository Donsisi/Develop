# Security Policy

This project will handle privileged legal information. Security reports are taken seriously, and early reports are welcome.

## Reporting a vulnerability
- Use GitHub **private vulnerability reporting** (Security tab of this repository, 'Report a vulnerability').
- Do **not** open a public issue or pull request for a suspected vulnerability.
- Include: affected component, steps to reproduce, impact, and any suggested fix.

The project is in early development and has no production deployment. There is no bug bounty yet (planned for Phase 4 of the roadmap).

## Rules for contributors
1. **No secrets in Git.** Credentials, API keys, private keys, tokens and `.env` files are never committed. If a secret is committed by mistake, treat it as compromised: rotate it first, then clean history.
2. **No real personal or case data** in code, tests, fixtures, screenshots, issues or logs. Use synthetic data.
3. **Fail closed.** New endpoints must call `authz.Require` before accessing case, document or conversation data, and must include a test proving that an unrelated user is denied.
4. **No custom cryptography.** Use audited libraries as specified in the ADRs.
5. **Log without PII.** Never log document contents, message contents, national IDs, phone numbers or tokens.
6. **Dependencies:** pin versions; review new dependencies for maintenance status and licensing.

## Design references
- [Architecture Blueprint, section 3](docs/Architecture_Blueprint.md)
- [ADR-0002: Keycloak and SpiceDB](docs/adr/0002-keycloak-and-spicedb.md)
- [ADR-0003: Envelope encryption](docs/adr/0003-envelope-encryption-key-hierarchy.md)
