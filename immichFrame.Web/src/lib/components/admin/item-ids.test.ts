import { describe, expect, it } from 'vitest';
import { itemKey, nameHas, uniqueBy } from './item-ids';

const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('item ids', () => {
	// REGRESSION: "Beach" and "beach" were one row key, and the Tags sheet didn't open.
	it('tells tags apart by case, but not IDs', () => {
		expect(itemKey('Beach')).not.toBe(itemKey('beach'));
		expect(itemKey(id.toUpperCase())).toBe(id);
	});

	it('drops an album listed twice', () => {
		const same = (s: string) => s;
		expect(uniqueBy([id, id.toUpperCase(), 'x'], same)).toEqual([id, 'x']);
		expect(uniqueBy(['Beach', 'beach', 'Beach'], same)).toEqual(['Beach', 'beach']);
	});

	// REGRESSION: "ete" found nothing beside an album called "Été".
	it('finds a name typed without its accents or capitals', () => {
		expect(nameHas('Été 2024', 'ete')).toBe(true);
		expect(nameHas('Noël à Paris', ' noel a p ')).toBe(true);
		expect(nameHas('Ete', 'été')).toBe(true);
		expect(nameHas('Été', 'noel')).toBe(false);
		expect(nameHas('Été', '  ')).toBe(true);
	});
});
