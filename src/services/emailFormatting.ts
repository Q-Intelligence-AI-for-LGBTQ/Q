// Shared by the editor and server. Only formatting supported by Q is accepted.
export const emailFont = 'Inter, Arial, sans-serif';
export const escapeEmailText = (value: string) => value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export const plainEmailHtml = (value: string) => escapeEmailText(value).replace(/\r\n|\r|\n/g, '<br>');

export function emailFormattingStyle(value: string): string {
  return value.split(';').flatMap(declaration => {
    const [property, ...parts] = declaration.split(':');
    const key = property.trim().toLowerCase(), val = parts.join(':').trim().toLowerCase();
    if (key === 'text-align' && /^(left|center|right)$/.test(val)) return [`${key}:${val}`];
    if (key === 'font-size' && /^(10|12|14|16|18|20|24|28|32)px$/.test(val)) return [`${key}:${val}`];
    if (key === 'font-weight' && /^(bold|normal|[1-9]00)$/.test(val)) return [`${key}:${val}`];
    if (key === 'font-style' && /^(italic|normal)$/.test(val)) return [`${key}:${val}`];
    if (key === 'text-decoration' && /^(underline|line-through|none)$/.test(val)) return [`${key}:${val}`];
    return [];
  }).join(';');
}

export function sanitizeEmailBody(value: string): string {
  const allowed = new Set(['p','div','span','br','b','strong','i','em','u','s','blockquote','ul','ol','li','a']);
  return value.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<[^>]*>/g, tag => {
      const match = tag.match(/^<(\/?)\s*([a-z0-9]+)\b/i);
      if (!match) return '';
      const name = match[2].toLowerCase();
      // execCommand emits <font size="...">; convert to fixed Inter spans.
      if (name === 'font') {
        if (match[1]) return '</span>';
        const size = tag.match(/\bsize\s*=\s*["']?([1-7])/i)?.[1];
        return `<span${size ? ` style="font-size:${[10,12,14,18,24,28,32][Number(size)-1]}px"` : ''}>`;
      }
      if (!allowed.has(name)) return '';
      if (match[1]) return name === 'br' ? '' : `</${name}>`;
      const style = emailFormattingStyle(tag.match(/\bstyle\s*=\s*(["'])(.*?)\1/i)?.[2] || '');
      const href = tag.match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2] || '';
      const link = name === 'a' && /^(https?:\/\/|mailto:)[^\s<>"']+$/i.test(href) ? ` href="${escapeEmailText(href.replace(/&amp;/g, '&'))}"` : '';
      return `<${name}${style ? ` style="${style}"` : ''}${link}>`;
    });
}
