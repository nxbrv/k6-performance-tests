import { SharedArray } from 'k6/data';

export interface PizzaRestrictions {
  profile: string;
  maxCaloriesPerSlice: number;
  mustBeVegetarian: boolean;
  excludedIngredients: string[];
  excludedTools: string[];
  maxNumberOfToppings: number;
  minNumberOfToppings: number;
}

/**
 * SharedArray carrega o arquivo uma única vez e compartilha a memória entre os VUs.
 * O caminho é relativo a este arquivo.
 */
export const restrictions = new SharedArray<PizzaRestrictions>('pizza-restrictions', () =>
  JSON.parse(open('../data/pizza-restrictions.json')),
);

export function randomItem<T>(items: ArrayLike<T>): T {
  return items[Math.floor(Math.random() * items.length)];
}
