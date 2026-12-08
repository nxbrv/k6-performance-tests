# CLAUDE.md

Contexto do projeto para o Claude Code (e para qualquer pessoa que chegue agora).

## O que é

Projeto de portfólio de QA: testes de performance com **k6 + TypeScript**, integrados ao **GitHub Actions**.
Os thresholds são critérios de aceite: se a performance degradar, o pipeline quebra.

O objetivo também é **aprender**. Explique as decisões de k6 (executors, thresholds, métricas)
quando introduzir algo novo, para que o autor consiga defender cada linha numa entrevista.

## Aplicação alvo

[QuickPizza](https://github.com/grafana/quickpizza), app de demonstração da Grafana feita para praticar k6.

- Local e no CI: container `ghcr.io/grafana/quickpizza-local:0.15.32` na porta 3333 (`npm run app:up`).
  Versão fixa no `docker-compose.yml` **e** no `k6-run.yml`: atualize os dois juntos e confira o painel do Grafana,
  que depende dos nomes das métricas do app.
- **Testes de carga (load, stress, spike, soak) rodam só contra o container local** (garantido por
  `ensureLocalTarget()` em `src/lib/guards.ts`, chamado no `setup()`), nunca contra
  `quickpizza.grafana.com`. A instância pública serve no máximo para smoke curto com 1–2 VUs.
- Endpoints usados:
  - `GET /api/quotes`
  - `POST /api/pizza` (precisa de auth)
  - `POST /api/ratings` (precisa de auth; responde 201)
  - `POST /api/users/token/login` (usuário padrão `default` / `12345678`)
- Header de auth: `Authorization: Token <token>`.
- Atenção: `pizza.ingredients` inclui ingredientes de base (azeite, tomate, mussarela), não só toppings.
  **Não** compare o tamanho dessa lista com `maxNumberOfToppings`: isso não é regra da API.

## Comandos

```bash
npm install
npm run app:up                 # sobe o QuickPizza (com Podman: COMPOSE="podman compose" npm run app:up)
npm run obs:up                 # QuickPizza + Prometheus (:9090) + Grafana (:3000, ou GRAFANA_PORT)
npm run test:grafana -- load   # qualquer teste enviando métricas ao Prometheus (testid por execução)
npm run test:smoke             # smoke test
npm run test:smoke:dashboard   # + relatório HTML em reports/
npm run test:load              # também test:stress, test:spike, test:soak (com dashboard)
npm run typecheck              # tsc --noEmit
k6 run -e BASE_URL=<url> -e DURATION=10s src/tests/smoke.test.ts
```

Antes de dar um trabalho como pronto: `npm run typecheck` e rodar o teste alterado.

## Arquitetura e convenções

- `src/tests/*.test.ts`: um arquivo por tipo de teste. Cada um só define `options`
  (scenarios + thresholds), `setup()`, a função default e `handleSummary`.
- `src/scenarios/`: jornadas do usuário, **reutilizadas por todos os tipos de teste**.
  Um teste novo reaproveita `pizzaFlow` em vez de duplicar requisições.
- `src/config/workload.ts`: carga base (`RATE`, em iterações/s) e `vuPool()` para dimensionar VUs
  dos executors de taxa de chegada. Load, stress, spike e soak usam arrival-rate (modelo aberto).
- `src/config/thresholds.ts`: SLOs base. Testes de carga normal fazem spread de `baseThresholds`.
  Testes com fases de carga diferentes (stress, spike) usam `businessThresholds` + `forScenario()`,
  que filtra os thresholds pela tag `scenario`: threshold global é acumulado e dilui a fase pesada.
- `src/lib/client.ts`: toda requisição passa pelo `api`, sempre com a tag `name` (`"MÉTODO /rota"`),
  que é usada em thresholds por endpoint.
- `src/lib/summary.ts`: `buildSummary('<nome>')` gera stdout, JUnit, JSON e Markdown em `reports/`.
- `src/lib/metrics.ts`: métricas de negócio customizadas.
- Dados de teste em `src/data/*.json`, carregados com `SharedArray`.
- k6 roda `.ts` nativamente, então os imports locais **terminam em `.ts`**
  (o `tsconfig` tem `allowImportingTsExtensions`).
- Configuração por `__ENV` (`BASE_URL`, `DURATION`, `PLATEAU_DURATION`, `RATE`, `STEP_DURATION`, `ALLOW_REMOTE`, `QP_USERNAME`, `QP_PASSWORD`, `REPORTS_DIR`), nunca fixa no código.
- Código, comentários, nomes de checks, README e commits em **português**.

## Gotchas

- O relatório HTML (`K6_WEB_DASHBOARD_EXPORT`) **não é gerado em execuções muito curtas** (~10s):
  o k6 pula por falta de dados. Use 30s ou mais quando precisar dele.
- Thresholds que falham fazem o k6 sair com código 99, que quebra o job no CI. Esse é o comportamento esperado.
- Observabilidade (`observability/`): o k6 **envia** (remote write) e o Prometheus **coleta** o `/metrics` do app.
  Latência sempre por histograma nativo (`K6_FEATURES=native-histograms` no k6, `scrape_native_histograms` no app):
  os percentis prontos do k6 são do teste inteiro, e os buckets clássicos do app erram o p95 (190 ms vs 108 ms reais).
  O painel `k6-quickpizza.json` é a fonte: mudou pela tela, exporte o JSON para o repo. Editou o JSON no disco?
  Reinicie o Grafana (`compose restart grafana`): no Podman ele não percebeu a mudança sozinho.
- Grafana 13 só aceita acesso anônimo como Viewer: para editar o painel, login `admin`/`admin`.

## CI/CD

- `.github/workflows/k6-run.yml`: reutilizável (`workflow_call`). Roda **um** teste k6 contra o QuickPizza em
  service container → resumo Markdown no job + JUnit como check + artifact `k6-<teste>-reports`.
  Input `exploratory: true` tolera só o exit 99 (threshold) e troca o check JUnit por anotações (`annotate_only`).
- `.github/workflows/smoke.yml`: PR, push na `main` e manual (`duration`). Typecheck → `k6-run.yml` com smoke.
- `.github/workflows/performance.yml`: load diário (cron `17 6 * * *`); spike, stress e soak aos domingos
  (`17 7 * * 0`); manual escolhendo o teste e o `rate`. Um job `plan` monta a `matrix` a partir do gatilho
  (cron desconhecido = erro; sem `K6_RATE`, agendados são pulados). Mudou o cron? Mude também no `plan`.
  Stress é exploratório. `RATE` vem de input > variável do repositório `K6_RATE` > padrão do código.
- Job `publish` (no `performance.yml`): agendados sempre, manuais só com `publish: true`. Baixa os artifacts,
  roda `scripts/pages/build-site.mjs` dentro de um checkout da branch `gh-pages` e faz push (com retentativa).
  Site: https://nxbrv.github.io/k6-performance-tests/ (Pages servindo a branch `gh-pages`, sem Jekyll).
  A `gh-pages` é branch de dados: não edite à mão. Um arquivo por execução em `data/runs/`; `index.html` regenerado.
  O resumo JSON tem `meta.test` e `meta.baseRate` (de `summary.ts`), usados pelo site.
  Testar o site localmente: `node scripts/pages/build-site.mjs --site <pasta> --reports <artifacts baixados>`.

## Roadmap

- [x] Fase 1: smoke test, thresholds, relatórios e pipeline no PR
- [x] Fase 2: load, stress, spike e soak com `scenarios` (incluir executors de taxa de chegada, como `ramping-arrival-rate`)
- [x] Fase 3: workflow agendado/manual escolhendo o tipo de teste
- [x] Fase 4: observabilidade com Prometheus + Grafana no Docker Compose
- [x] Fase 5: relatórios no GitHub Pages e análise dos resultados no README

Variável do repositório `K6_RATE=20`, calibrada no runner em 2026-12-06 (mesma capacidade da máquina local:
saudável até 60 it/s, quebra em 80). Se o stress agendado mudar de perfil, recalibre.
