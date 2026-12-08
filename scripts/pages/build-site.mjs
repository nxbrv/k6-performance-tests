#!/usr/bin/env node
/**
 * Gera o site do GitHub Pages com o histórico das execuções do CI.
 *
 *   node scripts/pages/build-site.mjs --site <checkout da gh-pages> [--reports <pasta com artifacts>]
 *
 * 1. Para cada `<teste>-summary.json` encontrado em --reports (busca recursiva), grava:
 *      data/runs/<id>.json        → resumo compacto da execução (o histórico)
 *      runs/<id>/dashboard.html   → relatório HTML do k6, se existir
 *      runs/<id>/summary.json     → resumo bruto do k6
 * 2. Apaga os dashboards antigos (mantém os KEEP_DASHBOARDS mais recentes por teste).
 *    Os dados em data/runs/ ficam para sempre: são poucos KB e alimentam os gráficos.
 * 3. Reconstrói o index.html a partir de TODOS os arquivos em data/runs/.
 *
 * Um arquivo por execução, e o HTML sempre regenerado: duas execuções publicando ao mesmo
 * tempo nunca editam o mesmo arquivo de dados, então o rebase no push não tem conflito.
 *
 * Contexto da execução vem do ambiente (o workflow preenche; localmente tudo é opcional):
 *   RUN_ID, RUN_URL, RUN_DATE (ISO), RUN_EVENT, RUN_SHA, RUN_RATE (taxa, se o summary não tiver)
 *
 * Sem dependências: só Node (>= 20). Os gráficos são SVG gerados aqui, sem biblioteca no navegador.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const KEEP_DASHBOARDS = 30;
const TEST_ORDER = ['load', 'spike', 'stress', 'soak'];
const TEST_INFO = {
  load: 'Carga normal esperada (taxa base) por ~7 min. Critério: SLOs base.',
  spike: 'Pico súbito de 3x a taxa base e recuperação. O pico tem critério relaxado; a recuperação volta aos SLOs base.',
  stress: 'Degraus de 1x a 4x a taxa base. Exploratório: threshold falhando no degrau mais alto é o limite encontrado, não regressão.',
  soak: 'Taxa base constante por 30 min, para achar degradação com o tempo (vazamento, filas, conexões).',
};
const REPO_URL = 'https://github.com/nxbrv/k6-performance-tests';

// ---------------------------------------------------------------- argumentos
const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => {
    if (arg.startsWith('--')) pairs.push([arg.slice(2), all[i + 1]]);
    return pairs;
  }, []),
);
if (!args.site) {
  console.error('Uso: node scripts/pages/build-site.mjs --site <dir> [--reports <dir>]');
  process.exit(2);
}
const SITE = args.site;
const env = process.env;

// ---------------------------------------------------------------- 1. importar execuções novas
function findFiles(dir, suffix) {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return findFiles(path, suffix);
    return name.endsWith(suffix) ? [path] : [];
  });
}

/** Extrai o número de um threshold de latência, ex.: 'p(95)<800' → 800. */
function p95Limit(thresholds) {
  for (const expr of Object.keys(thresholds ?? {})) {
    const match = expr.match(/^p\(95\)\s*<\s*([\d.]+)$/);
    if (match) return Number(match[1]);
  }
  return null;
}

