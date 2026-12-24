import { z } from 'zod';
import type { WebSocket } from 'ws';
import type { Line, Session, Side } from './session.js';

/** The Conversation Relay messages this app reads. The simulator page speaks the same protocol. */
const incoming = z.discriminatedUnion('type', [
  z.object({ type: z.literal('setup'), callSid: z.string().optional(), customParameters: z.record(z.string(), z.string()).optional() }),
  z.object({ type: z.literal('prompt'), voicePrompt: z.string(), last: z.boolean().default(true) }),
  z.object({ type: z.literal('dtmf'), digit: z.string() }),
  z.object({ type: z.literal('interrupt') }),
  z.object({ type: z.literal('error'), description: z.string().optional() }),
]);
export type RelayMessage = z.infer<typeof incoming>;

export function readRelayMessage(data: string): RelayMessage | undefined {
  try {
    const parsed = incoming.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function relayLine(socket: WebSocket, goodbyeMs = 6000): Line {
  const send = (message: object) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  };
  return {
    say(text) {
      // Every sentence can be cut short: by the listener, or by a newer sentence from us.
      send({ type: 'text', token: text, last: true, interruptible: true, preemptible: true });
    },
    hangUp() {
      // Leave time for the last sentence to be heard.
      setTimeout(() => {
        send({ type: 'end' });
        socket.close();
      }, goodbyeMs);
    },
  };
}

/** Feed one connected socket into a session until it closes. */
export function connect(socket: WebSocket, session: Session, side: Side, line = relayLine(socket)): void {
  if (!session.attach(side, line)) return socket.close();
  socket.on('message', (data) => {
    const message = readRelayMessage(data.toString());
    if (message?.type === 'prompt') {
      if (message.last) session.heard(side, message.voicePrompt);
      else if (side === 'caller') session.hearing(message.voicePrompt);
    } else if (message?.type === 'dtmf' && side === 'caller') {
      session.key(message.digit);
    }
  });
  socket.on('close', () => session.left(side));
}
