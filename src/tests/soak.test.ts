import { Options } from 'k6/options';
import { baseThresholds } from '../config/thresholds.ts';
import { BASE_RATE, vuPool } from '../config/workload.ts';
import { login } from '../lib/client.ts';
import { ensureLocalTarget } from '../lib/guards.ts';
import { buildSummary } from '../lib/summary.ts';
import { pizzaFlow } from '../scenarios/pizza-flow.ts';

/**
 * SOAK TEST (teste de resistência)
 * Objetivo: carga normal sustentada por muito tempo, para achar problemas que só
 * aparecem com o tempo: vazamento de memória, conexões não devolvidas ao pool,
 * banco crescendo, logs enchendo disco. Em 5 minutos nada disso aparece.
 *
 * Executor `constant-arrival-rate`: taxa fixa do início ao fim. Qualquer piora de latência
 * ao longo do teste é culpa do sistema, não de variação da carga.
 * Os SLOs são os mesmos do load test: o critério é não degradar com o tempo.
 */
export const options: Options = {
  scenarios: {
    soak: {
      executor: 'constant-arrival-rate',
      rate: BASE_RATE,
      timeUnit: '1s',
      duration: __ENV.DURATION || '30m',
      ...vuPool(BASE_RATE),
    },
  },
  thresholds: {
    ...baseThresholds,
    dropped_iterations: ['count==0'],
  },
};

export function setup(): { token: string } {
  ensureLocalTarget();
  return { token: login() };
}

export default function ({ token }: { token: string }): void {
  pizzaFlow(token);
}

export const handleSummary = buildSummary('soak');
