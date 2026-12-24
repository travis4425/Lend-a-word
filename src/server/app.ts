import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { Duplex } from 'node:stream';
import express, { type NextFunction, type Request, type Response } from 'express';
import twilio from 'twilio';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Interpreter } from '../interpret/types.js';
import { PretendTaxi } from '../sim/taxi.js';
import type { Config } from './config.js';
import { connect, readRelayMessage } from './relay.js';
import { Session } from './session.js';

export interface AppOptions {
  config: Config;
  interpreter: Interpreter;
  taxiDelayMs?: number;
}

export function createApp({ config, interpreter, taxiDelayMs }: AppOptions): Server {
  const sessions = new Map<string, Session>();
  const ringing = new Map<string, () => void>();
  let today = '';
  /** Counted apart, so visitors to the practice page cannot use up the phone line's calls. */
  let callsToday = { phone: 0, practice: 0 };
  const callsFrom = new Map<string, number>();
  const live = { phone: 0, practice: 0 };

  /** One signed webhook lets in one socket, once and soon after. A copied socket signature is not enough. */
  interface Ticket {
    side: 'caller' | 'callee';
    callSid: string;
    session?: string;
    from?: string;
  }
  const tickets = new Map<string, Ticket>();
  function ticket(entry: Ticket): string {
    const id = randomUUID();
    tickets.set(id, entry);
    setTimeout(() => tickets.delete(id), 60_000).unref();
    return id;
  }

  function full(kind: 'phone' | 'practice'): boolean {
    const day = new Date().toISOString().slice(0, 10);
    if (day !== today) {
      today = day;
      callsToday = { phone: 0, practice: 0 };
      callsFrom.clear();
    }
    const perDay = kind === 'phone' ? config.MAX_CALLS_PER_DAY : config.MAX_PRACTICE_PER_DAY;
    return live[kind] >= config.MAX_CALLS_AT_ONCE || callsToday[kind] >= perDay;
  }

  const watchers = new Set<WebSocket>();
  function showWatchers(session: Session): void {
    watchers.forEach((ws) => show(ws, 'state', session));
  }

  function textSummary(to: string | undefined, session: Session): void {
    const { SMS_SUMMARY, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_NUMBER } = config;
    const { summary } = session.conversation;
    if (SMS_SUMMARY !== 'on' || !summary || !to?.startsWith('+')) return;
    if (session.outcome !== 'booked' && session.outcome !== 'unsure') return;
    if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_NUMBER) return;
    twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN)
      .messages.create({ to, from: TWILIO_NUMBER, body: summary })
      .catch(() => console.error('Could not send the summary message'));
  }

  function open(
    kind: 'phone' | 'practice',
    dial: (s: Session) => void,
    onChange?: (s: Session) => void,
    from?: string,
  ): Session | undefined {
    if (full(kind)) return undefined;
    callsToday[kind] += 1;
    live[kind] += 1;
    const session = new Session(randomUUID(), {
      interpreter,
      dial,
      msPerLetter: kind === 'phone' ? 45 : 0,
      onChange,
      onEnd: (s) => {
        clearTimeout(limit);
        textSummary(from, s);
        live[kind] -= 1;
        ringing.get(s.id)?.();
        ringing.delete(s.id);
        // Keep it briefly so the last sentences can still be sent.
        setTimeout(() => sessions.delete(s.id), 10_000).unref();
      },
    });
    const limit = setTimeout(() => session.timeUp(), config.MAX_CALL_SECONDS * 1000);
    limit.unref();
    sessions.set(session.id, session);
    return session;
  }

  const pretend = (session: Session) => void session.attach('callee', new PretendTaxi(session, taxiDelayMs));

  function dialTaxi(session: Session): void {
    const { TAXI_NUMBER, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_NUMBER, PUBLIC_HOST } = config;
    if (!TAXI_NUMBER || !TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_NUMBER || !PUBLIC_HOST) return pretend(session);
    const { calls } = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);
    calls
      .create({
        to: TAXI_NUMBER,
        from: TWILIO_NUMBER,
        timeLimit: config.MAX_CALL_SECONDS,
        url: `https://${PUBLIC_HOST}/twiml/callee?session=${session.id}`,
        statusCallback: `https://${PUBLIC_HOST}/twiml/callee-status?session=${session.id}`,
      })
      .then(({ sid }) => {
        // The caller may stop while the phone is still ringing. Then it must not ring on.
        const stopRinging = () => {
          if (session.hasJoined('callee')) return;
          calls(sid)
            .update({ status: 'completed' })
            .catch(() => console.error('Could not stop the call to the taxi number'));
        };
        if (session.outcome) stopRinging();
        else ringing.set(session.id, stopRinging);
      })
      .catch((error: unknown) => {
        console.error('Could not call the taxi number:', error instanceof Error ? error.message : 'unknown error');
        session.left('callee');
      });
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.PROXY_HOPS);
  app.get('/health', (_req, res) => void res.json({ ok: true, simulator: config.SIMULATOR }));

  function fromTwilio(req: Request, res: Response, next: NextFunction): void {
    const url = `https://${config.PUBLIC_HOST}${req.originalUrl}`;
    if (signed(config, req.header('x-twilio-signature'), url, req.body as Record<string, string>)) return next();
    res.sendStatus(403);
  }

  const twiml = express.Router();
  twiml.use(express.urlencoded({ extended: false }), fromTwilio);
  twiml.post('/incoming', (req, res) => {
    const { From: from = '', CallSid: callSid = '' } = req.body as Record<string, string>;
    const busy = full('phone');
    const calls = (callsFrom.get(from) ?? 0) + 1;
    // Refused here, before the part of the call that costs more has started.
    if (busy || calls > config.MAX_CALLS_PER_CALLER) {
      return void res.type('text/xml').send(`<Response><Say>${BUSY}</Say></Response>`);
    }
    callsFrom.set(from, calls);
    res.type('text/xml').send(relayTwiml(config, 'caller', ticket({ side: 'caller', callSid, from })));
  });
  twiml.post('/callee', (req, res) => {
    const id = String(req.query.session ?? '');
    if (!sessions.has(id)) return void res.sendStatus(404);
    res.type('text/xml').send(relayTwiml(config, 'callee', ticket({ side: 'callee', callSid: (req.body as Record<string, string>).CallSid ?? '', session: id })));
  });
  twiml.post('/callee-status', (req, res) => {
    sessions.get(String(req.query.session ?? ''))?.left('callee');
    res.sendStatus(204);
  });
  app.use('/twiml', twiml);

  app.post('/call-token', express.json({ limit: '1kb' }), (req, res) => {
    const { TWILIO_ACCOUNT_SID: account, TWILIO_API_KEY: key, TWILIO_API_SECRET: secret, TWILIO_APP_SID: appSid } = config;
    if (!account || !key || !secret || !appSid) return void res.sendStatus(404);
    const given = (req.body as { key?: unknown } | undefined)?.key;
    if (given !== undefined && !isStaff(config, given)) return void res.sendStatus(403);
    // One name per visitor, so the limit per caller also holds for browser calls. The address itself is not kept.
    const visitor = createHmac('sha256', secret).update(req.ip ?? '').digest('hex').slice(0, 16);
    const identity = given === undefined ? `visitor_${visitor}` : 'taxi';
    const { AccessToken } = twilio.jwt;
    // The taxi side waits for calls through a whole demo, a visitor makes one call.
    const ttl = given === undefined ? config.MAX_CALL_SECONDS + 300 : 4 * 60 * 60;
    const token = new AccessToken(account, key, secret, { identity, ttl });
    token.addGrant(
      new AccessToken.VoiceGrant(given === undefined ? { outgoingApplicationSid: appSid } : { incomingAllow: true }),
    );
    res.json({ token: token.toJwt() });
  });

  app.get('/voice-sdk.js', (_req, res) => {
    res.sendFile(fileURLToPath(new URL('../../node_modules/@twilio/voice-sdk/dist/twilio.min.js', import.meta.url)));
  });
  app.use(express.static(fileURLToPath(new URL('../../public', import.meta.url))));

  const server = createServer(app);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    const url = URL.parse(req.url ?? '/', 'http://localhost');
    const accept = (run: (ws: WebSocket) => void) =>
      sockets.handleUpgrade(req, socket, head, (ws) => {
        // Without a listener, one broken or oversized message would stop the whole server.
        ws.on('error', () => ws.terminate());
        run(ws);
      });
    const signature = req.headers['x-twilio-signature'];
    if (url?.pathname === '/relay' && signed(config, String(signature ?? ''), `wss://${config.PUBLIC_HOST}${req.url}`, {})) {
      accept(onRelay);
    } else if (url?.pathname === '/sim' && config.SIMULATOR === 'on') {
      accept((ws) => onSimulator(ws, url.searchParams));
    } else if (url?.pathname === '/live' && config.STAFF_KEY) {
      accept(onWatcher);
    } else {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    }
  });

  function onWatcher(ws: WebSocket): void {
    const tooSlow = setTimeout(() => ws.close(), 5000);
    ws.once('message', (data) => {
      clearTimeout(tooSlow);
      if (!isStaff(config, data.toString())) return ws.close();
      watchers.add(ws);
      ws.on('close', () => watchers.delete(ws));
      ws.send(JSON.stringify({ type: 'watching' }));
    });
  }

  function onRelay(ws: WebSocket): void {
    ws.once('message', (data) => {
      const setup = readRelayMessage(data.toString());
      if (setup?.type !== 'setup') return ws.close();
      const id = setup.customParameters?.ticket ?? '';
      const entry = tickets.get(id);
      tickets.delete(id);
      if (!entry || entry.callSid !== setup.callSid) return ws.close();
      const session = entry.side === 'callee' ? sessions.get(entry.session ?? '') : open('phone', dialTaxi, showWatchers, entry.from);
      if (!session) return busy(ws);
      connect(ws, session, entry.side);
    });
  }

  function onSimulator(ws: WebSocket, query: URLSearchParams): void {
    if (query.get('side') === 'callee') {
      const session = sessions.get(query.get('session') ?? '');
      if (!session || session.conversation.phase !== 'dialing') return ws.close();
      return connect(ws, session, 'callee');
    }
    const human = query.get('taxi') === 'human';
    const session = open('practice', human ? (s) => show(ws, 'dial', s) : pretend, (s) => show(ws, 'state', s));
    if (!session) return busy(ws);
    connect(ws, session, 'caller');
  }

  return server;
}