/** Resumo compacto de uma execução: só o que o site mostra. */
function summarize(raw, fallbackTest) {
  const metrics = raw.metrics ?? {};
  const value = (name, stat) => metrics[name]?.values?.[stat] ?? null;

  const failed = [];
  let total = 0;
  for (const [name, metric] of Object.entries(metrics)) {
    for (const [expr, result] of Object.entries(metric.thresholds ?? {})) {
      total += 1;
      if (!result.ok) failed.push(`${name}: ${expr}`);
    }
  }

  // Thresholds por scenario (stress, spike) ficam em submétricas `métrica{scenario:x}`
  const scenarios = {};
  for (const name of Object.keys(metrics).sort()) {
    const match = name.match(/^http_req_duration\{scenario:([^}]+)\}$/);
    if (!match) continue;
    const scenario = match[1];
    scenarios[scenario] = {
      p95: value(name, 'p(95)'),
      p95Limit: p95Limit(metrics[name].thresholds),
      errorRate: value(`http_req_failed{scenario:${scenario}}`, 'rate'),
      ok: failed.every((f) => !f.includes(`{scenario:${scenario}}`)),
    };
  }

  return {
    test: raw.meta?.test ?? fallbackTest,
    baseRate: raw.meta?.baseRate ?? (env.RUN_RATE ? Number(env.RUN_RATE) : null),
    durationS: Math.round((raw.state?.testRunDurationMs ?? 0) / 1000),
    status: failed.length === 0 ? 'pass' : 'fail',
    thresholds: { total, failed },
    global: {
      requests: value('http_reqs', 'count'),
      rps: value('http_reqs', 'rate'),
      p95: value('http_req_duration', 'p(95)'),
      p95Limit: p95Limit(metrics.http_req_duration?.thresholds),
      avg: value('http_req_duration', 'avg'),
      max: value('http_req_duration', 'max'),
      errorRate: value('http_req_failed', 'rate'),
      checksRate: value('checks', 'rate'),
      dropped: value('dropped_iterations', 'count') ?? 0,
    },
    scenarios,
  };
}

mkdirSync(join(SITE, 'data/runs'), { recursive: true });
const date = env.RUN_DATE ? new Date(env.RUN_DATE) : new Date();
for (const file of findFiles(args.reports, '-summary.json')) {
  const test = basename(file).replace(/-summary\.json$/, '');
  if (!TEST_ORDER.includes(test)) continue; // smoke não entra no histórico
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const stamp = date.toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const id = `${stamp}-${test}-${env.RUN_ID ?? 'local'}`;

  const runDir = join(SITE, 'runs', id);
  mkdirSync(runDir, { recursive: true });
  copyFileSync(file, join(runDir, 'summary.json'));
  const dashboard = join(dirname(file), `${test}-dashboard.html`);
  const hasDashboard = existsSync(dashboard);
  if (hasDashboard) copyFileSync(dashboard, join(runDir, 'dashboard.html'));

  const entry = {
    id,
    date: date.toISOString(),
    runId: env.RUN_ID ?? null,
    runUrl: env.RUN_URL ?? null,
    event: env.RUN_EVENT ?? 'local',
    sha: env.RUN_SHA ?? null,
    dashboard: hasDashboard ? `runs/${id}/dashboard.html` : null,
    ...summarize(raw, test),
  };
  writeFileSync(join(SITE, 'data/runs', `${id}.json`), `${JSON.stringify(entry, null, 2)}\n`);
  console.log(`Importado: ${id} (${entry.status})`);
}

// ---------------------------------------------------------------- 2. carregar histórico e podar
const runs = readdirSync(join(SITE, 'data/runs'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(SITE, 'data/runs', f), 'utf8')))
  .sort((a, b) => a.date.localeCompare(b.date));

for (const test of TEST_ORDER) {
  const withDashboard = runs.filter((r) => r.test === test && r.dashboard);
  for (const run of withDashboard.slice(0, Math.max(0, withDashboard.length - KEEP_DASHBOARDS))) {
    rmSync(join(SITE, 'runs', run.id), { recursive: true, force: true });
    run.dashboard = null;
    writeFileSync(join(SITE, 'data/runs', `${run.id}.json`), `${JSON.stringify(run, null, 2)}\n`);
  }
}

