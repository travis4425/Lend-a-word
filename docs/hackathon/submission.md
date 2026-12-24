# Submission draft

Lines marked **[TO DO]** are not true yet. Do not submit until every one is gone.

**Name:** Lend a Word

**Tagline:** A phone helper for people with aphasia. It only says what you have confirmed.

**Track:** 1

## The problem

Maria knows exactly what she wants to say. After her stroke, the words come one at a time, and the phone does not wait.

Aphasia is a loss of language, not of intelligence. In a [French study](https://www.medicaljournals.se/jrm/content/html/10.2340/16501977-1122), 100 people with aphasia were seen again at home 12 to 18 months after a first stroke. Using a phone was among their hardest activities. Calling to arrange a meeting scored 1.53 out of 3.

## What it does

Maria calls and says "Taxi... hospital... Tuesday." The assistant checks: "Taxi to the hospital. Tuesday. Yes or no?" She can answer by voice or press 1 or 2. When everything is confirmed, it calls the taxi company, says that it is an AI, and speaks in full sentences.

- If the company asks something new, the assistant does not guess. It asks them to wait and asks Maria.
- If the company reads a detail back wrong, the assistant corrects it.
- If Maria says "No", it stops the other line in the middle of the sentence.
- Nothing is accepted as booked until Maria agrees.

## The rule we built around

**The company never hears a detail Maria has not confirmed.** The rule lives in ordinary code, not in a prompt. A language model may guess what Maria meant. It never writes a word that is spoken, and it cannot say yes for her.

An automatic test plays 3000 random calls and fails if one unconfirmed detail gets through.

## How we built it

Two Twilio Conversation Relay sessions, one for each side, meet in a TypeScript server. A small conversation engine takes events in and gives sentences out. We use Conversation Relay's long speech timeout for a caller who pauses, partial transcripts to catch a "no" early, preemptible speech to cut off the other line, and key presses as a second way to answer. Gemini reads halting speech, and plain rules take over when it is slow or unavailable.

The practice page speaks the same message format as Conversation Relay, so the whole conversation can be tried for free.

## What was hard

A yes can arrive late. If Maria says "yes" while a new question is on its way, that yes belongs to the old one. The server remembers which question was open and drops an answer to a question she had not heard.

## What we have not shown

- No person with aphasia has tried it. The caller in the video is played by an actor and labelled as simulated. **[TO DO: record it]**
- It is not a medical device and not for emergencies.

## Before submitting

- **[TO DO]** Real call through Conversation Relay, and the measured time from "No" to silence.
- **[TO DO]** Speech test with a real speaker: number right out of 10.
- **[TO DO]** Phone number or call page for the judges, working until 17 February 2027.
- **[TO DO]** Public YouTube video under 3 minutes with a real run.
- **[TO DO]** Check the text against the rules page once more.
