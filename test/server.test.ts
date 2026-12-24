import type { AddressInfo } from 'node:net';
import { connect as tcp } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import twilio from 'twilio';
import { WebSocket } from 'ws';
import { gemini } from '../src/interpret/gemini.js';
import { rules } from '../src/interpret/rules.js';
import { createApp, relayTwiml } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';
import { Session } from '../src/server/session.js';

const servers: ReturnType<typeof createApp>[] = [];
afterEach(() => {
  servers.splice(0).forEach((s) => {
    s.closeAllConnections();
    s.close();
  });
});

async function start(env: Record<string, string>): Promise<string> {
  const server = createApp({ config: loadConfig(env), interpreter: rules, taxiDelayMs: 5 });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, r));
  return `localhost:${(server.address() as AddressInfo).port}`;
}

interface State {
  type: string;
  token?: string;
  phase?: string;
  outcome?: string | null;
  summary?: string | null;
  transcript?: { side: string; by: string; text: string }[];
}

function phone(url: string, headers = {}) {
  const ws = new WebSocket(url, { headers });
  const inbox: State[] = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d.toString()) as State));
  const hear = (text: string) =>
    vi.waitFor(() => expect(inbox.some((m) => m.token?.includes(text))).toBe(true), { timeout: 2000 });
  const say = (voicePrompt: string) => ws.send(JSON.stringify({ type: 'prompt', voicePrompt, last: true }));
  return { ws, inbox, hear, say };
}

describe('a whole call in the simulator', () => {
  it('books a taxi with the pretend company', async () => {
    const host = await start({ SIMULATOR: 'on' });
    const p = phone(`ws://${host}/sim`);
    await p.hear('Where do you want to go?');
    p.say('Taxi... hospital... Tuesday');
    await p.hear('Taxi to the hospital. Tuesday. Yes or no?');
    p.ws.send(JSON.stringify({ type: 'dtmf', digit: '1' }));
    await p.hear('What time?');
    p.say('Ten... no no... two');
    await p.hear("2 o'clock. Yes or no?");
    p.say('yes');
    await p.hear('pick you up?');
    p.say('Fif... fifteen... Oak... Street');
    await p.hear('15 Oak Street. Yes or no?');
    p.say('yes');
    await p.hear('Shall I call?');
    p.say('yes');
    await p.hear('wheelchair taxi? Yes or no?');
    p.say('no');
    await p.hear('Is that good?');
    p.say('yes');
    await p.hear('Done.');

    const last = p.inbox.filter((m) => m.type === 'state').at(-1);
    expect(last?.outcome).toBe('booked');
    expect(last?.summary).toContain("Your taxi is booked. Taxi to the hospital. Tuesday. 2 o'clock.");
    const toTaxi = last?.transcript?.filter((t) => t.side === 'callee' && t.by === 'assistant').map((t) => t.text) ?? [];
    expect(toTaxi[0]).toContain("I'm an AI assistant");
    expect(toTaxi.join(' ')).toContain("Sorry, that is not right. The time is 2 o'clock.");
    expect(toTaxi.join(' ')).not.toContain("10 o'clock");
    p.ws.close();
  });
});