// ---------------------------------------------------------------- 3. gerar o HTML
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ms = (v) => (v == null ? '–' : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v.toFixed(0)} ms`);
const pct = (v) => (v == null ? '–' : `${(v * 100).toFixed(2)}%`);
const int = (v) => (v == null ? '–' : Math.round(v).toLocaleString('pt-BR'));
const day = (iso) =>
  new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const COLORS = ['#2a78d6', '#e8710a', '#1e9e5a', '#c43d7a', '#7b5ad6'];

/**
 * Série de cada linha do gráfico: um ponto por execução.
 * Testes com thresholds por scenario (stress, spike) têm uma linha por scenario;
 * load e soak têm uma linha só, com os números globais.
 */
function seriesOf(testRuns, pick) {
  const names = [...new Set(testRuns.flatMap((r) => Object.keys(r.scenarios ?? {})))].sort();
  if (names.length === 0) return [{ name: 'geral', points: testRuns.map((r) => ({ run: r, v: pick(r.global) })) }];
  return names.map((name) => ({
    name,
    points: testRuns.map((r) => ({ run: r, v: r.scenarios?.[name] ? pick(r.scenarios[name]) : null })),
  }));
}

/** Gráfico de linhas em SVG. `limits` são linhas tracejadas (SLO). */
function chart({ title, series, format, limits = [], minTop = 0 }) {
  const W = 760, H = 230, L = 64, R = 16, T = 28, B = 34;
  const values = series.flatMap((s) => s.points.map((p) => p.v)).filter((v) => v != null);
  if (values.length === 0) return '';
  const n = series[0].points.length;
  // minTop: sem ele, uma série toda em zero viraria um eixo de 0 a 100% (ou de 0 a 1 ms)
  const top = Math.max(...values, ...limits.map((l) => l.v), minTop) * 1.15 || 1;
  const x = (i) => (n === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  const y = (v) => T + (H - T - B) * (1 - v / top);

  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const v = top * f;
    return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 8}" y="${y(v) + 4}" class="axis" text-anchor="end">${esc(format(v))}</text>`;
  });
  const limitLines = limits.map(
    (l) =>
      `<line x1="${L}" x2="${W - R}" y1="${y(l.v)}" y2="${y(l.v)}" class="limit"/><text x="${W - R}" y="${y(l.v) - 5}" class="limit-label" text-anchor="end">${esc(l.label)}</text>`,
  );
  const lines = series.map((s, si) => {
    const color = COLORS[si % COLORS.length];
    const pts = s.points.map((p, i) => (p.v == null ? null : [x(i), y(p.v), p])).filter(Boolean);
    const path = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
    const dots = pts
      .map(([px, py, p]) => `<circle cx="${px}" cy="${py}" r="3.5" fill="${color}"><title>${esc(`${s.name} · ${day(p.run.date)} · ${format(p.v)}`)}</title></circle>`)
      .join('');
    return `<path d="${path}" fill="none" stroke="${color}" stroke-width="2"/>${dots}`;
  });
  const first = series[0].points[0]?.run, last = series[0].points[n - 1]?.run;
  const xLabels = first
    ? `<text x="${L}" y="${H - 10}" class="axis">${esc(day(first.date))}</text>` +
      (n > 1 ? `<text x="${W - R}" y="${H - 10}" class="axis" text-anchor="end">${esc(day(last.date))}</text>` : '')
    : '';
  const legend =
    series.length > 1
      ? `<div class="legend">${series.map((s, i) => `<span><i style="background:${COLORS[i % COLORS.length]}"></i>${esc(s.name)}</span>`).join('')}</div>`
      : '';
  return `<figure><figcaption>${esc(title)}</figcaption>
<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${grid.join('')}${limitLines.join('')}${lines.join('')}${xLabels}</svg>${legend}</figure>`;
}

function statusBadge(run) {
  if (run.status === 'pass') return '<span class="badge pass">passou</span>';
  if (run.test === 'stress') return '<span class="badge limit">limite encontrado</span>';
  return '<span class="badge fail">falhou</span>';
}

