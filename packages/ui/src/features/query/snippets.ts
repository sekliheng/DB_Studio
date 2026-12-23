/** Snippet body as plain text: ${1:name} -> name, $0 -> ''. */
export function snippetText(body: string): string {
  return body.replace(/\$\{\d+:([^}]*)\}/g, '$1').replace(/\$\d+/g, '');
}
