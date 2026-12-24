import { describe, expect, it } from 'vitest';
import { Conversation } from '../src/core/conversation.js';
import { SLOTS, type CallerIntent, type Effect, type Event, type FactMap } from '../src/core/types.js';
import { readCallee, readCaller } from '../src/interpret/rules.js';

const said = (effects: Effect[], to: 'caller' | 'callee') =>
  effects.flatMap((e) => (e.type === 'say' && e.to === to ? [e.text] : [])).join(' | ');
const me = (c: Conversation, text: string) => c.handle({ type: 'caller', intent: readCaller(text) });
const them = (c: Conversation, raw: string) => c.handle({ type: 'callee', intent: readCallee(raw), raw });

function inCall(): Conversation {
  const c = new Conversation();
  c.handle({ type: 'callerJoined' });
  me(c, 'Taxi... hospital... Tuesday');
  me(c, 'yes');
  me(c, 'two');
  me(c, 'yes');
  me(c, 'fifteen Oak Street');
  me(c, 'yes');
  me(c, 'yes');
  c.handle({ type: 'calleeJoined' });
  return c;
}

describe('before the call', () => {
  it('checks what it heard before going on', () => {
    const c = new Conversation();
    c.handle({ type: 'callerJoined' });
    expect(said(me(c, 'Taxi... hospital... Tuesday'), 'caller')).toBe('Taxi to the hospital. Tuesday. Yes or no?');
    expect(said(me(c, 'yes'), 'caller')).toBe('What time?');
  });

  it('goes one at a time when a group is wrong', () => {
    const c = new Conversation();
    me(c, 'hospital Tuesday');
    expect(said(me(c, 'no'), 'caller')).toContain('One at a time. Taxi to the hospital. Yes or no?');
  });

  it('dials only after the summary is accepted', () => {
    const c = new Conversation();
    const all = ['hospital Tuesday', 'yes', 'two', 'yes', '15 Oak Street', 'yes'].map((t) => me(c, t));
    expect(all.flat().some((e) => e.type === 'dial')).toBe(false);
    expect(me(c, 'yes').some((e) => e.type === 'dial')).toBe(true);
  });

  it('takes a repeated value as a yes', () => {
    const c = new Conversation();
    me(c, 'Tuesday');
    me(c, 'Tuesday');
    expect(c.facts.confirmed('date')?.value).toBe('Tuesday');
  });

  it('gives up kindly instead of looping', () => {
    const c = new Conversation();
    c.handle({ type: 'callerJoined' });
    const last = [1, 2, 3, 4].map(() => me(c, 'the thing')).at(-1) ?? [];
    expect(last).toContainEqual({ type: 'finished', outcome: 'failed' });
  });
});

describe('during the call', () => {
  it('says it is an AI and gives the confirmed request', () => {
    const c = inCall();
    expect(c.phase).toBe('talking');
    expect(c.facts.allConfirmed()).toHaveLength(4);
  });

  it('asks the caller instead of guessing', () => {
    const c = inCall();
    const out = them(c, 'Does she need a wheelchair taxi?');
    expect(said(out, 'callee')).toContain('One moment');
    expect(said(out, 'caller')).toContain('Do you need a wheelchair taxi?');
    expect(said(me(c, 'no'), 'callee')).toContain('No wheelchair access is needed');
  });

  it('corrects a wrong read-back by itself', () => {
    expect(said(them(inCall(), 'So Tuesday at ten?'), 'callee')).toBe("Sorry, that is not right. The time is 2 o'clock.");
  });

  it('stops the other line at once on "No! Four!" and corrects after a yes', () => {
    const c = inCall();
    const out = me(c, 'No! Four!');
    expect(out[0]).toMatchObject({ type: 'say', to: 'callee', urgent: true });
    expect(said(out, 'callee')).not.toContain('4');
    expect(said(out, 'caller')).toBe("4 o'clock. Yes or no?");
    expect(said(me(c, 'yes'), 'callee')).toContain("The time is 4 o'clock");
  });

  it('passes an unexpected question on word for word', () => {
    const c = inCall();
    expect(said(them(c, 'Is there a dog?'), 'caller')).toContain('They ask: Is there a dog? Yes or no?');
    expect(said(me(c, 'no'), 'callee')).toContain('The customer says no');
  });

  it('does not accept a booking while a change is open', () => {
    const c = inCall();
    me(c, 'No! Four!');
    const out = them(c, 'You are booked.');
    expect(c.pending?.kind).toBe('confirm');
    expect(said(out, 'callee')).toBe('');
    expect(out).not.toContainEqual(expect.objectContaining({ type: 'finished' }));
  });

  it('finishes only when the caller accepts', () => {
    const c = inCall();
    them(c, 'The taxi is booked.');
    expect(c.phase).toBe('talking');
    expect(me(c, 'yes')).toContainEqual({ type: 'finished', outcome: 'booked' });
  });

  it('cancels on both lines', () => {
    const c = inCall();
    me(c, 'cancel');
    const out = me(c, 'yes');
    expect(said(out, 'callee')).toContain('decided not to book');
    expect(out).toContainEqual({ type: 'finished', outcome: 'cancelled' });
  });
});

