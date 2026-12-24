import { FactBook, same, type ConfirmedFact } from './facts.js';
import { INTRODUCTION, OPEN_QUESTION, requestForBusiness, sentence, shortFact, summaryText } from './phrases.js';
import {
  REQUIRED_SLOTS,
  SLOTS,
  YES_NO_SLOTS,
  type CalleeIntent,
  type CallerIntent,
  type Effect,
  type Event,
  type Outcome,
  type Slot,
} from './types.js';

export type Phase = 'gathering' | 'dialing' | 'talking' | 'done';

/** The one question the caller is being asked right now. */
export type Pending =
  | { kind: 'confirm'; slots: Slot[] }
  | { kind: 'open'; slot: Slot }
  | { kind: 'summary' }
  | { kind: 'cancel' }
  | { kind: 'whatsWrong' }
  | { kind: 'relay'; question: string }
  | { kind: 'accept' };

const MAX_MISSES = 4;
const HOLD = 'One moment, please. I will check with the customer.';

/**
 * Pure conversation logic: events in, effects out. No network, clock or model.
 * The business hears fixed sentences and confirmed facts, never model output.
 */
export class Conversation {
  readonly facts = new FactBook();
  phase: Phase = 'gathering';
  pending: Pending | undefined;
  /** Set when the call has ended. */
  summary: string | undefined;
  private misses = 0;
  /** Slots the business is waiting for, because it asked or because the caller changed them. */
  private readonly owed = new Set<Slot>();
  private onHold = false;
  private bookedText: string | undefined;

  /** True when the business has been asked for a booking. */
  private requested = false;
  /** A question from the business that waits until the caller has answered the open one. */
  private parked: string | undefined;
  private lastToBusiness: string | undefined;

  handle(event: Event): Effect[] {
    const effects = joinSentences(this.react(event));
    const told = effects.flatMap((e) => (e.type === 'say' && e.to === 'callee' ? [e.text] : [])).at(-1);
    this.lastToBusiness = told ?? this.lastToBusiness;
    return effects;
  }

  private react(event: Event): Effect[] {
    if (this.phase === 'done') return [];
    switch (event.type) {
      case 'callerJoined':
        return this.ask({ kind: 'open', slot: 'destination' }, 'Hello. I can call a taxi for you. Take your time.');
      case 'caller':
        return event.stale ? this.onStale(event.intent) : this.onCaller(event.intent);
      case 'calleeJoined':
        if (this.phase !== 'dialing') return [];
        this.phase = 'talking';
        // The caller may have said "no" while the phone was ringing. Then nothing is requested yet.
        return this.pending ? [business(INTRODUCTION), ...this.hold(false)] : this.request();
      case 'objecting':
        return this.hold(true);
      case 'callee':
        return this.phase === 'talking' ? this.onCallee(event.intent, event.raw) : [];
      case 'calleeLeft':
        if (this.phase !== 'talking' && this.phase !== 'dialing') return [];
        if (this.bookedText) return this.finish('unsure', `${this.bookedText} Then they hung up. Please check with them.`);
        return this.finish('failed', 'The taxi company hung up. The taxi is not booked. Please call again.');
      case 'timeUp':
        return [
          ...this.leaveBusiness('I am sorry, the customer cannot continue now. Please do not book anything. Goodbye.'),
          ...this.finish('failed', 'I am sorry. The time is up. Nothing is booked. Please call again.'),
        ];
    }
  }

  /** A yes must never answer a question that the caller had not heard yet. A no still stops everything. */
  private onStale(intent: CallerIntent): Effect[] {
    if (intent.yesNo === 'no' && !intent.cancel && Object.keys(intent.facts).length === 0) {
      return [...this.hold(true), ...this.ask({ kind: 'whatsWrong' })];
    }
    const onlyYes = intent.yesNo === 'yes' && !intent.cancel && Object.keys(intent.facts).length === 0;
    if (onlyYes) return this.pending ? [caller(this.wording(this.pending))] : [];
    const open = this.pending;
    this.pending = undefined;
    const out = this.onCaller({ ...intent, yesNo: undefined });
    if (out.length === 0) this.pending = open;
    return out;
  }

