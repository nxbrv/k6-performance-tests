/**
 * Modelo de carga compartilhado pelos testes de load, stress, spike e soak.
 *
 * Todos usam executors de TAXA DE CHEGADA (modelo aberto): o k6 inicia N iterações
 * por segundo, independentemente de quanto o sistema demora para responder.
 * É assim que usuários reais chegam: se o servidor fica lento, eles não param de chegar.
 * Com executors de VUs (modelo fechado), um servidor lento "freia" o próprio teste,
 * porque cada VU espera a resposta antes da próxima iteração, e a degradação fica escondida.
 *
 * Unidade: iterações por segundo. Uma iteração = uma jornada completa do `pizzaFlow`
 * (3 requisições), então 20 it/s ≈ 60 req/s.
 */

/**
 * Lê e valida a taxa base. O executor só aceita taxa inteira, então `RATE=2.5`
 * ou `RATE=abc` param o teste com uma mensagem clara, em vez de virar NaN ou erro obscuro.
 */
function parseRate(raw: string | undefined): number {
  // Vazio = padrão: no CI, RATE chega como "" quando a variável do repositório não existe
  const value = Number(raw?.trim() || 20);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`RATE inválido: "${raw}". Use um inteiro >= 1 (iterações por segundo).`);
  }
  return value;
}

/**
 * Carga "normal" de referência em it/s. Ajustável: k6 run -e RATE=30 ...
 *
 * Calibrado no QuickPizza local (container com 4 CPUs): saudável até ~60 it/s,
 * quebra perto de 75-80 it/s (500 no POST /api/pizza por timeout de chamada interna).
 * 20 it/s fica em ~1/3 da capacidade: folga para a carga normal, e o stress (4x = 80)
 * atravessa o ponto de quebra. Em outro hardware (ex.: runner do CI), recalibre.
 */
export const BASE_RATE = parseRate(__ENV.RATE);

/**
 * Duração aproximada de uma iteração: 3s de `sleep` (think time) + latência das requisições.
 * Serve para estimar quantos VUs o k6 precisa ter prontos (Lei de Little: VUs = taxa × duração).
 */
const ITERATION_SECONDS = 4;

/** Multiplica a carga base, arredondando para cima (taxa precisa ser inteira e >= 1). */
export function rate(multiplier: number): number {
  return Math.max(1, Math.ceil(BASE_RATE * multiplier));
}

/**
 * Pool de VUs para um executor de taxa de chegada que atinge `peakRate` it/s.
 *
 * - preAllocatedVUs: criados antes do teste começar (criar VU no meio do teste custa CPU
 *   no gerador de carga e distorce as medições). Folga de 20% sobre a Lei de Little.
 * - maxVUs: teto. Se o sistema ficar lento, cada iteração dura mais e o k6 precisa de mais
 *   VUs para manter a taxa. Se nem o teto bastar, a iteração não é iniciada e vira
 *   `dropped_iterations`: o gerador não entregou a carga planejada.
 *   O teto é 2x, e não mais: aqui o k6 divide CPU com o app, e VUs demais no gerador
 *   inflam a latência medida justamente nos momentos de carga alta.
 */
export function vuPool(peakRate: number): { preAllocatedVUs: number; maxVUs: number } {
  const needed = Math.ceil(peakRate * ITERATION_SECONDS * 1.2);
  return { preAllocatedVUs: needed, maxVUs: needed * 2 };
}

/** Converte uma duração do k6 ('1m50s', '30s', '2h', '500ms') em segundos. */
export function toSeconds(duration: string): number {
  const units: Record<string, number> = { h: 3600, m: 60, s: 1, ms: 0.001 };
  const parts = [...duration.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)];
  if (parts.length === 0 || parts.map((p) => p[0]).join('') !== duration) {
    throw new Error(`Duração inválida: "${duration}". Use o formato do k6, ex.: 30s, 2m, 1m30s.`);
  }
  return parts.reduce((total, [, n, unit]) => total + Number(n) * units[unit], 0);
}

/** Soma a duração de uma lista de stages. Usado para encadear scenarios com `startTime`. */
export function stagesDuration(stages: { duration: string }[]): number {
  return stages.reduce((total, s) => total + toSeconds(s.duration), 0);
}
