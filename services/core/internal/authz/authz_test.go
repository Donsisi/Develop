package authz

import (
	"context"
	"errors"
	"testing"
)

type stub struct {
	d    Decision
	err  error
	last CheckOptions
}

func (s *stub) Check(_ context.Context, _ Subject, _ Permission, _ Resource, opts ...CheckOption) (Decision, error) {
	for _, o := range opts {
		o(&s.last)
	}
	return s.d, s.err
}

var (
	alice = Subject{ID: "user:alice"}
	doc   = Resource{Type: "document", ID: "77"}
)

func TestDenyAllDenies(t *testing.T) {
	if err := Require(context.Background(), DenyAll{}, alice, PermView, doc); !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected ErrForbidden, got %v", err)
	}
}

func TestNilAuthorizerFailsClosed(t *testing.T) {
	if err := Require(context.Background(), nil, alice, PermView, doc); !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected ErrForbidden, got %v", err)
	}
}

func TestMalformedInputFailsClosedEvenIfBackendWouldAllow(t *testing.T) {
	allow := &stub{d: Decision{Allowed: true}}
	cases := []struct {
		name string
		s    Subject
		p    Permission
		r    Resource
	}{
		{"empty subject", Subject{}, PermView, doc},
		{"empty permission", alice, "", doc},
		{"empty resource type", alice, PermView, Resource{ID: "1"}},
		{"empty resource id", alice, PermView, Resource{Type: "case"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if err := Require(context.Background(), allow, c.s, c.p, c.r); !errors.Is(err, ErrForbidden) {
				t.Fatalf("expected ErrForbidden, got %v", err)
			}
		})
	}
}

func TestBackendErrorFailsClosed(t *testing.T) {
	boom := errors.New("spicedb unavailable")
	err := Require(context.Background(), &stub{d: Decision{Allowed: true}, err: boom}, alice, PermView, doc)
	if !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected ErrForbidden, got %v", err)
	}
	if !errors.Is(err, boom) {
		t.Fatalf("expected wrapped backend error for diagnostics, got %v", err)
	}
}

func TestExplicitAllowPasses(t *testing.T) {
	if err := Require(context.Background(), &stub{d: Decision{Allowed: true}}, alice, PermView, doc); err != nil {
		t.Fatalf("expected nil, got %v", err)
	}
}

func TestExplicitDenyIsForbidden(t *testing.T) {
	if err := Require(context.Background(), &stub{d: Decision{Allowed: false}}, alice, PermView, doc); !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected ErrForbidden, got %v", err)
	}
}

func TestConsistencyTokenIsForwarded(t *testing.T) {
	s := &stub{d: Decision{Allowed: true}}
	if err := Require(context.Background(), s, alice, PermView, doc, AtLeastAsFresh("tok-123")); err != nil {
		t.Fatal(err)
	}
	if s.last.AtLeastAsFresh != "tok-123" {
		t.Fatalf("consistency token not forwarded: %q", s.last.AtLeastAsFresh)
	}
}
