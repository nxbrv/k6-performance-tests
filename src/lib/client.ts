import http, { RefinedResponse, ResponseType } from 'k6/http';
import { check, fail } from 'k6';
import { BASE_URL, CREDENTIALS } from '../config/environments.ts';

type JsonBody = Record<string, unknown>;

function headers(token?: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = `Token ${token}`;
  return h;
}

/**
 * Cliente HTTP fino: centraliza URL base, headers e a tag `name`,
 * que agrupa métricas por endpoint (ex.: thresholds por rota).
 */
export const api = {
  get(path: string, name: string, token?: string): RefinedResponse<ResponseType> {
    return http.get(`${BASE_URL}${path}`, { headers: headers(token), tags: { name } });
  },
  post(path: string, body: JsonBody, name: string, token?: string): RefinedResponse<ResponseType> {
    return http.post(`${BASE_URL}${path}`, JSON.stringify(body), {
      headers: headers(token),
      tags: { name },
    });
  },
};

/** Faz login e devolve o token. Falha o teste inteiro se a autenticação não funcionar. */
export function login(): string {
  const res = api.post('/api/users/token/login', CREDENTIALS, 'POST /api/users/token/login');
  const ok = check(res, {
    'login: status 200': (r) => r.status === 200,
    'login: retornou token': (r) => typeof r.json('token') === 'string',
  });
  if (!ok) fail(`Login falhou em ${BASE_URL} (status ${res.status})`);
  return res.json('token') as string;
}
