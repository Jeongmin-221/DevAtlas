import type {
  ExternalService,
  ExternalServiceCategory,
  SolarPlanetSummary,
  SolarSystemOverview,
} from '@devatlas/shared';

export interface SatelliteNode {
  id: string;
  projectId: string;
  label: string;
  category: ExternalServiceCategory;
  color: string;
  isGroup: boolean;
  services: ExternalService[];
  orbitRadius: number;
  initialAngle: number;
  orbitTilt: number;
}

export type CelestialArchetype =
  | 'terrestrial'
  | 'ringed_giant'
  | 'gas_giant'
  | 'ice_giant'
  | 'desert'
  | 'silicate';

export interface PlanetBiomePalette {
  name: string;
  archetype: CelestialArchetype;
  ocean: string;
  land: string;
  mountain: string;
  forest: string;
  accent: string;
  atmosphere: string;
  hasClouds: boolean;
  hasRing: boolean;
  ringColor?: string;
}

export interface SolarPlanetRenderModel {
  summary: SolarPlanetSummary;
  x: number;
  z: number;
  radius: number;
  biome: PlanetBiomePalette;
  civilizationTier: 0 | 1 | 2 | 3;
  satellites: SatelliteNode[];
}

export const SERVICE_CATEGORY_META: Record<
  ExternalServiceCategory,
  { label: string; shortLabel: string; color: string }
> = {
  ai: { label: 'AI', shortLabel: 'AI 위성', color: '#a78bfa' },
  data: { label: '데이터', shortLabel: '데이터 위성', color: '#38bdf8' },
  auth: { label: '인증', shortLabel: '인증 위성', color: '#34d399' },
  payment: { label: '결제', shortLabel: '결제 위성', color: '#fbbf24' },
  ads: { label: '광고', shortLabel: '광고 위성', color: '#fb7185' },
  infra: { label: '인프라', shortLabel: '인프라 위성', color: '#60a5fa' },
  other: { label: '기타', shortLabel: '외부 위성', color: '#94a3b8' },
};

// 커스텀 로우폴리 조각 행성 6종 바이옴 (선명한 플랫 셰이딩 대륙·바다·고리·설산·크리스탈)
export const PLANET_BIOMES: PlanetBiomePalette[] = [
  {
    name: 'Emerald Oasis',
    archetype: 'terrestrial',
    ocean: '#2382b8',
    land: '#55b868',
    mountain: '#7c8b99',
    forest: '#2d8a56',
    accent: '#6ee7b7',
    atmosphere: '#67c8ff',
    hasClouds: true,
    hasRing: false,
  },
  {
    name: 'Aurelia Ringed',
    archetype: 'ringed_giant',
    ocean: '#d9964e',
    land: '#f0c47a',
    mountain: '#b86c3b',
    forest: '#e3a85b',
    accent: '#fde68a',
    atmosphere: '#ffd08a',
    hasClouds: false,
    hasRing: true,
    ringColor: '#ebd09e',
  },
  {
    name: 'Coral Isles',
    archetype: 'gas_giant',
    ocean: '#1f7a9c',
    land: '#e8966b',
    mountain: '#b86252',
    forest: '#5fb07a',
    accent: '#fda4af',
    atmosphere: '#ffae8a',
    hasClouds: true,
    hasRing: false,
  },
  {
    name: 'Glacio Crystal',
    archetype: 'ice_giant',
    ocean: '#1e5fa8',
    land: '#bfe6f7',
    mountain: '#74b8e6',
    forest: '#4fa3d9',
    accent: '#7dd3fc',
    atmosphere: '#70d6ff',
    hasClouds: true,
    hasRing: true,
    ringColor: '#9be0ff',
  },
  {
    name: 'Terracotta Mesa',
    archetype: 'desert',
    ocean: '#a64b2a',
    land: '#df7a47',
    mountain: '#7a3322',
    forest: '#f0a663',
    accent: '#fdba74',
    atmosphere: '#ff9c66',
    hasClouds: false,
    hasRing: false,
  },
  {
    name: 'Amethyst Spire',
    archetype: 'silicate',
    ocean: '#394680',
    land: '#8c7ec7',
    mountain: '#c3b8eb',
    forest: '#63569e',
    accent: '#c4b5fd',
    atmosphere: '#b79cff',
    hasClouds: true,
    hasRing: false,
  },
];