  private onCaller(intent: CallerIntent): Effect[] {
    const inCall = this.phase === 'talking' || this.phase === 'dialing';
    const objection = intent.yesNo === 'no' || intent.cancel === true;
    // "No" with no question open means: stop what you are saying.
    const stop: Effect[] = inCall && !this.pending && objection ? this.hold(true) : [];

    if (this.pending?.kind === 'cancel') {
      if (intent.yesNo === 'yes' || (intent.cancel && intent.yesNo !== 'no')) return this.cancelAll();
      if (intent.yesNo === 'no') {
        this.pending = undefined;
        return this.next('Okay. We go on.');
      }
      return this.miss();
    }
    if (intent.cancel) return [...stop, ...this.ask({ kind: 'cancel' })];

    const pending = this.pending;
    // Saying "Tuesday" again when asked "Tuesday. Yes or no?" is a yes.
    if (pending?.kind === 'confirm' && !intent.yesNo && this.repeats(intent, pending.slots)) {
      this.confirmAll(pending.slots);
      return this.next();
    }
    const heard = this.takeFacts(intent);

    if (heard.length > 0) {
      this.misses = 0;
      // "Yes, two" still answers the question that was open.
      if (pending?.kind === 'confirm' && intent.yesNo === 'yes') {
        this.confirmAll(pending.slots.filter((s) => !heard.includes(s)));
      }
      if (pending?.kind === 'confirm' && intent.yesNo === 'no') {
        const untouched = pending.slots.filter((s) => !heard.includes(s));
        if (pending.slots.length === 1) untouched.forEach((s) => this.facts.reject(s));
      }
      this.pending = undefined;
      if (inCall) heard.forEach((s) => this.owed.add(s));
      const pause = inCall && stop.length === 0 ? this.hold(false) : stop;
      return [...pause, ...this.next()];
    }

    if (!pending) {
      if (objection) return [...stop, ...this.ask({ kind: 'whatsWrong' })];
      return this.onHold ? this.next() : [];
    }

    switch (pending.kind) {
      case 'confirm':
        if (intent.yesNo === 'yes') {
          this.confirmAll(pending.slots);
          return this.next();
        }
        if (intent.yesNo === 'no') {
          this.misses = 0;
          const [first] = pending.slots;
          if (pending.slots.length > 1 && first) return this.ask({ kind: 'confirm', slots: [first] }, 'Okay. One at a time.');
          if (first) this.facts.reject(first);
          return first ? this.ask({ kind: 'open', slot: first }, 'Okay.') : this.next();
        }
        return this.miss();
      case 'open':
        if (YES_NO_SLOTS.includes(pending.slot) && intent.yesNo) {
          this.facts.guess(pending.slot, intent.yesNo);
          this.confirmAll([pending.slot]);
          return this.next();
        }
        return this.miss();
      case 'summary':
        if (intent.yesNo === 'yes') {
          this.pending = undefined;
          this.misses = 0;
          this.phase = 'dialing';
          return [caller('Good. I am calling now. Say no any time, and I stop.'), { type: 'dial' }];
        }
        if (intent.yesNo === 'no') return this.ask({ kind: 'whatsWrong' });
        return this.miss();
      case 'whatsWrong':
        if (intent.yesNo === 'no') {
          this.pending = undefined;
          return this.next('Okay. Nothing changed.');
        }
        return this.miss();
      case 'relay':
        if (!intent.yesNo) return this.miss();
        this.pending = undefined;
        this.misses = 0;
        this.onHold = false;
        return [business(`Thank you for waiting. The customer says ${intent.yesNo}.`), ...this.next()];
      case 'accept':
        if (intent.yesNo === 'yes') {
          return [
            business('That is all correct. Thank you. Goodbye.'),
            { type: 'hangUp', to: 'callee' },
            ...this.finish('booked', `Done. ${this.bookedText ?? 'Your taxi is booked.'}`),
          ];
        }
        if (intent.yesNo === 'no') return [...this.hold(false), ...this.ask({ kind: 'whatsWrong' })];
        return this.miss();
    }
  }

