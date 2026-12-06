import { check, group, sleep } from 'k6';
import { api } from '../lib/client.ts';
import { randomItem, restrictions } from '../lib/data.ts';
import { pizzaRecommendationDuration, pizzasRecommended, vegetarianViolations } from '../lib/metrics.ts';

interface Ingredient {
  name: string;
  vegetarian: boolean;
}

/**
 * Jornada do usuário: abre a home (citações) → pede uma recomendação de pizza
 * com um perfil de restrições aleatório → avalia a pizza recebida.
 * Reutilizada por todos os tipos de teste (smoke, load, stress...).
 */
export function pizzaFlow(token: string): void {
  group('01. Home', () => {
    const res = api.get('/api/quotes', 'GET /api/quotes');
    check(res, {
      'quotes: status 200': (r) => r.status === 200,
      'quotes: lista não vazia': (r) => (r.json('quotes') as unknown[])?.length > 0,
    });
  });
  sleep(1);

  let pizzaId: number | undefined;

  group('02. Recomendar pizza', () => {
    const { profile, ...payload } = randomItem(restrictions);
    const res = api.post('/api/pizza', payload, 'POST /api/pizza', token);

    pizzaRecommendationDuration.add(res.timings.duration, { profile });

    const ok = check(res, {
      'pizza: status 200': (r) => r.status === 200,
      'pizza: tem nome': (r) => typeof r.json('pizza.name') === 'string',
      'pizza: tem ingredientes': (r) => (r.json('pizza.ingredients') as unknown[])?.length > 0,
      'pizza: tem massa': (r) => typeof r.json('pizza.dough.name') === 'string',
    });

    if (ok) {
      pizzasRecommended.add(1, { profile });
      pizzaId = res.json('pizza.id') as number;

      // Regra de negócio: pizza vegetariana não pode ter ingrediente não vegetariano
      if (payload.mustBeVegetarian) {
        const ingredients = res.json('pizza.ingredients') as unknown as Ingredient[];
        if (ingredients.some((i) => !i.vegetarian)) vegetarianViolations.add(1);
      }
    }
  });
  sleep(1);

  if (pizzaId === undefined) return;

  group('03. Avaliar pizza', () => {
    const stars = Math.ceil(Math.random() * 5);
    const res = api.post('/api/ratings', { pizza_id: pizzaId, stars }, 'POST /api/ratings', token);
    check(res, {
      'rating: status 201': (r) => r.status === 201,
      'rating: estrelas salvas': (r) => r.json('stars') === stars,
    });
  });
  sleep(1);
}
