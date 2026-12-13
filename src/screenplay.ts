import {
  createDefaultActMarkers,
  createOutlineFromBlocks,
  getPageCount,
  isOutlineMarker,
  sortOutlineScenes,
} from "./outline.ts";
import type { OutlineMarker } from "./outline.ts";

export const ELEMENT_TYPES = [
  "scene-heading",
  "action",
  "character",
  "dialogue",
  "parenthetical",
  "transition",
  "shot",
] as const;

export const MIN_SCRIPT_FONT_SIZE = 8;
export const MAX_SCRIPT_FONT_SIZE = 72;

export type ElementType = (typeof ELEMENT_TYPES)[number];

export interface ScreenplayBlock {
  id: string;
  type: ElementType | "image";
  text: string;
  imageData?: string;
  bold?: boolean;
  italic?: boolean;
  underlined?: boolean;
  fontSize?: number;
  dualDialogueGroupId?: string;
  dualDialogueColumn?: 0 | 1;
}

export interface ScreenplayDocument {
  title: string;
  blocks: ScreenplayBlock[];
  outline: OutlineMarker[];
  outlineVersion: 1;
}

export const ELEMENT_LABELS: Record<ElementType | "image", string> = {
  "scene-heading": "Scene heading",
  action: "Action",
  character: "Character",
  dialogue: "Dialogue",
  parenthetical: "Parenthetical",
  transition: "Transition",
  shot: "Shot",
  image: "Image",
};

export function isElementType(value: unknown): value is ElementType {
  return typeof value === "string" && ELEMENT_TYPES.some((type) => type === value);
}

const STORAGE_KEY = "screenwriter.document.v1";
const LEGACY_SAMPLE_HEADING = "INT. COFFEE SHOP - DAY";
const LEGACY_SAMPLE_ACTION = "A quiet morning. Someone types the first line.";

export const createBlock = (type: ElementType, text = "", fontSize?: number): ScreenplayBlock => ({
  id: crypto.randomUUID(),
  type,
  text,
  ...(fontSize === undefined ? {} : { fontSize }),
});

export const createDocument = (): ScreenplayDocument => {
  const blocks = [createBlock("scene-heading")];

  return {
    title: "Untitled Screenplay",
    blocks,
    outline: createOutlineFromBlocks(blocks),
    outlineVersion: 1,
  };
};

export function loadDocument(): { document: ScreenplayDocument; error?: string } {
  let saved: string | null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    console.error("Could not access the saved screenplay.", error);
    return {
      document: createDocument(),
      error: "Local storage is unavailable. Changes may not be saved.",
    };
  }

  if (!saved) return { document: createDocument() };

  try {
    const parsed: unknown = JSON.parse(saved);
    if (!isScreenplayDocument(parsed)) throw new Error("Saved screenplay has an invalid format.");
    if (isLegacySampleDocument(parsed)) {
      return { document: createDocument() };
    }
    const outline = parsed.outline ?? createOutlineFromBlocks(parsed.blocks);
    if (
      parsed.outlineVersion === undefined &&
      !outline.some((marker) => marker.level === "act")
    ) {
      outline.unshift(...createDefaultActMarkers(getPageCount(outline, parsed.blocks)));
    }
    return {
      document: {
        ...parsed,
        outline,
        outlineVersion: 1,
      },
    };
  } catch (error) {
    console.error("Could not load the saved screenplay.", error);
    return {
      document: createDocument(),
      error: "The saved draft could not be read. A new draft was opened.",
    };
  }
}

function isLegacySampleDocument(document: { blocks: ScreenplayBlock[] }): boolean {
  const hasSampleHeading = document.blocks.some(
    (block) =>
      block.type === "scene-heading" &&
      block.text.startsWith(LEGACY_SAMPLE_HEADING),
  );
  const hasSampleAction = document.blocks.some(
    (block) => block.type === "action" && block.text === LEGACY_SAMPLE_ACTION,
  );
  const containsOnlySampleContent = document.blocks.every(
    (block) =>
      (block.type === "scene-heading" &&
        (block.text === "" || block.text.startsWith(LEGACY_SAMPLE_HEADING))) ||
      (block.type === "action" && block.text === LEGACY_SAMPLE_ACTION),
  );
  return hasSampleHeading && hasSampleAction && containsOnlySampleContent;
}

export function saveDocument(document: ScreenplayDocument): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(document));
}

