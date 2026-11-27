import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { PLANET_BIOMES, type PlanetBiomePalette } from '../../features/solar-system/solar-model';

export interface ProjectMeta {
  id: string;
  slug: string;
  name: string;
  /** 행성 대지색 — 프로젝트 식별 점(dot) */
  color: string;
  biome: PlanetBiomePalette;
  fileCount: number;
  countryCount: number;
  cityCount: number;
  hasWorld: boolean;
}

/**
 * 태양계 개요(행성 배치)에서 프로젝트별 표시 정보를 만든다.
 * 프로젝트 점 색은 그 행성의 대지색을 그대로 써서 공간 간 같은 프로젝트를 같은 색으로 읽게 한다.
 */
export function useProjectMetas(enabled = true): {
  list: ProjectMeta[];
  bySlug: Map<string, ProjectMeta>;
  byId: Map<string, ProjectMeta>;
  isLoading: boolean;
} {
  const { data, isLoading } = useQuery({
    queryKey: ['solar-system'],
    queryFn: () => api.solarSystem.get(),
    enabled,
  });
  return useMemo(() => {
    const list: ProjectMeta[] = (data?.planets ?? []).map((p) => {
      const biome = PLANET_BIOMES[p.biomeIndex % PLANET_BIOMES.length]!;
      return {
        id: p.project.id,
        slug: p.project.slug,
        name: p.project.name,
        color: biome.land,
        biome,
        fileCount: p.fileCount,
        countryCount: p.countryCount,
        cityCount: p.cityCount,
        hasWorld: p.fileCount > 0,
      };
    });
    return {
      list,
      bySlug: new Map(list.map((m) => [m.slug, m])),
      byId: new Map(list.map((m) => [m.id, m])),
      isLoading,
    };
  }, [data, isLoading]);
}
