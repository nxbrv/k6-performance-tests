import { Options } from 'k6/options';
import { baseThresholds } from '../config/thresholds.ts';
import { login } from '../lib/client.ts';
import { buildSummary } from '../lib/summary.ts';
import { pizzaFlow } from '../scenarios/pizza-flow.ts';

/**
 * SMOKE TEST
 * Objetivo: validar que o sistema funciona sob carga mínima e que o script está correto.
 * Roda em todo Pull Request — rápido e barato, barra regressões antes do merge.
 */
export const options: Options = {
  scenarios: {
    smoke: {
      executor: 'constant-vus',
      vus: 2,
      duration: __ENV.DURATION || '30s',
    },
  },
  thresholds: {
    ...baseThresholds,
    // No smoke, nenhuma violação de regra de negócio é aceitável
    vegetarian_violations: ['count==0'],
  },
};

/** Executa uma vez antes dos VUs: autentica e compartilha o token. */
export function setup(): { token: string } {
  return { token: login() };
}

export default function ({ token }: { token: string }): void {
  pizzaFlow(token);
}

export const handleSummary = buildSummary('smoke');