function testSection(test) {
  const testRuns = runs.filter((r) => r.test === test);
  if (testRuns.length === 0) return '';
  const last = testRuns[testRuns.length - 1];
  const g = last.global;

  const uniqueLimits = (key) =>
    [...new Set(testRuns.flatMap((r) => [r.global[key], ...Object.values(r.scenarios ?? {}).map((s) => s[key])]))]
      .filter((v) => v != null)
      .map((v) => ({ v, label: `limite ${ms(v)}` }));

  const scenarioRows = Object.entries(last.scenarios ?? {})
    .map(
      ([name, s]) =>
        `<tr><td>${esc(name)}</td><td>${ms(s.p95)}</td><td>${s.p95Limit ? ms(s.p95Limit) : '–'}</td><td>${pct(s.errorRate)}</td><td>${s.ok ? '✅' : '❌'}</td></tr>`,
    )
    .join('');

  const history = testRuns
    .slice(-15)
    .reverse()
    .map(
      (r) => `<tr>
  <td>${esc(day(r.date))}</td><td>${statusBadge(r)}</td><td>${r.baseRate ?? '–'} it/s</td>
  <td>${ms(r.global.p95)}</td><td>${pct(r.global.errorRate)}</td><td>${int(r.global.requests)}</td>
  <td>${esc(r.event === 'schedule' ? 'agendado' : r.event === 'workflow_dispatch' ? 'manual' : r.event)}</td>
  <td>${r.dashboard ? `<a href="${esc(r.dashboard)}">relatório</a>` : ''} ${r.runUrl ? `<a href="${esc(r.runUrl)}">run</a>` : ''}</td>
</tr>`,
    )
    .join('');

  return `<section id="${test}">
<h2>${esc(test)} ${statusBadge(last)}</h2>
<p class="info">${esc(TEST_INFO[test])}</p>
<div class="cards">
  <div><b>${ms(g.p95)}</b><span>p(95) geral</span></div>
  <div><b>${pct(g.errorRate)}</b><span>erros</span></div>
  <div><b>${int(g.requests)}</b><span>requisições</span></div>
  <div><b>${last.baseRate ?? '–'} it/s</b><span>taxa base</span></div>
  <div><b>${last.thresholds.total - last.thresholds.failed.length}/${last.thresholds.total}</b><span>thresholds ok</span></div>
</div>
<p class="meta">Última execução: ${esc(day(last.date))}${last.sha ? ` · commit <code>${esc(last.sha.slice(0, 7))}</code>` : ''}
${last.dashboard ? ` · <a href="${esc(last.dashboard)}">relatório completo do k6</a>` : ''}${last.runUrl ? ` · <a href="${esc(last.runUrl)}">run no GitHub</a>` : ''}</p>
${last.thresholds.failed.length ? `<p class="failed">Thresholds que falharam: ${last.thresholds.failed.map((f) => `<code>${esc(f)}</code>`).join(' ')}</p>` : ''}
${scenarioRows ? `<table><thead><tr><th>Scenario</th><th>p(95)</th><th>Limite</th><th>Erros</th><th>Ok</th></tr></thead><tbody>${scenarioRows}</tbody></table>` : ''}
<div class="charts">
${chart({ title: 'p(95) por execução', series: seriesOf(testRuns, (m) => m.p95), format: ms, limits: uniqueLimits('p95Limit'), minTop: 100 })}
${chart({ title: 'Taxa de erro por execução', series: seriesOf(testRuns, (m) => m.errorRate), format: pct, minTop: 0.02 })}
</div>
<details><summary>Histórico (últimas ${Math.min(15, testRuns.length)} de ${testRuns.length})</summary>
<table><thead><tr><th>Data</th><th>Resultado</th><th>Taxa</th><th>p(95)</th><th>Erros</th><th>Requisições</th><th>Gatilho</th><th></th></tr></thead>
<tbody>${history}</tbody></table></details>
</section>`;
}

