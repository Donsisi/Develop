// Package authz is the single entry point for object-level authorization.
//
// Design rules (see docs/adr/0002-keycloak-and-spicedb.md):
//   - Modules never implement their own object-level access rules; they call Require.
//   - The system fails closed: nil authorizer, malformed input, backend errors and
//     explicit denials all result in ErrForbidden.
//   - The production implementation will wrap SpiceDB behind the Authorizer interface.
package authz

import (
	"context"
	"errors"
	"fmt"
)

// ErrForbidden is returned whenever access is not explicitly granted.
var ErrForbidden = errors.New("authz: forbidden")

// Subject is the acting identity (the verified `sub` of the access token).
type Subject struct {
	ID string
}

// Resource identifies the object being accessed, for example {Type: "case", ID: "..."}.
type Resource struct {
	Type string
	ID   string
}

// Permission is a named permission defined in the authorization schema.
type Permission string

// Permissions used by the case, document and conversation modules.
const (
	PermView        Permission = "view"
	PermManage      Permission = "manage"
	PermGrantAccess Permission = "grant_access"
	PermShare       Permission = "share"
)

// CheckOptions carries optional consistency requirements for a check.
type CheckOptions struct {
	// AtLeastAsFresh is a consistency token (for example a SpiceDB ZedToken) recorded
	// after a write that removed access, so a revocation is never served from a stale cache.
	AtLeastAsFresh string
}

// CheckOption mutates CheckOptions.
type CheckOption func(*CheckOptions)

// AtLeastAsFresh requires the decision to reflect at least the state identified by token.
func AtLeastAsFresh(token string) CheckOption {
	return func(o *CheckOptions) { o.AtLeastAsFresh = token }
}

// Decision is the outcome of a single check.
type Decision struct {
	Allowed bool
	// Token is the consistency token of the evaluated state, if the backend provides one.
	Token string
}

// Authorizer answers whether a subject holds a permission on a resource.
type Authorizer interface {
	Check(ctx context.Context, s Subject, p Permission, r Resource, opts ...CheckOption) (Decision, error)
}

// DenyAll is the default authorizer. It grants nothing and is used until a real
// backend is configured, so a misconfigured deployment is closed, not open.
type DenyAll struct{}

// Check always denies.
func (DenyAll) Check(context.Context, Subject, Permission, Resource, ...CheckOption) (Decision, error) {
	return Decision{Allowed: false}, nil
}

// Require returns nil only when access is explicitly granted. Every other
// outcome, including backend failure, is reported as ErrForbidden.
func Require(ctx context.Context, a Authorizer, s Subject, p Permission, r Resource, opts ...CheckOption) error {
	if a == nil {
		return ErrForbidden
	}
	if s.ID == "" || p == "" || r.Type == "" || r.ID == "" {
		return ErrForbidden
	}
	d, err := a.Check(ctx, s, p, r, opts...)
	if err != nil {
		return fmt.Errorf("%w: check failed: %w", ErrForbidden, err)
	}
	if !d.Allowed {
		return ErrForbidden
	}
	return nil
}
