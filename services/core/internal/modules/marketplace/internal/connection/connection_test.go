package connection

import (
	"errors"
	"testing"
)

func newConn(t *testing.T) *Connection {
	t.Helper()
	c, err := New("c1", "client-1", "lawyer-1", 300_000)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func apply(t *testing.T, c *Connection, evs ...Event) {
	t.Helper()
	for _, ev := range evs {
		if err := c.Apply(ev); err != nil {
			t.Fatalf("apply %s: %v (state %s)", ev, err, c.State())
		}
	}
}

func TestNewValidation(t *testing.T) {
	bad := []struct {
		name               string
		id, client, lawyer string
		fee                int64
	}{
		{"empty id", "", "a", "b", 1},
		{"empty client", "x", "", "b", 1},
		{"empty lawyer", "x", "a", "", 1},
		{"same party", "x", "a", "a", 1},
		{"zero fee", "x", "a", "b", 0},
		{"negative fee", "x", "a", "b", -5},
	}
	for _, b := range bad {
		t.Run(b.name, func(t *testing.T) {
			if _, err := New(b.id, b.client, b.lawyer, b.fee); !errors.Is(err, ErrInvalid) {
				t.Fatalf("expected ErrInvalid, got %v", err)
			}
		})
	}
}

func TestHappyPathUnlocksAndEarnsFee(t *testing.T) {
	c := newConn(t)
	if c.ContactVisible() || c.FeeEarned() {
		t.Fatal("nothing may be visible or earned before payment")
	}
	apply(t, c, EvClientSelected, EvPaymentConfirmed)
	if c.State() != Unlocked || !c.ContactVisible() || !c.FeeEarned() || c.RefundOwed() {
		t.Fatalf("unexpected state after payment: %s", c.State())
	}
	if c.Version() != 2 {
		t.Fatalf("version = %d, want 2", c.Version())
	}
}

func TestPaymentWindowExpiryReturnsToOffered(t *testing.T) {
	c := newConn(t)
	apply(t, c, EvClientSelected, EvPaymentExpired)
	if c.State() != Offered {
		t.Fatalf("state = %s", c.State())
	}
	apply(t, c, EvClientSelected, EvPaymentConfirmed)
	if c.State() != Unlocked {
		t.Fatalf("state = %s", c.State())
	}
}

func TestLatePaymentWhileOfferStillOpenIsHonoured(t *testing.T) {
	c := newConn(t)
	apply(t, c, EvClientSelected, EvPaymentExpired, EvPaymentConfirmed)
	if c.State() != Unlocked {
		t.Fatalf("state = %s", c.State())
	}
}

func TestClosedWithoutPaymentNeverOwesRefund(t *testing.T) {
	for _, ev := range []Event{EvOfferExpired, EvLawyerWithdrew, EvClientCancelled} {
		c := newConn(t)
		apply(t, c, ev)
		if c.RefundOwed() || c.FeeEarned() || c.ContactVisible() {
			t.Errorf("%s: closed connection must owe nothing and show nothing", ev)
		}
	}
}

func TestLatePaymentAfterClosureMustBeRefunded(t *testing.T) {
	for _, ev := range []Event{EvOfferExpired, EvLawyerWithdrew, EvClientCancelled} {
		c := newConn(t)
		apply(t, c, EvClientSelected, ev, EvPaymentConfirmed)
		if c.State() != RefundDue || !c.RefundOwed() || c.FeeEarned() || c.ContactVisible() {
			t.Errorf("%s then payment: state %s, want refund_due without unlock", ev, c.State())
		}
		apply(t, c, EvRefundIssued)
		if c.State() != Refunded || c.RefundOwed() {
			t.Errorf("%s: expected refunded, got %s", ev, c.State())
		}
	}
}

func TestRaceLawyerWithdrawsDuringPayment(t *testing.T) {
	c := newConn(t)
	apply(t, c, EvClientSelected, EvLawyerWithdrew)
	if c.State() != Withdrawn {
		t.Fatalf("state = %s", c.State())
	}
	apply(t, c, EvPaymentConfirmed)
	if c.State() != RefundDue {
		t.Fatalf("state = %s, want refund_due", c.State())
	}
}

func TestUpheldDisputeRefundsAndRevokesContact(t *testing.T) {
	c := newConn(t)
	apply(t, c, EvClientSelected, EvPaymentConfirmed, EvDisputeUpheld)
	if c.State() != RefundDue || c.FeeEarned() || c.ContactVisible() {
		t.Fatalf("state = %s, fee earned=%v contact=%v", c.State(), c.FeeEarned(), c.ContactVisible())
	}
	apply(t, c, EvRefundIssued)
	if c.State() != Refunded {
		t.Fatalf("state = %s", c.State())
	}
}

func TestDuplicateEventIsReportedAndHarmless(t *testing.T) {
	c := newConn(t)
	apply(t, c, EvClientSelected, EvPaymentConfirmed)
	v := c.Version()
	if err := c.Apply(EvPaymentConfirmed); !errors.Is(err, ErrDuplicateEvent) {
		t.Fatalf("expected ErrDuplicateEvent, got %v", err)
	}
	if c.State() != Unlocked || c.Version() != v {
		t.Fatalf("duplicate changed the connection: %s v%d", c.State(), c.Version())
	}
}

func TestRefundedIsFinal(t *testing.T) {
	c := newConn(t)
	apply(t, c, EvClientSelected, EvPaymentConfirmed, EvDisputeUpheld, EvRefundIssued)
	for _, ev := range allEvents {
		if ev == EvRefundIssued {
			continue
		}
		if err := c.Apply(ev); !errors.Is(err, ErrInvalidTransition) {
			t.Errorf("event %s from refunded: got %v, want ErrInvalidTransition", ev, err)
		}
	}
}

func TestUnlockedCannotBeCancelledOrWithdrawn(t *testing.T) {
	for _, ev := range []Event{EvClientCancelled, EvLawyerWithdrew, EvOfferExpired, EvClientSelected} {
		c := newConn(t)
		apply(t, c, EvClientSelected, EvPaymentConfirmed)
		if err := c.Apply(ev); !errors.Is(err, ErrInvalidTransition) {
			t.Errorf("%s from unlocked: got %v", ev, err)
		}
		if c.State() != Unlocked {
			t.Errorf("%s changed state to %s", ev, c.State())
		}
	}
}

var allEvents = []Event{
	EvClientSelected, EvPaymentConfirmed, EvPaymentExpired, EvOfferExpired,
	EvLawyerWithdrew, EvClientCancelled, EvDisputeUpheld, EvRefundIssued,
}

var allStates = []State{
	Offered, AwaitingPayment, Unlocked, Expired, Withdrawn, Cancelled, RefundDue, Refunded,
}

// Exhaustive check: every (state, event) pair absent from the table is rejected and changes nothing.
func TestEveryUndefinedTransitionIsRejectedWithoutSideEffects(t *testing.T) {
	for _, s := range allStates {
		for _, ev := range allEvents {
			if _, defined := transitions[s][ev]; defined {
				continue
			}
			c := &Connection{ID: "x", ClientID: "a", LawyerID: "b", FeeRial: 1, state: s}
			if err := c.Apply(ev); !errors.Is(err, ErrInvalidTransition) {
				t.Errorf("state %s event %s: got %v, want ErrInvalidTransition", s, ev, err)
			}
			if c.State() != s || c.Version() != 0 {
				t.Errorf("state %s event %s mutated the connection", s, ev)
			}
		}
	}
}

// Invariant over the whole table: money is only kept in Unlocked; every state that can
// receive a late payment leads to RefundDue.
func TestTableInvariants(t *testing.T) {
	for _, s := range []State{Expired, Withdrawn, Cancelled} {
		if next := transitions[s][EvPaymentConfirmed]; next != RefundDue {
			t.Errorf("late payment in %s leads to %s, want refund_due", s, next)
		}
	}
	for s, row := range transitions {
		for ev, next := range row {
			if next == Unlocked && ev != EvPaymentConfirmed {
				t.Errorf("only a confirmed payment may unlock (state %s, event %s)", s, ev)
			}
		}
	}
}
