import { z } from 'zod';

// --- Project ---
export const PERSONAL_LIBRARY_PROJECT_ID = 'prj_personal_library';
export const ProjectSourceTypeSchema = z.enum(['local', 'github']);
export type ProjectSourceType = z.infer<typeof ProjectSourceTypeSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  rootPath: z.string(),
  sourceType: ProjectSourceTypeSchema,
  remoteUrl: z.string().nullable(),
  defaultBranch: z.string().nullable(),
  repoFingerprint: z.string().nullable(),
  syncStatus: z.string(),
  lastSyncedAt: z.string().nullable(),
  config: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const CreateProjectInputSchema = z.object({
  name: z.string().min(1).max(120),
  slug: z.string().min(1).max(80).regex(/^[a-z0-9가-힣-]+$/).optional(),
  description: z.string().max(1000).optional(),
  rootPath: z.string().min(1),
  sourceType: ProjectSourceTypeSchema.optional().default('local'),
  remoteUrl: z.string().url().nullable().optional(),
  defaultBranch: z.string().max(120).nullable().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});
export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>;

export const UpdateProjectInputSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(1000).optional(),
  rootPath: z.string().min(1).optional(),
  remoteUrl: z.string().url().nullable().optional(),
  defaultBranch: z.string().max(120).nullable().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});
export type UpdateProjectInput = z.infer<typeof UpdateProjectInputSchema>;

// --- Code Analysis & Graph ---
export const CodeNodeKindSchema = z.enum([
  'category',
  'directory',
  'file',
  'module',
  'class',
  'interface',
  'function',
  'method',
]);
export type CodeNodeKind = z.infer<typeof CodeNodeKindSchema>;

export const CodeEdgeKindSchema = z.enum([
  'contains',
  'imports',
  'exports',
  'calls',
  'extends',
  'implements',
  'depends_on',
]);
export type CodeEdgeKind = z.infer<typeof CodeEdgeKindSchema>;

export const EdgeResolutionSchema = z.enum(['exact', 'resolved_import', 'heuristic']);
export type EdgeResolution = z.infer<typeof EdgeResolutionSchema>;

export const AnalysisSnapshotStatusSchema = z.enum(['running', 'completed', 'failed', 'interrupted']);
export type AnalysisSnapshotStatus = z.infer<typeof AnalysisSnapshotStatusSchema>;

export const AnalysisSnapshotSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  status: AnalysisSnapshotStatusSchema,
  gitCommit: z.string().nullable(),
  gitBranch: z.string().nullable(),
  fileCount: z.number().int(),
  nodeCount: z.number().int(),
  edgeCount: z.number().int(),
  stats: z.record(z.string(), z.unknown()),
  errorMessage: z.string().nullable(),
  startedAt: z.string(),
  completedAt: z.string().nullable(),
});
export type AnalysisSnapshot = z.infer<typeof AnalysisSnapshotSchema>;

export const CodeNodeSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  snapshotId: z.string(),
  canonicalKey: z.string(),
  kind: CodeNodeKindSchema,
  name: z.string(),
  filePath: z.string().nullable(),
  parentKey: z.string().nullable(),
  categoryKey: z.string(),
  language: z.string().nullable(),
  startLine: z.number().int().nullable(),
  endLine: z.number().int().nullable(),
  signature: z.string().nullable(),
  exported: z.boolean(),
  contentHash: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
});
export type CodeNode = z.infer<typeof CodeNodeSchema>;

export const CodeOverviewSchema = z.object({
  documentation: z.object({ text: z.string(), line: z.number().int().positive() }).optional(),
  facts: z.array(z.object({
    kind: z.enum(['branch', 'call', 'await', 'return', 'throw', 'write', 'route']),
    text: z.string(),
    line: z.number().int().positive(),
  })),
});
export type CodeOverview = z.infer<typeof CodeOverviewSchema>;

export const CodeNodeDescriptionSourceSchema = z.enum(['ai', 'manual']);
export type CodeNodeDescriptionSource = z.infer<typeof CodeNodeDescriptionSourceSchema>;

export const CodeNodeDescriptionSchema = z.object({
  projectId: z.string(),
  canonicalKey: z.string(),
  summary: z.string(),
  detailsMd: z.string().default(''),
  keyPoints: z.array(z.string()).default([]),
  contentHash: z.string().nullable().default(null),
  source: CodeNodeDescriptionSourceSchema.default('ai'),
  updatedBy: z.string().default('system'),
  isStale: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CodeNodeDescription = z.infer<typeof CodeNodeDescriptionSchema>;

export const UpsertCodeNodeDescriptionInputSchema = z.object({
  canonicalKey: z.string().min(1).max(600),
  summary: z.string().trim().min(1).max(1200),
  detailsMd: z.string().max(8000).optional().default(''),
  keyPoints: z.array(z.string().trim().min(1).max(300)).max(8).optional().default([]),
  contentHash: z.string().max(128).nullable().optional(),
  source: CodeNodeDescriptionSourceSchema.optional().default('manual'),
});
export type UpsertCodeNodeDescriptionInput = z.infer<typeof UpsertCodeNodeDescriptionInputSchema>;

export const CodeEdgeSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  snapshotId: z.string(),
  sourceKey: z.string(),
  targetKey: z.string(),
  kind: CodeEdgeKindSchema,
  resolution: EdgeResolutionSchema,
  weight: z.number().int().min(1),
  metadata: z.record(z.string(), z.unknown()),
});
export type CodeEdge = z.infer<typeof CodeEdgeSchema>;

export const CodeGraphSchema = z.object({
  snapshot: AnalysisSnapshotSchema,
  nodes: z.array(CodeNodeSchema),
  edges: z.array(CodeEdgeSchema),
  aggregatedEdges: z.array(
    z.object({
      sourceCategory: z.string(),
      targetCategory: z.string(),
      kind: CodeEdgeKindSchema,
      weight: z.number().int().min(1),
    }),
  ),
});
export type CodeGraph = z.infer<typeof CodeGraphSchema>;

