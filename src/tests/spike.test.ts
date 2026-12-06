import { Options } from 'k6/options';
import { businessThresholds, forScenario, slos } from '../config/thresholds.ts';
import { BASE_RATE, rate, stagesDuration, vuPool } from '../config/workload.ts';
import { login } from '../lib/client.ts';
import { ensureLocalTarget } from '../lib/guards.ts';
import { buildSummary } from '../lib/summary.ts';
import { pizzaFlow } from '../scenarios/pizza-flow.ts';

/**
 * SPIKE TEST
 * Objetivo: simular um pico súbito (promoção, push de marketing) de 3x a carga base em 10s
 * e responder duas perguntas:
 *   1. O sistema sobrevive ao pico sem erro em massa?
 *   2. Depois que o pico passa, ele VOLTA ao normal, ou fica degradado?
 *
 * Por isso são dois scenarios em sequência. As métricas do k6 recebem a tag `scenario`
 * automaticamente, o que permite thresholds separados para o pico e para a recuperação.
 */
// 3x = 60 it/s: logo abaixo do limite medido (~75 it/s). Com 4x o pico estoura a capacidade
// (6,5% de erros), mas o sistema se recupera assim que ele passa: ver README.
const PEAK = rate(3);

const spikeStages = [
  { target: BASE_RATE, duration: '30s' }, // carga normal
  { target: PEAK, duration: '10s' }, // pico súbito
  { target: PEAK, duration: '1m' }, // sustenta o pico
  { target: BASE_RATE, duration: '10s' }, // pico acaba
];

export const options: Options = {
  scenarios: {
    pico: {
      executor: 'ramping-arrival-rate',
      startRate: BASE_RATE,
      timeUnit: '1s',
      ...vuPool(PEAK),
      stages: spikeStages,
    },
    recuperacao: {
      executor: 'constant-arrival-rate',
      // Calculado a partir dos stages: se o pico mudar, a recuperação continua logo depois dele
      startTime: `${stagesDuration(spikeStages)}s`,
      rate: BASE_RATE,
      timeUnit: '1s',
      duration: '1m',
      ...vuPool(BASE_RATE),
    },
  },
  thresholds: {
    ...businessThresholds,
    // Pico: latência pode subir, mas erro tem limite. Filtrado por scenario para que a
    // carga normal antes e depois não dilua o pico.
    ...forScenario('pico', {
      http_req_duration: ['p(95)<3000'],
      'http_req_duration{name:POST /api/pizza}': ['p(95)<3500'],
      pizza_recommendation_duration: ['p(95)<3500'],
      http_req_failed: ['rate<0.05'],
      checks: ['rate>0.95'],
    }),
    // Recuperação: de volta à carga normal, TODOS os SLOs normais têm que valer de novo,
    // e o gerador tem que conseguir entregar a carga (sem iteração descartada)
    ...forScenario('recuperacao', { ...slos, dropped_iterations: ['count==0'] }),
  },
};

export function setup(): { token: string } {
  ensureLocalTarget();
  return { token: login() };
}

export default function ({ token }: { token: string }): void {
  pizzaFlow(token);
}

export const handleSummary = buildSummary('spike');
