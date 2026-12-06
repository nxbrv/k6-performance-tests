import { Counter, Trend } from 'k6/metrics';

/** Métricas de negócio, além das métricas HTTP padrão do k6. */
export const pizzaRecommendationDuration = new Trend('pizza_recommendation_duration', true);
export const pizzasRecommended = new Counter('pizzas_recommended');
export const vegetarianViolations = new Counter('vegetarian_violations');
