// Module authz is the single entry point for object-level authorization.
//
// Design rules (see docs/adr/0002-keycloak-and-spicedb.md):
//   - Modules never implement their own object-level access rules; they call requireAuthz.
//   - The system fails closed: null/undefined authorizer, malformed input, backend errors
//     and explicit denials all result in ForbiddenError.
//   - The production implementation wraps SpiceDB behind the Authorizer interface.

export class ForbiddenError extends Error {
  constructor(message = "authz: forbidden", options?: ErrorOptions) {
    super(message, options);
    this.name = "ForbiddenError";
  }
}

export const ErrForbidden = new ForbiddenError();

export interface Subject {
  id: string;
}

export interface Resource {
  type: string;
  id: string;
}

export enum Permission {
  View = "view",
  Manage = "manage",
  GrantAccess = "grant_access",
  Share = "share",
}

export interface CheckOptions {
  // atLeastAsFresh is a consistency token (for example a SpiceDB ZedToken) recorded
  // after a write that removed access, so a revocation is never served from a stale cache.
  atLeastAsFresh?: string;
}

export interface Decision {
  allowed: boolean;
  // token is the consistency token of the evaluated state, if the backend provides one.
  token?: string;
}

export interface Authorizer {
  check(
    subject: Subject,
    permission: Permission | string,
    resource: Resource,
    opts?: CheckOptions
  ): Promise<Decision>;
}

// DenyAll is the default authorizer. It grants nothing and is used until a real
// backend is configured, so a misconfigured deployment is closed, not open.
export class DenyAll implements Authorizer {
  async check(): Promise<Decision> {
    return { allowed: false };
  }
}

// requireAuthz resolves only when access is explicitly granted. Every other
// outcome, including backend failure, throws ForbiddenError.
export async function requireAuthz(
  authorizer: Authorizer | null | undefined,
  subject: Subject,
  permission: Permission | string,
  resource: Resource,
  opts?: CheckOptions
): Promise<void> {
  if (!authorizer) {
    throw new ForbiddenError("authz: forbidden");
  }
  if (!subject?.id || !permission || !resource?.type || !resource?.id) {
    throw new ForbiddenError("authz: forbidden");
  }

  let decision: Decision;
  try {
    decision = await authorizer.check(subject, permission, resource, opts);
  } catch (err) {
    throw new ForbiddenError("authz: forbidden: check failed", { cause: err });
  }

  if (!decision?.allowed) {
    throw new ForbiddenError("authz: forbidden");
  }
}
