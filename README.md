# Lend a Word

English | [Tiếng Việt](README.vi.md)

A phone helper for people with aphasia, the loss of language that can follow a stroke. The caller says a few words. The assistant checks them with yes or no questions, then calls a taxi company and speaks in full sentences.

**The rule:** the company never hears a detail the caller has not confirmed.

## Status

The conversation, the practice page and a pretend taxi company work. The Twilio code is written and its signature checks are tested, but it has not run on a real phone call yet. No person with aphasia has tried it.

## Try it

You need Node.js 22.1 or newer. This costs nothing and calls nobody.

```sh
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:3000, start a practice call, and type `Taxi... hospital... Tuesday`.

## How it works

```mermaid
flowchart LR
  C[Caller] <--> R1[Conversation Relay]
  R1 <--> S[Session]
  S <--> R2[Conversation Relay]
  R2 <--> T[Taxi company]
  S --> I[Reader: rules or Gemini]
  I -- guesses --> K[Conversation and confirmed facts]
  K -- fixed sentences --> S
```

- A language model may only guess what was meant. It never writes words that are spoken.
- Sentences for the company are fixed text filled with confirmed facts.
- If the company asks something new, the assistant puts it on hold and asks the caller.
- An answer counts only if the caller could have heard the question.
- "No" from the caller cuts off the sentence on the other line.
- If the company reads a detail back wrong, the assistant corrects it.

## Checks

```sh
npm run check
```

One test plays 3000 random calls and fails if the company ever hears an unconfirmed detail.

## Speech test

Put recordings named 1 to 10 in `recordings/`, set `DEEPGRAM_API_KEY` in `.env`, install ffmpeg, then run `npm run eval:speech`. The recordings go to Deepgram, so do not use a real patient's voice.

## Limits

This is not a medical device and not for emergencies. Use made-up details while testing.

## License

MIT
