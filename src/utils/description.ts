/** Piece of a video description: plain text, a web link or a time of the video. */
export type DescriptionPart =
  | { type: 'text'; text: string }
  | { type: 'link'; text: string; url: string }
  | { type: 'time'; text: string; seconds: number };

// Links stop at the characters that change the direction of the text, which could disguise the address.
const LINK = String.raw`(?:https?:\/\/|(?<![\w@.\/-])www\.)[^\s<>"\u200E\u200F\u202A-\u202E\u2066-\u2069]+`;
const TIME = String.raw`(?<![\w:.,\/-])(?:\d{1,2}:)?[0-5]?\d:[0-5]\d(?![\w:]|[.,\/-]\d)`;
const PARTS_RE = new RegExp(`(?<link>${LINK})|(?<time>${TIME})`, 'gi');

/** Splits the description, which anyone can write, so it can be shown without treating it as HTML. */
export function parseDescription(description: string): DescriptionPart[] {
  const parts: DescriptionPart[] = [];
  let end = 0;
  for (const match of description.matchAll(PARTS_RE)) {
    const { link, time } = match.groups!;
    const part = link ? parseLink(link) : { type: 'time' as const, text: time, seconds: toSeconds(time) };
    if (!part) continue;
    if (match.index > end) parts.push({ type: 'text', text: description.slice(end, match.index) });
    parts.push(part);
    end = match.index + part.text.length;
  }
  if (end < description.length) parts.push({ type: 'text', text: description.slice(end) });
  return parts;
}

function parseLink(match: string): DescriptionPart | null {
  const text = trimLink(match);
  const address = /^www\./i.test(text) ? `https://${text}` : text;
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  // In https://youtube.com@example.com the site is example.com: too misleading to be a link.
  return url.username || url.password ? null : { type: 'link', text, url: url.href };
}

/** Without the punctuation of the sentence around it: a closing bracket is kept if it was opened inside. */
function trimLink(link: string): string {
  for (;;) {
    const last = link.at(-1)!;
    const open = { ')': '(', ']': '[', '}': '{' }[last];
    const extra = open ? link.split(last).length > link.split(open).length : /[.,;:!?'*_~»”’…]/.test(last);
    if (!extra) return link;
    link = link.slice(0, -1);
  }
}

function toSeconds(time: string): number {
  return time.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}
