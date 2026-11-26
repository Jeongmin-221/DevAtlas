import type { ExternalServiceCategory } from '@devatlas/shared';
import type { DetectedExternalService, ScannedFile } from './types.js';

interface ServiceRule {
  name: string;
  category: ExternalServiceCategory;
  defaultRole: string;
  docsUrl: string;
  /** SDK import / require 패턴 (실제 코드 파일에서 import 시 근거 기록) */
  importPatterns: RegExp[];
  /** 알려진 공개 API 도메인 패턴 */
  domainPatterns: RegExp[];
  /** 환경변수 이름 패턴 (값은 절대 읽거나 저장하지 않고 변수 이름만 근거로 기록) */
  envNamePatterns: RegExp[];
}

const SERVICE_RULES: ServiceRule[] = [
  {
    name: 'OpenAI API',
    category: 'ai',
    defaultRole: 'LLM / 임베딩 / 생성형 AI 연동',
    docsUrl: 'https://platform.openai.com/docs',
    importPatterns: [/from\s+['"]openai(?:\/[^'"]*)?['"]|import\s+openai\b|require\(['"]openai['"]\)/],
    domainPatterns: [/api\.openai\.com/],
    envNamePatterns: [/\bOPENAI_API_KEY\b/],
  },
  {
    name: 'Gemini API',
    category: 'ai',
    defaultRole: 'Google Gemini 모델 연동',
    docsUrl: 'https://ai.google.dev/gemini-api/docs',
    importPatterns: [/from\s+['"]@google\/(?:genai|generative-ai)['"]|import\s+google\.generativeai\b|from\s+google\s+import\s+genai\b/],
    domainPatterns: [/generativelanguage\.googleapis\.com/],
    envNamePatterns: [/\b(?:GEMINI_API_KEY|GOOGLE_AI_API_KEY)\b/],
  },
  {
    name: 'Anthropic API',
    category: 'ai',
    defaultRole: 'Claude LLM 연동',
    docsUrl: 'https://docs.anthropic.com',
    importPatterns: [/from\s+['"]@anthropic-ai\/sdk['"]|import\s+anthropic\b/],
    domainPatterns: [/api\.anthropic\.com/],
    envNamePatterns: [/\bANTHROPIC_API_KEY\b/],
  },
  {
    name: 'Firebase',
    category: 'data',
    defaultRole: 'BaaS / Firestore / 인증 / 푸시 알림',
    docsUrl: 'https://firebase.google.com/docs',
    importPatterns: [/from\s+['"]firebase(?:\/[^'"]*)?['"]|from\s+['"]firebase-admin(?:\/[^'"]*)?['"]/],
    domainPatterns: [/firestore\.googleapis\.com|firebaseio\.com/],
    envNamePatterns: [/\b(?:FIREBASE_API_KEY|FIREBASE_PROJECT_ID)\b/],
  },
  {
    name: 'Supabase',
    category: 'data',
    defaultRole: 'PostgreSQL BaaS / 인증 / 스토리지',
    docsUrl: 'https://supabase.com/docs',
    importPatterns: [/from\s+['"]@supabase\/supabase-js['"]|from\s+supabase\s+import/],
    domainPatterns: [/\.supabase\.co\b/],
    envNamePatterns: [/\b(?:SUPABASE_URL|NEXT_PUBLIC_SUPABASE_URL)\b/],
  },
  {
    name: 'Auth0',
    category: 'auth',
    defaultRole: '외부 OAuth / SSO 인증 서비스',
    docsUrl: 'https://auth0.com/docs',
    importPatterns: [/from\s+['"]@auth0\/[^'"]+['"]/],
    domainPatterns: [/\.auth0\.com\b/],
    envNamePatterns: [/\bAUTH0_DOMAIN\b/],
  },
  {
    name: 'Stripe',
    category: 'payment',
    defaultRole: '결제 및 구독 빌링 연동',
    docsUrl: 'https://docs.stripe.com',
    importPatterns: [/from\s+['"]stripe['"]|from\s+['"]@stripe\/[^'"]+['"]|import\s+stripe\b/],
    domainPatterns: [/api\.stripe\.com/],
    envNamePatterns: [/\b(?:STRIPE_SECRET_KEY|STRIPE_PUBLISHABLE_KEY)\b/],
  },
  {
    name: 'Toss Payments',
    category: 'payment',
    defaultRole: '국내 결제 API 연동',
    docsUrl: 'https://docs.tosspayments.com',
    importPatterns: [/from\s+['"]@tosspayments\/[^'"]+['"]/],
    domainPatterns: [/api\.tosspayments\.com/],
    envNamePatterns: [/\bTOSS_PAYMENTS_CLIENT_KEY\b/],
  },
  {
    name: 'Google AdMob',
    category: 'ads',
    defaultRole: '모바일 광고 수익화 연동',
    docsUrl: 'https://developers.google.com/admob',
    importPatterns: [/from\s+['"]@capacitor-community\/admob['"]|react-native-google-mobile-ads|com\.google\.android\.gms\.ads/],
    domainPatterns: [/googleads\.g\.doubleclick\.net|pagead2\.googlesyndication\.com/],
    envNamePatterns: [/\b(?:ADMOB_APP_ID|ADMOB_BANNER_ID|ADMOB_INTERSTITIAL_ID)\b/],
  },
  {
    name: 'AWS SDK / Cloud',
    category: 'infra',
    defaultRole: '클라우드 스토리지(S3) 및 AWS 인프라',
    docsUrl: 'https://docs.aws.amazon.com',
    importPatterns: [/from\s+['"]@aws-sdk\/[^'"]+['"]|from\s+['"]aws-sdk['"]|import\s+boto3\b/],
    domainPatterns: [/\.amazonaws\.com\b/],
    envNamePatterns: [/\b(?:AWS_S3_BUCKET|AWS_REGION)\b/],
  },
  {
    name: 'Cloudflare',
    category: 'infra',
    defaultRole: 'Workers / R2 / CDN 인프라',
    docsUrl: 'https://developers.cloudflare.com',
    importPatterns: [/from\s+['"]@cloudflare\/[^'"]+['"]|from\s+['"]cloudflare['"]/],
    domainPatterns: [/api\.cloudflare\.com/],
    envNamePatterns: [/\b(?:CLOUDFLARE_ACCOUNT_ID|CLOUDFLARE_R2_BUCKET)\b/],
  },
  {
    name: 'Sentry',
    category: 'infra',
    defaultRole: '오류 모니터링 및 성능 추적',
    docsUrl: 'https://docs.sentry.io',
    importPatterns: [/from\s+['"]@sentry\/[^'"]+['"]|import\s+sentry_sdk\b/],
    domainPatterns: [/ingest\.sentry\.io/],
    envNamePatterns: [/\bSENTRY_DSN\b/],
  },
  {
    name: 'Google Maps / Mapbox',
    category: 'other',
    defaultRole: '지도 및 위치 정보 API',
    docsUrl: 'https://developers.google.com/maps/documentation',
    importPatterns: [/from\s+['"]mapbox-gl['"]|from\s+['"]@googlemaps\/[^'"]+['"]/],
    domainPatterns: [/maps\.googleapis\.com|api\.mapbox\.com/],
    envNamePatterns: [/\b(?:GOOGLE_MAPS_API_KEY|MAPBOX_ACCESS_TOKEN)\b/],
  },
];

/**
 * 스캔된 코드 파일에서 실제 외부 네트워크 서비스(SDK import, 공개 API 도메인, 환경변수 이름)를
 * 보수적으로 정적 탐지한다.
 * - 일반 npm/Python 패키지 전체를 탐지하지 않는다.
 * - API 키/토큰 등 실제 비밀값은 절대 수집·저장하지 않고 변수명/근거만 기록한다.
 * - 탐지 결과는 auto_detected 상태로 기록되어 사용자 확인 상태와 구분된다.
 */
export function detectExternalServices(files: ScannedFile[]): DetectedExternalService[] {
  const hits = new Map<
    string,
    {
      rule: ServiceRule;
      evidence: Set<string>;
      relatedNodeKeys: Set<string>;
    }
  >();

  for (const file of files) {
    // 테스트 파일 및 외부 서비스 탐지 규칙 파일 자체의 목업/정규식 문자열은 제외해 오탐 방지
    if (/\.(test|spec)\.[a-z0-9]+$/i.test(file.relativePath)) continue;
    if (/(?:^|\/)service-detector\.[a-z0-9]+$/i.test(file.relativePath)) continue;

    const content = file.content;
    const fileKey = `file:${file.relativePath}`;

    for (const rule of SERVICE_RULES) {
      const matchedReasons: string[] = [];

      for (const pat of rule.importPatterns) {
        if (pat.test(content)) {
          matchedReasons.push(`SDK import (${file.relativePath})`);
          break;
        }
      }
      for (const pat of rule.domainPatterns) {
        const m = content.match(pat);
        if (m) {
          matchedReasons.push(`API 도메인 ${m[0]} (${file.relativePath})`);
          break;
        }
      }
      for (const pat of rule.envNamePatterns) {
        const m = content.match(pat);
        if (m) {
          matchedReasons.push(`환경변수 이름 ${m[0]} 참조 (${file.relativePath})`);
          break;
        }
      }

      if (matchedReasons.length > 0) {
        let entry = hits.get(rule.name);
        if (!entry) {
          entry = {
            rule,
            evidence: new Set<string>(),
            relatedNodeKeys: new Set<string>(),
          };
          hits.set(rule.name, entry);
        }
        for (const reason of matchedReasons) {
          if (entry.evidence.size < 8) entry.evidence.add(reason);
        }
        if (entry.relatedNodeKeys.size < 12) {
          entry.relatedNodeKeys.add(fileKey);
        }
      }
    }
  }

  return Array.from(hits.values()).map(({ rule, evidence, relatedNodeKeys }) => ({
    name: rule.name,
    category: rule.category,
    role: rule.defaultRole,
    docsUrl: rule.docsUrl,
    evidence: Array.from(evidence),
    relatedNodeKeys: Array.from(relatedNodeKeys),
  }));
}
