/**
 * Speech test: can the phone line understand halting speech?
 * Put recordings named 1 to 10 (m4a, mp3, wav, ogg, webm) in ./recordings, then: npm run eval:speech
 * Needs DEEPGRAM_API_KEY in .env, and ffmpeg. Recordings go to Deepgram, so never use a real patient's voice.
 */
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, parse } from 'node:path';
import { same } from '../src/core/facts.js';
import { SLOTS, type FactMap } from '../src/core/types.js';
import { gemini } from '../src/interpret/gemini.js';
import { rules } from '../src/interpret/rules.js';

const EXPECTED: Record<string, FactMap | 'cancel'> = {
  1: { destination: 'the hospital', date: 'Tuesday' },
  2: { date: 'Thursday' },
  3: { time: "2 o'clock" },
  4: { destination: "my daughter's home" },
  5: { wheelchair: 'yes' },
  6: { time: 'early in the morning' },
  7: { passengers: '2' },
  8: { returnTrip: 'yes' },
  9: 'cancel',
  10: { pickup: '15 Oak Street' },
};

const { DEEPGRAM_API_KEY: key, GEMINI_API_KEY, GEMINI_MODEL } = process.env;
if (!key) throw new Error('Set DEEPGRAM_API_KEY in .env first.');
const reader = GEMINI_API_KEY && GEMINI_MODEL ? gemini({ apiKey: GEMINI_API_KEY, model: GEMINI_MODEL }) : rules;

const folder = process.argv[2] ?? 'recordings';
const files = new Map(readdirSync(folder).map((f) => [parse(f).name, join(folder, f)]));
let wrong = 0;
let missing = 0;

for (const [id, expected] of Object.entries(EXPECTED)) {
  const file = files.get(id);
  if (!file) {
    missing += 1;
    console.log(`${id}. no recording`);
    continue;
  }
  // Phone calls carry 8 kHz mu-law sound, so judge the recordings at that quality.
  const audio = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '8000', '-c:a', 'pcm_mulaw', '-f', 'wav', 'pipe:1'], {
    maxBuffer: 20 * 1024 * 1024,
  });
  const res = await fetch('https://api.deepgram.com/v1/listen?model=nova-3-general&language=en-US', {
    method: 'POST',
    headers: { authorization: `Token ${key}`, 'content-type': 'audio/wav' },
    body: new Uint8Array(audio),
  });
  if (!res.ok) throw new Error(`Deepgram answered ${res.status}`);
  const body = (await res.json()) as {
    results: { channels: { alternatives: { transcript: string; confidence: number }[] }[] };
  };
  const best = body.results.channels[0]?.alternatives[0];
  const text = best?.transcript ?? '';
  const intent = await reader.caller(text, undefined);
  const ok =
    expected === 'cancel'
      ? intent.cancel === true
      : !intent.cancel && SLOTS.every((s) => same(intent.facts[s] ?? '', expected[s] ?? ''));
  if (!ok) wrong += 1;
  console.log(`${id}. ${ok ? 'RIGHT' : 'WRONG'}  heard "${text}" (${best?.confidence.toFixed(2)})  read as ${JSON.stringify(intent)}`);
}

console.log(`\n${wrong} wrong, ${missing} missing, of 10. Read with ${reader === rules ? 'rules' : GEMINI_MODEL}.`);
console.log('This is stricter than the agreed rule: it allows no yes/no questions. 0-2 wrong: go on. 3 or more: check by hand.');
