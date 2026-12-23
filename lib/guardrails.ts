/** Pure safety rules. Every path that adds or orders food goes through these. */
import { AppError } from './errors';

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const HIGH_VALUE_LIMIT = 2000;

/** Fails closed: an allergen we don't recognise is an error, never silently dropped. */
export function normalizeAllergens(input: string[]): Allergen[] {
  const out = input.map((raw) => {
    let a = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (!ALLERGENS.includes(a as Allergen)) a = a.replace(/s$/, '');
    if (!ALLERGENS.includes(a as Allergen)) {
      throw new AppError('UNKNOWN_ALLERGEN', `Unknown allergen "${raw}". Supported: ${ALLERGENS.join(', ')}`);
    }
    return a as Allergen;
  });
  return [...new Set(out)];
}

export interface FoodRules { diet: Diet; allergens: string[] }
export interface DishFacts { name: string; veg_type: string; jain_friendly: boolean; allergens: string[] }

/** Returns why a dish is unsafe for this person, or null if it is fine. */
export function violation(user: FoodRules, dish: DishFacts): string | null {
  const hit = dish.allergens.filter((a) => user.allergens.includes(a));
  if (hit.length) return `${dish.name} contains ${hit.join(', ')}, which is on your allergen list`;
  const dietOk = {
    nonveg: true,
    eggetarian: dish.veg_type !== 'nonveg',
    veg: dish.veg_type === 'veg',
    jain: dish.veg_type === 'veg' && dish.jain_friendly,
  }[user.diet];
  return dietOk ? null : `${dish.name} does not fit your ${user.diet} diet`;
}
