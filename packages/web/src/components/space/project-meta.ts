import { PERSONAL_LIBRARY_PROJECT_ID, type Project } from '@devatlas/shared';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { PLANET_BIOMES, type PlanetBiomePalette } from '../../features/solar-system/solar-model';

export const PERSONAL_LIBRARY_QUERY = ['personal-library'] as const;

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
  isPersonal: boolean;
}

export function toProjectMeta(
  project: Pick<Project, 'id' | 'slug' | 'name'>,
  counts: { fileCount: number; countryCount: number; cityCount: number } = { fileCount: 0, countryCount: 0, cityCount: 0 },
  biomeIndex = 0,
): ProjectMeta {
  const biome = PLANET_BIOMES[biomeIndex % PLANET_BIOMES.length]!;
  return {
    id: project.id, slug: project.slug, name: project.name, color: biome.land, biome,
    ...counts, hasWorld: counts.fileCount > 0, isPersonal: project.id === PERSONAL_LIBRARY_PROJECT_ID,
  };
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
  const { data: personal, isLoading: personalLoading } = useQuery({
    queryKey: PERSONAL_LIBRARY_QUERY,
    queryFn: api.library.getPersonal,
    enabled,
    staleTime: 60_000,
  });
  return useMemo(() => {
    const list = (data?.planets ?? []).map(({ project, biomeIndex, fileCount, countryCount, cityCount }) =>
      toProjectMeta(project, { fileCount, countryCount, cityCount }, biomeIndex),
    );
    if (personal?.project) list.push(toProjectMeta(personal.project));
    return {
      list,
      bySlug: new Map(list.map((m) => [m.slug, m])),
      byId: new Map(list.map((m) => [m.id, m])),
      isLoading: isLoading || personalLoading,
    };
  }, [data, isLoading, personal, personalLoading]);
}
