import { fail } from 'k6';
import { BASE_URL } from '../config/environments.ts';

const LOCAL_HOST = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/;

/**
 * Trava de segurança dos testes de carga: só rodam contra o QuickPizza local.
 * Gerar carga na instância pública (quickpizza.grafana.com) é usar infraestrutura de
 * terceiros sem permissão. Chamada no `setup()`, ANTES do login: se a URL não for local,
 * o teste para sem enviar nenhuma requisição.
 *
 * Para um alvo remoto que você controla (ex.: um ambiente de homologação), libere
 * explicitamente com -e ALLOW_REMOTE=true.
 */
export function ensureLocalTarget(): void {
  if (LOCAL_HOST.test(BASE_URL) || __ENV.ALLOW_REMOTE === 'true') return;
  fail(
    `Teste de carga bloqueado: BASE_URL=${BASE_URL} não é local. ` +
      'Carga só roda contra o container local. Se o alvo é seu, use -e ALLOW_REMOTE=true.',
  );
}
