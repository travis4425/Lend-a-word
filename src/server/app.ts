import { randomUUID } from 'node:crypto';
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
  const live = { phone: 0, practice: 0 };

  function open(kind: 'phone' | 'practice', dial: (s: Session) => void, onChange?: (s: Session) => void): Session | undefined {
    const day = new Date().toISOString().slice(0, 10);
    if (day !== today) {
      today = day;
      callsToday = { phone: 0, practice: 0 };
    }
    if (live[kind] >= config.MAX_CALLS_AT_ONCE || callsToday[kind] >= config.MAX_CALLS_PER_DAY) return undefined;
    callsToday[kind] += 1;
    live[kind] += 1;
    const session = new Session(randomUUID(), {
      interpreter,
      dial,
      onChange,
      onEnd: (s) => {
        clearTimeout(limit);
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
  app.set('trust proxy', 1);
  app.get('/health', (_req, res) => void res.json({ ok: true, simulator: config.SIMULATOR }));

  function fromTwilio(req: Request, res: Response, next: NextFunction): void {
    const url = `https://${config.PUBLIC_HOST}${req.originalUrl}`;
    if (signed(config, req.header('x-twilio-signature'), url, req.body as Record<string, string>)) return next();
    res.sendStatus(403);
  }

  const twiml = express.Router();
  twiml.use(express.urlencoded({ extended: false }), fromTwilio);
  twiml.post('/incoming', (_req, res) => void res.type('text/xml').send(relayTwiml(config, { side: 'caller' })));
  twiml.post('/callee', (req, res) => {
    const id = String(req.query.session ?? '');
    if (!sessions.has(id)) return void res.sendStatus(404);
    res.type('text/xml').send(relayTwiml(config, { side: 'callee', session: id }));
  });
  twiml.post('/callee-status', (req, res) => {
    sessions.get(String(req.query.session ?? ''))?.left('callee');
    res.sendStatus(204);
  });
  app.use('/twiml', twiml);

  if (config.SIMULATOR === 'on') {
    app.use(express.static(fileURLToPath(new URL('../../public', import.meta.url))));
  }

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
    } else {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    }
  });

  function onRelay(ws: WebSocket): void {
    ws.once('message', (data) => {
      const setup = readRelayMessage(data.toString());
      if (setup?.type !== 'setup') return ws.close();
      const { side, session: id } = setup.customParameters ?? {};
      const session = side === 'callee' ? sessions.get(id ?? '') : open('phone', dialTaxi);
      if (!session) return busy(ws);
      connect(ws, session, side === 'callee' ? 'callee' : 'caller');
    });
  }

  function onSimulator(ws: WebSocket, query: URLSearchParams): void {
    if (query.get('side') === 'callee') {
      const session = sessions.get(query.get('session') ?? '');
      if (!session || session.conversation.phase !== 'dialing') return ws.close();
      return connect(ws, session, 'callee');
    }
    const show = (type: string, session: Session) => {
      if (ws.readyState !== ws.OPEN) return;
      ws.send(
        JSON.stringify({
          type,
          session: session.id,
          phase: session.conversation.phase,
          facts: session.conversation.facts.snapshot(),
          transcript: session.transcript,
          outcome: session.outcome ?? null,
        }),
      );
    };
    const human = query.get('taxi') === 'human';
    const session = open('practice', human ? (s) => show('dial', s) : pretend, (s) => show('state', s));
    if (!session) return busy(ws);
    connect(ws, session, 'caller');
  }

  return server;
}

function busy(ws: WebSocket): void {
  ws.send(JSON.stringify({ type: 'text', token: 'Sorry, all lines are busy. Please call again later.', last: true }));
  setTimeout(() => {
    ws.send(JSON.stringify({ type: 'end' }));
    ws.close();
  }, 4000);
}

function signed(config: Config, signature: string | undefined, url: string, body: Record<string, string>): boolean {
  if (!config.TWILIO_AUTH_TOKEN || !config.PUBLIC_HOST || !signature) return false;
  return twilio.validateRequest(config.TWILIO_AUTH_TOKEN, signature, url, body ?? {});
}

export function relayTwiml(config: Config, parameters: Record<string, string>): string {
  const xml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const list = Object.entries(parameters)
    .map(([name, value]) => `<Parameter name="${xml(name)}" value="${xml(value)}"/>`)
    .join('');
  // People with aphasia pause inside a sentence, so their line waits longer than the company's.
  const silence = parameters.side === 'caller' ? ` speechTimeout="${config.CALLER_SILENCE_MS}"` : '';
  return (
    '<?xml version="1.0" encoding="UTF-8"?><Response><Connect>' +
    `<ConversationRelay url="wss://${xml(config.PUBLIC_HOST ?? '')}/relay" language="en-US" interruptible="any" ` +
    `dtmfDetection="true" ignoreBackchannel="true" hints="taxi, hospital, wheelchair, Tuesday, yes, no"${silence}>` +
    `${list}</ConversationRelay></Connect></Response>`
  );
}