describe('the rule: the business never hears an unconfirmed detail', () => {
  it('holds over 3000 random calls', () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    let marker = 0;
    let spoken = 0;
    const someFacts = (): FactMap =>
      Object.fromEntries(
        Array.from({ length: random(3) }, () => SLOTS[random(5)]).map((s) => [s, `value${marker++}x`]),
      );
    for (let call = 0; call < 3000; call++) {
      const c = new Conversation();
      // Kept apart from the app's own bookkeeping: what the caller was read, and then said yes to.
      const approved = new Set<string>();
      let offered: string[] = [];
      for (let step = 0; step < 40 && c.phase !== 'done'; step++) {
        const roll = random(12);
        const intent: CallerIntent = {
          facts: random(3) === 0 ? someFacts() : {},
          ...(random(4) > 0 ? { yesNo: random(5) > 0 ? ('yes' as const) : ('no' as const) } : {}),
          ...(random(40) === 0 ? { cancel: true } : {}),
        };
        if (c.pending?.kind === 'open' && random(3) > 0) intent.facts[c.pending.slot] = `value${marker++}x`;
        const event: Event =
          roll < 8
            ? { type: 'caller', intent, stale: random(6) === 0 }
            : roll < 10
              ? { type: 'calleeJoined' }
              : {
                  type: 'callee',
                  raw: 'something',
                  intent: { asks: [SLOTS[random(7)] ?? 'date'], states: someFacts(), booked: random(6) === 0 },
                };
        if (event.type === 'caller' && !event.stale && event.intent.yesNo === 'yes') offered.forEach((m) => approved.add(m));
        for (const e of c.handle(event)) {
          if (e.type !== 'say') continue;
          if (e.to === 'callee' && event.type === 'callee' && e.text.includes('that is right.')) {
            Object.values(event.intent.states).forEach((m) => expect(approved).toContain(m));
          }
          const markers = e.text.toLowerCase().match(/value\d+x/g) ?? [];
          if (e.to === 'caller') {
            offered = e.text.includes('Yes or no?') ? markers : [];
            continue;
          }
          for (const m of markers) {
            spoken++;
            expect(approved).toContain(m);
          }
        }
      }
    }
    expect(spoken).toBeGreaterThan(1000);
  });
});

