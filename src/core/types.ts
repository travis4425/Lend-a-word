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
  /** They said they will book it. Not a booking yet, but a taxi may come. */
  promised?: boolean;
  /** A question that fits no slot. It is read to the caller word for word. */
  otherQuestion?: string;
}

export type Event =
  | { type: 'callerJoined' }
  /** `stale`: spoken before the caller could hear the question that is open now. */
  | { type: 'caller'; intent: CallerIntent; stale?: boolean }
  /** The caller began to object. The rest of the sentence follows as a `caller` event. */
  | { type: 'objecting' }
  | { type: 'calleeJoined' }
  | { type: 'callee'; intent: CalleeIntent; raw: string }
  | { type: 'calleeLeft' }
  | { type: 'callerLeft' }
  | { type: 'timeUp' };

/** `unsure`: a taxi may be booked, but the caller never got to agree. */
export type Outcome = 'booked' | 'cancelled' | 'failed' | 'unsure';

export type Effect =
  | { type: 'say'; to: 'caller' | 'callee'; text: string; urgent?: boolean }
  | { type: 'dial' }
  | { type: 'hangUp'; to: 'caller' | 'callee' }
  | { type: 'finished'; outcome: Outcome };
