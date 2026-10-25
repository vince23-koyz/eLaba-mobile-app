import {
  getServiceMaxKg,
  getServicePriceForWeight,
  getServicePriceTiers,
} from '../utils/servicePricing';

const fullService = {
  price: 185,
  max_kg: 9,
  price_tiers: [
    { max_kg: 7, price: 185 },
    { max_kg: 8, price: 215 },
    { max_kg: 9, price: 245 },
  ],
};

describe('weight-based service pricing', () => {
  it('uses the configured price band at each threshold', () => {
    expect(getServicePriceForWeight(fullService, 1)).toBe(185);
    expect(getServicePriceForWeight(fullService, 7)).toBe(185);
    expect(getServicePriceForWeight(fullService, 8)).toBe(215);
    expect(getServicePriceForWeight(fullService, 9)).toBe(245);
  });

  it('uses a service-specific maximum and defaults legacy services to 9 kg', () => {
    expect(getServiceMaxKg({ ...fullService, max_kg: 8 })).toBe(8);
    expect(getServiceMaxKg({ price: 100 })).toBe(9);
  });

  it('limits the selectable weight to the service pricing tiers', () => {
    expect(getServiceMaxKg({
      price: 185,
      price_tiers: [{ max_kg: 7, price: 185 }],
    })).toBe(7);
    expect(getServiceMaxKg({
      ...fullService,
      max_kg: 9,
      price_tiers: [{ max_kg: 7, price: 185 }],
    })).toBe(7);
  });

  it('parses tiers returned as JSON text and keeps legacy fixed pricing', () => {
    expect(getServicePriceTiers({
      price: 185,
      price_tiers: JSON.stringify(fullService.price_tiers),
    })).toEqual(fullService.price_tiers);
    expect(getServicePriceForWeight({ price: 100 }, 5)).toBe(100);
  });
});
