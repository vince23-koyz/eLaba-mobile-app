import {
  normalizePickupCoordinate,
  parseLegacyPickupAddress,
} from '../utils/pickupAddress';

describe('pickup coordinates', () => {
  it('validates and normalizes coordinate ranges', () => {
    expect(
      normalizePickupCoordinate(14.10612349, 123.00000051),
    ).toEqual({ latitude: 14.10612349, longitude: 123.00000051 });
    expect(normalizePickupCoordinate(91, 123)).toBeNull();
    expect(normalizePickupCoordinate(14, -181)).toBeNull();
  });

  it('extracts legacy coordinates without keeping them in the address', () => {
    expect(parseLegacyPickupAddress('12 Main Street\nCoordinates: 14.106123, 123.000001')).toEqual({
      address: '12 Main Street',
      coordinate: { latitude: 14.106123, longitude: 123.000001 },
    });
  });

  it('leaves addresses without a valid legacy pin unchanged', () => {
    expect(parseLegacyPickupAddress('12 Main Street')).toEqual({
      address: '12 Main Street',
      coordinate: null,
    });
  });
});
