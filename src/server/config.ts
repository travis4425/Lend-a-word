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
  CALLER_SILENCE_MS: z.coerce.number().int().min(600).max(5000).default(4000),
  MAX_CALL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  MAX_CALLS_AT_ONCE: z.coerce.number().int().min(1).max(50).default(5),
  MAX_CALLS_PER_DAY: z.coerce.number().int().min(1).default(40),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}
