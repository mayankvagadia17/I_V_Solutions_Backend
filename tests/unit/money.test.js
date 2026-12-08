const { toPaise, formatINR, formatIndian } = require('../../src/utils/money');

test('money helpers', () => {
  expect(toPaise('1234.56')).toBe(123456);
  expect(toPaise(0.1 + 0.2)).toBe(30);
  expect(() => toPaise('abc')).toThrow();
  expect(formatINR(12345678)).toBe('₹1,23,456.78');
  expect(formatIndian(1000000000)).toBe('1,00,00,000.00');
});

describe('chargePaise (nearest rupee, half up)', () => {
  const { chargePaise, percentToBps } = require('../../src/utils/money');

  it.each([
    [4523000, 150, 67800], // ₹45,230 × 1.5% = ₹678.45 → ₹678
    [410000, 150, 6200], // ₹4,100 × 1.5% = ₹61.50 → ₹62 (half up)
    [10000, 50, 100], // ₹100 × 0.5% = ₹0.50 → ₹1 (half up)
    [9900, 50, 0], // ₹99 × 0.5% = ₹0.495 → ₹0
    [3875050, 175, 67800], // ₹38,750.50 × 1.75% = ₹678.13 → ₹678
    [100000, 0, 0], // 0% card
    [100000, 10000, 100000], // 100%
  ])('%i paise at %i bps → %i paise', (amount, bps, expected) => {
    expect(chargePaise(amount, bps)).toBe(expected);
  });

  it('rejects bad input', () => {
    expect(() => chargePaise(0, 150)).toThrow(RangeError);
    expect(() => chargePaise(100.5, 150)).toThrow(RangeError);
    expect(() => chargePaise(100, 10001)).toThrow(RangeError);
    expect(() => chargePaise(100, 1.5)).toThrow(RangeError);
  });

  it('converts percent to basis points with at most 2 decimals', () => {
    expect(percentToBps('1.75')).toBe(175);
    expect(percentToBps(1.5)).toBe(150);
    expect(percentToBps(0)).toBe(0);
    expect(() => percentToBps('1.555')).toThrow(RangeError);
    expect(() => percentToBps('abc')).toThrow(RangeError);
  });
});
