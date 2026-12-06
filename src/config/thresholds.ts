import { Threshold } from 'k6/options';

export type Thresholds = Record<string, Threshold[]>;

/**
 * Critérios de aceite de performance (SLOs) da carga normal.
 * Se qualquer threshold falhar, o k6 sai com código != 0 e o pipeline quebra.
 */
export const slos: Thresholds = {
  // Menos de 1% de requisições com erro
  http_req_failed: ['rate<0.01'],
  // 95% das requisições abaixo de 800ms, 99% abaixo de 1.5s
  http_req_duration: ['p(95)<800', 'p(99)<1500'],
  // Pelo menos 99% dos checks funcionais passando
  checks: ['rate>0.99'],
  // SLO específico do endpoint principal do negócio
  'http_req_duration{name:POST /api/pizza}': ['p(95)<1000'],
  // Métrica customizada (ver src/lib/metrics.ts)
  pizza_recommendation_duration: ['p(95)<1000'],
};

/** Regras de negócio: valem em qualquer volume, inclusive sob stress. */
export const businessThresholds: Thresholds = {
  // Nenhuma pizza vegetariana com carne
  vegetarian_violations: ['count==0'],
};

export const baseThresholds: Thresholds = { ...slos, ...businessThresholds };

/**
 * Restringe thresholds a um scenario, usando a tag `scenario` que o k6 põe em toda métrica.
 *   http_req_duration                  → http_req_duration{scenario:pico}
 *   http_req_duration{name:POST /x}    → http_req_duration{name:POST /x,scenario:pico}
 *
 * Por que isso importa: um threshold sem filtro é avaliado sobre o teste INTEIRO, acumulado.
 * Num teste com fases de carga diferentes, as fases tranquilas diluem a fase pesada,
 * e o critério deixa de dizer alguma coisa sobre ela.
 */
export function forScenario(scenario: string, thresholds: Thresholds): Thresholds {
  const scoped: Thresholds = {};
  for (const [metric, rules] of Object.entries(thresholds)) {
    const key = metric.endsWith('}')
      ? `${metric.slice(0, -1)},scenario:${scenario}}`
      : `${metric}{scenario:${scenario}}`;
    scoped[key] = rules;
  }
  return scoped;
}
