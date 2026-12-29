// A small HTML reader: enough to find elements, attributes, text and where they start.
export interface MarkupNode {
  tag: string;
  attrs: Map<string, string>;
  children: (MarkupNode | string)[];
  start: number;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const TOKEN = /<!--[\s\S]*?-->|<![^>]*>|<\/([a-zA-Z][\w:-]*)[^>]*>|<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g;
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', times: '×' };

const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return ENTITIES[code] ?? whole;
    const value = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return value <= 0x10ffff ? String.fromCodePoint(value) : whole;
  });

export function parseMarkup(source: string): MarkupNode {
  const root: MarkupNode = { tag: '#root', attrs: new Map(), children: [], start: 0 };
  const stack = [root];
  const tokens = new RegExp(TOKEN);
  for (let match = tokens.exec(source); match; match = tokens.exec(source)) {
    const [whole, closing, opening, attributes] = match;
    const parent = stack.at(-1)!;
    if (closing) {
      const index = stack.findLastIndex((node) => node.tag === closing.toLowerCase());
      if (index > 0) stack.length = index;
    } else if (opening) {
      const node: MarkupNode = { tag: opening.toLowerCase(), attrs: new Map(), children: [], start: match.index };
      for (const [, key, double, single, bare] of attributes!.matchAll(ATTRIBUTE)) {
        node.attrs.set(key!.toLowerCase(), decode(double ?? single ?? bare ?? ''));
      }
      parent.children.push(node);
      if (RAW.has(node.tag)) {
        const end = new RegExp(`</${node.tag}`, 'ig');
        end.lastIndex = tokens.lastIndex;
        const stop = end.exec(source)?.index ?? source.length;
        node.children.push(source.slice(tokens.lastIndex, stop));
        tokens.lastIndex = stop;
        stack.push(node);
      } else if (!VOID.has(node.tag) && !attributes!.endsWith('/')) stack.push(node);
    } else if (!whole.startsWith('<!')) {
      // A "<" that opens no tag, as in {{ taken < places }}, is part of the text around it.
      const text = decode(whole);
      if (typeof parent.children.at(-1) === 'string') parent.children[parent.children.length - 1] += text;
      else parent.children.push(text);
    }
  }
  return root;
}
