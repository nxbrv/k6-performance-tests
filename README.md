# k6 Performance Tests

[![Smoke Test (k6)](https://github.com/nxbrv/k6-performance-tests/actions/workflows/smoke.yml/badge.svg)](https://github.com/nxbrv/k6-performance-tests/actions/workflows/smoke.yml)
![k6](https://img.shields.io/badge/k6-7D64FF?logo=k6&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?logo=githubactions&logoColor=white)

Projeto de testes de performance com **k6 + TypeScript**, integrado ao **GitHub Actions**.
Os thresholds funcionam como critérios de aceite: se a performance degradar, o pipeline quebra.

**Aplicação alvo:** [QuickPizza](https://github.com/grafana/quickpizza), app de demonstração da Grafana
feita para praticar k6. Ela roda em container local e no CI, então os testes nunca geram carga em serviços de terceiros.

## Arquitetura

```mermaid
flowchart LR
    PR[Pull Request / push] --> GA[GitHub Actions]
    GA --> TC[Typecheck TS]
    TC --> K6[k6 smoke test]
    GA -. service container .-> QP[(QuickPizza :3333)]
    K6 -->|HTTP| QP
    K6 --> R1[Resumo no job]
    K6 --> R2[JUnit no PR]
    K6 --> R3[Dashboard HTML - artifact]
```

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
│   └── thresholds.ts      # SLOs / critérios de aceite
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
    └── smoke.test.ts
```

## Como rodar

Pré-requisitos: [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/), Docker e Node 20+ (Node só para o typecheck).

```bash
npm install
npm run app:up            # sobe o QuickPizza em http://localhost:3333
npm run test:smoke        # roda o smoke test
npm run test:smoke:dashboard   # o mesmo, gerando reports/smoke-dashboard.html
npm run app:down
```

Para rodar contra outro ambiente:

```bash
k6 run -e BASE_URL=https://quickpizza.grafana.com -e DURATION=10s src/tests/smoke.test.ts
```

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

O workflow [`smoke.yml`](.github/workflows/smoke.yml) roda em todo PR, em push na `main` e manualmente:

1. **Typecheck** do TypeScript
2. Sobe o QuickPizza como *service container* e espera ele responder
3. Roda o smoke test. Se um threshold falhar, o k6 sai com código 99 e o job falha
4. Publica a tabela de resultados no resumo do job, o JUnit como check no PR e o dashboard HTML como artifact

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
- [ ] **Fase 2:** testes de load, stress, spike e soak com `scenarios` e executors de taxa de chegada
- [ ] **Fase 3:** workflow agendado/manual escolhendo o tipo de teste
- [ ] **Fase 4:** observabilidade com Prometheus + Grafana via Docker Compose
- [ ] **Fase 5:** relatórios publicados no GitHub Pages e análise dos resultados neste README
