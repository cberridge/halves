// Pure logic about a Tab itself. No DOM, no Firebase.

/** The first word of a display name, or '' if there isn't one. */
export const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0];

/**
 * The Tab's title: both people's first names, yours first, e.g. "Chris & Catherine".
 * A missing name is left out. With neither name, it's "Halves".
 */
export function tabTitle(names, members, me) {
  const order = [me, ...members.filter((uid) => uid !== me)];
  const first = order.map((uid) => firstName(names?.[uid])).filter(Boolean);
  return first.length ? first.join(' & ') : 'Halves';
}

/** The size to draw a photo at so that neither side is longer than `max`, keeping its shape. */
export function fitWithin(width, height, max) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}
