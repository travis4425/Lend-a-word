import type { CalleeIntent, CallerIntent } from '../core/types.js';

export interface Interpreter {
  caller(text: string, question: string | undefined): Promise<CallerIntent>;
  callee(text: string): Promise<CalleeIntent>;
}