describe('timing between the two lines', () => {
  function call() {
    let release = () => {};
    const wait = new Promise<void>((r) => (release = r));
    const slowCompany = { caller: rules.caller, callee: async (t: string) => (await wait, rules.callee(t)) };
    const session = new Session('s', { interpreter: slowCompany, dial: (s) => void s.attach('callee', line('callee')) });
    const heard: string[] = [];
    const line = (side: string) => ({ say: (t: string) => void heard.push(`${side}: ${t}`), hangUp: () => {} });
    session.attach('caller', line('caller'));
    return { session, heard, release: () => release() };
  }
  async function untilTalking({ session }: ReturnType<typeof call>) {
    await session.idle();
    for (const t of ['hospital Tuesday', 'yes', 'two', 'yes', '15 Oak Street', 'yes', 'yes']) {
      session.heard('caller', t);
      await session.idle();
    }
    expect(session.conversation.phase).toBe('talking');
  }

  it('a no does not wait for the model to finish reading the company', async () => {
    const c = call();
    await untilTalking(c);
    c.session.heard('callee', 'Hold on.');
    c.session.heard('caller', 'no');
    await vi.waitFor(() => expect(c.heard.at(-2)).toContain('callee: One moment'));
    c.release();
  });

  it('a yes before the question was heard does not count', async () => {
    const session = new Session('s', { interpreter: rules, dial: () => {}, msPerLetter: 20 });
    session.attach('caller', { say: () => {}, hangUp: () => {} });
    await session.idle();
    session.heard('caller', 'hospital Tuesday');
    await session.idle();
    session.key('1');
    await session.idle();
    expect(session.conversation.facts.allConfirmed()).toEqual([]);
    await new Promise((r) => setTimeout(r, 1000));
    session.key('1');
    await session.idle();
    expect(session.conversation.facts.allConfirmed()).toHaveLength(2);
  });

  it('an approval still being read is void once the caller hangs up', async () => {
    let dialled = false;
    const slow = { ...rules, caller: async (t: string, q?: string) => (await new Promise((r) => setTimeout(r, 20)), rules.caller(t, q)) };
    const session = new Session('s', { interpreter: slow, dial: () => void (dialled = true) });
    session.attach('caller', { say: () => {}, hangUp: () => {} });
    for (const t of ['hospital Tuesday', 'yes', 'two', 'yes', '15 Oak Street', 'yes']) {
      session.heard('caller', t);
      await session.idle();
    }
    session.heard('caller', 'yes');
    session.left('caller');
    await session.idle();
    expect(dialled).toBe(false);
    expect(session.outcome).toBe('failed');
  });

  it('two yeses in a row answer only the question that was heard', async () => {
    const c = call();
    await c.session.idle();
    c.session.heard('caller', 'hospital Tuesday');
    c.session.heard('caller', 'yes');
    await c.session.idle();
    expect(c.session.conversation.facts.allConfirmed()).toEqual([]);
  });
});

