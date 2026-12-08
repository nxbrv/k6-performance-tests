#!/bin/sh
# Roda um teste k6 enviando as métricas em tempo real para o Prometheus (ver docker-compose.yml).
#
#   npm run test:grafana -- load
#   npm run test:grafana -- stress -e STEP_DURATION=1m
#
# Tudo depois do nome do teste vai direto para o `k6 run`.
set -eu

test="${1:-}"
if [ -z "$test" ] || [ ! -f "src/tests/$test.test.ts" ]; then
  echo "Uso: npm run test:grafana -- <smoke|load|stress|spike|soak> [opções do k6]" >&2
  exit 2
fi
shift

# testid separa uma execução da outra no Prometheus (vira label em toda métrica do k6).
# Data na frente: em ordem alfabética decrescente, a execução mais recente fica no topo do painel.
testid="$(date +%Y%m%d-%H%M%S)-$test"
start_ms="$(date +%s)000"
echo "testid: $testid"
echo "Painel: http://localhost:${GRAFANA_PORT:-3000}/d/k6-quickpizza?var-testid=$testid&from=$start_ms&to=now&refresh=5s"

# - experimental-prometheus-rw: envia (remote write) para http://localhost:9090/api/v1/write
#   a cada 5s. Mude com K6_PROMETHEUS_RW_SERVER_URL.
# - native-histograms: as Trends (http_req_duration etc.) viram histogramas, e o Prometheus
#   calcula o p95 de QUALQUER janela. Sem isso, o k6 envia percentis já calculados sobre o
#   teste inteiro: acumulados, eles diluem um pico, o mesmo problema dos thresholds globais.
# - stale markers: ao fim do teste as séries são encerradas, e o gráfico para ali em vez de
#   repetir o último valor por 5 minutos.
K6_FEATURES="${K6_FEATURES:+$K6_FEATURES,}native-histograms" \
K6_PROMETHEUS_RW_STALE_MARKERS=true \
  exec k6 run -o experimental-prometheus-rw --tag testid="$testid" "$@" "src/tests/$test.test.ts"
