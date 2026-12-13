import type { ScreenplayBlock } from "./screenplay";

export const OUTLINE_LEVELS = ["act", "sequence", "scene"] as const;
export type OutlineLevel = (typeof OUTLINE_LEVELS)[number];

export interface OutlineMarker {
  id: string;
  level: OutlineLevel;
  title: string;
  description: string;
  startPage: number;
  pageLength: number;
  color: string;
  parentId?: string;
  scriptBlockId?: string;
}

export interface ScriptPagePosition {
  blockId: string;
  page: number;
}

export const PAGE_WIDTH = 128;
export const MIN_TIMELINE_PAGES = 12;
const SCRIPT_PAGE_HEIGHT_PX = 1056;
const SCRIPT_PAGE_MARGIN_PX = 48;
const SCRIPT_FIRST_LINE_INSET_PX = 74;
const SCRIPT_BASE_LINE_HEIGHT_PX = 14 * 1.35;
const SCRIPT_LINES_PER_PAGE =
  Math.floor(
    (SCRIPT_PAGE_HEIGHT_PX - 2 * SCRIPT_PAGE_MARGIN_PX - 2 * SCRIPT_FIRST_LINE_INSET_PX) /
      SCRIPT_BASE_LINE_HEIGHT_PX,
  ) + 2;
const MIN_SCENE_PAGE_LENGTH = 0.15;

const COLORS: Record<OutlineLevel, string[]> = {
  act: ["#7dbb93", "#6fa5e2", "#b893d2"],
  sequence: ["#b794db", "#83bb8a", "#e7aa64"],
  scene: ["#edc16f", "#82aee3", "#87c49b", "#e39488"],
};

const LEVEL_NAMES: Record<OutlineLevel, string> = {
  act: "Act",
  sequence: "Sequence",
  scene: "Scene",
};

export function getPageCount(markers: OutlineMarker[], blocks: ScreenplayBlock[]): number {
  const scriptPages = estimateScriptPages(blocks);
  const outlinePages = markers.reduce(
    (maximum, marker) => Math.max(maximum, Math.ceil(marker.startPage + marker.pageLength - 1)),
    0,
  );
  return Math.max(MIN_TIMELINE_PAGES, scriptPages, outlinePages);
}

export function estimateScriptPages(blocks: ScreenplayBlock[]): number {
  return Math.max(
    1,
    ...estimateBlockPagePositions(blocks).map((position) => position.page),
  );
}

export function estimateBlockPagePositions(blocks: ScreenplayBlock[]): ScriptPagePosition[] {
  let currentPage = 1;
  let currentLine = 0;
  const positions: ScriptPagePosition[] = [];

  for (let index = 0; index < blocks.length;) {
    const block = blocks[index];
    if (block.dualDialogueGroupId) {
      let end = index + 1;
      const columnLines = [0, 0];
      columnLines[block.dualDialogueColumn ?? 0] += estimateBlockLines(block);
      while (
        end < blocks.length &&
        blocks[end].dualDialogueGroupId === block.dualDialogueGroupId
      ) {
        const groupedBlock = blocks[end];
        columnLines[groupedBlock.dualDialogueColumn ?? 0] += estimateBlockLines(groupedBlock);
        end += 1;
      }
      const groupLines = Math.max(columnLines[0], columnLines[1]);
      if (currentLine > 0 && currentLine + groupLines > SCRIPT_LINES_PER_PAGE) {
        currentPage += 1;
        currentLine = 0;
      }
      for (let groupIndex = index; groupIndex < end; groupIndex += 1) {
        positions.push({ blockId: blocks[groupIndex].id, page: currentPage });
      }
      currentLine += groupLines;
      index = end;
      continue;
    }

    const blockLines = estimateBlockLines(block);
    if (currentLine > 0 && currentLine + blockLines > SCRIPT_LINES_PER_PAGE) {
      currentPage += 1;
      currentLine = 0;
    }
    currentLine += blockLines;
    positions.push({ blockId: block.id, page: currentPage });
    index += 1;
  }
  return positions;
}

