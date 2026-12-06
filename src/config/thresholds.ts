/**
 * Critérios de aceite de performance (SLOs).
 * Se qualquer threshold falhar, o k6 sai com código != 0 e o pipeline quebra.
 */
export const baseThresholds = {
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
  // Regra de negócio vale em qualquer volume: nenhuma pizza vegetariana com carne
  vegetarian_violations: ['count==0'],
};
