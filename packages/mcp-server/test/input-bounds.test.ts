import { describe, expect, it } from 'vitest';
import { inputSchema as findSchema } from '../src/tools/find-bank-location.js';
import { inputSchema as ratesSchema } from '../src/tools/get-interest-rates.js';

/** Message text for the first issue, or undefined when the input is accepted. */
function rejection(schema: typeof findSchema | typeof ratesSchema, input: unknown) {
  const parsed = schema.safeParse(input);
  return parsed.success ? undefined : parsed.error.issues.map((i) => i.message).join(' | ');
}

describe('hk_find_bank_location input bounds (#49)', () => {
  it.each([
    [{ near: { lat: 90, lon: 180 } }, true],
    [{ near: { lat: -90, lon: -180 } }, true],
    [{ near: { lat: 90.01, lon: 0 } }, false],
    [{ near: { lat: 999, lon: -999 } }, false],
    [{ near: { lat: 0, lon: -180.5 } }, false],
    [{ near: { lat: 22.3, lon: 114.1 }, radius_km: 100 }, true],
    [{ near: { lat: 22.3, lon: 114.1 }, radius_km: 101 }, false],
    [{ limit: 100 }, true],
    [{ limit: 101 }, false],
    [{ limit: 100000 }, false],
    [{ place: 'a'.repeat(100) }, true],
    [{ place: 'a'.repeat(101) }, false],
    [{ place_label: 'a'.repeat(101) }, false],
    [{ district: 'a'.repeat(101) }, false],
    [{ bank: 'a'.repeat(101) }, false],
    [{ currency: 'a'.repeat(101) }, false],
    [{ districts: Array<string>(18).fill('eastern') }, true],
    [{ districts: Array<string>(19).fill('eastern') }, false],
  ])('%j accepted=%s', (input, accepted) => {
    expect(findSchema.safeParse(input).success).toBe(accepted);
  });

  it('trims free text before measuring it', () => {
    const parsed = findSchema.parse({ place: `  ${'a'.repeat(100)}  ` });
    expect(parsed.place).toHaveLength(100);
  });

  it('rejects an oversized place without echoing it back', () => {
    const message = rejection(findSchema, { place: 'SECRET'.repeat(8000) });
    expect(message).toBeDefined();
    expect(message).not.toContain('SECRET');
    expect((message ?? '').length).toBeLessThan(200);
  });

  it('rejects out-of-range coordinates with a short message that omits the value', () => {
    const message = rejection(findSchema, { near: { lat: 987654, lon: 0 } });
    expect(message).toBeDefined();
    expect(message).not.toContain('987654');
  });
});

describe('hk_get_interest_rates input bounds (#49)', () => {
  it('rejects an unknown argument instead of silently dropping it', () => {
    expect(ratesSchema.safeParse({ rate_type: 'hibor', tenure: '3m' }).success).toBe(false);
    expect(ratesSchema.safeParse({ rate_type: 'hibor', tenor: '3m' }).success).toBe(true);
  });

  it('bounds from/to to 10 characters', () => {
    expect(ratesSchema.safeParse({ rate_type: 'hibor', from: '2026-01-01' }).success).toBe(true);
    expect(ratesSchema.safeParse({ rate_type: 'hibor', from: 'x'.repeat(50000) }).success).toBe(
      false,
    );
    expect(ratesSchema.safeParse({ rate_type: 'hibor', to: '2026-1-1' }).success).toBe(false);
  });
});
