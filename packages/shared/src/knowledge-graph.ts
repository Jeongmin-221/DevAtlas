import type { EntityType, KnowledgeType, LinkRelation } from './schemas.js';

export interface KnowledgeGraphNode {
  key: string;
  id: string;
  type: EntityType;
  title: string;
  sessionId?: string | null;
  materialType?: KnowledgeType;
  missing?: boolean;
}

export interface KnowledgeGraphEdge {
  id: string;
  source: string;
  target: string;
  relation: LinkRelation | 'contains';
  missing?: boolean;
}

export interface KnowledgeGraph {
  root: string;
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  truncated: boolean;
}
