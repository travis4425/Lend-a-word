import type { CalleeIntent, CallerIntent, FactMap, Slot } from '../core/types.js';
import { OPEN_QUESTION } from '../core/phrases.js';
import type { Interpreter } from './types.js';

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
};
const DAYS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tonight|tomorrow';
const PLACES =
  'hospital|clinic|doctor|airport|station|church|bank|pharmacy|library|supermarket|store|shop|market|restaurant|school|hotel|park';
const FAMILY = 'daughter|son|sister|brother|mother|father|friend|wife|husband';
const STREET = 'street|st|road|rd|avenue|ave|lane|drive|way|square|court|place';

const YES = /^(yes|yeah|yep|yup|ok|okay|sure|right|correct|good|uh-huh|mm-hmm)\b/;
const NO = /\b(no|nope|nah|not|wrong|stop|wait|don't)\b/;

/** Lower case, digits for number words, no filler, no repeated words or false starts. */
export function tidy(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/(\d+):00\b/g, '$1')
    .replace(/\bdr\b\.?/g, 'doctor')
    .replace(/[^a-z0-9:' -]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(um+|uh+|er+|erm|hmm+|like)$/.test(w));
  const kept: string[] = [];
  words.forEach((word, i) => {
    const following = words[i + 1];
    if (following === word && !NUMBERS[word]) return;
    // "fif fifteen": the first part is a false start of the next word.
    if (following && word.length >= 2 && following.length > word.length + 1 && following.startsWith(word) && !NUMBERS[word]) return;
    kept.push(NUMBERS[word] ? String(NUMBERS[word]) : word);
  });
  return kept.join(' ');
}

const NEGATED = "(?:no|not|without|\\w+n't)(?: (?:need|want|require|for|a|an|any|the|include|including)){0,3}";

/** "I do not need a wheelchair" becomes one word, so that neither "wheelchair" nor "not" is read alone. */
function joinNegations(text: string): string {
  return text
    .replace(new RegExp(`\\b${NEGATED} wheel ?chairs?\\b`, 'g'), 'nochair')
    .replace(new RegExp(`\\b${NEGATED} (?:return(?: (?:trip|taxi|ride))?|round trip|(?:taxi|trip|ride) back)\\b`, 'g'), 'one way');
}

function parseFacts(text: string, asked?: Slot): FactMap {
  const facts: FactMap = {};
  let rest = joinNegations(text);
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = rest.match(re);
    if (m) rest = rest.replace(m[0], ' ');
    return m;
  };

  // Speech recognition may write "fif... fifteen Oak Street" as "5th, 15th, Oak Street".
  const address = take(new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th) )?(\\d{1,5})(?:st|nd|rd|th)?((?: [a-z]+){1,3}? (?:${STREET}))\\b`));
  if (address) facts[asked === 'destination' ? 'destination' : 'pickup'] = titleCase(`${address[1]}${address[2]}`);

  const people = take(/\b(\d{1,2}) (?:people|persons?|passengers?|of us)\b/);
  if (people?.[1]) facts.passengers = people[1];
  else if (take(/\b(?:just me|only me|alone)\b/)) facts.passengers = '1';
  else if (take(/\bto people\b/)) facts.passengers = '2';
  else {
    const party = take(new RegExp(`\\b(?:people )?me(?: and)?(?: my)? (?:${FAMILY})(?:(?: and)?(?: my)? (?:${FAMILY}))*\\b(?! (?:home|house|place))`));
    if (party) facts.passengers = String(1 + (party[0].match(new RegExp(`\\b(?:${FAMILY})\\b`, 'g')) ?? []).length);
  }

  if (take(/\bnochair\b/)) facts.wheelchair = 'no';
  else if (take(/\bwheel ?chairs?\b/) || take(/\bchair wheel\b/)) facts.wheelchair = 'yes';

  if (take(/\b(?:one way)\b/)) facts.returnTrip = 'no';
  else if (take(/\b(?:go back|come back|taxi back|and back|both ways|return(?: trip)?|round trip)\b/)) facts.returnTrip = 'yes';

  const family = take(new RegExp(`\\b(${FAMILY})(?:'s)?(?: (?:home|house|place))\\b`));
  if (family?.[1]) facts.destination = `my ${family[1]}'s home`;
  const place = take(new RegExp(`\\b(${PLACES})\\b`));
  if (place?.[1] && !facts.destination) facts[asked === 'pickup' ? 'pickup' : 'destination'] = `the ${place[1]}`;
  if (!place && !family && asked && (asked === 'pickup' || asked === 'destination') && /\bhome\b/.test(rest)) {
    facts[asked] = 'home';
  }

  const day = take(new RegExp(`\\b(?:(next) )?(${DAYS})\\b`));
  if (day?.[2]) facts.date = `${day[1] ? 'next ' : ''}${DAYS.indexOf(day[2]) < DAYS.indexOf('today') ? titleCase(day[2]) : day[2]}`;

  const clock = take(/\b(\d{1,2}(?::\d{2})?)(?!\d|:|st\b|nd\b|rd\b|th\b)(?: o'?clock)?(?: ?(am|pm|a m|p m)\b| in the (morning|afternoon|evening)\b)?/);
  // "Fifteen" in answer to "Where?" is half an address, not three in the afternoon.
  const bare = clock !== null && /^\d+$/.test(clock[0].trim());
  if (bare && (asked === 'pickup' || asked === 'destination')) return facts;
  if (clock?.[1] && validTime(clock[1])) {
    const half = clock[2] ? ` ${clock[2].replace(' ', '')}` : clock[3] ? ` in the ${clock[3]}` : '';
    facts.time = clock[1].includes(':') || half.endsWith('m') ? `${clock[1]}${half}` : `${clock[1]} o'clock${half}`;
  } else {
    const part = take(/\b(early |late )?(?:in )?(?:the )?(morning|afternoon|evening|noon|night)\b/);
    if (part?.[2]) facts.time = part[2] === 'noon' ? 'noon' : `${part[1] ?? ''}in the ${part[2]}`;
  }
  return facts;
}

function validTime(s: string): boolean {
  const [h, m = '0'] = s.split(':');
  return Number(h) >= 1 && Number(h) <= 23 && Number(m) < 60;
}

function titleCase(s: string): string {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** True when the words themselves hold a yes, so a model alone can never say yes for the caller. */
export function saysYes(raw: string): boolean {
  return /\b(yes|yeah|yep|yup|ok|okay|sure|right|correct|good|fine|please|go ahead|uh-huh|mm-hmm)\b/.test(tidy(raw));
}

function askedSlot(question: string | undefined): Slot | undefined {
  if (!question) return undefined;
  return (Object.keys(OPEN_QUESTION) as Slot[]).find((s) => question.includes(OPEN_QUESTION[s]));
}

export function readCaller(raw: string, question?: string): CallerIntent {
  const text = joinNegations(tidy(raw));
  const asked = askedSlot(question);
  const cancel =
    /\b(cancel|forget it|never ?mind|not today|no taxi|don't call)\b/.test(text) || /^stop(?: stop)+$/.test(text);
  if (cancel) return { facts: {}, cancel: true };

  // "Yes, no" is a no: stopping by mistake costs a question, going on by mistake costs a wrong booking.
  const yesNo = NO.test(text) ? 'no' : YES.test(text) ? 'yes' : undefined;

  // "Tuesday no Thursday": later parts repair earlier ones.
  // "Now" is what speech recognition often makes of a short "no".
  const facts: FactMap = {};
  const parts = text.split(/\b(?:no|now|not|wrong|sorry)\b/).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) Object.assign(facts, parseFacts(part, asked));

  if (asked === 'passengers' && !facts.passengers) {
    const n = text.match(/\b(\d{1,2})\b/);
    if (n?.[1]) {
      delete facts.time;
      facts.passengers = n[1];
    }
  }
  return yesNo ? { yesNo, facts } : { facts };
}

const ASKS: [Slot, RegExp][] = [
  ['wheelchair', /wheel ?chair|accessible/],
  ['returnTrip', /return|come back|both ways|round trip|taxi back/],
  ['passengers', /how many (?:people|passengers|of you)|number of (?:people|passengers)/],
  ['pickup', /pick(?:ing)? (?:\w+ )?up|pickup|where (?:are|is) (?:you|she|he|they)|from where|where from/],
  ['destination', /where (?:to|(?:are|is) (?:you|she|he|they) going)|going where|destination/],
  ['date', /what day|which day|what date|which date/],
  ['time', /what time|which time|at what/],
];

/** "Fully booked" and "can't get that booked" mean the opposite of booked. */
export function refusesBooking(raw: string): boolean {
  return (raw.match(/[^.?!]+/g) ?? []).some((sentence) =>
    /\b(?:not|no|never|cannot|fully|\w+n't)\b.*\b(?:booked|confirmed|reserved)\b|\bbooked (?:up|out|solid)\b/.test(tidy(sentence)),
  );
}

/** "I will get that booked" is not a booking yet. */
export function promisesBooking(raw: string): boolean {
  return (raw.match(/[^.?!,;]+/g) ?? []).some((part) => {
    const text = tidy(part);
    const later = /\b(?:once|if|when|before|until)\b.*\b(?:booked|confirmed|reserved|all set)\b/.test(text);
    const planned =
      /(?:\b(?:will|shall|going to|gonna|let me|let us|let's|can|could|would|should|try|trying|need to|have to|about to)|'ll)\b.*\b(?:booked|confirmed|reserved|all set)\b/.test(text);
    // "It will be there at two and it is booked."
    const done = /(?:\b(?:is|are|been)|'s) (?:now |all )?(?:booked|confirmed|reserved)\b/.test(text);
    return later || (planned && !done);
  });
}

export function readCallee(raw: string): CalleeIntent {
  let booked = false;
  const asks = new Set<Slot>();
  const states: FactMap = {};
  let otherQuestion: string | undefined;

  for (const sentence of raw.match(/[^.?!]+[.?!]*/g) ?? []) {
    const text = tidy(sentence);
    const isQuestion =
      sentence.includes('?') || /^(?:and |okay |ok |so )?(?:what|which|where|when|who|how|do|does|is|are|can|could|will|would)\b/.test(text);
    if (!isQuestion && /\b(booked|all set|confirmed|on its way|reserved|see you)\b/.test(text)) booked = true;
    const hits = isQuestion ? ASKS.filter(([, re]) => re.test(text)).map(([s]) => s) : [];
    const stated = parseFacts(text);
    hits.forEach((s) => {
      delete stated[s];
      asks.add(s);
    });
    // The driver's name, a price or a car number must not be read as a time.
    if (/\b(car|cab|driver|number|dollars?|minutes?|reference|code)\b/.test(text) && !/\bo'clock|\bat \d/.test(text)) delete stated.time;
    Object.assign(states, stated);
    if (isQuestion && hits.length === 0 && Object.keys(stated).length === 0 && !/\b(?:can|may) i help\b|^(?:hello|hi)\b/.test(text)) {
      otherQuestion = sentence.trim();
    }
  }
  const promised = !refusesBooking(raw) && promisesBooking(raw);
  if (promised || refusesBooking(raw)) booked = false;
  return { asks: [...asks], states, ...(booked ? { booked } : {}), ...(promised ? { promised } : {}), ...(otherQuestion ? { otherQuestion } : {}) };
}

export const rules: Interpreter = {
  caller: async (text, question) => readCaller(text, question),
  callee: async (text) => readCallee(text),
};
