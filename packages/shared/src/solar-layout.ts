import type { SolarDisplayPlanet, SolarPlanetSummary } from './schemas.js';

export interface SolarProjectGroup {
  anchor: SolarPlanetSummary;
  name: string;
  members: SolarPlanetSummary[];
}

export function getSolarProjectGroups(planets: SolarPlanetSummary[]): Map<string, SolarProjectGroup> {
  const groups = new Map<string, SolarProjectGroup>();
  const visible = planets.filter(({ project }) => project.config?.hideFromSolarSystem !== true);
  for (const planet of visible) {
    const { slug, config } = planet.project;
    if (config?.solarGroup === slug) {
      const name = typeof config.solarGroupName === 'string' ? config.solarGroupName.trim() : '';
      groups.set(slug, { anchor: planet, name: name || planet.project.name, members: [planet] });
    }
  }
  for (const planet of visible) {
    const groupKey = planet.project.config?.solarGroup;
    if (typeof groupKey === 'string' && groupKey !== planet.project.slug) groups.get(groupKey)?.members.push(planet);
  }
  for (const [slug, group] of groups) {
    if (group.members.length === 1) groups.delete(slug);
  }
  return groups;
}

export function buildSolarDisplayPlanets(planets: SolarPlanetSummary[]): SolarDisplayPlanet[] {
  const groups = getSolarProjectGroups(planets);
  const members = new Set([...groups.values()].flatMap((group) => group.members.slice(1).map((member) => member.projectId)));
  return planets.flatMap<SolarDisplayPlanet>((planet) => {
    if (planet.project.config?.hideFromSolarSystem === true || members.has(planet.projectId)) return [];
    const group = groups.get(planet.project.slug);
    if (!group) return [planet];
    const total = (key: 'fileCount' | 'cityCount' | 'symbolCount') => group.members.reduce((sum, member) => sum + member[key], 0);
    const analyzed = group.members.flatMap((member) => member.lastAnalyzedAt ? [member.lastAnalyzedAt] : []).sort();
    return [{
      ...planet,
      project: { ...planet.project, name: group.name },
      fileCount: total('fileCount'),
      cityCount: total('cityCount'),
      symbolCount: total('symbolCount'),
      countryCount: group.members.length,
      lastAnalyzedAt: analyzed.at(-1) ?? null,
      services: [],
      members: group.members,
    }];
  });
}
