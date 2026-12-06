import { Options } from 'k6/options';
import { baseThresholds } from '../config/thresholds.ts';
import { BASE_RATE, rate, vuPool } from '../config/workload.ts';
import { login } from '../lib/client.ts';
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

export const options: Options = {
  scenarios: {
    pico: {
      executor: 'ramping-arrival-rate',
      startRate: BASE_RATE,
      timeUnit: '1s',
      ...vuPool(PEAK),
      stages: [
        { target: BASE_RATE, duration: '30s' }, // carga normal
        { target: PEAK, duration: '10s' }, // pico súbito
        { target: PEAK, duration: '1m' }, // sustenta o pico
        { target: BASE_RATE, duration: '10s' }, // pico acaba
      ], // total: 1m50s
    },
    recuperacao: {
      executor: 'constant-arrival-rate',
      startTime: '1m50s', // começa quando o pico termina
      rate: BASE_RATE,
      timeUnit: '1s',
      duration: '1m',
      ...vuPool(BASE_RATE),
    },
  },
  thresholds: {
    ...baseThresholds,
    // Visão geral (pico incluído): latência pode subir, mas erro tem limite
    http_req_duration: ['p(95)<3000'],
    'http_req_duration{name:POST /api/pizza}': ['p(95)<3500'],
    pizza_recommendation_duration: ['p(95)<3500'],
    http_req_failed: ['rate<0.05'],
    checks: ['rate>0.95'],
    // Recuperação: de volta à carga normal, o SLO normal tem que valer de novo
    'http_req_duration{scenario:recuperacao}': ['p(95)<800'],
    'http_req_failed{scenario:recuperacao}': ['rate<0.01'],
  },
};

export function setup(): { token: string } {
  return { token: login() };
}

export default function ({ token }: { token: string }): void {
  pizzaFlow(token);
}

export const handleSummary = buildSummary('spike');
