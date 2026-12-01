const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

export function renderPrompt(template: string, vars: Record<string, string | undefined>): string {
  return template.replace(PLACEHOLDER, (_match, key: string) => vars[key] ?? '');
}
