import { describe, expect, it } from 'vitest';
import type { ExternalService, SolarPlanetSummary, SolarSystemOverview } from '@devatlas/shared';
import {
  buildPlanetSatellites,
  buildSolarSystemRenderModels,
  computePlanetRadius,
} from '../src/features/solar-system/solar-model.js';

function makeService(id: string, name: string, category: ExternalService['category']): ExternalService {
  return {
    id,
    projectId: 'prj_1',
    name,
    category,
    role: `${name} role`,
    docsUrl: null,
    detectionSource: 'manual',
    evidence: [],
    relatedNodeKeys: [],
    createdAt: '2026-11-26T00:00:00Z',
    updatedAt: '2026-11-26T00:00:00Z',
  };
}

function makePlanet(services: ExternalService[]): SolarPlanetSummary {
  return {
    projectId: 'prj_1',
    planetSeed: 123456,
    orbitIndex: 1,
    orbitRadius: 24,
    angleRad: 0.75,
    biomeIndex: 2,
    project: {
      id: 'prj_1',
      slug: 'devatlas',
      name: 'DevAtlas',
      description: 'Test project',
      sourceType: 'local',
      rootPath: '/srv/devatlas',
      gitRemoteUrl: null,
      defaultBranch: 'main',
      createdAt: '2026-11-26T00:00:00Z',
      updatedAt: '2026-11-26T00:00:00Z',
    },
    fileCount: 48,
    countryCount: 5,
    cityCount: 12,
    symbolCount: 220,
    lastAnalyzedAt: '2026-11-26T00:00:00Z',
    services,
  };
}

describe('Solar System & External Service Satellites model', () => {
  it('applies logarithmic radius clamping so huge and tiny projects stay visually balanced', () => {
    const tiny = computePlanetRadius(0);
    const medium = computePlanetRadius(50);
    const huge = computePlanetRadius(50000);

    expect(tiny).toBeGreaterThanOrEqual(1.05);
    expect(medium).toBeGreaterThan(tiny);
    expect(huge).toBeGreaterThanOrEqual(medium);
    expect(huge).toBeLessThanOrEqual(2.35);
  });

  it('renders individual satellites when count <= threshold and groups by category when count > threshold', () => {
    const fourServices: ExternalService[] = [
      makeService('openai', 'OpenAI API', 'ai'),
      makeService('gemini', 'Google Gemini', 'ai'),
      makeService('firebase', 'Firebase', 'data'),
      makeService('stripe', 'Stripe', 'payment'),
    ];
    const individual = buildPlanetSatellites('prj_1', fourServices, 3.0, 4);
    expect(individual).toHaveLength(4);
    expect(individual.every((s) => !s.isGroup)).toBe(true);

    const fiveServices: ExternalService[] = [
      ...fourServices,
      makeService('supabase', 'Supabase', 'data'),
    ];
    const grouped = buildPlanetSatellites('prj_1', fiveServices, 3.0, 4);
    // ai(2), data(2), payment(1) => 3개의 위성 노드 (ai/data는 그룹 위성, payment는 단일 위성)
    expect(grouped).toHaveLength(3);
    const dataGroup = grouped.find((s) => s.category === 'data')!;
    expect(dataGroup.isGroup).toBe(true);
    expect(dataGroup.services).toHaveLength(2);
    expect(dataGroup.label).toContain('(2)');
  });

  it('builds deterministic planet positions and orbits from persisted placement data', () => {
    const overview: SolarSystemOverview = {
      satelliteGroupThreshold: 4,
      planets: [makePlanet([makeService('openai', 'OpenAI API', 'ai')])],
    };
    const models = buildSolarSystemRenderModels(overview);
    expect(models).toHaveLength(1);
    const m = models[0]!;
    expect(m.x).toBeCloseTo(Math.cos(0.75) * 24, 5);
    expect(m.z).toBeCloseTo(Math.sin(0.75) * 24, 5);
    expect(m.satellites).toHaveLength(1);
    expect(m.civilizationTier).toBeGreaterThanOrEqual(1);
  });
});
