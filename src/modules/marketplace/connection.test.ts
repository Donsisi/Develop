import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  Connection,
  ConnectionEvent,
  ConnectionState,
  DuplicateEventError,
  InvalidConnectionError,
  InvalidTransitionError,
  TRANSITIONS,
} from "./connection.js";

function newConn(): Connection {
  return Connection.create("c1", "client-1", "lawyer-1", 300_000);
}

function applyAll(c: Connection, ...events: ConnectionEvent[]): void {
  for (const ev of events) {
    c.apply(ev);
  }
}

describe("connection state machine", () => {
  it("validates creation arguments", () => {
    const bad: Array<[string, string, string, number]> = [
      ["", "a", "b", 1],
      ["x", "", "b", 1],
      ["x", "a", "", 1],
      ["x", "a", "a", 1],
      ["x", "a", "b", 0],
      ["x", "a", "b", -5],
    ];
    for (const [id, client, lawyer, fee] of bad) {
      assert.throws(() => Connection.create(id, client, lawyer, fee), InvalidConnectionError);
    }
  });

  it("happy path unlocks and earns fee", () => {
    const c = newConn();
    assert.equal(c.contactVisible(), false);
    assert.equal(c.feeEarned(), false);
    applyAll(c, ConnectionEvent.ClientSelected, ConnectionEvent.PaymentConfirmed);
    assert.equal(c.state, ConnectionState.Unlocked);
    assert.equal(c.contactVisible(), true);
    assert.equal(c.feeEarned(), true);
    assert.equal(c.refundOwed(), false);
    assert.equal(c.version, 2);
  });

  it("payment window expiry returns to offered", () => {
    const c = newConn();
    applyAll(c, ConnectionEvent.ClientSelected, ConnectionEvent.PaymentExpired);
    assert.equal(c.state, ConnectionState.Offered);
    applyAll(c, ConnectionEvent.ClientSelected, ConnectionEvent.PaymentConfirmed);
    assert.equal(c.state, ConnectionState.Unlocked);
  });

  it("late payment while offer still open is honoured", () => {
    const c = newConn();
    applyAll(
      c,
      ConnectionEvent.ClientSelected,
      ConnectionEvent.PaymentExpired,
      ConnectionEvent.PaymentConfirmed
    );
    assert.equal(c.state, ConnectionState.Unlocked);
  });

  it("closed without payment never owes refund", () => {
    for (const ev of [
      ConnectionEvent.OfferExpired,
      ConnectionEvent.LawyerWithdrew,
      ConnectionEvent.ClientCancelled,
    ]) {
      const c = newConn();
      c.apply(ev);
      assert.equal(c.refundOwed(), false);
      assert.equal(c.feeEarned(), false);
      assert.equal(c.contactVisible(), false);
    }
  });

  it("late payment after closure must be refunded", () => {
    for (const ev of [
      ConnectionEvent.OfferExpired,
      ConnectionEvent.LawyerWithdrew,
      ConnectionEvent.ClientCancelled,
    ]) {
      const c = newConn();
      applyAll(c, ConnectionEvent.ClientSelected, ev, ConnectionEvent.PaymentConfirmed);
      assert.equal(c.state, ConnectionState.RefundDue);
      assert.equal(c.refundOwed(), true);
      assert.equal(c.feeEarned(), false);
      assert.equal(c.contactVisible(), false);
      c.apply(ConnectionEvent.RefundIssued);
      assert.equal(c.state, ConnectionState.Refunded);
      assert.equal(c.refundOwed(), false);
    }
  });

  it("handles race when lawyer withdraws during payment", () => {
    const c = newConn();
    applyAll(c, ConnectionEvent.ClientSelected, ConnectionEvent.LawyerWithdrew);
    assert.equal(c.state, ConnectionState.Withdrawn);
    c.apply(ConnectionEvent.PaymentConfirmed);
    assert.equal(c.state, ConnectionState.RefundDue);
  });

  it("upheld dispute refunds and revokes contact", () => {
    const c = newConn();
    applyAll(
      c,
      ConnectionEvent.ClientSelected,
      ConnectionEvent.PaymentConfirmed,
      ConnectionEvent.DisputeUpheld
    );
    assert.equal(c.state, ConnectionState.RefundDue);
    assert.equal(c.feeEarned(), false);
    assert.equal(c.contactVisible(), false);
    c.apply(ConnectionEvent.RefundIssued);
    assert.equal(c.state, ConnectionState.Refunded);
  });

  it("duplicate event is reported and harmless", () => {
    const c = newConn();
    applyAll(c, ConnectionEvent.ClientSelected, ConnectionEvent.PaymentConfirmed);
    const v = c.version;
    assert.throws(() => c.apply(ConnectionEvent.PaymentConfirmed), DuplicateEventError);
    assert.equal(c.state, ConnectionState.Unlocked);
    assert.equal(c.version, v);
  });

  it("refunded is final", () => {
    const c = newConn();
    applyAll(
      c,
      ConnectionEvent.ClientSelected,
      ConnectionEvent.PaymentConfirmed,
      ConnectionEvent.DisputeUpheld,
      ConnectionEvent.RefundIssued
    );
    for (const ev of Object.values(ConnectionEvent)) {
      if (ev === ConnectionEvent.RefundIssued) continue;
      assert.throws(() => c.apply(ev), InvalidTransitionError);
    }
  });

  it("unlocked cannot be cancelled or withdrawn", () => {
    for (const ev of [
      ConnectionEvent.ClientCancelled,
      ConnectionEvent.LawyerWithdrew,
      ConnectionEvent.OfferExpired,
      ConnectionEvent.ClientSelected,
    ]) {
      const c = newConn();
      applyAll(c, ConnectionEvent.ClientSelected, ConnectionEvent.PaymentConfirmed);
      assert.throws(() => c.apply(ev), InvalidTransitionError);
      assert.equal(c.state, ConnectionState.Unlocked);
    }
  });

  it("every undefined transition is rejected without side effects", () => {
    for (const s of Object.values(ConnectionState)) {
      for (const ev of Object.values(ConnectionEvent)) {
        if (TRANSITIONS[s]?.[ev]) continue;
        const c = Connection.unsafeFromState("x", "a", "b", 1, s);
        assert.throws(() => c.apply(ev), InvalidTransitionError);
        assert.equal(c.state, s);
        assert.equal(c.version, 0);
      }
    }
  });

  it("enforces transition table invariants", () => {
    for (const s of [ConnectionState.Expired, ConnectionState.Withdrawn, ConnectionState.Cancelled]) {
      assert.equal(TRANSITIONS[s][ConnectionEvent.PaymentConfirmed], ConnectionState.RefundDue);
    }
    for (const row of Object.values(TRANSITIONS)) {
      for (const [ev, next] of Object.entries(row)) {
        if (next === ConnectionState.Unlocked) {
          assert.equal(ev, ConnectionEvent.PaymentConfirmed);
        }
      }
    }
  });
});
