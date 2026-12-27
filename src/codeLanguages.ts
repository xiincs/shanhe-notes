const codeLanguages = [
  'javascript js', 'typescript ts', 'python py', 'go golang', 'java', 'cpp c++', 'c', 'csharp c#',
  'rust rs', 'php', 'ruby rb', 'swift', 'kotlin kt', 'dart', 'scala', 'lua', 'r', 'matlab',
  'html', 'css', 'scss', 'jsx', 'tsx', 'vue', 'xml', 'json', 'yaml yml', 'toml', 'markdown md',
  'sql', 'bash sh shell', 'powershell ps1', 'dockerfile', 'diff', 'mermaid', 'plaintext text txt',
].map(entry => entry.split(' '))

export function matchLanguages(query: string) {
  const matches = codeLanguages.filter(names => names.some(name => name.startsWith(query)))
  const exact = matches.findIndex(names => names.includes(query))
  if (exact > 0) matches.unshift(...matches.splice(exact, 1))
  return matches
}
