import { Options } from 'k6/options';
import { baseThresholds } from '../config/thresholds.ts';
import { rate, vuPool } from '../config/workload.ts';
import { login } from '../lib/client.ts';
import { buildSummary } from '../lib/summary.ts';
import { pizzaFlow } from '../scenarios/pizza-flow.ts';

/**
 * STRESS TEST
 * Objetivo: levar o sistema ALÉM da carga normal, em degraus, para descobrir
 * onde ele começa a degradar e se degrada de forma controlada (lento, mas sem erro em massa).
 *
 * Degraus de 1x, 2x, 3x e 4x a taxa base. Cada degrau é sustentado para a latência
 * estabilizar: olhando o dashboard, dá para apontar em qual degrau o p(95) "quebrou".
 */
const STEP = __ENV.STEP_DURATION || '2m';
const PEAK = rate(4);

export const options: Options = {
  scenarios: {
    stress: {
      executor: 'ramping-arrival-rate',
      startRate: 1,
      timeUnit: '1s',
      ...vuPool(PEAK),
      stages: [
        { target: rate(1), duration: '1m' },
        { target: rate(1), duration: STEP },
        { target: rate(2), duration: '30s' },
        { target: rate(2), duration: STEP },
        { target: rate(3), duration: '30s' },
        { target: rate(3), duration: STEP },
        { target: PEAK, duration: '30s' },
        { target: PEAK, duration: STEP },
        { target: 0, duration: '1m' }, // recuperação
      ],
    },
  },
  thresholds: {
    ...baseThresholds,
    // Acima da carga normal, aceitamos latência maior; o critério passa a ser "degradar com controle".
    http_req_duration: ['p(95)<2000', 'p(99)<4000'],
    'http_req_duration{name:POST /api/pizza}': ['p(95)<2500'],
    pizza_recommendation_duration: ['p(95)<2500'],
    checks: ['rate>0.95'],
    http_req_failed: [
      'rate<0.05',
      // Disjuntor: se mais de 10% das requisições falharem, o sistema já quebrou e
      // continuar só gera ruído (e custo). abortOnFail encerra o teste na hora;
      // delayAbortEval ignora os primeiros 30s, quando há pouca amostra e um erro pesa muito.
      { threshold: 'rate<0.10', abortOnFail: true, delayAbortEval: '30s' },
    ],
  },
};

export function setup(): { token: string } {
  return { token: login() };
}

export default function ({ token }: { token: string }): void {
  pizzaFlow(token);
}

export const handleSummary = buildSummary('stress');