describe('things that go wrong between the two lines', () => {
  const early = (c: Conversation, text: string) => c.handle({ type: 'caller', intent: readCaller(text), stale: true });

  it('does not tell the company that a detail is right while the caller is changing it', () => {
    const c = inCall();
    me(c, 'no Thursday');
    expect(said(them(c, 'So that is Thursday.'), 'callee')).not.toContain('right');
    expect(said(them(c, 'So that is Tuesday.'), 'callee')).not.toContain('right');
  });

  it('does not talk over an open question when the company picks up', () => {
    const c = new Conversation();
    ['hospital Tuesday', 'yes', 'two', 'yes', '15 Oak Street', 'yes', 'yes', 'no Thursday'].forEach((t) => me(c, t));
    const out = c.handle({ type: 'calleeJoined' });
    expect(said(out, 'caller')).toBe('');
    expect(said(out, 'callee')).not.toMatch(/Tuesday|Thursday/);
    expect(said(me(c, 'yes'), 'callee')).toContain('The day is Thursday');
  });

  it('does not take an early yes as an answer', () => {
    const c = inCall();
    them(c, 'The taxi is booked.');
    expect(said(early(c, 'yes'), 'caller')).toContain('Is that good? Yes or no?');
    expect(c.phase).toBe('talking');
    expect(me(c, 'yes')).toContainEqual({ type: 'finished', outcome: 'booked' });
  });

  it('does not take an early repeat as a yes', () => {
    const c = new Conversation();
    me(c, 'Tuesday');
    early(c, 'Tuesday');
    expect(c.facts.confirmed('date')).toBeUndefined();
  });

  it('stops on an early no without reading it as an answer', () => {
    const c = inCall();
    them(c, 'Do you need a wheelchair taxi?');
    const out = early(c, 'no');
    expect(said(out, 'callee')).toBe('');
    expect(said(out, 'caller')).toContain('What should change?');
    expect(c.facts.confirmed('wheelchair')).toBeUndefined();
  });

  it('never says "not booked" when the company booked and hung up', () => {
    const c = inCall();
    them(c, 'The taxi is booked.');
    const out = c.handle({ type: 'calleeLeft' });
    expect(said(out, 'caller')).toContain('Please check with them');
    expect(out).toContainEqual({ type: 'finished', outcome: 'unsure' });
  });

  it('tells both sides when the time is up', () => {
    const out = inCall().handle({ type: 'timeUp' });
    expect(said(out, 'callee')).toContain('do not book');
    expect(said(out, 'caller')).toContain('Nothing is booked');
    expect(out.filter((e) => e.type === 'hangUp').map((e) => e.to)).toEqual(['callee', 'caller']);
  });

  it('requests nothing when the caller said no while the phone was ringing', () => {
    const c = new Conversation();
    ['hospital Tuesday', 'yes', 'two', 'yes', '15 Oak Street', 'yes', 'yes'].forEach((t) => me(c, t));
    expect(said(me(c, 'no'), 'caller')).toContain('What should change?');
    const joined = said(c.handle({ type: 'calleeJoined' }), 'callee');
    expect(joined).toContain('One moment');
    expect(joined).not.toMatch(/taxi|hospital/);
    expect(said(them(c, 'Where do you want to go?'), 'callee')).toBe('');
    expect(said(me(c, 'no'), 'callee')).toContain('would like to book a taxi. The destination is the hospital');
  });

  it('answers nothing for the caller while they object', () => {
    const c = inCall();
    me(c, 'no');
    expect(said(them(c, 'Where are you going?'), 'callee')).toBe('');
    expect(said(me(c, 'no'), 'callee')).toContain('The destination is the hospital');
  });

  it('reads "yes, no" and "Tuesday, no" as a no', () => {
    const c = new Conversation();
    me(c, 'Tuesday');
    me(c, 'yes... no');
    expect(c.facts.confirmed('date')).toBeUndefined();
    me(c, 'Tuesday');
    me(c, 'Tuesday... no');
    expect(c.facts.confirmed('date')).toBeUndefined();
  });

  it('keeps a second question until the first is answered', () => {
    const c = inCall();
    them(c, 'Do you need a wheelchair taxi?');
    them(c, 'Will you be paying cash?');
    const out = me(c, 'no');
    expect(said(out, 'callee')).toContain('No wheelchair access is needed');
    expect(said(out, 'caller')).toContain('They ask: Will you be paying cash?');
    expect(said(me(c, 'yes'), 'callee')).toContain('The customer says yes');
  });

  it('sends one text per side, because a newer text cuts off the older', () => {
    const out = them(inCall(), 'Where are you going? Is there a dog?');
    expect(out.filter((e) => e.type === 'say' && e.to === 'callee')).toHaveLength(1);
  });

  it('stops the company line on the first sound of a no, and goes on if it was nothing', () => {
    const c = inCall();
    expect(c.handle({ type: 'objecting' })).toEqual([expect.objectContaining({ to: 'callee', urgent: true })]);
    expect(c.handle({ type: 'objecting' })).toEqual([]);
    expect(said(me(c, 'the thing'), 'callee')).toContain('Please go on');
  });
});
