/** @typedef {{id: number, title: string, state: string, project: string, changedDate: string | null, type?: string, parentId?: number, url?: string, createdBy?: string}} WorkItem */
/** @typedef {{item: WorkItem, children: WorkItemGroup[], contextOnly: boolean}} WorkItemGroup */

const DEVELOPER_WORK_ITEM_STATES = new Set(['active', 'actif', 'revue de code', 'prêt au sprint', 'new']);

/** @param {string} title @returns {'logic-app' | 'azure-function' | 'microservice' | null} */
export function detectWorkload(title) {
  const patterns = [
    /** @type {const} */ (['logic-app', /\[\s*LA\s*\]|\blogic[\s-]*apps?\b/i]),
    /** @type {const} */ (['azure-function', /\[\s*(?:AF|FA)\s*\]|\b(?:azure[\s-]*)?functions?\s+apps?\b|\bazure[\s-]*functions?\b/i]),
    /** @type {const} */ (['microservice', /\[\s*MS\s*\]|\bmicro[\s-]*services?\b/i]),
  ];
  const matches = patterns.filter(([, pattern]) => pattern.test(title));
  return matches.length === 1 ? matches[0][0] : null;
}

/** @param {{state: string}} item */
export function isInMyCourt(item) {
  return DEVELOPER_WORK_ITEM_STATES.has(item.state.trim().toLowerCase());
}

/** Types Azure DevOps qui peuvent être investigués (bugs et issues). @param {string | undefined} type */
export function isInvestigableType(type) {
  return /^(?:bug|bogue|issue|probl[eè]me)$/i.test((type ?? '').trim());
}

/** @param {{state: string}} item */
export function isTestableByAnalyst(item) {
  return /(^|[^\p{L}\p{N}])ti(?=$|[^\p{L}\p{N}])/iu.test(item.state);
}

/** @param {WorkItem[]} items @param {WorkItem[]} parents @returns {WorkItemGroup[]} */
export function groupWorkItems(items, parents) {
  const assignedIds = new Set(items.map((item) => item.id));
  const byId = new Map([...parents, ...items].map((item) => [item.id, item]));
  /** @type {Map<number, WorkItemGroup>} */
  const nodes = new Map();
  /** @type {Map<number, WorkItemGroup>} */
  const roots = new Map();

  for (const item of items) {
    let path = [item];
    const visited = new Set([item.id]);
    while ((path.at(-1).type ?? '').trim().toLowerCase() === 'task' && path.at(-1).parentId) {
      const child = path.at(-1);
      if (visited.has(child.parentId)) {
        path = [item];
        break;
      }
      visited.add(child.parentId);
      const parent = byId.get(child.parentId) ?? {
        id: child.parentId,
        title: 'Parent inaccessible',
        state: 'Indisponible',
        project: child.project,
        changedDate: null,
      };
      path.push(parent);
    }

    for (const entry of path) {
      if (!nodes.has(entry.id)) nodes.set(entry.id, { item: entry, children: [], contextOnly: !assignedIds.has(entry.id) });
    }
    for (let i = path.length - 1; i > 0; i--) {
      const parent = nodes.get(path[i].id);
      const child = nodes.get(path[i - 1].id);
      if (!parent.children.includes(child)) parent.children.push(child);
    }
    const root = nodes.get(path.at(-1).id);
    roots.set(root.item.id, root);
  }
  return sortByLatestUpdate([...roots.values()]);
}

/** @param {WorkItemGroup[]} nodes @returns {WorkItemGroup[]} */
function sortByLatestUpdate(nodes) {
  nodes.sort((a, b) => {
    const first = Date.parse(a.item.changedDate);
    const second = Date.parse(b.item.changedDate);
    if (Number.isNaN(first)) return Number.isNaN(second) ? 0 : 1;
    if (Number.isNaN(second)) return -1;
    return second - first;
  });
  for (const node of nodes) sortByLatestUpdate(node.children);
  return nodes;
}
