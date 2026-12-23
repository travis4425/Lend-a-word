import type { FactMap } from '../core/types.js';
import { readCallee } from '../interpret/rules.js';
import type { Line, Session } from '../server/session.js';

/**
 * A pretend taxi company, so one person can try the whole call alone.
 * On purpose it asks something new and gets the time wrong once.
 */
export class PretendTaxi implements Line {
  private readonly known: FactMap = {};
  private step: 'request' | 'wheelchair' | 'readBack' | 'booked' = 'request';
  private waiting = false;

  constructor(
    private readonly session: Session,
    private readonly delayMs = 1200,
  ) {}

  say(text: string): void {
    this.waiting = /one moment/i.test(text);
    // Our own sentences state facts plainly, so the business reader can read them back.
    Object.assign(this.known, readCallee(text).states);
    if (this.waiting) return;
    if (this.step === 'request') {
      this.step = 'wheelchair';
      this.reply('City Cabs, hello. Does the customer need a wheelchair taxi?');
    } else if (this.step === 'wheelchair') {
      this.step = 'readBack';
      this.reply(`Okay. So that is ${this.known.date ?? 'today'} at ten o'clock?`);
    } else if (this.step === 'readBack') {
      this.step = 'booked';
      this.reply('Sorry, my mistake. The taxi is booked. The driver is called Sam.');
    } else if (!/goodbye/i.test(text)) {
      this.reply('No problem, I changed it. The taxi is booked. The driver is called Sam.');
    }
  }

  hangUp(): void {
    this.step = 'booked';
    this.waiting = true;
  }

  private reply(text: string): void {
    setTimeout(() => {
      if (!this.waiting) this.session.heard('callee', text);
    }, this.delayMs);
  }
}
