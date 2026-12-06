/**
 * Configuração por ambiente. Tudo vem de variáveis de ambiente (__ENV),
 * então o mesmo script roda local, no CI ou contra outro ambiente:
 *   k6 run -e BASE_URL=https://quickpizza.grafana.com src/tests/smoke.test.ts
 */
export const BASE_URL: string = __ENV.BASE_URL || 'http://localhost:3333';

export const CREDENTIALS = {
  username: __ENV.QP_USERNAME || 'default',
  password: __ENV.QP_PASSWORD || '12345678',
};