const BUSY = 'Sorry, all lines are busy. Please call again later.';

function busy(ws: WebSocket): void {
  ws.send(JSON.stringify({ type: 'text', token: BUSY, last: true }));
  setTimeout(() => {
    ws.send(JSON.stringify({ type: 'end' }));
    ws.close();
  }, 4000);
}

function show(ws: WebSocket, type: 'state' | 'dial', session: Session): void {
  if (ws.readyState !== ws.OPEN) return;
  ws.send(
    JSON.stringify({
      type,
      session: session.id,
      phase: session.conversation.phase,
      facts: session.conversation.facts.snapshot(),
      transcript: session.transcript,
      outcome: session.outcome ?? null,
      summary: session.conversation.summary ?? null,
    }),
  );
}

function isStaff(config: Config, given: unknown): boolean {
  if (!config.STAFF_KEY || typeof given !== 'string') return false;
  const digest = (s: string) => createHmac('sha256', 'staff').update(s).digest();
  return timingSafeEqual(digest(given), digest(config.STAFF_KEY));
}

function signed(config: Config, signature: string | undefined, url: string, body: Record<string, string>): boolean {
  if (!config.TWILIO_AUTH_TOKEN || !config.PUBLIC_HOST || !signature) return false;
  return twilio.validateRequest(config.TWILIO_AUTH_TOKEN, signature, url, body ?? {});
}

export function relayTwiml(config: Config, side: 'caller' | 'callee', ticket: string): string {
  const xml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
  // People with aphasia pause inside a sentence, so their line waits longer than the company's.
  // Their first words are sent early, so "no" does not wait for that pause to end.
  const patient = side === 'caller' ? ` speechTimeout="${config.CALLER_SILENCE_MS}" partialPrompts="true"` : '';
  return (
    '<?xml version="1.0" encoding="UTF-8"?><Response><Connect>' +
    `<ConversationRelay url="wss://${xml(config.PUBLIC_HOST ?? '')}/relay" language="en-US" interruptible="any" reportInputDuringAgentSpeech="any" ` +
    `dtmfDetection="true" ignoreBackchannel="true" hints="taxi, hospital, wheelchair, Tuesday, yes, no"${patient}>` +
    `<Parameter name="ticket" value="${xml(ticket)}"/></ConversationRelay></Connect></Response>`
  );
}
