export const WORKSPACE_ORDER_PREFIX = '[작업 지시] 실행 도구: ';

export function parseWorkspaceOrder(description: string): { tool: string; prompt: string } | null {
  const [header = '', ...body] = description.split(/\r?\n/);
  if (!header.startsWith(WORKSPACE_ORDER_PREFIX)) return null;
  return { tool: header.slice(WORKSPACE_ORDER_PREFIX.length).trim(), prompt: body.join('\n').trim() };
}
