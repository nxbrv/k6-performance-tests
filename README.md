# gh-pages: histórico dos testes de performance

Branch de dados, gerada pelo job `publish` do `.github/workflows/performance.yml`. Não edite à mão.

- `data/runs/*.json`: resumo de cada execução (fica para sempre, alimenta os gráficos)
- `runs/<id>/`: relatório HTML e resumo bruto do k6 (só os 30 mais recentes por teste)
- `index.html`: regenerado a cada publicação por `scripts/pages/build-site.mjs` (na `main`)
