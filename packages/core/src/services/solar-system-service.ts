import { PERSONAL_LIBRARY_PROJECT_ID } from '@devatlas/shared';
import type {
  CreateExternalServiceInput,
  ExternalService,
  ExternalServiceCategory,
  ExternalServiceSource,
  SolarPlanetPlacement,
  SolarPlanetSummary,
  SolarSystemOverview,
  UpdateExternalServiceInput,
} from '@devatlas/shared';
import type { DetectedExternalService } from '@devatlas/analyzer';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso } from '../utils/id.js';
import type { CodeGraphService } from './code-graph-service.js';
import type { CodeWorldService } from './code-world-service.js';
import type { ProjectService } from './project-service.js';

/**
 * 행성 주변 위성 그룹화 임계값 (중앙 관리 상수).
 * 외부 서비스가 4개 이하이면 개별 위성으로 표시하고,
 * 5개 이상이면 기능별(category) 그룹 위성으로 묶어 가독성을 유지한다.
 */
export const SATELLITE_GROUP_THRESHOLD = 4;

interface SolarPlanetRow {
  project_id: string;
  planet_seed: number;
  orbit_index: number;
  orbit_radius: number;
  angle_rad: number;
  biome_index: number;
  created_at: string;
  updated_at: string;
}

interface ExternalServiceRow {
  id: string;
  project_id: string;
  name: string;
  category: ExternalServiceCategory;
  role: string;
  docs_url: string | null;
  detection_source: ExternalServiceSource;
  evidence_json: string;
  related_node_keys_json: string;
  created_at: string;
  updated_at: string;
}

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class SolarSystemService {
  constructor(
    private readonly database: DevAtlasDatabase,
    private readonly projects: ProjectService,
    private readonly codeGraph: CodeGraphService,
    private readonly codeWorld: CodeWorldService,
  ) {}

  /**
   * 프로젝트에 안정적인 행성 시드·궤도·각도 배치를 보장한다.
   * 기존 배치된 행성은 신규 프로젝트 추가·타 프로젝트 삭제 시에도 이동하지 않는다.
   */
  public ensurePlanetPlacement(projectId: string): SolarPlanetPlacement {
    const existing = this.database.db
      .prepare('SELECT * FROM solar_planets WHERE project_id = ?')
      .get(projectId) as SolarPlanetRow | undefined;
    if (existing) {
      return this.mapPlanetRow(existing);
    }

    const usedRows = this.database.db
      .prepare('SELECT orbit_index, biome_index FROM solar_planets')
      .all() as Array<{ orbit_index: number; biome_index: number }>;
    const usedOrbits = new Set(usedRows.map((r) => r.orbit_index));

    let orbitIndex = 1;
    while (usedOrbits.has(orbitIndex)) {
      orbitIndex += 1;
    }

    const planetSeed = stableHash(`planet:${projectId}`);
    const orbitRadius = Math.round((16 + (orbitIndex - 1) * 11.5) * 10) / 10;
    // 황금각 기반 분산 배치로 인접 궤도 행성끼리 겹치지 않고 한눈에 파악 가능
    const goldenAngle = 2.399963229728653;
    const angleRad = ((orbitIndex - 1) * goldenAngle + (planetSeed % 100) * 0.004) % (Math.PI * 2);
    const biomeIndex = (orbitIndex - 1 + (planetSeed % 6)) % 6;
    const now = nowIso();

    this.database.db
      .prepare(
        `INSERT INTO solar_planets (
          project_id, planet_seed, orbit_index, orbit_radius, angle_rad, biome_index, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(projectId, planetSeed, orbitIndex, orbitRadius, angleRad, biomeIndex, now, now);

    return {
      projectId,
      planetSeed,
      orbitIndex,
      orbitRadius,
      angleRad,
      biomeIndex,
    };
  }

  public getSolarSystem(): SolarSystemOverview {
    const projects = this.projects.list().filter((p) => p.id !== PERSONAL_LIBRARY_PROJECT_ID);
    const planets: SolarPlanetSummary[] = projects.map((project) => {
      const placement = this.ensurePlanetPlacement(project.id);
      const latest = this.codeGraph.getLatestCompletedSnapshot(project.id);
      const world = latest ? this.codeWorld.getWorld(project.id) : null;
      const services = this.listServices(project.id);

      let countryCount = 0;
      let cityCount = 0;
      if (world) {
        const countries = Object.values(world.countries);
        countryCount = countries.length;
        for (const c of countries) {
          cityCount += Object.keys(c.cities).length;
        }
      }

      const stats = (latest?.stats ?? {}) as Record<string, unknown>;
      const symbolCount = typeof stats.symbols === 'number' ? stats.symbols : 0;

      return {
        ...placement,
        project,
        fileCount: latest?.fileCount ?? 0,
        countryCount,
        cityCount,
        symbolCount,
        lastAnalyzedAt: latest?.completedAt ?? null,
        services,
      };
    });

    planets.sort((a, b) => a.orbitIndex - b.orbitIndex);

    return {
      satelliteGroupThreshold: SATELLITE_GROUP_THRESHOLD,
      planets,
    };
  }

  public listServices(projectId: string): ExternalService[] {
    const rows = this.database.db
      .prepare(
        `SELECT * FROM external_services
         WHERE project_id = ?
         ORDER BY category ASC, name ASC`,
      )
      .all(projectId) as unknown as ExternalServiceRow[];
    return rows.map((r) => this.mapServiceRow(r));
  }

  public getServiceById(projectId: string, id: string): ExternalService | null {
    const row = this.database.db
      .prepare('SELECT * FROM external_services WHERE project_id = ? AND id = ?')
      .get(projectId, id) as ExternalServiceRow | undefined;
    return row ? this.mapServiceRow(row) : null;
  }

  public createService(projectId: string, input: CreateExternalServiceInput): ExternalService {
    const id = newId('svc');
    const now = nowIso();
    const related = Array.from(new Set((input.relatedNodeKeys ?? []).map((k) => k.trim()).filter(Boolean)));

    this.database.db
      .prepare(
        `INSERT INTO external_services (
          id, project_id, name, category, role, docs_url,
          detection_source, evidence_json, related_node_keys_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'manual', '[]', ?, ?, ?)`,
      )
      .run(
        id,
        projectId,
        input.name.trim(),
        input.category ?? 'other',
        (input.role ?? '').trim(),
        input.docsUrl ?? null,
        JSON.stringify(related),
        now,
        now,
      );

    return this.getServiceById(projectId, id)!;
  }

  public updateService(
    projectId: string,
    id: string,
    input: UpdateExternalServiceInput,
  ): ExternalService | null {
    const existing = this.getServiceById(projectId, id);
    if (!existing) return null;

    const nextName = input.name !== undefined ? input.name.trim() : existing.name;
    const nextCategory = input.category ?? existing.category;
    const nextRole = input.role !== undefined ? input.role.trim() : existing.role;
    const nextDocsUrl = input.docsUrl !== undefined ? input.docsUrl : existing.docsUrl;
    const nextSource = input.detectionSource ?? existing.detectionSource;
    const nextRelated =
      input.relatedNodeKeys !== undefined
        ? Array.from(new Set(input.relatedNodeKeys.map((k) => k.trim()).filter(Boolean)))
        : existing.relatedNodeKeys;

    this.database.db
      .prepare(
        `UPDATE external_services
         SET name = ?, category = ?, role = ?, docs_url = ?,
             detection_source = ?, related_node_keys_json = ?, updated_at = ?
         WHERE project_id = ? AND id = ?`,
      )
      .run(
        nextName,
        nextCategory,
        nextRole,
        nextDocsUrl,
        nextSource,
        JSON.stringify(nextRelated),
        nowIso(),
        projectId,
        id,
      );

    return this.getServiceById(projectId, id);
  }

  public deleteService(projectId: string, id: string): boolean {
    const res = this.database.db
      .prepare('DELETE FROM external_services WHERE project_id = ? AND id = ?')
      .run(projectId, id);
    return Number(res.changes ?? 0) > 0;
  }

  /**
   * 정적 분석에서 탐지된 외부 서비스 후보를 안전하게 동기화한다.
   * - 사용자 수동 등록(manual) 및 사용자 확인 완료(user_confirmed) 서비스의 분류·역할은 절대 덮어쓰지 않는다.
   * - 동일 이름의 중복 등록을 방지하고, 근거(evidence)와 관련 코드 키만 갱신한다.
   */
  public syncDetectedServices(
    projectId: string,
    detected: DetectedExternalService[],
  ): { createdCount: number; updatedCount: number } {
    const existing = this.listServices(projectId);
    const byNormName = new Map<string, ExternalService>(
      existing.map((s) => [s.name.trim().toLowerCase(), s]),
    );
    const now = nowIso();
    let createdCount = 0;
    let updatedCount = 0;

    this.database.transaction(() => {
      for (const item of detected) {
        const norm = item.name.trim().toLowerCase();
        const found = byNormName.get(norm);
        if (!found) {
          const id = newId('svc');
          this.database.db
            .prepare(
              `INSERT INTO external_services (
                id, project_id, name, category, role, docs_url,
                detection_source, evidence_json, related_node_keys_json, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'auto_detected', ?, ?, ?, ?)`,
            )
            .run(
              id,
              projectId,
              item.name,
              item.category,
              item.role,
              item.docsUrl,
              JSON.stringify(item.evidence),
              JSON.stringify(item.relatedNodeKeys),
              now,
              now,
            );
          createdCount += 1;
        } else if (found.detectionSource === 'auto_detected') {
          this.database.db
            .prepare(
              `UPDATE external_services
               SET evidence_json = ?, related_node_keys_json = ?, updated_at = ?
               WHERE project_id = ? AND id = ?`,
            )
            .run(
              JSON.stringify(item.evidence),
              JSON.stringify(item.relatedNodeKeys),
              now,
              projectId,
              found.id,
            );
          updatedCount += 1;
        } else {
          // 사용자가 수동 등록/확인한 서비스는 분류·역할을 보존하고 탐지 근거만 병합
          const mergedEvidence = Array.from(new Set([...found.evidence, ...item.evidence])).slice(0, 12);
          const mergedNodes = Array.from(new Set([...found.relatedNodeKeys, ...item.relatedNodeKeys])).slice(0, 16);
          this.database.db
            .prepare(
              `UPDATE external_services
               SET evidence_json = ?, related_node_keys_json = ?, updated_at = ?
               WHERE project_id = ? AND id = ?`,
            )
            .run(
              JSON.stringify(mergedEvidence),
              JSON.stringify(mergedNodes),
              now,
              projectId,
              found.id,
            );
        }
      }
    });

    return { createdCount, updatedCount };
  }

  private mapPlanetRow(row: SolarPlanetRow): SolarPlanetPlacement {
    return {
      projectId: row.project_id,
      planetSeed: row.planet_seed,
      orbitIndex: row.orbit_index,
      orbitRadius: row.orbit_radius,
      angleRad: row.angle_rad,
      biomeIndex: row.biome_index,
    };
  }

  private mapServiceRow(row: ExternalServiceRow): ExternalService {
    return {
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      category: row.category,
      role: row.role,
      docsUrl: row.docs_url ?? null,
      detectionSource: row.detection_source,
      evidence: JSON.parse(row.evidence_json) as string[],
      relatedNodeKeys: JSON.parse(row.related_node_keys_json) as string[],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
