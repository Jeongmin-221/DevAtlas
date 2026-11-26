/** One filename policy for scanning and every source-preview transport. */
export function isSensitiveFile(input: string): boolean {
  const normalized = input.replace(/\\/g, '/').toLowerCase();
  const parts = normalized.split('/').filter(Boolean);
  const base = parts.at(-1) ?? '';
  if (normalized.includes('\0')) return true;
  if (parts.some(p => ['.git', '.ssh', '.aws', '.gnupg', '.kube'].includes(p))) return true;
  if (normalized.includes('.config/gh/')) return true;
  if (['.env.example', '.env.sample', '.env.template'].includes(base)) return false;
  if (base === '.env' || base.startsWith('.env.')) return true;
  if (['.netrc', '_netrc', '.npmrc', '.pypirc', '.git-credentials', 'hosts.yml',
    'id_rsa', 'id_ed25519', 'id_dsa', 'id_ecdsa', 'credentials', 'credentials.json',
    'secrets.json', 'secrets.yaml', 'secrets.yml', 'service-account.json'].includes(base)) return true;
  if (/\.(pem|key|p12|pfx|crt|cer|jks|keystore)$/.test(base)) return true;
  const source = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|cs|cpp|cc|cxx|c|h|hpp|swift|rb|php|vue|svelte|sql|css|scss|less|html|htm|glsl|wgsl|vert|frag)$/.test(base);
  return !source && /(^|[._-])(secret|secrets|credential|credentials|private[_-]?key)([._-]|$)/.test(base);
}