  private onCallee(intent: CalleeIntent, raw: string): Effect[] {
    // The caller objected and has not said to what, so nothing may be answered for them.
    if (!this.requested || this.pending?.kind === 'whatsWrong' || this.pending?.kind === 'cancel') {
      if (intent.booked) this.bookedText = `They said: ${raw}`;
      if (this.requested) intent.asks.forEach((s) => this.owed.add(s));
      this.parked = intent.otherQuestion ?? this.parked;
      return this.hold(false);
    }
    const wrong = this.facts.conflicts(intent.states);
    if (wrong.length > 0) return [business(`Sorry, that is not right. ${sentence(wrong)}`)];

    // Details the caller never gave, or is changing right now, are checked with them, not accepted for them.
    const unknown = SLOTS.filter((s) => intent.states[s] !== undefined && !this.facts.confirmed(s));
    const answers: ConfirmedFact[] = [];
    const missing: Slot[] = [];
    for (const slot of intent.asks) {
      const fact = this.facts.confirmed(slot);
      if (fact) answers.push(fact);
      else missing.push(slot);
    }

    const out: Effect[] = answers.length > 0 ? [business(sentence(answers))] : [];
    missing.forEach((s) => this.owed.add(s));

    if (intent.booked) this.bookedText = `They said: ${raw}`;
    if (intent.booked && (this.pending || this.owed.size > 0)) return [...out, ...this.hold(true)];
    if (intent.booked && missing.length === 0 && unknown.length === 0) {
      return [...out, ...this.hold(false), ...this.ask({ kind: 'accept' })];
    }
    if (missing.length > 0) {
      const wait = this.hold(false);
      this.parked = intent.otherQuestion ?? this.parked;
      return this.pending ? [...out, ...wait] : [...out, ...wait, ...this.next('They have a question.')];
    }
    if (intent.otherQuestion || unknown.length > 0) {
      const question = intent.otherQuestion ?? raw;
      if (!this.pending) return [...out, ...this.hold(false), ...this.ask({ kind: 'relay', question })];
      this.parked = question;
      return [...out, ...this.hold(false)];
    }
    if (answers.length === 0 && Object.keys(intent.states).length > 0) out.push(business('Yes, that is right.'));
    return out;
  }

  /** Decide what the caller hears next. One question at a time. */
  private next(lead?: string): Effect[] {
    this.pending = undefined;
    const open = this.facts.unconfirmed();
    if (open.length > 0) return this.ask({ kind: 'confirm', slots: open.slice(0, 3) }, lead);

    const needed = [...REQUIRED_SLOTS, ...this.owed].find((s) => !this.facts.confirmed(s));
    if (needed) return this.ask({ kind: 'open', slot: needed }, lead);

    if (this.phase === 'gathering') return this.ask({ kind: 'summary' }, lead);

    const out: Effect[] = lead ? [caller(lead)] : [];
    if (this.phase !== 'talking') return out;
    if (!this.requested) return [...out, ...this.request(), caller('Thank you. I am telling them.')];
    if (!this.parked) return [...out, ...this.flush()];
    const question = this.parked;
    this.parked = undefined;
    const answers = [...this.owed].some((s) => this.facts.confirmed(s)) ? this.flush() : [];
    return [...out, ...answers, ...this.hold(true), ...this.ask({ kind: 'relay', question })];
  }

  /** Holds every confirmed detail, so nothing is owed afterwards. */
  private request(): Effect[] {
    this.requested = true;
    this.owed.clear();
    const lead = this.onHold ? 'Thank you for waiting.' : INTRODUCTION;
    this.onHold = false;
    return [business(`${lead} ${requestForBusiness(this.facts.allConfirmed())}`)];
  }

  /** Give the business every answer it is waiting for. */
  private flush(): Effect[] {
    const ready = [...this.owed].map((s) => this.facts.confirmed(s)).filter((f) => f !== undefined);
    ready.forEach((f) => this.owed.delete(f.slot));
    const wasOnHold = this.onHold;
    this.onHold = false;
    if (ready.length > 0) {
      return [business(`Thank you for waiting. ${sentence(ready)}`), caller('Thank you. I am telling them.')];
    }
    return wasOnHold ? [business('Thank you for waiting. Nothing changes. Please go on.')] : [];
  }

