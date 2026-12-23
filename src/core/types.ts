export const SLOTS = [
  'destination',
  'date',
  'time',
  'pickup',
  'passengers',
  'wheelchair',
  'returnTrip',
] as const;
export type Slot = (typeof SLOTS)[number];
export const REQUIRED_SLOTS: readonly Slot[] = ['destination', 'date', 'time', 'pickup'];
export const YES_NO_SLOTS: readonly Slot[] = ['wheelchair', 'returnTrip'];

export type FactMap = Partial<Record<Slot, string>>;

/** What the caller meant, as far as we can tell. Always a guess until confirmed. */
export interface CallerIntent {
  yesNo?: 'yes' | 'no';
  facts: FactMap;
  cancel?: boolean;
}

/** What the business on the other line said. */
export interface CalleeIntent {
  asks: Slot[];
  states: FactMap;
  booked?: boolean;
  /** A question that fits no slot. It is read to the caller word for word. */
  otherQuestion?: string;
}

export type Event =
  | { type: 'callerJoined' }
  | { type: 'caller'; intent: CallerIntent }
  | { type: 'calleeJoined' }
  | { type: 'callee'; intent: CalleeIntent; raw: string }
  | { type: 'calleeLeft' };

export type Effect =
  | { type: 'say'; to: 'caller' | 'callee'; text: string; urgent?: boolean }
  | { type: 'dial' }
  | { type: 'hangUp'; to: 'caller' | 'callee' }
  | { type: 'finished'; outcome: 'booked' | 'cancelled' | 'failed' };