export function createOutlineMarker(
  level: OutlineLevel,
  markers: OutlineMarker[],
  pageCount: number,
  options: { parentId?: string; scriptBlockId?: string; title?: string; page?: number } = {},
): OutlineMarker {
  const sameLevel = markers.filter((marker) => marker.level === level);
  const parent = options.parentId
    ? markers.find((marker) => marker.id === options.parentId)
    : undefined;
  const siblings = sameLevel.filter((marker) => marker.parentId === options.parentId);
  const childLength =
    level === "scene"
      ? 1
      : level === "sequence"
        ? 1
        : Math.max(1, Math.ceil(pageCount / 3));
  const requestedPage =
    options.page ??
    findFirstAvailableOutlinePage(
      markers,
      level,
      options.parentId,
      childLength,
      parent?.startPage ?? 1,
      parent ? parent.startPage + parent.pageLength : Number.POSITIVE_INFINITY,
    ) ??
    nextAvailablePage(siblings);
  const maximumPage = parent
    ? parent.startPage + parent.pageLength - childLength
    : Number.MAX_SAFE_INTEGER;
  const startPage = parent
    ? Math.max(parent.startPage, Math.min(requestedPage, maximumPage))
    : requestedPage;
  const palette = COLORS[level];
  const number = sameLevel.length + 1;

  return {
    id: crypto.randomUUID(),
    level,
    title:
      options.title ??
      (level === "act" ? `ACT ${numberText(number)}` : `${LEVEL_NAMES[level]} ${number}`),
    description: "",
    startPage,
    pageLength: parent
      ? Math.min(childLength, parent.startPage + parent.pageLength - startPage)
      : childLength,
    color: palette[(number - 1) % palette.length],
    ...(options.parentId ? { parentId: options.parentId } : {}),
    ...(options.scriptBlockId ? { scriptBlockId: options.scriptBlockId } : {}),
  };
}

export function findFirstAvailableOutlinePage(
  markers: OutlineMarker[],
  level: OutlineLevel,
  parentId: string | undefined,
  pageLength: number,
  minimumPage = 1,
  maximumPage = Number.POSITIVE_INFINITY,
): number | undefined {
  const siblings = markers
    .filter((marker) => marker.level === level && marker.parentId === parentId)
    .sort((left, right) => left.startPage - right.startPage);
  let candidatePage = minimumPage;
  for (const sibling of siblings) {
    if (candidatePage + pageLength <= sibling.startPage) return candidatePage;
    candidatePage = Math.max(candidatePage, sibling.startPage + sibling.pageLength);
  }
  return candidatePage + pageLength <= maximumPage ? candidatePage : undefined;
}

export function createDefaultActMarkers(pageCount: number): OutlineMarker[] {
  const totalPages = Math.max(MIN_TIMELINE_PAGES, pageCount);
  const pagesPerAct = Math.ceil(totalPages / 3);
  return ["ACT ONE", "ACT TWO", "ACT THREE"].map((title, index) => {
    const startPage = index * pagesPerAct + 1;
    return {
      id: crypto.randomUUID(),
      level: "act" as const,
      title,
      description: "",
      startPage,
      pageLength: Math.max(1, Math.min(pagesPerAct, totalPages - startPage + 1)),
      color: COLORS.act[index],
    };
  });
}

export function createOutlineFromBlocks(blocks: ScreenplayBlock[]): OutlineMarker[] {
  const positions = estimateBlockPagePositions(blocks);
  const pageCount = Math.max(MIN_TIMELINE_PAGES, estimateScriptPages(blocks));
  const acts = createDefaultActMarkers(pageCount);
  const sceneBlocks = blocks
    .map((block, index) => ({ block, index }))
    .filter(({ block }) => block.type === "scene-heading");
  const sceneCountsByPage = sceneBlocks.reduce<Record<number, number>>((counts, scene) => {
    const page = positions[scene.index].page;
    counts[page] = (counts[page] ?? 0) + 1;
    return counts;
  }, {});
  const sceneIndicesByPage: Record<number, number> = {};
  const scenes = sceneBlocks.map(({ block, index }, sceneIndex) => {
      const nextScene = blocks.findIndex(
        (candidate, candidateIndex) => candidateIndex > index && candidate.type === "scene-heading",
      );
      const description = blocks
        .slice(index + 1, nextScene === -1 ? blocks.length : nextScene)
        .find((candidate) => candidate.type === "action")?.text.trim();
      const page = positions[index].page;
      const indexOnPage = sceneIndicesByPage[page] ?? 0;
      sceneIndicesByPage[page] = indexOnPage + 1;
      const scenesOnPage = sceneCountsByPage[page];

      return {
        id: crypto.randomUUID(),
        level: "scene" as const,
        title: block.text,
        description: description ?? "",
        startPage: page + indexOnPage / scenesOnPage,
        pageLength: 1 / scenesOnPage,
        color: COLORS.scene[sceneIndex % COLORS.scene.length],
        scriptBlockId: block.id,
      };
    });
  return [...acts, ...scenes];
}

