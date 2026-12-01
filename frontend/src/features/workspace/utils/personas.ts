import type { AgentPersona } from '@helpudoc/contracts/types';

export const DEFAULT_PERSONA_NAME = 'fast';

export const DEFAULT_PERSONAS: AgentPersona[] = [
  {
    name: 'fast',
    displayName: 'Fast',
    description: 'Gemini 3.5 Flash',
  },
  {
    name: 'lite',
    displayName: 'Lite',
    description: 'Gemini Flash Lite (latest)',
  },
  {
    name: 'pro',
    displayName: 'Pro',
    description: 'Gemini 3 Pro (Preview)',
  },
  {
    name: 'qwen-3.8',
    displayName: 'Qwen 3.8',
    description: 'Qwen3.8 27B on Zenova',
  },
];

export const LANDING_PERSONA_ORDER = ['lite', 'fast', 'pro', 'qwen-3.8', 'qwen-image'];

// Persona ids the agent resolves to a mode of the same name.
const KNOWN_PERSONA_NAMES = new Set(['fast', 'lite', 'pro', 'qwen-3.8', 'qwen-image']);

export const normalizePersonaName = (name: string): string => {
  const normalized = String(name || '').trim().toLowerCase();
  return KNOWN_PERSONA_NAMES.has(normalized) ? normalized : DEFAULT_PERSONA_NAME;
};
