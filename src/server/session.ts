import { Conversation } from '../core/conversation.js';
import type { Effect } from '../core/types.js';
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

/** Runs one call. Speech is handled strictly in the order it arrived. */
export class Session {
  readonly conversation = new Conversation();
  readonly transcript: Turn[] = [];
  outcome: string | undefined;
  private readonly lines: Partial<Record<Side, Line>> = {};
  private queue: Promise<void> = Promise.resolve();
  private lastQuestion: string | undefined;

  constructor(
    readonly id: string,
    private readonly options: SessionOptions,
  ) {}

  attach(side: Side, line: Line): void {
    if (this.lines[side]) throw new Error(`The ${side} line is already connected`);
    this.lines[side] = line;
    this.enqueue(async () => this.apply(this.conversation.handle({ type: side === 'caller' ? 'callerJoined' : 'calleeJoined' })));
  }

  heard(side: Side, text: string): void {
    const speech = text.trim().slice(0, 500);
    if (!speech) return;
    this.enqueue(async () => {
      this.record({ side, by: 'person', text: speech });
      if (side === 'caller') {
        const intent = await this.options.interpreter.caller(speech, this.lastQuestion);
        this.apply(this.conversation.handle({ type: 'caller', intent }));
      } else {
        const intent = await this.options.interpreter.callee(speech);
        this.apply(this.conversation.handle({ type: 'callee', intent, raw: speech }));
      }
    });
  }

  key(digit: string): void {
    if (digit !== '1' && digit !== '2') return;
    this.enqueue(async () => {
      this.record({ side: 'caller', by: 'person', text: `(key ${digit})` });
      this.apply(this.conversation.handle({ type: 'caller', intent: { facts: {}, yesNo: digit === '1' ? 'yes' : 'no' } }));
    });
  }

  left(side: Side): void {
    delete this.lines[side];
    this.enqueue(async () => {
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

  /** Resolves when everything heard so far has been handled. */
  async idle(): Promise<void> {
    let seen;
    do {
      seen = this.queue;
      await seen;
    } while (seen !== this.queue);
  }

  private enqueue(work: () => Promise<void>): void {
    this.queue = this.queue.then(work).catch((error: unknown) => {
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