  private ask(pending: Pending, lead?: string): Effect[] {
    if (this.pending?.kind !== pending.kind) this.misses = 0;
    this.pending = pending;
    return [caller([lead, this.wording(pending)].filter(Boolean).join(' '))];
  }

  private wording(pending: Pending): string {
    switch (pending.kind) {
      case 'confirm':
        return `${pending.slots.map((s) => shortFact(s, this.facts.value(s) ?? '')).join('. ')}. Yes or no?`;
      case 'open':
        return OPEN_QUESTION[pending.slot];
      case 'summary':
        return `${this.facts.allConfirmed().map((f) => shortFact(f.slot, f.value)).join('. ')}. Shall I call? Yes or no?`;
      case 'cancel':
        return 'Stop, and book nothing? Yes or no?';
      case 'whatsWrong':
        return 'I stopped. What should change?';
      case 'relay':
        return `They ask: ${pending.question} Yes or no?`;
      case 'accept':
        return `${this.bookedText ?? ''} Is that good? Yes or no?`.trim();
    }
  }

  private miss(): Effect[] {
    this.misses += 1;
    if (!this.pending) return [];
    if (this.misses >= MAX_MISSES) {
      const bye = this.leaveBusiness('I am sorry, the customer cannot continue now. Please do not book anything. Goodbye.');
      return [...bye, ...this.finish('failed', 'I am sorry. I did not understand. Nothing is booked. Please call again.')];
    }
    const yesNo = this.pending.kind !== 'open' && this.pending.kind !== 'whatsWrong';
    const help = yesNo ? 'You can press 1 for yes, 2 for no.' : 'Take your time. One word is enough.';
    return [caller(`${help} ${this.wording(this.pending)}`)];
  }

  private hold(urgent: boolean): Effect[] {
    if (this.phase !== 'talking') return [];
    if (this.onHold && (!urgent || this.lastToBusiness?.endsWith(HOLD))) return [];
    this.onHold = true;
    return [{ ...business(HOLD), urgent }];
  }

  private cancelAll(): Effect[] {
    const bye = this.leaveBusiness('The customer has decided not to book. Sorry for the trouble. Goodbye.');
    return [...bye, ...this.finish('cancelled', 'Okay. Nothing is booked. Goodbye.')];
  }

  private leaveBusiness(text: string): Effect[] {
    return this.phase === 'talking' ? [business(text), { type: 'hangUp', to: 'callee' }] : [];
  }

  private finish(outcome: Outcome, text: string): Effect[] {
    this.summary = summaryText(outcome, this.facts.allConfirmed(), this.bookedText);
    this.phase = 'done';
    this.pending = undefined;
    return [caller(text), { type: 'hangUp', to: 'caller' }, { type: 'finished', outcome }];
  }

  private takeFacts(intent: CallerIntent): Slot[] {
    return SLOTS.filter((slot) => {
      const value = intent.facts[slot]?.trim();
      return value ? this.facts.guess(slot, value) : false;
    });
  }

  private repeats(intent: CallerIntent, slots: Slot[]): boolean {
    const said = SLOTS.filter((s) => intent.facts[s] !== undefined);
    return (
      said.length === slots.length &&
      said.every((s) => slots.includes(s) && same(intent.facts[s] ?? '', this.facts.value(s) ?? ''))
    );
  }

  private confirmAll(slots: Slot[]): void {
    this.misses = 0;
    slots.forEach((s) => this.facts.confirm(s));
  }
}

const caller = (text: string): Effect & { type: 'say' } => ({ type: 'say', to: 'caller', text });
const business = (text: string): Effect & { type: 'say' } => ({ type: 'say', to: 'callee', text });

/** A newer sentence cuts off the one being read, so what belongs together is sent as one. */
function joinSentences(effects: Effect[]): Effect[] {
  const out: Effect[] = [];
  for (const effect of effects) {
    const earlier = effect.type === 'say' ? out.find((e) => e.type === 'say' && e.to === effect.to) : undefined;
    if (effect.type === 'say' && earlier?.type === 'say') {
      earlier.text += ` ${effect.text}`;
      if (effect.urgent) earlier.urgent = true;
    } else {
      out.push({ ...effect });
    }
  }
  return out;
}