const updated = runs.length ? day(runs[runs.length - 1].date) : '–';
const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>k6 Performance Tests · resultados</title>
<style>
  :root { color-scheme: light dark; --bg:#fff; --fg:#1d2330; --muted:#5d6676; --line:#e3e6eb; --card:#f6f7f9; }
  @media (prefers-color-scheme: dark) { :root { --bg:#111418; --fg:#e6e8eb; --muted:#9aa3ae; --line:#2a3038; --card:#1a1e24; } }
  body { margin:0; background:var(--bg); color:var(--fg); font:15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width:1100px; margin:0 auto; padding:24px 20px 64px; }
  h1 { margin:0 0 4px; font-size:26px; } h2 { margin:0 0 4px; font-size:21px; text-transform:capitalize; }
  a { color:#2a78d6; } code { font-size:13px; }
  header p, .info, .meta { color:var(--muted); margin:4px 0; }
  nav { margin:12px 0 4px; display:flex; gap:14px; flex-wrap:wrap; }
  section { border-top:1px solid var(--line); padding:24px 0 8px; margin-top:16px; }
  .cards { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px; margin:14px 0 8px; }
  .cards div { background:var(--card); border-radius:8px; padding:10px 14px; }
  .cards b { display:block; font-size:22px; } .cards span { color:var(--muted); font-size:13px; }
  .badge { font-size:12px; font-weight:600; padding:2px 8px; border-radius:10px; vertical-align:middle; text-transform:none; }
  .pass { background:#d7f2e2; color:#126b3b; } .fail { background:#fadcdc; color:#9b1c1c; } .limit { background:#fde9cf; color:#8a4a00; }
  .failed { color:#b42318; }
  .charts { display:grid; grid-template-columns:repeat(auto-fit, minmax(420px, 1fr)); gap:16px; margin:12px 0; }
  figure { margin:0; } figcaption { font-weight:600; font-size:14px; margin-bottom:4px; }
  svg { width:100%; height:auto; }
  .grid { stroke:var(--line); } .axis { fill:var(--muted); font-size:11px; }
  .limit { stroke:#d92d20; stroke-dasharray:5 4; } .limit-label { fill:#d92d20; font-size:11px; }
  .legend { display:flex; gap:12px; flex-wrap:wrap; font-size:12px; color:var(--muted); }
  .legend i { display:inline-block; width:10px; height:10px; border-radius:2px; margin-right:4px; }
  table { border-collapse:collapse; width:100%; font-size:14px; margin:8px 0; }
  th, td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--line); }
  th { color:var(--muted); font-weight:600; }
  details summary { cursor:pointer; color:var(--muted); margin:8px 0; }
  footer { color:var(--muted); font-size:13px; margin-top:32px; }
</style>
</head>
<body><main>
<header>
  <h1>k6 Performance Tests · resultados</h1>
  <p>Histórico das execuções agendadas no GitHub Actions contra o <a href="https://github.com/grafana/quickpizza">QuickPizza</a>,
  rodando em container no próprio runner. Atualizado em ${esc(updated)} (horário de Brasília).</p>
  <nav>${TEST_ORDER.filter((t) => runs.some((r) => r.test === t)).map((t) => `<a href="#${t}">${t}</a>`).join('')}<a href="${REPO_URL}">repositório</a><a href="${REPO_URL}#resultados">análise dos resultados</a></nav>
</header>
${TEST_ORDER.map(testSection).join('\n')}
<footer>Gerado por <code>scripts/pages/build-site.mjs</code> a partir de ${runs.length} execuções.
Os gráficos comparam execuções entre si: compare só pontos com a mesma taxa base.</footer>
</main></body></html>
`;
writeFileSync(join(SITE, 'index.html'), html);
writeFileSync(join(SITE, '.nojekyll'), ''); // HTML puro: sem o processamento do Jekyll
console.log(`Site gerado: ${runs.length} execuções em ${SITE}`);
