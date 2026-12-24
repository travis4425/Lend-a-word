import type { ConfirmedFact } from './facts.js';
import type { Outcome, Slot } from './types.js';

/** Short wording for the caller: one idea, few words. */
export function shortFact(slot: Slot, value: string): string {
  switch (slot) {
    case 'destination':
      return `Taxi to ${value}`;
    case 'pickup':
      return `Pick up at ${value}`;
    case 'passengers':
      return value === '1' ? 'One person' : `${value} people`;
    case 'wheelchair':
      return value === 'yes' ? 'Wheelchair taxi' : 'No wheelchair';
    case 'returnTrip':
      return value === 'yes' ? 'Also a taxi back' : 'One way only';
    default:
      return capital(value);
  }
}

export const OPEN_QUESTION: Record<Slot, string> = {
  destination: 'Where do you want to go?',
  date: 'Which day?',
  time: 'What time?',
  pickup: 'Where should the taxi pick you up?',
  passengers: 'How many people?',
  wheelchair: 'Do you need a wheelchair taxi? Yes or no?',
  returnTrip: 'Do you need a taxi back? Yes or no?',
};

/** Everything that states a detail to the business goes through here, so it takes confirmed facts only. */
export function factForBusiness(fact: ConfirmedFact): string {
  switch (fact.slot) {
    case 'destination':
      return `the destination is ${fact.value}`;
    case 'date':
      return `the day is ${fact.value}`;
    case 'time':
      return `the time is ${fact.value}`;
    case 'pickup':
      return `the pickup address is ${fact.value}`;
    case 'passengers':
      return fact.value === '1' ? 'there is one passenger' : `there are ${fact.value} passengers`;
    case 'wheelchair':
      return fact.value === 'yes'
        ? 'a wheelchair accessible car is needed'
        : 'no wheelchair access is needed';
    case 'returnTrip':
      return fact.value === 'yes' ? 'a return trip is needed too' : 'it is one way only';
  }
}

/** What the caller can keep and reread. It says nothing about why the caller needed help. */
export function summaryText(
  outcome: Outcome,
  facts: ConfirmedFact[],
  { theySaid, untold = [] }: { theySaid?: string | undefined; untold?: ConfirmedFact[] } = {},
): string {
  if (outcome === 'failed') return 'No taxi is booked.';
  if (outcome === 'cancelled') return theySaid ? 'You stopped the taxi. The company was asked to cancel it.' : 'No taxi is booked.';
  const list = (some: ConfirmedFact[]) => some.map((f) => `${shortFact(f.slot, f.value)}.`).join(' ');
  const head = outcome === 'booked' ? 'Your taxi is booked.' : 'Please check with the taxi company. A taxi may be booked.';
  const late = untold.length > 0 ? `They did not hear your change: ${list(untold)}` : '';
  return [head, list(facts.filter((f) => !untold.includes(f))), theySaid, late].filter(Boolean).join(' ');
}

export const INTRODUCTION =
  "Hello. I'm an AI assistant calling for a customer who needs extra time to speak. The customer is on the line.";

export function requestForBusiness(facts: ConfirmedFact[]): string {
  return `The customer would like to book a taxi. ${sentence(facts)}`;
}

export function sentence(facts: ConfirmedFact[]): string {
  return facts.map((f) => `${capital(factForBusiness(f))}.`).join(' ');
}

export function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