// --- File & Document Classification ---
export const FileClassSchema = z.enum([
  'executable_code',
  'development_doc',
  'auxiliary_code',
  'resource',
]);
export type FileClass = z.infer<typeof FileClassSchema>;

export const DocumentCategorySchema = z.enum([
  'project_overview',
  'planning_requirements',
  'technical_design',
  'dev_rules',
  'technical_decision',
  'work_report',
  'qa_test_record',
  'other_doc',
]);
export type DocumentCategory = z.infer<typeof DocumentCategorySchema>;

export const LibraryFloorLabelOverrideSchema = z.object({
  code: z.string().trim().min(1).max(16).optional(),
  title: z.string().trim().min(1).max(60).optional(),
});
export type LibraryFloorLabelOverride = z.infer<typeof LibraryFloorLabelOverrideSchema>;

export const CustomLibraryWingSchema = z.object({
  id: z.string().regex(/^custom-[a-z0-9_-]{2,48}$/),
  floorNumber: z.number().int().min(1).max(9),
  label: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});
export type CustomLibraryWing = z.infer<typeof CustomLibraryWingSchema>;

export const LibraryLayoutLabelsSchema = z.object({
  floors: z.record(z.string().regex(/^[1-9]\d*$/), LibraryFloorLabelOverrideSchema).default({}),
  wings: z.record(z.string().min(1).max(80), z.string().trim().min(1).max(60)).default({}),
  customWings: z.array(CustomLibraryWingSchema).max(30).default([]),
  updatedAt: z.string().nullable().default(null),
});
export type LibraryLayoutLabels = z.infer<typeof LibraryLayoutLabelsSchema>;

export const UpdateLibraryLayoutLabelsInputSchema = z.object({
  floors: z.record(z.string().regex(/^[1-9]\d*$/), LibraryFloorLabelOverrideSchema).default({}),
  wings: z.record(z.string().min(1).max(80), z.string().trim().min(1).max(60)).default({}),
  customWings: z.array(CustomLibraryWingSchema).max(30).default([]),
});
export type UpdateLibraryLayoutLabelsInput = z.infer<typeof UpdateLibraryLayoutLabelsInputSchema>;

// --- Knowledge Store ---
export const KnowledgeTypeSchema = z.enum([
  'session',
  'ai_result',
  'decision',
  'experiment',
  'note',
  'document',
]);
export type KnowledgeType = z.infer<typeof KnowledgeTypeSchema>;

export const KnowledgeStatusSchema = z.enum(['active', 'archived', 'superseded']);
export type KnowledgeStatus = z.infer<typeof KnowledgeStatusSchema>;

