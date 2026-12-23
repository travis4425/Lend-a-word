import { describe, expect, it } from 'vitest';
import { readCallee, readCaller } from '../src/interpret/rules.js';

describe('halting speech (the ten sentences of the speech test, as text)', () => {
  it.each([
    ['Taxi... hospital... Tuesday', { destination: 'the hospital', date: 'Tuesday' }],
    ['Tuesday... no... Thursday', { date: 'Thursday' }],
    ['Ten... no no... two', { time: "2 o'clock" }],
    ['Home... my... my... daughter home', { destination: "my daughter's home" }],
    ['Chair... wheel... wheel chair', { wheelchair: 'yes' }],
    ['Car... early... the... morning', { time: 'early in the morning' }],
    ['Two... people... me and... husband', { passengers: '2' }],
    ['The... thing... you know... go back', { returnTrip: 'yes' }],
    ['Fif... fifteen... Oak... Street', { pickup: '15 Oak Street' }],
  ])('%s', (said, facts) => {
    expect(readCaller(said).facts).toEqual(facts);
  });

  it('Stop... not... not today', () => {
    expect(readCaller('Stop... not... not today').cancel).toBe(true);
  });
});

describe('caller answers', () => {
  it('hears yes and no', () => {
    expect(readCaller('Yes').yesNo).toBe('yes');
    expect(readCaller('no no').yesNo).toBe('no');
  });
  it('hears a correction after no', () => {
    expect(readCaller('No! Two!')).toEqual({ yesNo: 'no', facts: { time: "2 o'clock" } });
  });
  it('reads a bare number as people when that was the question', () => {
    expect(readCaller('three', 'How many people?').facts).toEqual({ passengers: '3' });
  });
  it('uses the open question to place an address', () => {
    expect(readCaller('20 Mill Road', 'Where do you want to go?').facts).toEqual({ destination: '20 Mill Road' });
  });
  it('makes nothing of noise', () => {
    expect(readCaller('the... the thing')).toEqual({ facts: {} });
  });
});

describe('business speech', () => {
  it.each([
    ['Does she need a wheelchair taxi?', { asks: ['wheelchair'], states: {} }],
    ['Okay, so Tuesday at ten?', { asks: [], states: { date: 'Tuesday', time: "10 o'clock" } }],
    ['Which day, and what time?', { asks: ['date', 'time'], states: {} }],
    ["Sorry, we're fully booked.", { asks: [], states: {} }],
    ['You are booked. Car number 12.', { asks: [], states: {}, booked: true }],
    ['Is there a dog?', { asks: [], states: {}, otherQuestion: 'Is there a dog?' }],
    ['City Cabs, how can I help?', { asks: [], states: {} }],
  ])('%s', (said, intent) => {
    expect(readCallee(said)).toEqual(intent);
  });
});
