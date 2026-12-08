# k6 Performance Tests

[![Smoke Test (k6)](https://github.com/nxbrv/k6-performance-tests/actions/workflows/smoke.yml/badge.svg)](https://github.com/nxbrv/k6-performance-tests/actions/workflows/smoke.yml)
![k6](https://img.shields.io/badge/k6-7D64FF?logo=k6&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?logo=githubactions&logoColor=white)

Projeto de testes de performance com **k6 + TypeScript**, integrado ao **GitHub Actions**.
Os thresholds funcionam como critérios de aceite: se a performance degradar, o pipeline quebra.

**Aplicação alvo:** [QuickPizza](https://github.com/grafana/quickpizza), app de demonstração da Grafana
feita para praticar k6. Ela roda em container local e no CI, então os testes nunca geram carga em serviços de terceiros.

📊 **Resultados ao vivo:** [nxbrv.github.io/k6-performance-tests](https://nxbrv.github.io/k6-performance-tests/),
com o histórico das execuções agendadas no CI. A análise está em [Resultados](#resultados).

## Arquitetura

```mermaid
flowchart LR
    PR[Pull Request / push] --> SM[smoke.yml]
    SM --> TC[Typecheck TS]
    TC --> RUN
    AG[Agendamento / manual] --> PF[performance.yml]
    PF --> PL[Planejar: quais testes]
    PL --> RUN[k6-run.yml - reutilizável]
    RUN -. service container .-> QP[(QuickPizza :3333)]
    RUN --> R1[Resumo no job]
    RUN --> R2[JUnit como check]
    RUN --> R3[Dashboard HTML - artifact]
    RUN --> PB[Publicar: branch gh-pages]
    PB --> GP[(GitHub Pages: histórico)]
```

## Resultados

Medidos no runner do GitHub Actions (`ubuntu-latest`) e na minha máquina, com o QuickPizza em container e o
k6 na mesma máquina. O histórico atualizado fica no [site de resultados](https://nxbrv.github.io/k6-performance-tests/).

| Teste | Carga | p(95) | Erros | Veredito |
|---|---|---|---|---|
| load | 20 it/s (60 req/s) por 7 min | 91 ms | 0% | ✅ dentro do SLO (800 ms, 1%) com folga |
| spike | 20 → 60 it/s em 10 s, e de volta | pico 96 ms, recuperação 98 ms | 0% | ✅ absorve 3x sem degradar |
| stress | degraus de 20, 40, 60 e 80 it/s | 92 → 96 → 122 ms → **1,14 s** | 0% → **4,7%** no 4x | limite entre 60 e 80 it/s |
| soak | 20 it/s por 30 min (108 mil requisições) | 96 ms | 0% | ✅ sem degradação no tempo |

**O que os números dizem:**

1. **A capacidade é ~60 it/s (~180 req/s), e a quebra é abrupta.** De 20 para 60 it/s, o p(95) sobe só de 92 para
   122 ms. Perto de 66 it/s fica o joelho da curva, e a 80 it/s o p(95) passa de 1 s, com 4,7% de erros. São todos
   `500` no `POST /api/pizza`, porque uma chamada interna estoura o timeout. Com carga normal a 1/3 da capacidade,
   o sistema tem folga para um pico de 3x, mas não de 4x
   ([calibração](#calibração-da-carga-base)).
2. **O app responde `401` para um problema de lentidão.** No soak local, 7 requisições falharam no mesmo segundo:
   uma chamada interna demorou, estourou o timeout e o app devolveu "não autorizado" com um token válido. Um status
   errado manda quem investiga atrás de um problema de autenticação que não existe. O correto seria `503` ou `504`.
   As métricas do próprio app mostraram onde: `401` em `/api/ingredients/{type}`, uma chamada interna que o k6
   não vê ([soak](#resultado-do-soak-30-min)).
3. **Métrica acumulada esconde problema.** Duas vezes, o número "do teste inteiro" escondeu o que acontecia num
   trecho. No stress com thresholds globais, os degraus saudáveis diluíam os 6% de erros do degrau de 4x para 1,7%,
   e o teste passava. No painel, os buckets fixos do app davam p(95) de 190 ms quando o real era 108 ms. A correção
   foi a mesma ideia nos dois casos: thresholds por scenario e histogramas nativos
   ([observabilidade](#observabilidade-prometheus--grafana)).
4. **O ambiente faz parte do resultado.** O Mac dormindo no meio do teste invalidou um spike e um stress, com
   requisições de 5 a 9 minutos. Os engasgos do soak local não apareceram no runner. Antes de culpar o app, eu
   confiro o gerador de carga e a máquina.

**Limites destes números:** k6 e app dividem a mesma máquina, então em carga alta parte da latência pode ser
do gerador. O QuickPizza é um app de demonstração, e uma capacidade de 60 it/s não diz nada sobre um sistema
real. O valor está no método: calibrar, definir critérios por fase e investigar as falhas até a causa.

## Jornada testada

1. **Home:** carrega citações (`GET /api/quotes`)
2. **Recomendar pizza:** perfil de restrições aleatório (vegetariano, sem pepperoni, leve...) via `POST /api/pizza`
3. **Avaliar pizza:** envia nota de 1 a 5 (`POST /api/ratings`)

A autenticação é feita uma vez no `setup()` e o token é compartilhado com os usuários virtuais (VUs).

## Estrutura

```
src/
├── config/
│   ├── environments.ts    # BASE_URL e credenciais via variáveis de ambiente
│   ├── thresholds.ts      # SLOs / critérios de aceite
│   └── workload.ts        # carga base (RATE) e dimensionamento de VUs
├── data/
│   └── pizza-restrictions.json   # massa de dados
├── lib/
│   ├── client.ts          # cliente HTTP, headers, tags por endpoint, login
│   ├── data.ts            # SharedArray (dados compartilhados entre VUs)
│   ├── metrics.ts         # métricas de negócio customizadas
│   └── summary.ts         # relatórios: terminal, JUnit, JSON, Markdown
├── scenarios/
│   └── pizza-flow.ts      # jornada do usuário (reutilizada por todos os testes)
└── tests/
    ├── smoke.test.ts
    ├── load.test.ts
    ├── stress.test.ts
    ├── spike.test.ts
    └── soak.test.ts
observability/
├── prometheus/prometheus.yml       # o que o Prometheus coleta (o app; o k6 envia por push)
└── grafana/
    ├── provisioning/               # datasource e painel configurados por arquivo
    └── dashboards/k6-quickpizza.json
scripts/k6-grafana.sh               # roda um teste enviando métricas para o Prometheus
scripts/pages/build-site.mjs        # gera o site de resultados (GitHub Pages)
docker-compose.yml                  # QuickPizza + Prometheus + Grafana
```

## Tipos de teste

Todos reutilizam a mesma jornada (`pizzaFlow`); o que muda é o perfil de carga e o critério de aceite.

| Teste | Executor | Perfil de carga | Pergunta que responde |
|---|---|---|---|
| **smoke** | `constant-vus` | 2 VUs por 30s | O sistema e o script funcionam? |
| **load** | `ramping-arrival-rate` | rampa até a taxa base, platô de 5 min | Cumpre os SLOs na carga normal? |
| **stress** | `ramping-arrival-rate` (um scenario por degrau) | degraus de 1x, 2x, 3x e 4x a taxa base | Onde começa a degradar? Degrada com controle? |
| **spike** | `ramping-arrival-rate` + `constant-arrival-rate` | salto para 3x em 10s, depois volta ao normal | Sobrevive ao pico? Se recupera depois? |
| **soak** | `constant-arrival-rate` | taxa base constante por 30 min | Degrada com o tempo (vazamento, pool, disco)? |

### Por que taxa de chegada (modelo aberto)?

Com executors de VUs (`constant-vus`, `ramping-vus`), cada VU espera a resposta antes de começar
a próxima iteração. Se o servidor fica lento, o teste **gera menos carga sozinho** e a degradação fica escondida.
Com executors de taxa de chegada, o k6 inicia N iterações por segundo independentemente do tempo de resposta,
como usuários reais, que não param de chegar porque o site está lento.

A unidade é **iterações por segundo** (uma iteração = jornada completa = 3 requisições). A carga base
é `RATE` (padrão 20 it/s ≈ 60 req/s). O pool de VUs é estimado pela Lei de Little
(`VUs = taxa × duração da iteração`, ~4s aqui) com folga. Se faltar VU, o k6 descarta a iteração e
registra em `dropped_iterations`, que no load e no soak é threshold (`count==0`): sem isso, o teste
poderia passar medindo menos carga do que prometeu.

### Critérios por tipo

- **load / soak:** os mesmos SLOs do smoke, mais `dropped_iterations == 0`.
- **stress:** cada degrau é um scenario próprio (encadeado com `startTime`) e tem seus próprios critérios:
  latência relaxada (p(95) < 2 s), erros < 5% e um **disjuntor**: se os erros passarem de 10% **no degrau**,
  `abortOnFail` encerra o teste, porque o sistema já quebrou.
- **spike:** visão geral relaxada (p(95) < 3 s, erros < 5%) e o SLO normal valendo de novo na fase de
  recuperação, via thresholds com a tag de scenario (`http_req_duration{scenario:recuperacao}`).
  Os critérios relaxados também são filtrados (`{scenario:pico}`), para a carga normal não diluir o pico.

**Por que filtrar por scenario?** Um threshold sem filtro é avaliado sobre o acumulado do teste inteiro.
Num teste com fases de carga diferentes, as fases tranquilas diluem a fase pesada. O helper `forScenario()`
(em `src/config/thresholds.ts`) reescreve `http_req_duration` como `http_req_duration{scenario:degrau_4x}`.

### Calibração da carga base

Medido no QuickPizza local (container com 4 CPUs), com o stress em degraus. O k6 roda na mesma máquina
e disputa CPU com o app: nos degraus altos, isso pode inflar a latência medida. Por isso o teto de VUs é 2x
o estimado, e não mais.

| Carga | p(95) | Erros | Leitura |
|---|---|---|---|
| 20 it/s (60 req/s) | ~100 ms | 0% | carga normal: **`RATE` padrão** |
| 40 it/s (120 req/s) | ~105 ms | 0% | folgado |
| 60 it/s (180 req/s) | ~140 ms | 0% | perto do limite |
| ~66 it/s (200 req/s) | ~670 ms | 0,8% | joelho da curva |
| 80 it/s (226 req/s) | ~1,2 s | 6% | saturado |

Os erros são todos `500` no `POST /api/pizza`: sob saturação, a chamada interna que salva a recomendação
(`/api/internal/recommendations`) estoura o timeout. `quotes` e `ratings` não falham.

Consequências no desenho dos testes:

- **stress** vai até 4x (80 it/s) para atravessar o ponto de quebra.
- **spike** usa 3x (60 it/s). Com 4x, o pico gera 6,5% de erros e o teste falha, mas a fase de
  recuperação volta a p(95) ~100 ms e 0% de erros logo em seguida: o sistema não absorve o pico, mas também não fica degradado.
- **Diluição no stress (corrigida):** na primeira versão, o stress era um scenario só, com thresholds globais.
  Como o k6 avalia o acumulado, os degraus saudáveis diluíam os 6% de erros do degrau de 4x para 1,7% no total,
  e o teste passava. Pelo mesmo motivo, o disjuntor de 10% só dispararia com ~30% de erros no último degrau.
  Agora cada degrau é um scenario com thresholds próprios, e o resumo aponta exatamente onde o sistema quebrou:

  | Degrau | p(95) | Erros | Checks | Resultado |
  |---|---|---|---|---|
  | `degrau_1x` (20 it/s) | 102 ms | 0% | 100% | ✅ |
  | `degrau_2x` (40 it/s) | 103 ms | 0% | 100% | ✅ |
  | `degrau_3x` (60 it/s) | 135 ms | 0% | 100% | ✅ |
  | `degrau_4x` (80 it/s) | 1,16 s | 4,7% | 93% | ❌ checks < 95% |

  O stress **falha por padrão nesta máquina**, e isso é o resultado: o sistema não suporta 4x a carga normal
  com menos de 5% de falhas funcionais. Os erros do degrau incluem a rampa de 30s (de 60 para 80 it/s): no platô
  de 80 it/s a taxa fica em 6,1–6,6%, mas o degrau inteiro fecha em 4,7%. O disjuntor (10%) não precisou disparar.

Em outro hardware (como o runner do GitHub Actions) a capacidade muda: recalibre com `-e RATE=...`.

### Resultado do soak (30 min)

Carga base (20 it/s ≈ 60 req/s) por 30 min, cerca de 108 mil requisições. **Passou em todos os thresholds.**

| Janela | p(95) | Máx | Erros |
|---|---|---|---|
| 0–5 min | 101 ms | 242 ms | 0% |
| 5–10 min | 104 ms | 1,1 s | 0% |
| 10–15 min | 102 ms | 383 ms | 0% |
| 15–20 min | 102 ms | 194 ms | 0% |
| 20–25 min | 102 ms | 914 ms | 0% |
| 25–30 min | 104 ms | 1,7 s | 0,04% |

- **Sem degradação ao longo do tempo:** o p(95) ficou entre 101 e 104 ms do início ao fim, sem iterações descartadas.
  É isso que o soak existe para verificar.
- **As 7 falhas (0,006%) aconteceram no mesmo segundo.** O `POST /api/pizza` depende de chamadas internas
  (validação do token em `/api/users/token/authenticate` e busca de ingredientes). Nesse segundo, a validação,
  que normalmente leva ~0,1 ms, chegou a 770 ms, e as chamadas internas estouraram o timeout de ~1 s.
- **Achado:** o app respondeu **`401` (não autorizado) a um problema de lentidão**. O token era válido, já que as
  outras ~36 mil iterações usaram o mesmo. Um status errado manda quem investiga atrás de um problema de
  autenticação que não existe. O esperado seria um `5xx` (ex.: `503` ou `504`).
- **Picos isolados de latência** (1,1 s, 914 ms, 1,7 s) têm o mesmo perfil e provavelmente são engasgos do host:
  o k6 e o container dividem a mesma máquina. Não tratei como defeito do app sem reproduzir num ambiente isolado.
- **Memória do container:** subiu de forma linear, de 54,8 MB para 63,5 MB (~0,3 MB/min), com CPU estável (~46%).
  O teste gravou dezenas de milhares de avaliações e recomendações no banco do app, então o crescimento é
  compatível com o volume de dados. Para separar vazamento de dado acumulado seria preciso um soak mais
  longo ou medir quanto cada registro ocupa.

## Como rodar

Pré-requisitos: [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/), Docker e Node 20+ (Node só para o typecheck).
Com Podman no lugar do Docker, prefixe os comandos do compose: `COMPOSE="podman compose" npm run app:up`.

```bash
npm install
npm run app:up            # sobe o QuickPizza em http://localhost:3333
npm run test:smoke        # roda o smoke test
npm run test:smoke:dashboard   # o mesmo, gerando reports/smoke-dashboard.html
npm run test:load         # ~7 min
npm run test:stress       # ~12 min
npm run test:spike        # ~3 min
npm run test:soak         # ~30 min
npm run app:down          # para só o QuickPizza (obs:down derruba tudo)
```

Load, stress, spike e soak geram também `reports/<teste>-dashboard.html`. Eles rodam **só contra o
container local**, nunca contra a instância pública do QuickPizza. Isso não depende só de disciplina:
o `setup()` desses testes chama `ensureLocalTarget()`, que interrompe o teste antes da primeira requisição
se `BASE_URL` não for `localhost`. Para um alvo remoto seu (ex.: homologação), use `-e ALLOW_REMOTE=true`.

Variáveis para ajustar a carga:

| Variável | Padrão | Usada em |
|---|---|---|
| `RATE` | `20` | carga base em iterações/s (load, stress, spike, soak) |
| `DURATION` | `30s` / `30m` | duração total do smoke / do soak |
| `PLATEAU_DURATION` | `5m` | platô do load (sem contar a rampa) |
| `STEP_DURATION` | `2m` | duração de cada degrau do stress |
| `ALLOW_REMOTE` | - | `true` libera testes de carga contra `BASE_URL` não local |

```bash
k6 run -e RATE=30 -e STEP_DURATION=1m src/tests/stress.test.ts
```

Para rodar contra outro ambiente:

```bash
k6 run -e BASE_URL=https://quickpizza.grafana.com -e DURATION=10s src/tests/smoke.test.ts
```

## Observabilidade (Prometheus + Grafana)

O resumo do k6 só sai no fim do teste e mostra o teste inteiro numa linha. Para ver **quando** a latência
subiu, e **por quê**, as métricas vão para o Prometheus durante a execução e o Grafana mostra num painel.

![Painel do Grafana durante um load test](docs/img/grafana-load.png)

```mermaid
flowchart LR
    K6[k6] -- "remote write (push, a cada 5s)" --> PR[(Prometheus :9090)]
    PR -- "coleta /metrics (pull, a cada 5s)" --> QP[QuickPizza :3333]
    K6 -- requisições --> QP
    GF[Grafana :3000] -- PromQL --> PR
```

```bash
npm run obs:up                      # QuickPizza + Prometheus + Grafana
npm run test:grafana -- load        # qualquer teste; o que vier depois do nome vai para o k6 run
npm run test:grafana -- stress -e STEP_DURATION=1m
npm run obs:down                    # o histórico do Prometheus fica no volume (30 dias)
```

O script imprime o link do painel já filtrado na execução e no período dela. Abrindo o Grafana direto, o painel
mostra as últimas 24 h: escolha a execução em **Execução (testid)** e dê zoom no trecho dela. Para comparar
execuções mais antigas, aumente o período (o Prometheus guarda 30 dias).

As portas só escutam em `127.0.0.1`. O Grafana abre sem login, só para leitura;
para editar o painel, entre com `admin`/`admin`. Porta 3000 ocupada? `GRAFANA_PORT=3001 npm run obs:up`
(e o mesmo `GRAFANA_PORT` no `test:grafana`, para o link sair certo).

**Duas visões no mesmo painel:**

| Visão | De onde vem | O que responde |
|---|---|---|
| Cliente (k6) | o k6 envia por remote write | o que o usuário sente: latência por endpoint, erros, iterações/s, VUs |
| Servidor (QuickPizza) | o Prometheus coleta `/metrics` do app | o que acontece por dentro: as chamadas **internas** que o `POST /api/pizza` faz, CPU e memória |

A visão do servidor mostra o que o k6 não enxerga. No soak, o k6 só viu o `POST /api/pizza` falhar. Os
contadores do app mostram a origem: `401` em `/api/ingredients/{type}`, uma das chamadas internas.
Se o k6 vê latência alta e o servidor não, o gargalo está antes do app: rede ou gerador de carga sem CPU.

**Decisões:**

- **Push, não pull, para o k6.** O Prometheus normalmente coleta (pull) de alvos que ficam de pé. Um teste
  dura minutos e termina, então o k6 empurra as métricas (`-o experimental-prometheus-rw`) e o Prometheus
  sobe com `--web.enable-remote-write-receiver`.
- **Histogramas nativos para o p95.** Sem eles, o k6 envia percentis já calculados sobre o **teste
  inteiro**: um pico de 1 minuto se dilui no acumulado, o mesmo problema dos thresholds globais. Com
  `K6_FEATURES=native-histograms`, ele envia a distribuição, e o Prometheus calcula o p95 de qualquer
  janela (`histogram_quantile(0.95, rate(...[20s]))`).
- **O app também, em histograma nativo.** Os buckets clássicos do QuickPizza pulam de 100 ms para 250 ms,
  e o p95 interpolado no meio deles dava **190 ms** para o `POST /api/pizza`. O histograma nativo do
  próprio app (coletado com `scrape_native_histograms: true`) deu **108 ms**, contra **107 ms** medidos
  pelo k6 no mesmo teste.
- **`testid` por execução.** O script marca toda métrica com `testid=<data>-<teste>`, e o painel filtra por
  ele. Assim dá para comparar o load de hoje com o de ontem. As métricas do servidor não têm `testid` (o app
  não sabe qual teste está rodando), então seguem o período do painel.
- **O resumo do painel bate com o do k6.** Os contadores do k6 são acumulados desde o início do teste, então
  `last_over_time` dá o total do fim. Conferi numa execução de load: 6388 requisições e p95 de 93,7 ms nos
  dois lados.
- **Tudo versionado.** Datasource e painel vêm de arquivos (provisioning), e as imagens têm versão fixa,
  inclusive o QuickPizza (`0.15.32`, a mesma do CI). O painel depende dos nomes das métricas do app: com
  `latest`, uma renomeação deixaria a visão do servidor vazia sem nenhum erro.
  Quem clona o repositório vê o mesmo painel, sem configurar nada na tela.
- **Só local, por enquanto.** O CI continua com o resumo, o JUnit e o dashboard HTML do próprio k6: um
  Prometheus no runner morreria com o job. Guardar o histórico das execuções do CI fica para a Fase 5.

## Critérios de aceite (thresholds)

| Métrica | Critério | Por quê |
|---|---|---|
| `http_req_failed` | < 1% | Taxa de erro aceitável sob carga |
| `http_req_duration` | p(95) < 800 ms, p(99) < 1.5 s | Experiência do usuário na maioria das requisições, sem ignorar a cauda |
| `http_req_duration{name:POST /api/pizza}` | p(95) < 1 s | SLO próprio do endpoint principal do negócio |
| `checks` | > 99% | Corretude funcional sob carga, não só velocidade |
| `pizza_recommendation_duration` | p(95) < 1 s | Métrica customizada, segmentada por perfil |
| `vegetarian_violations` | == 0 | Regra de negócio: pizza vegetariana nunca pode ter carne |

## CI/CD

Três workflows, sem passos duplicados:

| Workflow | Quando roda | O que faz |
|---|---|---|
| [`k6-run.yml`](.github/workflows/k6-run.yml) | chamado pelos outros dois (`workflow_call`) | sobe o QuickPizza como *service container*, roda **um** teste k6 e publica resumo, JUnit e dashboard |
| [`smoke.yml`](.github/workflows/smoke.yml) | todo PR, push na `main`, manual | typecheck → smoke test |
| [`performance.yml`](.github/workflows/performance.yml) | agendado e manual | load, stress, spike e soak, e publica o histórico no GitHub Pages |

**Agendamento do `performance.yml`:**

| Gatilho | Testes | Por quê |
|---|---|---|
| diário, ~03:17 (Brasília) | load | ~7 min; pega regressão de performance no dia seguinte |
| domingo, ~04:17 (Brasília) | spike, stress, soak | ~45 min juntos; caros demais para rodar todo dia |
| manual (`workflow_dispatch`) | o tipo escolhido | com `rate` opcional, para investigar ou calibrar |

Os horários são aproximados. O GitHub enfileira os agendamentos e, com a fila carregada, atrasa ou até descarta
execuções, principalmente em hora cheia: o primeiro load, marcado para `0 6 * * *`, só começou 12 horas depois.
Por isso os crons ficam no minuto 17, fora do pico. Em repositório público, agendamentos também são desativados
após 60 dias sem atividade no repositório.

Decisões:

- **Carga não roda em PR.** Os testes são longos e gastam minutos de CI. O PR roda só o smoke, que barra o grosso
  das regressões em ~1 min.
- **Um runner por teste.** Os testes do domingo rodam em paralelo, via `matrix`, mas cada job tem runner e container
  próprios, então um não interfere no outro. `fail-fast: false` garante que um teste falhando não cancela os outros.
- **Stress é exploratório.** Ele existe para achar o limite, então falhar no degrau mais alto é o resultado esperado.
  O step do k6 tolera **só o código 99** (threshold que falhou): a tabela por degrau vai para o resumo e o artifact,
  mas o job não fica vermelho. Qualquer outra falha (script quebrado, alvo recusado, `RATE` inválido) continua
  quebrando, porque um stress que não testou nada não pode passar por "exploratório ok". O JUnit do stress só
  gera anotações (`annotate_only`), sem check run, para não deixar o commit da `main` vermelho nos disparos agendados.
  Um vermelho que aparece sempre deixa de ser sinal. Load, spike e soak continuam quebrando o pipeline.
- **`RATE` do CI vem da variável do repositório `K6_RATE`.** O runner do GitHub tem capacidade diferente da
  máquina local, e a variável permite recalibrar sem mudar código. Prioridade: input manual > `K6_RATE` > padrão do código.
  **Enquanto `K6_RATE` não existir, os disparos agendados são pulados** (com aviso no job `plan`): sem calibração,
  o resultado não diria nada sobre regressão. O disparo manual funciona sempre, e é com ele que se calibra.
- **Sem `concurrency`:** como cada teste tem runner e container próprios, execuções simultâneas não interferem.
  Um grupo de concorrência só serializaria execuções, e o GitHub mantém apenas uma execução pendente por grupo
  (a terceira cancela a que esperava), o que poderia descartar um disparo sem aviso.
- **Cron com verificação:** o job `plan` identifica o gatilho comparando o horário do cron. Um horário que ele não
  conhece faz o job falhar, em vez de rodar a suíte errada em silêncio.
- **Inatividade:** em repositório público, o GitHub desativa workflows agendados depois de 60 dias sem atividade
  no repositório. Se o agendamento parar, reative em *Actions → Performance Tests (k6) → Enable workflow*.

**Histórico no GitHub Pages:** depois dos testes, o job `publish` do `performance.yml` grava o resultado de cada
teste na branch `gh-pages` e regenera o [site](https://nxbrv.github.io/k6-performance-tests/) com
[`scripts/pages/build-site.mjs`](scripts/pages/build-site.mjs). O script usa só Node, sem dependências, e
desenha os gráficos em SVG.

- **Um arquivo por execução** (`data/runs/<id>.json`), e o `index.html` é sempre regenerado a partir de todos.
  Duas publicações ao mesmo tempo nunca editam o mesmo arquivo. Se o push for recusado porque a outra
  chegou antes, o job recomeça do `gh-pages` atualizado (até 5 tentativas).
- **Publica mesmo se o teste falhou:** uma regressão é justamente o que o histórico precisa mostrar.
- **Só execuções comparáveis:** os agendados sempre publicam, e os manuais só com `publish: true`. Um disparo
  com outra `RATE` no meio do gráfico pareceria regressão ou melhora. Cada execução registra a taxa base usada
  (`meta.baseRate` no resumo JSON), e o site mostra a taxa ao lado de cada resultado.
- **Retenção:** os resumos ficam para sempre (poucos KB), e os relatórios HTML do k6 (~200 KB cada) só os
  30 mais recentes de cada teste.
- **Escrita mínima:** só o job `publish` tem `contents: write`. Os testes continuam com leitura.

**Calibrar o runner:** dispare o stress manualmente (*Actions → Performance Tests (k6) → Run workflow*, teste
`stress`). O resumo mostra p(95) e erros por degrau. Escolha como `RATE` uma carga de ~1/3 da capacidade
saudável e crie a variável: `gh variable set K6_RATE --body <valor>`.

**Calibração feita (dezembro de 2026):** o runner do GitHub (`ubuntu-latest`, k6 e app na mesma máquina) teve
praticamente a mesma capacidade da máquina local, então `K6_RATE=20`:

| Degrau do stress | p(95) no runner | Erros no runner | p(95) local |
|---|---|---|---|
| 1x (20 it/s) | 92 ms | 0% | 102 ms |
| 2x (40 it/s) | 96 ms | 0% | 103 ms |
| 3x (60 it/s) | 122 ms | 0% | 135 ms |
| 4x (80 it/s) | 1,14 s | 4,7% | 1,16 s |

Com `K6_RATE=20`, load, spike e soak passaram no runner com p(95) entre 91 e 98 ms e 0% de erros. O soak de 30 min
no runner **não** teve as falhas pontuais vistas localmente (o `401` por timeout interno), o que reforça a hipótese
de que aqueles engasgos vinham da máquina local, e não do app.

Em todos os casos, um threshold que falha faz o k6 sair com código 99 e o job falhar (exceto no stress).

## Como usei IA

Este projeto foi desenvolvido em par com o [Claude Code](https://claude.com/claude-code), por isso o Claude
aparece como coautor nos commits. Uso IA da mesma forma que usaria no dia a dia de um time: para ganhar
velocidade, sem abrir mão de entender e responder por cada decisão.

**O que ficou comigo:**

- **Escopo e estratégia de teste:** quais tipos de teste fazer, que pergunta cada um responde e a ordem do roadmap.
- **Critérios de aceite:** os thresholds são SLOs que eu defini e consigo justificar (tabela acima), incluindo a
  regra de negócio `vegetarian_violations == 0`.
- **Regras do projeto:** o [`CLAUDE.md`](CLAUDE.md) define arquitetura, convenções e limites. Por exemplo,
  carga só roda contra o container local, nunca contra a instância pública do QuickPizza.
- **Revisão:** nada entra sem passar por typecheck, rodar o teste alterado e eu ler o diff.

**O que a IA acelerou:**

- Escrever o código a partir das decisões acima (cliente HTTP, cenários, relatórios, workflow).
- Pesquisar e comparar opções do k6 (executors, thresholds, métricas customizadas).
- Revisar o código e apontar inconsistências.

Um objetivo do projeto também é **aprender**: o `CLAUDE.md` pede que toda decisão nova de k6 venha explicada,
para que eu consiga defender cada linha. As justificativas dos critérios de aceite neste README são
resultado direto disso.

## Roadmap

- [x] **Fase 1:** smoke test, thresholds, relatórios e pipeline no PR
- [x] **Fase 2:** testes de load, stress, spike e soak com `scenarios` e executors de taxa de chegada
- [x] **Fase 3:** workflow agendado/manual escolhendo o tipo de teste
- [x] **Fase 4:** observabilidade com Prometheus + Grafana via Docker Compose
- [x] **Fase 5:** relatórios publicados no GitHub Pages e análise dos resultados neste README