export function isOutlineMarker(value: unknown): value is OutlineMarker {
  if (typeof value !== "object" || value === null) return false;
  const marker = value as Partial<OutlineMarker>;
  return (
    typeof marker.id === "string" &&
    isOutlineLevel(marker.level) &&
    typeof marker.title === "string" &&
    typeof marker.description === "string" &&
    typeof marker.startPage === "number" &&
    Number.isFinite(marker.startPage) &&
    marker.startPage >= 1 &&
    typeof marker.pageLength === "number" &&
    Number.isFinite(marker.pageLength) &&
    marker.pageLength > 0 &&
    typeof marker.color === "string" &&
    /^#[0-9a-f]{6}$/i.test(marker.color) &&
    (marker.parentId === undefined || typeof marker.parentId === "string") &&
    (marker.scriptBlockId === undefined || typeof marker.scriptBlockId === "string")
  );
}

export function isOutlineLevel(value: unknown): value is OutlineLevel {
  return typeof value === "string" && OUTLINE_LEVELS.some((level) => level === value);
}

export function moveOutlineMarker(
  markers: OutlineMarker[],
  id: string,
  requestedPage: number,
): OutlineMarker[] {
  const marker = markers.find((candidate) => candidate.id === id);
  if (!marker) return markers;

  const parent = marker.parentId
    ? markers.find((candidate) => candidate.id === marker.parentId)
    : undefined;
  const minimumPage = parent?.startPage ?? 1;
  const maximumPage = parent
    ? parent.startPage + parent.pageLength - marker.pageLength
    : Number.MAX_SAFE_INTEGER;
  const startPage = Math.max(minimumPage, Math.min(maximumPage, requestedPage));
  const shift = startPage - marker.startPage;
  if (shift === 0) return markers;

  const siblings = markers
    .filter(
      (candidate) =>
        candidate.id !== id &&
        candidate.level === marker.level &&
        candidate.parentId === marker.parentId,
    )
    .sort((left, right) => left.startPage - right.startPage);
  const collides = siblings.some(
    (sibling) =>
      startPage < sibling.startPage + sibling.pageLength &&
      startPage + marker.pageLength > sibling.startPage,
  );

  if (collides) {
    const ordered = [...siblings];
    const insertionIndex = ordered.findIndex((sibling) => startPage < sibling.startPage);
    ordered.splice(insertionIndex === -1 ? ordered.length : insertionIndex, 0, marker);
    const totalLength = ordered.reduce((total, sibling) => total + sibling.pageLength, 0);
    if (parent && totalLength > parent.pageLength) return markers;

    let nextPage = parent?.startPage ?? Math.min(...ordered.map((sibling) => sibling.startPage));
    const shifts = new Map<string, number>();
    for (const sibling of ordered) {
      const siblingShift = nextPage - sibling.startPage;
      shifts.set(sibling.id, siblingShift);
      for (const descendantId of getDescendantIds(markers, sibling.id)) {
        shifts.set(descendantId, siblingShift);
      }
      nextPage += sibling.pageLength;
    }

    return markers.map((candidate) => {
      const siblingShift = shifts.get(candidate.id);
      return siblingShift === undefined
        ? candidate
        : { ...candidate, startPage: candidate.startPage + siblingShift };
    });
  }

  const descendantIds = getDescendantIds(markers, id);
  const movedIds = new Set([id, ...descendantIds]);
  return markers.map((candidate) =>
    movedIds.has(candidate.id)
      ? { ...candidate, startPage: Math.max(1, candidate.startPage + shift) }
      : candidate,
  );
}

export function resizeOutlineMarker(
  markers: OutlineMarker[],
  id: string,
  requestedLength: number,
): OutlineMarker[] {
  const marker = markers.find((candidate) => candidate.id === id);
  if (!marker) return markers;

  const parent = marker.parentId
    ? markers.find((candidate) => candidate.id === marker.parentId)
    : undefined;
  const maximumLength = parent
    ? parent.startPage + parent.pageLength - marker.startPage
    : Number.MAX_SAFE_INTEGER;
  const minimumLength = marker.level === "scene" ? MIN_SCENE_PAGE_LENGTH : 1;
  const clampedMinimum = Math.min(minimumLength, maximumLength);
  const pageLength = Math.max(clampedMinimum, Math.min(maximumLength, requestedLength));

  const updated = markers.map((candidate) =>
    candidate.id === id ? { ...candidate, pageLength } : { ...candidate },
  );
  clampDescendants(updated, id);
  return updated;
}