export function applyOutlineToScript(document: ScreenplayDocument): ScreenplayDocument {
  const headings = new Map(
    document.blocks
      .filter((block) => block.type === "scene-heading")
      .map((block) => [block.id, block]),
  );
  const preamble: ScreenplayBlock[] = [];
  const existingGroups = new Map<string, ScreenplayBlock[]>();
  const unlinkedGroups: ScreenplayBlock[][] = [];
  let group: ScreenplayBlock[] | undefined;

  for (const block of document.blocks) {
    if (block.type === "scene-heading") {
      group = [block];
      existingGroups.set(block.id, group);
    } else if (group) {
      group.push(block);
    } else {
      preamble.push(block);
    }
  }

  const outline = document.outline.map((marker) => ({ ...marker }));
  const outlineScenes = sortOutlineScenes(outline);
  const usedSceneIds = new Set<string>();
  const sceneGroups = outlineScenes.map((scene) => {
    const marker = outline.find((candidate) => candidate.id === scene.id)!;
    const heading = marker.scriptBlockId ? headings.get(marker.scriptBlockId) : undefined;
    if (heading) {
      usedSceneIds.add(heading.id);
      const sceneGroup = [...(existingGroups.get(heading.id) ?? [heading])];
      sceneGroup[0] = { ...sceneGroup[0], text: marker.title };
      if (marker.description) {
        const actionIndex = sceneGroup.findIndex((block) => block.type === "action");
        if (actionIndex === -1) {
          sceneGroup.splice(1, 0, createBlock("action", marker.description));
        } else {
          sceneGroup[actionIndex] = { ...sceneGroup[actionIndex], text: marker.description };
        }
      }
      return sceneGroup;
    }

    const newSceneBlocks = [createBlock("scene-heading", marker.title)];
    if (marker.description) newSceneBlocks.push(createBlock("action", marker.description));
    marker.scriptBlockId = newSceneBlocks[0].id;
    return newSceneBlocks;
  });

  existingGroups.forEach((blocks, id) => {
    if (!usedSceneIds.has(id)) unlinkedGroups.push(blocks);
  });

  return {
    ...document,
    outline,
    blocks: [...preamble, ...sceneGroups.flat(), ...unlinkedGroups.flat()],
  };
}

type StoredScreenplayDocument = Omit<ScreenplayDocument, "outline" | "outlineVersion"> & {
  outline?: OutlineMarker[];
  outlineVersion?: 1;
};

function isScreenplayDocument(value: unknown): value is StoredScreenplayDocument {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as {
    title?: unknown;
    blocks?: unknown;
    outline?: unknown;
    outlineVersion?: unknown;
  };
  return (
    typeof candidate.title === "string" &&
    Array.isArray(candidate.blocks) &&
    candidate.blocks.every(isScreenplayBlock) &&
    (candidate.outlineVersion === undefined || candidate.outlineVersion === 1) &&
    (candidate.outline === undefined ||
      (Array.isArray(candidate.outline) && candidate.outline.every(isOutlineMarker)))
  );
}

function isScreenplayBlock(block: unknown): block is ScreenplayBlock {
  if (typeof block !== "object" || block === null) return false;
  const candidate = block as {
    id?: unknown;
    type?: unknown;
    text?: unknown;
    imageData?: unknown;
    bold?: unknown;
    italic?: unknown;
    underlined?: unknown;
    fontSize?: unknown;
    dualDialogueGroupId?: unknown;
    dualDialogueColumn?: unknown;
  };
  const isTextElement = isElementType(candidate.type);
  return (
    typeof candidate.id === "string" &&
    typeof candidate.text === "string" &&
    (isElementType(candidate.type) || candidate.type === "image") &&
    (candidate.bold === undefined ||
      (isTextElement && typeof candidate.bold === "boolean")) &&
    (candidate.italic === undefined ||
      (isTextElement && typeof candidate.italic === "boolean")) &&
    (candidate.underlined === undefined ||
      (isTextElement && typeof candidate.underlined === "boolean")) &&
    (candidate.fontSize === undefined ||
      (isTextElement &&
        typeof candidate.fontSize === "number" &&
        Number.isInteger(candidate.fontSize) &&
        candidate.fontSize >= MIN_SCRIPT_FONT_SIZE &&
        candidate.fontSize <= MAX_SCRIPT_FONT_SIZE)) &&
    ((candidate.dualDialogueGroupId === undefined &&
      candidate.dualDialogueColumn === undefined) ||
      (isTextElement &&
        typeof candidate.dualDialogueGroupId === "string" &&
        (candidate.dualDialogueColumn === 0 || candidate.dualDialogueColumn === 1))) &&
    (candidate.imageData === undefined ||
      (typeof candidate.imageData === "string" &&
        /^data:image\/(?:webp|png|jpeg);base64,/i.test(candidate.imageData))) &&
    (candidate.type !== "image" || typeof candidate.imageData === "string")
  );
}

export function toFountain(document: ScreenplayDocument): string {
  const body = document.blocks
    .map(({ type, text, dualDialogueGroupId, dualDialogueColumn }) => {
      switch (type) {
        case "image":
          return `[Image: ${text}]`;
        case "scene-heading":
          return text.toUpperCase();
        case "character":
          return `${text.toUpperCase()}${dualDialogueGroupId && dualDialogueColumn === 1 ? " ^" : ""}`;
        case "parenthetical":
          return text.startsWith("(") && text.endsWith(")") ? text : `(${text})`;
        case "transition":
          return `> ${text.toUpperCase()}`;
        default:
          return text;
      }
    })
    .reduce<string[]>((result, text, index) => {
      const currentType = document.blocks[index].type;
      const previousType = document.blocks[index - 1]?.type;
      const dialogueGroup =
        (currentType === "dialogue" || currentType === "parenthetical") &&
        (previousType === "character" ||
          previousType === "dialogue" ||
          previousType === "parenthetical");
      result.push(text);
      if (index < document.blocks.length - 1) result.push(dialogueGroup ? "\n" : "\n\n");
      return result;
    }, [])
    .join("");

  return `Title: ${document.title}\n\n${body}\n`;
}

export function downloadFountain(document: ScreenplayDocument): void {
  const blob = new Blob([toFountain(document)], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement("a");
  link.href = url;
  link.download = `${document.title.trim() || "screenplay"}.fountain`;
  window.document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
