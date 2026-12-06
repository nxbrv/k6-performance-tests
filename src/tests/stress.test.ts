import { Options, Scenario } from 'k6/options';
import { businessThresholds, forScenario, Thresholds } from '../config/thresholds.ts';
import { rate, toSeconds, vuPool } from '../config/workload.ts';
import { login } from '../lib/client.ts';
import { ensureLocalTarget } from '../lib/guards.ts';
import { buildSummary } from '../lib/summary.ts';
import { pizzaFlow } from '../scenarios/pizza-flow.ts';

/**
 * STRESS TEST
 * Objetivo: levar o sistema ALÉM da carga normal, em degraus, para descobrir
 * onde ele começa a degradar e se degrada de forma controlada (lento, mas sem erro em massa).
 *
 * Cada degrau (1x, 2x, 3x e 4x a taxa base) é um SCENARIO próprio, encadeado com `startTime`.
 * Assim cada degrau tem seus próprios thresholds, filtrados pela tag `scenario`.
 *
 * Por que não um scenario só com vários stages? Porque thresholds são avaliados sobre o
 * acumulado do teste. No degrau de 4x já passaram dezenas de milhares de requisições
 * saudáveis, que diluem os erros: 6% de erro no degrau viram 1,7% no total, e nem o
 * critério nem o disjuntor percebem. Com um scenario por degrau, o resumo mostra
 * exatamente qual degrau quebrou.
 */
const STEP = __ENV.STEP_DURATION || '2m';
const RAMP = '30s'; // transição suave entre degraus, para não confundir stress com spike

/** Critérios de cada degrau: acima da carga normal, aceitamos latência maior, mas não erro em massa. */
const stepSlos: Thresholds = {
  http_req_duration: ['p(95)<2000'],
  checks: ['rate>0.95'],
  http_req_failed: [
    'rate<0.05',
    // Disjuntor: com mais de 10% de erro NO DEGRAU, o sistema já quebrou e continuar só gera
    // ruído (e custo). abortOnFail encerra o teste na hora. delayAbortEval é contado a partir
    // do início do teste, então só protege o primeiro degrau contra a pouca amostra inicial.
    { threshold: 'rate<0.10', abortOnFail: true, delayAbortEval: '30s' },
  ],
};

const scenarios: Record<string, Scenario> = {};
let thresholds: Thresholds = { ...businessThresholds };
let startSeconds = 0;
let previousRate = 1;

for (const multiplier of [1, 2, 3, 4]) {
  const name = `degrau_${multiplier}x`;
  const target = rate(multiplier);
  scenarios[name] = {
    executor: 'ramping-arrival-rate',
    startTime: `${startSeconds}s`,
    startRate: previousRate,
    timeUnit: '1s',
    ...vuPool(target),
    stages: [
      { target, duration: RAMP },
      { target, duration: STEP },
    ],
  };
  thresholds = { ...thresholds, ...forScenario(name, stepSlos) };
  startSeconds += toSeconds(RAMP) + toSeconds(STEP);
  previousRate = target;
}

export const options: Options = { scenarios, thresholds };

export function setup(): { token: string } {
  ensureLocalTarget();
  return { token: login() };
}

export default function ({ token }: { token: string }): void {
  pizzaFlow(token);
}

export const handleSummary = buildSummary('stress');
