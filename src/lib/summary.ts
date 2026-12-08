// @ts-ignore: módulo remoto da jslib oficial do k6 (sem tipos)
import { jUnit, textSummary } from 'https://jslib.k6.io/k6-summary/0.1.0/index.js';
import { BASE_RATE } from '../config/workload.ts';

const REPORTS_DIR = __ENV.REPORTS_DIR || 'reports';

type SummaryData = {
  metrics: Record<
    string,
    { values: Record<string, number>; thresholds?: Record<string, { ok: boolean }> }
  >;
};

/** Tabela Markdown com os thresholds, usada no resumo do GitHub Actions. */
function markdownSummary(testName: string, data: SummaryData): string {
  const rows: string[] = [];
  let allOk = true;
  for (const [metric, m] of Object.entries(data.metrics)) {
    for (const [expr, t] of Object.entries(m.thresholds ?? {})) {
      allOk &&= t.ok;
      rows.push(`| \`${metric}\` | \`${expr}\` | ${t.ok ? '✅' : '❌'} |`);
    }
  }
  const d = data.metrics.http_req_duration?.values ?? {};
  const fmt = (v?: number) => (v === undefined ? '-' : `${v.toFixed(1)} ms`);
  const failed = data.metrics.http_req_failed?.values?.rate ?? 0;
  const reqs = data.metrics.http_reqs?.values ?? {};

  return [
    `## ${allOk ? '✅' : '❌'} k6 — ${testName}`,
    '',
    '| Requisições | RPS | Erros | p(90) | p(95) | Máx |',
    '|---|---|---|---|---|---|',
    `| ${reqs.count ?? 0} | ${(reqs.rate ?? 0).toFixed(2)} | ${(failed * 100).toFixed(2)}% | ${fmt(d['p(90)'])} | ${fmt(d['p(95)'])} | ${fmt(d.max)} |`,
    '',
    '| Métrica | Threshold | Resultado |',
    '|---|---|---|',
    ...rows,
    '',
  ].join('\n');
}

/**
 * Gera os relatórios ao fim da execução: resumo no terminal,
 * JUnit XML (para o CI), JSON bruto e Markdown (resumo do GitHub Actions).
 */
export function buildSummary(testName: string) {
  return (data: SummaryData) => ({
    stdout: textSummary(data, { indent: ' ', enableColors: true }),
    [`${REPORTS_DIR}/${testName}-junit.xml`]: jUnit(data, { name: `k6 ${testName}` }),
    // `meta` identifica a execução no histórico do GitHub Pages (scripts/pages/build-site.mjs):
    // sem a taxa base, um p95 de RATE=20 seria comparado com um de RATE=30 como se fossem iguais.
    [`${REPORTS_DIR}/${testName}-summary.json`]: JSON.stringify(
      { meta: { test: testName, baseRate: BASE_RATE }, ...data },
      null,
      2,
    ),
    [`${REPORTS_DIR}/${testName}-summary.md`]: markdownSummary(testName, data),
  });
}
