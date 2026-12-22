import type {
  EstatePointFeature,
  MultiPolygonGeometry,
  MunicipalWardFeature,
} from "../types/registry";

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function pointInMultiPolygon(
  lon: number,
  lat: number,
  geom: MultiPolygonGeometry
): boolean {
  for (const poly of geom.coordinates) {
    if (!poly.length) continue;
    // Outer ring check
    if (!pointInRing(lon, lat, poly[0])) continue;
    // Exclude holes
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      if (pointInRing(lon, lat, poly[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export function findWardContainingPoint(
  lon: number,
  lat: number,
  wards: MunicipalWardFeature[]
): MunicipalWardFeature | null {
  for (const ward of wards) {
    // Fast proximity guard (~0.18 deg) before ring ray-cast
    if (
      Math.abs(ward.properties.centroid_lon - lon) > 0.25 ||
      Math.abs(ward.properties.centroid_lat - lat) > 0.25
    ) {
      continue;
    }
    if (pointInMultiPolygon(lon, lat, ward.geometry)) {
      return ward;
    }
  }
  return null;
}

export function findEstatesInsideWard(
  ward: MunicipalWardFeature,
  estates: EstatePointFeature[]
): EstatePointFeature[] {
  const hits: EstatePointFeature[] = [];
  for (const estate of estates) {
    if (!estate.geometry) continue;
    const [lon, lat] = estate.geometry.coordinates;
    if (
      Math.abs(ward.properties.centroid_lon - lon) > 0.25 ||
      Math.abs(ward.properties.centroid_lat - lat) > 0.25
    ) {
      continue;
    }
    if (pointInMultiPolygon(lon, lat, ward.geometry)) {
      hits.push(estate);
    }
  }
  return hits;
}
