/**
 * Deterministic reading of the user's own words. Restrictions found here can only make the
 * rules stricter, and a "yes" is recognised by code, never by the model.
 */
import { ALLERGENS, type Allergen, type Diet } from './guardrails';

export interface Constraints {
  allergens: Allergen[];
  diet?: Diet;
  maxTotal?: number;
  maxEta?: number;
  unverifiable: string[];
}

export const noConstraints = (): Constraints => ({ allergens: [], unverifiable: [] });

const ALLERGEN_WORDS: Record<Allergen, string> = {
  dairy: 'dairy|milk|lactose',
  gluten: 'gluten|wheat',
  soy: 'soy|soya',
  peanut: 'peanuts?|groundnuts?',
  tree_nut: 'tree[ _-]?nuts?|cashews?|almonds?|walnuts?|pistachios?',
  egg: 'eggs?',
  shellfish: 'shellfish|prawns?|shrimps?|crab',
};

const STRICTNESS: Diet[] = ['nonveg', 'eggetarian', 'veg', 'jain'];
export const stricterDiet = (a: Diet, b?: Diet): Diet =>
  b && STRICTNESS.indexOf(b) > STRICTNESS.indexOf(a) ? b : a;

export function readConstraints(text: string, previous: Constraints): Constraints {
  const t = text.toLowerCase().replace(/’/g, "'").replace(/,(?=\d{3})/g, '');
  const next: Constraints = { ...previous, allergens: [...previous.allergens], unverifiable: [...previous.unverifiable] };

  // "no peanuts or soy", "allergic to dairy and gluten", "gluten free", "egg allergy"
  const lists = [...t.matchAll(/(?:allergic to|allergy to|no|without|free of|avoid|can't eat|cannot eat)\s+([a-z _,-]{2,60})/g)]
    .map((m) => m[1]);
  for (const [allergen, words] of Object.entries(ALLERGEN_WORDS) as [Allergen, string][]) {
    const inList = lists.some((l) => new RegExp(`^(?:[a-z_-]+(?:, ?| and | or | ))?\\b(?:${words})\\b`).test(l));
    const suffix = new RegExp(`\\b(?:${words})(?:[ -]free| allergy)\\b`).test(t);
    if ((inList || suffix) && !next.allergens.includes(allergen)) next.allergens.push(allergen);
  }
  for (const m of t.matchAll(/allerg(?:ic to|y to)\s+([a-z]+)/g)) {
    const word = m[1];
    const known = Object.values(ALLERGEN_WORDS).some((w) => new RegExp(`^(?:${w})$`).test(word));
    if (!known && !['tree', 'the', 'any'].includes(word) && !next.unverifiable.includes(word)) next.unverifiable.push(word);
  }

  const diet = t.match(/\b(?:i am|i'm|im|we are|we're|main)\s+(?:a\s+|strictly\s+|pure\s+)?(jain|vegetarian|veg|vegan|eggetarian)\b/)?.[1]
    ?? (/\bjain (?:food|lunch|dinner|meal|khana)\b/.test(t) ? 'jain' : undefined)
    ?? (/\b(?:vegetarian|pure veg)\b/.test(t) && !/non[- ]?veg|not (?:a )?vegetarian/.test(t) ? 'veg' : undefined);
  if (diet) {
    const mapped: Diet = diet === 'jain' ? 'jain' : diet === 'eggetarian' ? 'eggetarian' : 'veg';
    next.diet = next.diet ? stricterDiet(next.diet, mapped) : mapped;
  }

  const money = t.match(/\b(?:under|below|within|less than|max(?:imum)?|up ?to|budget(?: of| is)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|km))/)
    ?? t.match(/(?:₹|rs\.?\s*)?(\d{2,6})\s*(?:rupees\s*)?(?:ke andar|se kam|tak)\b/);
  if (money) next.maxTotal = Number(money[1]);

  const eta = t.match(/\b(?:in|within|under)\s+(\d{1,3})\s*(?:min|mins|minutes)\b/) ?? t.match(/(\d{1,3})\s*(?:min|minute)s? (?:mein|me)\b/);
  if (eta) next.maxEta = Number(eta[1]);

  return next;
}

/** The whole message must be an approval. "yes but make it two" is an edit, not a yes. */
export function isYes(text: string): boolean {
  return /^\s*(?:(?:yes|yep|yeah|yup|sure|ok|okay|haan|haa|ha|ji)[\s,.!]*)?(?:yes|yep|yeah|yup|confirm(?:ed)?(?: (?:it|the order))?|go ahead|do it|place (?:it|the order|my order|order)|order (?:it|now)|haan(?: ji)?|haanji|kar do|order kar do|mangwa do)(?:[\s,]*(?:please|pls|bhai))?[\s.!]*$/i.test(text);
}

/** A request that names no food, taste or meal. Genie asks one question instead of choosing. */
export function isVague(text: string): boolean {
  return /^\s*(?:(?:please )?(?:order|get|give|send|i want|i'd like)(?: me)? )?(?:(?:something|anything)(?: (?:nice|good|tasty|yummy|to eat))?|kuch (?:bhi|accha|achha|acha)(?: (?:khane ko|chahiye|mangwa do))?)(?: please| pls)?[\s.!?]*$/i.test(text);
}
