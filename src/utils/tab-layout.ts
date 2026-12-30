export const TAB_IDS = ['chat', 'notes', 'comments', 'info', 'transcript'] as const;
export type TabId = (typeof TAB_IDS)[number];

export const WINDOW_IDS = ['left', 'right'] as const;
export type WindowId = (typeof WINDOW_IDS)[number];

/** Tabs of a window, in order, and the selected one (null only when it has none). */
export interface TabWindow {
  tabs: TabId[];
  active: TabId | null;
}

/** Which window each tab is in: every tab is in exactly one. */
export type TabLayout = Record<WindowId, TabWindow>;

// How many tabs have been added since layouts are saved: an older one may lack them.
const ADDED_TABS = 2;

export const DEFAULT_TAB_LAYOUT: TabLayout = {
  left: { tabs: ['chat', 'notes'], active: 'notes' },
  right: { tabs: ['comments', 'info', 'transcript'], active: 'comments' }
};

/**
 * The saved layout, or the default one if it isn't valid (e.g. a tab is repeated). The tabs added to
 * the app since it was saved go in their default window, after the same tab as in the default layout
 * or last if that one isn't there.
 */
export function normalizeTabLayout(saved: unknown): TabLayout {
  const windows = WINDOW_IDS.map(id => (saved as Partial<TabLayout> | null | undefined)?.[id]);
  const validWindows = windows.every(w =>
    Array.isArray(w?.tabs) && (w.tabs.length ? w.tabs.includes(w.active as TabId) : w.active === null)
  );
  if (!validWindows) return DEFAULT_TAB_LAYOUT;

  const tabs = windows.flatMap(w => w!.tabs);
  const missing = TAB_IDS.filter(id => !tabs.includes(id));
  if (missing.length > ADDED_TABS || tabs.length + missing.length !== TAB_IDS.length) return DEFAULT_TAB_LAYOUT;

  const [left, right] = WINDOW_IDS.map((id, i) => {
    const { tabs, active } = windows[i]!;
    const defaults = DEFAULT_TAB_LAYOUT[id].tabs;
    const all = [...tabs];
    for (const tab of missing.filter(tab => defaults.includes(tab))) {
      const previous = all.indexOf(defaults[defaults.indexOf(tab) - 1]);
      all.splice(previous < 0 ? all.length : previous + 1, 0, tab);
    }
    return { tabs: all, active: active ?? all[0] ?? null };
  });
  return { left, right };
}

/**
 * Moves a tab to a position of a window (its own or the other one) and selects it there. Without
 * an index it goes last, or stays where it is if it already was in that window. The window it
 * leaves selects the neighbouring tab.
 */
export function moveTab(layout: TabLayout, tab: TabId, to: WindowId, index: number | null): TabLayout {
  const from = WINDOW_IDS.find(id => layout[id].tabs.includes(tab))!;
  if (from === to && index === null) return { ...layout, [to]: { ...layout[to], active: tab } };

  const oldIndex = layout[from].tabs.indexOf(tab);
  const rest = layout[from].tabs.filter(t => t !== tab);
  const active = layout[from].active === tab ? rest[oldIndex] ?? rest.at(-1) ?? null : layout[from].active;
  const without = { ...layout, [from]: { tabs: rest, active } };

  const target = without[to].tabs;
  const position = index ?? target.length;
  return { ...without, [to]: { tabs: [...target.slice(0, position), tab, ...target.slice(position)], active: tab } };
}
