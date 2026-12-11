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
];

const ZENOVA_PERSONAS: AgentPersona[] = [
  {
    name: 'qwen-4',
    displayName: 'Qwen 4',
    description: 'Qwen4 35B A3B FP8 on Zenova',
  },
  {
    name: 'qwen-image-2.1',
    displayName: 'Qwen Image 2.1',
    description: 'Qwen Image 2.1 Image generation on Zenova',
  },
];

export const LANDING_PERSONA_ORDER = ['lite', 'fast', 'pro'];

export function deploymentPersonas(profile: unknown): AgentPersona[] {
  if (profile && typeof profile === 'object' && 'zenovaEnabled' in profile && profile.zenovaEnabled === true) {
    return [...DEFAULT_PERSONAS, ...ZENOVA_PERSONAS];
  }
  return DEFAULT_PERSONAS;
}

export const normalizePersonaName = (name: string): string => {
  const normalized = String(name || '').trim().toLowerCase();
  const known = DEFAULT_PERSONAS.some((persona) => persona.name === normalized)
    || ZENOVA_PERSONAS.some((persona) => persona.name === normalized);
  return known ? normalized : DEFAULT_PERSONA_NAME;
};
