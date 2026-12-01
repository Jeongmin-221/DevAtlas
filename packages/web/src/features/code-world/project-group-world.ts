import { PLANET_BIOMES, type SolarProjectGroup } from '../solar-system/solar-model';
import type { CodeWorldModel, WorldCity, WorldCountry } from './world-model';

export function buildProjectGroupWorld(group: SolarProjectGroup, memberWorlds: Array<CodeWorldModel | null>): CodeWorldModel {
  const biome = PLANET_BIOMES[group.anchor.biomeIndex % PLANET_BIOMES.length]!;
  const previews = group.members.map((member, index) => {
    const world = memberWorlds[index];
    const city = world && [...world.cityById.values()].reduce<WorldCity | undefined>(
      (largest, candidate) => !largest || candidate.buildings.length > largest.buildings.length ? candidate : largest,
      undefined,
    );
    const sourceCountry = city ? world?.countryByKey.get(city.countryKey) : undefined;
    return { member, city, sourceCountry, radius: Math.max(44, (city?.radius ?? 0) + 26) };
  });
  const spacing = Math.max(84, Math.max(...previews.map(({ radius }) => radius)) * 1.35, previews.length * 24);
  const countries = previews.map<WorldCountry>(({ member, city, sourceCountry, radius }, index) => {
    const key = member.project.slug;
    const angle = index * 2 * Math.PI / previews.length + Math.PI / 2;
    const x = Math.cos(angle) * spacing;
    const z = Math.sin(angle) * spacing;
    const cities = city ? [projectCity(city, key, x, z)] : [];
    return {
      key, name: member.project.name, seed: sourceCountry?.seed ?? member.planetSeed,
      x, z, radius, cities, railRoutes: [],
      groundColor: sourceCountry?.groundColor ?? biome.land,
      accentColor: sourceCountry?.accentColor ?? biome.accent,
      fileCount: member.fileCount, symbolCount: member.symbolCount,
    };
  });
  const cities = countries.flatMap((country) => country.cities);
  const buildings = cities.flatMap((city) => city.buildings);
  return {
    worldSeed: group.anchor.planetSeed,
    countries,
    countryByKey: new Map(countries.map((country) => [country.key, country])),
    cityById: new Map(cities.map((city) => [city.id, city])),
    buildingByKey: new Map(buildings.map((building) => [building.id, building])),
    flightRoutes: [],
    auxiliaryHiddenCount: 0,
  };
}

// 원본 도시의 로컬 배치와 건물 코드를 그대로 두고, 통합 지도에 놓이는 좌표와 표시 ID만 바꾼다.
function projectCity(city: WorldCity, countryKey: string, worldX: number, worldZ: number): WorldCity {
  const id = `${countryKey}:${city.id}`;
  return {
    ...city, id, countryKey, x: 0, z: 0, worldX, worldZ, busRoutes: [], externalConnections: 0,
    library: {
      ...city.library, id: `library:${id}`, cityId: id, countryKey,
      worldX: worldX + city.library.x, worldZ: worldZ + city.library.z,
    },
    buildings: city.buildings.map((building) => ({
      ...building, id: `${countryKey}:${building.id}`, categoryKey: countryKey, cityId: id,
      worldX: worldX + building.x, worldZ: worldZ + building.z,
    })),
  };
}
