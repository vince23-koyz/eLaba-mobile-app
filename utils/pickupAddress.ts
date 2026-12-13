export type PickupCoordinate = {
  latitude: number;
  longitude: number;
};

export function formatPickupCoordinates(coordinate: PickupCoordinate) {
  return `${coordinate.latitude.toFixed(6)}, ${coordinate.longitude.toFixed(6)}`;
}

export function normalizePickupCoordinate(
  latitude: unknown,
  longitude: unknown,
): PickupCoordinate | null {
  const parseCoordinate = (value: unknown) => {
    if (typeof value === 'number') {
      return value;
    }
    if (typeof value === 'string' && value.trim()) {
      return Number(value);
    }
    return Number.NaN;
  };
  const parsedLatitude = parseCoordinate(latitude);
  const parsedLongitude = parseCoordinate(longitude);

  if (
    !Number.isFinite(parsedLatitude) ||
    !Number.isFinite(parsedLongitude) ||
    parsedLatitude < -90 ||
    parsedLatitude > 90 ||
    parsedLongitude < -180 ||
    parsedLongitude > 180
  ) {
    return null;
  }

  return { latitude: parsedLatitude, longitude: parsedLongitude };
}

export function parseLegacyPickupAddress(address: string) {
  const match = /(?:\r?\n)\s*Coordinates:\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\s*$/i.exec(address);
  if (!match) {
    return { address, coordinate: null as PickupCoordinate | null };
  }

  const coordinate = normalizePickupCoordinate(match[1], match[2]);
  if (!coordinate) {
    return { address, coordinate: null };
  }

  return {
    address: address.slice(0, match.index).trimEnd(),
    coordinate,
  };
}
