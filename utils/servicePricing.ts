export type ServicePriceTier = {
  max_kg: number;
  price: number;
};

export type WeightPricedService = {
  price: number;
  max_kg?: number | string | null;
  price_tiers?: ServicePriceTier[] | string | null;
};

export const getServicePriceTiers = (service?: WeightPricedService | null): ServicePriceTier[] => {
  if (!service?.price_tiers) return [];
  if (Array.isArray(service.price_tiers)) return service.price_tiers;
  try {
    const tiers: unknown = JSON.parse(service.price_tiers);
    return Array.isArray(tiers) ? tiers : [];
  } catch (error) {
    console.error('Invalid service price tiers:', error);
    return [];
  }
};

export const getServiceMaxKg = (service?: WeightPricedService | null): number => {
  const configuredMaxKg = Number(service?.max_kg);
  const hasConfiguredMaxKg = Number.isInteger(configuredMaxKg) && configuredMaxKg >= 1 && configuredMaxKg <= 9;
  const tierMaxKg = getServicePriceTiers(service).reduce((maxKg, tier) => {
    const tierMax = Number(tier.max_kg);
    return Number.isInteger(tierMax) && tierMax >= 1 && tierMax <= 9
      ? Math.max(maxKg, tierMax)
      : maxKg;
  }, 0);

  if (hasConfiguredMaxKg && tierMaxKg > 0) {
    return Math.min(configuredMaxKg, tierMaxKg);
  }
  if (hasConfiguredMaxKg) {
    return configuredMaxKg;
  }
  return tierMaxKg || 9;
};

export const getServicePriceForWeight = (
  service: WeightPricedService | undefined,
  weightKg: number,
): number => {
  const tiers = getServicePriceTiers(service);
  if (!tiers.length) return Number(service?.price || 0);
  const tier = tiers.find(item => weightKg <= Number(item.max_kg));
  return tier ? Number(tier.price) : 0;
};
