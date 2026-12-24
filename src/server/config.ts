import 'dotenv/config';
import { z } from 'zod';

const optional = z
  .string()
  .optional()
  .transform((v) => (v?.trim() ? v.trim() : undefined));

const schema = z.object({
  PORT: z.coerce.number().int().default(3000),
  PUBLIC_HOST: optional,
  SIMULATOR: z.enum(['on', 'off']).default('off'),
  GEMINI_API_KEY: optional,
  GEMINI_MODEL: optional,
  TWILIO_ACCOUNT_SID: optional,
  TWILIO_AUTH_TOKEN: optional,
  TWILIO_NUMBER: optional,
  /** The only number this app may ever call. Leave empty to use the pretend taxi company. */
  TAXI_NUMBER: optional,
  /** For calls from a web page: an API key and a TwiML app whose voice URL is /twiml/incoming. */
  TWILIO_API_KEY: optional,
  TWILIO_API_SECRET: optional,
  TWILIO_APP_SID: optional,
  /** Lets you answer as the taxi company in a browser (TAXI_NUMBER=client:taxi) and watch calls live. */
  STAFF_KEY: optional.refine((v) => !v || v.length >= 16, 'Use at least 16 characters'),
  /** Text the caller what was booked. Costs money for each message. */
  SMS_SUMMARY: z.enum(['on', 'off']).default('off'),
  CALLER_SILENCE_MS: z.coerce.number().int().min(600).max(5000).default(4000),
  MAX_CALL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  MAX_CALLS_AT_ONCE: z.coerce.number().int().min(1).max(50).default(5),
  MAX_CALLS_PER_DAY: z.coerce.number().int().min(1).default(15),
  /** Proxies in front of the server. Too low a number makes all visitors look like one caller. */
  PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  /** Practice calls are free, so they get a limit of their own. */
  MAX_PRACTICE_AT_ONCE: z.coerce.number().int().min(1).max(200).default(20),
  MAX_PRACTICE_PER_DAY: z.coerce.number().int().min(1).default(500),
  MAX_CALLS_PER_CALLER: z.coerce.number().int().min(1).default(10),
}).superRefine((c, ctx) => {
  if (!c.TAXI_NUMBER) return;
  // Half a setup must not quietly fall back to a pretend booking.
  for (const key of ['PUBLIC_HOST', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_NUMBER'] as const) {
    if (!c[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Needed when TAXI_NUMBER is set' });
  }
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Render tells the app its own address.
  return schema.parse({ ...env, PUBLIC_HOST: env.PUBLIC_HOST || env.RENDER_EXTERNAL_HOSTNAME });
}
