import type { SolarSystemOverview } from '@devatlas/shared';
import { useEffect, useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { api } from '../../api/client';
import { isEditableEventTarget, isPlainEscapeEvent } from '../../components/space/escape-navigation';
import { CodeWorldCanvas, type GovernmentInfo } from './CodeWorldCanvas';
import { buildCodeWorldModel, defaultShowAuxiliary, hydratePersistedCodeWorld } from './world-model';
import { buildProjectGroupWorld } from './project-group-world';
import { readTimeOfDayPreference } from './world-environment';
import { PLANET_BIOMES, type SolarProjectGroup } from '../solar-system/solar-model';

const NO_GROUP_WIKI: GovernmentInfo = { pageCount: 0, staleCount: 0, snapshotCommit: null, pages: [] };
const ignore = () => {};
const PREVIEW_OPTIONS = { allowedEdgeKinds: new Set<never>() };

interface ProjectGroupViewProps {
  group: SolarProjectGroup;
  solarOverview?: SolarSystemOverview;
  onOpenProject: (slug: string) => void;
  onBack: () => void;
}

export function ProjectGroupView({ group, solarOverview, onOpenProject, onBack }: ProjectGroupViewProps) {
  const biome = PLANET_BIOMES[group.anchor.biomeIndex % PLANET_BIOMES.length]!;
  const [timeOfDay] = useState(readTimeOfDayPreference);
  const graphs = useQueries({
    queries: group.members.map(({ project, lastAnalyzedAt }) => ({
      queryKey: ['graph', project.slug],
      queryFn: () => api.analysis.getGraph(project.slug),
      enabled: Boolean(lastAnalyzedAt),
    })),
    combine: (results) => ({
      data: results.map((result) => result.data?.graph),
      pending: results.some((result) => result.isLoading),
    }),
  });
  const layouts = useQueries({
    queries: group.members.map(({ project, lastAnalyzedAt }) => ({
      queryKey: ['code-world', project.slug],
      queryFn: () => api.analysis.getCodeWorld(project.slug),
      enabled: Boolean(lastAnalyzedAt),
    })),
    combine: (results) => ({
      data: results.map((result) => result.data?.world),
      pending: results.some((result) => result.isLoading),
    }),
  });
  const world = useMemo(() => buildProjectGroupWorld(group, graphs.data.map((graph, index) => {
    if (!graph) return null;
    const layout = layouts.data[index];
    const options = { ...PREVIEW_OPTIONS, showAuxiliary: defaultShowAuxiliary(graph) };
    return layout ? hydratePersistedCodeWorld(layout, graph, [], options) : buildCodeWorldModel(graph, [], options);
  })), [group, graphs.data, layouts.data]);

  const loading = graphs.pending || layouts.pending;

  useEffect(() => {
    if (!loading) return;
    const onEscape = (event: KeyboardEvent) => {
      if (!isPlainEscapeEvent(event) || isEditableEventTarget(event.target)) return;
      event.preventDefault();
      onBack();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [loading, onBack]);

  return (
    <section aria-label="통합 대륙" className="relative h-full overflow-hidden">
      {loading ? (
        <div className="flex h-full items-center justify-center bg-[var(--bg)] text-[var(--fg-2)]">도시 배치를 불러오는 중…</div>
      ) : <CodeWorldCanvas
        world={world}
        solarOverview={solarOverview}
        continentSlug={group.anchor.project.slug}
        planetBiome={biome}
        projectName={group.name}
        projectColor={biome.land}
        government={NO_GROUP_WIKI}
        selectedNodeKey={null}
        onSelectNode={ignore}
        onOpenCountry={onOpenProject}
        onOpenWikiPage={ignore}
        onStartNewWiki={ignore}
        onBackToSolarSystem={onBack}
        animateTraffic={false}
        timeOfDay={timeOfDay}
      />}
      <nav aria-label="저장소 국가" className="panel absolute bottom-3 left-3 z-20 max-h-[38%] w-[min(260px,85vw)] overflow-auto p-2.5">
        <h2 className="sec m-0 mb-1.5">국가 {group.members.length}개</h2>
        {group.members.map((member) => (
          <button key={member.projectId} type="button" className="ni h-auto min-h-9 w-full" onClick={() => onOpenProject(member.project.slug)}>
            <span className="min-w-0 flex-1 truncate text-left">{member.project.name}</span>
            <span className="dim shrink-0 text-[11px]">{member.lastAnalyzedAt ? `파일 ${member.fileCount}` : '분석 전'}</span>
            <ChevronRight className="h-4 w-4 shrink-0" />
          </button>
        ))}
      </nav>
    </section>
  );
}