/**
 * 로그 스케일 + 상하한 정규화로 행성 크기를 계산해
 * 태양 대비 균형 잡힌 천체 비율을 유지한다.
 */
export function computePlanetRadius(fileCount: number): number {
  const raw = 1.05 + Math.log2(Math.max(0, fileCount) + 2) * 0.19;
  return Math.round(Math.min(2.35, Math.max(1.05, raw)) * 100) / 100;
}

export function computeCivilizationTier(summary: SolarPlanetSummary): 0 | 1 | 2 | 3 {
  if (summary.fileCount === 0) return 0;
  if (summary.fileCount < 25) return 1;
  if (summary.fileCount < 150) return 2;
  return 3;
}

/**
 * 외부 서비스 수와 중앙 그룹화 임계값(threshold)에 따라
 * 개별 위성 또는 기능별 그룹 위성 목록을 생성한다.
 */
export function buildPlanetSatellites(
  projectId: string,
  services: ExternalService[],
  planetRadius: number,
  threshold: number,
): SatelliteNode[] {
  if (services.length === 0) return [];

  const shouldGroup = services.length > threshold;

  if (!shouldGroup) {
    return services.map((svc, idx) => {
      const meta = SERVICE_CATEGORY_META[svc.category] ?? SERVICE_CATEGORY_META.other;
      return {
        id: `sat:${svc.id}`,
        projectId,
        label: svc.name,
        category: svc.category,
        color: meta.color,
        isGroup: false,
        services: [svc],
        orbitRadius: planetRadius + 1.55,
        initialAngle: (idx / services.length) * Math.PI * 2,
        orbitTilt: ((idx % 2) === 0 ? 1 : -1) * 0.05,
      };
    });
  }

  // 기능별(category) 그룹화 (시각적 과밀 방지를 위해 3D 궤도 위성은 최대 4개로 통합)
  const byCategory = new Map<ExternalServiceCategory, ExternalService[]>();
  for (const svc of services) {
    const list = byCategory.get(svc.category) ?? [];
    list.push(svc);
    byCategory.set(svc.category, list);
  }

  const sortedEntries = Array.from(byCategory.entries()).sort((a, b) => b[1].length - a[1].length);
  const consolidated: Array<{ category: ExternalServiceCategory; services: ExternalService[]; labelOverride?: string }> = [];

  if (sortedEntries.length <= 4) {
    for (const [category, groupServices] of sortedEntries) {
      consolidated.push({ category, services: groupServices });
    }
  } else {
    for (const [category, groupServices] of sortedEntries.slice(0, 3)) {
      consolidated.push({ category, services: groupServices });
    }
    const overflow = sortedEntries.slice(3).flatMap(([, list]) => list);
    consolidated.push({
      category: 'other',
      services: overflow,
      labelOverride: `기타 서비스 (${overflow.length})`,
    });
  }

  return consolidated.map(({ category, services: groupServices, labelOverride }, idx) => {
    const meta = SERVICE_CATEGORY_META[category] ?? SERVICE_CATEGORY_META.other;
    const isGroup = groupServices.length > 1 || Boolean(labelOverride);
    return {
      id: `sat-group:${projectId}:${category}:${idx}`,
      projectId,
      label: labelOverride ?? (isGroup ? `${meta.shortLabel} (${groupServices.length})` : groupServices[0]!.name),
      category,
      color: meta.color,
      isGroup,
      services: groupServices,
      orbitRadius: planetRadius + 1.62,
      initialAngle: (idx / consolidated.length) * Math.PI * 2,
      orbitTilt: ((idx % 2) === 0 ? 1 : -1) * 0.05,
    };
  });
}

export function buildSolarSystemRenderModels(overview: SolarSystemOverview): SolarPlanetRenderModel[] {
  return overview.planets.map((summary) => {
    const radius = computePlanetRadius(summary.fileCount);
    const x = Math.cos(summary.angleRad) * summary.orbitRadius;
    const z = Math.sin(summary.angleRad) * summary.orbitRadius;
    const biome = PLANET_BIOMES[summary.biomeIndex % PLANET_BIOMES.length]!;
    const satellites = buildPlanetSatellites(
      summary.projectId,
      summary.services,
      radius,
      overview.satelliteGroupThreshold,
    );
    return {
      summary,
      x,
      z,
      radius,
      biome,
      civilizationTier: computeCivilizationTier(summary),
      satellites,
    };
  });
}
