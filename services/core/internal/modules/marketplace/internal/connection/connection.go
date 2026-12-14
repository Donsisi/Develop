// Package connection models the paid 'unlock' of a lawyer's offer (see docs/adr/0008-client-paid-connection-fee.md).
//
// Flow (offer-first, the order used by the reference marketplace model):
//
//	lawyer sends an offer  ->  client selects it  ->  client pays the connection fee  ->  contact and chat unlock
//
// The fee is locked when the offer is created, so the price shown is the price charged.
// The platform keeps the fee only in the Unlocked state; every path that received money
// but did not deliver an unlock ends in RefundDue and then Refunded.
package connection

import (
	"errors"
	"fmt"
)

// State is the lifecycle state of a connection.
type State string

// States.
const (
	// Offered: a lawyer's offer is visible to the client; nothing is owed.
	Offered State = "offered"
	// AwaitingPayment: the client selected the offer and a gateway payment is in progress.
	AwaitingPayment State = "awaiting_payment"
	// Unlocked: payment confirmed; contact, chat and consultation booking are available. Fee earned.
	Unlocked State = "unlocked"
	// Expired, Withdrawn, Cancelled: closed without an unlock.
	Expired   State = "expired"
	Withdrawn State = "withdrawn"
	Cancelled State = "cancelled"
	// RefundDue: money was received but must be returned.
	RefundDue State = "refund_due"
	// Refunded: the refund was issued. Final.
	Refunded State = "refunded"
)

// Event is something that happened to a connection.
type Event string

// Events.
const (
	EvClientSelected   Event = "client_selected"
	EvPaymentConfirmed Event = "payment_confirmed"
	EvPaymentExpired   Event = "payment_expired"
	EvOfferExpired     Event = "offer_expired"
	EvLawyerWithdrew   Event = "lawyer_withdrew"
	EvClientCancelled  Event = "client_cancelled"
	EvDisputeUpheld    Event = "dispute_upheld"
	EvRefundIssued     Event = "refund_issued"
)

// Errors.
var (
	ErrInvalidTransition = errors.New("connection: invalid transition")
	// ErrDuplicateEvent means the same event was just applied. Callers treat it as success
	// (payment callbacks and queue deliveries are at-least-once).
	ErrDuplicateEvent = errors.New("connection: duplicate event")
	ErrInvalid        = errors.New("connection: invalid argument")
)

var transitions = map[State]map[Event]State{
	Offered: {
		EvClientSelected: AwaitingPayment,
		// A confirmed payment can arrive after the payment window closed (state returned to Offered)
		// while the offer is still open. The fee was locked, so the payment is honoured.
		EvPaymentConfirmed: Unlocked,
		EvOfferExpired:     Expired,
		EvLawyerWithdrew:   Withdrawn,
		EvClientCancelled:  Cancelled,
	},
	AwaitingPayment: {
		EvPaymentConfirmed: Unlocked,
		EvPaymentExpired:   Offered,
		EvOfferExpired:     Expired,
		EvLawyerWithdrew:   Withdrawn,
		EvClientCancelled:  Cancelled,
	},
	Unlocked: {
		// Only a dispute (for example the lawyer never responded within the SLA) returns the money.
		EvDisputeUpheld: RefundDue,
	},
	// Late payment: money arrived for a connection that was already closed. It must be returned.
	Expired:   {EvPaymentConfirmed: RefundDue},
	Withdrawn: {EvPaymentConfirmed: RefundDue},
	Cancelled: {EvPaymentConfirmed: RefundDue},
	RefundDue: {EvRefundIssued: Refunded},
}

// Connection is the aggregate. It performs no I/O; persistence and gateway calls live elsewhere.
type Connection struct {
	ID       string
	ClientID string
	LawyerID string
	// FeeRial is the locked connection fee in rials, produced by the pricing policy at offer time.
	FeeRial int64

	state     State
	version   int
	lastEvent Event
}

// New creates a connection in the Offered state.
func New(id, clientID, lawyerID string, feeRial int64) (*Connection, error) {
	switch {
	case id == "" || clientID == "" || lawyerID == "":
		return nil, fmt.Errorf("%w: id, client and lawyer are required", ErrInvalid)
	case clientID == lawyerID:
		return nil, fmt.Errorf("%w: client and lawyer must differ", ErrInvalid)
	case feeRial <= 0:
		return nil, fmt.Errorf("%w: fee must be positive", ErrInvalid)
	}
	return &Connection{ID: id, ClientID: clientID, LawyerID: lawyerID, FeeRial: feeRial, state: Offered}, nil
}

// State returns the current state.
func (c *Connection) State() State { return c.state }

// Version increases by one on every applied transition (use it for optimistic locking).
func (c *Connection) Version() int { return c.version }

// FeeEarned reports whether the platform may recognise the fee as revenue.
func (c *Connection) FeeEarned() bool { return c.state == Unlocked }

// RefundOwed reports whether money must still be returned to the client.
func (c *Connection) RefundOwed() bool { return c.state == RefundDue }

// ContactVisible reports whether contact details and chat may be shown to the client.
func (c *Connection) ContactVisible() bool { return c.state == Unlocked }

// Apply performs a transition. On error the connection is unchanged.
func (c *Connection) Apply(ev Event) error {
	if ev != "" && ev == c.lastEvent {
		return ErrDuplicateEvent
	}
	next, ok := transitions[c.state][ev]
	if !ok {
		return fmt.Errorf("%w: %q in state %q", ErrInvalidTransition, ev, c.state)
	}
	c.state = next
	c.lastEvent = ev
	c.version++
	return nil
}
