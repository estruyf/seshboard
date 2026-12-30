import { parse } from 'es-module-lexer/js';
import { INVALID, rewriteLocation, type ResolveModule } from './rewrite.ts';

/** What a module imports, resolved, and its code with those addresses in it. */
export interface RewrittenModule {
  code: string;
  /** The canvas's own modules it needs, as paths. */
  imports: string[];
}

export function rewriteModule(code: string, path: string, origin: string, resolve: ResolveModule): RewrittenModule {
  const imports: string[] = [];
  let out = '';
  let at = 0;
  const put = (from: number, to: number, text: string) => {
    out += rewriteLocation(code.slice(at, from)) + text;
    at = to;
  };
  const name = (specifier: string): string | null => {
    const to = resolve(specifier, path);
    if (!to) return null;
    if ('url' in to) return to.url;
    imports.push(to.path);
    return `${INVALID}${to.path}`;
  };
  for (const found of parse(code)[0]) {
    if (found.d === -2) {
      // `import.meta`: the address the module has there.
      put(found.ss, found.se, `({url:${JSON.stringify(`${origin}${path}`)}})`);
    } else if (found.n !== undefined) {
      const to = name(found.n);
      if (to !== null) put(found.s, found.e, found.d >= 0 ? JSON.stringify(to) : to.replace(/["'\\]/g, encodeURIComponent));
    } else if (found.d >= 0) {
      // Known only when it runs.
      put(found.ss, code.indexOf('(', found.ss) + 1, `__sbImport(${JSON.stringify(path)},`);
    }
  }
  return { code: out + rewriteLocation(code.slice(at)), imports: [...new Set(imports)] };
}
