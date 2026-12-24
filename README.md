# Lend a Word

English | [Tiếng Việt](README.vi.md)

A phone helper for people with aphasia, the loss of language that can follow a stroke. The caller says a few words. The assistant checks them with yes or no questions, then calls a taxi company and speaks in full sentences.

**The rule:** the company never hears a detail the caller has not confirmed.

## Status

The conversation, the practice page and a pretend taxi company work. The Twilio code is written and its protocol and signature checks are tested, but it has not run on a real call yet. No person with aphasia has tried it.

## Try it

You need Node.js 22.1 or newer. This costs nothing and calls nobody.

```sh
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:3000, start a practice call, and type `Taxi... hospital... Tuesday`.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/travis4425/Lend-a-word)

The free plan sleeps when nobody visits, so the first page load can take about a minute.

## Real calls

You need an upgraded Twilio account, because trial accounts cannot use Conversation Relay.

1. Put the server on a public HTTPS host and set `PUBLIC_HOST`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_NUMBER`.
2. Point the number's voice webhook to `https://PUBLIC_HOST/twiml/incoming` (POST).
3. Set `TAXI_NUMBER` to the one number the app may call. Leave it empty for the pretend company.

To call from a web page instead, create an API key and a TwiML app with the same webhook, then set `TWILIO_API_KEY`, `TWILIO_API_SECRET` and `TWILIO_APP_SID`. Open `/phone.html`. With `TAXI_NUMBER=client:taxi` and a `STAFF_KEY`, a second browser can answer as the taxi company and a third can watch the call live.

After a call, the caller can keep a short written summary. The practice page shows it, and `SMS_SUMMARY=on` texts it.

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

## Why the phone

In a [French study](https://www.medicaljournals.se/jrm/content/html/10.2340/16501977-1122), 100 people with aphasia were seen again at home 12 to 18 months after a first stroke. Using a phone was among the hardest things they did: calling to arrange a meeting scored 1.53 out of 3.

## Limits

This is not a medical device and not for emergencies. Use made-up details while testing.

## License

MIT
