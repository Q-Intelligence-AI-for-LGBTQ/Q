import { unified } from 'unified';
import remarkParse from 'remark-parse';

interface SpeechNode {
  type: string;
  value?: string;
  alt?: string;
  children?: SpeechNode[];
}

function readNode(node: SpeechNode): string {
  if (['definition', 'html', 'code'].includes(node.type)) return '';
  if (node.children) return node.children.map(readNode).join(['root', 'list', 'listItem'].includes(node.type) ? '\n' : '');
  return node.value ?? node.alt ?? '';
}

export function toNovaSpeechText(reply: string): string {
  return readNode(unified().use(remarkParse).parse(reply))
    .replace(/https?:\/\/[^\s<>]+/gi, '')
    .trim();
}