describe('protection', () => {
  it('keeps the simulator closed unless it is switched on', async () => {
    const host = await start({});
    const ws = new WebSocket(`ws://${host}/sim`);
    await expect(new Promise((_, no) => ws.on('error', no))).rejects.toThrow('403');
  });

  it('refuses webhooks and sockets that Twilio did not sign', async () => {
    const env = { PUBLIC_HOST: 'app.example', TWILIO_AUTH_TOKEN: 'test-token' };
    const host = await start(env);
    expect((await fetch(`http://${host}/twiml/incoming`, { method: 'POST' })).status).toBe(403);
    const ws = new WebSocket(`ws://${host}/relay`, { headers: { 'x-twilio-signature': 'wrong' } });
    await expect(new Promise((_, no) => ws.on('error', no))).rejects.toThrow('403');
  });

  const live = { PUBLIC_HOST: 'app.example', TWILIO_AUTH_TOKEN: 'test-token' };

  async function webhook(host: string, body: Record<string, string>): Promise<string> {
    const signature = twilio.getExpectedTwilioSignature('test-token', 'https://app.example/twiml/incoming', body);
    const res = await fetch(`http://${host}/twiml/incoming`, {
      method: 'POST',
      headers: { 'x-twilio-signature': signature },
      body: new URLSearchParams(body),
    });
    return res.text();
  }

  async function relay(host: string, xml: string, callSid: string) {
    const signature = twilio.getExpectedTwilioSignature('test-token', 'wss://app.example/relay', {});
    const p = phone(`ws://${host}/relay`, { 'x-twilio-signature': signature });
    await new Promise((r) => p.ws.on('open', r));
    const ticket = xml.match(/name="ticket" value="([^"]+)"/)?.[1] ?? '';
    p.ws.send(JSON.stringify({ type: 'setup', callSid, customParameters: { ticket } }));
    return p;
  }

  it('lets one signed webhook open one socket, for its own call only', async () => {
    const host = await start(live);
    const closed = (p: ReturnType<typeof phone>) => new Promise((r) => p.ws.on('close', r));
    await closed(await relay(host, '', 'CA1'));
    await closed(await relay(host, await webhook(host, { CallSid: 'CA1', From: '+1' }), 'CA2'));
    const xml = await webhook(host, { CallSid: 'CA1', From: '+1' });
    await (await relay(host, xml, 'CA1')).hear('Where do you want to go?');
    await closed(await relay(host, xml, 'CA1'));
  });

  it('refuses a caller who calls too often', async () => {
    const host = await start({ ...live, MAX_CALLS_PER_CALLER: '1' });
    expect(await webhook(host, { CallSid: 'CA1', From: '+1' })).toContain('<ConversationRelay');
    expect(await webhook(host, { CallSid: 'CA2', From: '+1' })).toContain('<Reject');
    expect(await webhook(host, { CallSid: 'CA3', From: '+2' })).toContain('<ConversationRelay');
  });

  it('takes its address from the host when none is set', () => {
    expect(loadConfig({ RENDER_EXTERNAL_HOSTNAME: 'a.example', PUBLIC_HOST: '' }).PUBLIC_HOST).toBe('a.example');
    expect(loadConfig({ RENDER_EXTERNAL_HOSTNAME: 'a.example', PUBLIC_HOST: 'b.example' }).PUBLIC_HOST).toBe('b.example');
  });

  it('does not start with half a phone setup', () => {
    expect(() => loadConfig({ TAXI_NUMBER: '+15550100' })).toThrow('Needed when TAXI_NUMBER is set');
  });

  it('shows calls live only to staff', async () => {
    const host = await start({ ...live, STAFF_KEY: 'a-long-staff-key-1' });
    const watch = async (key: string) => {
      const w = phone(`ws://${host}/live`);
      await new Promise((r) => w.ws.on('open', r));
      w.ws.send(key);
      return w;
    };
    const stranger = await watch('a-long-staff-key-2');
    await new Promise((r) => stranger.ws.on('close', r));
    const staff = await watch('a-long-staff-key-1');
    await vi.waitFor(() => expect(staff.inbox[0]?.type).toBe('watching'));
    const p = await relay(host, await webhook(host, { CallSid: 'CA1', From: '+1' }), 'CA1');
    await p.hear('Where do you want to go?');
    await vi.waitFor(() => expect(staff.inbox.at(-1)?.transcript?.[0]?.text).toContain('Where do you want to go?'));
    expect(stranger.inbox).toEqual([]);
  });

  it('gives a browser a token to call in, and only staff one to answer', async () => {
    const env = { ...live, TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_API_KEY: 'SKtest', TWILIO_API_SECRET: 'secret', TWILIO_APP_SID: 'APtest' };
    const host = await start({ ...env, STAFF_KEY: 'a-long-staff-key-1' });
    const ask = (body: object, at = host) =>
      fetch(`http://${at}/call-token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const grants = async (res: Response) => {
      const { token } = (await res.json()) as { token: string };
      return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()).grants;
    };
    const visitor = await grants(await ask({}));
    expect(visitor.identity).toMatch(/^visitor_/);
    expect(visitor.voice).toEqual({ outgoing: { application_sid: 'APtest' } });
    expect((await ask({ key: 'wrong' })).status).toBe(403);
    expect(await grants(await ask({ key: 'a-long-staff-key-1' }))).toEqual({ identity: 'taxi', voice: { incoming: { allow: true } } });
    expect((await ask({}, await start(live))).status).toBe(404);
    expect((await ask({ key: '' }, await start(env))).status).toBe(403);
  });

  it('says it is busy above the limit', async () => {
    const host = await start({ SIMULATOR: 'on', MAX_PRACTICE_PER_DAY: '1' });
    const first = phone(`ws://${host}/sim`);
    await first.hear('Where');
    await phone(`ws://${host}/sim`).hear('all lines are busy');
  });

  it('leaves lines for others when one visitor opens many', async () => {
    const host = await start({ SIMULATOR: 'on' });
    const from = (ip: string) => phone(`ws://${host}/sim`, { 'x-forwarded-for': ip });
    await from('1.1.1.1').hear('Where');
    const second = from('1.1.1.1');
    await second.hear('Where');
    await from('1.1.1.1').hear('all lines are busy');
    // A made-up address in front does not help.
    await from('9.9.9.9, 1.1.1.1').hear('all lines are busy');
    await from('2.2.2.2').hear('Where');
    second.ws.close();
    await new Promise((r) => second.ws.on('close', r));
    await from('1.1.1.1').hear('Where');
  });

  it('ends a call that floods it with key presses', async () => {
    const host = await start({ SIMULATOR: 'on' });
    const p = phone(`ws://${host}/sim`);
    await p.hear('Where');
    for (let i = 0; i < 400; i += 1) p.ws.send(JSON.stringify({ type: 'dtmf', digit: '2' }));
    await vi.waitFor(() => expect(p.inbox.at(-1)?.outcome ?? p.inbox.at(-2)?.outcome).toBe('failed'));
    expect(p.inbox.length).toBeLessThan(700);
  });

  it('survives an oversized message and a broken address', async () => {
    const host = await start({ SIMULATOR: 'on' });
    const big = new WebSocket(`ws://${host}/sim`);
    await new Promise((r) => big.on('open', r));
    big.send('x'.repeat(20_000));
    await new Promise((r) => big.on('close', r));
    const { port } = new URL(`http://${host}`);
    await new Promise<void>((done) => {
      const raw = tcp(Number(port), 'localhost', () =>
        raw.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'),
      );
      raw.on('data', () => raw.end()).on('close', () => done());
    });
    expect((await fetch(`http://${host}/health`)).status).toBe(200);
  });

  it('keeps the phone line open when the practice page is used up', async () => {
    const host = await start({ ...live, SIMULATOR: 'on', MAX_PRACTICE_PER_DAY: '1' });
    await phone(`ws://${host}/sim`).hear('Where');
    const xml = await webhook(host, { CallSid: 'CA1', From: '+1' });
    await (await relay(host, xml, 'CA1')).hear('Where do you want to go?');
  });

  it('lets the caller pause longer than the company', () => {
    const config = loadConfig({ PUBLIC_HOST: 'app.example' });
    expect(relayTwiml(config, 'caller', 't')).toContain('speechTimeout="4000"');
    expect(relayTwiml(config, 'callee', 't')).not.toContain('speechTimeout');
  });
});

