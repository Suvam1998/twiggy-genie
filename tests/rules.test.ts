import { describe, expect, it } from 'vitest';
import { isOpen } from '../lib/geo';
import { normalizeAllergens, violation } from '../lib/guardrails';
import { statusAt } from '../lib/service';
import { isVague, isYes, noConstraints, readConstraints } from '../lib/intent';

const dish = { name: 'X', veg_type: 'veg', jain_friendly: false, allergens: ['dairy'] };

describe('guardrails', () => {
  it('blocks allergens whatever the diet', () => {
    expect(violation({ diet: 'nonveg', allergens: ['dairy'] }, dish)).toMatch('dairy');
  });
  it('applies each diet', () => {
    const egg = { ...dish, veg_type: 'egg', allergens: [] };
    expect(violation({ diet: 'veg', allergens: [] }, egg)).not.toBeNull();
    expect(violation({ diet: 'eggetarian', allergens: [] }, egg)).toBeNull();
    expect(violation({ diet: 'jain', allergens: [] }, { ...dish, allergens: [] })).not.toBeNull();
  });
  it('normalizes allergen spellings and rejects unknown ones', () => {
    expect(normalizeAllergens(['Peanuts', 'tree nuts', 'soy'])).toEqual(['peanut', 'tree_nut', 'soy']);
    expect(() => normalizeAllergens(['sesame'])).toThrow();
  });
});

describe('opening hours', () => {
  it('handles hours that cross midnight (IST)', () => {
    process.env.ENFORCE_OPEN_HOURS = 'true';
    const late = { is_open: true, open_hours: '18:00-02:00' };
    expect(isOpen(late, new Date('2026-12-23T19:30:00Z'))).toBe(true); // 01:00 IST
    expect(isOpen(late, new Date('2026-12-23T06:30:00Z'))).toBe(false); // 12:00 IST
    delete process.env.ENFORCE_OPEN_HOURS;
  });
});

describe('order simulator', () => {
  it('moves through the lifecycle', () => {
    process.env.SIM_SPEED = '1';
    const at = (m: number) => statusAt(m * 60000, 20, 35);
    expect([0, 1, 3, 20, 35].map(at)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
  });
});

describe('reading the user', () => {
  const read = (t: string) => readConstraints(t, noConstraints());
  it('picks up limits, diet and allergies from the brief example', () => {
    const c = read("order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian");
    expect(c).toMatchObject({ maxTotal: 300, maxEta: 30, diet: 'veg', allergens: ['peanut'] });
  });
  it('handles lists, "free" phrasing and unknown allergies', () => {
    expect(read('no peanuts or soy please').allergens.sort()).toEqual(['peanut', 'soy']);
    expect(read('jain food, gluten free')).toMatchObject({ diet: 'jain', allergens: ['gluten'] });
    expect(read('I am allergic to sesame').unverifiable).toEqual(['sesame']);
    expect(read('I am not vegetarian').diet).toBeUndefined();
    expect(read('300 ke andar kuch').maxTotal).toBe(300);
  });
  it('spots requests too vague to act on', () => {
    for (const t of ['something nice', 'Order something good please', 'kuch accha']) expect(isVague(t), t).toBe(true);
    for (const t of ['something spicy', 'order something nice under 300', 'a dessert', 'make it two']) expect(isVague(t), t).toBe(false);
  });
  it('accepts only a whole-message yes', () => {
    for (const t of ['yes', 'Yes, place the order', 'haan kar do', 'ok confirm']) expect(isYes(t), t).toBe(true);
    for (const t of ['yes but make it two', 'no', 'ok', 'yes?', 'do not place the order']) expect(isYes(t), t).toBe(false);
  });
});
