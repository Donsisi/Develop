# Module conventions (ADR-0001)

`core` is one deployable made of modules that follow the bounded contexts in the blueprint: identity adapter, profile, verification, cases, messaging, vault, billing, notification, audit.

## Layout

```
internal/modules/<module>/
  api/        public interface and DTOs; the only package other modules may import
  internal/   implementation; the Go compiler forbids imports from outside this module
```

Because implementations live under `<module>/internal/`, the compiler itself enforces the boundary. No lint rule is needed for it, and nothing can bypass it by accident.

## Rules
1. Other modules and handlers talk to a module only through its `api` package.
2. Each module owns its own PostgreSQL schema and database role. No cross-schema queries.
3. Side effects across modules are domain events written with the transactional outbox, not direct calls.
4. Every entry point that touches a case, document or conversation starts with `authz.Require` and has a test proving an unrelated user is denied.
5. Contracts that may later cross a network boundary are defined in Protobuf (`packages/proto`) before implementation.
6. A module is extracted into a service only by the criteria in ADR-0001.

Modules are created when their first feature is implemented. This folder intentionally holds no empty placeholders.