export function reparentOutlineMarker(
  markers: OutlineMarker[],
  id: string,
  parentId: string | undefined,
): OutlineMarker[] {
  const marker = markers.find((candidate) => candidate.id === id);
  if (!marker || marker.level === "act") return markers;

  const parent = parentId ? markers.find((candidate) => candidate.id === parentId) : undefined;
  const expectedParentLevel = marker.level === "sequence" ? "act" : "sequence";
  if (parent && parent.level !== expectedParentLevel) return markers;
  if (marker.level === "scene" && parent?.parentId) return markers;
  if (marker.id === parentId || (parentId && getDescendantIds(markers, id).includes(parentId))) {
    return markers;
  }

  const updated = markers.map((candidate) =>
    candidate.id === id
      ? {
          ...candidate,
          ...(parentId ? { parentId } : { parentId: undefined }),
          startPage: parent
            ? Math.min(
                Math.max(candidate.startPage, parent.startPage),
                parent.startPage + parent.pageLength - candidate.pageLength,
              )
            : candidate.startPage,
          pageLength: parent ? Math.min(candidate.pageLength, parent.pageLength) : candidate.pageLength,
        }
      : candidate,
  );
  const updatedMarker = updated.find((candidate) => candidate.id === id);
  if (updatedMarker) clampDescendants(updated, id);
  return updated;
}

export function deleteOutlineMarker(markers: OutlineMarker[], id: string): OutlineMarker[] {
  const deletedIds = new Set([id, ...getDescendantIds(markers, id)]);
  return markers.filter((marker) => !deletedIds.has(marker.id));
}

export function sortOutlineScenes(markers: OutlineMarker[]): OutlineMarker[] {
  return markers
    .filter((marker) => marker.level === "scene")
    .map((marker, index) => ({ marker, index }))
    .sort(
      (left, right) =>
        left.marker.startPage - right.marker.startPage || left.index - right.index,
    )
    .map(({ marker }) => marker);
}

export function blockLines(block: ScreenplayBlock): number {
  return estimateBlockLines(block);
}

export function sceneSummary(blocks: ScreenplayBlock[], sceneBlockId: string): string {
  const sceneIndex = blocks.findIndex((block) => block.id === sceneBlockId);
  if (sceneIndex === -1) return "";
  const nextScene = blocks.findIndex(
    (block, index) => index > sceneIndex && block.type === "scene-heading",
  );
  return (
    blocks
      .slice(sceneIndex + 1, nextScene === -1 ? blocks.length : nextScene)
      .find((block) => block.type === "action")
      ?.text.trim() ?? ""
  );
}

function getDescendantIds(markers: OutlineMarker[], id: string): string[] {
  const descendants: string[] = [];
  const pending = [id];
  while (pending.length > 0) {
    const parentId = pending.pop()!;
    const children = markers.filter((marker) => marker.parentId === parentId);
    descendants.push(...children.map((child) => child.id));
    pending.push(...children.map((child) => child.id));
  }
  return descendants;
}

function clampDescendants(markers: OutlineMarker[], parentId: string): void {
  const parent = markers.find((marker) => marker.id === parentId);
  if (!parent) return;
  markers.forEach((marker, index) => {
    if (marker.parentId !== parentId) return;
    const minLength = marker.level === "scene" ? MIN_SCENE_PAGE_LENGTH : 1;
    const maximumStart = parent.startPage + parent.pageLength - minLength;
    const startPage = Math.max(parent.startPage, Math.min(marker.startPage, maximumStart));
    const remainingLength = parent.startPage + parent.pageLength - startPage;
    const pageLength = Math.max(
      Math.min(minLength, remainingLength),
      Math.min(marker.pageLength, remainingLength),
    );
    markers[index] = { ...marker, startPage, pageLength };
    clampDescendants(markers, marker.id);
  });
}

function nextAvailablePage(markers: OutlineMarker[]): number {
  return markers.reduce(
    (nextPage, marker) => Math.max(nextPage, marker.startPage + marker.pageLength),
    1,
  );
}

function estimateBlockLines(block: ScreenplayBlock): number {
  if (block.type === "image") return 34;
  const fontSize = block.fontSize ?? 14;
  const baseCharsPerLine =
    block.type === "dialogue"
      ? 42
      : 72;
  const charsPerLine = Math.max(1, Math.floor(baseCharsPerLine * 14 / fontSize));
  const textLines = block.text
    .split("\n")
    .reduce((count, line) => count + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
  const spacing = block.type === "scene-heading" ? 2 : block.type === "character" ? 1 : 0;
  return (textLines + 1 + spacing) * fontSize / 14;
}

function numberText(value: number): string {
  const words = ["ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE"];
  return words[value - 1] ?? String(value);
}
