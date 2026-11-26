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

export interface PlanetBiomePalette {
  name: string;
  ocean: string;
  land: string;
  mountain: string;
  forest: string;
  accent: string;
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

// Astroneer & The Universim에서 영감을 받은 구분력 높은 6종 로우폴리 행성 바이옴
export const PLANET_BIOMES: PlanetBiomePalette[] = [
  { name: 'Sylva Meadow', ocean: '#3b82a6', land: '#7db87e', mountain: '#98a69a', forest: '#4d8a5e', accent: '#6ee7b7' },
  { name: 'Calidor Terracotta', ocean: '#4a7d91', land: '#d99b6c', mountain: '#b87654', forest: '#7a9e68', accent: '#fdba74' },
  { name: 'Glacio Alpine', ocean: '#4d7da8', land: '#c8dce8', mountain: '#8ea8bd', forest: '#5d8a87', accent: '#93c5fd' },
  { name: 'Vesania Pastel', ocean: '#5c6ea8', land: '#9db89c', mountain: '#9c8db8', forest: '#5f8f79', accent: '#c4b5fd' },
  { name: 'Novus Savanna', ocean: '#3c8c9c', land: '#c9bd7f', mountain: '#a89268', forest: '#6e9962', accent: '#fde047' },
  { name: 'Desolo Coral', ocean: '#477694', land: '#d49a9a', mountain: '#9e7c85', forest: '#6f9c88', accent: '#fda4af' },
];

/**
 * 로그 스케일 + 상하한 정규화로 행성 크기를 계산해
 * 초대형 프로젝트가 전체 태양계 화면을 지배하지 않도록 제어한다.
 */
export function computePlanetRadius(fileCount: number): number {
  const raw = 1.85 + Math.log2(Math.max(0, fileCount) + 2) * 0.34;
  return Math.round(Math.min(4.1, Math.max(1.85, raw)) * 100) / 100;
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
        orbitRadius: planetRadius + 2.1 + (idx % 2) * 0.85,
        initialAngle: (idx / services.length) * Math.PI * 2,
        orbitTilt: ((idx % 3) - 1) * 0.16,
      };
    });
  }

  // 기능별(category) 그룹화
  const byCategory = new Map<ExternalServiceCategory, ExternalService[]>();
  for (const svc of services) {
    const list = byCategory.get(svc.category) ?? [];
    list.push(svc);
    byCategory.set(svc.category, list);
  }

  const entries = Array.from(byCategory.entries());
  return entries.map(([category, groupServices], idx) => {
    const meta = SERVICE_CATEGORY_META[category] ?? SERVICE_CATEGORY_META.other;
    const isGroup = groupServices.length > 1;
    return {
      id: `sat-group:${projectId}:${category}`,
      projectId,
      label: isGroup ? `${meta.shortLabel} (${groupServices.length})` : groupServices[0]!.name,
      category,
      color: meta.color,
      isGroup,
      services: groupServices,
      orbitRadius: planetRadius + 2.25 + (idx % 2) * 0.85,
      initialAngle: (idx / entries.length) * Math.PI * 2,
      orbitTilt: ((idx % 3) - 1) * 0.16,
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
