import { Conversation } from '../core/conversation.js';
import type { CallerIntent, Effect } from '../core/types.js';
import { readCaller } from '../interpret/rules.js';
import type { Interpreter } from '../interpret/types.js';

export type Side = 'caller' | 'callee';

/** One end of the call: a Conversation Relay socket, a simulator pane or the pretend taxi company. */
export interface Line {
  say(text: string, urgent: boolean): void;
  hangUp(): void;
}

export interface SessionOptions {
  interpreter: Interpreter;
  /** Brings the business onto the call. It must end in attach('callee', …) or calleeLeft(). */
  dial: (session: Session) => void;
  /** How long our sentences take to hear, per letter. A yes before most of it was heard does not count. */
  msPerLetter?: number;
  onChange?: (session: Session) => void;
  onEnd?: (session: Session) => void;
}

export interface Turn {
  side: Side;
  by: 'person' | 'assistant';
  text: string;
}

/** Far above a real call. It stops a script from using up the model. */
const MAX_TURNS = 150;

/**
 * Runs one call. Each side is handled strictly in the order it arrived. The sides do not wait
 * for each other, so a "no" is never stuck behind something the business said.
 */
export class Session {
  readonly conversation = new Conversation();
  readonly transcript: Turn[] = [];
  outcome: string | undefined;
  private readonly lines: Partial<Record<Side, Line>> = {};
  private readonly queues: Record<Side, Promise<void>> = { caller: Promise.resolve(), callee: Promise.resolve() };
  private readonly joined = new Set<Side>();
  private lastQuestion: string | undefined;
  private heardAfter = 0;
  private turns = 0;

  constructor(
    readonly id: string,
    private readonly options: SessionOptions,
  ) {}

  /** False when that side is already connected or the call is over. */
  attach(side: Side, line: Line): boolean {
    if (this.joined.has(side) || this.outcome) return false;
    this.joined.add(side);
    this.lines[side] = line;
    this.enqueue(side, async () => this.apply(this.conversation.handle({ type: side === 'caller' ? 'callerJoined' : 'calleeJoined' })));
    return true;
  }

  hasJoined(side: Side): boolean {
    return this.joined.has(side);
  }

  heard(side: Side, text: string): void {
    const speech = text.trim().slice(0, 500);
    if (!speech || this.outcome) return;
    this.turns += 1;
    if (this.turns > MAX_TURNS) return this.timeUp();
    const isStale = this.questionWatch();
    this.enqueue(side, async () => {
      this.record({ side, by: 'person', text: speech });
      if (side === 'caller') {
        const intent = await this.options.interpreter.caller(speech, this.lastQuestion);
        this.apply(this.conversation.handle({ type: 'caller', intent, stale: isStale() }));
      } else {
        const intent = await this.options.interpreter.callee(speech);
        this.apply(this.conversation.handle({ type: 'callee', intent, raw: speech }));
      }
    });
  }

  key(digit: string): void {
    if (digit !== '1' && digit !== '2') return;
    const isStale = this.questionWatch();
    this.enqueue('caller', async () => {
      this.record({ side: 'caller', by: 'person', text: `(key ${digit})` });
      const intent: CallerIntent = { facts: {}, yesNo: digit === '1' ? 'yes' : 'no' };
      this.apply(this.conversation.handle({ type: 'caller', intent, stale: isStale() }));
    });
  }

  /** Words heard before the sentence is finished. A "no" stops the business line without waiting for the rest. */
  hearing(text: string): void {
    const intent = readCaller(text);
    if (intent.yesNo === 'no' || intent.cancel) this.apply(this.conversation.handle({ type: 'objecting' }));
  }

  left(side: Side): void {
    delete this.lines[side];
    if (side === 'callee') {
      this.enqueue(side, async () => this.apply(this.conversation.handle({ type: 'calleeLeft' })));
      return;
    }
    // The caller is gone, so nobody can confirm anything, not even what is still waiting to be read.
    if (this.conversation.phase !== 'done') {
      this.conversation.phase = 'done';
      this.lines.callee?.say('The customer has left the call. Please do not book anything. Goodbye.', true);
      this.lines.callee?.hangUp();
      this.end('failed');
    }
  }

  /** The call has lasted as long as it may. Both sides are told and hung up. */
  timeUp(): void {
    this.apply(this.conversation.handle({ type: 'timeUp' }));
  }

  /** Resolves when everything heard so far has been handled. */
  async idle(): Promise<void> {
    let seen;
    do {
      seen = Object.values(this.queues);
      await Promise.all(seen);
    } while (seen.some((q) => !Object.values(this.queues).includes(q)));
  }

  /** Remembers the question that is open now, and tells later if an answer was meant for another one. */
  private questionWatch(): () => boolean {
    const open = this.conversation.pending;
    const tooSoon = Date.now() < this.heardAfter;
    return () => tooSoon || this.conversation.pending !== open;
  }

  private enqueue(side: Side, work: () => Promise<void>): void {
    this.queues[side] = this.queues[side].then(work).catch((error: unknown) => {
      console.error(`Session ${this.id}:`, error);
    });
  }

  private apply(effects: Effect[]): void {
    for (const effect of effects) {
      switch (effect.type) {
        case 'say':
          this.record({ side: effect.to, by: 'assistant', text: effect.text });
          if (effect.to === 'caller') {
            this.lastQuestion = this.conversation.pending ? effect.text : undefined;
            this.heardAfter = Date.now() + effect.text.length * (this.options.msPerLetter ?? 0);
          }
          this.lines[effect.to]?.say(effect.text, effect.urgent ?? false);
          break;
        case 'dial':
          this.options.dial(this);
          break;
        case 'hangUp':
          this.lines[effect.to]?.hangUp();
          break;
        case 'finished':
          this.end(effect.outcome);
          break;
      }
    }
    this.options.onChange?.(this);
  }

  private record(turn: Turn): void {
    this.transcript.push(turn);
    this.options.onChange?.(this);
  }

  private end(outcome: string): void {
    if (this.outcome) return;
    this.outcome = outcome;
    this.options.onEnd?.(this);
  }
}
