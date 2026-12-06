import { Options } from 'k6/options';
import { baseThresholds } from '../config/thresholds.ts';
import { BASE_RATE, vuPool } from '../config/workload.ts';
import { login } from '../lib/client.ts';
import { ensureLocalTarget } from '../lib/guards.ts';
import { buildSummary } from '../lib/summary.ts';
import { pizzaFlow } from '../scenarios/pizza-flow.ts';

/**
 * LOAD TEST
 * Objetivo: confirmar que o sistema cumpre os SLOs sob a carga NORMAL esperada.
 * Mesmos critérios de aceite do smoke: se a carga do dia a dia já viola o SLO, é regressão.
 *
 * Executor `ramping-arrival-rate`: sobe gradualmente até a taxa base, sustenta e desce.
 * A rampa evita um "pico artificial" no início (cache frio, pool de conexões vazio).
 */
export const options: Options = {
  scenarios: {
    load: {
      executor: 'ramping-arrival-rate',
      startRate: 1,
      timeUnit: '1s',
      ...vuPool(BASE_RATE),
      stages: [
        { target: BASE_RATE, duration: '1m' }, // aquecimento
        // PLATEAU_DURATION, e não DURATION: aqui é só o platô; no smoke e no soak, DURATION é o total
        { target: BASE_RATE, duration: __ENV.PLATEAU_DURATION || '5m' }, // platô: é aqui que se mede
        { target: 0, duration: '30s' }, // desaceleração
      ],
    },
  },
  thresholds: {
    ...baseThresholds,
    // Iteração descartada = o k6 não conseguiu entregar a carga planejada (faltou VU).
    // Num load test isso invalida o resultado: estaríamos medindo menos carga do que prometemos.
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

export const handleSummary = buildSummary('load');