export const KnowledgeArtifactSchema = z.object({
  name: z.string(),
  relativePath: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type KnowledgeArtifact = z.infer<typeof KnowledgeArtifactSchema>;

export const WorkSessionStatusSchema = z.enum(['active', 'closed']);
export const WorkSessionSchema = z.object({
  id:z.string(), projectId:z.string(), name:z.string(), description:z.string(),
  status:WorkSessionStatusSchema, revision:z.number().int().positive(),
  createdAt:z.string(), updatedAt:z.string(), itemCount:z.number().int().nonnegative(),
});
export type WorkSession = z.infer<typeof WorkSessionSchema>;
export const CreateWorkSessionInputSchema = z.object({
  name:z.string().trim().min(1).max(200), description:z.string().max(5000).optional(),
});
export type CreateWorkSessionInput = z.infer<typeof CreateWorkSessionInputSchema>;
export const UpdateWorkSessionInputSchema = z.object({
  name:z.string().trim().min(1).max(200).optional(), description:z.string().max(5000).optional(),
  status:WorkSessionStatusSchema.optional(), expectedRevision:z.number().int().positive(),
});
export type UpdateWorkSessionInput = z.infer<typeof UpdateWorkSessionInputSchema>;
export const KnowledgeExecutionSchema = z.object({
  author:z.string().max(200).optional(), tool:z.string().max(200).optional(), model:z.string().max(200).optional(),
  gitCommit:z.string().max(120).optional(), files:z.array(z.string().max(500)).max(200).optional(),
  tests:z.array(z.object({name:z.string().max(200),status:z.enum(['PASS','FAIL','PARTIAL','UNVERIFIED']),details:z.string().max(5000).optional()})).max(200).optional(),
  occurredAt:z.iso.datetime().optional(),
});
export type KnowledgeExecution = z.infer<typeof KnowledgeExecutionSchema>;

export const KnowledgeItemSchema = z.object({
  revision:z.number().int().positive().default(1),
  sessionId:z.string().nullable().default(null),
  execution:KnowledgeExecutionSchema.default({}),
  id: z.string(),
  projectId: z.string(),
  type: KnowledgeTypeSchema,
  title: z.string(),
  summary: z.string(),
  contentMd: z.string(),
  userNotesMd: z.string().default(''),
  status: KnowledgeStatusSchema,
  tags: z.array(z.string()),
  sourceTool: z.string(),
  sourcePath: z.string().nullable().default(null),
  docCategory: DocumentCategorySchema.nullable().default(null),
  docCategoryLocked: z.boolean().default(false),
  contentHash: z.string().nullable().default(null),
  sourceModifiedAt: z.string().nullable().default(null),
  firstCollectedAt: z.string().nullable().default(null),
  lastSyncedAt: z.string().nullable().default(null),
  isAutoCollected: z.boolean().default(false),
  sourceExists: z.boolean().default(true),
  artifacts: z.array(KnowledgeArtifactSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type KnowledgeItem = z.infer<typeof KnowledgeItemSchema>;

export const CreateKnowledgeInputSchema = z.object({
  sessionId:z.string().min(1).nullable().optional(),
  execution:KnowledgeExecutionSchema.optional(),
  type: KnowledgeTypeSchema,
  title: z.string().min(1).max(200),
  summary: z.string().max(1000).optional().default(''),
  contentMd: z.string().optional().default(''),
  userNotesMd: z.string().optional(),
  status: KnowledgeStatusSchema.optional().default('active'),
  tags: z.array(z.string().min(1).max(50)).optional().default([]),
  sourceTool: z.string().max(80).optional().default('web'),
  docCategory: DocumentCategorySchema.nullable().optional(),
  linkedRefs: z
    .array(
      z.object({
        targetType: z.enum(['code_node', 'knowledge', 'wiki_page', 'work_session']),
        targetId: z.string().min(1),
        relation: z.enum(['documents', 'references', 'decides_for', 'discusses', 'derived_from']).optional(),
      }),
    )
    .optional(),
});
export type CreateKnowledgeInput = z.infer<typeof CreateKnowledgeInputSchema>;

export const UpdateKnowledgeInputSchema = z.object({
  expectedRevision:z.number().int().positive().optional(),
  sessionId:z.string().min(1).nullable().optional(),
  execution:KnowledgeExecutionSchema.optional(),
  type: KnowledgeTypeSchema.optional(),
  title: z.string().min(1).max(200).optional(),
  summary: z.string().max(1000).optional(),
  contentMd: z.string().optional(),
  userNotesMd: z.string().optional(),
  status: KnowledgeStatusSchema.optional(),
  tags: z.array(z.string().min(1).max(50)).optional(),
  docCategory: DocumentCategorySchema.nullable().optional(),
});
export type UpdateKnowledgeInput = z.infer<typeof UpdateKnowledgeInputSchema>;

// Shared REST/MCP material filters. Dates are normalized by the query builder.
export const KnowledgeQuerySchema = z.object({
  type:KnowledgeTypeSchema.optional(), status:KnowledgeStatusSchema.optional(),docCategory:DocumentCategorySchema.optional(),
  sessionId:z.string().min(1).nullable().optional(),tag:z.string().max(50).optional(),tags:z.array(z.string().min(1).max(50)).max(30).optional(),
  query:z.string().max(1000).optional(),from:z.union([z.iso.date(),z.iso.datetime({offset:true})]).optional(),
  to:z.union([z.iso.date(),z.iso.datetime({offset:true})]).optional(),dateField:z.enum(['createdAt','updatedAt']).optional(),
  sortBy:z.enum(['createdAt','updatedAt']).optional(),sortOrder:z.enum(['asc','desc']).optional(),
  isAutoCollected:z.boolean().optional(),sourceExists:z.boolean().optional(),
  limit:z.coerce.number().int().min(1).max(500).optional(),offset:z.coerce.number().int().min(0).max(1000000).optional(),
}).refine(v=>!v.from||!v.to||new Date(v.from).getTime()<=new Date(v.to.length===10?v.to+'T23:59:59.999Z':v.to).getTime(),{message:'Invalid date range'});
export type KnowledgeQuery = z.infer<typeof KnowledgeQuerySchema>;

// --- LLM Wiki ---
export const WikiCategorySchema = z.enum([
  'overview',
  'architecture',
  'feature',
  'module',
  'convention',
  'decision',
  'history',
]);
export type WikiCategory = z.infer<typeof WikiCategorySchema>;

export const WikiStatusSchema = z.enum(['draft', 'published', 'needs_review']);
export type WikiStatus = z.infer<typeof WikiStatusSchema>;

export const WikiBlockTypeSchema = z.enum([
  'fact',
  'inference',
  'human_note',
  'code_ref_list',
  'knowledge_ref_list',
]);
export type WikiBlockType = z.infer<typeof WikiBlockTypeSchema>;

export const WikiProvenanceSchema = z.enum([
  'static_analysis',
  'development_doc',
  'ai_inferred',
  'human_verified',
]);
export type WikiProvenance = z.infer<typeof WikiProvenanceSchema>;

export const WikiConfidenceSchema = z.enum(['high', 'medium', 'low']);
export type WikiConfidence = z.infer<typeof WikiConfidenceSchema>;

export const WikiBlockSchema = z.object({
  id: z.string(),
  pageId: z.string(),
  sortOrder: z.number().int(),
  blockType: WikiBlockTypeSchema,
  heading: z.string(),
  contentMd: z.string(),
  provenance: WikiProvenanceSchema,
  confidence: WikiConfidenceSchema.nullable(),
  sourceKeys: z.array(z.string()),
  sourceHashes: z.record(z.string(), z.string()),
  isStale: z.boolean(),
  createdBy: z.string().optional(),
  updatedBy: z.string().optional(),
  updatedAt: z.string(),
});
export type WikiBlock = z.infer<typeof WikiBlockSchema>;

export const WikiEvidenceStateSchema = z.enum(['current', 'changed', 'removed', 'unverified']);
export const WikiListFilterSchema = z.object({
  category: WikiCategorySchema.optional(),
  status: WikiStatusSchema.optional(),
  q: z.string().trim().min(1).max(500).optional(),
});
export type WikiListFilter = z.infer<typeof WikiListFilterSchema>;
export interface WikiEvidenceReview {
  snapshotId: string | null;
  byBlock: Record<string, Record<string, z.infer<typeof WikiEvidenceStateSchema>>>;
}

export const WikiPageSchema = z.object({
  parentId: z.string().nullable().optional(),
  id: z.string(),
  projectId: z.string(),
  slug: z.string(),
  category: WikiCategorySchema,
  title: z.string(),
  status: WikiStatusSchema,
  lastSyncedSnapshotId: z.string().nullable(),
  blocks: z.array(WikiBlockSchema),
  revision: z.number().int().positive().default(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WikiPage = z.infer<typeof WikiPageSchema>;

export const WikiBlockInputSchema = z.object({
  confirmEvidence: z.boolean().optional(),
  id: z.string().optional(),
  blockType: WikiBlockTypeSchema,
  heading: z.string().min(1).max(200),
  contentMd: z.string(),
  provenance: WikiProvenanceSchema.optional().default('human_verified'),
  confidence: WikiConfidenceSchema.nullable().optional().default(null),
  sourceKeys: z.array(z.string()).optional().default([]),
});
export type WikiBlockInput = z.infer<typeof WikiBlockInputSchema>;

export const UpsertWikiPageInputSchema = z.object({
  parentId: z.string().min(1).nullable().optional(),
  expectedSnapshotId: z.string().min(1).optional(),
  slug: z.string().min(1).max(120).optional(),
  category: WikiCategorySchema,
  title: z.string().min(1).max(200),
  status: WikiStatusSchema.optional(),
  blocks: z.array(WikiBlockInputSchema).default([]),
  expectedRevision: z.number().int().positive().optional(),
  operation: z.enum(['merge', 'delete_blocks', 'replace']).optional(),
  deleteBlockIds: z.array(z.string().min(1)).optional(),
  linkedRefs: z
    .array(
      z.object({
        targetType: z.enum(['code_node', 'knowledge', 'wiki_page', 'work_session']),
        targetId: z.string().min(1),
        relation: z.enum(['documents', 'references', 'decides_for', 'discusses', 'derived_from']).optional(),
      }),
    )
    .optional(),
});
export type UpsertWikiPageInput = z.infer<typeof UpsertWikiPageInputSchema>;

// --- Unified Entity Links ---
export const EntityTypeSchema = z.enum(['code_node', 'knowledge', 'wiki_page', 'work_session']);
export type EntityType = z.infer<typeof EntityTypeSchema>;

export const LinkRelationSchema = z.enum([
  'documents',
  'references',
  'decides_for',
  'discusses',
  'derived_from',
]);
export type LinkRelation = z.infer<typeof LinkRelationSchema>;

export const EntityLinkSchema = z.object({
  status: z.enum(['active', 'missing']).optional(),
  origins: z.array(z.enum(['manual', 'inline', 'evidence'])).optional(),
  id: z.string(),
  projectId: z.string(),
  sourceType: EntityTypeSchema,
  sourceId: z.string(),
  targetType: EntityTypeSchema,
  targetId: z.string(),
  relation: LinkRelationSchema,
  createdBy: z.string(),
  createdAt: z.string(),
});
export type EntityLink = z.infer<typeof EntityLinkSchema>;

export const CreateEntityLinkInputSchema = z.object({
  sourceType: EntityTypeSchema,
  sourceId: z.string().min(1),
  targetType: EntityTypeSchema,
  targetId: z.string().min(1),
  relation: LinkRelationSchema.optional().default('references'),
  createdBy: z.string().max(80).optional().default('web'),
});
export type CreateEntityLinkInput = z.infer<typeof CreateEntityLinkInputSchema>;

// --- Auth & Tokens ---
export const TokenScopeSchema = z.enum(['read', 'write', 'admin']);
export type TokenScope = z.infer<typeof TokenScopeSchema>;

export const ApiTokenSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  scopes: z.array(TokenScopeSchema),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ApiTokenSummary = z.infer<typeof ApiTokenSummarySchema>;

export const CreateApiTokenInputSchema = z.object({
  name: z.string().min(1).max(100),
  scopes: z.array(TokenScopeSchema).min(1),
});
export type CreateApiTokenInput = z.infer<typeof CreateApiTokenInputSchema>;

// --- Jobs ---
export const JobStatusSchema = z.enum(['queued', 'running', 'completed', 'failed', 'interrupted']);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const JobSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  type: z.string(),
  workerType: z.string(),
  status: JobStatusSchema,
  progress: z.number().int().min(0).max(100),
  requestedBy: z.string(),
  payload: z.record(z.string(), z.unknown()),
  result: z.record(z.string(), z.unknown()).nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Job = z.infer<typeof JobSchema>;

// --- Unified Search ---
export const SearchResultSchema = z.object({
  projectName:z.string().optional(),sessionId:z.string().nullable().optional(),sessionName:z.string().nullable().optional(),
  knowledgeType:KnowledgeTypeSchema.optional(),createdAt:z.string().optional(),updatedAt:z.string().optional(),
  projectId: z.string(),
  entityType: EntityTypeSchema,
  entityId: z.string(),
  title: z.string(),
  snippet: z.string(),
  tags: z.string(),
  score: z.number(),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

// --- Persistent Code World (MiniPoly-based City Generation & Growth) ---
export const RoadRoleSchema = z.enum(['arterial', 'collector', 'local']);
export type RoadRole = z.infer<typeof RoadRoleSchema>;

export const CityStageSchema = z.enum(['village', 'town', 'city', 'metropolis']);
export type CityStage = z.infer<typeof CityStageSchema>;

export const BuildingZoneSchema = z.enum(['downtown', 'commercial', 'residential', 'industrial']);
export type BuildingZone = z.infer<typeof BuildingZoneSchema>;

export const CityDecorationKindSchema = z.enum(['park', 'plaza', 'trees', 'garden', 'cottage']);
export type CityDecorationKind = z.infer<typeof CityDecorationKindSchema>;

export const TileCoordSchema = z.object({
  x: z.number().int(),
  z: z.number().int(),
});
export type TileCoord = z.infer<typeof TileCoordSchema>;

export const RoadTileSchema = z.object({
  x: z.number().int(),
  z: z.number().int(),
  role: RoadRoleSchema,
});
export type RoadTile = z.infer<typeof RoadTileSchema>;

export const CityDecorationTileSchema = z.object({
  x: z.number().int(),
  z: z.number().int(),
  kind: CityDecorationKindSchema,
});
export type CityDecorationTile = z.infer<typeof CityDecorationTileSchema>;

export const PersistedBuildingSchema = z.object({
  id: z.string(),
  canonicalKey: z.string(),
  filePath: z.string(),
  name: z.string(),
  language: z.string(),
  contentHash: z.string().nullable(),
  isAuxiliary: z.boolean(),
  tile: TileCoordSchema,
  entranceRoad: TileCoordSchema,
  zone: BuildingZoneSchema,
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  variant: z.number().int().min(0).max(5),
  symbolCount: z.number().int().nonnegative(),
  lineCount: z.number().int().nonnegative(),
  createdSnapshotId: z.string(),
  updatedSnapshotId: z.string(),
});
export type PersistedBuilding = z.infer<typeof PersistedBuildingSchema>;

export const PersistedCitySchema = z.object({
  id: z.string(),
  name: z.string(),
  countryKey: z.string(),
  seed: z.number().int(),
  stage: CityStageSchema,
  center: z.object({ x: z.number(), z: z.number() }),
  gridRadius: z.number().int().min(3),
  libraryTile: TileCoordSchema,
  roads: z.record(z.string(), RoadTileSchema),
  decorations: z.record(z.string(), CityDecorationTileSchema),
  buildings: z.record(z.string(), PersistedBuildingSchema),
});
export type PersistedCity = z.infer<typeof PersistedCitySchema>;

export const PersistedCountrySchema = z.object({
  key: z.string(),
  name: z.string(),
  seed: z.number().int(),
  center: z.object({ x: z.number(), z: z.number() }),
  radius: z.number(),
  biomeIndex: z.number().int().min(0),
  cities: z.record(z.string(), PersistedCitySchema),
});
export type PersistedCountry = z.infer<typeof PersistedCountrySchema>;

export const WorldGrowthEventSchema = z.object({
  snapshotId: z.string(),
  timestamp: z.string(),
  addedCountries: z.number().int(),
  addedCities: z.number().int(),
  addedBuildings: z.number().int(),
  evolvedBuildings: z.number().int(),
  renamedBuildings: z.number().int(),
  removedBuildings: z.number().int(),
  expandedRoads: z.number().int(),
});
export type WorldGrowthEvent = z.infer<typeof WorldGrowthEventSchema>;

export const PersistedCodeWorldSchema = z.object({
  version: z.literal(1),
  projectId: z.string(),
  worldSeed: z.number().int(),
  lastSnapshotId: z.string().nullable(),
  generationCount: z.number().int().min(1),
  countries: z.record(z.string(), PersistedCountrySchema),
  growthLog: z.array(WorldGrowthEventSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PersistedCodeWorld = z.infer<typeof PersistedCodeWorldSchema>;

// --- Solar System & External Service Satellites ---
export const ExternalServiceCategorySchema = z.enum([
  'ai',
  'data',
  'auth',
  'payment',
  'ads',
  'infra',
  'other',
]);
export type ExternalServiceCategory = z.infer<typeof ExternalServiceCategorySchema>;

export const ExternalServiceSourceSchema = z.enum([
  'manual',
  'auto_detected',
  'user_confirmed',
]);
export type ExternalServiceSource = z.infer<typeof ExternalServiceSourceSchema>;

export const ExternalServiceSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  category: ExternalServiceCategorySchema,
  role: z.string(),
  docsUrl: z.string().nullable(),
  detectionSource: ExternalServiceSourceSchema,
  evidence: z.array(z.string()),
  relatedNodeKeys: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ExternalService = z.infer<typeof ExternalServiceSchema>;

export const CreateExternalServiceInputSchema = z.object({
  name: z.string().min(1).max(120),
  category: ExternalServiceCategorySchema.optional().default('other'),
  role: z.string().max(400).optional().default(''),
  docsUrl: z.string().url().nullable().optional(),
  relatedNodeKeys: z.array(z.string().min(1)).optional().default([]),
});
export type CreateExternalServiceInput = z.infer<typeof CreateExternalServiceInputSchema>;

export const UpdateExternalServiceInputSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  category: ExternalServiceCategorySchema.optional(),
  role: z.string().max(400).optional(),
  docsUrl: z.string().url().nullable().optional(),
  detectionSource: ExternalServiceSourceSchema.optional(),
  relatedNodeKeys: z.array(z.string().min(1)).optional(),
});
export type UpdateExternalServiceInput = z.infer<typeof UpdateExternalServiceInputSchema>;

export const SolarPlanetPlacementSchema = z.object({
  projectId: z.string(),
  planetSeed: z.number().int(),
  orbitIndex: z.number().int().min(1),
  orbitRadius: z.number().positive(),
  angleRad: z.number(),
  biomeIndex: z.number().int().min(0),
});
export type SolarPlanetPlacement = z.infer<typeof SolarPlanetPlacementSchema>;

export const SolarPlanetSummarySchema = SolarPlanetPlacementSchema.extend({
  project: ProjectSchema,
  fileCount: z.number().int().nonnegative(),
  countryCount: z.number().int().nonnegative(),
  cityCount: z.number().int().nonnegative(),
  symbolCount: z.number().int().nonnegative(),
  lastAnalyzedAt: z.string().nullable(),
  services: z.array(ExternalServiceSchema),
});
export type SolarPlanetSummary = z.infer<typeof SolarPlanetSummarySchema>;

export const SolarDisplayPlanetSchema = SolarPlanetSummarySchema.extend({
  members: z.array(SolarPlanetSummarySchema).optional(),
});
export type SolarDisplayPlanet = z.infer<typeof SolarDisplayPlanetSchema>;

export const SolarSystemOverviewSchema = z.object({
  satelliteGroupThreshold: z.number().int().min(1),
  planets: z.array(SolarDisplayPlanetSchema),
});
export type SolarSystemOverview = z.infer<typeof SolarSystemOverviewSchema>;

export const GitActivitySchema = z.object({
  available: z.boolean(),
  reason: z.string().nullable(),
  branch: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  dirtyFiles: z.number().int().nonnegative(),
  lastPushAt: z.string().nullable(),
  total: z.number().int().nonnegative(),
  daily: z.array(z.object({ date: z.string(), count: z.number().int().nonnegative() })),
});
export type GitActivity = z.infer<typeof GitActivitySchema>;

// --- Multi-Agent Orchestration ---
export const OrchestrationToolSchema = z.enum(['Codex', 'Claude Code', 'Antigravity']);
export type OrchestrationTool = z.infer<typeof OrchestrationToolSchema>;

export const OrchestrationRoleIdSchema = z.enum([
  'supervisor',
  'planner',
  'reviewer',
  'mainWorker',
  'advancedWorker',
]);
export type OrchestrationRoleId = z.infer<typeof OrchestrationRoleIdSchema>;

export const OrchestrationRoleAssignmentSchema = z.object({
  tool: OrchestrationToolSchema,
  model: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
});
export type OrchestrationRoleAssignment = z.infer<typeof OrchestrationRoleAssignmentSchema>;

export const OrchestrationTaskRoleSchema = z.enum(['research', 'implement', 'test', 'review']);
export type OrchestrationTaskRole = z.infer<typeof OrchestrationTaskRoleSchema>;

export const OrchestrationTaskRoutingSchema = z.object({
  research: OrchestrationRoleIdSchema,
  implement: OrchestrationRoleIdSchema,
  test: OrchestrationRoleIdSchema,
  review: OrchestrationRoleIdSchema,
});
export type OrchestrationTaskRouting = z.infer<typeof OrchestrationTaskRoutingSchema>;

export const OrchestrationSettingsSchema = z.object({
  roles: z.object({
    supervisor: OrchestrationRoleAssignmentSchema,
    planner: OrchestrationRoleAssignmentSchema,
    reviewer: OrchestrationRoleAssignmentSchema,
    mainWorker: OrchestrationRoleAssignmentSchema,
    advancedWorker: OrchestrationRoleAssignmentSchema,
  }),
  taskRouting: OrchestrationTaskRoutingSchema,
  maxReworks: z.number().int().min(0).max(2).default(1),
});
export type OrchestrationSettings = z.infer<typeof OrchestrationSettingsSchema>;

export interface OrchestrationModelOption {
  id: string;
  label: string;
}

export const SUPPORTED_ORCHESTRATION_MODELS: Record<OrchestrationTool, readonly OrchestrationModelOption[]> = {
  Antigravity: [
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
    { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
    { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
    { id: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
    { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' },
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
  ],
  Codex: [
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
    { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
    { id: 'gpt-6-astra', label: 'GPT-6 Astra' },
  ],
  'Claude Code': [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  ],
};

export const DEFAULT_ORCHESTRATION_SETTINGS: OrchestrationSettings = {
  roles: {
    supervisor: { tool: 'Antigravity', model: 'gemini-4-neon-medium', enabled: true },
    planner: { tool: 'Antigravity', model: 'gemini-4-neon-medium', enabled: true },
    reviewer: { tool: 'Antigravity', model: 'gemini-4-neon-medium', enabled: true },
    mainWorker: { tool: 'Codex', model: 'gpt-6.2-sol', enabled: true },
    advancedWorker: { tool: 'Claude Code', model: 'claude-opus-5-5', enabled: false },
  },
  taskRouting: {
    research: 'planner',
    implement: 'mainWorker',
    test: 'mainWorker',
    review: 'reviewer',
  },
  maxReworks: 1,
};

export const OrchestrationRunStatusSchema = z.enum([
  'queued',
  'planning',
  'awaiting_approval',
  'running',
  'integrating',
  'verifying',
  'reviewing',
  'awaiting_final_approval',
  'completed',
  'failed',
  'cancelled',
]);
export type OrchestrationRunStatus = z.infer<typeof OrchestrationRunStatusSchema>;

export const OrchestrationReviewVerdictSchema = z.enum(['approved', 'changes_requested']);
export type OrchestrationReviewVerdict = z.infer<typeof OrchestrationReviewVerdictSchema>;

export const OrchestrationTaskStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'failed',
  'skipped',
  'cancelled',
]);
export type OrchestrationTaskStatus = z.infer<typeof OrchestrationTaskStatusSchema>;

export const OrchestrationEventLevelSchema = z.enum(['info', 'warn', 'error', 'success']);
export type OrchestrationEventLevel = z.infer<typeof OrchestrationEventLevelSchema>;

export const OrchestrationPlanTaskSchema = z.object({
  key: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(160),
  role: OrchestrationTaskRoleSchema,
  tool: OrchestrationToolSchema,
  model: z.string().trim().min(1).max(120).optional(),
  prompt: z.string().trim().min(1).max(8000),
  ownedPaths: z.array(z.string().trim().min(1).max(240)).max(40).default([]),
  dependsOn: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});
export type OrchestrationPlanTask = z.infer<typeof OrchestrationPlanTaskSchema>;

export const OrchestrationPlanSchema = z.object({
  summary: z.string().trim().min(1).max(1200),
  verifyCommand: z.string().trim().max(300).nullable().optional(),
  tasks: z.array(OrchestrationPlanTaskSchema).min(1).max(6),
});
export type OrchestrationPlan = z.infer<typeof OrchestrationPlanSchema>;

export const OrchestrationTaskSchema = z.object({
  id: z.string(),
  runId: z.string(),
  taskKey: z.string(),
  title: z.string(),
  role: OrchestrationTaskRoleSchema,
  tool: OrchestrationToolSchema,
  model: z.string().nullable().default(null),
  prompt: z.string(),
  ownedPaths: z.array(z.string()),
  dependsOn: z.array(z.string()),
  status: OrchestrationTaskStatusSchema,
  summary: z.string().nullable(),
  errorMessage: z.string().nullable(),
  changedFiles: z.array(z.string()),
  hasPatch: z.boolean(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OrchestrationTask = z.infer<typeof OrchestrationTaskSchema>;

export const OrchestrationEventSchema = z.object({
  id: z.string(),
  runId: z.string(),
  taskId: z.string().nullable(),
  level: OrchestrationEventLevelSchema,
  phase: z.string(),
  message: z.string(),
  createdAt: z.string(),
});
export type OrchestrationEvent = z.infer<typeof OrchestrationEventSchema>;

export const OrchestrationRunSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string().nullable().default(null),
  goal: z.string(),
  orchestratorTool: OrchestrationToolSchema,
  workerTools: z.array(OrchestrationToolSchema),
  status: OrchestrationRunStatusSchema,
  branchName: z.string().nullable(),
  baseCommit: z.string().nullable(),
  commitSha: z.string().nullable(),
  verifyCommand: z.string().nullable(),
  verifyOutput: z.string().nullable(),
  reviewVerdict: OrchestrationReviewVerdictSchema.nullable().default(null),
  reviewSummary: z.string().nullable().default(null),
  reworkCount: z.number().int().min(0).default(0),
  maxReworks: z.number().int().min(0).max(2).default(1),
  roleConfig: OrchestrationSettingsSchema.nullable().default(null),
  summary: z.string().nullable(),
  errorMessage: z.string().nullable(),
  contextSummary: z.string().nullable(),
  knowledgeIds: z.array(z.string()),
  requirePlanApproval: z.boolean(),
  maxConcurrency: z.number().int().min(1).max(3),
  hasPatch: z.boolean(),
  patchTruncated: z.boolean(),
  plan: OrchestrationPlanSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type OrchestrationRun = z.infer<typeof OrchestrationRunSchema>;

export const CreateOrchestrationRunInputSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  goal: z.string().trim().min(3).max(4000),
  orchestratorTool: OrchestrationToolSchema.optional(),
  workerTools: z.array(OrchestrationToolSchema).min(1).max(3).optional(),
  knowledgeIds: z.array(z.string().min(1).max(80)).max(12).default([]),
  requirePlanApproval: z.boolean().default(true),
  maxConcurrency: z.number().int().min(1).max(3).default(2),
  maxReworks: z.number().int().min(0).max(2).default(1),
  verifyCommand: z.string().trim().max(300).optional(),
});
export type CreateOrchestrationRunInput = z.infer<typeof CreateOrchestrationRunInputSchema>;

export const WorkspaceChatResumeModeSchema = z.enum(['cli_native', 'history_replay']);
export type WorkspaceChatResumeMode = z.infer<typeof WorkspaceChatResumeModeSchema>;

export const WorkspaceChatSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  tool: OrchestrationToolSchema,
  model: z.string().nullable().default(null),
  cliSessionId: z.string().nullable().default(null),
  resumeMode: WorkspaceChatResumeModeSchema.default('history_replay'),
  latestStatus: JobStatusSchema.nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkspaceChat = z.infer<typeof WorkspaceChatSchema>;

export const WorkspaceChatTurnSchema = z.object({
  id: z.string(),
  status: JobStatusSchema,
  createdAt: z.string(),
  error: z.string().nullable(),
  message: z.string(),
  answer: z.string().nullable(),
  model: z.string().nullable().optional(),
  hasPatch: z.boolean(),
  patchTruncated: z.boolean(),
});
export type WorkspaceChatTurn = z.infer<typeof WorkspaceChatTurnSchema>;

// --- Unified Conversation-First AI Workspace Sessions (Session / Message / Run / Task / Approval) ---
export const AiSessionModeSchema = z.enum(['auto', 'single']);
export type AiSessionMode = z.infer<typeof AiSessionModeSchema>;

export const AiProviderResumeModeSchema = z.enum(['cli_native', 'context_replay']);
export type AiProviderResumeMode = z.infer<typeof AiProviderResumeModeSchema>;

export const AiProviderSessionStateSchema = z.object({
  cliSessionId: z.string().nullable(),
  resumeMode: AiProviderResumeModeSchema,
  updatedAt: z.string(),
});
export type AiProviderSessionState = z.infer<typeof AiProviderSessionStateSchema>;

export const AiRunIntentSchema = z.enum([
  'chat',
  'project_explain',
  'code_analysis',
  'small_edit',
  'dev_task',
  'complex_dev',
  'commit_request',
  'rework',
]);
export type AiRunIntent = z.infer<typeof AiRunIntentSchema>;

export const AiExecutionModeSchema = z.enum([
  'direct_answer',
  'readonly_research',
  'single_worker',
  'multi_agent',
  'commit_flow',
]);
export type AiExecutionMode = z.infer<typeof AiExecutionModeSchema>;

export const AiRunStatusSchema = z.enum([
  'queued',
  'routing',
  'running',
  'awaiting_approval',
  'verifying',
  'reviewing',
  'completed',
  'failed',
  'cancelled',
]);
export type AiRunStatus = z.infer<typeof AiRunStatusSchema>;

export const AiApprovalKindSchema = z.enum(['plan_execution', 'git_commit']);
export type AiApprovalKind = z.infer<typeof AiApprovalKindSchema>;

export const AiApprovalStatusSchema = z.enum(['pending', 'approved', 'rejected', 'superseded', 'expired']);
export type AiApprovalStatus = z.infer<typeof AiApprovalStatusSchema>;

export const AiMessageRoleSchema = z.enum(['user', 'assistant', 'system']);
export type AiMessageRole = z.infer<typeof AiMessageRoleSchema>;

export const AiSessionSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  mode: AiSessionModeSchema,
  preferredTool: OrchestrationToolSchema.nullable().default(null),
  preferredModel: z.string().nullable().default(null),
  providerSessions: z.record(z.string(), AiProviderSessionStateSchema).default({}),
  contextSummary: z.string().nullable().default(null),
  workingBaseCommit: z.string().nullable().default(null),
  hasWorkingPatch: z.boolean().default(false),
  workingPatchTruncated: z.boolean().default(false),
  workingChangedFiles: z.array(z.string()).default([]),
  workingBranchName: z.string().nullable().default(null),
  lastCommitSha: z.string().nullable().default(null),
  latestRunStatus: AiRunStatusSchema.nullable().default(null),
  activeRunCount: z.number().int().nonnegative().default(0),
  queuedRunCount: z.number().int().nonnegative().default(0),
  pendingApprovalCount: z.number().int().nonnegative().default(0),
  messageCount: z.number().int().nonnegative().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AiSession = z.infer<typeof AiSessionSchema>;

export const AiMessageSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  role: AiMessageRoleSchema,
  content: z.string(),
  runId: z.string().nullable().default(null),
  metadata: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.string(),
});
export type AiMessage = z.infer<typeof AiMessageSchema>;

export const AiRunSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  projectId: z.string(),
  userMessageId: z.string(),
  assistantMessageId: z.string().nullable().default(null),
  requestId: z.string().nullable().default(null),
  intent: AiRunIntentSchema,
  executionMode: AiExecutionModeSchema,
  status: AiRunStatusSchema,
  tool: OrchestrationToolSchema.nullable().default(null),
  model: z.string().nullable().default(null),
  isWriteOperation: z.boolean().default(false),
  dispatchesRobot: z.boolean().default(false),
  plan: OrchestrationPlanSchema.nullable().default(null),
  summary: z.string().nullable().default(null),
  streamingText: z.string().nullable().default(null),
  changedFiles: z.array(z.string()).default([]),
  hasPatch: z.boolean().default(false),
  patchTruncated: z.boolean().default(false),
  baseCommit: z.string().nullable().default(null),
  verifyCommand: z.string().nullable().default(null),
  verifyOutput: z.string().nullable().default(null),
  reviewVerdict: OrchestrationReviewVerdictSchema.nullable().default(null),
  reviewSummary: z.string().nullable().default(null),
  errorMessage: z.string().nullable().default(null),
  startedAt: z.string().nullable().default(null),
  finishedAt: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AiRun = z.infer<typeof AiRunSchema>;

export const AiTaskSchema = z.object({
  id: z.string(),
  runId: z.string(),
  sessionId: z.string(),
  taskKey: z.string(),
  title: z.string(),
  role: OrchestrationTaskRoleSchema,
  tool: OrchestrationToolSchema,
  model: z.string().nullable().default(null),
  prompt: z.string(),
  ownedPaths: z.array(z.string()).default([]),
  dependsOn: z.array(z.string()).default([]),
  status: OrchestrationTaskStatusSchema,
  summary: z.string().nullable().default(null),
  errorMessage: z.string().nullable().default(null),
  changedFiles: z.array(z.string()).default([]),
  hasPatch: z.boolean().default(false),
  startedAt: z.string().nullable().default(null),
  finishedAt: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AiTask = z.infer<typeof AiTaskSchema>;

export const AiApprovalSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  runId: z.string(),
  kind: AiApprovalKindSchema,
  status: AiApprovalStatusSchema,
  title: z.string(),
  summary: z.string(),
  payload: z.record(z.string(), z.unknown()).default({}),
  decisionNote: z.string().nullable().default(null),
  resolvedAt: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AiApproval = z.infer<typeof AiApprovalSchema>;

export const AiRunEventSchema = z.object({
  id: z.string(),
  runId: z.string(),
  sessionId: z.string(),
  taskId: z.string().nullable().default(null),
  level: OrchestrationEventLevelSchema,
  phase: z.string(),
  message: z.string(),
  createdAt: z.string(),
});
export type AiRunEvent = z.infer<typeof AiRunEventSchema>;

export const CreateAiSessionInputSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  mode: AiSessionModeSchema.default('auto'),
  preferredTool: OrchestrationToolSchema.nullable().optional(),
  preferredModel: z.string().trim().min(1).max(120).nullable().optional(),
});
export type CreateAiSessionInput = z.infer<typeof CreateAiSessionInputSchema>;

export const SendAiMessageInputSchema = z.object({
  content: z.string().trim().min(1).max(12000),
  requestId: z.string().trim().min(1).max(120).optional(),
  mode: AiSessionModeSchema.optional(),
  tool: OrchestrationToolSchema.optional(),
  model: z.string().trim().min(1).max(120).optional(),
  verifyCommand: z.string().trim().max(300).optional(),
});
export type SendAiMessageInput = z.infer<typeof SendAiMessageInputSchema>;

export const RenameAiSessionInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
});
export type RenameAiSessionInput = z.infer<typeof RenameAiSessionInputSchema>;

export const ResolveAiApprovalInputSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(2000).optional(),
  commitMessage: z.string().trim().max(500).optional(),
});
export type ResolveAiApprovalInput = z.infer<typeof ResolveAiApprovalInputSchema>;

// --- Per-Device Authentication ---
export const DeviceRoleSchema = z.enum(['admin', 'member']);
export type DeviceRole = z.infer<typeof DeviceRoleSchema>;

export const DeviceStatusSchema = z.enum(['pending', 'active', 'revoked']);
export type DeviceStatus = z.infer<typeof DeviceStatusSchema>;

export const RegisteredDeviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: DeviceRoleSchema,
  status: DeviceStatusSchema,
  userAgentSummary: z.string().nullable().default(null),
  createdBy: z.string(),
  createdAt: z.string(),
  approvedAt: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type RegisteredDevice = z.infer<typeof RegisteredDeviceSchema>;

export const DeviceEnrollmentCodeSummarySchema = z.object({
  id: z.string(),
  label: z.string(),
  role: DeviceRoleSchema,
  createdBy: z.string(),
  expiresAt: z.string(),
  usedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type DeviceEnrollmentCodeSummary = z.infer<typeof DeviceEnrollmentCodeSummarySchema>;

export const CreateDeviceEnrollCodeInputSchema = z.object({
  label: z.string().trim().min(1).max(80).default('새 기기'),
  role: DeviceRoleSchema.default('member'),
  expiresInMinutes: z.number().int().min(1).max(60).default(10),
});
export type CreateDeviceEnrollCodeInput = z.infer<typeof CreateDeviceEnrollCodeInputSchema>;

export const EnrollDeviceInputSchema = z.object({
  code: z.string().trim().min(6).max(64),
  name: z.string().trim().min(1).max(80),
});
export type EnrollDeviceInput = z.infer<typeof EnrollDeviceInputSchema>;

export const RequestDeviceApprovalInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
});
export type RequestDeviceApprovalInput = z.infer<typeof RequestDeviceApprovalInputSchema>;