describe('model reader', () => {
  const reply = (value: object) =>
    vi.fn(async () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] }));

  it('uses the model for meaning and skips it for a plain yes', async () => {
    const fetch = reply({ answer: 'none', cancel: false, facts: [{ slot: 'destination', value: 'the lake' }] });
    const reader = gemini({ apiKey: 'k', model: 'm', fetch: fetch as unknown as typeof globalThis.fetch });
    expect(await reader.caller('water... big water... go', undefined)).toEqual({ facts: { destination: 'the lake' } });
    expect(await reader.caller('yes', 'Yes or no?')).toEqual({ yesNo: 'yes', facts: {} });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not let the model say yes for the caller', async () => {
    const fetch = reply({ answer: 'yes', cancel: false, facts: [] });
    const reader = gemini({ apiKey: 'k', model: 'm', fetch: fetch as unknown as typeof globalThis.fetch });
    expect((await reader.caller('the big red thing', 'Yes or no?')).yesNo).toBeUndefined();
    expect((await reader.caller('yes well no I mean', 'Yes or no?')).yesNo).toBe('no');
    expect((await reader.caller('that would be fine', 'Yes or no?')).yesNo).toBe('yes');
  });

  it('falls back to rules when the model fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetch = vi.fn(async () => new Response('', { status: 429 }));
    const reader = gemini({ apiKey: 'k', model: 'm', fetch: fetch as unknown as typeof globalThis.fetch });
    expect((await reader.caller('hospital Tuesday please now', undefined)).facts).toEqual({
      destination: 'the hospital',
      date: 'Tuesday',
    });
  });
});
