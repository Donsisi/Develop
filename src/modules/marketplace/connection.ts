// Module connection models the paid 'unlock' of a lawyer's offer (see docs/adr/0008-client-paid-connection-fee.md).
//
// Flow (offer-first, the order used by the reference marketplace model):
//   lawyer sends an offer -> client selects it -> client pays the connection fee -> contact and chat unlock
//
// The fee is locked when the offer is created, so the price shown is the price charged.
// The platform keeps the fee only in the Unlocked state; every path that received money
// but did not deliver an unlock ends in RefundDue and then Refunded.

export enum ConnectionState {
  Offered = "offered",
  AwaitingPayment = "awaiting_payment",
  Unlocked = "unlocked",
  Expired = "expired",
  Withdrawn = "withdrawn",
  Cancelled = "cancelled",
  RefundDue = "refund_due",
  Refunded = "refunded",
}

export enum ConnectionEvent {
  ClientSelected = "client_selected",
  PaymentConfirmed = "payment_confirmed",
  PaymentExpired = "payment_expired",
  OfferExpired = "offer_expired",
  LawyerWithdrew = "lawyer_withdrew",
  ClientCancelled = "client_cancelled",
  DisputeUpheld = "dispute_upheld",
  RefundIssued = "refund_issued",
}

export class InvalidTransitionError extends Error {
  constructor(ev: string, state: string) {
    super(`connection: invalid transition: "${ev}" in state "${state}"`);
    this.name = "InvalidTransitionError";
  }
}

export class DuplicateEventError extends Error {
  constructor() {
    super("connection: duplicate event");
    this.name = "DuplicateEventError";
  }
}

export class InvalidConnectionError extends Error {
  constructor(reason: string) {
    super(`connection: invalid argument: ${reason}`);
    this.name = "InvalidConnectionError";
  }
}

export const TRANSITIONS: Record<ConnectionState, Partial<Record<ConnectionEvent, ConnectionState>>> = {
  [ConnectionState.Offered]: {
    [ConnectionEvent.ClientSelected]: ConnectionState.AwaitingPayment,
    [ConnectionEvent.PaymentConfirmed]: ConnectionState.Unlocked,
    [ConnectionEvent.OfferExpired]: ConnectionState.Expired,
    [ConnectionEvent.LawyerWithdrew]: ConnectionState.Withdrawn,
    [ConnectionEvent.ClientCancelled]: ConnectionState.Cancelled,
  },
  [ConnectionState.AwaitingPayment]: {
    [ConnectionEvent.PaymentConfirmed]: ConnectionState.Unlocked,
    [ConnectionEvent.PaymentExpired]: ConnectionState.Offered,
    [ConnectionEvent.OfferExpired]: ConnectionState.Expired,
    [ConnectionEvent.LawyerWithdrew]: ConnectionState.Withdrawn,
    [ConnectionEvent.ClientCancelled]: ConnectionState.Cancelled,
  },
  [ConnectionState.Unlocked]: {
    [ConnectionEvent.DisputeUpheld]: ConnectionState.RefundDue,
  },
  [ConnectionState.Expired]: {
    [ConnectionEvent.PaymentConfirmed]: ConnectionState.RefundDue,
  },
  [ConnectionState.Withdrawn]: {
    [ConnectionEvent.PaymentConfirmed]: ConnectionState.RefundDue,
  },
  [ConnectionState.Cancelled]: {
    [ConnectionEvent.PaymentConfirmed]: ConnectionState.RefundDue,
  },
  [ConnectionState.RefundDue]: {
    [ConnectionEvent.RefundIssued]: ConnectionState.Refunded,
  },
  [ConnectionState.Refunded]: {},
};

export class Connection {
  readonly id: string;
  readonly clientId: string;
  readonly lawyerId: string;
  readonly feeRial: number;

  private _state: ConnectionState;
  private _version = 0;
  private _lastEvent: ConnectionEvent | "" = "";

  private constructor(
    id: string,
    clientId: string,
    lawyerId: string,
    feeRial: number,
    initialState: ConnectionState = ConnectionState.Offered
  ) {
    this.id = id;
    this.clientId = clientId;
    this.lawyerId = lawyerId;
    this.feeRial = feeRial;
    this._state = initialState;
  }

  static create(id: string, clientId: string, lawyerId: string, feeRial: number): Connection {
    if (!id || !clientId || !lawyerId) {
      throw new InvalidConnectionError("id, client and lawyer are required");
    }
    if (clientId === lawyerId) {
      throw new InvalidConnectionError("client and lawyer must differ");
    }
    if (!Number.isFinite(feeRial) || feeRial <= 0) {
      throw new InvalidConnectionError("fee must be positive");
    }
    return new Connection(id, clientId, lawyerId, Math.trunc(feeRial));
  }

  // Used by exhaustive state-table tests to construct a connection in any arbitrary state.
  static unsafeFromState(
    id: string,
    clientId: string,
    lawyerId: string,
    feeRial: number,
    state: ConnectionState
  ): Connection {
    return new Connection(id, clientId, lawyerId, feeRial, state);
  }

  get state(): ConnectionState {
    return this._state;
  }

  get version(): number {
    return this._version;
  }

  feeEarned(): boolean {
    return this._state === ConnectionState.Unlocked;
  }

  refundOwed(): boolean {
    return this._state === ConnectionState.RefundDue;
  }

  contactVisible(): boolean {
    return this._state === ConnectionState.Unlocked;
  }

  apply(ev: ConnectionEvent): void {
    if (ev && ev === this._lastEvent) {
      throw new DuplicateEventError();
    }
    const next = TRANSITIONS[this._state]?.[ev];
    if (!next) {
      throw new InvalidTransitionError(ev, this._state);
    }
    this._state = next;
    this._lastEvent = ev;
    this._version += 1;
  }

  toJSON() {
    return {
      id: this.id,
      clientId: this.clientId,
      lawyerId: this.lawyerId,
      feeRial: this.feeRial,
      state: this._state,
      version: this._version,
      feeEarned: this.feeEarned(),
      refundOwed: this.refundOwed(),
      contactVisible: this.contactVisible(),
    };
  }
}
