import { Conversation } from '../core/conversation.js';
import type { CallerIntent, Effect } from '../core/types.js';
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
  onChange?: (session: Session) => void;
  onEnd?: (session: Session) => void;
}

export interface Turn {
  side: Side;
  by: 'person' | 'assistant';
  text: string;
}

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
    if (!speech) return;
    const open = this.conversation.pending;
    this.enqueue(side, async () => {
      this.record({ side, by: 'person', text: speech });
      if (side === 'caller') {
        const intent = await this.options.interpreter.caller(speech, this.lastQuestion);
        this.apply(this.conversation.handle({ type: 'caller', intent, stale: this.conversation.pending !== open }));
      } else {
        const intent = await this.options.interpreter.callee(speech);
        this.apply(this.conversation.handle({ type: 'callee', intent, raw: speech }));
      }
    });
  }

  key(digit: string): void {
    if (digit !== '1' && digit !== '2') return;
    const open = this.conversation.pending;
    this.enqueue('caller', async () => {
      this.record({ side: 'caller', by: 'person', text: `(key ${digit})` });
      const intent: CallerIntent = { facts: {}, yesNo: digit === '1' ? 'yes' : 'no' };
      this.apply(this.conversation.handle({ type: 'caller', intent, stale: this.conversation.pending !== open }));
    });
  }

  left(side: Side): void {
    delete this.lines[side];
    this.enqueue(side, async () => {
      if (side === 'callee') {
        this.apply(this.conversation.handle({ type: 'calleeLeft' }));
      } else if (this.conversation.phase !== 'done') {
        // The caller is gone, so nobody can confirm anything any more.
        this.conversation.phase = 'done';
        this.lines.callee?.say('The customer has left the call. Please do not book anything. Goodbye.', true);
        this.lines.callee?.hangUp();
        this.end('failed');
      }
    });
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
          if (effect.to === 'caller') this.lastQuestion = this.conversation.pending ? effect.text : undefined;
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
