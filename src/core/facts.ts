import { SLOTS, type FactMap, type Slot } from './types.js';

declare const confirmedBrand: unique symbol;
/** Only FactBook can make one, and only after the caller said yes. */
export type ConfirmedFact = { readonly slot: Slot; readonly value: string } & {
  readonly [confirmedBrand]: true;
};

type Entry = { value: string; confirmed: boolean };

export class FactBook {
  private readonly entries = new Map<Slot, Entry>();

  /** A new value always starts unconfirmed. Repeating a confirmed value changes nothing. */
  guess(slot: Slot, value: string): boolean {
    const current = this.entries.get(slot);
    if (current?.confirmed && same(current.value, value)) return false;
    this.entries.set(slot, { value, confirmed: false });
    return true;
  }

  confirm(slot: Slot): void {
    const entry = this.entries.get(slot);
    if (!entry) throw new Error(`Cannot confirm ${slot}: there is no value`);
    entry.confirmed = true;
  }

  reject(slot: Slot): void {
    this.entries.delete(slot);
  }

  confirmed(slot: Slot): ConfirmedFact | undefined {
    const entry = this.entries.get(slot);
    return entry?.confirmed ? ({ slot, value: entry.value } as ConfirmedFact) : undefined;
  }

  allConfirmed(): ConfirmedFact[] {
    return SLOTS.map((s) => this.confirmed(s)).filter((f) => f !== undefined);
  }

  value(slot: Slot): string | undefined {
    return this.entries.get(slot)?.value;
  }

  unconfirmed(): Slot[] {
    return SLOTS.filter((s) => this.entries.get(s)?.confirmed === false);
  }

  /** Slots where the other side said something different from what was confirmed. */
  conflicts(stated: FactMap): ConfirmedFact[] {
    return this.allConfirmed().filter((f) => {
      const other = stated[f.slot];
      return other !== undefined && !same(other, f.value);
    });
  }

  snapshot(): { slot: Slot; value: string; confirmed: boolean }[] {
    return SLOTS.flatMap((slot) => {
      const e = this.entries.get(slot);
      return e ? [{ slot, ...e }] : [];
    });
  }
}

export function same(a: string, b: string): boolean {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      // Only in front: "15 The Oaks Road" and "15 Oaks Road" can be two places.
      .replace(/^(?:(?:at|on|to) )?(?:(?:the|a|an) )?/, '');
  return norm(a) === norm(b);
}
