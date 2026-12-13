import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, CSSProperties, DragEvent, FormEvent, KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { exit } from "@tauri-apps/api/app";
import { appDataDir, join } from "@tauri-apps/api/path";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { openUrl } from "@tauri-apps/plugin-opener";
import { emit, listen } from "@tauri-apps/api/event";
import {
  applyOutlineToScript,
  createBlock,
  ELEMENT_LABELS,
  ELEMENT_TYPES,
  loadDocument,
  isElementType,
  MAX_SCRIPT_FONT_SIZE,
  MIN_SCRIPT_FONT_SIZE,
  toFountain,
  type ElementType,
  type ScreenplayBlock,
  type ScreenplayDocument,
} from "./screenplay";
import {
  createOutlineMarker,
  deleteOutlineMarker,
  estimateBlockPagePositions,
  findFirstAvailableOutlinePage,
  getPageCount,
  moveOutlineMarker,
  reparentOutlineMarker,
  resizeOutlineMarker,
  sceneSummary,
  estimateScriptPages,
  createOutlineFromBlocks,
  isOutlineMarker,
  type OutlineLevel,
  type OutlineMarker,
} from "./outline";
import type {
  SmartNavigatorAction,
  SmartNavigatorMessage,
  SmartNavigatorState,
} from "./SmartNavigator";

const OUTLINE_ROWS: { level: OutlineLevel; label: string }[] = [
  { level: "act", label: "Outline 1 · Acts" },
  { level: "sequence", label: "Outline 2 · Sequences" },
  { level: "scene", label: "Outline 3 · Scenes" },
];

const GITHUB_URL = "https://github.com/dorgondius/inkscribe";

type MarkerGesture = {
  id: string;
  mode: "move" | "resize";
  pointerId: number;
  startX: number;
  startScrollLeft: number;
  startPage: number;
  pageLength: number;
  moved: boolean;
};

type WorkspaceMode = "script" | "beats" | "cards" | "scene" | "reports" | "title-page" | "formatting";
type NavigatorTab = "Script" | "Characters" | "ScriptNotes" | "Tags";
type PanelResize = "timeline" | "navigator" | "ribbon";
type LayoutSizes = { timelineHeight: number; navigatorWidth: number; ribbonHeight: number };
type PageFont = "Courier" | "Courier Prime" | "Courier New" | "Special Elite";
type PageLineStyle = "none" | "solid" | "dotted" | "dashed" | "double";
type PageMarginSettings = {
  topRemoved: boolean;
  bottomRemoved: boolean;
};
type PageFormattingSettings = {
  font: PageFont;
  hiddenElements: Array<ElementType | "image">;
  headerLineStyle: PageLineStyle;
  footerLineStyle: PageLineStyle;
  lineColor: string;
  lineWidth: number;
  corners: {
    topLeft: string;
    topRight: string;
    bottomLeft: string;
    bottomRight: string;
  };
};
type BeatCard = { id: string; title: string; body: string; color: string; sceneBlockId?: string };
type ScriptNote = { id: string; blockId: string; text: string };
type TitlePageDetails = { author: string; contact: string };
type RecentProject = { path: string; name: string };
type TemplateCategory = "Structure" | "Scripts" | "TV" | "Graphic Novel" | "Text";
type TemplateSeedBlock = { type: ElementType; text: string };
type TemplateSeedBeat = { title: string; body: string };
type BuiltInTemplate = {
  id: string;
  name: string;
  category: TemplateCategory;
  description: string;
  blocks: TemplateSeedBlock[];
  beats?: TemplateSeedBeat[];
  titlePage?: TitlePageDetails;
  sourceFormat?: "fdx" | "fdxt";
  compatibilityWarnings?: string[];
};
type TemplateDraft = Omit<BuiltInTemplate, "id" | "beats"> & { beats: TemplateSeedBeat[] };
type ProjectViewSettings = {
  scriptFontSize: number;
  scriptZoom: number;
  scriptZoomCustomized: boolean;
  timelinePageWidth: number;
  timelineManuallyZoomed: boolean;
  timelineScrollLeft: number;
  timelineScrollTop: number;
  editorScrollLeft: number;
  editorScrollTop: number;
};
type EditableSnapshot = {
  document: ScreenplayDocument;
  beats: BeatCard[];
  notes: ScriptNote[];
  tags: string[];
  titlePage: TitlePageDetails;
  activeFilePath: string;
  scriptFontSize: number;
  pageMargins: PageMarginSettings;
  pageFormatting: PageFormattingSettings;
};
type EditHistory = {
  current: EditableSnapshot;
  past: EditableSnapshot[];
  future: EditableSnapshot[];
  restoring: boolean;
  groupStart?: EditableSnapshot;
  groupChanged: boolean;
};
type InkscribeProject = {
  format: "inkscribe-project" | "screenwriter-project";
  version: 1;
  document: ScreenplayDocument;
  beats: BeatCard[];
  notes: ScriptNote[];
  tags: string[];
  titlePage: TitlePageDetails;
};
type InkscribeClipboardPayload = {
  format: "inkscribe-clipboard" | "screenwriter-clipboard";
  version: 1;
  project: InkscribeProject;
  viewSettings: ProjectViewSettings;
  layoutSizes: LayoutSizes;
};

function resizeScriptTextarea(textarea: HTMLTextAreaElement) {
  textarea.style.height = "auto";
  textarea.style.height = `${textarea.scrollHeight}px`;
}

function splitBlockText(block: ScreenplayBlock): string[] {
  if (
    block.type === "image" ||
    block.type === "scene-heading" ||
    block.type === "character"
  ) {
    return [block.text];
  }

  const charsPerLine =
    block.type === "dialogue" || block.type === "parenthetical" ? 42 : 72;
  const maxLinesPerBlock = 19;
  const chunks: string[] = [];
  let start = 0;

  while (start < block.text.length) {
    let index = start;
    let lines = 1;
    let column = 0;
    let lastBreak = -1;

    while (index < block.text.length) {
      const character = block.text[index];
      if (character === "\n") {
        lines += 1;
        column = 0;
        if (lines <= maxLinesPerBlock) lastBreak = index + 1;
      } else {
        if (column === charsPerLine) {
          lines += 1;
          column = 0;
        }
        column += 1;
        if (lines <= maxLinesPerBlock && /\s/.test(character)) lastBreak = index + 1;
      }

      if (lines > maxLinesPerBlock) break;
      index += 1;
    }

    const end = index < block.text.length && lastBreak > start ? lastBreak : index;
    chunks.push(block.text.slice(start, Math.max(start + 1, end)));
    start = Math.max(start + 1, end);
  }

  return chunks.length > 0 ? chunks : [block.text];
}

function findAdjacentDialogueTurns(
  blocks: ScreenplayBlock[],
  selectedIndex: number,
): { firstStart: number; firstEnd: number; secondEnd: number } | undefined {
  const selectedBlock = blocks[selectedIndex];
  if (!selectedBlock || !["character", "dialogue", "parenthetical"].includes(selectedBlock.type)) {
    return undefined;
  }
  let currentStart = selectedIndex;
  while (
    currentStart >= 0 &&
    blocks[currentStart].type !== "character" &&
    (blocks[currentStart].type === "dialogue" || blocks[currentStart].type === "parenthetical")
  ) {
    currentStart -= 1;
  }
  if (blocks[currentStart]?.type !== "character") return undefined;

  const currentEnd = findDialogueTurnEnd(blocks, currentStart);
  if (currentEnd === undefined) return undefined;
  let previousStart = currentStart - 1;
  while (
    previousStart >= 0 &&
    (blocks[previousStart].type === "dialogue" || blocks[previousStart].type === "parenthetical")
  ) {
    previousStart -= 1;
  }
  if (
    previousStart >= 0 &&
    blocks[previousStart].type === "character" &&
    findDialogueTurnEnd(blocks, previousStart) === currentStart
  ) {
    return { firstStart: previousStart, firstEnd: currentStart, secondEnd: currentEnd };
  }

  const nextEnd = findDialogueTurnEnd(blocks, currentEnd);
  return nextEnd === undefined
    ? undefined
    : { firstStart: currentStart, firstEnd: currentEnd, secondEnd: nextEnd };
}

function findDialogueTurnEnd(blocks: ScreenplayBlock[], start: number): number | undefined {
  if (blocks[start]?.type !== "character") return undefined;
  let index = start + 1;
  let hasDialogue = false;
  while (index < blocks.length && (blocks[index].type === "dialogue" || blocks[index].type === "parenthetical")) {
    hasDialogue ||= blocks[index].type === "dialogue";
    index += 1;
  }
  return hasDialogue ? index : undefined;
}

function getScriptBlockGridPositions(
  blocks: ScreenplayBlock[],
): Map<string, { column: string; row: number }> {
  const positions = new Map<string, { column: string; row: number }>();
  let row = 1;
  for (let index = 0; index < blocks.length;) {
    const block = blocks[index];
    if (!block.dualDialogueGroupId) {
      positions.set(block.id, { column: "1 / -1", row });
      row += 1;
      index += 1;
      continue;
    }

    let end = index + 1;
    const columnRows = [0, 0];
    while (
      end < blocks.length &&
      blocks[end].dualDialogueGroupId === block.dualDialogueGroupId
    ) {
      end += 1;
    }
    for (let groupIndex = index; groupIndex < end; groupIndex += 1) {
      const groupedBlock = blocks[groupIndex];
      const column = groupedBlock.dualDialogueColumn ?? 0;
      const groupRow = row + columnRows[column];
      positions.set(groupedBlock.id, { column: String(column + 1), row: groupRow });
      columnRows[column] += 1;
    }
    row += Math.max(columnRows[0], columnRows[1]);
    index = end;
  }
  return positions;
}

function removeDualDialogueMetadata(block: ScreenplayBlock): ScreenplayBlock {
  const {
    dualDialogueGroupId: _groupId,
    dualDialogueColumn: _column,
    ...unpairedBlock
  } = block;
  return unpairedBlock;
}

function splitBlocksForPagination(blocks: ScreenplayBlock[]): ScreenplayBlock[] {
  return blocks.flatMap((block) =>
    splitBlockText(block).map((text, index) =>
      index === 0
        ? { ...block, text }
        : { ...block, id: crypto.randomUUID(), text },
    ),
  );
}

const INKSCRIBE_CLIPBOARD_TYPE = "application/x-inkscribe-project";
const LEGACY_CLIPBOARD_TYPE = "application/x-screenwriter-project";
const IS_MACOS = /Mac/.test(navigator.userAgent);
const BEAT_STORAGE_KEY = "screenwriter.beats.v1";
const APP_VERSION = "v1.0";
const NOTE_STORAGE_KEY = "screenwriter.notes.v1";
const TAG_STORAGE_KEY = "screenwriter.tags.v1";
const TITLE_PAGE_STORAGE_KEY = "screenwriter.title-page.v1";
const PROJECT_AUTOSAVE_STORAGE_KEY = "screenwriter.project-autosave.v1";
const LAST_SAVED_AT_STORAGE_KEY = "screenwriter.last-saved-at.v1";
const BACKUP_LOCATION_STORAGE_KEY = "screenwriter.backup-location.v1";
const BACKUP_RETENTION_STORAGE_KEY = "screenwriter.backup-retention.v1";
const BACKUP_PROJECT_ID_STORAGE_KEY = "screenwriter.backup-project-id.v1";
const TEMPLATE_LOCATION_STORAGE_KEY = "inkscribe.final-draft-template-location.v1";
const DEFAULT_PROJECT_DIRECTORY_STORAGE_KEY = "screenwriter.default-project-directory.v1";
const STARTUP_HOME_STORAGE_KEY = "screenwriter.startup-home.v1";
const BACKUP_SETUP_COMPLETE_STORAGE_KEY = "screenwriter.backup-setup-complete.v1";
const RECENT_PROJECTS_STORAGE_KEY = "screenwriter.recent-projects.v1";
const PROJECT_VIEW_SETTINGS_STORAGE_KEY = "screenwriter.project-view-settings.v1";
const PROJECT_PAGE_MARGIN_SETTINGS_STORAGE_KEY = "screenwriter.project-page-margins.v1";
const PAGE_FORMATTING_SETTINGS_STORAGE_KEY = "screenwriter.page-formatting.v1";
const NIGHT_MODE_STORAGE_KEY = "screenwriter.night-mode.v2";
const OPEN_FILE_PATH_KEY = "screenwriter.open-file-path.v1";
const RECENT_TEMPLATES_STORAGE_KEY = "screenwriter.recent-templates.v1";
const CUSTOM_TEMPLATES_STORAGE_KEY = "screenwriter.custom-templates.v1";
const LAYOUT_SIZES_STORAGE_KEY = "screenwriter.layout-sizes.v5";
const PREVIOUS_LAYOUT_SIZES_STORAGE_KEY = "screenwriter.layout-sizes.v4";
const OLDER_LAYOUT_SIZES_STORAGE_KEY = "screenwriter.layout-sizes.v3";
const OLDEST_LAYOUT_SIZES_STORAGE_KEY = "screenwriter.layout-sizes.v2";
const LEGACY_LAYOUT_SIZES_STORAGE_KEY = "screenwriter.layout-sizes.v1";
const DEFAULT_BACKUP_RETENTION = 10;
const MAX_BACKUP_RETENTION = 100;
const DEFAULT_LAYOUT_SIZES: LayoutSizes = { timelineHeight: 235, navigatorWidth: 250, ribbonHeight: 72 };
const DEFAULT_PROJECT_VIEW_SETTINGS: ProjectViewSettings = {
  scriptFontSize: 14,
  scriptZoom: 120,
  scriptZoomCustomized: false,
  timelinePageWidth: 96,
  timelineManuallyZoomed: false,
  timelineScrollLeft: 0,
  timelineScrollTop: 0,
  editorScrollLeft: 0,
  editorScrollTop: 0,
};
const PAGE_FONT_FAMILIES: Record<PageFont, string> = {
  Courier: 'Courier, "Courier New", monospace',
  "Courier Prime": '"Courier Prime", Courier, "Courier New", monospace',
  "Courier New": '"Courier New", Courier, monospace',
  "Special Elite": '"Special Elite", "Courier New", monospace',
};
const DEFAULT_PAGE_FORMATTING_SETTINGS: PageFormattingSettings = {
  font: "Courier",
  hiddenElements: [],
  headerLineStyle: "solid",
  footerLineStyle: "solid",
  lineColor: "#3a4048",
  lineWidth: 1,
  corners: {
    topLeft: "{title}",
    topRight: "{act}",
    bottomLeft: "{title}",
    bottomRight: "{page}",
  },
};
const DEFAULT_PAGE_MARGINS: PageMarginSettings = {
  topRemoved: false,
  bottomRemoved: false,
};
const BEAT_COLORS = ["#f3d87c", "#e8b6a8", "#a9c8e9", "#b8d5b3", "#c9b6dc"];
const DEFAULT_TAGS = ["Props", "Wardrobe", "Vehicles", "Extras", "Special effects", "Locations"];
const RIBBON_TABS = ["File", "Home", "Edit", "View", "Format", "Insert", "Document", "Tools", "Production", "Help"];
const BUILT_IN_TEMPLATES: BuiltInTemplate[] = [
  {
    id: "blank-script",
    name: "Blank Script",
    category: "Scripts",
    description: "A clean screenplay with a blank scene heading, ready for your story.",
    blocks: [{ type: "scene-heading", text: "" }],
  },
  {
    id: "three-acts",
    name: "3 Acts",
    category: "Structure",
    description: "Organize a story into setup, confrontation, and resolution.",
    blocks: [{ type: "scene-heading", text: "" }],
    beats: [
      { title: "Act I — Setup", body: "Introduce the world, protagonist, and inciting incident." },
      { title: "Act II — Confrontation", body: "Escalate obstacles and develop the central conflict." },
      { title: "Act III — Resolution", body: "Bring the conflict to a climax and show its consequences." },
    ],
  },
  {
    id: "four-acts",
    name: "4 Acts",
    category: "Structure",
    description: "Break the central confrontation into three distinct dramatic movements.",
    blocks: [{ type: "scene-heading", text: "" }],
    beats: [
      { title: "Act I — Setup", body: "Establish the protagonist, world, and story question." },
      { title: "Act II — First movement", body: "Complicate the goal and raise the stakes." },
      { title: "Act III — Second movement", body: "Force a turning point and a new approach." },
      { title: "Act IV — Resolution", body: "Drive toward the climax and resolve the story." },
    ],
  },
  {
    id: "save-the-cat",
    name: "Blake Snyder — Save the Cat!",
    category: "Structure",
    description: "A beat sheet for tracking familiar story turns from opening image to final image.",
    blocks: [{ type: "scene-heading", text: "" }],
    beats: [
      { title: "Opening Image", body: "Show the protagonist's world before the story changes." },
      { title: "Theme Stated", body: "Hint at the lesson the protagonist needs to learn." },
      { title: "Catalyst", body: "Introduce the event that disrupts the status quo." },
      { title: "Break into Two", body: "The protagonist commits to a new world or plan." },
      { title: "Midpoint", body: "Raise the stakes with a false victory or defeat." },
      { title: "All Is Lost", body: "Take away the protagonist's apparent path forward." },
      { title: "Finale", body: "Resolve the conflict through the protagonist's change." },
      { title: "Final Image", body: "Echo the opening image to show what has changed." },
    ],
  },
  {
    id: "story-circle",
    name: "Dan Harmon — Story Circle",
    category: "Structure",
    description: "Map an eight-stage character journey from familiar comfort and back again.",
    blocks: [{ type: "scene-heading", text: "" }],
    beats: [
      { title: "1. You", body: "Who is the character, and what is their familiar situation?" },
      { title: "2. Need", body: "What do they want or feel is missing?" },
      { title: "3. Go", body: "How do they enter an unfamiliar situation?" },
      { title: "4. Search", body: "How do they adapt and pursue what they want?" },
      { title: "5. Find", body: "What do they get, and what does it cost?" },
      { title: "6. Take", body: "What difficult choice or sacrifice follows?" },
      { title: "7. Return", body: "How do they return to a familiar world?" },
      { title: "8. Change", body: "How have they changed?" },
    ],
  },
  {
    id: "five-act-pyramid",
    name: "5-Act Pyramid",
    category: "Structure",
    description: "Shape the story through five escalating movements and a central turning point.",
    blocks: [{ type: "scene-heading", text: "" }],
    beats: [
      { title: "Act I — Exposition", body: "Establish the world, characters, and central tension." },
      { title: "Act II — Rising action", body: "Complicate the goal and increase pressure." },
      { title: "Act III — Climax", body: "Reach the central peak or point of no return." },
      { title: "Act IV — Falling action", body: "Show the consequences and narrow the choices." },
      { title: "Act V — Resolution", body: "Resolve the conflict and complete the character arc." },
    ],
  },
  {
    id: "acts-sequences",
    name: "Acts & Sequences",
    category: "Structure",
    description: "Break each act into smaller sequences with their own goals and turning points.",
    blocks: [{ type: "scene-heading", text: "" }],
    beats: [
      { title: "Act I — Setup", body: "Introduce the world, protagonist, and inciting incident." },
      { title: "Sequence 1", body: "Define the first short-term goal and its obstacle." },
      { title: "Sequence 2", body: "Build toward the act break and commit the protagonist." },
      { title: "Act II — Confrontation", body: "Escalate the conflict through linked sequences." },
      { title: "Act III — Resolution", body: "Bring the sequences together for the climax and ending." },
    ],
  },
  {
    id: "writers-journey",
    name: "Chris Vogler — The Writer's Journey",
    category: "Structure",
    description: "Plan a hero's journey from the ordinary world through transformation and return.",
    blocks: [{ type: "scene-heading", text: "" }],
    beats: [
      { title: "Ordinary World", body: "Show the hero's familiar life and unmet need." },
      { title: "Call to Adventure", body: "Present the challenge that disrupts the status quo." },
      { title: "Refusal and Mentor", body: "Explore hesitation and the help that enables a first step." },
      { title: "Crossing the Threshold", body: "Commit the hero to the unfamiliar world." },
      { title: "Tests and Allies", body: "Develop the new rules, relationships, and obstacles." },
      { title: "Ordeal and Reward", body: "Face a major test and earn a meaningful result." },
      { title: "Road Back", body: "Make the return difficult and consequential." },
      { title: "Resurrection and Return", body: "Prove the hero's change and bring something back." },
    ],
  },
  {
    id: "standard-screenplay",
    name: "Screenplay",
    category: "Scripts",
    description: "A starter scene using standard screenplay elements: heading, action, character, and dialogue.",
    blocks: [
      { type: "scene-heading", text: "INT. LOCATION - DAY" },
      { type: "action", text: "[Describe what the audience sees and hears.]" },
      { type: "character", text: "CHARACTER" },
      { type: "dialogue", text: "[Enter dialogue.]" },
    ],
  },
  {
    id: "screenplay-for-beginners",
    name: "Screenplay for Beginners",
    category: "Scripts",
    description: "A guided starter with original examples explaining scene headings, action, character, and dialogue.",
    blocks: [
      { type: "scene-heading", text: "HOW TO USE THIS SCRIPT" },
      { type: "action", text: "A screenplay is built from Elements. Each paragraph has a job; choose the matching Element before you write." },
      { type: "scene-heading", text: "SCENE HEADING" },
      { type: "action", text: "Use INT. or EXT., a specific location, and the time of day. Example: INT. SMALL THEATER - NIGHT" },
      { type: "scene-heading", text: "ACTION" },
      { type: "action", text: "Describe only what the audience can see or hear. Keep action clear and present-tense." },
      { type: "scene-heading", text: "CHARACTER AND DIALOGUE" },
      { type: "character", text: "ALEX" },
      { type: "dialogue", text: "Let's begin with one line." },
      { type: "action", text: "Select a Character element for the speaker's name, then Dialogue for their spoken words. Replace or delete this guide when you're ready." },
    ],
  },
  {
    id: "stageplay",
    name: "Stageplay",
    category: "Scripts",
    description: "A theatrical starting point with an act, scene, stage direction, and dialogue.",
    blocks: [
      { type: "scene-heading", text: "ACT I, SCENE 1" },
      { type: "action", text: "[Describe the setting, lighting, and opening stage directions.]" },
      { type: "character", text: "CHARACTER" },
      { type: "dialogue", text: "[Enter dialogue.]" },
    ],
  },
  {
    id: "podcast",
    name: "Podcast",
    category: "Scripts",
    description: "Outline an audio episode with segments, speakers, and production cues.",
    blocks: [
      { type: "scene-heading", text: "COLD OPEN" },
      { type: "action", text: "[Describe the opening sound or audio clip.]" },
      { type: "character", text: "HOST" },
      { type: "dialogue", text: "[Introduce the episode.]" },
      { type: "scene-heading", text: "SEGMENT 1 — [TITLE]" },
      { type: "action", text: "[Add interview, narration, or sound design notes.]" },
    ],
  },
  {
    id: "single-cam-teleplay",
    name: "Single-Cam Teleplay",
    category: "TV",
    description: "A television script starter with a teaser and act-break structure.",
    blocks: [
      { type: "scene-heading", text: "TEASER" },
      { type: "scene-heading", text: "INT. LOCATION - DAY" },
      { type: "action", text: "[Establish the episode's opening situation.]" },
      { type: "character", text: "CHARACTER" },
      { type: "dialogue", text: "[Enter dialogue.]" },
      { type: "transition", text: "END OF TEASER" },
      { type: "scene-heading", text: "ACT ONE" },
    ],
  },
  {
    id: "multi-cam-sitcom",
    name: "Multi-Cam Sitcom",
    category: "TV",
    description: "Start a studio-comedy script with scene setup, dialogue, and audience cues.",
    blocks: [
      { type: "scene-heading", text: "INT. MAIN SET - DAY" },
      { type: "action", text: "[Set the scene. Add audience response cues where needed.]" },
      { type: "character", text: "CHARACTER ONE" },
      { type: "dialogue", text: "[Enter dialogue.]" },
      { type: "character", text: "CHARACTER TWO" },
      { type: "dialogue", text: "[Enter a response.]" },
    ],
  },
  {
    id: "series-bible",
    name: "Series Bible",
    category: "TV",
    description: "Collect the premise, tone, world, characters, episode ideas, and season arc.",
    blocks: [
      { type: "scene-heading", text: "SERIES PREMISE" },
      { type: "action", text: "[Summarize the series and its central story engine.]" },
      { type: "scene-heading", text: "TONE AND GENRE" },
      { type: "action", text: "[Describe the tone, genre, and audience.]" },
      { type: "scene-heading", text: "WORLD AND SETTING" },
      { type: "action", text: "[Describe the world and its rules.]" },
      { type: "scene-heading", text: "MAIN CHARACTERS" },
      { type: "action", text: "[Introduce the characters and their relationships.]" },
      { type: "scene-heading", text: "SEASON ARC" },
      { type: "action", text: "[Outline the season's major turns and episode ideas.]" },
    ],
  },
  {
    id: "graphic-novel",
    name: "Graphic Novel",
    category: "Graphic Novel",
    description: "A page-and-panel script starter for visual descriptions, captions, and dialogue.",
    blocks: [
      { type: "scene-heading", text: "PAGE 1" },
      { type: "action", text: "PANEL 1: [Describe the composition, setting, and action.]" },
      { type: "character", text: "CAPTION" },
      { type: "dialogue", text: "[Add narration or caption text.]" },
      { type: "character", text: "CHARACTER" },
      { type: "dialogue", text: "[Enter dialogue or sound effects.]" },
      { type: "action", text: "PANEL 2: [Describe the next visual beat.]" },
    ],
  },
  {
    id: "text-outline",
    name: "Text Outline",
    category: "Text",
    description: "A prose outline with space for the premise, major turns, and ending.",
    blocks: [
      { type: "scene-heading", text: "LOGLINE" },
      { type: "action", text: "[Summarize the story in one or two sentences.]" },
      { type: "scene-heading", text: "BEGINNING" },
      { type: "action", text: "[Establish the world, protagonist, and inciting incident.]" },
      { type: "scene-heading", text: "MIDDLE" },
      { type: "action", text: "[Track the major obstacles and turning points.]" },
      { type: "scene-heading", text: "ENDING" },
      { type: "action", text: "[Describe the climax and resolution.]" },
    ],
  },
  {
    id: "treatment",
    name: "Treatment",
    category: "Text",
    description: "Develop a prose telling of the story before writing the full screenplay.",
    blocks: [
      { type: "scene-heading", text: "TITLE AND LOGLINE" },
      { type: "action", text: "[Add the working title and a concise story summary.]" },
      { type: "scene-heading", text: "TREATMENT" },
      { type: "action", text: "[Tell the story in present-tense prose, including its major turns and ending.]" },
    ],
  },
  {
    id: "manuscript",
    name: "Manuscript",
    category: "Text",
    description: "A chapter-based prose starter with space for narrative paragraphs.",
    blocks: [
      { type: "scene-heading", text: "CHAPTER 1" },
      { type: "action", text: "[Begin the story in prose. Establish a point of view, setting, and immediate moment.]"},
    ],
  },
  {
    id: "query-letter",
    name: "Query Letter",
    category: "Text",
    description: "A concise submission letter outline with a hook, project details, and author note.",
    blocks: [
      { type: "scene-heading", text: "QUERY LETTER" },
      { type: "action", text: "[Date and recipient]" },
      { type: "action", text: "[Opening: identify the project, genre, and word count or format.]" },
      { type: "action", text: "[Hook: introduce the protagonist, goal, obstacle, and stakes.]" },
      { type: "action", text: "[Brief author biography and relevant credentials.]" },
      { type: "action", text: "[Thank the recipient and add your contact details.]" },
    ],
  },
  {
    id: "text-document",
    name: "Text Document",
    category: "Text",
    description: "A blank general-purpose document starter.",
    blocks: [{ type: "action", text: "" }],
  },
];

function readLayoutSizes(): LayoutSizes {
  try {
    const storedLayout = localStorage.getItem(LAYOUT_SIZES_STORAGE_KEY);
    const previousLayout = localStorage.getItem(PREVIOUS_LAYOUT_SIZES_STORAGE_KEY);
    const olderLayout = localStorage.getItem(OLDER_LAYOUT_SIZES_STORAGE_KEY);
    const oldestLayout = localStorage.getItem(OLDEST_LAYOUT_SIZES_STORAGE_KEY);
    const legacyLayout = localStorage.getItem(LEGACY_LAYOUT_SIZES_STORAGE_KEY);
    const stored = storedLayout ?? previousLayout ?? olderLayout ?? oldestLayout ?? legacyLayout;
    if (!stored) return DEFAULT_LAYOUT_SIZES;
    const value: unknown = JSON.parse(stored);
    if (
      typeof value !== "object" ||
      value === null ||
      !("timelineHeight" in value) ||
      !("navigatorWidth" in value) ||
      !("ribbonHeight" in value) ||
      typeof value.timelineHeight !== "number" ||
      !Number.isFinite(value.timelineHeight) ||
      typeof value.navigatorWidth !== "number" ||
      !Number.isFinite(value.navigatorWidth) ||
      typeof value.ribbonHeight !== "number" ||
      !Number.isFinite(value.ribbonHeight)
    ) {
      throw new Error("Stored layout sizes have an invalid format.");
    }
    return {
      timelineHeight: Math.max(190, Math.min(640, value.timelineHeight)),
      navigatorWidth: Math.max(160, Math.min(520, value.navigatorWidth)),
      ribbonHeight: Math.max(
        60,
        Math.min(
          240,
          value.ribbonHeight === 140 ||
          (storedLayout === null &&
            ((previousLayout !== null && value.ribbonHeight === 100) ||
              (previousLayout === null && olderLayout !== null && value.ribbonHeight === 80) ||
              (previousLayout === null && olderLayout === null && oldestLayout !== null && value.ribbonHeight === 72) ||
              (previousLayout === null && olderLayout === null && oldestLayout === null && legacyLayout !== null && value.ribbonHeight === 90)))
            ? DEFAULT_LAYOUT_SIZES.ribbonHeight
            : value.ribbonHeight,
        ),
      ),
    };
  } catch (error) {
    console.error("Could not load the saved layout sizes.", error);
    return DEFAULT_LAYOUT_SIZES;
  }
}

function storedTemplateLocation(): string {
  try {
    return localStorage.getItem(TEMPLATE_LOCATION_STORAGE_KEY) ?? "";
  } catch (error) {
    console.error("Could not read the Final Draft templates folder.", error);
    return "";
  }
}

function storedDefaultProjectDirectory(): string {
  try {
    return localStorage.getItem(DEFAULT_PROJECT_DIRECTORY_STORAGE_KEY) ?? "";
  } catch (error) {
    console.error("Could not read the default project folder.", error);
    return "";
  }
}

function storedStartupHomePreference(): boolean {
  try {
    const stored = localStorage.getItem(STARTUP_HOME_STORAGE_KEY);
    if (stored === null || stored === "true") return true;
    if (stored === "false") return false;
    throw new Error("Stored startup preference has an invalid format.");
  } catch (error) {
    console.error("Could not read the startup preference.", error);
    return true;
  }
}

function storedBackupRetention(): number {
  try {
    const stored = localStorage.getItem(BACKUP_RETENTION_STORAGE_KEY);
    if (stored === null) return DEFAULT_BACKUP_RETENTION;
    const value = Number(stored);
    if (!Number.isInteger(value) || value < 1 || value > MAX_BACKUP_RETENTION) {
      throw new Error(`Stored backup retention must be an integer from 1 to ${MAX_BACKUP_RETENTION}.`);
    }
    return value;
  } catch (error) {
    console.error("Could not read the backup retention setting.", error);
    return DEFAULT_BACKUP_RETENTION;
  }
}

function readLocalList<T>(key: string, isItem: (value: unknown) => value is T): T[] {
  try {
    const stored = localStorage.getItem(key);
    if (!stored) return [];
    const value: unknown = JSON.parse(stored);
    if (Array.isArray(value) && value.every(isItem)) return value;
    throw new Error(`Stored data for ${key} has an invalid format.`);
  } catch (error) {
    console.error(`Could not load local data for ${key}.`, error);
    return [];
  }
}

function readPageMarginSettings(projectId: string): PageMarginSettings {
  try {
    const stored = localStorage.getItem(PROJECT_PAGE_MARGIN_SETTINGS_STORAGE_KEY);
    if (!stored) return DEFAULT_PAGE_MARGINS;
    const values: unknown = JSON.parse(stored);
    if (!isRecord(values)) throw new Error("Stored project page margin settings have an invalid format.");
    const value = values[projectId];
    if (value === undefined) return DEFAULT_PAGE_MARGINS;
    if (
      !isRecord(value) ||
      typeof value.topRemoved !== "boolean" ||
      typeof value.bottomRemoved !== "boolean"
    ) {
      throw new Error("Stored page margin settings have an invalid format.");
    }
    return {
      topRemoved: value.topRemoved,
      bottomRemoved: value.bottomRemoved,
    };
  } catch (error) {
    console.error("Could not load the page margin settings.", error);
    return DEFAULT_PAGE_MARGINS;
  }
}

function savePageMarginSettings(projectId: string, settings: PageMarginSettings): void {
  try {
    const stored = localStorage.getItem(PROJECT_PAGE_MARGIN_SETTINGS_STORAGE_KEY);
    const values: unknown = stored ? JSON.parse(stored) : {};
    if (!isRecord(values)) throw new Error("Stored project page margin settings have an invalid format.");
    localStorage.setItem(
      PROJECT_PAGE_MARGIN_SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...values, [projectId]: settings }),
    );
  } catch (error) {
    console.error("Could not save the project page margin settings.", error);
  }
}

function readPageFormattingSettings(): PageFormattingSettings {
  try {
    const stored = localStorage.getItem(PAGE_FORMATTING_SETTINGS_STORAGE_KEY);
    if (!stored) return DEFAULT_PAGE_FORMATTING_SETTINGS;
    const value: unknown = JSON.parse(stored);
    if (!isRecord(value)) throw new Error("Stored page formatting settings have an invalid format.");
    const corners = isRecord(value.corners) ? value.corners : {};
    const font =
      value.font === "Courier Prime" ||
      value.font === "Courier New" ||
      value.font === "Special Elite"
        ? value.font
        : "Courier";
    const validLineStyle = (style: unknown): style is PageLineStyle =>
      style === "none" || style === "solid" || style === "dotted" ||
      style === "dashed" || style === "double";
    const hiddenElements = Array.isArray(value.hiddenElements)
      ? value.hiddenElements.filter(
          (element): element is ElementType | "image" =>
            element === "image" || isElementType(element),
        )
      : [];
    const lineColor =
      typeof value.lineColor === "string" && /^#[\da-f]{6}$/i.test(value.lineColor)
        ? value.lineColor
        : DEFAULT_PAGE_FORMATTING_SETTINGS.lineColor;
    const lineWidth =
      typeof value.lineWidth === "number" && Number.isFinite(value.lineWidth)
        ? Math.max(0.5, Math.min(4, value.lineWidth))
        : DEFAULT_PAGE_FORMATTING_SETTINGS.lineWidth;
    return {
      font,
      hiddenElements,
      headerLineStyle: validLineStyle(value.headerLineStyle)
        ? value.headerLineStyle
        : DEFAULT_PAGE_FORMATTING_SETTINGS.headerLineStyle,
      footerLineStyle: validLineStyle(value.footerLineStyle)
        ? value.footerLineStyle
        : DEFAULT_PAGE_FORMATTING_SETTINGS.footerLineStyle,
      lineColor,
      lineWidth,
      corners: {
        topLeft: isString(corners.topLeft) ? corners.topLeft : DEFAULT_PAGE_FORMATTING_SETTINGS.corners.topLeft,
        topRight: isString(corners.topRight) ? corners.topRight : DEFAULT_PAGE_FORMATTING_SETTINGS.corners.topRight,
        bottomLeft: isString(corners.bottomLeft) ? corners.bottomLeft : DEFAULT_PAGE_FORMATTING_SETTINGS.corners.bottomLeft,
        bottomRight: isString(corners.bottomRight) ? corners.bottomRight : DEFAULT_PAGE_FORMATTING_SETTINGS.corners.bottomRight,
      },
    };
  } catch (error) {
    console.error("Could not load page formatting settings.", error);
    return DEFAULT_PAGE_FORMATTING_SETTINGS;
  }
}

function formatPageCorner(
  template: string,
  title: string,
  act: string | undefined,
  page: number,
): string {
  return template
    .replaceAll("{title}", title)
    .replaceAll("{act}", act ?? "")
    .replaceAll("{page}", String(page));
}

function pageRuleBorder(style: PageLineStyle, width: number, color: string): string {
  if (style === "none") return "none";
  const visibleWidth = style === "double" ? Math.max(3, width) : width;
  return `${visibleWidth}px ${style} ${color}`;
}

function readProjectViewSettings(projectId: string): ProjectViewSettings {
  try {
    const stored = localStorage.getItem(PROJECT_VIEW_SETTINGS_STORAGE_KEY);
    if (!stored) return DEFAULT_PROJECT_VIEW_SETTINGS;
    const values: unknown = JSON.parse(stored);
    if (!isRecord(values)) throw new Error("Stored project view settings have an invalid format.");
    const value = values[projectId];
    if (value === undefined) return DEFAULT_PROJECT_VIEW_SETTINGS;
    if (
      !isRecord(value) ||
      typeof value.scriptFontSize !== "number" ||
      typeof value.scriptZoom !== "number" ||
      (value.scriptZoomCustomized !== undefined && typeof value.scriptZoomCustomized !== "boolean") ||
      typeof value.timelinePageWidth !== "number" ||
      typeof value.timelineManuallyZoomed !== "boolean" ||
      typeof value.timelineScrollLeft !== "number" ||
      (value.timelineScrollTop !== undefined && typeof value.timelineScrollTop !== "number") ||
      typeof value.editorScrollLeft !== "number" ||
      typeof value.editorScrollTop !== "number" ||
      !Object.values(value).every((item) => typeof item === "number" ? Number.isFinite(item) : true)
    ) {
      throw new Error("Stored project view settings have an invalid format.");
    }
    return {
      scriptFontSize: Math.max(
        MIN_SCRIPT_FONT_SIZE,
        Math.min(MAX_SCRIPT_FONT_SIZE, value.scriptFontSize),
      ),
      scriptZoom: Math.max(
        50,
        Math.min(
          200,
          value.scriptZoomCustomized === false || (value.scriptZoomCustomized === undefined && value.scriptZoom === 100)
            ? 120
            : value.scriptZoom,
        ),
      ),
      scriptZoomCustomized: value.scriptZoomCustomized === true || value.scriptZoom !== 100,
      timelinePageWidth: Math.max(1, value.timelinePageWidth),
      timelineManuallyZoomed: value.timelineManuallyZoomed,
      timelineScrollLeft: value.timelineManuallyZoomed ? Math.max(0, value.timelineScrollLeft) : 0,
      timelineScrollTop: value.timelineManuallyZoomed
        ? Math.max(0, typeof value.timelineScrollTop === "number" ? value.timelineScrollTop : 0)
        : 0,
      editorScrollLeft: Math.max(0, value.editorScrollLeft),
      editorScrollTop: Math.max(0, value.editorScrollTop),
    };
  } catch (error) {
    console.error("Could not load project view settings.", error);
    return DEFAULT_PROJECT_VIEW_SETTINGS;
  }
}

function saveProjectViewSettings(projectId: string, settings: ProjectViewSettings): void {
  try {
    const stored = localStorage.getItem(PROJECT_VIEW_SETTINGS_STORAGE_KEY);
    const values: unknown = stored ? JSON.parse(stored) : {};
    if (!isRecord(values)) throw new Error("Stored project view settings have an invalid format.");
    localStorage.setItem(
      PROJECT_VIEW_SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...values, [projectId]: settings }),
    );
  } catch (error) {
    console.error("Could not save project view settings.", error);
  }
}

function isBeatCard(value: unknown): value is BeatCard {
  if (!value || typeof value !== "object") return false;
  const card = value as Partial<BeatCard>;
  return typeof card.id === "string" && typeof card.title === "string" &&
    typeof card.body === "string" && typeof card.color === "string" &&
    (card.sceneBlockId === undefined || typeof card.sceneBlockId === "string");
}

function isScriptNote(value: unknown): value is ScriptNote {
  if (!value || typeof value !== "object") return false;
  const note = value as Partial<ScriptNote>;
  return typeof note.id === "string" && typeof note.blockId === "string" &&
    typeof note.text === "string";
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isRecentProject(value: unknown): value is RecentProject {
  return isRecord(value) && typeof value.path === "string" && typeof value.name === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTemplateCategory(value: unknown): value is TemplateCategory {
  return value === "Structure" || value === "Scripts" || value === "TV" ||
    value === "Graphic Novel" || value === "Text";
}

function isCustomTemplate(value: unknown): value is BuiltInTemplate {
  return isRecord(value) &&
    typeof value.id === "string" &&
    value.id.startsWith("custom-") &&
    typeof value.name === "string" &&
    isTemplateCategory(value.category) &&
    typeof value.description === "string" &&
    Array.isArray(value.blocks) &&
    value.blocks.every((block) =>
      isRecord(block) && isElementType(block.type) && typeof block.text === "string",
    ) &&
    (value.beats === undefined ||
      (Array.isArray(value.beats) &&
        value.beats.every((beat) =>
          isRecord(beat) && typeof beat.title === "string" && typeof beat.body === "string",
        ))) &&
    (value.titlePage === undefined || isTitlePageDetails(value.titlePage)) &&
    (value.sourceFormat === undefined || value.sourceFormat === "fdx" || value.sourceFormat === "fdxt") &&
    (value.compatibilityWarnings === undefined ||
      (Array.isArray(value.compatibilityWarnings) && value.compatibilityWarnings.every(isString)));
}

function isScreenplayDocumentPayload(value: unknown): value is ScreenplayDocument {
  if (!isRecord(value)) return false;
  return (
    typeof value.title === "string" &&
    Array.isArray(value.blocks) &&
    value.blocks.every((block) =>
      isRecord(block) &&
      typeof block.id === "string" &&
      (isElementType(block.type) || block.type === "image") &&
      typeof block.text === "string" &&
      (block.bold === undefined ||
        (isElementType(block.type) && typeof block.bold === "boolean")) &&
      (block.italic === undefined ||
        (isElementType(block.type) && typeof block.italic === "boolean")) &&
      (block.underlined === undefined ||
        (isElementType(block.type) && typeof block.underlined === "boolean")) &&
      ((block.dualDialogueGroupId === undefined &&
        block.dualDialogueColumn === undefined) ||
        (isElementType(block.type) &&
          typeof block.dualDialogueGroupId === "string" &&
          (block.dualDialogueColumn === 0 || block.dualDialogueColumn === 1))) &&
      (block.imageData === undefined ||
        (typeof block.imageData === "string" &&
          /^data:image\/(?:webp|png|jpeg);base64,/i.test(block.imageData))) &&
      (block.type !== "image" || typeof block.imageData === "string"),
    ) &&
    (value.outline === undefined ||
      (Array.isArray(value.outline) && value.outline.every(isOutlineMarker))) &&
    (value.outlineVersion === undefined || value.outlineVersion === 1)
  );
}

function isTitlePageDetails(value: unknown): value is TitlePageDetails {
  return isRecord(value) && typeof value.author === "string" && typeof value.contact === "string";
}

function isInkscribeProject(value: unknown): value is InkscribeProject {
  return (
    isRecord(value) &&
    (value.format === "inkscribe-project" || value.format === "screenwriter-project") &&
    value.version === 1 &&
    isScreenplayDocumentPayload(value.document) &&
    Array.isArray(value.beats) &&
    value.beats.every(isBeatCard) &&
    Array.isArray(value.notes) &&
    value.notes.every(isScriptNote) &&
    Array.isArray(value.tags) &&
    value.tags.every(isString) &&
    isTitlePageDetails(value.titlePage)
  );
}

function isInkscribeClipboardPayload(value: unknown): value is InkscribeClipboardPayload {
  if (
    !isRecord(value) ||
    (value.format !== "inkscribe-clipboard" && value.format !== "screenwriter-clipboard") ||
    value.version !== 1 ||
    !isInkscribeProject(value.project) ||
    !isRecord(value.viewSettings) ||
    !isRecord(value.layoutSizes)
  ) {
    return false;
  }
  const viewSettings = value.viewSettings;
  const layout = value.layoutSizes;
  return (
    typeof viewSettings.scriptFontSize === "number" &&
    Number.isFinite(viewSettings.scriptFontSize) &&
    typeof viewSettings.scriptZoom === "number" &&
    Number.isFinite(viewSettings.scriptZoom) &&
    typeof viewSettings.scriptZoomCustomized === "boolean" &&
    typeof viewSettings.timelinePageWidth === "number" &&
    Number.isFinite(viewSettings.timelinePageWidth) &&
    typeof viewSettings.timelineManuallyZoomed === "boolean" &&
    typeof viewSettings.timelineScrollLeft === "number" &&
    Number.isFinite(viewSettings.timelineScrollLeft) &&
    typeof viewSettings.timelineScrollTop === "number" &&
    Number.isFinite(viewSettings.timelineScrollTop) &&
    typeof viewSettings.editorScrollLeft === "number" &&
    Number.isFinite(viewSettings.editorScrollLeft) &&
    typeof viewSettings.editorScrollTop === "number" &&
    Number.isFinite(viewSettings.editorScrollTop) &&
    typeof layout.timelineHeight === "number" &&
    Number.isFinite(layout.timelineHeight) &&
    typeof layout.navigatorWidth === "number" &&
    Number.isFinite(layout.navigatorWidth) &&
    typeof layout.ribbonHeight === "number" &&
    Number.isFinite(layout.ribbonHeight)
  );
}

function serializeProject(
  document: ScreenplayDocument,
  beats: BeatCard[],
  notes: ScriptNote[],
  tags: string[],
  titlePage: TitlePageDetails,
): string {
  const project: InkscribeProject = {
    format: "inkscribe-project",
    version: 1,
    document,
    beats,
    notes,
    tags,
    titlePage,
  };
  return JSON.stringify(project, null, 2);
}

async function optimizeImage(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.size > 15 * 1024 * 1024) throw new Error("Choose an image smaller than 15 MB.");

  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / bitmap.width, 2200 / bitmap.height);
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The image could not be prepared for the screenplay.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    let imageBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error("The image could not be compressed.")),
        "image/webp",
        0.8,
      );
    });
    if (imageBlob.type !== "image/webp") {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      imageBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (blob) => blob ? resolve(blob) : reject(new Error("The image could not be compressed.")),
          "image/jpeg",
          0.82,
        );
      });
    }
    const reader = new FileReader();
    return await new Promise<string>((resolve, reject) => {
      reader.onload = () => {
        if (typeof reader.result === "string") resolve(reader.result);
        else reject(new Error("The optimized image could not be read."));
      };
      reader.onerror = () => reject(reader.error ?? new Error("The optimized image could not be read."));
      reader.readAsDataURL(imageBlob);
    });
  } finally {
    bitmap.close();
  }
}

type InitialProject = InkscribeProject & { error?: string };

function loadInitialProject(): InitialProject {
  const loadedDocument = loadDocument();
  const storedBeats = readLocalList(BEAT_STORAGE_KEY, isBeatCard);
  const storedNotes = readLocalList(NOTE_STORAGE_KEY, isScriptNote);
  const storedTags = readLocalList(TAG_STORAGE_KEY, isString);
  let storedTitlePage: TitlePageDetails = { author: "", contact: "" };

  try {
    const savedTitlePage = localStorage.getItem(TITLE_PAGE_STORAGE_KEY);
    if (savedTitlePage) {
      const parsed: unknown = JSON.parse(savedTitlePage);
      if (!isTitlePageDetails(parsed)) throw new Error("Stored title page has an invalid format.");
      storedTitlePage = parsed;
    }
  } catch (error) {
    console.error("Could not load title page details locally.", error);
  }

  const fallback: InitialProject = {
    format: "inkscribe-project",
    version: 1,
    document: loadedDocument.document,
    beats: storedBeats,
    notes: storedNotes,
    tags: storedTags.length ? storedTags : DEFAULT_TAGS,
    titlePage: storedTitlePage,
    error: loadedDocument.error,
  };

  try {
    const savedProject = localStorage.getItem(PROJECT_AUTOSAVE_STORAGE_KEY);
    if (!savedProject) return fallback;
    const parsed: unknown = JSON.parse(savedProject);
    if (!isInkscribeProject(parsed)) {
      throw new Error("The autosaved project has an invalid format.");
    }
    return parsed;
  } catch (error) {
    console.error("Could not restore the autosaved project.", error);
    return {
      ...fallback,
      error: loadedDocument.error ?? "The autosaved project could not be restored. The previous local draft was opened.",
    };
  }
}

function extensionOf(path: string): string {
  return fileNameOf(path).match(/\.([^.]+)$/)?.[1]?.toLowerCase() ?? "";
}

function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function formatBackupTimestamp(fileName: string): string {
  const timestampText = fileName.endsWith(".json") ? fileName.slice(0, -5) : "";
  const readableTimestamp = timestampText.match(
    /^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})\.(\d{3})Z$/,
  );
  const date = readableTimestamp
    ? new Date(`${readableTimestamp[1]}T${readableTimestamp[2]}:${readableTimestamp[3]}:${readableTimestamp[4]}.${readableTimestamp[5]}Z`)
    : new Date(Number(timestampText));
  if (!timestampText || !Number.isFinite(date.getTime())) return fileName;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function storedBackupLocation(): string {
  try {
    return localStorage.getItem(BACKUP_LOCATION_STORAGE_KEY) ?? "";
  } catch (error) {
    console.error("Could not read the backup location.", error);
    return "";
  }
}

function backupSetupIsComplete(): boolean {
  try {
    return localStorage.getItem(BACKUP_SETUP_COMPLETE_STORAGE_KEY) === "true";
  } catch (error) {
    console.error("Could not read the backup setup status.", error);
    return false;
  }
}

function ThemeModeIcon({ mode }: { mode: "light" | "dark" }) {
  return mode === "light" ? (
    <svg aria-hidden="true" className="theme-mode-icon" viewBox="0 0 20 20">
      <circle cx="10" cy="10" r="3.5" />
      <path d="M10 1.5v2M10 16.5v2M18.5 10h-2M3.5 10h-2m14.51-6.01-1.42 1.42M5.41 14.59l-1.42 1.42m12.52 0-1.42-1.42M4.91 4.91 3.5 3.5" />
    </svg>
  ) : (
    <svg aria-hidden="true" className="theme-mode-icon" viewBox="0 0 20 20">
      <path d="M17.2 12.8A7.5 7.5 0 0 1 7.2 2.8 7.5 7.5 0 1 0 17.2 12.8Z" />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M12 .9a11.1 11.1 0 0 0-3.51 21.63c.56.1.76-.24.76-.54v-2.1c-3.1.67-3.76-1.31-3.76-1.31-.51-1.3-1.24-1.65-1.24-1.65-1.01-.69.08-.68.08-.68 1.12.08 1.71 1.15 1.71 1.15 1 1.7 2.63 1.21 3.27.93.1-.72.39-1.21.71-1.49-2.48-.28-5.09-1.24-5.09-5.52 0-1.22.44-2.21 1.15-2.99-.11-.28-.5-1.42.11-2.95 0 0 .94-.3 3.05 1.14a10.6 10.6 0 0 1 5.55 0c2.11-1.44 3.05-1.14 3.05-1.14.61 1.53.22 2.67.11 2.95.72.78 1.15 1.77 1.15 2.99 0 4.29-2.61 5.24-5.1 5.52.4.34.75.99.75 2v3c0 .3.2.65.76.54A11.1 11.1 0 0 0 12 .9" />
    </svg>
  );
}

function App() {
  const [initial] = useState(loadInitialProject);
  const [document, setDocument] = useState(initial.document);
  const [isProjectSaved, setIsProjectSaved] = useState(true);
  const [lastSavedAt, setLastSavedAt] = useState(() => {
    try {
      const savedAt = localStorage.getItem(LAST_SAVED_AT_STORAGE_KEY);
      return savedAt && Number.isFinite(Date.parse(savedAt)) ? savedAt : "";
    } catch (error) {
      console.error("Could not read the last-saved time.", error);
      return "";
    }
  });
  const markLastSaved = () => {
    const savedAt = new Date().toISOString();
    try {
      localStorage.setItem(LAST_SAVED_AT_STORAGE_KEY, savedAt);
    } catch (error) {
      console.error("Could not save the last-saved time.", error);
    }
    setLastSavedAt(savedAt);
  };
  const [activeFilePath, setActiveFilePath] = useState(() => {
    try {
      return localStorage.getItem(OPEN_FILE_PATH_KEY) ?? "";
    } catch (error) {
      console.error("Could not read the last opened file path.", error);
      return "";
    }
  });
  const [unsavedProjectBackupId, setUnsavedProjectBackupId] = useState(() => {
    try {
      return localStorage.getItem(BACKUP_PROJECT_ID_STORAGE_KEY)
        ?? `untitled:${initial.document.title || "Untitled Screenplay"}`;
    } catch (error) {
      console.error("Could not read the backup project identity.", error);
      return `untitled:${initial.document.title || "Untitled Screenplay"}`;
    }
  });
  const viewProjectId = activeFilePath || "local-draft";
  const pageMarginProjectId = activeFilePath || unsavedProjectBackupId;
  const [initialViewSettings] = useState(() => readProjectViewSettings(viewProjectId));
  const [recentProjects, setRecentProjects] = useState(() =>
    readLocalList(RECENT_PROJECTS_STORAGE_KEY, isRecentProject),
  );
  const [customTemplates, setCustomTemplates] = useState(() =>
    readLocalList(CUSTOM_TEMPLATES_STORAGE_KEY, isCustomTemplate),
  );
  const [importedTemplates, setImportedTemplates] = useState<BuiltInTemplate[]>([]);
  const [importedTemplateErrors, setImportedTemplateErrors] = useState<string[]>([]);
  const [importedTemplatesLoading, setImportedTemplatesLoading] = useState(false);
  const [recentTemplateIds, setRecentTemplateIds] = useState(() => {
    const stored = readLocalList(RECENT_TEMPLATES_STORAGE_KEY, isString)
      .filter((id) =>
        BUILT_IN_TEMPLATES.some((template) => template.id === id) ||
        customTemplates.some((template) => template.id === id) ||
        id.startsWith("final-draft-"),
      );
    return ["blank-script", ...stored.filter((id) => id !== "blank-script")].slice(0, 8);
  });
  const [startupHomePreference, setStartupHomePreference] = useState(storedStartupHomePreference);
  const [startupHomePreferenceDraft, setStartupHomePreferenceDraft] = useState(startupHomePreference);
  const [startupHomeOpen, setStartupHomeOpen] = useState(startupHomePreference);
  const [startupReturnAvailable, setStartupReturnAvailable] = useState(false);
  const [startupDropActive, setStartupDropActive] = useState(false);
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [templateCategory, setTemplateCategory] = useState<
    "Recent Templates" | "My Templates" | "Imported Templates" | TemplateCategory
  >("Recent Templates");
  const [selectedTemplateId, setSelectedTemplateId] = useState("blank-script");
  const [templateDraft, setTemplateDraft] = useState<TemplateDraft>();
  const [editingTemplateId, setEditingTemplateId] = useState<string>();
  const [templateEditorError, setTemplateEditorError] = useState("");
  const [deletePresetId, setDeletePresetId] = useState<string>();
  const [presetDeleteError, setPresetDeleteError] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [recentProjectsOpen, setRecentProjectsOpen] = useState(false);
  const [recentProjectsMenuPosition, setRecentProjectsMenuPosition] = useState({ top: 0, left: 0 });
  const [loadError, setLoadError] = useState(initial.error);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [windowFullscreen, setWindowFullscreen] = useState(false);
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [aboutDialogOpen, setAboutDialogOpen] = useState(false);
  const [aboutVersionDetailsOpen, setAboutVersionDetailsOpen] = useState(false);
  const [unsavedChangesDialogOpen, setUnsavedChangesDialogOpen] = useState(false);
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
  const [backupLocationReturnToRestore, setBackupLocationReturnToRestore] = useState(false);
  const [menuTabIndicator, setMenuTabIndicator] = useState({ left: 0, width: 0 });
  const menuTabsRef = useRef<HTMLElement>(null);
  const [backupSetupDialogOpen, setBackupSetupDialogOpen] = useState(
    () => isTauri() && !backupSetupIsComplete(),
  );
  const [backupLocation, setBackupLocation] = useState(storedBackupLocation);
  const [backupLocationDraft, setBackupLocationDraft] = useState(storedBackupLocation);
  const [defaultProjectDirectory, setDefaultProjectDirectory] = useState(storedDefaultProjectDirectory);
  const [defaultProjectDirectoryDraft, setDefaultProjectDirectoryDraft] = useState(defaultProjectDirectory);
  const [backupRetention, setBackupRetention] = useState(storedBackupRetention);
  const [backupRetentionDraft, setBackupRetentionDraft] = useState(String(backupRetention));
  const [templateDirectory, setTemplateDirectory] = useState(storedTemplateLocation);
  const [templateDirectoryDraft, setTemplateDirectoryDraft] = useState(storedTemplateLocation);
  const [templateDirectoryDialogOpen, setTemplateDirectoryDialogOpen] = useState(false);
  const [templateDirectoryError, setTemplateDirectoryError] = useState("");
  const [backupFiles, setBackupFiles] = useState<string[]>([]);
  const [missingBackupFiles, setMissingBackupFiles] = useState<string[]>([]);
  const [backupLocationWarning, setBackupLocationWarning] = useState(false);
  const [backupWarningMinimized, setBackupWarningMinimized] = useState(false);
  const [backupDetailsVisible, setBackupDetailsVisible] = useState(false);
  const [backupListRefreshing, setBackupListRefreshing] = useState(false);
  const [backupRefreshProgress, setBackupRefreshProgress] = useState(0);
  const backupListingContext = useRef<{ projectId: string; location: string } | undefined>(undefined);
  const [renameDraft, setRenameDraft] = useState("");
  const [focusBlockId, setFocusBlockId] = useState<string>();
  const [activeSceneId, setActiveSceneId] = useState<string | undefined>();
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | undefined>(
    initial.document.outline[0]?.id,
  );
  const [allTimelineMarkersSelected, setAllTimelineMarkersSelected] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [activeRibbonTab, setActiveRibbonTab] = useState("Home");
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("script");
  const [navigatorTab, setNavigatorTab] = useState<NavigatorTab>("Script");
  const [navigatorVisible, setNavigatorVisible] = useState(true);
  const [outlineVisible, setOutlineVisible] = useState(true);
  const [outlineCollapsed, setOutlineCollapsed] = useState(false);
  const [collapsedOutlineLevels, setCollapsedOutlineLevels] = useState<OutlineLevel[]>([]);
  const outlinePanelRef = useRef<HTMLElement>(null);
  const [layoutSizes, setLayoutSizes] = useState(readLayoutSizes);
  const { timelineHeight: outlinePanelHeight, navigatorWidth, ribbonHeight } = layoutSizes;
  const [activeResize, setActiveResize] = useState<PanelResize>();
  const [nightMode, setNightMode] = useState(() => {
    try {
      const stored = localStorage.getItem(NIGHT_MODE_STORAGE_KEY);
      return stored === null || stored === "true";
    } catch (error) {
      console.error("Could not load the appearance setting.", error);
      return true;
    }
  });
  const [focusMode, setFocusMode] = useState(false);
  const [beats, setBeats] = useState(() => initial.beats);
  const [notes, setNotes] = useState(() => initial.notes);
  const [tags, setTags] = useState(() => initial.tags);
  const [newTag, setNewTag] = useState("");
  const [renamingCharacter, setRenamingCharacter] = useState<string>();
  const [characterNameDraft, setCharacterNameDraft] = useState("");
  const [renamingSceneId, setRenamingSceneId] = useState<string>();
  const [sceneNameDraft, setSceneNameDraft] = useState("");
  const [selectedImageId, setSelectedImageId] = useState<string>();
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findWholeWord, setFindWholeWord] = useState(false);
  const [findIndex, setFindIndex] = useState(-1);
  const [findFeedback, setFindFeedback] = useState("");
  const [autocompleteBlockId, setAutocompleteBlockId] = useState<string>();
  const [autocompleteActiveIndex, setAutocompleteActiveIndex] = useState(0);
  const [sprintSeconds, setSprintSeconds] = useState(0);
  const [sprintRunning, setSprintRunning] = useState(false);
  const [sprintInput, setSprintInput] = useState("25");
  const [scriptFontSize, setScriptFontSize] = useState(DEFAULT_PROJECT_VIEW_SETTINGS.scriptFontSize);
  const [customFontSizeOpen, setCustomFontSizeOpen] = useState(false);
  const [scriptContextMenu, setScriptContextMenu] = useState<{
    blockId: string;
    x: number;
    y: number;
    selectionStart: number;
    selectionEnd: number;
    selectionDirection: "forward" | "backward" | "none";
    allScriptSelected: boolean;
  }>();
  const [appContextMenu, setAppContextMenu] = useState<{
    x: number;
    y: number;
    target?: HTMLInputElement | HTMLTextAreaElement;
    selectionStart: number;
    selectionEnd: number;
    selectedText: string;
  }>();
  const [contextFontSizeDraft, setContextFontSizeDraft] = useState("");
  const [contextCustomFontOpen, setContextCustomFontOpen] = useState(false);
  const [selectedScriptBlockId, setSelectedScriptBlockId] = useState<string>();
  const [scriptZoom, setScriptZoom] = useState(initialViewSettings.scriptZoom);
  const [scriptZoomCustomized, setScriptZoomCustomized] = useState(initialViewSettings.scriptZoomCustomized);
  const [pageMargins, setPageMargins] = useState(() =>
    readPageMarginSettings(pageMarginProjectId),
  );
  const [pageFormatting, setPageFormatting] = useState(readPageFormattingSettings);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [timelinePageWidth, setTimelinePageWidth] = useState(initialViewSettings.timelinePageWidth);
  const [timelinePanning, setTimelinePanning] = useState(false);
  const [titlePage, setTitlePage] = useState<TitlePageDetails>(() => initial.titlePage);
  const [scriptTextSelected, setScriptTextSelected] = useState(false);
  const recentProjectsMenuRef = useRef<HTMLDivElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const scriptContextMenuRef = useRef<HTMLDivElement>(null);
  const appContextMenuRef = useRef<HTMLDivElement>(null);
  const smartNavigatorWindowRef = useRef<Window | null>(null);
  const allScriptTextSelected = useRef(false);
  const fontSizeTextSelection = useRef<{
    textarea: HTMLTextAreaElement;
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
  } | undefined>(undefined);
  const timelineSelectionActive = useRef(false);
  const editorScrollPosition = useRef({
    left: initialViewSettings.editorScrollLeft,
    top: initialViewSettings.editorScrollTop,
  });
  const loadedViewProjectId = useRef(viewProjectId);
  const loadedPageMarginProjectId = useRef(pageMarginProjectId);
  const skipPageMarginSave = useRef(false);
  const pendingTimelineScrollRestore = useRef(true);
  const pendingEditorScrollRestore = useRef(true);
  const skipViewSettingsSave = useRef(false);
  const currentProjectJson = serializeProject(document, beats, notes, tags, titlePage);
  const currentProjectJsonRef = useRef(currentProjectJson);
  currentProjectJsonRef.current = currentProjectJson;
  const savedProjectJson = useRef<string | undefined>(currentProjectJson);
  const newProjectBaselineJson = useRef<string | undefined>(undefined);
  const hasUnsavedChanges = () =>
    savedProjectJson.current !== undefined
      ? currentProjectJsonRef.current !== savedProjectJson.current
      : newProjectBaselineJson.current !== undefined
        ? currentProjectJsonRef.current !== newProjectBaselineJson.current
        : true;
  const pendingTransitionRef = useRef<(() => Promise<void>) | undefined>(undefined);
  const closeAfterDiscardRef = useRef(false);
  const startupHomeOpenRef = useRef(startupHomeOpen);
  startupHomeOpenRef.current = startupHomeOpen;
  const exitApplication = async () => {
    try {
      await exit(0);
    } catch (error) {
      console.error("Could not exit the application.", error);
      setLoadError(error instanceof Error ? `Could not exit the application: ${error.message}` : "Could not exit the application.");
    }
  };
  const openFileRef = useRef<HTMLInputElement>(null);
  const imageFileRef = useRef<HTMLInputElement>(null);
  const openTemplatePickerRef = useRef<() => void>(() => {});
  const focusedScriptBlockId = useRef<string | undefined>(undefined);
  const verticalCaretColumn = useRef<number | undefined>(undefined);
  const imageClipboard = useRef<ScreenplayBlock | undefined>(undefined);
  const draggedImageId = useRef<string | undefined>(undefined);
  const markerGesture = useRef<MarkerGesture | null>(null);
  const draggedMarkerClick = useRef(false);
  const outlineScrollRef = useRef<HTMLDivElement>(null);
  const timelinePan = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);
  const timelineManuallyZoomed = useRef(initialViewSettings.timelineManuallyZoomed);
  const timelineScrollLeft = useRef(initialViewSettings.timelineScrollLeft);
  const timelineScrollTop = useRef(initialViewSettings.timelineScrollTop);
  const panelResize = useRef<{
    type: PanelResize;
    startCoordinate: number;
    startSize: number;
  } | null>(null);
  const editHistory = useRef<EditHistory>({
    current: {
      document,
      beats,
      notes,
      tags,
      titlePage,
      activeFilePath,
      scriptFontSize,
      pageMargins,
      pageFormatting,
    },
    past: [],
    future: [],
    restoring: false,
    groupChanged: false,
  });
  const [historyAvailability, setHistoryAvailability] = useState({ undo: false, redo: false });

  const syncHistoryAvailability = () => {
    const history = editHistory.current;
    const next = {
      undo: history.past.length > 0 || Boolean(history.groupStart && history.groupChanged),
      redo: history.future.length > 0,
    };
    setHistoryAvailability((current) =>
      current.undo === next.undo && current.redo === next.redo ? current : next,
    );
  };

  const beginEditGroup = () => {
    const history = editHistory.current;
    if (history.groupStart) return;
    history.groupStart = history.current;
    history.groupChanged = false;
  };

  const finishEditGroup = () => {
    const history = editHistory.current;
    if (history.groupStart && history.groupChanged) {
      history.past.push(history.groupStart);
      if (history.past.length > 100) history.past.shift();
      history.future = [];
    }
    history.groupStart = undefined;
    history.groupChanged = false;
    syncHistoryAvailability();
  };

  useLayoutEffect(() => {
    if (!scriptContextMenu) return;
    const menu = scriptContextMenuRef.current;
    if (!menu) return;
    const bounds = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(scriptContextMenu.x, window.innerWidth - bounds.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(scriptContextMenu.y, window.innerHeight - bounds.height - 8))}px`;
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [scriptContextMenu?.x, scriptContextMenu?.y, contextCustomFontOpen]);

  useEffect(() => {
    if (!scriptContextMenu) return;
    const handlePointerDown = (event: globalThis.PointerEvent) => {
      if (
        event.target instanceof Node &&
        !scriptContextMenuRef.current?.contains(event.target)
      ) {
        setScriptContextMenu(undefined);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setScriptContextMenu(undefined);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [scriptContextMenu]);

  useLayoutEffect(() => {
    if (!appContextMenu) return;
    const menu = appContextMenuRef.current;
    if (!menu) return;
    const bounds = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(appContextMenu.x, window.innerWidth - bounds.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(appContextMenu.y, window.innerHeight - bounds.height - 8))}px`;
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [appContextMenu?.x, appContextMenu?.y]);

  useEffect(() => {
    if (!appContextMenu) return;
    const handlePointerDown = (event: globalThis.PointerEvent) => {
      if (
        event.target instanceof Node &&
        !appContextMenuRef.current?.contains(event.target)
      ) {
        setAppContextMenu(undefined);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setAppContextMenu(undefined);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [appContextMenu]);

  useEffect(() => {
    if (!templateDialogOpen) return;
    const handleTemplateDialogKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setTemplateDialogOpen(false);
    };
    window.addEventListener("keydown", handleTemplateDialogKeyDown);
    return () => window.removeEventListener("keydown", handleTemplateDialogKeyDown);
  }, [templateDialogOpen]);

  useEffect(() => {
    if (workspaceMode !== "formatting") return;
    const handleFormattingEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setWorkspaceMode("script");
      }
    };
    window.addEventListener("keydown", handleFormattingEscape);
    return () => window.removeEventListener("keydown", handleFormattingEscape);
  }, [workspaceMode]);

  useEffect(() => {
    if (!startupHomeOpen || !startupReturnAvailable) return;
    const handleStartupReturnKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        templateDialogOpen ||
        unsavedChangesDialogOpen ||
        backupSetupDialogOpen ||
        restoreDialogOpen ||
        renameDialogOpen ||
        aboutDialogOpen
      ) {
        return;
      }
      event.preventDefault();
      setStartupReturnAvailable(false);
      setStartupHomeOpen(false);
    };
    window.addEventListener("keydown", handleStartupReturnKeyDown);
    return () => window.removeEventListener("keydown", handleStartupReturnKeyDown);
  }, [
    startupHomeOpen,
    startupReturnAvailable,
    templateDialogOpen,
    unsavedChangesDialogOpen,
    backupSetupDialogOpen,
    restoreDialogOpen,
    renameDialogOpen,
    aboutDialogOpen,
  ]);

  useLayoutEffect(() => {
    const tabs = menuTabsRef.current;
    const activeTab = tabs?.querySelector<HTMLButtonElement>(
      `[data-ribbon-tab="${activeRibbonTab}"]`,
    );
    if (!tabs || !activeTab) return;

    const updateIndicator = () => {
      const next = { left: activeTab.offsetLeft, width: activeTab.offsetWidth };
      setMenuTabIndicator((current) =>
        current.left === next.left && current.width === next.width ? current : next,
      );
    };
    updateIndicator();

    const observer = new ResizeObserver(updateIndicator);
    observer.observe(tabs);
    observer.observe(activeTab);
    return () => observer.disconnect();
  }, [activeRibbonTab]);

  useLayoutEffect(() => {
    const history = editHistory.current;
    const previous = history.current;
    const next = {
      document,
      beats,
      notes,
      tags,
      titlePage,
      activeFilePath,
      scriptFontSize,
      pageMargins,
      pageFormatting,
    };
    if (
      previous.document === document &&
      previous.beats === beats &&
      previous.notes === notes &&
      previous.tags === tags &&
      previous.titlePage === titlePage &&
      previous.activeFilePath === activeFilePath &&
      previous.scriptFontSize === scriptFontSize &&
      previous.pageMargins === pageMargins &&
      previous.pageFormatting === pageFormatting
    ) {
      return;
    }

    history.current = next;
    if (
      previous.document !== document ||
      previous.beats !== beats ||
      previous.notes !== notes ||
      previous.tags !== tags ||
      previous.titlePage !== titlePage
    ) {
      setIsProjectSaved(currentProjectJson === savedProjectJson.current);
    }
    if (history.restoring) {
      history.restoring = false;
      syncHistoryAvailability();
      return;
    }
    if (history.groupStart) {
      history.groupChanged = true;
      syncHistoryAvailability();
      return;
    }

    history.past.push(previous);
    if (history.past.length > 100) history.past.shift();
    history.future = [];
    syncHistoryAvailability();
  }, [
    document,
    beats,
    notes,
    tags,
    titlePage,
    activeFilePath,
    scriptFontSize,
    pageMargins,
    pageFormatting,
    currentProjectJson,
  ]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void getCurrentWindow()
      .onCloseRequested((event) => {
        event.preventDefault();
        if (!startupHomeOpenRef.current && hasUnsavedChanges()) {
          pendingTransitionRef.current = undefined;
          closeAfterDiscardRef.current = true;
          setUnsavedChangesDialogOpen(true);
          return;
        }
        void exitApplication();
      })
      .then((stopListening) => {
        if (cancelled) stopListening();
        else unlisten = stopListening;
      })
      .catch((error: unknown) => {
        console.error("Could not guard the window close event.", error);
        setLoadError(error instanceof Error ? `Could not guard window close: ${error.message}` : "Could not guard the window close.");
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlistenFocus: (() => void) | undefined;
    let unlistenFocusRequest: (() => void) | undefined;
    const appWindow = getCurrentWindow();
    const publishFocus = (focused: boolean) => {
      void emit("smart-navigator:main-focus", focused).catch((error: unknown) => {
        console.error("Could not update Smart Navigator focus state.", error);
      });
    };
    const publishCurrentFocus = () => {
      void appWindow.isFocused()
        .then(publishFocus)
        .catch((error: unknown) => {
          console.error("Could not read Inkscribe window focus for Smart Navigator.", error);
        });
    };

    void appWindow
      .onFocusChanged(({ payload }) => publishFocus(payload))
      .then((stopListening) => {
        if (active) unlistenFocus = stopListening;
        else stopListening();
      })
      .catch((error: unknown) => {
        console.error("Could not track Inkscribe focus for Smart Navigator.", error);
      });
    void listen("smart-navigator:request-main-focus", publishCurrentFocus)
      .then((stopListening) => {
        if (active) unlistenFocusRequest = stopListening;
        else stopListening();
      })
      .catch((error: unknown) => {
        console.error("Could not listen for Smart Navigator focus requests.", error);
      });

    return () => {
      active = false;
      unlistenFocus?.();
      unlistenFocusRequest?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    const updateWindowState = async () => {
      try {
        const appWindow = getCurrentWindow();
        const [maximized, fullscreen] = await Promise.all([
          appWindow.isMaximized(),
          appWindow.isFullscreen(),
        ]);
        if (active) {
          setWindowMaximized(maximized);
          setWindowFullscreen(fullscreen);
        }
      } catch (error) {
        console.error("Could not read the window state.", error);
        if (active) {
          setLoadError(error instanceof Error ? `Could not read window state: ${error.message}` : "Could not read the window state.");
        }
      }
    };
    void getCurrentWindow()
      .onResized(() => void updateWindowState())
      .then((stopListening) => {
        if (active) unlisten = stopListening;
        else stopListening();
      })
      .catch((error: unknown) => {
        console.error("Could not track the window state.", error);
        if (active) {
          setLoadError(error instanceof Error ? `Could not track window state: ${error.message}` : "Could not track the window state.");
        }
      });
    void updateWindowState();
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!selectedMarkerId) return;
    const handleOutsideTimelinePointerDown = (event: globalThis.PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-select-all]")
      ) {
        return;
      }
      if (
        event.target instanceof Node &&
        !outlinePanelRef.current?.contains(event.target)
      ) {
        setSelectedMarkerId(undefined);
        setAllTimelineMarkersSelected(false);
        timelineSelectionActive.current = false;
      }
    };
    window.addEventListener("pointerdown", handleOutsideTimelinePointerDown);
    return () => window.removeEventListener("pointerdown", handleOutsideTimelinePointerDown);
  }, [selectedMarkerId]);

  useEffect(() => {
    if (!backupSetupDialogOpen || backupLocationDraft) return;
    void appDataDir()
      .then((directory) => join(directory, "backups"))
      .then(setBackupLocationDraft)
      .catch((error: unknown) => {
        console.error("Could not determine the default backup location.", error);
        setLoadError(error instanceof Error ? `Could not find backup location: ${error.message}` : "Could not find the backup location.");
      });
  }, [backupSetupDialogOpen, backupLocationDraft]);

  useEffect(() => {
    if (!templateDialogOpen) return;
    if (!isTauri() || !templateDirectory) {
      setImportedTemplates([]);
      setImportedTemplateErrors([]);
      return;
    }

    let active = true;
    setImportedTemplatesLoading(true);
    void invoke<string[]>("list_final_draft_templates", { directory: templateDirectory })
      .then(async (fileNames) => {
        const results = await Promise.all(fileNames.map(async (fileName) => {
          try {
            const contents = await invoke<string>("read_final_draft_template", {
              directory: templateDirectory,
              fileName,
            });
            return {
              template: parseFinalDraftTemplate(contents, fileName, templateDirectory),
              error: undefined,
            };
          } catch (error) {
            return {
              template: undefined,
              error: `${fileName}: ${error instanceof Error ? error.message : "Could not read the template."}`,
            };
          }
        }));
        if (!active) return;
        setImportedTemplates(
          results.flatMap((result) => result.template ? [result.template] : []),
        );
        setImportedTemplateErrors(
          results.flatMap((result) => result.error ? [result.error] : []),
        );
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error("Could not scan the Final Draft templates folder.", error);
        setImportedTemplates([]);
        setImportedTemplateErrors([
          error instanceof Error ? error.message : "Could not scan the Final Draft templates folder.",
        ]);
      })
      .finally(() => {
        if (active) setImportedTemplatesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [templateDialogOpen, templateDirectory]);

  useEffect(() => {
    const persistProject = () => {
      localStorage.setItem(
        PROJECT_AUTOSAVE_STORAGE_KEY,
        serializeProject(document, beats, notes, tags, titlePage),
      );
      markLastSaved();
    };
    const flushAutosave = () => {
      try {
        persistProject();
      } catch (error) {
        console.error("Could not flush the autosaved project.", error);
      }
    };
    const handleVisibilityChange = () => {
      if (window.document.visibilityState === "hidden") flushAutosave();
    };
    const timer = window.setTimeout(() => {
      try {
        persistProject();
      } catch (error) {
        console.error("Could not save the project locally.", error);
        setLoadError(error instanceof Error ? `Could not save locally: ${error.message}` : "Could not save the project locally.");
      }
    }, 350);
    window.addEventListener("pagehide", flushAutosave);
    window.document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", flushAutosave);
      window.document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [document, beats, notes, tags, titlePage]);

  useEffect(() => {
    try {
      localStorage.setItem(BACKUP_PROJECT_ID_STORAGE_KEY, unsavedProjectBackupId);
    } catch (error) {
      console.error("Could not save the backup project identity.", error);
      setLoadError(error instanceof Error
        ? `Could not remember the backup project identity: ${error.message}`
        : "Could not remember the backup project identity.");
    }
  }, [unsavedProjectBackupId]);

  useEffect(() => {
    if (!isTauri() || isProjectSaved) return;
    const projectId = activeFilePath || unsavedProjectBackupId;
    const contents = serializeProject(document, beats, notes, tags, titlePage);
    const saveBackup = async () => {
      try {
        await invoke("save_project_backup", {
          projectId,
          projectName: document.title || "Untitled Screenplay",
          location: backupLocation,
          contents,
          maxBackups: backupRetention,
        });
      } catch (error) {
        console.error("Could not save the project backup.", error);
        setLoadError(error instanceof Error ? `Could not save backup: ${error.message}` : "Could not save the project backup.");
      }
    };
    const initialTimer = window.setTimeout(() => void saveBackup(), 8000);
    const interval = window.setInterval(() => void saveBackup(), 60000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [activeFilePath, backupLocation, backupRetention, beats, document, isProjectSaved, notes, tags, titlePage, unsavedProjectBackupId]);

  useEffect(() => {
    try {
      localStorage.setItem(NIGHT_MODE_STORAGE_KEY, String(nightMode));
    } catch (error) {
      console.error("Could not save the appearance setting.", error);
    }
  }, [nightMode]);

  useLayoutEffect(() => {
    if (loadedPageMarginProjectId.current === pageMarginProjectId) return;
    loadedPageMarginProjectId.current = pageMarginProjectId;
    skipPageMarginSave.current = true;
    setPageMargins(readPageMarginSettings(pageMarginProjectId));
  }, [pageMarginProjectId]);

  useEffect(() => {
    if (skipPageMarginSave.current) {
      skipPageMarginSave.current = false;
      return;
    }
    if (loadedPageMarginProjectId.current !== pageMarginProjectId) return;
    savePageMarginSettings(pageMarginProjectId, pageMargins);
  }, [pageMargins, pageMarginProjectId]);

  useEffect(() => {
    try {
      localStorage.setItem(PAGE_FORMATTING_SETTINGS_STORAGE_KEY, JSON.stringify(pageFormatting));
    } catch (error) {
      console.error("Could not save page formatting settings.", error);
      setLoadError("Could not save page formatting settings. Check the available storage space and try again.");
    }
  }, [pageFormatting]);

  useLayoutEffect(() => {
    if (loadedViewProjectId.current !== viewProjectId) {
      const settings = readProjectViewSettings(viewProjectId);
      skipViewSettingsSave.current = true;
      loadedViewProjectId.current = viewProjectId;
      setScriptFontSize(DEFAULT_PROJECT_VIEW_SETTINGS.scriptFontSize);
      setSelectedScriptBlockId(undefined);
      setScriptZoom(settings.scriptZoom);
      setScriptZoomCustomized(settings.scriptZoomCustomized);
      setTimelinePageWidth(settings.timelinePageWidth);
      timelineManuallyZoomed.current = settings.timelineManuallyZoomed;
      timelineScrollLeft.current = settings.timelineScrollLeft;
      timelineScrollTop.current = settings.timelineScrollTop;
      editorScrollPosition.current = {
        left: settings.editorScrollLeft,
        top: settings.editorScrollTop,
      };
      pendingTimelineScrollRestore.current = true;
      pendingEditorScrollRestore.current = true;
    }

    if (!pendingTimelineScrollRestore.current && !pendingEditorScrollRestore.current) return;
    const frame = window.requestAnimationFrame(() => {
      const timeline = outlineScrollRef.current;
      if (pendingTimelineScrollRestore.current && timeline) {
        timeline.scrollLeft = timelineScrollLeft.current;
        timeline.scrollTop = timelineScrollTop.current;
        pendingTimelineScrollRestore.current = false;
      }

      const editor = editorScrollRef.current;
      if (pendingEditorScrollRestore.current && editor) {
        editor.scrollLeft = editorScrollPosition.current.left;
        editor.scrollTop = editorScrollPosition.current.top;
        pendingEditorScrollRestore.current = false;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [viewProjectId, workspaceMode, outlineVisible, focusMode]);

  useEffect(() => {
    if (skipViewSettingsSave.current) {
      skipViewSettingsSave.current = false;
      return;
    }
    if (loadedViewProjectId.current !== viewProjectId) return;
    saveProjectViewSettings(viewProjectId, {
      scriptFontSize,
      scriptZoom,
      scriptZoomCustomized,
      timelinePageWidth,
      timelineManuallyZoomed: timelineManuallyZoomed.current,
      timelineScrollLeft: timelineScrollLeft.current,
      timelineScrollTop: timelineScrollTop.current,
      editorScrollLeft: editorScrollPosition.current.left,
      editorScrollTop: editorScrollPosition.current.top,
    });
  }, [viewProjectId, scriptFontSize, scriptZoom, scriptZoomCustomized, timelinePageWidth]);

  useLayoutEffect(() => {
    const element = outlineScrollRef.current;
    if (!element) return;
    const fitTimeline = () => {
      if (timelineManuallyZoomed.current || element.clientWidth === 0) return;
      const pageCount = getPageCount(document.outline, document.blocks);
      const fittedPageWidth = element.clientWidth / pageCount;
      setTimelinePageWidth((current) =>
        Math.abs(current - fittedPageWidth) < 0.1 ? current : fittedPageWidth,
      );
    };
    const observer = new ResizeObserver(fitTimeline);
    observer.observe(element);
    fitTimeline();
    return () => observer.disconnect();
  }, [document.outline, document.blocks, layoutSizes, outlineVisible, workspaceMode, focusMode]);

  useLayoutEffect(() => {
    const element = outlineScrollRef.current;
    if (element) element.scrollLeft = timelineScrollLeft.current;
  }, [outlineVisible, workspaceMode, focusMode]);

  useLayoutEffect(() => {
    const zoomFactor = scriptZoom / 100;
    const editor = editorScrollRef.current;
    const pages = editor?.querySelectorAll<HTMLElement>(".script-page");
    pages?.forEach((page) => {
      page.style.marginBottom = `${(zoomFactor - 1) * page.offsetHeight}px`;
    });
    editor?.querySelectorAll<HTMLTextAreaElement>(".script-block textarea").forEach(resizeScriptTextarea);
  }, [document.blocks, scriptFontSize, scriptZoom]);

  useLayoutEffect(() => {
    const editor = editorScrollRef.current;
    if (!editor) return;

    const resizeTextareas = () => {
      editor.querySelectorAll<HTMLTextAreaElement>(".script-block textarea").forEach(resizeScriptTextarea);
    };
    const observer = new ResizeObserver(resizeTextareas);
    observer.observe(editor);
    resizeTextareas();
    return () => observer.disconnect();
  }, [workspaceMode]);

  useEffect(() => {
    const element = outlineScrollRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      timelineManuallyZoomed.current = true;
      setTimelinePageWidth((width) =>
        Math.max(1, width + (event.deltaY < 0 ? 8 : -8)),
      );
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [outlineVisible, workspaceMode, focusMode]);

  const startPanelResize = (type: PanelResize, event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    panelResize.current = {
      type,
      startCoordinate: type === "navigator" ? event.clientX : event.clientY,
      startSize:
        type === "timeline"
          ? outlinePanelHeight
          : type === "navigator"
            ? navigatorWidth
            : ribbonHeight,
    };
    setActiveResize(type);
  };

  useLayoutEffect(() => {
    if (!activeResize) return;
    const handlePointerMove = (event: globalThis.PointerEvent) => {
      const gesture = panelResize.current;
      if (!gesture) return;
      const coordinate = gesture.type === "navigator" ? event.clientX : event.clientY;
      const size = gesture.startSize + coordinate - gesture.startCoordinate;
      if (gesture.type === "timeline") {
        setLayoutSizes((current) => ({
          ...current,
          timelineHeight: Math.max(190, Math.min(window.innerHeight - 280, 640, size)),
        }));
      } else if (gesture.type === "navigator") {
        setLayoutSizes((current) => ({
          ...current,
          navigatorWidth: Math.max(160, Math.min(window.innerWidth - 400, 520, size)),
        }));
      } else {
        setLayoutSizes((current) => ({
          ...current,
          ribbonHeight: Math.max(60, Math.min(240, size)),
        }));
      }
    };
    const handlePointerUp = () => {
      panelResize.current = null;
      setActiveResize(undefined);
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [activeResize]);

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_SIZES_STORAGE_KEY, JSON.stringify(layoutSizes));
    } catch (error) {
      console.error("Could not save the layout sizes.", error);
    }
  }, [layoutSizes]);

  const restoreOriginalLayout = () => {
    setLayoutSizes({
      ...DEFAULT_LAYOUT_SIZES,
      ribbonHeight,
    });
    timelineManuallyZoomed.current = false;
    timelineScrollLeft.current = 0;
    timelineScrollTop.current = 0;
    pendingTimelineScrollRestore.current = true;
    setTimelinePageWidth(DEFAULT_PROJECT_VIEW_SETTINGS.timelinePageWidth);
    if (outlineScrollRef.current) {
      outlineScrollRef.current.scrollLeft = 0;
      outlineScrollRef.current.scrollTop = 0;
    }
    saveProjectViewSettings(viewProjectId, {
      scriptFontSize,
      scriptZoom,
      scriptZoomCustomized,
      timelinePageWidth: DEFAULT_PROJECT_VIEW_SETTINGS.timelinePageWidth,
      timelineManuallyZoomed: false,
      timelineScrollLeft: 0,
      timelineScrollTop: 0,
      editorScrollLeft: editorScrollPosition.current.left,
      editorScrollTop: editorScrollPosition.current.top,
    });
  };

  const controlWindow = async (action: "minimize" | "toggle maximize" | "close") => {
    try {
      const appWindow = getCurrentWindow();
      if (action === "minimize") await appWindow.minimize();
      else if (action === "toggle maximize") {
        if (IS_MACOS) await appWindow.setFullscreen(!(await appWindow.isFullscreen()));
        else await appWindow.toggleMaximize();
      }
      else await appWindow.close();
    } catch (error) {
      console.error(`Could not ${action} the window.`, error);
      setLoadError(error instanceof Error ? `Could not ${action} the window: ${error.message}` : `Could not ${action} the window.`);
    }
  };

  useEffect(() => {
    if (!isTauri()) return;

    const handleWindowCloseShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const key = event.key.toLowerCase();
      if (IS_MACOS && event.ctrlKey && event.metaKey && key === "f") {
        event.preventDefault();
        void controlWindow("toggle maximize");
        return;
      }
      const closeShortcut =
        (event.altKey && event.key === "F4") ||
        ((event.metaKey || event.ctrlKey) && (key === "q" || key === "w"));
      if (!closeShortcut) return;

      event.preventDefault();
      void controlWindow("close");
    };

    window.addEventListener("keydown", handleWindowCloseShortcut);
    return () => window.removeEventListener("keydown", handleWindowCloseShortcut);
  }, []);

  const openGitHub = async (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isTauri()) return;
    event.preventDefault();
    try {
      await openUrl(GITHUB_URL);
    } catch (error) {
      console.error("Could not open Inkscribe on GitHub.", error);
      setLoadError(error instanceof Error ? `Could not open GitHub: ${error.message}` : "Could not open GitHub.");
    }
  };

  const openUserManual = async () => {
    const manualUrl = new URL(window.location.href);
    manualUrl.searchParams.set("manual", "1");
    try {
      if (isTauri()) {
        const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
        const existingWindow = await WebviewWindow.getByLabel("manual");
        if (existingWindow) {
          await existingWindow.setFocus();
          return;
        }
        const manualWindow = new WebviewWindow("manual", {
          url: manualUrl.href,
          title: "Inkscribe User Manual",
          width: 1100,
          height: 800,
          minWidth: 760,
          minHeight: 560,
        });
        await manualWindow.once("tauri://error", (event) => {
          console.error("Could not open the user manual window.", event.payload);
          setLoadError("Could not open the user manual window.");
        });
        return;
      }

      const manualWindow = window.open(
        manualUrl.href,
        "inkscribe-manual",
        "width=1100,height=800,resizable=yes,scrollbars=yes",
      );
      if (!manualWindow) setLoadError("The user manual window was blocked. Allow pop-ups and try again.");
    } catch (error) {
      console.error("Could not open the user manual window.", error);
      setLoadError(error instanceof Error ? `Could not open the user manual: ${error.message}` : "Could not open the user manual window.");
    }
  };

  const openSmartNavigator = async () => {
    const navigatorUrl = new URL(window.location.href);
    navigatorUrl.searchParams.set("smartNavigator", "1");
    try {
      if (isTauri()) {
        const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
        const existingWindow = await WebviewWindow.getByLabel("smart-navigator");
        if (existingWindow) {
          if (await existingWindow.isVisible()) {
            await existingWindow.close();
            return;
          }
          await existingWindow.show();
          await existingWindow.setFocus();
          return;
        }
        const navigatorWindow = new WebviewWindow("smart-navigator", {
          url: navigatorUrl.href,
          title: "Inkscribe Smart Navigator",
          width: 460,
          height: 760,
          minWidth: 400,
          minHeight: 600,
          decorations: false,
        });
        await navigatorWindow.once("tauri://error", (event) => {
          console.error("Could not open the smart navigator window.", event.payload);
          setLoadError("Could not open the smart navigator window.");
        });
        return;
      }

      const existingWindow = smartNavigatorWindowRef.current;
      if (existingWindow && !existingWindow.closed) {
        existingWindow.close();
        smartNavigatorWindowRef.current = null;
        return;
      }

      const navigatorWindow = window.open(
        navigatorUrl.href,
        "inkscribe-smart-navigator",
        "width=460,height=760,resizable=yes,scrollbars=yes",
      );
      if (!navigatorWindow) setLoadError("The smart navigator window was blocked. Allow pop-ups and try again.");
      else smartNavigatorWindowRef.current = navigatorWindow;
    } catch (error) {
      console.error("Could not open the smart navigator window.", error);
      setLoadError(error instanceof Error ? `Could not open the smart navigator: ${error.message}` : "Could not open the smart navigator window.");
    }
  };

  const startWindowDrag = async (event: MouseEvent<HTMLElement>) => {
    if (!isTauri() || event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest("button, a, input, select, textarea, [contenteditable='true']")) return;

    try {
      await getCurrentWindow().startDragging();
    } catch (error) {
      console.error("Could not move the window.", error);
      setLoadError(error instanceof Error ? `Could not move the window: ${error.message}` : "Could not move the window.");
    }
  };

  useEffect(() => {
    const element = window.document.querySelector<HTMLDivElement>(".editor-scroll");
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || workspaceMode !== "script") return;
      event.preventDefault();
      setScriptZoomCustomized(true);
      setScriptZoom((zoom) =>
        Math.max(50, Math.min(200, zoom + (event.deltaY < 0 ? 10 : -10))),
      );
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [workspaceMode]);

  useEffect(() => {
    if (!sprintRunning) return;
    const timer = window.setInterval(() => {
      setSprintSeconds((seconds) => {
        if (seconds <= 1) {
          setSprintRunning(false);
          return 0;
        }
        return seconds - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sprintRunning]);

  useEffect(() => {
    if (!focusBlockId) return;
    const blockElement = window.document.getElementById(focusBlockId);
    blockElement?.scrollIntoView({ behavior: "smooth", block: "center" });
    const focusTarget = blockElement?.querySelector<HTMLElement>("textarea, .script-image-content");
    focusTarget?.focus();
    const textarea = focusTarget instanceof HTMLTextAreaElement ? focusTarget : undefined;
    textarea?.setSelectionRange(textarea.value.length, textarea.value.length);
    setFocusBlockId(undefined);
  }, [document.blocks, focusBlockId]);

  const updateDocument = (update: (current: ScreenplayDocument) => ScreenplayDocument) => {
    setDocument(update);
  };

  const updateOutline = (update: (markers: OutlineMarker[]) => OutlineMarker[]) => {
    updateDocument((current) => ({ ...current, outline: update(current.outline) }));
  };

  const updateBlock = (id: string, update: Partial<ScreenplayBlock>) => {
    const existingBlock = document.blocks.find((block) => block.id === id);
    if (existingBlock && update.text !== undefined) {
      const updatedBlock = { ...existingBlock, ...update };
      const textChunks = splitBlockText(updatedBlock);
      if (textChunks.length > 1) {
        const splitBlocks = textChunks.map((text, index) => ({
          ...updatedBlock,
          id: index === 0 ? id : crypto.randomUUID(),
          text,
        }));
        updateDocument((current) => {
          const index = current.blocks.findIndex((block) => block.id === id);
          if (index < 0) return current;
          const blocks = [...current.blocks];
          blocks.splice(index, 1, ...splitBlocks);
          if (updatedBlock.type !== "action") return { ...current, blocks };

          const precedingScene = [...blocks.slice(0, index)]
            .reverse()
            .find((block) => block.type === "scene-heading");
          const firstAction = precedingScene
            ? blocks
                .slice(blocks.findIndex((block) => block.id === precedingScene.id) + 1)
                .find((block) => block.type === "scene-heading" || block.type === "action")
                ?.type === "action"
            : false;
          const outline =
            precedingScene && firstAction
              ? current.outline.map((marker) =>
                  marker.scriptBlockId === precedingScene.id
                    ? { ...marker, description: update.text ?? "" }
                    : marker,
                )
              : current.outline;
          return { ...current, blocks, outline };
        });
        setFocusBlockId(splitBlocks[splitBlocks.length - 1].id);
        return;
      }
    }

    updateDocument((current) => {
      const previousBlock = current.blocks.find((block) => block.id === id);
      const invalidatedGroupId =
        update.type !== undefined && update.type !== previousBlock?.type
          ? previousBlock?.dualDialogueGroupId
          : undefined;
      const blocks = current.blocks.map((block) => {
        const updated = block.id === id ? { ...block, ...update } : block;
        return invalidatedGroupId && updated.dualDialogueGroupId === invalidatedGroupId
          ? removeDualDialogueMetadata(updated)
          : updated;
      });
      let outline = current.outline;
      const updatedBlock = blocks.find((block) => block.id === id);

      if (updatedBlock?.type === "scene-heading") {
        const linkedMarker = outline.find((marker) => marker.scriptBlockId === id);
        outline = linkedMarker
          ? outline.map((marker) =>
              marker.id === linkedMarker.id ? { ...marker, title: updatedBlock.text } : marker,
            )
          : [
              ...outline,
              createOutlineMarker("scene", outline, getPageCount(outline, blocks), {
                scriptBlockId: id,
                title: updatedBlock.text,
              }),
            ];
      } else if (previousBlock?.type === "scene-heading") {
        outline = outline.map((marker) =>
          marker.scriptBlockId === id ? { ...marker, scriptBlockId: undefined } : marker,
        );
      } else if (updatedBlock?.type === "action") {
        const blockIndex = blocks.findIndex((block) => block.id === id);
        const precedingScene = [...blocks.slice(0, blockIndex)]
          .reverse()
          .find((block) => block.type === "scene-heading");
        const firstAction = precedingScene
          ? blocks
              .slice(blocks.findIndex((block) => block.id === precedingScene.id) + 1)
              .find((block) => block.type === "scene-heading" || block.type === "action")
              ?.type === "action"
          : false;
        if (precedingScene && firstAction) {
          outline = outline.map((marker) =>
            marker.scriptBlockId === precedingScene.id
              ? { ...marker, description: updatedBlock.text }
              : marker,
          );
        }
      }

      return { ...current, blocks, outline };
    });
  };

  const applyScriptFontSize = (fontSize: number, targetBlockId?: string) => {
    setScriptFontSize(fontSize);
    updateDocument((current) => {
      let changed = false;
      const blocks = current.blocks.map((block) => {
        if (block.type === "image") return block;
        const applyToAll = targetBlockId === undefined && allScriptTextSelected.current;
        const nextFontSize =
          applyToAll || block.id === (targetBlockId ?? selectedScriptBlockId)
            ? fontSize
            : block.fontSize ?? scriptFontSize;
        if (block.fontSize === nextFontSize) return block;
        changed = true;
        return { ...block, fontSize: nextFontSize };
      });
      return changed ? { ...current, blocks } : current;
    });
  };

  const openScriptContextMenu = (
    event: MouseEvent<HTMLDivElement>,
    block: ScreenplayBlock,
  ) => {
    if (
      event.target instanceof Element &&
      event.target.closest(".image-actions")
    ) {
      return;
    }
    const textarea =
      event.target instanceof HTMLTextAreaElement &&
      event.target.matches("textarea[data-block-id]")
        ? event.target
        : undefined;
    if (block.type !== "image" && !textarea) return;
    event.preventDefault();
    setAppContextMenu(undefined);
    setContextFontSizeDraft(String(block.fontSize ?? scriptFontSize));
    setContextCustomFontOpen(false);
    setSelectedScriptBlockId(block.type === "image" ? undefined : block.id);
    setSelectedImageId(block.type === "image" ? block.id : undefined);
    setScriptContextMenu({
      blockId: block.id,
      x: event.clientX,
      y: event.clientY,
      selectionStart: textarea?.selectionStart ?? 0,
      selectionEnd: textarea?.selectionEnd ?? 0,
      selectionDirection: textarea?.selectionDirection ?? "none",
      allScriptSelected: block.type !== "image" && allScriptTextSelected.current,
    });
  };

  const openAppContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    const candidate =
      event.target instanceof Element
        ? event.target.closest("textarea, input")
        : null;
    const target =
      candidate instanceof HTMLTextAreaElement
        ? candidate
        : candidate instanceof HTMLInputElement &&
            ["text", "search", "url", "tel", "email"].includes(candidate.type)
          ? candidate
          : undefined;
    const selectionStart = target?.selectionStart ?? 0;
    const selectionEnd = target?.selectionEnd ?? 0;
    setScriptContextMenu(undefined);
    setAppContextMenu({
      x: event.clientX,
      y: event.clientY,
      target,
      selectionStart,
      selectionEnd,
      selectedText: target
        ? target.value.slice(selectionStart, selectionEnd)
        : window.getSelection()?.toString() ?? "",
    });
  };

  const captureFontSizeTextSelection = () => {
    const activeElement = window.document.activeElement;
    fontSizeTextSelection.current =
      activeElement instanceof HTMLTextAreaElement &&
      activeElement.matches("textarea[data-block-id]")
        ? {
            textarea: activeElement,
            start: activeElement.selectionStart,
            end: activeElement.selectionEnd,
            direction: activeElement.selectionDirection ?? "none",
          }
        : undefined;
  };

  const applyScriptFontSizeAndRestoreSelection = (fontSize: number) => {
    const selection = fontSizeTextSelection.current;
    fontSizeTextSelection.current = undefined;
    applyScriptFontSize(fontSize);
    window.requestAnimationFrame(() => {
      if (allScriptTextSelected.current) {
        selectAllScriptText();
      } else if (selection?.textarea.isConnected) {
        selection.textarea.focus();
        selection.textarea.setSelectionRange(
          selection.start,
          selection.end,
          selection.direction,
        );
      }
    });
  };

  useEffect(() => {
    const blocks = splitBlocksForPagination(document.blocks);
    if (blocks.length === document.blocks.length) return;
    setDocument((current) =>
      current.blocks === document.blocks ? { ...current, blocks } : current,
    );
  }, [document.blocks]);

  const addBlock = (type: ElementType) => {
    const block = createBlock(type, "", scriptFontSize);
    updateDocument((current) => {
      const blocks = [...current.blocks, block];
      return {
        ...current,
        blocks,
        outline:
          type === "scene-heading"
            ? [
                ...current.outline,
                createOutlineMarker("scene", current.outline, getPageCount(current.outline, blocks), {
                  scriptBlockId: block.id,
                  title: block.text,
                }),
              ]
            : current.outline,
      };
    });
    setFocusBlockId(block.id);
  };

  const insertBlockAfter = (afterId: string, type: ElementType) => {
    const block = createBlock(type, "", scriptFontSize);
    updateDocument((current) => {
      const index = current.blocks.findIndex((candidate) => candidate.id === afterId);
      const blocks = [...current.blocks];
      blocks.splice(index < 0 ? blocks.length : index + 1, 0, block);
      return {
        ...current,
        blocks,
        outline:
          type === "scene-heading"
            ? [
                ...current.outline,
                createOutlineMarker("scene", current.outline, getPageCount(current.outline, blocks), {
                  scriptBlockId: block.id,
                  title: block.text,
                }),
              ]
            : current.outline,
      };
    });
    setFocusBlockId(block.id);
  };

  const duplicateBlock = (id: string) => {
    const source = document.blocks.find((block) => block.id === id);
    if (!source) return;
    const duplicate = removeDualDialogueMetadata({
      ...source,
      id: crypto.randomUUID(),
    });
    updateDocument((current) => {
      const sourceIndex = current.blocks.findIndex((block) => block.id === id);
      if (sourceIndex < 0) return current;
      const blocks = [...current.blocks];
      blocks.splice(sourceIndex + 1, 0, duplicate);
      return {
        ...current,
        blocks,
        outline:
          duplicate.type === "scene-heading"
            ? [
                ...current.outline,
                createOutlineMarker(
                  "scene",
                  current.outline,
                  getPageCount(current.outline, blocks),
                  { scriptBlockId: duplicate.id, title: duplicate.text },
                ),
              ]
            : current.outline,
      };
    });
    focusedScriptBlockId.current = duplicate.id;
    setFocusBlockId(duplicate.id);
    setSelectedImageId(source.type === "image" ? duplicate.id : undefined);
    setSelectedScriptBlockId(source.type === "image" ? undefined : duplicate.id);
  };

  const insertImage = async (file?: File) => {
    if (!file) return;
    try {
      const imageData = await optimizeImage(file);
      const imageBlock: ScreenplayBlock = {
        id: crypto.randomUUID(),
        type: "image",
        text: file.name,
        imageData,
      };
      updateDocument((current) => {
        const index = current.blocks.findIndex((block) => block.id === focusedScriptBlockId.current);
        const blocks = [...current.blocks];
        blocks.splice(index < 0 ? blocks.length : index + 1, 0, imageBlock);
        return { ...current, blocks };
      });
      setWorkspaceMode("script");
      setFocusBlockId(imageBlock.id);
      setLoadError(undefined);
    } catch (error) {
      console.error("Could not insert the image.", error);
      setLoadError(error instanceof Error ? `Could not insert image: ${error.message}` : "Could not insert the selected image.");
    }
  };

  const removeBlock = (id: string) => {
    updateDocument((current) => {
      const removedGroupId = current.blocks.find((block) => block.id === id)?.dualDialogueGroupId;
      return {
        ...current,
        blocks: current.blocks
          .filter((block) => block.id !== id)
          .map((block) =>
            removedGroupId && block.dualDialogueGroupId === removedGroupId
              ? removeDualDialogueMetadata(block)
              : block,
          ),
        outline: current.outline.map((marker) =>
          marker.scriptBlockId === id ? { ...marker, scriptBlockId: undefined } : marker,
        ),
      };
    });
    setSelectedImageId((selectedId) => selectedId === id ? undefined : selectedId);
    if (focusedScriptBlockId.current === id) focusedScriptBlockId.current = undefined;
  };

  const moveImage = (id: string, direction: -1 | 1) => {
    updateDocument((current) => {
      const index = current.blocks.findIndex((block) => block.id === id && block.type === "image");
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.blocks.length) return current;
      const blocks = [...current.blocks];
      [blocks[index], blocks[target]] = [blocks[target], blocks[index]];
      return { ...current, blocks };
    });
    setFocusBlockId(id);
  };

  const reorderImage = (imageId: string, targetId: string, placeAfter: boolean) => {
    updateDocument((current) => {
      const sourceIndex = current.blocks.findIndex((block) => block.id === imageId && block.type === "image");
      const targetIndex = current.blocks.findIndex((block) => block.id === targetId);
      if (sourceIndex < 0 || targetIndex < 0 || imageId === targetId) return current;
      const blocks = [...current.blocks];
      const [image] = blocks.splice(sourceIndex, 1);
      const adjustedTarget = targetIndex > sourceIndex ? targetIndex - 1 : targetIndex;
      blocks.splice(adjustedTarget + (placeAfter ? 1 : 0), 0, image);
      return { ...current, blocks };
    });
    setFocusBlockId(imageId);
  };

  const handleScriptBlockDragOver = (event: DragEvent<HTMLDivElement>, targetId: string) => {
    const imageId = draggedImageId.current;
    if (!imageId || imageId === targetId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  };

  const handleScriptBlockDrop = (event: DragEvent<HTMLDivElement>, targetId: string) => {
    const imageId = draggedImageId.current;
    if (!imageId || imageId === targetId) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    reorderImage(imageId, targetId, event.clientY >= bounds.top + bounds.height / 2);
    draggedImageId.current = undefined;
  };

  const copyImageToSystemClipboard = async (block: ScreenplayBlock) => {
    if (!block.imageData) throw new Error("The image has no data to copy.");
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
      throw new Error("Image clipboard access is not available in this app window.");
    }

    const imageData = block.imageData;
    const png = (async () => {
      const bitmap = await createImageBitmap(await (await fetch(imageData)).blob());
      try {
        const canvas = window.document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not prepare image for the system clipboard.");
        context.drawImage(bitmap, 0, 0);
        return await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (blob) => blob ? resolve(blob) : reject(new Error("Could not copy image to the system clipboard.")),
            "image/png",
          );
        });
      } finally {
        bitmap.close();
      }
    })();

    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  };

  const copyImage = async (block: ScreenplayBlock, cut = false) => {
    imageClipboard.current = { ...block };
    setLoadError(undefined);
    if (cut) {
      removeBlock(block.id);
      setSelectedImageId(undefined);
    }

    try {
      await copyImageToSystemClipboard(block);
    } catch (error) {
      console.error(`Could not ${cut ? "cut" : "copy"} the image to the system clipboard.`, error);
      setLoadError(
        error instanceof Error
          ? `Image is available to paste inside Inkscribe, but could not access the system clipboard: ${error.message}`
          : "Image is available to paste inside Inkscribe, but could not access the system clipboard.",
      );
    }
  };

  const pasteImage = (afterId?: string) => {
    const copiedImage = imageClipboard.current;
    if (!copiedImage?.imageData) return;
    const pasted: ScreenplayBlock = { ...copiedImage, id: crypto.randomUUID() };
    updateDocument((current) => {
      const index = current.blocks.findIndex((block) => block.id === (afterId ?? focusedScriptBlockId.current));
      const blocks = [...current.blocks];
      blocks.splice(index < 0 ? blocks.length : index + 1, 0, pasted);
      return { ...current, blocks };
    });
    focusedScriptBlockId.current = pasted.id;
    setSelectedImageId(pasted.id);
    setFocusBlockId(pasted.id);
    setLoadError(undefined);
  };

  const handleScriptPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const textarea =
      event.target instanceof HTMLTextAreaElement &&
      event.target.matches("textarea[data-block-id]")
        ? event.target
        : undefined;
    if (textarea) {
      const pastedText = event.clipboardData.getData("text/plain");
      const serializedPayload =
        event.clipboardData.getData(INKSCRIBE_CLIPBOARD_TYPE) ||
        event.clipboardData.getData(LEGACY_CLIPBOARD_TYPE);
      if (allScriptTextSelected.current) {
        if (!pastedText && !serializedPayload) return;

        event.preventDefault();
        try {
          let pastedDocument: ScreenplayDocument;
          let pastedNotes: ScriptNote[] = [];
          if (serializedPayload) {
            const parsed: unknown = JSON.parse(serializedPayload);
            if (!isInkscribeClipboardPayload(parsed)) {
              throw new Error("The copied Inkscribe project has an invalid format.");
            }
            pastedDocument = parsed.project.document;
            pastedNotes = parsed.project.notes;
          } else {
            pastedDocument = parseScreenplayText(pastedText, `${document.title}.fountain`, true);
          }

          const blockIds = new Map<string, string>(
            pastedDocument.blocks.map((block) => [block.id, crypto.randomUUID()]),
          );
          const pastedBlocks = pastedDocument.blocks.map((block) => ({
            ...block,
            id: blockIds.get(block.id) ?? crypto.randomUUID(),
          }));
          if (pastedBlocks.length === 0) pastedBlocks.push(createBlock("scene-heading"));
          const pastedScenes = pastedDocument.outline
            .filter((marker) => marker.level === "scene" && marker.scriptBlockId && blockIds.has(marker.scriptBlockId))
            .map((marker) => ({
              ...marker,
              id: crypto.randomUUID(),
              scriptBlockId: marker.scriptBlockId ? blockIds.get(marker.scriptBlockId) : undefined,
            }));
          const sceneMarkers = pastedScenes.length > 0
            ? pastedScenes
            : createOutlineFromBlocks(pastedBlocks).filter((marker) => marker.level === "scene");
          const clonedNotes = pastedNotes.flatMap((note) => {
            const blockId = blockIds.get(note.blockId);
            return blockId ? [{ ...note, id: crypto.randomUUID(), blockId }] : [];
          });
          const lastPastedBlock = pastedBlocks[pastedBlocks.length - 1];

          updateDocument((current) => ({
            ...current,
            blocks: pastedBlocks,
            outline: [
              ...current.outline.filter((marker) => marker.level !== "scene"),
              ...sceneMarkers,
            ],
          }));
          setNotes(clonedNotes);
          allScriptTextSelected.current = false;
          setScriptTextSelected(false);
          setSelectedImageId(undefined);
          focusedScriptBlockId.current = lastPastedBlock.id;
          setFocusBlockId(lastPastedBlock.id);
          setLoadError(undefined);
        } catch (error) {
          console.error("Could not paste over the selected screenplay.", error);
          setLoadError(
            error instanceof Error
              ? `Could not paste over the selected screenplay: ${error.message}`
              : "Could not paste over the selected screenplay.",
          );
        }
        return;
      }

      if (serializedPayload && textarea.selectionStart === textarea.selectionEnd) {
        event.preventDefault();
        try {
          const parsed: unknown = JSON.parse(serializedPayload);
          if (!isInkscribeClipboardPayload(parsed)) {
            throw new Error("The copied Inkscribe project has an invalid format.");
          }
          const sourceDocument = parsed.project.document;
          const blockIds = new Map<string, string>(
            sourceDocument.blocks.map((block) => [block.id, crypto.randomUUID()]),
          );
          const pastedBlocks = sourceDocument.blocks.map((block) => ({
            ...block,
            id: blockIds.get(block.id) ?? crypto.randomUUID(),
          }));
          if (pastedBlocks.length === 0) pastedBlocks.push(createBlock("scene-heading"));
          const currentBlockId = textarea.dataset.blockId;
          const currentBlockIndex = document.blocks.findIndex((block) => block.id === currentBlockId);
          const insertionIndex = currentBlockIndex < 0 ? document.blocks.length : currentBlockIndex + 1;
          const pastedScenes = sourceDocument.outline
            .filter((marker) => marker.level === "scene" && marker.scriptBlockId && blockIds.has(marker.scriptBlockId))
            .map((marker) => ({
              ...marker,
              id: crypto.randomUUID(),
              scriptBlockId: marker.scriptBlockId ? blockIds.get(marker.scriptBlockId) : undefined,
            }));
          const clonedNotes = parsed.project.notes.flatMap((note) => {
            const blockId = blockIds.get(note.blockId);
            return blockId ? [{ ...note, id: crypto.randomUUID(), blockId }] : [];
          });

          updateDocument((current) => {
            const blocks = [...current.blocks];
            blocks.splice(insertionIndex, 0, ...pastedBlocks);
            return {
              ...current,
              blocks,
              outline: [...current.outline, ...pastedScenes],
            };
          });
          setNotes((current) => [...current, ...clonedNotes]);
          setSelectedImageId(undefined);
          const lastPastedBlock = pastedBlocks[pastedBlocks.length - 1];
          focusedScriptBlockId.current = lastPastedBlock.id;
          setFocusBlockId(lastPastedBlock.id);
          setLoadError(undefined);
        } catch (error) {
          console.error("Could not paste the copied screenplay elements.", error);
          setLoadError(
            error instanceof Error
              ? `Could not paste the copied screenplay elements: ${error.message}`
              : "Could not paste the copied screenplay elements.",
          );
        }
        return;
      }

      if (pastedText) {
        event.preventDefault();
        const blockId = textarea.dataset.blockId;
        if (blockId) {
          const selectionStart = textarea.selectionStart;
          const selectionEnd = textarea.selectionEnd;
          const nextText =
            textarea.value.slice(0, selectionStart) +
            pastedText +
            textarea.value.slice(selectionEnd);
          const caretPosition = selectionStart + pastedText.length;
          updateBlock(blockId, { text: nextText });
          window.requestAnimationFrame(() => {
            if (textarea.isConnected && window.document.activeElement === textarea) {
              textarea.setSelectionRange(caretPosition, caretPosition);
            }
          });
        }
        return;
      }
    }

    if (
      !textarea &&
      event.target instanceof Element &&
      event.target.closest(".editor-scroll")
    ) {
      const serializedPayload =
        event.clipboardData.getData(INKSCRIBE_CLIPBOARD_TYPE) ||
        event.clipboardData.getData(LEGACY_CLIPBOARD_TYPE);
      if (serializedPayload) {
        event.preventDefault();
        try {
          const parsed: unknown = JSON.parse(serializedPayload);
          if (!isInkscribeClipboardPayload(parsed)) {
            throw new Error("The copied Inkscribe project has an invalid format.");
          }
          const { project, viewSettings, layoutSizes: copiedLayout } = parsed;
          setDocument(project.document);
          setBeats(project.beats);
          setNotes(project.notes);
          setTags(project.tags);
          setTitlePage(project.titlePage);
          setScriptFontSize(DEFAULT_PROJECT_VIEW_SETTINGS.scriptFontSize);
          setScriptZoom(viewSettings.scriptZoom);
          setScriptZoomCustomized(viewSettings.scriptZoomCustomized);
          setTimelinePageWidth(viewSettings.timelinePageWidth);
          timelineManuallyZoomed.current = viewSettings.timelineManuallyZoomed;
          timelineScrollLeft.current = viewSettings.timelineScrollLeft;
          timelineScrollTop.current = viewSettings.timelineScrollTop;
          editorScrollPosition.current = {
            left: viewSettings.editorScrollLeft,
            top: viewSettings.editorScrollTop,
          };
          setLayoutSizes(copiedLayout);
          saveProjectViewSettings(viewProjectId, viewSettings);
          setSelectedMarkerId(project.document.outline[0]?.id);
          setAllTimelineMarkersSelected(false);
          timelineSelectionActive.current = false;
          setSelectedImageId(undefined);
          setSelectedScriptBlockId(undefined);
          focusedScriptBlockId.current = undefined;
          allScriptTextSelected.current = false;
          setScriptTextSelected(false);
          setWorkspaceMode("script");
          setLoadError(undefined);
          window.requestAnimationFrame(() => {
            if (outlineScrollRef.current) {
              outlineScrollRef.current.scrollLeft = viewSettings.timelineScrollLeft;
              outlineScrollRef.current.scrollTop = viewSettings.timelineScrollTop;
            }
            if (editorScrollRef.current) {
              editorScrollRef.current.scrollLeft = viewSettings.editorScrollLeft;
              editorScrollRef.current.scrollTop = viewSettings.editorScrollTop;
            }
          });
        } catch (error) {
          console.error("Could not paste the copied Inkscribe project.", error);
          setLoadError(
            error instanceof Error
              ? `Could not paste the copied Inkscribe project: ${error.message}`
              : "Could not paste the copied Inkscribe project.",
          );
        }
        return;
      }
    }

    const imageItem = Array.from(event.clipboardData.items).find((item) => item.type.startsWith("image/"));
    const imageFile = imageItem?.getAsFile();
    if (imageFile) {
      event.preventDefault();
      void insertImage(imageFile);
      return;
    }
    if (selectedImageId && event.clipboardData.types.length === 0) {
      event.preventDefault();
      pasteImage(selectedImageId);
    }
  };

  const addOutlineMarker = (level: OutlineLevel) => {
    const pageCount = getPageCount(document.outline, document.blocks);
    const pageLength = level === "act" ? Math.max(1, Math.ceil(pageCount / 3)) : 1;
    const parentCandidates =
      level === "sequence"
        ? document.outline.filter((marker) => marker.level === "act")
        : level === "scene"
          ? [
              ...document.outline.filter((marker) => marker.level === "sequence"),
              ...document.outline.filter((marker) => marker.level === "act"),
            ]
          : [];
    const parent = parentCandidates
      .sort((left, right) => left.startPage - right.startPage)
      .find((candidate) =>
        findFirstAvailableOutlinePage(
          document.outline,
          level,
          candidate.id,
          pageLength,
          candidate.startPage,
          candidate.startPage + candidate.pageLength,
        ) !== undefined,
      );
    const parentId = parent?.id;
    const page = findFirstAvailableOutlinePage(
      document.outline,
      level,
      parentId,
      pageLength,
      parent?.startPage ?? 1,
      parent ? parent.startPage + parent.pageLength : Number.POSITIVE_INFINITY,
    );
    const newMarker = createOutlineMarker(
      level,
      document.outline,
      pageCount,
      { parentId, page },
    );
    updateOutline((markers) => [...markers, newMarker]);
    setSelectedMarkerId(newMarker.id);
    timelineSelectionActive.current = true;
  };

  const updateMarker = (id: string, update: Partial<OutlineMarker>) => {
    updateDocument((current) => {
      const outline = current.outline.map((marker) =>
        marker.id === id ? { ...marker, ...update } : marker,
      );
      const updatedMarker = outline.find((marker) => marker.id === id);
      const blocks =
        updatedMarker?.level === "scene" && updatedMarker.scriptBlockId
          ? current.blocks.map((block) =>
              block.id === updatedMarker.scriptBlockId && block.type === "scene-heading"
                ? { ...block, text: updatedMarker.title }
                : block,
            )
          : current.blocks;
      return { ...current, outline, blocks };
    });
  };

  const handleMarkerPointerDown = (
    event: PointerEvent<HTMLButtonElement>,
    marker: OutlineMarker,
  ) => {
    if (event.button !== 0) return;
    editHistory.current.groupStart = editHistory.current.current;
    editHistory.current.groupChanged = false;
    const resizeHandle =
      event.target instanceof Element && event.target.closest(".marker-resize-handle");
    markerGesture.current = {
      id: marker.id,
      mode: resizeHandle ? "resize" : "move",
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: outlineScrollRef.current?.scrollLeft ?? 0,
      startPage: marker.startPage,
      pageLength: marker.pageLength,
      moved: false,
    };
    draggedMarkerClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelectedMarkerId(marker.id);
    setAllTimelineMarkersSelected(false);
    timelineSelectionActive.current = true;
  };

  const handleMarkerPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const gesture = markerGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const scrollContainer = outlineScrollRef.current;
    if (scrollContainer) {
      const bounds = scrollContainer.getBoundingClientRect();
      if (event.clientX > bounds.right - 28) scrollContainer.scrollLeft += 20;
      if (event.clientX < bounds.left + 28) scrollContainer.scrollLeft -= 20;
    }
    const scrollDelta = (scrollContainer?.scrollLeft ?? gesture.startScrollLeft) - gesture.startScrollLeft;
    const pageDelta = Math.round((event.clientX - gesture.startX + scrollDelta) / timelinePageWidth);
    if (pageDelta !== 0) {
      gesture.moved = true;
      draggedMarkerClick.current = true;
    }
    if (gesture.mode === "move") {
      updateOutline((markers) =>
        moveOutlineMarker(markers, gesture.id, gesture.startPage + pageDelta),
      );
    } else {
      updateOutline((markers) =>
        resizeOutlineMarker(markers, gesture.id, gesture.pageLength + pageDelta),
      );
    }
  };

  const handleMarkerPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    if (markerGesture.current?.pointerId !== event.pointerId) return;
    if (event.type === "pointercancel") draggedMarkerClick.current = false;
    markerGesture.current = null;
    finishEditGroup();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleTimelinePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button, input, select")) return;
    const element = outlineScrollRef.current;
    if (!element) return;
    event.preventDefault();
    timelinePan.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: element.scrollLeft,
      startScrollTop: element.scrollTop,
    };
    setTimelinePanning(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleTimelinePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pan = timelinePan.current;
    const element = outlineScrollRef.current;
    if (!pan || pan.pointerId !== event.pointerId || !element) return;
    element.scrollLeft = pan.startScrollLeft - (event.clientX - pan.startX);
    element.scrollTop = pan.startScrollTop - (event.clientY - pan.startY);
  };

  const handleTimelinePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (timelinePan.current?.pointerId !== event.pointerId) return;
    timelinePan.current = null;
    setTimelinePanning(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const selectScene = (blockId: string) => {
    setActiveSceneId(blockId);
    const position = estimateBlockPagePositions(document.blocks).find((item) => item.blockId === blockId);
    if (position) setCurrentPage(position.page);
    window.document.getElementById(blockId)?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const navigateToMarker = (marker: OutlineMarker) => {
    setSelectedMarkerId(marker.id);
    setWorkspaceMode("script");
    const linkedBlock = marker.scriptBlockId
      ? document.blocks.find((block) => block.id === marker.scriptBlockId)
      : undefined;
    if (linkedBlock) {
      selectScene(linkedBlock.id);
      return;
    }

    const firstPage = Math.floor(marker.startPage);
    const endPage = Math.ceil(marker.startPage + marker.pageLength);
    const target = estimateBlockPagePositions(document.blocks).find(
      (position) => position.page >= firstPage && position.page < endPage,
    );
    if (target) selectScene(target.blockId);
  };

  const navigatePage = (page: number) => {
    setCurrentPage(page);
    const target = estimateBlockPagePositions(document.blocks).find((position) => position.page >= page);
    const lastBlock = document.blocks[document.blocks.length - 1];
    if (target) {
      selectScene(target.blockId);
    } else if (lastBlock) {
      selectScene(lastBlock.id);
    }
  };

  const sendOutlineToScript = () => {
    updateDocument(applyOutlineToScript);
  };

  const addBeat = () => {
    const beat: BeatCard = {
      id: crypto.randomUUID(),
      title: `New Beat ${beats.length + 1}`,
      body: "",
      color: BEAT_COLORS[beats.length % BEAT_COLORS.length],
    };
    setBeats((current) => [...current, beat]);
  };

  const moveBeat = (id: string, direction: -1 | 1) => {
    setBeats((current) => {
      const index = current.findIndex((beat) => beat.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const addScriptNote = (blockId?: string) => {
    const target = blockId ?? document.blocks[0]?.id;
    if (!target) return;
    const note: ScriptNote = { id: crypto.randomUUID(), blockId: target, text: "" };
    setNotes((current) => [...current, note]);
    setNavigatorTab("ScriptNotes");
    setNavigatorVisible(true);
  };

  const openRenameDialog = () => {
    setRenameDraft(document.title);
    setRenameDialogOpen(true);
  };

  useEffect(() => {
    const handleRenameShortcut = (event: globalThis.KeyboardEvent) => {
      if (
        (event.key !== "F2" && event.key !== "F12") ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      ) return;
      event.preventDefault();
      openRenameDialog();
    };
    window.addEventListener("keydown", handleRenameShortcut);
    return () => window.removeEventListener("keydown", handleRenameShortcut);
  }, [document.title]);

  const renameCharacter = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const newName = characterNameDraft.trim().toUpperCase();
    if (!newName) {
      setLoadError("Enter a character name.");
      return;
    }
    if (renamingCharacter) {
      const currentName = renamingCharacter.toUpperCase();
      setDocument((current) => ({
        ...current,
        blocks: current.blocks.map((block) =>
          block.type === "character" && block.text.trim().toUpperCase() === currentName
            ? { ...block, text: newName }
            : block,
        ),
      }));
    }
    setRenamingCharacter(undefined);
  };

  const setOpenFilePath = (path?: string) => {
    try {
      if (path) localStorage.setItem(OPEN_FILE_PATH_KEY, path);
      else localStorage.removeItem(OPEN_FILE_PATH_KEY);
    } catch (error) {
      console.error("Could not remember the screenplay file path.", error);
    }
    setActiveFilePath(path ?? "");
  };

  const rememberRecentProject = (path: string) => {
    const updated = [
      { path, name: fileNameOf(path) },
      ...recentProjects.filter((project) => project.path !== path),
    ].slice(0, 10);
    setRecentProjects(updated);
    try {
      localStorage.setItem(RECENT_PROJECTS_STORAGE_KEY, JSON.stringify(updated));
    } catch (error) {
      console.error("Could not save the recent project list.", error);
      setLoadError(error instanceof Error ? `Could not remember recent project: ${error.message}` : "Could not save the recent project list.");
    }
  };

  const removeRecentProject = (path: string) => {
    const updated = recentProjects.filter((project) => project.path !== path);
    try {
      localStorage.setItem(RECENT_PROJECTS_STORAGE_KEY, JSON.stringify(updated));
      setRecentProjects(updated);
    } catch (error) {
      console.error("Could not remove the recent project.", error);
      setLoadError(error instanceof Error ? `Could not remove recent project: ${error.message}` : "Could not remove the recent project.");
    }
  };

  const openRecentProject = (path: string) => {
    setRecentProjectsOpen(false);
    requestProjectTransition(async () => {
      try {
        if (!isTauri()) {
          setLoadError(
            "The recent project could not be found at its saved location. Choose the file in the picker to locate it.",
          );
          openFileRef.current?.click();
          return;
        }
        let projectPath = path;
        let contents: string;
        try {
          contents = await readTextFile(projectPath);
        } catch (error) {
          console.warn("Could not read the recent project directly; requesting file access again.", error);
          setLoadError(
            "The recent project could not be found or accessed at its saved location. Choose the file in the picker to locate it.",
          );
          const selectedPath = await openDialog({
            defaultPath: path,
            multiple: false,
            directory: false,
            filters: [{ name: "Screenplays", extensions: ["json", "fdx", "fountain", "txt"] }],
          });
          if (typeof selectedPath !== "string") return;
          projectPath = selectedPath;
          contents = await readTextFile(projectPath);
        }
        await openLocalContents(fileNameOf(projectPath), contents, projectPath);
      } catch (error) {
        console.error("Could not open the recent screenplay.", error);
        setLoadError(error instanceof Error ? `Could not open recent file: ${error.message}` : "Could not open the recent screenplay.");
      }
    });
  };

  const requestProjectTransition = (action: () => Promise<void>) => {
    if (!hasUnsavedChanges()) {
      void action();
      return;
    }
    pendingTransitionRef.current = action;
    closeAfterDiscardRef.current = false;
    setUnsavedChangesDialogOpen(true);
  };

  const openLocalContents = async (
    fileName: string,
    contents: string,
    path?: string,
    markAsSaved = true,
    preserveBackupProjectId = false,
  ): Promise<boolean> => {
    try {
      let nextDocument: ScreenplayDocument;
      let nextBeats: BeatCard[];
      let nextNotes: ScriptNote[];
      let nextTags: string[];
      let nextTitlePage: TitlePageDetails;
      if (fileName.toLowerCase().endsWith(".json")) {
        const parsed: unknown = JSON.parse(contents);
        const imported = isInkscribeProject(parsed)
          ? parsed.document
          : isScreenplayDocumentPayload(parsed)
            ? parsed
            : undefined;
        if (!imported) throw new Error("The selected JSON file is not a supported Inkscribe project.");
        const normalizedDocument: ScreenplayDocument = {
          ...imported,
          outline: imported.outline ?? createOutlineFromBlocks(imported.blocks),
          outlineVersion: 1,
        };
        nextDocument = normalizedDocument;
        if (isInkscribeProject(parsed)) {
          nextBeats = parsed.beats;
          nextNotes = parsed.notes;
          nextTags = parsed.tags;
          nextTitlePage = parsed.titlePage;
        } else {
          nextBeats = [];
          nextNotes = [];
          nextTags = DEFAULT_TAGS;
          nextTitlePage = { author: "", contact: "" };
        }
      } else {
        const extension = extensionOf(fileName);
        const embeddedProject = readEmbeddedProject(contents, extension);
        if (embeddedProject && matchesEmbeddedProject(contents, fileName, embeddedProject)) {
          nextDocument = embeddedProject.document;
          nextBeats = embeddedProject.beats;
          nextNotes = embeddedProject.notes;
          nextTags = embeddedProject.tags;
          nextTitlePage = embeddedProject.titlePage;
        } else {
          const importedDocument = parseScreenplayText(contents, fileName);
          nextDocument = importedDocument;
          nextBeats = [];
          nextNotes = [];
          nextTags = DEFAULT_TAGS;
          nextTitlePage =
            extension === "fdx"
              ? parseFdxTitlePage(contents)
              : { author: "", contact: "" };
        }
      }
      setDocument(nextDocument);
      setScriptFontSize(DEFAULT_PROJECT_VIEW_SETTINGS.scriptFontSize);
      setSelectedScriptBlockId(undefined);
      focusedScriptBlockId.current = undefined;
      setBeats(nextBeats);
      setNotes(nextNotes);
      setTags(nextTags);
      setTitlePage(nextTitlePage);
      setOpenFilePath(path);
      if (!path && !preserveBackupProjectId) {
        setUnsavedProjectBackupId(crypto.randomUUID());
      }
      newProjectBaselineJson.current = undefined;
      if (path) rememberRecentProject(path);
      if (markAsSaved) {
        savedProjectJson.current = serializeProject(
          nextDocument,
          nextBeats,
          nextNotes,
          nextTags,
          nextTitlePage,
        );
        setIsProjectSaved(true);
      }
      setSelectedMarkerId(undefined);
      setActiveSceneId(undefined);
      setCurrentPage(1);
      setLoadError(undefined);
      setWorkspaceMode("script");
      setStartupReturnAvailable(false);
      setStartupHomeOpen(false);
      setTemplateDialogOpen(false);
      return true;
    } catch (error) {
      console.error("Could not open the selected screenplay.", error);
      setLoadError(error instanceof Error ? error.message : "The selected file could not be opened.");
      return false;
    }
  };

  const openLocalFile = async (file?: File) => {
    if (!file) return;
    try {
      await openLocalContents(file.name, await file.text());
    } catch (error) {
      console.error("Could not read the selected screenplay file.", error);
      setLoadError(error instanceof Error ? `Could not read file: ${error.message}` : "Could not read the selected screenplay file.");
    }
  };

  const openFromDisk = async () => {
    requestProjectTransition(async () => {
      try {
        if (isTauri()) {
          const path = await openDialog({
            defaultPath: defaultProjectDirectory || undefined,
            multiple: false,
            directory: false,
            filters: [{ name: "Screenplays", extensions: ["json", "fdx", "fountain", "txt"] }],
          });
          if (typeof path !== "string") return;
          await openLocalContents(fileNameOf(path), await readTextFile(path), path);
        } else {
          openFileRef.current?.click();
        }
      } catch (error) {
        console.error("Could not open a screenplay from disk.", error);
        setLoadError(error instanceof Error ? `Could not open file: ${error.message}` : "Could not open the selected screenplay.");
      }
    });
  };

  useEffect(() => {
    if (!isTauri() || !startupHomeOpen) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    const isInsideStartupWindow = (position: { x: number; y: number }) => {
      const target = window.document.elementFromPoint(
        position.x / window.devicePixelRatio,
        position.y / window.devicePixelRatio,
      );
      return Boolean(target && window.document.getElementById("startup-home-screen")?.contains(target));
    };
    void getCurrentWindow()
      .onDragDropEvent((event) => {
        if (event.payload.type === "leave") {
          setStartupDropActive(false);
          return;
        }
        const insideStartup = isInsideStartupWindow(event.payload.position);
        setStartupDropActive(insideStartup && event.payload.type !== "drop");
        if (event.payload.type !== "drop" || !insideStartup) return;
        setStartupDropActive(false);
        const projectPath = event.payload.paths.find((path) =>
          ["json", "fdx", "fountain", "txt"].includes(extensionOf(path)),
        );
        if (!projectPath) {
          setLoadError("Drop an Inkscribe JSON, FDX, Fountain, or text screenplay file.");
          return;
        }
        requestProjectTransition(async () => {
          try {
            const contents = await readTextFile(projectPath);
            await openLocalContents(fileNameOf(projectPath), contents, projectPath);
          } catch (error) {
            console.error("Could not open the dropped screenplay.", error);
            setLoadError(error instanceof Error ? `Could not open dropped file: ${error.message}` : "Could not open the dropped screenplay.");
          }
        });
      })
      .then((stopListening) => {
        if (active) unlisten = stopListening;
        else stopListening();
      })
      .catch((error: unknown) => {
        console.error("Could not listen for dropped screenplay files.", error);
        if (active) {
          setLoadError(error instanceof Error ? `Could not accept dropped files: ${error.message}` : "Could not accept dropped screenplay files.");
        }
      });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [startupHomeOpen]);

  const getProjectJson = () => serializeProject(document, beats, notes, tags, titlePage);

  const getFdxXml = () => {
    const types: Record<ElementType, string> = {
      "scene-heading": "Scene Heading",
      action: "Action",
      character: "Character",
      dialogue: "Dialogue",
      parenthetical: "Parenthetical",
      transition: "Transition",
      shot: "Shot",
    };
    const formatParagraph = (block: ScreenplayBlock, indent = "    ") => {
      const type = block.type === "image" ? "Action" : types[block.type];
      const text = block.type === "image" ? `[Image: ${block.text}]` : block.text;
      return `${indent}<Paragraph Type="${type}"><Text>${escapeXml(text)}</Text></Paragraph>`;
    };
    const paragraphs: string[] = [];
    for (let index = 0; index < document.blocks.length;) {
      const block = document.blocks[index];
      if (!block.dualDialogueGroupId) {
        paragraphs.push(formatParagraph(block));
        index += 1;
        continue;
      }

      const groupId = block.dualDialogueGroupId;
      let end = index + 1;
      while (end < document.blocks.length && document.blocks[end].dualDialogueGroupId === groupId) {
        end += 1;
      }
      const group = document.blocks.slice(index, end);
      const left = group.some((item) => item.dualDialogueColumn === 0);
      const right = group.some((item) => item.dualDialogueColumn === 1);
      if (left && right) {
        paragraphs.push(
          `    <Paragraph><DualDialogue>\n${group.map((item) => formatParagraph(item, "      ")).join("\n")}\n      </DualDialogue></Paragraph>`,
        );
      } else {
        paragraphs.push(...group.map((item) => formatParagraph(item)));
      }
      index = end;
    }
    const titlePageParagraphs = [
      `      <Paragraph Type="Title"><Text>${escapeXml(document.title)}</Text></Paragraph>`,
      "      <Paragraph Type=\"Credit\"><Text>Written by</Text></Paragraph>",
      `      <Paragraph Type="Author"><Text>${escapeXml(titlePage.author)}</Text></Paragraph>`,
      `      <Paragraph Type="Contact"><Text>${escapeXml(titlePage.contact)}</Text></Paragraph>`,
    ];
    return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<FinalDraft DocumentType="Script" Template="Screenplay">\n  <TitlePage>\n    <Content>\n${titlePageParagraphs.join("\n")}\n    </Content>\n  </TitlePage>\n  <Content>\n${paragraphs.join("\n")}\n  </Content>\n</FinalDraft>\n`;
  };

  const getFdxContents = () =>
    `${getFdxXml().trimEnd()}\n<!--INKSCRIBE_PROJECT_V1:${encodeProjectMetadata(getProjectJson())}-->\n`;
  const getFountainContents = () =>
    `${toFountain(document).trimEnd()}\n\n/*INKSCRIBE_PROJECT_V1\n${encodeProjectMetadata(getProjectJson())}\n*/\n`;

  const projectDefaultPath = (fileName: string) =>
    defaultProjectDirectory ? join(defaultProjectDirectory, fileName) : Promise.resolve(fileName);

  const saveTextAs = async (
    contents: string,
    suggestedName: string,
    extension: string,
    mimeType: string,
    remember = false,
  ): Promise<string | undefined> => {
    if (isTauri()) {
      const path = await saveDialog({
        defaultPath: await projectDefaultPath(suggestedName),
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      });
      if (!path) return undefined;
      await writeTextFile(path, contents);
      if (remember) setOpenFilePath(path);
      return path;
    }
    downloadBlob(new Blob([contents], { type: mimeType }), suggestedName);
    return undefined;
  };

  const getCurrentFileContents = (path: string) => {
    switch (extensionOf(path)) {
      case "fdx":
        return getFdxContents();
      case "fountain":
      case "txt":
        return getFountainContents();
      default:
        return getProjectJson();
    }
  };

  const saveCurrentFile = async (): Promise<boolean> => {
    const projectJson = getProjectJson();
    try {
      if (isTauri()) {
        const titleFileName = safeFileName(document.title);
        const activeExtension = activeFilePath ? extensionOf(activeFilePath) || "json" : "json";
        let path = activeFilePath || await saveDialog({
          defaultPath: await projectDefaultPath(`${titleFileName}.json`),
          filters: [{
            name: activeExtension === "json" ? "Inkscribe project" : activeExtension.toUpperCase(),
            extensions: [activeExtension],
          }],
        });
        if (!path) return false;
        if (!extensionOf(path)) {
          path = `${path}.${activeExtension}`;
        }
        await writeTextFile(path, getCurrentFileContents(path));
        savePageMarginSettings(path, pageMargins);
        setOpenFilePath(path);
        rememberRecentProject(path);
        savedProjectJson.current = projectJson;
        newProjectBaselineJson.current = undefined;
      } else {
        downloadBlob(
          new Blob([projectJson], { type: "application/json;charset=utf-8" }),
          `${safeFileName(document.title)}.inkscribe.json`,
        );
        savedProjectJson.current = projectJson;
        newProjectBaselineJson.current = undefined;
      }
      setIsProjectSaved(currentProjectJsonRef.current === projectJson);
      try {
        localStorage.setItem(PROJECT_AUTOSAVE_STORAGE_KEY, projectJson);
      } catch (error) {
        console.error("Could not update the local project autosave after saving.", error);
        setLoadError(error instanceof Error ? `Saved file, but could not update local autosave: ${error.message}` : "Saved file, but could not update local autosave.");
        return true;
      }
      markLastSaved();
      setLoadError(undefined);
      return true;
    } catch (error) {
      console.error("Could not save the screenplay file.", error);
      setLoadError(error instanceof Error ? `Could not save file: ${error.message}` : "Could not save the screenplay file.");
      return false;
    }
  };

  const saveCurrentFileRef = useRef(saveCurrentFile);
  saveCurrentFileRef.current = saveCurrentFile;

  useEffect(() => {
    if (!recentProjectsOpen) return;
    const handlePointerDown = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof Node) || !recentProjectsMenuRef.current?.contains(event.target)) {
        setRecentProjectsOpen(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setRecentProjectsOpen(false);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [recentProjectsOpen]);

  const startNewProject = async (template: BuiltInTemplate) => {
    const blocks = template.blocks.map((block) =>
      createBlock(block.type, block.text, DEFAULT_PROJECT_VIEW_SETTINGS.scriptFontSize),
    );
    const fresh: ScreenplayDocument = {
      title: template.id === "blank-script" ? "Untitled Screenplay" : `Untitled ${template.name}`,
      blocks,
      outline: template.category === "Text" ? [] : createOutlineFromBlocks(blocks),
      outlineVersion: 1,
    };
    const newBeats: BeatCard[] = (template.beats ?? []).map((beat, index) => ({
      id: crypto.randomUUID(),
      title: beat.title,
      body: beat.body,
      color: BEAT_COLORS[index % BEAT_COLORS.length],
    }));
    const newNotes: ScriptNote[] = [];
    const newTitlePage = template.titlePage ?? { author: "", contact: "" };
    const updatedRecentTemplates = [
      "blank-script",
      ...[template.id, ...recentTemplateIds].filter((id) => id !== "blank-script"),
    ].slice(0, 8);
    setRecentTemplateIds(updatedRecentTemplates);
    try {
      localStorage.setItem(RECENT_TEMPLATES_STORAGE_KEY, JSON.stringify(updatedRecentTemplates));
    } catch (error) {
      console.error("Could not save the recent template list.", error);
      setLoadError(error instanceof Error ? `Could not remember this template: ${error.message}` : "Could not save the recent template list.");
    }
    const newProjectViewSettings = {
      ...readProjectViewSettings("local-draft"),
      scriptFontSize: DEFAULT_PROJECT_VIEW_SETTINGS.scriptFontSize,
      timelinePageWidth: DEFAULT_PROJECT_VIEW_SETTINGS.timelinePageWidth,
      timelineManuallyZoomed: false,
      timelineScrollLeft: 0,
      timelineScrollTop: 0,
    };
    saveProjectViewSettings("local-draft", newProjectViewSettings);
    timelineManuallyZoomed.current = false;
    timelineScrollLeft.current = 0;
    timelineScrollTop.current = 0;
    pendingTimelineScrollRestore.current = true;
    if (outlineScrollRef.current) {
      outlineScrollRef.current.scrollLeft = 0;
      outlineScrollRef.current.scrollTop = 0;
    }
    timelinePan.current = null;
    markerGesture.current = null;
    setLayoutSizes((current) => ({
      ...current,
      timelineHeight: DEFAULT_LAYOUT_SIZES.timelineHeight,
    }));
    setAllTimelineMarkersSelected(false);
    timelineSelectionActive.current = false;
    setSelectedImageId(undefined);
    setSelectedScriptBlockId(undefined);
    setScriptFontSize(DEFAULT_PROJECT_VIEW_SETTINGS.scriptFontSize);
    savedProjectJson.current = undefined;
    newProjectBaselineJson.current = serializeProject(
      fresh,
      newBeats,
      newNotes,
      DEFAULT_TAGS,
      newTitlePage,
    );
    setDocument(fresh);
    setOpenFilePath(undefined);
    setUnsavedProjectBackupId(crypto.randomUUID());
    setBeats(newBeats);
    setNotes(newNotes);
    setTags(DEFAULT_TAGS);
    setTitlePage(newTitlePage);
    setIsProjectSaved(false);
    setActiveSceneId(undefined);
    setSelectedMarkerId(fresh.outline[0]?.id);
    setCurrentPage(1);
    setTimelinePageWidth(newProjectViewSettings.timelinePageWidth);
    setWorkspaceMode("script");
    setFocusBlockId(fresh.blocks[0]?.id);
    setStartupReturnAvailable(false);
    setTemplateDialogOpen(false);
    setStartupHomeOpen(false);
  };

  const openTemplatePicker = () => {
    requestProjectTransition(async () => {
      setTemplateCategory("Recent Templates");
      setSelectedTemplateId("blank-script");
      setTemplateDraft(undefined);
      setTemplateDialogOpen(true);
    });
  };
  openTemplatePickerRef.current = openTemplatePicker;

  const customizeSelectedTemplate = () => {
    const template = [...BUILT_IN_TEMPLATES, ...customTemplates]
      .find((candidate) => candidate.id === selectedTemplateId);
    if (!template) return;
    setEditingTemplateId(template.id.startsWith("custom-") ? template.id : undefined);
    setTemplateDraft({
      name: template.name,
      category: template.category,
      description: template.description,
      blocks: template.blocks.map((block) => ({ ...block })),
      beats: (template.beats ?? []).map((beat) => ({ ...beat })),
      ...(template.titlePage ? { titlePage: { ...template.titlePage } } : {}),
      ...(template.sourceFormat ? { sourceFormat: template.sourceFormat } : {}),
      ...(template.compatibilityWarnings
        ? { compatibilityWarnings: [...template.compatibilityWarnings] }
        : {}),
    });
    setTemplateEditorError("");
  };

  const saveCustomTemplate = () => {
    if (!templateDraft) return;
    const name = templateDraft.name.trim();
    if (!name) {
      setTemplateEditorError("Enter a name for this preset.");
      return;
    }
    const id = editingTemplateId ?? `custom-${crypto.randomUUID()}`;
    const savedTemplate: BuiltInTemplate = {
      id,
      name,
      category: templateDraft.category,
      description: templateDraft.description.trim(),
      blocks: templateDraft.blocks,
      ...(templateDraft.beats.length ? { beats: templateDraft.beats } : {}),
      ...(templateDraft.titlePage ? { titlePage: templateDraft.titlePage } : {}),
      ...(templateDraft.sourceFormat ? { sourceFormat: templateDraft.sourceFormat } : {}),
      ...(templateDraft.compatibilityWarnings
        ? { compatibilityWarnings: templateDraft.compatibilityWarnings }
        : {}),
    };
    const updatedTemplates = editingTemplateId
      ? customTemplates.map((template) => template.id === editingTemplateId ? savedTemplate : template)
      : [...customTemplates, savedTemplate];
    try {
      localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(updatedTemplates));
    } catch (error) {
      console.error("Could not save the custom template preset.", error);
      setTemplateEditorError(
        error instanceof Error ? `Could not save preset: ${error.message}` : "Could not save the custom preset.",
      );
      return;
    }
    setCustomTemplates(updatedTemplates);
    setSelectedTemplateId(id);
    setTemplateCategory("My Templates");
    setTemplateDraft(undefined);
    setEditingTemplateId(undefined);
    setTemplateEditorError("");
  };

  const deleteCustomTemplate = (templateId: string) => {
    const updatedTemplates = customTemplates.filter((template) => template.id !== templateId);
    const updatedRecentTemplates = recentTemplateIds.filter((id) => id !== templateId);
    try {
      localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(updatedTemplates));
    } catch (error) {
      console.error("Could not delete the custom template preset.", error);
      setPresetDeleteError(
        error instanceof Error ? `Could not delete preset: ${error.message}` : "Could not delete the custom preset.",
      );
      return;
    }
    try {
      localStorage.setItem(RECENT_TEMPLATES_STORAGE_KEY, JSON.stringify(updatedRecentTemplates));
    } catch (error) {
      console.error("Could not update recent templates after deletion.", error);
      setLoadError(error instanceof Error ? `Preset deleted, but recent templates could not be updated: ${error.message}` : "Preset deleted, but recent templates could not be updated.");
    }
    setCustomTemplates(updatedTemplates);
    setRecentTemplateIds(updatedRecentTemplates);
    if (selectedTemplateId === templateId) {
      setSelectedTemplateId(updatedTemplates[0]?.id ?? "blank-script");
    }
    setDeletePresetId(undefined);
    setPresetDeleteError("");
  };

  const createSelectedTemplate = () => {
    const template = [...BUILT_IN_TEMPLATES, ...customTemplates]
      .find((candidate) => candidate.id === selectedTemplateId);
    if (!template) return;
    void startNewProject(template);
  };

  const completeUnsavedAction = async (choice: "save" | "discard" | "cancel") => {
    if (choice === "cancel") {
      setUnsavedChangesDialogOpen(false);
      pendingTransitionRef.current = undefined;
      closeAfterDiscardRef.current = false;
      return;
    }

    if (choice === "save" && !(await saveCurrentFile())) return;
    if (choice === "discard" && isTauri()) {
      try {
        await invoke("save_project_backup", {
          projectId: activeFilePath || unsavedProjectBackupId,
          projectName: document.title || "Untitled Screenplay",
          location: backupLocation,
          contents: serializeProject(document, beats, notes, tags, titlePage),
          maxBackups: backupRetention,
        });
      } catch (error) {
        console.error("Could not save a recovery backup before discarding the project.", error);
        setLoadError(
          error instanceof Error
            ? `Could not save recovery backup: ${error.message}`
            : "Could not save a recovery backup before discarding the project.",
        );
        return;
      }
    }
    const transition = pendingTransitionRef.current;
    const closeWindow = closeAfterDiscardRef.current;
    setUnsavedChangesDialogOpen(false);
    pendingTransitionRef.current = undefined;
    closeAfterDiscardRef.current = false;

    if (closeWindow) {
      await exitApplication();
    } else if (transition) {
      await transition();
    }
  };

  const chooseBackupLocation = async () => {
    try {
      const selected = await openDialog({ directory: true, multiple: false });
      if (typeof selected === "string") {
        setBackupLocationDraft(selected);
        setSettingsError("");
      }
    } catch (error) {
      console.error("Could not choose a backup location.", error);
      const message = error instanceof Error ? `Could not choose backup location: ${error.message}` : "Could not choose a backup location.";
      if (settingsOpen) setSettingsError(message);
      else setLoadError(message);
    }
  };

  const chooseTemplateDirectory = async () => {
    try {
      const selected = await openDialog({ directory: true, multiple: false });
      if (typeof selected === "string") {
        setTemplateDirectoryDraft(selected);
        setTemplateDirectoryError("");
        setSettingsError("");
      }
    } catch (error) {
      console.error("Could not choose the Final Draft templates folder.", error);
      const message = error instanceof Error ? `Could not choose folder: ${error.message}` : "Could not choose the templates folder.";
      if (settingsOpen) setSettingsError(message);
      else setTemplateDirectoryError(message);
    }
  };

  const chooseDefaultProjectDirectory = async () => {
    try {
      const selected = await openDialog({ directory: true, multiple: false });
      if (typeof selected === "string") {
        setDefaultProjectDirectoryDraft(selected);
        setSettingsError("");
      }
    } catch (error) {
      console.error("Could not choose the default project folder.", error);
      setSettingsError(
        error instanceof Error ? `Could not choose project folder: ${error.message}` : "Could not choose the default project folder.",
      );
    }
  };

  const openSettings = () => {
    setBackupLocationDraft(backupLocation);
    setTemplateDirectoryDraft(templateDirectory);
    setDefaultProjectDirectoryDraft(defaultProjectDirectory);
    setBackupRetentionDraft(String(backupRetention));
    setStartupHomePreferenceDraft(startupHomePreference);
    setSettingsError("");
    setSettingsOpen(true);
  };

  const saveSettingsLocations = () => {
    const nextBackupLocation = backupLocationDraft.trim();
    const nextTemplateDirectory = templateDirectoryDraft.trim();
    const nextDefaultProjectDirectory = defaultProjectDirectoryDraft.trim();
    const nextBackupRetention = Number(backupRetentionDraft);
    if (isTauri() && !nextBackupLocation) {
      setSettingsError("Choose a backup location before saving.");
      return;
    }
    if (!Number.isInteger(nextBackupRetention) || nextBackupRetention < 1 || nextBackupRetention > MAX_BACKUP_RETENTION) {
      setSettingsError(`Backup retention must be a whole number from 1 to ${MAX_BACKUP_RETENTION}.`);
      return;
    }

    try {
      if (nextBackupLocation) {
        localStorage.setItem(BACKUP_LOCATION_STORAGE_KEY, nextBackupLocation);
        localStorage.setItem(BACKUP_SETUP_COMPLETE_STORAGE_KEY, "true");
      }
      localStorage.setItem(BACKUP_RETENTION_STORAGE_KEY, String(nextBackupRetention));
      localStorage.setItem(STARTUP_HOME_STORAGE_KEY, String(startupHomePreferenceDraft));
      if (nextDefaultProjectDirectory) {
        localStorage.setItem(DEFAULT_PROJECT_DIRECTORY_STORAGE_KEY, nextDefaultProjectDirectory);
      } else {
        localStorage.removeItem(DEFAULT_PROJECT_DIRECTORY_STORAGE_KEY);
      }
      if (nextTemplateDirectory) {
        localStorage.setItem(TEMPLATE_LOCATION_STORAGE_KEY, nextTemplateDirectory);
      } else {
        localStorage.removeItem(TEMPLATE_LOCATION_STORAGE_KEY);
      }
      if (nextBackupLocation) setBackupLocation(nextBackupLocation);
      setBackupRetention(nextBackupRetention);
      setStartupHomePreference(startupHomePreferenceDraft);
      setDefaultProjectDirectory(nextDefaultProjectDirectory);
      setTemplateDirectory(nextTemplateDirectory);
      setBackupSetupDialogOpen(false);
      setSettingsError("");
      setSettingsOpen(false);
    } catch (error) {
      console.error("Could not save app settings.", error);
      setSettingsError(error instanceof Error ? `Could not save settings: ${error.message}` : "Could not save app settings.");
    }
  };

  const saveTemplateDirectory = () => {
    if (!templateDirectoryDraft.trim()) {
      setTemplateDirectoryError("Choose a folder to scan for Final Draft templates.");
      return;
    }
    try {
      localStorage.setItem(TEMPLATE_LOCATION_STORAGE_KEY, templateDirectoryDraft);
      setTemplateDirectory(templateDirectoryDraft);
      setTemplateDirectoryDialogOpen(false);
      setTemplateDirectoryError("");
    } catch (error) {
      console.error("Could not save the Final Draft templates folder.", error);
      setTemplateDirectoryError(
        error instanceof Error ? `Could not save folder: ${error.message}` : "Could not save the templates folder.",
      );
    }
  };

  const saveBackupLocation = async () => {
    try {
      localStorage.setItem(BACKUP_LOCATION_STORAGE_KEY, backupLocationDraft);
      localStorage.setItem(BACKUP_SETUP_COMPLETE_STORAGE_KEY, "true");
      setBackupLocation(backupLocationDraft);
      setBackupSetupDialogOpen(false);
      setLoadError(undefined);
      if (backupLocationReturnToRestore) {
        setBackupLocationReturnToRestore(false);
        await refreshBackupFiles(true, backupLocationDraft);
        setRestoreDialogOpen(true);
      }
    } catch (error) {
      console.error("Could not save the backup location.", error);
      setLoadError(error instanceof Error ? `Could not save backup location: ${error.message}` : "Could not save the backup location.");
    }
  };

  const projectBackupId = activeFilePath || unsavedProjectBackupId;
  const backupListMatchesCurrentProject =
    backupListingContext.current?.projectId === projectBackupId &&
    backupListingContext.current.location === backupLocation;

  const refreshBackupFiles = async (comparePreviousListing: boolean, location = backupLocation) => {
    const hasPreviousListing =
      comparePreviousListing &&
      backupListingContext.current?.projectId === projectBackupId &&
      backupListingContext.current.location === location;
    setBackupListRefreshing(true);
    setBackupRefreshProgress(0);
    const progressTimer = window.setInterval(() => {
      setBackupRefreshProgress((progress) => Math.min(progress + 5, 90));
    }, 100);
    try {
      const { backups, missing } = await invoke<{ backups: string[]; missing: string[] }>("list_project_backups", {
        projectId: projectBackupId,
        projectName: document.title || "Untitled Screenplay",
        location,
      });
      const disappeared = hasPreviousListing
        ? backupFiles.filter((fileName) => !backups.includes(fileName))
        : [];
      const updatedMissing = [...new Set([
        ...(hasPreviousListing ? missingBackupFiles : []),
        ...missing,
        ...disappeared,
      ])].filter((fileName) => !backups.includes(fileName)).sort();
      backupListingContext.current = { projectId: projectBackupId, location };
      setBackupFiles(backups);
      setMissingBackupFiles(updatedMissing);
      setBackupLocationWarning(backups.length === 0 || updatedMissing.length > 0);
      if (!hasPreviousListing) {
        setBackupDetailsVisible(false);
        setBackupWarningMinimized(false);
      }
      setBackupRefreshProgress(100);
      return true;
    } catch (error) {
      console.error("Could not list project backups.", error);
      setLoadError(error instanceof Error ? `Could not list backups: ${error.message}` : "Could not list project backups.");
      return false;
    } finally {
      window.clearInterval(progressTimer);
      window.setTimeout(() => setBackupRefreshProgress(0), 350);
      setBackupListRefreshing(false);
    }
  };

  const openRestoreDialog = async () => {
    if (await refreshBackupFiles(true)) setRestoreDialogOpen(true);
  };

  const restoreBackup = async (fileName: string) => {
    if (
      !backupListMatchesCurrentProject ||
      !backupFiles.includes(fileName)
    ) {
      setLoadError("The backup list is not current for this project. Refresh it before restoring a backup.");
      return;
    }
    requestProjectTransition(async () => {
      try {
        const contents = await invoke<string>("restore_project_backup", {
          projectId: projectBackupId,
          projectName: document.title || "Untitled Screenplay",
          location: backupLocation,
          fileName,
        });
        const restored = await openLocalContents(fileName, contents, activeFilePath || undefined, false, true);
        if (restored) setRestoreDialogOpen(false);
      } catch (error) {
        const notFoundMessage = "The selected backup could not be found at this location.";
        const errorMessage = error instanceof Error ? error.message : typeof error === "string" ? error : "";
        if (errorMessage === notFoundMessage) {
          console.warn(notFoundMessage, fileName);
          setBackupFiles((files) => files.filter((listedFile) => listedFile !== fileName));
          setMissingBackupFiles((files) => files.includes(fileName) ? files : [...files, fileName].sort());
          setBackupLocationWarning(true);
          setBackupWarningMinimized(false);
          return;
        }
        console.error("Could not restore the selected project backup.", error);
        setLoadError(error instanceof Error ? `Could not restore backup: ${error.message}` : "Could not restore the selected project backup.");
      }
    });
  };

  const exportLocalJson = async () => {
    try {
      const path = await saveTextAs(
        getProjectJson(),
        `${safeFileName(document.title)}.inkscribe.json`,
        "json",
        "application/json",
      );
      if (path) rememberRecentProject(path);
    } catch (error) {
      console.error("Could not export the Inkscribe project.", error);
      setLoadError(error instanceof Error ? `Could not export project: ${error.message}` : "Could not export the Inkscribe project.");
    }
  };

  const exportLocalJsonRef = useRef(exportLocalJson);
  exportLocalJsonRef.current = exportLocalJson;
  const exportFdxRef = useRef<(() => Promise<void>) | null>(null);
  const printDraftRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const handleSaveShortcut = (event: globalThis.KeyboardEvent) => {
      const hasCommandModifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (!event.repeat && hasCommandModifier && !event.altKey && event.shiftKey && key === "f") {
        const exportFinalDraft = exportFdxRef.current;
        if (exportFinalDraft) {
          event.preventDefault();
          void exportFinalDraft();
        }
        return;
      }
      if (!event.repeat && hasCommandModifier && !event.altKey && !event.shiftKey && key === "p") {
        const print = printDraftRef.current;
        if (print) {
          event.preventDefault();
          print();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        openTemplatePickerRef.current();
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      if (event.shiftKey) void exportLocalJsonRef.current();
      else void saveCurrentFileRef.current();
    };
    window.addEventListener("keydown", handleSaveShortcut);
    return () => window.removeEventListener("keydown", handleSaveShortcut);
  }, []);

  const exportFdx = async () => {
    try {
      await saveTextAs(
        getFdxContents(),
        `${safeFileName(document.title)}.fdx`,
        "fdx",
        "application/xml;charset=utf-8",
      );
    } catch (error) {
      console.error("Could not export the FDX screenplay.", error);
      setLoadError(error instanceof Error ? `Could not export FDX: ${error.message}` : "Could not export the FDX screenplay.");
    }
  };
  exportFdxRef.current = exportFdx;

  const exportFountain = async () => {
    try {
      await saveTextAs(
        getFountainContents(),
        `${safeFileName(document.title)}.fountain`,
        "fountain",
        "text/plain;charset=utf-8",
      );
    } catch (error) {
      console.error("Could not export the Fountain screenplay.", error);
      setLoadError(error instanceof Error ? `Could not export Fountain: ${error.message}` : "Could not export the Fountain screenplay.");
    }
  };

  const printCurrentView = () => {
    window.requestAnimationFrame(() => {
      if (isTauri() && IS_MACOS) {
        void invoke("print_webview").catch((error) => {
          console.error("Could not print the current view.", error);
          setLoadError(error instanceof Error ? `Could not print: ${error.message}` : "Could not print the current view.");
        });
      } else {
        window.print();
      }
    });
  };

  const printDraft = () => {
    if (workspaceMode !== "script") setWorkspaceMode("script");
    printCurrentView();
  };
  printDraftRef.current = printDraft;

  const startSprint = () => {
    const minutes = Number(sprintInput);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      setLoadError("Enter a sprint duration greater than zero minutes.");
      return;
    }
    setLoadError(undefined);
    setSprintSeconds(Math.round(minutes * 60));
    setSprintRunning(true);
  };

  const stopSprint = () => {
    setSprintRunning(false);
    setSprintSeconds(0);
  };

  const toggleDualDialogue = (blockId = selectedScriptBlockId) => {
    const selectedIndex = document.blocks.findIndex((block) => block.id === blockId);
    const selectedBlock = document.blocks[selectedIndex];
    if (!selectedBlock || !["character", "dialogue", "parenthetical"].includes(selectedBlock.type)) {
      setLoadError("Select a character cue or dialogue line to pair or unpair dual dialogue.");
      return;
    }

    if (selectedBlock.dualDialogueGroupId) {
      const groupId = selectedBlock.dualDialogueGroupId;
      updateDocument((current) => ({
        ...current,
        blocks: current.blocks.map((block) =>
          block.dualDialogueGroupId === groupId
            ? removeDualDialogueMetadata(block)
            : block,
        ),
      }));
      return;
    }

    const turnRange = findAdjacentDialogueTurns(document.blocks, selectedIndex);
    if (!turnRange) {
      setLoadError("Dual dialogue requires two adjacent character cues with dialogue.");
      return;
    }
    if (
      document.blocks
        .slice(turnRange.firstStart, turnRange.secondEnd)
        .some((block) => block.dualDialogueGroupId)
    ) {
      setLoadError("Unpair the existing dual dialogue before creating another pair.");
      return;
    }

    const groupId = crypto.randomUUID();
    updateDocument((current) => ({
      ...current,
      blocks: current.blocks.map((block, index) =>
        index >= turnRange.firstStart && index < turnRange.firstEnd
          ? { ...block, dualDialogueGroupId: groupId, dualDialogueColumn: 0 }
          : index >= turnRange.firstEnd && index < turnRange.secondEnd
            ? { ...block, dualDialogueGroupId: groupId, dualDialogueColumn: 1 }
            : block,
      ),
    }));
    setLoadError(undefined);
  };

  const canToggleDualDialogue = (block: ScreenplayBlock) => {
    if (block.dualDialogueGroupId) return true;
    if (!["character", "dialogue", "parenthetical"].includes(block.type)) return false;
    const index = document.blocks.findIndex((candidate) => candidate.id === block.id);
    const turnRange = findAdjacentDialogueTurns(document.blocks, index);
    return Boolean(
      turnRange &&
      !document.blocks
        .slice(turnRange.firstStart, turnRange.secondEnd)
        .some((candidate) => candidate.dualDialogueGroupId),
    );
  };

  const reformatScript = () => {
    updateDocument((current) => {
      const blocks = current.blocks.map((block) => ({
        ...block,
        text:
          block.type === "scene-heading" || block.type === "character" || block.type === "transition" || block.type === "shot"
            ? block.text.toLocaleUpperCase()
            : block.type === "parenthetical" && block.text.trim() &&
                !(block.text.trim().startsWith("(") && block.text.trim().endsWith(")"))
              ? `(${block.text.trim()})`
              : block.text,
      }));
      return {
        ...current,
        blocks,
        outline: current.outline.map((marker) => {
          const heading = blocks.find((block) => block.id === marker.scriptBlockId);
          return heading?.type === "scene-heading" ? { ...marker, title: heading.text } : marker;
        }),
      };
    });
  };

  const findMatches = document.blocks.flatMap((block) =>
    findQuery && block.type !== "image"
      ? getTextMatches(block.text, findQuery, findCaseSensitive, findWholeWord).map(({ index, length }) => ({
          block,
          index,
          length,
        }))
      : [],
  );

  const findNext = (direction: 1 | -1 = 1) => {
    if (!findMatches.length) return;
    setFindFeedback("");
    const nextIndex = findIndex < 0
      ? direction === 1 ? 0 : findMatches.length - 1
      : (findIndex + direction + findMatches.length) % findMatches.length;
    setFindIndex(nextIndex);
    const match = findMatches[nextIndex];
    setWorkspaceMode("script");
    window.requestAnimationFrame(() => {
      selectScene(match.block.id);
      const textarea = window.document.querySelector<HTMLTextAreaElement>(
        `[data-block-id="${match.block.id}"]`,
      );
      textarea?.focus();
      textarea?.setSelectionRange(match.index, match.index + match.length);
    });
  };

  const replaceCurrentMatch = () => {
    const match = findMatches[findIndex];
    if (!match) return;
    updateBlock(match.block.id, {
      text: `${match.block.text.slice(0, match.index)}${replaceQuery}${match.block.text.slice(match.index + match.length)}`,
    });
    setFindIndex(-1);
    setFindFeedback("Replaced 1 occurrence.");
  };

  const replaceAllMatches = () => {
    if (!findQuery) return;
    const replacements = findMatches.length;
    if (!replacements) return;
    updateDocument((current) => {
      const blocks = current.blocks.flatMap((block) => {
        if (block.type === "image") return [block];
        const text = replaceTextMatches(
          block.text,
          findQuery,
          replaceQuery,
          findCaseSensitive,
          findWholeWord,
        );
        if (text === block.text) return [block];
        return splitBlockText({ ...block, text }).map((chunk, index) => ({
          ...block,
          id: index === 0 ? block.id : crypto.randomUUID(),
          text: chunk,
        }));
      });
      const headingById = new Map(
        blocks
          .filter((block) => block.type === "scene-heading")
          .map((block) => [block.id, block]),
      );
      return {
        ...current,
        blocks,
        outline: current.outline.map((marker) => {
          const heading = marker.scriptBlockId
            ? headingById.get(marker.scriptBlockId)
            : undefined;
          return heading ? { ...marker, title: heading.text } : marker;
        }),
      };
    });
    setFindIndex(-1);
    setFindFeedback(`Replaced ${replacements} ${replacements === 1 ? "occurrence" : "occurrences"}.`);
  };

  const moveScene = (blockId: string, direction: -1 | 1) => {
    updateDocument((current) => {
      const groups: ScreenplayBlock[][] = [];
      const firstSceneIndex = current.blocks.findIndex((block) => block.type === "scene-heading");
      if (firstSceneIndex < 0) return current;
      const preamble = current.blocks.slice(0, firstSceneIndex);
      for (const block of current.blocks.slice(firstSceneIndex)) {
        if (block.type === "scene-heading") groups.push([block]);
        else groups[groups.length - 1].push(block);
      }
      const index = groups.findIndex((group) => group[0]?.id === blockId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= groups.length) return current;
      [groups[index], groups[target]] = [groups[target], groups[index]];
      return { ...current, blocks: [...preamble, ...groups.flat()] };
    });
  };

  const undoEdit = () => {
    const history = editHistory.current;
    if (history.groupStart && history.groupChanged) {
      history.past.push(history.groupStart);
      if (history.past.length > 100) history.past.shift();
      history.future = [];
    }
    history.groupStart = undefined;
    history.groupChanged = false;
    const previous = history.past.pop();
    if (!previous) {
      syncHistoryAvailability();
      return;
    }

    history.future.push(history.current);
    history.restoring = true;
    setDocument(previous.document);
    setBeats(previous.beats);
    setNotes(previous.notes);
    setTags(previous.tags);
    setTitlePage(previous.titlePage);
    setOpenFilePath(previous.activeFilePath || undefined);
    setScriptFontSize(previous.scriptFontSize);
    setPageMargins(previous.pageMargins);
    setPageFormatting(previous.pageFormatting);
    if (!selectedMarkerId || !previous.document.outline.some((marker) => marker.id === selectedMarkerId)) {
      setSelectedMarkerId(previous.document.outline.at(-1)?.id);
    }
    syncHistoryAvailability();
  };

  const redoEdit = () => {
    const history = editHistory.current;
    const next = history.future.pop();
    if (!next) return;

    history.past.push(history.current);
    if (history.past.length > 100) history.past.shift();
    history.restoring = true;
    setDocument(next.document);
    setBeats(next.beats);
    setNotes(next.notes);
    setTags(next.tags);
    setTitlePage(next.titlePage);
    setOpenFilePath(next.activeFilePath || undefined);
    setScriptFontSize(next.scriptFontSize);
    setPageMargins(next.pageMargins);
    setPageFormatting(next.pageFormatting);
    if (selectedMarkerId && !next.document.outline.some((marker) => marker.id === selectedMarkerId)) {
      setSelectedMarkerId(undefined);
    }
    syncHistoryAvailability();
  };

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      !event.defaultPrevented &&
      event.altKey &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      workspaceMode === "script" &&
      event.target instanceof HTMLElement &&
      event.target.closest(".workspace-main")
    ) {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        navigateSceneByDirection(event.key === "ArrowUp" ? -1 : 1);
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        navigateDialogueByDirection(event.key === "ArrowLeft" ? -1 : 1);
        return;
      }
    }

    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      event.target instanceof HTMLElement &&
      event.target.matches(".editor-scroll") &&
      workspaceMode === "script" &&
      !selectedScriptBlockId &&
      !selectedImageId
    ) {
      event.preventDefault();
      addBlock("action");
      return;
    }

    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.target instanceof HTMLTextAreaElement
    ) {
      const key = event.key.toLowerCase();
      const blockId = event.target.dataset.blockId;
      const block = document.blocks.find(
        (candidate) => candidate.id === blockId && candidate.type !== "image",
      );
      if (block && (key === "b" || key === "u" || key === "i")) {
        event.preventDefault();
        if (key === "b") updateBlock(block.id, { bold: !block.bold });
        else if (key === "u") updateBlock(block.id, { underlined: !block.underlined });
        else updateBlock(block.id, { italic: !block.italic });
        return;
      }
    }

    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      event.key.toLowerCase() === "d" &&
      event.target instanceof HTMLElement
    ) {
      const blockId = event.target.closest<HTMLElement>(".script-block")?.id;
      if (blockId) {
        event.preventDefault();
        if (event.shiftKey) toggleDualDialogue(blockId);
        else duplicateBlock(blockId);
        return;
      }
    }

    if (
      event.key === "Delete" &&
      timelineSelectionActive.current &&
      selectedMarkerId &&
      !(event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.closest("input, textarea, select, [contenteditable='true']")))
    ) {
      event.preventDefault();
      updateOutline((markers) =>
        allTimelineMarkersSelected
          ? []
          : deleteOutlineMarker(markers, selectedMarkerId),
      );
      setSelectedMarkerId(undefined);
      setAllTimelineMarkersSelected(false);
      timelineSelectionActive.current = false;
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === "v" && imageClipboard.current?.imageData && !allScriptTextSelected.current) {
        event.preventDefault();
        pasteImage(selectedImageId ?? focusedScriptBlockId.current);
        return;
      }
      if (selectedImageId && (key === "c" || key === "x")) {
        const selectedImage = document.blocks.find(
          (block) => block.id === selectedImageId && block.type === "image",
        );
        if (selectedImage) {
          event.preventDefault();
          void copyImage(selectedImage, key === "x");
          return;
        }
      }
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "e") {
      event.preventDefault();
      void exportFountain();
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      if (findOpen) {
        setFindOpen(false);
      } else {
        setFindOpen(true);
      }
    }
  };

  const selectAllScriptText = () => {
    if (workspaceMode !== "script") setWorkspaceMode("script");

    window.requestAnimationFrame(() => {
      const textareas = Array.from(
        window.document.querySelectorAll<HTMLTextAreaElement>(".editor-scroll textarea[data-block-id]"),
      );
      if (textareas.length === 0) return;

      textareas[0].focus();
      textareas[0].setSelectionRange(0, textareas[0].value.length);
      allScriptTextSelected.current = true;
      setScriptTextSelected(true);
    });
  };

  const selectAll = () => {
    if (timelineSelectionActive.current && selectedMarkerId) {
      setAllTimelineMarkersSelected(true);
      return;
    }
    selectAllScriptText();
  };

  const clearScriptTextSelection = () => {
    if (!allScriptTextSelected.current) return;
    allScriptTextSelected.current = false;
    setScriptTextSelected(false);
    for (const textarea of window.document.querySelectorAll<HTMLTextAreaElement>(
      ".editor-scroll textarea[data-block-id]",
    )) {
      const position = textarea.selectionStart;
      textarea.setSelectionRange(position, position);
    }
  };

  const getAllScriptText = () =>
    document.blocks
      .filter((block) => block.type !== "image")
      .map((block) => block.text)
      .join("\n");

  const writeScriptClipboard = (event: ClipboardEvent<HTMLDivElement>) => {
    const project: InkscribeProject = {
      format: "inkscribe-project",
      version: 1,
      document,
      beats,
      notes,
      tags,
      titlePage,
    };
    const viewSettings: ProjectViewSettings = {
      scriptFontSize,
      scriptZoom,
      scriptZoomCustomized,
      timelinePageWidth,
      timelineManuallyZoomed: timelineManuallyZoomed.current,
      timelineScrollLeft: timelineScrollLeft.current,
      timelineScrollTop: timelineScrollTop.current,
      editorScrollLeft: editorScrollPosition.current.left,
      editorScrollTop: editorScrollPosition.current.top,
    };
    const payload: InkscribeClipboardPayload = {
      format: "inkscribe-clipboard",
      version: 1,
      project,
      viewSettings,
      layoutSizes,
    };
    event.clipboardData.setData("text/plain", getAllScriptText());
    try {
      event.clipboardData.setData(INKSCRIBE_CLIPBOARD_TYPE, JSON.stringify(payload));
      setLoadError(undefined);
    } catch (error) {
      console.error("Could not copy Inkscribe project metadata to the clipboard.", error);
      setLoadError(
        error instanceof Error
          ? `Script text was copied, but project metadata could not be copied: ${error.message}`
          : "Script text was copied, but project metadata could not be copied.",
      );
    }
  };

  const handleScriptCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!allScriptTextSelected.current) return;
    event.preventDefault();
    writeScriptClipboard(event);
  };

  const deleteSelectedScriptElements = () => {
    allScriptTextSelected.current = false;
    setScriptTextSelected(false);
    focusedScriptBlockId.current = undefined;
    setActiveSceneId(undefined);
    updateDocument((current) => {
      const blocks = current.blocks.filter((block) => block.type === "image");
      const retainedBlockIds = new Set(blocks.map((block) => block.id));
      return {
        ...current,
        blocks,
        outline: current.outline.map((marker) =>
          marker.scriptBlockId && !retainedBlockIds.has(marker.scriptBlockId)
            ? { ...marker, scriptBlockId: undefined }
            : marker,
        ),
      };
    });
    setNotes((current) =>
      current.filter((note) =>
        document.blocks.some((block) => block.type === "image" && block.id === note.blockId),
      ),
    );
  };

  const handleScriptCut = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!allScriptTextSelected.current) return;
    event.preventDefault();
    writeScriptClipboard(event);
    deleteSelectedScriptElements();
  };

  const getContextTextarea = (blockId: string) =>
    Array.from(
      window.document.querySelectorAll<HTMLTextAreaElement>(
        ".editor-scroll textarea[data-block-id]",
      ),
    ).find((textarea) => textarea.dataset.blockId === blockId);

  const restoreContextTextFocus = (
    context = scriptContextMenu,
    selectionStart?: number,
  ) => {
    if (!context) return;
    window.requestAnimationFrame(() => {
      if (context.allScriptSelected) {
        const firstTextarea = window.document.querySelector<HTMLTextAreaElement>(
          ".editor-scroll textarea[data-block-id]",
        );
        if (!firstTextarea) return;
        firstTextarea.focus();
        firstTextarea.setSelectionRange(0, firstTextarea.value.length);
        allScriptTextSelected.current = true;
        setScriptTextSelected(true);
        return;
      }
      const textarea = getContextTextarea(context.blockId);
      if (!textarea) return;
      textarea.focus();
      const start = selectionStart ?? context.selectionStart;
      const end = selectionStart ?? context.selectionEnd;
      textarea.setSelectionRange(start, end, context.selectionDirection);
    });
  };

  const writeContextTextToClipboard = async (text: string) => {
    let clipboardError: unknown;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (error) {
        clipboardError = error;
      }
    }

    const temporaryTextarea = window.document.createElement("textarea");
    temporaryTextarea.value = text;
    temporaryTextarea.style.position = "fixed";
    temporaryTextarea.style.opacity = "0";
    window.document.body.append(temporaryTextarea);
    let copied = false;
    try {
      temporaryTextarea.select();
      copied = window.document.execCommand("copy");
    } finally {
      temporaryTextarea.remove();
    }
    if (!copied) {
      throw clipboardError instanceof Error
        ? clipboardError
        : new Error("The system clipboard is not available.");
    }
  };

  const handleContextCutOrCopy = async (cut: boolean) => {
    const context = scriptContextMenu;
    if (!context) return;
    const block = document.blocks.find((candidate) => candidate.id === context.blockId);
    if (!block) return;
    if (context.allScriptSelected) {
      const firstTextarea = window.document.querySelector<HTMLTextAreaElement>(
        ".editor-scroll textarea[data-block-id]",
      );
      if (!firstTextarea) return;
      firstTextarea.focus();
      firstTextarea.setSelectionRange(0, firstTextarea.value.length);
      allScriptTextSelected.current = true;
      setScriptTextSelected(true);
      if (!window.document.execCommand(cut ? "cut" : "copy")) {
        setLoadError(`Could not ${cut ? "cut" : "copy"} the selected screenplay.`);
        return;
      }
      setScriptContextMenu(undefined);
      return;
    }
    if (block.type === "image") {
      if (cut) await copyImage(block, true);
      else await copyImage(block);
      setScriptContextMenu(undefined);
      return;
    }

    const selectedText = block.text.slice(context.selectionStart, context.selectionEnd);
    if (!selectedText) return;
    try {
      await writeContextTextToClipboard(selectedText);
      if (cut) {
        updateBlock(block.id, {
          text:
            block.text.slice(0, context.selectionStart) +
            block.text.slice(context.selectionEnd),
        });
        restoreContextTextFocus(context, context.selectionStart);
      } else {
        restoreContextTextFocus(context);
      }
      setLoadError(undefined);
      setScriptContextMenu(undefined);
    } catch (error) {
      console.error(`Could not ${cut ? "cut" : "copy"} screenplay text.`, error);
      setLoadError(
        error instanceof Error
          ? `Could not ${cut ? "cut" : "copy"} screenplay text: ${error.message}`
          : `Could not ${cut ? "cut" : "copy"} screenplay text.`,
      );
    }
  };

  const readContextClipboard = async () => {
    const clipboardData = new DataTransfer();
    let readError: unknown;
    if (navigator.clipboard?.read) {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          for (const type of item.types) {
            const normalizedType = type.startsWith("web ") ? type.slice(4) : type;
            if (
              normalizedType !== "text/plain" &&
              normalizedType !== INKSCRIBE_CLIPBOARD_TYPE &&
              normalizedType !== LEGACY_CLIPBOARD_TYPE
            ) {
              continue;
            }
            clipboardData.setData(normalizedType, await (await item.getType(type)).text());
          }
        }
      } catch (error) {
        readError = error;
      }
    }
    if (
      !clipboardData.getData("text/plain") &&
      !clipboardData.getData(INKSCRIBE_CLIPBOARD_TYPE) &&
      !clipboardData.getData(LEGACY_CLIPBOARD_TYPE) &&
      navigator.clipboard?.readText
    ) {
      try {
        const text = await navigator.clipboard.readText();
        if (text) clipboardData.setData("text/plain", text);
      } catch (error) {
        readError = error;
      }
    }
    if (
      !clipboardData.getData("text/plain") &&
      !clipboardData.getData(INKSCRIBE_CLIPBOARD_TYPE) &&
      !clipboardData.getData(LEGACY_CLIPBOARD_TYPE)
    ) {
      throw readError instanceof Error
        ? readError
        : new Error("The clipboard does not contain screenplay text.");
    }
    return clipboardData;
  };

  const handleContextPaste = async () => {
    const context = scriptContextMenu;
    if (!context) return;
    const block = document.blocks.find((candidate) => candidate.id === context.blockId);
    if (block?.type === "image") {
      if (imageClipboard.current) {
        pasteImage(block.id);
        setScriptContextMenu(undefined);
      }
      return;
    }
    const textarea = context.allScriptSelected
      ? window.document.querySelector<HTMLTextAreaElement>(
          ".editor-scroll textarea[data-block-id]",
        )
      : getContextTextarea(context.blockId);
    if (!textarea) return;
    try {
      const clipboardData = await readContextClipboard();
      textarea.focus();
      if (context.allScriptSelected) {
        textarea.setSelectionRange(0, textarea.value.length);
        allScriptTextSelected.current = true;
        setScriptTextSelected(true);
      } else {
        textarea.setSelectionRange(
          context.selectionStart,
          context.selectionEnd,
          context.selectionDirection,
        );
      }
      setLoadError(undefined);
      textarea.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData,
        }),
      );
      setScriptContextMenu(undefined);
    } catch (error) {
      console.error("Could not paste into the screenplay.", error);
      setLoadError(
        error instanceof Error
          ? `Could not paste into the screenplay: ${error.message}`
          : "Could not paste into the screenplay.",
      );
    }
  };

  const selectContextText = () => {
    const context = scriptContextMenu;
    if (!context) return;
    clearScriptTextSelection();
    const textarea = getContextTextarea(context.blockId);
    if (!textarea) return;
    textarea.focus();
    textarea.setSelectionRange(0, textarea.value.length);
    setScriptContextMenu(undefined);
  };

  const handleAppContextCutOrCopy = async (cut: boolean) => {
    const context = appContextMenu;
    if (!context) return;
    const selectedText = context.target
      ? context.target.value.slice(context.selectionStart, context.selectionEnd)
      : context.selectedText;
    if (!selectedText) return;
    try {
      await writeContextTextToClipboard(selectedText);
      if (cut && context.target && !context.target.readOnly && !context.target.disabled) {
        context.target.focus();
        context.target.setRangeText(
          "",
          context.selectionStart,
          context.selectionEnd,
          "start",
        );
        context.target.dispatchEvent(new Event("input", { bubbles: true }));
      } else if (context.target?.isConnected) {
        context.target.focus();
        context.target.setSelectionRange(
          context.selectionStart,
          context.selectionEnd,
          context.target.selectionDirection ?? "none",
        );
      }
      setLoadError(undefined);
      setAppContextMenu(undefined);
    } catch (error) {
      console.error(`Could not ${cut ? "cut" : "copy"} app text.`, error);
      setLoadError(
        error instanceof Error
          ? `Could not ${cut ? "cut" : "copy"} text: ${error.message}`
          : `Could not ${cut ? "cut" : "copy"} text.`,
      );
    }
  };

  const handleAppContextPaste = async () => {
    const context = appContextMenu;
    const target = context?.target;
    if (!context || !target || target.readOnly || target.disabled) return;
    try {
      const clipboardData = await readContextClipboard();
      const pastedText = clipboardData.getData("text/plain");
      if (!pastedText) throw new Error("The clipboard does not contain plain text.");
      if (!target.isConnected) throw new Error("The text field is no longer available.");
      const start = Math.min(context.selectionStart, target.value.length);
      const end = Math.min(context.selectionEnd, target.value.length);
      target.focus();
      target.setRangeText(pastedText, start, end, "end");
      setLoadError(undefined);
      target.dispatchEvent(new Event("input", { bubbles: true }));
      setAppContextMenu(undefined);
    } catch (error) {
      console.error("Could not paste into this field.", error);
      setLoadError(
        error instanceof Error
          ? `Could not paste into this field: ${error.message}`
          : "Could not paste into this field.",
      );
    }
  };

  const selectAllContextInput = () => {
    const target = appContextMenu?.target;
    if (!target) return;
    target.focus();
    target.setSelectionRange(0, target.value.length);
    setAppContextMenu(undefined);
  };

  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable || Boolean(target.closest("input, textarea, select")));
    const isTimelineMarkerTarget = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest(".outline-marker, .script-scene-marker"));
    const preventDocumentSelectAll = (event: globalThis.KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "a" ||
        isEditableTarget(event.target)
      ) {
        return;
      }

      if (
        timelineSelectionActive.current &&
        selectedMarkerId &&
        isTimelineMarkerTarget(event.target)
      ) {
        return;
      }
      event.preventDefault();
    };
    const handleSelectAllShortcut = (event: globalThis.KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const hasCommandModifier = event.ctrlKey || event.metaKey;
      if (hasCommandModifier && !event.altKey && event.shiftKey && key === "a") {
        event.preventDefault();
        selectAllScriptText();
      } else if (
        hasCommandModifier &&
        !event.altKey &&
        !event.shiftKey &&
        key === "a" &&
        timelineSelectionActive.current &&
        selectedMarkerId &&
        isTimelineMarkerTarget(event.target)
      ) {
        event.preventDefault();
        setAllTimelineMarkersSelected(true);
      } else if (
        allScriptTextSelected.current &&
        (key === "backspace" || key === "delete") &&
        workspaceMode === "script" &&
        event.target instanceof HTMLTextAreaElement &&
        event.target.matches("textarea[data-block-id]")
      ) {
        event.preventDefault();
        deleteSelectedScriptElements();
      } else if (
        allScriptTextSelected.current &&
        !["control", "meta", "shift", "alt"].includes(key) &&
        !(hasCommandModifier && (key === "c" || key === "x" || key === "v"))
      ) {
        clearScriptTextSelection();
      }
    };
    const handlePointerDown = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-preserve-script-selection]")) return;
      if (event.target instanceof Element && event.target.closest("[data-select-all]")) return;
      clearScriptTextSelection();
    };

    window.addEventListener("keydown", preventDocumentSelectAll, true);
    window.addEventListener("keydown", handleSelectAllShortcut);
    window.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", preventDocumentSelectAll, true);
      window.removeEventListener("keydown", handleSelectAllShortcut);
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [workspaceMode, selectedMarkerId]);

  useEffect(() => {
    const handleUndoShortcut = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) redoEdit();
        else undoEdit();
      } else if (key === "y") {
        event.preventDefault();
        redoEdit();
      }
    };
    window.addEventListener("keydown", handleUndoShortcut);
    return () => window.removeEventListener("keydown", handleUndoShortcut);
  }, [selectedMarkerId]);

  const focusAdjacentScriptBlock = (
    blockId: string,
    direction: -1 | 1,
    caretPosition: "start" | "end" | "column",
  ) => {
    const blockIndex = document.blocks.findIndex((candidate) => candidate.id === blockId);
    const adjacentBlock = document.blocks[blockIndex + direction];
    if (!adjacentBlock) return;

    const blockElement = window.document.getElementById(adjacentBlock.id);
    const target = blockElement?.querySelector<HTMLElement>(
      "textarea[data-block-id], .script-image-content",
    );
    if (!target) return;

    target.focus();
    if (target instanceof HTMLTextAreaElement) {
      const lineStart =
        direction < 0
          ? target.value.lastIndexOf("\n") + 1
          : 0;
      const lineEnd = target.value.indexOf("\n", lineStart);
      const lineLength = (lineEnd === -1 ? target.value.length : lineEnd) - lineStart;
      const position =
        caretPosition === "column" && verticalCaretColumn.current !== undefined
          ? lineStart + Math.min(verticalCaretColumn.current, lineLength)
          : caretPosition === "start"
            ? 0
            : caretPosition === "end"
              ? target.value.length
              : direction < 0
                ? target.value.length
                : 0;
      target.setSelectionRange(position, position);
    }
  };

  const handleBlockKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>, block: ScreenplayBlock) => {
    if (block.type === "image") return;
    const isVerticalNavigation =
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      (event.key === "ArrowUp" || event.key === "ArrowDown");
    if (isVerticalNavigation) {
      event.preventDefault();
      const direction: -1 | 1 = event.key === "ArrowUp" ? -1 : 1;
      if (verticalCaretColumn.current === undefined) {
        const caret = event.currentTarget.selectionStart;
        verticalCaretColumn.current =
          caret - (event.currentTarget.value.lastIndexOf("\n", caret - 1) + 1);
      }
      focusAdjacentScriptBlock(block.id, direction, "column");
      return;
    }
    verticalCaretColumn.current = undefined;
    if (
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      event.currentTarget.selectionStart === event.currentTarget.selectionEnd
    ) {
      const { selectionStart, value } = event.currentTarget;
      const direction: -1 | 1 = event.key === "ArrowLeft" ? -1 : 1;
      const atBoundary =
        direction < 0 ? selectionStart === 0 : direction > 0 ? selectionStart === value.length : false;
      if (atBoundary) {
        event.preventDefault();
        focusAdjacentScriptBlock(block.id, direction, direction < 0 ? "end" : "start");
        return;
      }
    }
    if (
      event.key === "Backspace" &&
      !allScriptTextSelected.current &&
      block.text.trim() === ""
    ) {
      event.preventDefault();
      removeBlock(block.id);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const currentIndex = ELEMENT_TYPES.indexOf(block.type);
      const direction = event.shiftKey ? -1 : 1;
      const nextIndex = (currentIndex + direction + ELEMENT_TYPES.length) % ELEMENT_TYPES.length;
      updateBlock(block.id, { type: ELEMENT_TYPES[nextIndex] });
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      const blockIndex = document.blocks.findIndex((candidate) => candidate.id === block.id);
      const previousBlock = document.blocks[blockIndex - 1];
      const nextType: Record<ElementType, ElementType> = {
        "scene-heading": "action",
        action: "action",
        character: "dialogue",
        dialogue: "character",
        parenthetical: "dialogue",
        transition: "scene-heading",
        shot: "action",
      };
      const automaticType =
        block.type === "action" &&
        !block.text.trim() &&
        previousBlock?.type === "action"
          ? "character"
          : nextType[block.type];
      insertBlockAfter(block.id, automaticType);
    }
  };

  const acceptAutocompleteSuggestion = (block: ScreenplayBlock, suggestion: string) => {
    updateBlock(block.id, { text: suggestion });
    setAutocompleteActiveIndex(0);
    window.requestAnimationFrame(() => {
      const textarea = window.document.querySelector<HTMLTextAreaElement>(
        `[data-block-id="${block.id}"]`,
      );
      textarea?.focus();
      textarea?.setSelectionRange(suggestion.length, suggestion.length);
    });
  };

  const handleAutocompleteKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
    block: ScreenplayBlock,
    suggestions: string[],
  ): boolean => {
    if (autocompleteBlockId !== block.id || suggestions.length === 0) {
      if (event.key === "Escape" && autocompleteBlockId === block.id) {
        setAutocompleteBlockId(undefined);
        return true;
      }
      return false;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setAutocompleteActiveIndex((index) =>
        (index + direction + suggestions.length) % suggestions.length,
      );
      return true;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      acceptAutocompleteSuggestion(block, suggestions[autocompleteActiveIndex] ?? suggestions[0]);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setAutocompleteBlockId(undefined);
      return true;
    }
    return false;
  };

  const selectedMarker = document.outline.find((marker) => marker.id === selectedMarkerId);
  const activeScriptFontSize =
    document.blocks.find((block) => block.id === selectedScriptBlockId)?.fontSize ?? scriptFontSize;
  const scenes = document.blocks.filter((block) => block.type === "scene-heading");
  const pageCount = getPageCount(document.outline, document.blocks);
  const scriptPageCount = estimateScriptPages(document.blocks);
  const scriptPagePositions = estimateBlockPagePositions(document.blocks);
  const actMarkers = document.outline.filter((marker) => marker.level === "act");
  const scriptPagesByBlock = new Map(
    scriptPagePositions.map((position) => [position.blockId, position.page]),
  );
  const scriptPages = Array.from({ length: scriptPageCount }, (_, index) => ({
    page: index + 1,
    actTitle: actMarkers.find(
      (marker) => index + 1 >= marker.startPage && index + 1 < marker.startPage + marker.pageLength,
    )?.title,
    blocks: document.blocks.filter((block) => scriptPagesByBlock.get(block.id) === index + 1),
  }));
  const blockIndices = new Map(document.blocks.map((block, index) => [block.id, index]));
  const scriptSceneCountsByPage = document.blocks
    .filter((block) => block.type === "scene-heading")
    .reduce<Record<number, number>>((counts, block) => {
      const page = scriptPagesByBlock.get(block.id) ?? 1;
      counts[page] = (counts[page] ?? 0) + 1;
      return counts;
    }, {});
  const scriptSceneIndicesByPage: Record<number, number> = {};
  const scriptScenes = document.blocks
    .filter((block) => block.type === "scene-heading")
    .map((block) => {
      const page = scriptPagesByBlock.get(block.id) ?? 1;
      const indexOnPage = scriptSceneIndicesByPage[page] ?? 0;
      scriptSceneIndicesByPage[page] = indexOnPage + 1;
      return { block, page, indexOnPage, summary: sceneSummary(document.blocks, block.id) };
    });
  const sceneGroups = scenes.map((scene, index) => {
    const start = document.blocks.findIndex((block) => block.id === scene.id);
    const nextScene = document.blocks.findIndex(
      (block, blockIndex) => blockIndex > start && block.type === "scene-heading",
    );
    const end = nextScene === -1 ? document.blocks.length : nextScene;
    return {
      block: scene,
      blocks: document.blocks.slice(start, end),
      summary: sceneSummary(document.blocks, scene.id),
      page: scriptPagesByBlock.get(scene.id) ?? 1,
      index,
    };
  });
  const sceneBlockIds = new Set(
    document.blocks
      .filter((block) => block.type === "scene-heading")
      .map((block) => block.id),
  );
  const outlineScenes = document.outline.filter((marker) => marker.level === "scene");
  const unsentScenes = outlineScenes.filter(
    (marker) => !marker.scriptBlockId || !sceneBlockIds.has(marker.scriptBlockId),
  ).length;
  const canSendOutlineToScript =
    unsentScenes > 0 ||
    (() => {
      const appliedOutline = applyOutlineToScript(document);
      return appliedOutline.blocks.length !== document.blocks.length ||
        appliedOutline.blocks.some((block, index) => {
          const currentBlock = document.blocks[index];
          return !currentBlock ||
            block.id !== currentBlock.id ||
            block.type !== currentBlock.type ||
            block.text !== currentBlock.text;
        });
    })();
  const characterStats = document.blocks
    .filter((block) => block.type === "character")
    .reduce<Record<string, number>>((result, block) => {
      const character = block.text.trim().toUpperCase();
      if (character) result[character] = (result[character] ?? 0) + 1;
      return result;
    }, {});
  const wordsWritten = document.blocks
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join(" ")
    .split(/\s+/).filter(Boolean).length;
  const outlineGridTemplateRows = `21px ${OUTLINE_ROWS.map((row) =>
    collapsedOutlineLevels.includes(row.level) ? "20px" : "minmax(35px, 1fr)",
  ).join(" ")} 26px`;
  const templateCategories = [
    { id: "Recent Templates", label: "Recent", image: "/templates/image-004.png" },
    { id: "My Templates", label: "My Templates", image: "/templates/image-001.png" },
    { id: "Imported Templates", label: "Imported", image: "/templates/image-003.png" },
    { id: "Structure", label: "Structure", image: "/templates/image-002.png" },
    { id: "Scripts", label: "Scripts", image: "/templates/image-003.png" },
    { id: "TV", label: "TV", image: "/templates/image-008.png" },
    { id: "Graphic Novel", label: "Graphic Novel", image: "/templates/image-005.png" },
    { id: "Text", label: "Text", image: "/templates/image-006.png" },
  ] as const;
  const allTemplates = [...BUILT_IN_TEMPLATES, ...customTemplates, ...importedTemplates];
  const visibleTemplates =
    templateCategory === "Recent Templates"
      ? recentTemplateIds
          .map((id) => allTemplates.find((template) => template.id === id))
          .filter((template): template is BuiltInTemplate => Boolean(template))
      : templateCategory === "My Templates"
        ? customTemplates
        : templateCategory === "Imported Templates"
          ? importedTemplates
          : allTemplates.filter((template) => template.category === templateCategory);
  const selectedTemplate = allTemplates.find((template) => template.id === selectedTemplateId);
  useEffect(() => {
    if (
      (templateCategory === "Imported Templates" || templateCategory === "My Templates") &&
      ![...customTemplates, ...importedTemplates].some((template) => template.id === selectedTemplateId)
    ) {
      const firstTemplate = templateCategory === "Imported Templates"
        ? importedTemplates[0]
        : customTemplates[0] ?? importedTemplates[0];
      if (firstTemplate) setSelectedTemplateId(firstTemplate.id);
    }
  }, [templateCategory, customTemplates, importedTemplates, selectedTemplateId]);

  const selectTemplateCategory = (category: (typeof templateCategories)[number]["id"]) => {
    setTemplateCategory(category);
    setDeletePresetId(undefined);
    setPresetDeleteError("");
    if (category === "My Templates") {
      setSelectedTemplateId(customTemplates[0]?.id ?? importedTemplates[0]?.id ?? "");
      return;
    }
    if (category === "Imported Templates") {
      setSelectedTemplateId(importedTemplates[0]?.id ?? "");
      return;
    }
    const firstTemplate = category === "Recent Templates"
      ? allTemplates.find((template) => template.id === recentTemplateIds[0])
      : allTemplates.find((template) => template.category === category);
    setSelectedTemplateId(firstTemplate?.id ?? "");
  };
  const handleStartupFileDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!isTauri()) setStartupDropActive(true);
  };
  const handleStartupFileDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setStartupDropActive(false);
  };
  const handleStartupFileDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setStartupDropActive(false);
    if (isTauri()) return;
    const file = Array.from(event.dataTransfer.files).find((candidate) =>
      ["json", "fdx", "fountain", "txt"].includes(extensionOf(candidate.name)),
    );
    if (!file) {
      setLoadError("Drop an Inkscribe JSON, FDX, Fountain, or text screenplay file.");
      return;
    }
    requestProjectTransition(async () => {
      try {
        await openLocalContents(file.name, await file.text());
      } catch (error) {
        console.error("Could not read the dropped screenplay.", error);
        setLoadError(error instanceof Error ? `Could not read dropped file: ${error.message}` : "Could not read the dropped screenplay.");
      }
    });
  };

  const focusNavigatorBlock = (blockId: string) => {
    const position = scriptPagePositions.find((item) => item.blockId === blockId);
    if (position) setCurrentPage(position.page);
    setWorkspaceMode("script");
    setActiveSceneId(blockId);
    setFocusBlockId(blockId);
    if (isTauri()) {
      void getCurrentWindow().setFocus().catch((error: unknown) => {
        console.error("Could not focus the screenplay window from Smart Navigator.", error);
      });
    } else {
      window.focus();
    }
  };

  const navigateSceneByDirection = (direction: -1 | 1) => {
    if (scenes.length === 0) return;
    const currentBlockId = focusedScriptBlockId.current ?? selectedScriptBlockId ?? activeSceneId;
    const currentBlockIndex = document.blocks.findIndex((block) => block.id === currentBlockId);
    const currentSceneIndex = scenes.reduce((lastIndex, scene, index) => {
      const sceneIndex = document.blocks.findIndex((block) => block.id === scene.id);
      return sceneIndex <= currentBlockIndex ? index : lastIndex;
    }, -1);
    const targetIndex = currentSceneIndex < 0
      ? direction > 0 ? 0 : scenes.length - 1
      : currentSceneIndex + direction;
    const target = scenes[targetIndex];
    if (target) focusNavigatorBlock(target.id);
  };

  const navigateDialogueByDirection = (direction: -1 | 1) => {
    const cues = document.blocks.filter((block) => block.type === "character");
    if (cues.length === 0) return;
    const currentBlockId = focusedScriptBlockId.current ?? selectedScriptBlockId ?? activeSceneId;
    const currentBlockIndex = document.blocks.findIndex((block) => block.id === currentBlockId);
    const target = currentBlockIndex < 0
      ? direction > 0 ? cues[0] : cues[cues.length - 1]
      : direction > 0
        ? cues.find((block) => document.blocks.findIndex((item) => item.id === block.id) > currentBlockIndex)
        : [...cues].reverse().find((block) => document.blocks.findIndex((item) => item.id === block.id) < currentBlockIndex);
    if (target) focusNavigatorBlock(target.id);
  };

  const navigateCharacterByDirection = (character: string, direction: -1 | 1) => {
    const normalizedCharacter = character.trim().toLocaleUpperCase();
    if (!normalizedCharacter) return;
    const currentBlockId = focusedScriptBlockId.current ?? selectedScriptBlockId ?? activeSceneId;
    const currentBlockIndex = document.blocks.findIndex((block) => block.id === currentBlockId);
    const matches = document.blocks.filter(
      (block) => block.type === "character" && block.text.trim().toLocaleUpperCase() === normalizedCharacter,
    );
    const target = currentBlockIndex < 0
      ? direction > 0 ? matches[0] : matches[matches.length - 1]
      : direction > 0
        ? matches.find((block) => document.blocks.findIndex((item) => item.id === block.id) > currentBlockIndex)
        : [...matches].reverse().find((block) => document.blocks.findIndex((item) => item.id === block.id) < currentBlockIndex);
    if (target) focusNavigatorBlock(target.id);
  };

  const handleSmartNavigatorAction = (action: SmartNavigatorAction) => {
    switch (action.type) {
      case "navigate-scene":
        navigateSceneByDirection(action.direction);
        break;
      case "navigate-dialogue":
        navigateDialogueByDirection(action.direction);
        break;
      case "navigate-character":
        navigateCharacterByDirection(action.character, action.direction);
        break;
      case "set-outline-group":
        setCollapsedOutlineLevels((current) =>
          action.collapsed
            ? current.includes(action.level) ? current : [...current, action.level]
            : current.filter((level) => level !== action.level),
        );
        break;
      case "set-all-outline-groups":
        setCollapsedOutlineLevels(action.collapsed ? ["act", "sequence", "scene"] : []);
        break;
      case "toggle-focus-mode":
        setFocusMode((enabled) => !enabled);
        break;
      case "toggle-navigator":
        setNavigatorVisible((visible) => !visible);
        break;
      case "toggle-smart-navigator":
        void openSmartNavigator();
        break;
    }
  };

  const smartNavigatorActionRef = useRef(handleSmartNavigatorAction);
  smartNavigatorActionRef.current = handleSmartNavigatorAction;
  useEffect(() => {
    const handleWorkspaceShortcut = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        !event.altKey ||
        !event.shiftKey ||
        event.ctrlKey ||
        event.metaKey
      ) return;
      const key = event.key.toLowerCase();
      const action: SmartNavigatorAction | undefined =
        key === "f" ? { type: "toggle-focus-mode" }
          : key === "n" ? { type: "toggle-navigator" }
            : key === "s" ? { type: "toggle-smart-navigator" }
              : undefined;
      if (!action) return;
      event.preventDefault();
      smartNavigatorActionRef.current(action);
    };
    window.addEventListener("keydown", handleWorkspaceShortcut);
    return () => window.removeEventListener("keydown", handleWorkspaceShortcut);
  }, []);

  const smartNavigatorState: SmartNavigatorState = {
    characters: Object.entries(characterStats)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, count]) => ({ name, count })),
    wordCount: wordsWritten,
    currentPage,
    totalPages: scriptPageCount,
    pagesRemaining: Math.max(0, scriptPageCount - currentPage),
    sceneCount: scenes.length,
    dialogueCueCount: document.blocks.filter((block) => block.type === "character").length,
    collapsedOutlineLevels,
    focusMode,
    nightMode,
  };
  const smartNavigatorStateRef = useRef(smartNavigatorState);
  smartNavigatorStateRef.current = smartNavigatorState;
  const publishSmartNavigatorStateRef = useRef<() => void>(() => {});
  publishSmartNavigatorStateRef.current = () => {
    if (isTauri()) {
      void emit("smart-navigator:state", smartNavigatorStateRef.current).catch((error: unknown) => {
        console.error("Could not update Smart Navigator state.", error);
      });
      return;
    }
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("inkscribe-smart-navigator");
    channel.postMessage({ type: "state", state: smartNavigatorStateRef.current } satisfies SmartNavigatorMessage);
    channel.close();
  };

  useEffect(() => {
    let active = true;
    let unlistenAction: (() => void) | undefined;
    let unlistenRequest: (() => void) | undefined;
    if (isTauri()) {
      void Promise.all([
        listen<SmartNavigatorAction>("smart-navigator:action", (event) => {
          smartNavigatorActionRef.current(event.payload);
        }),
        listen("smart-navigator:request-state", () => {
          publishSmartNavigatorStateRef.current();
        }),
      ])
        .then(([stopAction, stopRequest]) => {
          if (!active) {
            stopAction();
            stopRequest();
            return;
          }
          unlistenAction = stopAction;
          unlistenRequest = stopRequest;
          publishSmartNavigatorStateRef.current();
        })
        .catch((error: unknown) => {
          console.error("Could not connect the Smart Navigator event bridge.", error);
          setLoadError(error instanceof Error ? `Could not connect Smart Navigator: ${error.message}` : "Could not connect Smart Navigator.");
        });
      return () => {
        active = false;
        unlistenAction?.();
        unlistenRequest?.();
      };
    }

    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("inkscribe-smart-navigator");
    channel.onmessage = (event: MessageEvent<SmartNavigatorMessage>) => {
      if (event.data.type === "request-state") {
        publishSmartNavigatorStateRef.current();
      } else if (event.data.type === "action") {
        smartNavigatorActionRef.current(event.data.action);
      }
    };
    publishSmartNavigatorStateRef.current();
    return () => {
      active = false;
      channel.close();
    };
  }, []);

  useEffect(() => {
    publishSmartNavigatorStateRef.current();
  }, [
    collapsedOutlineLevels,
    currentPage,
    document.blocks,
    focusMode,
    scriptPageCount,
    wordsWritten,
    nightMode,
  ]);

  return (
    <div
      className={`app-shell${nightMode ? " night-mode" : ""}${focusMode ? " focus-mode" : ""}${activeResize ? ` resizing-${activeResize}` : ""}`}
      onBlurCapture={finishEditGroup}
      onFocusCapture={(event) => {
        if (
          event.target instanceof HTMLElement &&
          event.target.matches("input:not([type='file']), textarea, select")
        ) {
          beginEditGroup();
        }
      }}
      onKeyDown={handleEditorKeyDown}
      onContextMenu={openAppContextMenu}
      onPaste={handleScriptPaste}
    >
      {(startupHomeOpen || templateDialogOpen) && (
        <div
          className={`startup-home-screen${nightMode ? " night-mode" : ""}${startupHomeOpen ? "" : " template-only"}${startupDropActive ? " file-drop-active" : ""}`}
          id="startup-home-screen"
          onDragOver={handleStartupFileDragOver}
          onDragLeave={handleStartupFileDragLeave}
          onDrop={handleStartupFileDrop}
        >
          {startupHomeOpen && startupDropActive && (
            <div className="startup-drop-indicator" aria-live="polite">
              <span aria-hidden="true" className="startup-icon">
                <svg viewBox="0 0 20 20"><path d="M10 2.5v10m-4-4 4 4 4-4M3.5 14.5v2h13v-2" /></svg>
              </span>
              <strong>Drop a screenplay to open it</strong>
              <small>Inkscribe project, FDX, Fountain, or text file</small>
            </div>
          )}
          {startupHomeOpen && (
            <>
          <header className="startup-home-header" onMouseDown={(event) => void startWindowDrag(event)}>
            <div className="startup-home-brand">
              {startupReturnAvailable && (
                <button
                  aria-label="Return to script"
                  className="startup-return-button"
                  onClick={() => {
                    setStartupReturnAvailable(false);
                    setStartupHomeOpen(false);
                  }}
                  title="Return to script"
                  type="button"
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M16.5 10H3.5m0 0 5-5m-5 5 5 5" /></svg>
                </button>
              )}
              <span className="brand-mark" aria-hidden="true">
                <img src="/inkscribe.svg" alt="" />
              </span>
              <strong>INKSCRIBE</strong>
              <button
                aria-label={nightMode ? "Switch to light mode" : "Switch to dark mode"}
                className="startup-theme-toggle"
                onClick={() => setNightMode((enabled) => !enabled)}
                title={nightMode ? "Switch to light mode" : "Switch to dark mode"}
                type="button"
              >
                <ThemeModeIcon mode={nightMode ? "light" : "dark"} />
              </button>
              <a
                aria-label="Open Inkscribe on GitHub"
                className="startup-github-link"
                href={GITHUB_URL}
                onClick={(event) => void openGitHub(event)}
                rel="noopener noreferrer"
                target="_blank"
                title="Open Inkscribe on GitHub"
              >
                GitHub
                <GitHubMark />
              </a>
              <button
                aria-label="Open settings"
                className="startup-settings-button startup-header-settings-button"
                onClick={openSettings}
                title="Settings"
                type="button"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <path d="M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.28 7.28 0 0 0-1.63-.95l-.36-2.54a.49.49 0 0 0-.49-.41h-3.74a.49.49 0 0 0-.49.41L9.28 4.95a7.28 7.28 0 0 0-1.63.95l-2.39-.96a.5.5 0 0 0-.61.22L2.73 8.48a.5.5 0 0 0 .12.64L4.88 10.7a6.7 6.7 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .61.22l2.39-.96c.5.39 1.04.7 1.63.95l.36 2.54a.49.49 0 0 0 .49.41h3.74a.49.49 0 0 0 .49-.41l.36-2.54a7.28 7.28 0 0 0 1.63-.95l2.39.96a.5.5 0 0 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" />
                </svg>
                <span>Settings</span>
              </button>
            </div>
            <div className="startup-header-actions">
              {isTauri() && (
                <div className="window-controls startup-window-controls" aria-label="Window controls">
                  <button
                    aria-label="Minimize window"
                    className="titlebar-button"
                    onClick={() => void controlWindow("minimize")}
                    title="Minimize"
                    type="button"
                  >
                    <svg aria-hidden="true" viewBox="0 0 10 10"><path d="M1 7.5h8" /></svg>
                  </button>
                  <button
                    aria-label={IS_MACOS
                      ? windowFullscreen ? "Exit full screen" : "Enter full screen"
                      : windowMaximized ? "Restore window" : "Maximize window"}
                    className={`titlebar-button${IS_MACOS ? " mac-fullscreen-control" : ""}`}
                    onClick={() => void controlWindow("toggle maximize")}
                    title={IS_MACOS
                      ? windowFullscreen ? "Exit Full Screen (Control-Command-F)" : "Enter Full Screen (Control-Command-F)"
                      : windowMaximized ? "Restore" : "Maximize"}
                    type="button"
                  >
                    {IS_MACOS ? (
                      <svg aria-hidden="true" viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" /></svg>
                    ) : windowMaximized ? (
                      <svg aria-hidden="true" viewBox="0 0 10 10">
                        <path d="M3.5 2.5h5v5" />
                        <path d="M6.5 4.5v5h-5v-5z" />
                      </svg>
                    ) : (
                      <svg aria-hidden="true" viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" /></svg>
                    )}
                  </button>
                  <button
                    aria-label="Close window"
                    className="titlebar-button close"
                    onClick={() => void controlWindow("close")}
                    title="Close"
                    type="button"
                  >
                    <svg aria-hidden="true" viewBox="0 0 10 10"><path d="m2 2 6 6M8 2 2 8" /></svg>
                  </button>
                </div>
              )}
            </div>
          </header>
          <main className="startup-home-main">
            <section className="startup-welcome">
              <p className="startup-eyebrow">YOUR STORY STARTS HERE</p>
              <h1>Welcome to Inkscribe</h1>
              <p className="startup-welcome-copy">
                Write a new script, open a project, or pick up where you left off.
              </p>
              <div className="startup-home-actions">
                <button
                  className="startup-primary-action"
                  onClick={openTemplatePicker}
                  type="button"
                >
                  <span aria-hidden="true" className="startup-icon">
                    <svg viewBox="0 0 20 20"><path d="M10 3v14M3 10h14" /></svg>
                  </span>
                  <span><strong>New document</strong><small>Start with a template or blank script</small></span>
                </button>
                <button
                  className="startup-secondary-action"
                  onClick={() => void openFromDisk()}
                  type="button"
                >
                  <span aria-hidden="true" className="startup-icon">
                    <svg viewBox="0 0 20 20"><path d="M4 16.5h12M5.5 13.5v-9h6l3 3v6M11.5 4.5v3h3" /><path d="M8 11h7m-3-3 3 3-3 3" /></svg>
                  </span>
                  <span><strong>Open document</strong><small>Browse for a screenplay on your device</small></span>
                </button>
              </div>
              <p className="startup-drop-hint">
                You can also drag a saved screenplay file here to open it.
              </p>
            </section>
            <section aria-labelledby="startup-recent-title" className="startup-recent-section">
              <div className="startup-recent-heading">
                <div>
                  <p className="startup-eyebrow">PICK UP WHERE YOU LEFT OFF</p>
                  <h2 id="startup-recent-title">Recent projects</h2>
                </div>
                {recentProjects.length > 0 && (
                  <span className="startup-recent-count">{recentProjects.length} saved</span>
                )}
              </div>
              {recentProjects.length ? (
                <div className="startup-recent-list">
                  {recentProjects.map((project) => (
                    <div className="startup-recent-entry" key={project.path}>
                      <button
                        className="startup-recent-item"
                        onClick={() => openRecentProject(project.path)}
                        title={project.path}
                        type="button"
                      >
                        <span className="startup-project-icon" aria-hidden="true">
                          <svg viewBox="0 0 20 20"><path d="M4.5 2.5h7l4 4v11h-11zM11.5 2.5v4h4M7 10h6M7 13h6" /></svg>
                        </span>
                        <span className="startup-project-copy">
                          <strong>{project.name}</strong>
                          <small>{project.path}</small>
                        </span>
                        <span className="startup-project-open" aria-hidden="true">
                          <svg viewBox="0 0 20 20"><path d="M4 10h11m-4-4 4 4-4 4" /></svg>
                        </span>
                      </button>
                      <button
                        aria-label={`Remove ${project.name} from recent projects`}
                        className="startup-project-remove"
                        onClick={() => removeRecentProject(project.path)}
                        title="Remove from recent projects"
                        type="button"
                      >
                        <svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 4l8 8m0-8-8 8" /></svg>
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="startup-recent-empty">
                  <span aria-hidden="true" className="startup-icon">
                    <svg viewBox="0 0 20 20"><path d="M4.5 2.5h7l4 4v11h-11zM11.5 2.5v4h4M7 10h6M7 13h6" /></svg>
                  </span>
                  <p>Your opened and saved screenplays will appear here.</p>
                </div>
              )}
            </section>
            {loadError && <p className="startup-home-error" role="alert">{loadError}</p>}
          </main>
          <footer className="startup-home-footer">
            <div className="startup-footer-version-group">
              <span className="startup-footer-version">Inkscribe <strong>{APP_VERSION}</strong></span>
            </div>
            <span className="startup-footer-note">
              <i aria-hidden="true" />
              Your projects stay on this device.
            </span>
          </footer>
            </>
          )}
          {templateDialogOpen && (
            <div
              className="template-dialog-backdrop"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setTemplateDialogOpen(false);
              }}
            >
              <section
                aria-describedby="template-dialog-description"
                aria-labelledby="template-dialog-title"
                aria-modal="true"
                className="template-dialog"
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setTemplateDialogOpen(false);
                  } else if (
                    event.key === "Enter" &&
                    !event.repeat &&
                    !templateDraft &&
                    selectedTemplate
                  ) {
                    event.preventDefault();
                    void startNewProject(selectedTemplate);
                  }
                }}
                role="dialog"
              >
                <header className="template-dialog-header">
                  <div>
                    <p className="startup-eyebrow">{templateDraft ? "CUSTOM PRESET" : "NEW DOCUMENT"}</p>
                    <h2 id="template-dialog-title">{templateDraft ? "Customize preset" : "Choose a template"}</h2>
                    <p id="template-dialog-description">
                      {templateDraft
                        ? "Set a name, category, script elements, and starter beats for your reusable preset."
                        : "Pick a starting point. You can edit every part of the document after it opens."}
                    </p>
                  </div>
                  <button
                    aria-label={templateDraft ? "Close custom preset editor" : "Close template chooser"}
                    className="template-dialog-close"
                    onClick={() => {
                      setTemplateDialogOpen(false);
                      setTemplateDraft(undefined);
                    }}
                    type="button"
                  >
                    <svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 4 8 8m0-8-8 8" /></svg>
                  </button>
                </header>
                {!templateDraft && (
                <nav aria-label="Template categories" className="template-category-nav">
                  {templateCategories.map((category) => (
                    <button
                      aria-pressed={templateCategory === category.id}
                      className={templateCategory === category.id ? "active" : ""}
                      key={category.id}
                      onClick={() => selectTemplateCategory(category.id)}
                      type="button"
                    >
                      <img alt="" src={category.image} />
                      <span>{category.label}</span>
                    </button>
                  ))}
                </nav>
                )}
                <div className="template-browser-layout">
                  {templateDraft ? (
                    <section aria-label="Custom preset settings" className="template-editor-panel">
                      <div className="template-editor-fields">
                        <label>
                          Preset name
                          <input
                            autoFocus
                            maxLength={80}
                            onChange={(event) => setTemplateDraft((current) => current && ({ ...current, name: event.target.value }))}
                            value={templateDraft.name}
                          />
                        </label>
                        <label>
                          Category
                          <select
                            onChange={(event) => {
                              const category = event.target.value;
                              if (!isTemplateCategory(category)) return;
                              setTemplateDraft((current) => current && ({ ...current, category }));
                            }}
                            value={templateDraft.category}
                          >
                            {(["Structure", "Scripts", "TV", "Graphic Novel", "Text"] as const).map((category) => (
                              <option key={category} value={category}>{category}</option>
                            ))}
                          </select>
                        </label>
                        <label className="template-editor-description">
                          Description
                          <textarea
                            onChange={(event) => setTemplateDraft((current) => current && ({ ...current, description: event.target.value }))}
                            rows={2}
                            value={templateDraft.description}
                          />
                        </label>
                      </div>
                      <div className="template-editor-section">
                        <div className="template-editor-section-heading">
                          <h3>Starter script elements</h3>
                          <button
                            onClick={() => setTemplateDraft((current) => current && ({
                              ...current,
                              blocks: [...current.blocks, { type: "action", text: "" }],
                            }))}
                            type="button"
                          >
                            Add element
                          </button>
                        </div>
                        {templateDraft.blocks.map((block, index) => (
                          <div className="template-editor-block" key={`${index}-${block.type}`}>
                            <select
                              aria-label={`Element type ${index + 1}`}
                              onChange={(event) => {
                                const type = event.target.value;
                                if (!isElementType(type)) return;
                                setTemplateDraft((current) => current && ({
                                  ...current,
                                  blocks: current.blocks.map((item, itemIndex) =>
                                    itemIndex === index ? { ...item, type } : item,
                                  ),
                                }));
                              }}
                              value={block.type}
                            >
                              {ELEMENT_TYPES.map((type) => (
                                <option key={type} value={type}>{ELEMENT_LABELS[type]}</option>
                              ))}
                            </select>
                            <textarea
                              aria-label={`Starter text ${index + 1}`}
                              onChange={(event) => setTemplateDraft((current) => current && ({
                                ...current,
                                blocks: current.blocks.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, text: event.target.value } : item,
                                ),
                              }))}
                              rows={2}
                              value={block.text}
                            />
                            <button
                              aria-label={`Remove element ${index + 1}`}
                              disabled={templateDraft.blocks.length < 2}
                              onClick={() => setTemplateDraft((current) => current && ({
                                ...current,
                                blocks: current.blocks.filter((_, itemIndex) => itemIndex !== index),
                              }))}
                              type="button"
                            >
                              <svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 4 8 8m0-8-8 8" /></svg>
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="template-editor-section">
                        <div className="template-editor-section-heading">
                          <h3>Starter beats</h3>
                          <button
                            onClick={() => setTemplateDraft((current) => current && ({
                              ...current,
                              beats: [...current.beats, { title: "", body: "" }],
                            }))}
                            type="button"
                          >
                            Add beat
                          </button>
                        </div>
                        {templateDraft.beats.map((beat, index) => (
                          <div className="template-editor-beat" key={index}>
                            <input
                              aria-label={`Beat title ${index + 1}`}
                              onChange={(event) => setTemplateDraft((current) => current && ({
                                ...current,
                                beats: current.beats.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, title: event.target.value } : item,
                                ),
                              }))}
                              placeholder="Beat title"
                              value={beat.title}
                            />
                            <textarea
                              aria-label={`Beat description ${index + 1}`}
                              onChange={(event) => setTemplateDraft((current) => current && ({
                                ...current,
                                beats: current.beats.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, body: event.target.value } : item,
                                ),
                              }))}
                              placeholder="Beat notes"
                              rows={2}
                              value={beat.body}
                            />
                            <button
                              aria-label={`Remove beat ${index + 1}`}
                              onClick={() => setTemplateDraft((current) => current && ({
                                ...current,
                                beats: current.beats.filter((_, itemIndex) => itemIndex !== index),
                              }))}
                              type="button"
                            >
                              <svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 4 8 8m0-8-8 8" /></svg>
                            </button>
                          </div>
                        ))}
                      </div>
                      {templateEditorError && <p className="template-editor-error" role="alert">{templateEditorError}</p>}
                    </section>
                  ) : (
                  <>
                    <aside aria-label={`${templateCategory} templates`} className="template-list-panel">
                    <h3>{templateCategory === "Recent Templates"
                      ? "Recent chosen templates"
                      : templateCategory === "Imported Templates"
                        ? "Imported from Final Draft"
                        : templateCategory}</h3>
                    {templateCategory === "Imported Templates" && (
                      <div className="imported-template-tools">
                        <p>
                          Final Draft template conversion is in beta. Layout, styles, headers, SmartType, and other metadata may not transfer exactly.
                        </p>
                        {templateDirectory ? (
                          <span className="imported-template-directory" title={templateDirectory}>
                            Folder: {templateDirectory}
                          </span>
                        ) : (
                          <p>No template folder is set. Choose a folder containing .fdxt or .fdx files.</p>
                        )}
                        {isTauri() ? (
                          <button
                            className="button button-quiet"
                            onClick={() => {
                              setTemplateDirectoryDraft(templateDirectory);
                              setTemplateDirectoryError("");
                              setTemplateDirectoryDialogOpen(true);
                            }}
                            type="button"
                          >
                            {templateDirectory ? "Change template folder…" : "Set template folder…"}
                          </button>
                        ) : (
                          <span>Folder scanning is available in the Inkscribe desktop app.</span>
                        )}
                        {importedTemplatesLoading && <span>Scanning for Final Draft templates…</span>}
                        {importedTemplateErrors.map((error) => (
                          <p className="template-editor-error" key={error} role="alert">{error}</p>
                        ))}
                      </div>
                    )}
                    {visibleTemplates.length ? (
                      <>
                      <div className="template-list">
                        {visibleTemplates.map((template) => (
                          <div className="template-list-item" key={template.id}>
                            <button
                              aria-pressed={selectedTemplateId === template.id}
                              className={`template-list-select${selectedTemplateId === template.id ? " selected" : ""}`}
                              onClick={() => setSelectedTemplateId(template.id)}
                              onDoubleClick={() => {
                                setSelectedTemplateId(template.id);
                                if (!templateDraft) void startNewProject(template);
                              }}
                              type="button"
                            >
                              <span className="template-list-icon" aria-hidden="true">
                                <svg viewBox="0 0 20 20"><path d="M4.5 2.5h7l4 4v11h-11zM11.5 2.5v4h4M7 10h6M7 13h6" /></svg>
                              </span>
                              <span><strong>{template.name}</strong><small>{template.category}</small></span>
                            </button>
                            {templateCategory === "My Templates" &&
                              customTemplates.some((item) => item.id === template.id) && (
                              <button
                                aria-label={`Delete ${template.name}`}
                                className="template-list-delete"
                                onClick={() => {
                                  setDeletePresetId(template.id);
                                  setPresetDeleteError("");
                                }}
                                type="button"
                              >
                                <svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 4 8 8m0-8-8 8" /></svg>
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                      {deletePresetId && templateCategory === "My Templates" && (
                        <div className="template-delete-confirmation" role="group" aria-label="Confirm preset deletion">
                          <p>
                            Delete <strong>{customTemplates.find((item) => item.id === deletePresetId)?.name}</strong>?
                            This cannot be undone.
                          </p>
                          {presetDeleteError && <p className="template-editor-error" role="alert">{presetDeleteError}</p>}
                          <div>
                            <button
                              onClick={() => {
                                setDeletePresetId(undefined);
                                setPresetDeleteError("");
                              }}
                              type="button"
                            >
                              Cancel
                            </button>
                            <button
                              className="template-delete-confirm"
                              onClick={() => deleteCustomTemplate(deletePresetId)}
                              type="button"
                            >
                              Delete preset
                            </button>
                          </div>
                        </div>
                      )}
                      </>
                    ) : (
                      <div className="template-list-empty">
                        <strong>
                          {templateCategory === "My Templates"
                            ? "No personal templates yet"
                            : templateCategory === "Imported Templates"
                              ? importedTemplatesLoading
                                ? "Looking for templates…"
                                : "No Final Draft templates found"
                              : "No recent templates yet"}
                        </strong>
                        <p>
                          {templateCategory === "My Templates"
                            ? "Customize a built-in preset and save it here for reuse."
                            : templateCategory === "Imported Templates"
                              ? "Set a template folder above to discover reusable .fdxt templates and .fdx scripts."
                              : "Choose a built-in template to add it to your recent list."}
                        </p>
                        {templateCategory !== "Imported Templates" && (
                          <button
                            onClick={() => selectTemplateCategory("Scripts")}
                            type="button"
                          >
                            Browse built-in templates
                          </button>
                        )}
                      </div>
                    )}
                  </aside>
                  <section aria-label="Template preview" className="template-preview-panel">
                    {selectedTemplate ? (
                      <>
                        <div className="template-preview-image">
                          <img
                            alt={`${selectedTemplate.category} template reference`}
                            src={
                              templateCategories.find((category) => category.id === selectedTemplate.category)?.image
                                ?? "/templates/image-004.png"
                            }
                          />
                          <span>{selectedTemplate.category}</span>
                        </div>
                        <div className="template-preview-copy">
                          <p className="startup-eyebrow">TEMPLATE PREVIEW</p>
                          <h3>{selectedTemplate.name}</h3>
                          <p>{selectedTemplate.description}</p>
                          <div className="template-preview-details">
                            <span>{selectedTemplate.sourceFormat
                              ? `Imported Final Draft .${selectedTemplate.sourceFormat.toUpperCase()}`
                              : "Inkscribe project"}</span>
                            <span>{selectedTemplate.beats?.length ? `${selectedTemplate.beats.length} starter beats` : "Editable document content"}</span>
                          </div>
                          {selectedTemplate.compatibilityWarnings?.map((warning) => (
                            <p className="template-format-note" key={warning}>{warning}</p>
                          ))}
                          {selectedTemplate.category === "Text" && (
                            <p className="template-format-note">
                              Text templates use the existing script editor; word-processor page formatting is not available yet.
                            </p>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="template-preview-empty">
                        <img alt="" src="/templates/image-001.png" />
                        <h3>Make it your own</h3>
                        <p>Customize a built-in preset and save it here for reuse.</p>
                      </div>
                    )}
                    </section>
                  </>
                  )}
                </div>
                <footer className="template-dialog-footer">
                  <span>{templateDraft ? "Custom presets are saved on this device." : selectedTemplate ? `Selected: ${selectedTemplate.name}` : "Choose a template to continue"}</span>
                  <div>
                    <button
                      className="template-cancel-button"
                      onClick={() => {
                        if (templateDraft) {
                          setTemplateDraft(undefined);
                          setTemplateEditorError("");
                        } else {
                          setTemplateDialogOpen(false);
                        }
                      }}
                      type="button"
                    >
                      {templateDraft ? "Back" : "Close"}
                    </button>
                    {!templateDraft && selectedTemplate && (
                      <button
                        className="template-customize-button"
                        onClick={customizeSelectedTemplate}
                        type="button"
                      >
                        Customize preset
                      </button>
                    )}
                    {templateDraft ? (
                      <button className="template-create-button" onClick={saveCustomTemplate} type="button">
                        Save custom preset
                      </button>
                    ) : (
                      <button
                        className="template-create-button"
                        disabled={!selectedTemplate}
                        onClick={createSelectedTemplate}
                        type="button"
                      >
                        Create document
                      </button>
                    )}
                  </div>
                </footer>
              </section>
            </div>
          )}
        </div>
      )}
      <header className="window-header">
        <div className="window-titlebar" onMouseDown={(event) => void startWindowDrag(event)}>
          {!startupHomeOpen && (
            <button
              aria-label="Home"
              className="home-navigation-button"
              onClick={() => requestProjectTransition(async () => {
                setTemplateDialogOpen(false);
                setTemplateDraft(undefined);
                setStartupReturnAvailable(true);
                setStartupHomeOpen(true);
              })}
              title="Home"
              type="button"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20">
                <path d="m2.5 9 7.5-6 7.5 6" />
                <path d="M4.5 8v9h11V8M8 17v-5h4v5" />
              </svg>
            </button>
          )}
          {!startupHomeOpen && (
            <button
              aria-label="Open settings"
              className="home-navigation-button settings-navigation-button"
              onClick={openSettings}
              title="Settings"
              type="button"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d="M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.28 7.28 0 0 0-1.63-.95l-.36-2.54a.49.49 0 0 0-.49-.41h-3.74a.49.49 0 0 0-.49.41L9.28 4.95a7.28 7.28 0 0 0-1.63.95l-2.39-.96a.5.5 0 0 0-.61.22L2.73 8.48a.5.5 0 0 0 .12.64L4.88 10.7a6.7 6.7 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .61.22l2.39-.96c.5.39 1.04.7 1.63.95l.36 2.54a.49.49 0 0 0 .49.41h3.74a.49.49 0 0 0 .49-.41l.36-2.54a7.28 7.28 0 0 0 1.63-.95l2.39.96a.5.5 0 0 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" />
              </svg>
            </button>
          )}
          {!startupHomeOpen && (
            <a
              aria-label="Open Inkscribe on GitHub"
              className="main-github-button"
              href={GITHUB_URL}
              onClick={(event) => void openGitHub(event)}
              rel="noopener noreferrer"
              target="_blank"
              title="Open Inkscribe on GitHub"
            >
              <GitHubMark />
            </a>
          )}
          <div className="window-brand">
            <span className="brand-mark" aria-hidden="true">
              <img src="/inkscribe.svg" alt="" />
            </span>
            <strong>INKSCRIBE</strong>
          </div>
          <div className="window-document-title">
            <span className="window-title-name">{document.title || "Untitled Screenplay"}</span>
            <span>— Local</span>
          </div>
          <div className="titlebar-actions">
            <button
              className="rename-menu-button"
              onClick={openRenameDialog}
            >Rename</button>
            {isTauri() && (
              <button
                className="rename-menu-button"
                onClick={() => void openRestoreDialog()}
                title="Restore a recent project backup"
                type="button"
              >
                Restore
              </button>
            )}
            <div className={`save-status ${isProjectSaved ? "saved" : "unsaved"}`}>
              <span className="status-dot" />
              {isProjectSaved
                ? lastSavedAt
                  ? `Saved ${new Date(lastSavedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
                  : "Saved Locally"
                : "Unsaved"}
            </div>
          </div>
          {isTauri() && (
            <div className="window-controls" aria-label="Window controls">
              <button
                aria-label="Minimize window"
                className="titlebar-button"
                onClick={() => void controlWindow("minimize")}
                title="Minimize"
                type="button"
              >
                <svg aria-hidden="true" viewBox="0 0 10 10"><path d="M1 7.5h8" /></svg>
              </button>
              <button
                aria-label={IS_MACOS
                  ? windowFullscreen ? "Exit full screen" : "Enter full screen"
                  : windowMaximized ? "Restore window" : "Maximize window"}
                className={`titlebar-button${IS_MACOS ? " mac-fullscreen-control" : ""}`}
                onClick={() => void controlWindow("toggle maximize")}
                title={IS_MACOS
                  ? windowFullscreen ? "Exit Full Screen (Control-Command-F)" : "Enter Full Screen (Control-Command-F)"
                  : windowMaximized ? "Restore" : "Maximize"}
                type="button"
              >
                {IS_MACOS ? (
                  <svg aria-hidden="true" viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" /></svg>
                ) : windowMaximized ? (
                  <svg aria-hidden="true" viewBox="0 0 10 10">
                    <path d="M3.5 2.5h5v5" />
                    <path d="M6.5 4.5v5h-5v-5z" />
                  </svg>
                ) : (
                  <svg aria-hidden="true" viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" /></svg>
                )}
              </button>
              <button
                aria-label="Close window"
                className="titlebar-button close"
                onClick={() => void controlWindow("close")}
                title="Close"
                type="button"
              >
                <svg aria-hidden="true" viewBox="0 0 10 10"><path d="m2 2 6 6M8 2 2 8" /></svg>
              </button>
            </div>
          )}
        </div>
        <nav
          className="menu-tabs"
          aria-label="Application menu"
          ref={menuTabsRef}
          style={{
            "--menu-tab-indicator-left": `${menuTabIndicator.left}px`,
            "--menu-tab-indicator-width": `${menuTabIndicator.width}px`,
          } as CSSProperties}
        >
          <span aria-hidden="true" className="menu-tab-indicator" />
          {RIBBON_TABS.map((tab) => (
            <button
              aria-pressed={activeRibbonTab === tab}
              className={`menu-ribbon-tab${activeRibbonTab === tab ? " active" : ""}`}
              data-ribbon-tab={tab}
              key={tab}
              onClick={() => setActiveRibbonTab(tab)}
              type="button"
            >
              {tab}
            </button>
          ))}
          <button
            aria-pressed={workspaceMode === "script"}
            className={`script-editor-tab${workspaceMode === "script" ? " active" : ""}`}
            onClick={() => setWorkspaceMode("script")}
          >
            Script Editor
          </button>
          <button
            aria-pressed={nightMode}
            className="night-mode-tab"
            onClick={() => setNightMode((enabled) => !enabled)}
          >
            <ThemeModeIcon mode={nightMode ? "light" : "dark"} />
            {nightMode ? "Light Mode" : "Dark Mode"}
          </button>
          <button
            aria-haspopup="dialog"
            className="local-only-label"
            onClick={() => {
              setAboutVersionDetailsOpen(false);
              setAboutDialogOpen(true);
            }}
            type="button"
          >
            {APP_VERSION}
          </button>
        </nav>
        <div className="ribbon" style={{ "--ribbon-height": `${ribbonHeight}px` } as CSSProperties}>
          <div className="quick-access">
            <div className="recent-projects-menu" ref={recentProjectsMenuRef}>
              <button
                aria-expanded={recentProjectsOpen}
                aria-haspopup="menu"
                title="Open recent screenplay"
                aria-label="Open recent screenplay"
                onClick={(event) => {
                  const bounds = event.currentTarget.getBoundingClientRect();
                  setRecentProjectsMenuPosition({ top: bounds.bottom, left: bounds.left });
                  setRecentProjectsOpen((open) => !open);
                }}
                type="button"
              >
                →
              </button>
              {recentProjectsOpen && (
                <div
                  aria-label="Recent projects"
                  className="recent-projects-dropdown"
                  role="menu"
                  style={{ top: recentProjectsMenuPosition.top, left: recentProjectsMenuPosition.left }}
                >
                  <strong>Recent projects</strong>
                  {recentProjects.length ? (
                    recentProjects.map((project) => (
                      <div className="recent-project-entry" key={project.path} role="none">
                        <button
                          className="recent-project-item"
                          onClick={() => openRecentProject(project.path)}
                          role="menuitem"
                          title={project.path}
                          type="button"
                        >
                          <span>{project.name}</span>
                          <small>{project.path}</small>
                        </button>
                        <button
                          aria-label={`Remove ${project.name} from recent projects`}
                          className="recent-project-remove"
                          onClick={() => removeRecentProject(project.path)}
                          role="menuitem"
                          title="Remove from recent projects"
                          type="button"
                        >
                          <svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 4l8 8m0-8-8 8" /></svg>
                        </button>
                      </div>
                    ))
                  ) : (
                    <p>No recent projects</p>
                  )}
                  <button
                    className="recent-project-browse"
                    onClick={() => {
                      setRecentProjectsOpen(false);
                      void openFromDisk();
                    }}
                    role="menuitem"
                    type="button"
                  >
                    Browse for a project…
                  </button>
                </div>
              )}
            </div>
            <button title="Save screenplay to a file" aria-label="Save screenplay" onClick={() => void saveCurrentFile()} type="button">▣</button>
            <input
              ref={openFileRef}
              className="visually-hidden"
              type="file"
              accept=".json,.fdx,.fountain,.txt"
              onChange={(event) => {
                void openLocalFile(event.currentTarget.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
            <input
              ref={imageFileRef}
              className="visually-hidden"
              type="file"
              accept="image/*"
              aria-label="Choose an image to insert"
              onChange={(event) => {
                void insertImage(event.currentTarget.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
          </div>
          {activeRibbonTab === "File" ? (
            <div className="ribbon-content">
              <button onClick={openTemplatePicker}><b>＋</b><span>New screenplay</span></button>
              <button onClick={() => void openFromDisk()}><b>↥</b><span>Open local file</span></button>
              <button onClick={() => void saveCurrentFile()}><b>▣</b><span>Save</span></button>
              <button onClick={exportLocalJson}><b>⇩</b><span>Save a copy</span></button>
              <button onClick={exportFdx}><b>FDX</b><span>Export Final Draft</span></button>
              <button onClick={() => void exportFountain()}><b>F</b><span>Export Fountain</span></button>
              <button onClick={printDraft}><b>▤</b><span>Print / PDF</span></button>
              {isTauri() && (
                <button onClick={() => setBackupSetupDialogOpen(true)}><b>⌂</b><span>Backup location</span></button>
              )}
            </div>
          ) : activeRibbonTab === "Home" ? (
            <div className="ribbon-content home-ribbon-content">
              <div className="ribbon-group">
                <button onClick={() => addBlock("scene-heading")}><b>▰</b><span>Scene Heading</span></button>
                <button onClick={() => addBlock("action")}><b>¶</b><span>Action</span></button>
                <button onClick={() => addBlock("character")}><b>◉</b><span>Character</span></button>
                <button onClick={() => addBlock("dialogue")}><b>↳</b><span>Dialogue</span></button>
                <button onClick={() => addBlock("parenthetical")}><b>( )</b><span>Parenthetical</span></button>
                <button onClick={() => addBlock("transition")}><b>→</b><span>Transition</span></button>
                <button onClick={() => addBlock("shot")}><b>◉</b><span>Shot</span></button>
                <small>ELEMENTS</small>
              </div>
              <div className="ribbon-group">
                <button onClick={() => { setFindOpen(true); setActiveRibbonTab("Edit"); }}><b>⌕</b><span>Find</span></button>
                <button onClick={() => addScriptNote()}><b>▧</b><span>ScriptNote</span></button>
                <button onClick={() => setNavigatorVisible((visible) => !visible)}><b>☷</b><span>Navigator</span></button>
                <small>EDITING</small>
              </div>
              <div className="ribbon-group">
                <button onClick={() => setWorkspaceMode("beats")}><b>▦</b><span>Beat Board</span></button>
                <button onClick={() => setWorkspaceMode("cards")}><b>▤</b><span>Index Cards</span></button>
                <button onClick={() => setWorkspaceMode("reports")}><b>▥</b><span>Reports</span></button>
                <small>STORY TOOLS</small>
              </div>
            </div>
          ) : activeRibbonTab === "Edit" ? (
            <div className="ribbon-content">
              <button onClick={() => setFindOpen((visible) => !visible)}><b>⌕</b><span>Find & Replace</span></button>
              <button data-select-all onClick={selectAll}><b>▣</b><span>Select All</span></button>
              <button onClick={() => setWorkspaceMode("reports")}><b>✓</b><span>Script Statistics</span></button>
            </div>
          ) : activeRibbonTab === "View" ? (
            <div className="ribbon-content">
              <button className={workspaceMode === "script" ? "selected" : ""} onClick={() => setWorkspaceMode("script")}><b>▤</b><span>Script</span></button>
              <button className={workspaceMode === "beats" ? "selected" : ""} onClick={() => setWorkspaceMode("beats")}><b>▦</b><span>Beat Board</span></button>
              <button className={workspaceMode === "cards" ? "selected" : ""} onClick={() => setWorkspaceMode("cards")}><b>▤</b><span>Index Cards</span></button>
              <button className={workspaceMode === "scene" ? "selected" : ""} onClick={() => setWorkspaceMode("scene")}><b>▣</b><span>Scene View</span></button>
              <button onClick={() => setOutlineVisible((visible) => !visible)}><b>↔</b><span>Outline Editor</span></button>
              <button onClick={() => setFocusMode((enabled) => !enabled)}><b>⛶</b><span>Focus Mode</span></button>
            </div>
          ) : activeRibbonTab === "Insert" ? (
            <div className="ribbon-content">
              <button onClick={() => imageFileRef.current?.click()} title="Images are optimized and embedded in the project">
                <b>▧</b><span>Image</span>
              </button>
              {ELEMENT_TYPES.map((type) => (
                <button key={type} onClick={() => addBlock(type)}><b>＋</b><span>{ELEMENT_LABELS[type]}</span></button>
              ))}
              <button onClick={() => addScriptNote()}><b>▧</b><span>ScriptNote</span></button>
              <button onClick={() => setTitlePage((page) => ({ ...page, author: page.author || "Written by" }))}><b>▤</b><span>Title Page</span></button>
            </div>
          ) : activeRibbonTab === "Document" ? (
            <div className="ribbon-content">
              <button onClick={() => setWorkspaceMode("title-page")}><b>▤</b><span>Title Page</span></button>
              <button onClick={() => setWorkspaceMode("reports")}><b>▥</b><span>Reports</span></button>
              <button onClick={printDraft}><b>▧</b><span>Print Preview</span></button>
              <button onClick={() => void exportFdx()}><b>FDX</b><span>Export Final Draft</span></button>
              <button onClick={() => void exportFountain()}><b>⇩</b><span>Export Fountain</span></button>
            </div>
          ) : activeRibbonTab === "Tools" ? (
            <div className="ribbon-content">
              <button onClick={() => setNavigatorVisible((visible) => !visible)}><b>☷</b><span>Navigator</span></button>
              <button onClick={() => setNavigatorTab("Characters")}><b>♙</b><span>Characters</span></button>
              <button onClick={() => setWorkspaceMode("reports")}><b>▥</b><span>Reports & Stats</span></button>
              <button onClick={() => setActiveRibbonTab("Help")}><b>⌨</b><span>Shortcuts</span></button>
              <div className="ribbon-sprint-controls">
                <button onClick={startSprint}><b>◷</b><span>Start Sprint</span></button>
                <button disabled={!sprintRunning} onClick={stopSprint}><b>■</b><span>Stop Sprint</span></button>
                <label className="ribbon-sprint">Sprint min. <input aria-label="Sprint duration in minutes" type="number" min="1" value={sprintInput} onChange={(event) => setSprintInput(event.target.value)} /></label>
              </div>
            </div>
          ) : activeRibbonTab === "Production" ? (
            <div className="ribbon-content">
              <button onClick={() => setWorkspaceMode("reports")}><b>▥</b><span>Scene Report</span></button>
              <button onClick={() => setNavigatorTab("Tags")}><b>◆</b><span>Production Tags</span></button>
              <button onClick={printDraft}><b>▤</b><span>Print Draft</span></button>
              <span className="local-tool-note">Production tools are stored in this document only.</span>
            </div>
          ) : activeRibbonTab === "Format" ? (
            <div className="ribbon-content">
              <button
                data-preserve-script-selection
                onPointerDownCapture={captureFontSizeTextSelection}
                onClick={() => applyScriptFontSizeAndRestoreSelection(Math.max(MIN_SCRIPT_FONT_SIZE, activeScriptFontSize - 1))}
              ><b>A−</b><span>Smaller Script</span></button>
              <button
                data-preserve-script-selection
                onPointerDownCapture={captureFontSizeTextSelection}
                onClick={() => applyScriptFontSizeAndRestoreSelection(Math.min(MAX_SCRIPT_FONT_SIZE, activeScriptFontSize + 1))}
              ><b>A+</b><span>Larger Script</span></button>
              <button onClick={reformatScript}><b>¶</b><span>Reformat Elements</span></button>
              <button
                disabled={!document.blocks.some((block) =>
                  block.id === selectedScriptBlockId &&
                  (block.type === "character" || block.type === "dialogue" || block.type === "parenthetical"),
                )}
                onClick={() => toggleDualDialogue()}
                title="Pair the selected character cue or dialogue line with its adjacent turn"
              ><b>↔</b><span>Dual Dialogue</span></button>
              <span className="local-tool-note">Screenplay elements use industry-standard indentation and spacing.</span>
            </div>
          ) : activeRibbonTab === "Help" ? (
            <div className="ribbon-content help-ribbon">
              <div className="help-ribbon-info">
                <button
                  className="manual-launch-button"
                  onClick={() => void openUserManual()}
                  type="button"
                >
                  <b aria-hidden="true">?</b>
                  <span><strong>User Manual</strong><small>Explore app features</small></span>
                  <span className="manual-launch-arrow" aria-hidden="true">↗</span>
                </button>
                <button
                  className="restore-layout-button"
                  onClick={restoreOriginalLayout}
                  type="button"
                >
                  ↺ Restore layout
                </button>
                <div className="help-ribbon-text">
                  <span>Inkscribe works offline. Your draft, notes and beat cards stay on this device.</span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
        <div
          aria-label="Resize toolbar height"
          aria-orientation="horizontal"
          className="panel-resize-handle ribbon-resize-handle"
          onPointerDown={(event) => startPanelResize("ribbon", event)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            setLayoutSizes((current) => ({
              ...current,
              ribbonHeight: Math.max(60, Math.min(240, ribbonHeight + (event.key === "ArrowDown" ? 10 : -10))),
            }));
          }}
          role="separator"
          tabIndex={0}
          title="Drag to resize the toolbar"
        />
        {findOpen && (
          <div className="find-bar" role="search" aria-label="Find and replace in screenplay">
            <label>Find <input
              aria-label="Find text"
              autoFocus
              value={findQuery}
              onChange={(event) => {
                setFindQuery(event.target.value);
                setFindIndex(-1);
                setFindFeedback("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  findNext(event.shiftKey ? -1 : 1);
                } else if (event.key === "Escape") {
                  setFindOpen(false);
                }
              }}
            /></label>
            <span className="find-match-count" aria-live="polite">
              {findFeedback || (findMatches.length
                ? findMatches[findIndex]
                  ? `${findIndex + 1} of ${findMatches.length} matches`
                  : `${findMatches.length} ${findMatches.length === 1 ? "match" : "matches"}`
                : findQuery ? "No matches" : "Enter text to find")}
            </span>
            <button onClick={() => findNext(-1)} aria-label="Previous match" disabled={!findMatches.length}>↑</button>
            <button onClick={() => findNext(1)} aria-label="Next match" disabled={!findMatches.length}>↓</button>
            <label>Replace <input
              aria-label="Replace with"
              value={replaceQuery}
              onChange={(event) => {
                setReplaceQuery(event.target.value);
                setFindFeedback("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (findIndex >= 0) replaceCurrentMatch();
                  else findNext(1);
                } else if (event.key === "Escape") {
                  setFindOpen(false);
                }
              }}
            /></label>
            <label className="find-option">
              <input
                aria-label="Case sensitive"
                checked={findCaseSensitive}
                onChange={(event) => {
                  setFindCaseSensitive(event.target.checked);
                  setFindIndex(-1);
                  setFindFeedback("");
                }}
                type="checkbox"
              />
              Case sensitive
            </label>
            <label className="find-option">
              <input
                aria-label="Whole word"
                checked={findWholeWord}
                onChange={(event) => {
                  setFindWholeWord(event.target.checked);
                  setFindIndex(-1);
                  setFindFeedback("");
                }}
                type="checkbox"
              />
              Whole word
            </label>
            <button disabled={findIndex < 0 || !findMatches[findIndex]} onClick={replaceCurrentMatch}>Replace</button>
            <button disabled={!findMatches.length} onClick={replaceAllMatches}>Replace All</button>
            <button aria-label="Close find" onClick={() => setFindOpen(false)}>×</button>
          </div>
        )}
      </header>

      {loadError && (
        <div className="storage-warning" role="alert">
          <span>{loadError}</span>
          <button aria-label="Dismiss storage warning" onClick={() => setLoadError(undefined)}>
            ×
          </button>
        </div>
      )}

      {unsavedChangesDialogOpen && (
        <div
          className="project-dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) void completeUnsavedAction("cancel");
          }}
        >
          <section
            aria-labelledby="unsaved-project-title"
            aria-modal="true"
            className="project-dialog"
            onKeyDown={(event) => {
              if (event.key === "Escape") void completeUnsavedAction("cancel");
            }}
            role="dialog"
          >
            <h2 id="unsaved-project-title">Save changes?</h2>
            <p>Your screenplay has changes that have not been saved to a file.</p>
            <div className="project-dialog-actions">
              <button className="button button-quiet" onClick={() => void completeUnsavedAction("cancel")} type="button">Cancel</button>
              <button className="button button-quiet" onClick={() => void completeUnsavedAction("discard")} type="button">Don’t Save</button>
              <button autoFocus className="button button-primary" onClick={() => void completeUnsavedAction("save")} type="button">Save</button>
            </div>
          </section>
        </div>
      )}
      {backupSetupDialogOpen && (
        <div
          className="project-dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) setBackupSetupDialogOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setBackupSetupDialogOpen(false);
          }}
        >
          <section
            aria-describedby="backup-location-description"
            aria-labelledby="backup-location-title"
            aria-modal="true"
             className="project-dialog backup-location-dialog"
            role="dialog"
          >
             <div className="backup-location-dialog-heading">
               {backupLocationReturnToRestore && (
                 <button
                   aria-label="Back to restore backups"
                   className="backup-location-back-button"
                   onClick={() => {
                     setBackupSetupDialogOpen(false);
                     setBackupLocationReturnToRestore(false);
                     setRestoreDialogOpen(true);
                   }}
                   type="button"
                 >
                   <span aria-hidden="true">←</span>
                   Back
                 </button>
               )}
               <h2 id="backup-location-title">Choose a backup location</h2>
             </div>
            <p id="backup-location-description">
              Inkscribe saves recent project snapshots here so they can be restored after a crash.
            </p>
            <div className="backup-location-path">{backupLocationDraft || "Finding the default app data folder…"}</div>
            <div className="project-dialog-actions">
              <button className="button button-quiet" onClick={() => void chooseBackupLocation()} type="button">Choose folder…</button>
              <button
                autoFocus
                className="button button-primary"
                disabled={!backupLocationDraft}
                onClick={saveBackupLocation}
                type="button"
              >
                Save location
              </button>
            </div>
          </section>
        </div>
      )}
      {templateDirectoryDialogOpen && (
        <div
          className="project-dialog-backdrop template-directory-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) setTemplateDirectoryDialogOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setTemplateDirectoryDialogOpen(false);
          }}
        >
          <section
            aria-describedby="template-directory-description"
            aria-labelledby="template-directory-title"
            aria-modal="true"
            className="project-dialog"
            role="dialog"
          >
            <h2 id="template-directory-title">Final Draft templates folder</h2>
            <p id="template-directory-description">
              Choose a folder containing .fdxt templates or .fdx scripts. Inkscribe scans this folder when the template menu opens and never changes the original files.
            </p>
            <p className="template-beta-warning">
              Compatibility is in beta and is not exact. Screenplay text, supported element types, and basic title-page fields are imported; page layout, element styles, headers and footers, SmartType, macros, and some metadata may be lost or cause conversion errors.
            </p>
            <div className="backup-location-path">
              {templateDirectoryDraft || "No template folder selected"}
            </div>
            {templateDirectoryError && <p className="template-editor-error" role="alert">{templateDirectoryError}</p>}
            <div className="project-dialog-actions">
              <button className="button button-quiet" onClick={() => void chooseTemplateDirectory()} type="button">Choose folder…</button>
              <button
                autoFocus
                className="button button-primary"
                disabled={!templateDirectoryDraft.trim()}
                onClick={saveTemplateDirectory}
                type="button"
              >
                Save folder
              </button>
            </div>
          </section>
        </div>
      )}
      {restoreDialogOpen && (
        <div
          className="project-dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) setRestoreDialogOpen(false);
          }}
        >
          <section
            aria-labelledby="restore-backup-title"
            aria-modal="true"
            className="project-dialog restore-project-dialog"
            role="dialog"
          >
            <h2 id="restore-backup-title">Restore a project backup</h2>
            <section aria-labelledby="restore-backup-project-title" className="backup-project-group">
              <div className="backup-project-heading">
                <h3 id="restore-backup-project-title">{document.title || "Untitled Screenplay"}</h3>
                <p>{activeFilePath || "Unsaved project"}</p>
              </div>
              <p className="backup-project-scope">
                Only backups for this project are shown and can be restored.
              </p>
            </section>
            <div className="backup-dialog-toolbar">
              <span className="backup-location-path">{backupLocation || "App data / backups"}</span>
              <button
                className="button button-quiet"
                onClick={() => {
                  setBackupLocationDraft(backupLocation);
                  setBackupLocationReturnToRestore(true);
                  setRestoreDialogOpen(false);
                  setBackupSetupDialogOpen(true);
                }}
                type="button"
              >
                Change location
              </button>
            </div>
            {backupLocationWarning && backupListMatchesCurrentProject && (
              <div className={`backup-location-warning${backupWarningMinimized ? " minimized" : ""}`} role="status">
                {backupWarningMinimized ? (
                  <div className="backup-location-warning-minimized">
                    <span>Backup files missing</span>
                    <button
                      aria-expanded="false"
                      aria-label="Show missing backup notice"
                      className="backup-location-warning-details-toggle"
                      onClick={() => setBackupWarningMinimized(false)}
                      type="button"
                    >
                      Show
                    </button>
                  </div>
                ) : (
                  <div className="backup-location-warning-content">
                    <p className="backup-location-warning-message">
                      {backupFiles.length
                        ? "Inkscribe couldn’t find some files in this location."
                        : "Inkscribe couldn’t find any files in this location."} If your backups are stored elsewhere, choose a new location.
                    </p>
                    <div className="backup-location-warning-actions">
                      <button
                        aria-expanded={backupDetailsVisible}
                        className="backup-location-warning-details-toggle"
                        onClick={() => setBackupDetailsVisible((visible) => !visible)}
                        type="button"
                      >
                        {backupDetailsVisible ? "Hide details" : "View details"}
                        <span aria-hidden="true">{backupDetailsVisible ? "−" : "+"}</span>
                      </button>
                      <button
                        aria-label="Minimize backup notice"
                        aria-expanded="true"
                        className="backup-location-warning-details-toggle"
                        onClick={() => setBackupWarningMinimized(true)}
                        type="button"
                      >
                        Hide
                        <span aria-hidden="true">×</span>
                      </button>
                    </div>
                    {backupDetailsVisible && (
                      <div className="backup-location-missing-details">
                        <strong>Missing backup files</strong>
                        {missingBackupFiles.length ? (
                          <ul>
                            {missingBackupFiles.map((fileName) => <li key={fileName}>{fileName}</li>)}
                          </ul>
                        ) : (
                          <p>No individual missing filenames could be identified in this location.</p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {!backupListMatchesCurrentProject ? (
              <p role="status">Refresh the list to view backups for this project.</p>
            ) : backupFiles.length ? (
              <ul className="backup-list">
                {backupFiles.map((fileName) => {
                  const backupDate = formatBackupTimestamp(fileName);
                  return (
                    <li key={fileName}>
                      <span>{backupDate}</span>
                      <button
                        aria-label={`Restore backup from ${backupDate}`}
                        className="button button-primary"
                        onClick={() => void restoreBackup(fileName)}
                        type="button"
                      >
                        Restore
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>No backups are available for this project yet.</p>
            )}
            <div className="project-dialog-actions">
              <div className="backup-refresh-controls">
                <button
                  aria-label={backupListRefreshing ? "Refreshing backup list" : "Refresh backup list"}
                  aria-busy={backupListRefreshing}
                  className="backup-refresh-button"
                  disabled={backupListRefreshing}
                  onClick={() => void refreshBackupFiles(true)}
                  title="Refresh backup list"
                  type="button"
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20">
                    <path d="M16.2 7.3A6.5 6.5 0 0 0 5 4.7L3.5 6.2M3.5 6.2V2.8m0 3.4h3.4M3.8 12.7A6.5 6.5 0 0 0 15 15.3l1.5-1.5m0 0v3.4m0-3.4h-3.4" />
                  </svg>
                  <span>{backupListRefreshing ? "Refreshing…" : "Refresh"}</span>
                </button>
                {backupListRefreshing && (
                  <div
                    aria-label={`Checking backup files: ${backupRefreshProgress}%`}
                    aria-valuemax={100}
                    aria-valuemin={0}
                    aria-valuenow={backupRefreshProgress}
                    className="backup-refresh-progress"
                    role="progressbar"
                  >
                    <span>Checking files</span>
                    <span>{backupRefreshProgress}%</span>
                    <span
                      aria-hidden="true"
                      className="backup-refresh-progress-track"
                    >
                      <span style={{ width: `${backupRefreshProgress}%` }} />
                    </span>
                  </div>
                )}
              </div>
              <button className="button button-quiet" onClick={() => setRestoreDialogOpen(false)} type="button">Close</button>
            </div>
          </section>
        </div>
      )}
      {renameDialogOpen && (
        <div
          className="rename-dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) setRenameDialogOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setRenameDialogOpen(false);
          }}
        >
          <form
            aria-labelledby="rename-dialog-title"
            className="rename-dialog"
            onSubmit={(event) => {
              event.preventDefault();
              const title = renameDraft.trim();
              if (!title) return;
              updateDocument((current) => ({ ...current, title }));
              setRenameDialogOpen(false);
            }}
            role="dialog"
            aria-modal="true"
          >
            <h2 id="rename-dialog-title">Rename screenplay</h2>
            <label htmlFor="rename-screenplay-input">Screenplay name</label>
            <input
              autoFocus
              id="rename-screenplay-input"
              onChange={(event) => setRenameDraft(event.target.value)}
              value={renameDraft}
            />
            <div className="rename-dialog-actions">
              <button className="button button-quiet" onClick={() => setRenameDialogOpen(false)} type="button">Cancel</button>
              <button className="button button-primary" disabled={!renameDraft.trim()} type="submit">Rename</button>
            </div>
          </form>
        </div>
      )}
      {aboutDialogOpen && (
        <div
          className="about-dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setAboutVersionDetailsOpen(false);
              setAboutDialogOpen(false);
            }
          }}
        >
          <section
            aria-describedby={aboutVersionDetailsOpen ? "about-version-details-title" : "about-dialog-description"}
            aria-labelledby="about-dialog-title"
            aria-modal="true"
            className="about-dialog"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setAboutVersionDetailsOpen(false);
                setAboutDialogOpen(false);
              }
            }}
            role="dialog"
          >
            <span aria-hidden="true" className="about-dialog-icon">
              <img src="/inkscribe.svg" alt="" />
            </span>
            <div className="about-dialog-copy">
              <button
                aria-label="Close about window"
                autoFocus
                className="about-dialog-close"
                onClick={() => {
                  setAboutVersionDetailsOpen(false);
                  setAboutDialogOpen(false);
                }}
                type="button"
              >
                ×
              </button>
              <p className="about-dialog-eyebrow">ABOUT THE APP</p>
              <h2 id="about-dialog-title">Inkscribe</h2>
              {aboutVersionDetailsOpen ? (
                <p className="about-dialog-version">Version {APP_VERSION}</p>
              ) : (
                <button
                  aria-label={`View ${APP_VERSION} changes`}
                  className="about-dialog-version about-version-trigger"
                  onClick={() => setAboutVersionDetailsOpen(true)}
                  type="button"
                >
                  Version {APP_VERSION}
                </button>
              )}
              {aboutVersionDetailsOpen ? (
                <section aria-labelledby="about-version-details-title" className="about-version-details">
                  <button
                    className="about-version-back"
                    onClick={() => setAboutVersionDetailsOpen(false)}
                    type="button"
                  >
                    Back to About
                  </button>
                  <h3 id="about-version-details-title">v1.0 — Public release</h3>
                  <ul>
                    <li>Added Smart Navigator, Undo and Redo controls, a dedicated Edit Formatting page, and a Settings page.</li>
                    <li>Added a dual-dialogue system and expanded resizing controls throughout the workspace.</li>
                    <li>Fixed Ctrl+A so it no longer selects text across the entire app when focus is outside an editable field.</li>
                    <li>Fixed the Restore Layout button bug.</li>
                  </ul>
                </section>
              ) : (
                <>
                  <p id="about-dialog-description">
                    A focused workspace for writing and planning screenplays. Shape your story with
                    screenplay editing, an outline, beat cards, and notes—all in one place.
                  </p>
                  <p className="about-dialog-local">Offline First · Fully Open Source</p>
                </>
              )}
            </div>
          </section>
        </div>
      )}
      <div className="workspace">
        {outlineVisible && !focusMode && workspaceMode === "script" && <section ref={outlinePanelRef} className={`outline-panel${outlineCollapsed ? " collapsed" : ""}`} aria-label="Screenplay outline timeline" style={{ "--page-width": `${timelinePageWidth}px`, "--outline-panel-height": `${outlinePanelHeight}px` } as CSSProperties}>
          <div className="outline-toolbar">
            <div className="outline-toolbar-title">
              <span className="outline-toolbar-icon" aria-hidden="true">▥</span>
              <span>Outline</span>
              <span className="outline-page-count">
                ~{scriptPageCount} script page{scriptPageCount === 1 ? "" : "s"} · planned through page {pageCount}
              </span>
            </div>
            <div className="outline-toolbar-controls">
              <div className="outline-actions">
                <span className="outline-help">
                  Drag blank space to pan · drag markers to move · wheel to resize · double-click a page to jump
                </span>
                <button
                  className={`button send-outline${canSendOutlineToScript ? " button-primary" : ""}`}
                  disabled={document.outline.filter((marker) => marker.level === "scene").length === 0}
                  onClick={sendOutlineToScript}
                  title="Add planned scenes and apply their outline order to the screenplay"
                >
                  <span aria-hidden="true">↳</span> Send to Script
                  {unsentScenes > 0 && <span className="unsent-count">{unsentScenes}</span>}
                </button>
              </div>
              <button
                aria-expanded={!outlineCollapsed}
                aria-label={outlineCollapsed ? "Expand timeline" : "Minimize timeline"}
                className="outline-collapse-button"
                onClick={() => setOutlineCollapsed((collapsed) => !collapsed)}
                title={outlineCollapsed ? "Expand timeline" : "Minimize timeline"}
                type="button"
              >
                <span aria-hidden="true">{outlineCollapsed ? "▾" : "▴"}</span>
              </button>
            </div>
          </div>

          <div className="outline-board">
            <div className="outline-labels" style={{ gridTemplateRows: outlineGridTemplateRows }}>
              <div className="outline-row-label page-label">PAGE</div>
              {OUTLINE_ROWS.map((row) => (
                <div
                  className={`outline-row-label label-${row.level}${collapsedOutlineLevels.includes(row.level) ? " group-collapsed" : ""}`}
                  key={row.level}
                >
                  <span>{row.label}</span>
                  <div className="outline-group-controls">
                    <button
                      aria-expanded={!collapsedOutlineLevels.includes(row.level)}
                      aria-label={`${collapsedOutlineLevels.includes(row.level) ? "Expand" : "Collapse"} ${row.label}`}
                      className="outline-group-toggle"
                      onClick={() => setCollapsedOutlineLevels((current) =>
                        current.includes(row.level)
                          ? current.filter((level) => level !== row.level)
                          : [...current, row.level],
                      )}
                      title={`${collapsedOutlineLevels.includes(row.level) ? "Expand" : "Collapse"} ${row.label}`}
                      type="button"
                    >{collapsedOutlineLevels.includes(row.level) ? "▸" : "▾"}</button>
                    {!collapsedOutlineLevels.includes(row.level) && (
                      <button
                        aria-label={`Add ${row.level}`}
                        className="add-outline-marker"
                        onClick={() => addOutlineMarker(row.level)}
                        title={`Add ${row.level}`}
                        type="button"
                      >
                        +
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <div className="outline-row-label script-label">SCRIPT</div>
            </div>

            <div
              className={`outline-scroll${timelinePanning ? " panning" : ""}`}
              ref={outlineScrollRef}
              onPointerDown={handleTimelinePointerDown}
              onPointerMove={handleTimelinePointerMove}
              onPointerUp={handleTimelinePointerUp}
              onPointerCancel={handleTimelinePointerUp}
              onScroll={(event) => {
                timelineScrollLeft.current = event.currentTarget.scrollLeft;
                timelineScrollTop.current = event.currentTarget.scrollTop;
                saveProjectViewSettings(viewProjectId, {
                  scriptFontSize,
                  scriptZoom,
                  scriptZoomCustomized,
                  timelinePageWidth,
                  timelineManuallyZoomed: timelineManuallyZoomed.current,
                  timelineScrollLeft: timelineScrollLeft.current,
                  timelineScrollTop: timelineScrollTop.current,
                  editorScrollLeft: editorScrollPosition.current.left,
                  editorScrollTop: editorScrollPosition.current.top,
                });
              }}
            >
              <div
                className="outline-track"
                style={{
                  width: `${pageCount * timelinePageWidth}px`,
                  gridTemplateRows: outlineGridTemplateRows,
                }}
              >
                <div className="page-ruler" aria-label={`Approximate script page allocation, current page ${currentPage}`}>
                  {Array.from({ length: pageCount }, (_, index) => index + 1).map((page) => (
                    <button
                      aria-current={currentPage === page ? "page" : undefined}
                      className={`page-tick${currentPage === page ? " current" : ""}`}
                      key={page}
                      onClick={() => navigatePage(page)}
                      title={`Jump to approximately script page ${page}`}
                    >
                      {page}
                    </button>
                  ))}
                </div>

                {OUTLINE_ROWS.map((row) => (
                  <div
                    aria-label={`${row.label} markers${collapsedOutlineLevels.includes(row.level) ? ", collapsed" : ""}`}
                    className={`outline-lane lane-${row.level}${collapsedOutlineLevels.includes(row.level) ? " group-collapsed" : ""}`}
                    key={row.level}
                    onDoubleClick={(event) => {
                      if (event.target instanceof Element && event.target.closest(".outline-marker")) {
                        return;
                      }
                      const page = Math.floor(
                        (event.clientX - event.currentTarget.getBoundingClientRect().left) / timelinePageWidth,
                      ) + 1;
                      if (page <= pageCount) navigatePage(page);
                    }}
                  >
                    {collapsedOutlineLevels.includes(row.level) ? (
                      <span className="outline-collapsed-label">{row.label} collapsed</span>
                    ) : document.outline
                      .filter((marker) => marker.level === row.level)
                      .map((marker) => (
                        <button
                          aria-label={`${marker.title}, page ${marker.startPage}, ${marker.pageLength} pages`}
                          aria-pressed={allTimelineMarkersSelected || selectedMarkerId === marker.id}
                          className={`outline-marker${allTimelineMarkersSelected || selectedMarkerId === marker.id ? " selected" : ""}`}
                          key={marker.id}
                          onPointerDown={(event) => handleMarkerPointerDown(event, marker)}
                          onPointerMove={handleMarkerPointerMove}
                          onPointerUp={handleMarkerPointerUp}
                          onPointerCancel={handleMarkerPointerUp}
                          onClick={() => {
                            if (draggedMarkerClick.current) {
                              draggedMarkerClick.current = false;
                              return;
                            }
                            navigateToMarker(marker);
                          }}
                          onKeyDown={(event) => {
                            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                            event.preventDefault();
                            updateOutline((markers) =>
                              moveOutlineMarker(
                                markers,
                                marker.id,
                                marker.startPage + (event.key === "ArrowRight" ? 1 : -1),
                              ),
                            );
                          }}
                          style={{
                            left: `${(marker.startPage - 1) * timelinePageWidth + Math.min(4, timelinePageWidth / 4)}px`,
                            width: `${Math.max(1, marker.pageLength * timelinePageWidth - Math.min(8, timelinePageWidth / 2))}px`,
                            backgroundColor: marker.color,
                          }}
                          title={`${marker.title} · pages ${marker.startPage}–${marker.startPage + marker.pageLength - 1}`}
                        >
                          <span className="marker-title">{marker.title || `Untitled ${row.level}`}</span>
                          {marker.description && row.level !== "act" && (
                            <span className="marker-description">{marker.description}</span>
                          )}
                          <span
                            aria-hidden="true"
                            className="marker-resize-handle"
                            title="Drag to change page allocation"
                          />
                        </button>
                      ))}
                  </div>
                ))}

                <div className="script-overview" aria-label="Approximate screenplay scene positions">
                  {scriptScenes.map(({ block, page, indexOnPage, summary }) => {
                    const countOnPage = scriptSceneCountsByPage[page] ?? 1;
                    const slotWidth = timelinePageWidth / countOnPage;
                    const marker = document.outline.find(
                      (candidate) => candidate.scriptBlockId === block.id,
                    );
                    return (
                      <button
                        aria-label={`Jump to ${block.text || "untitled scene"}, approximately page ${page}`}
                        aria-pressed={allTimelineMarkersSelected}
                        className={`script-scene-marker${allTimelineMarkersSelected ? " selected" : ""}`}
                        key={block.id}
                        onClick={() => {
                          setCurrentPage(page);
                          selectScene(block.id);
                        }}
                        onDoubleClick={() => selectScene(block.id)}
                        style={{
                          left: `${(page - 1) * timelinePageWidth + indexOnPage * slotWidth}px`,
                          width: `${Math.max(1, slotWidth - Math.min(2, slotWidth / 2))}px`,
                          backgroundColor: marker?.color ?? "#8f969a",
                        }}
                        title={`${block.text || "Untitled scene"} · approximately page ${page}${summary ? ` · ${summary}` : ""}`}
                      >
                        <span>{block.text || "Scene"}</span>
                      </button>
                    );
                  })}
                  {scriptScenes.length === 0 && (
                    <span className="script-empty">No screenplay scenes yet</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {selectedMarker ? (
            <div className="outline-inspector">
              <div className="inspector-section-title">
                <span className="inspector-color" style={{ backgroundColor: selectedMarker.color }} />
                <span>{selectedMarker.level} details</span>
              </div>
              <label className="inspector-field title-field">
                <span>Title</span>
                <input
                  aria-label="Outline marker title"
                  value={selectedMarker.title}
                  onChange={(event) => updateMarker(selectedMarker.id, { title: event.target.value })}
                />
              </label>
              {selectedMarker.level === "scene" && (
                <label className="inspector-field description-field">
                  <span>Beat / summary</span>
                  <input
                    aria-label="Scene beat or summary"
                    value={selectedMarker.description}
                    onChange={(event) =>
                      updateMarker(selectedMarker.id, { description: event.target.value })
                    }
                    placeholder="What changes in this scene?"
                  />
                </label>
              )}
              {selectedMarker.level !== "act" && (
                <label className="inspector-field parent-field">
                  <span>Belongs to</span>
                  <select
                    aria-label="Outline parent"
                    value={selectedMarker.parentId ?? ""}
                    onChange={(event) =>
                      updateOutline((markers) =>
                        reparentOutlineMarker(markers, selectedMarker.id, event.target.value || undefined),
                      )
                    }
                  >
                    <option value="">No parent</option>
                    {document.outline
                      .filter(
                        (marker) =>
                          marker.level === (selectedMarker.level === "sequence" ? "act" : "sequence"),
                      )
                      .map((marker) => (
                        <option key={marker.id} value={marker.id}>
                          {marker.title}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label className="inspector-color" title="Marker color">
                <span>Color</span>
                <input
                  aria-label="Outline marker color"
                  type="color"
                  value={selectedMarker.color}
                  onChange={(event) => updateMarker(selectedMarker.id, { color: event.target.value })}
                />
              </label>
              <span className="inspector-allocation">
                {formatMarkerAllocation(selectedMarker)}
              </span>
              <button
                className="delete-marker"
                onClick={() => {
                  updateOutline((markers) => deleteOutlineMarker(markers, selectedMarker.id));
                  setSelectedMarkerId(undefined);
                }}
              >
                Remove
              </button>
            </div>
          ) : (
            <p className="outline-empty-inspector">
              Select a marker to edit it. Acts and sequences are planning guides; scene markers are sent to the script.
            </p>
          )}
          <div
            aria-label="Resize timeline height"
            aria-orientation="horizontal"
            className="panel-resize-handle timeline-resize-handle"
            onPointerDown={(event) => startPanelResize("timeline", event)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
              event.preventDefault();
              setLayoutSizes((current) => ({
                ...current,
                timelineHeight: Math.max(
                  190,
                  Math.min(window.innerHeight - 280, 640, outlinePanelHeight + (event.key === "ArrowDown" ? 10 : -10)),
                ),
              }));
            }}
            role="separator"
            tabIndex={0}
            title="Drag to resize the timeline"
          />
        </section>}

        <div className={`workspace-main mode-${workspaceMode}`}>
          {navigatorVisible && !focusMode && (
            <aside className="sidebar navigator-panel" style={{ "--navigator-width": `${navigatorWidth}px` } as CSSProperties}>
              <div className="navigator-heading">
                <strong>NAVIGATOR</strong>
                <button aria-label="Hide Navigator" title="Hide Navigator" onClick={() => setNavigatorVisible(false)}>×</button>
              </div>
              <div
                className="navigator-tabs"
                role="tablist"
                aria-label="Navigator sections"
              >
                {(["Script", "Characters", "ScriptNotes", "Tags"] as const).map((tab) => (
                  <button
                    aria-selected={navigatorTab === tab}
                    className={`navigator-section-tab${navigatorTab === tab ? " active" : ""}`}
                    key={tab}
                    onClick={() => setNavigatorTab(tab)}
                    role="tab"
                    type="button"
                  >
                    {tab === "ScriptNotes" ? "Notes" : tab}
                  </button>
                ))}
              </div>
              <div className="navigator-content">
                {navigatorTab === "Script" && (
                  <>
                    <div className="navigator-subheading"><span>SCENES</span><span>{scenes.length}</span></div>
                    <nav aria-label="Scene navigation" className="scene-list">
                      {scenes.map((scene, index) => (
                        <div className={`scene-entry${activeSceneId === scene.id ? " active" : ""}`} key={scene.id}>
                          {renamingSceneId === scene.id ? (
                            <form
                              className="scene-rename-form"
                              onSubmit={(event) => {
                                event.preventDefault();
                                updateBlock(scene.id, { text: sceneNameDraft });
                                setRenamingSceneId(undefined);
                              }}
                            >
                              <input
                                aria-label={`Rename scene ${index + 1}`}
                                autoFocus
                                value={sceneNameDraft}
                                onChange={(event) => setSceneNameDraft(event.target.value)}
                              />
                              <button aria-label="Save scene name" title="Save name" type="submit">✓</button>
                              <button aria-label="Cancel scene rename" onClick={() => setRenamingSceneId(undefined)} title="Cancel" type="button">×</button>
                            </form>
                          ) : (
                            <>
                              <button
                                className="scene-link"
                                onClick={() => selectScene(scene.id)}
                                title={scene.text || "Untitled scene"}
                                type="button"
                              >
                                <span className="scene-number">{String(index + 1).padStart(2, "0")}</span>
                                <span className="scene-name">{scene.text || "Untitled scene"}</span>
                              </button>
                              <button
                                aria-label={`Rename scene ${index + 1}`}
                                className="scene-rename-button"
                                onClick={() => {
                                  setRenamingSceneId(scene.id);
                                  setSceneNameDraft(scene.text);
                                }}
                                title="Rename scene"
                                type="button"
                              >✎</button>
                            </>
                          )}
                        </div>
                      ))}
                      {scenes.length === 0 && <p className="empty-sidebar">Scene headings will appear here.</p>}
                    </nav>
                  </>
                )}
                {navigatorTab === "Characters" && (
                  <>
                    <div className="navigator-subheading"><span>CHARACTERS</span><span>{Object.keys(characterStats).length}</span></div>
                    <div className="character-list">
                      {Object.entries(characterStats).sort(([left], [right]) => left.localeCompare(right)).map(([name, count]) => (
                        <div className="character-entry" key={name}>
                          {renamingCharacter === name ? (
                            <form className="character-rename-form" onSubmit={renameCharacter}>
                              <input
                                aria-label={`New name for ${name}`}
                                autoFocus
                                value={characterNameDraft}
                                onChange={(event) => setCharacterNameDraft(event.target.value)}
                              />
                              <button aria-label={`Save new name for ${name}`} title="Save name" type="submit">✓</button>
                              <button aria-label="Cancel character rename" onClick={() => setRenamingCharacter(undefined)} title="Cancel" type="button">×</button>
                            </form>
                          ) : (
                            <>
                              <button className="character-entry-main" onClick={() => {
                                const cue = document.blocks.find((block) => block.type === "character" && block.text.trim().toUpperCase() === name);
                                if (cue) selectScene(cue.id);
                                setWorkspaceMode("script");
                              }}>
                                <span className="character-avatar">{name.slice(0, 1)}</span><span className="character-entry-name">{name}</span>
                              </button>
                              <small>{count} {count === 1 ? "cue" : "cues"}</small>
                              <button
                                aria-label={`Rename ${name}`}
                                className="character-rename-button"
                                onClick={() => {
                                  setRenamingCharacter(name);
                                  setCharacterNameDraft(name);
                                }}
                                title={`Rename ${name} everywhere`}
                                type="button"
                              >✎</button>
                            </>
                          )}
                        </div>
                      ))}
                      {Object.keys(characterStats).length === 0 && <p className="empty-sidebar">Character cues will be listed here.</p>}
                    </div>
                  </>
                )}
                {navigatorTab === "ScriptNotes" && (
                  <>
                    <div className="navigator-subheading"><span>SCRIPTNOTES</span><button onClick={() => addScriptNote(activeSceneId)}>＋ Add note</button></div>
                    <div className="notes-list">
                      {notes.map((note) => (
                        <article className="navigator-note" key={note.id}>
                          <button className="note-anchor" onClick={() => { selectScene(note.blockId); setWorkspaceMode("script"); }}>
                            {document.blocks.find((block) => block.id === note.blockId)?.text || "Screenplay note"}
                          </button>
                          <textarea aria-label="ScriptNote text" value={note.text} placeholder="Write a note…" onChange={(event) => setNotes((current) => current.map((item) => item.id === note.id ? { ...item, text: event.target.value } : item))} />
                          <button className="note-delete" aria-label="Delete ScriptNote" onClick={() => setNotes((current) => current.filter((item) => item.id !== note.id))}>Delete</button>
                        </article>
                      ))}
                      {notes.length === 0 && <p className="empty-sidebar">Attach notes to a screenplay element as you revise.</p>}
                    </div>
                  </>
                )}
                {navigatorTab === "Tags" && (
                  <>
                    <div className="navigator-subheading"><span>PRODUCTION TAGS</span></div>
                    <div className="tag-list">
                      {tags.map((tag) => <button key={tag} onClick={() => setNewTag(tag)}><span>◆</span>{tag}<small>+</small></button>)}
                    </div>
                    <form className="add-tag-form" onSubmit={(event) => {
                      event.preventDefault();
                      const tag = newTag.trim();
                      if (tag && !tags.includes(tag)) setTags((current) => [...current, tag]);
                      setNewTag("");
                    }}>
                      <input aria-label="New production tag" value={newTag} onChange={(event) => setNewTag(event.target.value)} placeholder="Add a tag…" />
                      <button type="submit">Add</button>
                    </form>
                  </>
                )}
              </div>
              <div className="sidebar-footer">
                <span className="keyboard-hint">TIP</span>
                <p>Tab changes elements. Enter adds the next element.</p>
              </div>
            </aside>
          )}
          {navigatorVisible && !focusMode && (
            <div
              aria-label="Resize navigator width"
              aria-orientation="vertical"
              className="panel-resize-handle navigator-resize-handle"
              onPointerDown={(event) => startPanelResize("navigator", event)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                setLayoutSizes((current) => ({
                  ...current,
                  navigatorWidth: Math.max(
                    160,
                    Math.min(window.innerWidth - 400, 520, navigatorWidth + (event.key === "ArrowRight" ? 10 : -10)),
                  ),
                }));
              }}
              role="separator"
              tabIndex={0}
              title="Drag to resize the navigator"
            />
          )}

          <main className="editor-area">
            {workspaceMode === "script" && (
              <>
                <div className="editor-toolbar">
                  <div className="element-tools">
                    {ELEMENT_TYPES.map((type) => (
                      <button className="tool-button" key={type} onClick={() => addBlock(type)}>
                        <span aria-hidden="true">{type === "scene-heading" ? "▰" : type === "action" ? "¶" : type === "character" ? "◉" : type === "dialogue" ? "↳" : type === "parenthetical" ? "( )" : type === "transition" ? "→" : "◎"}</span>
                        {ELEMENT_LABELS[type]}
                      </button>
                    ))}
                    <div className="script-font-size-control">
                      <div className="font-size-heading">
                        <span className="font-size-icon" aria-hidden="true">A</span>
                        <span className="font-size-label">Text size</span>
                      </div>
                      <div className="font-size-options">
                        <select
                          data-preserve-script-selection
                          aria-label="Selected element and new writing font size"
                          title="Sets the selected element's size and the default for new elements"
                          value={
                            customFontSizeOpen ||
                            activeScriptFontSize < 11 ||
                            activeScriptFontSize > 20
                              ? "custom"
                              : activeScriptFontSize
                          }
                          onPointerDownCapture={captureFontSizeTextSelection}
                          onChange={(event) => {
                            if (event.target.value === "custom") {
                              setCustomFontSizeOpen(true);
                              return;
                            }
                            setCustomFontSizeOpen(false);
                            applyScriptFontSizeAndRestoreSelection(Number(event.target.value));
                          }}
                        >
                          {Array.from({ length: 10 }, (_, index) => index + 11).map((size) => (
                            <option key={size} value={size}>{size} px</option>
                          ))}
                          <option value="custom">Custom size…</option>
                        </select>
                        {(customFontSizeOpen ||
                          activeScriptFontSize < 11 ||
                          activeScriptFontSize > 20) && (
                          <label className="font-size-custom">
                            <span>Custom</span>
                            <input
                              key={activeScriptFontSize}
                              aria-label="Custom script font size in pixels"
                              data-preserve-script-selection
                              defaultValue={activeScriptFontSize}
                              max={MAX_SCRIPT_FONT_SIZE}
                              min={MIN_SCRIPT_FONT_SIZE}
                              onBlur={(event) => {
                                const input = event.currentTarget;
                                const nextFontSize = Number(input.value);
                                if (
                                  !input.value ||
                                  !input.validity.valid ||
                                  !Number.isInteger(nextFontSize)
                                ) {
                                  setLoadError(
                                    `Enter a whole-number font size from ${MIN_SCRIPT_FONT_SIZE} to ${MAX_SCRIPT_FONT_SIZE} px.`,
                                  );
                                  input.value = String(activeScriptFontSize);
                                  return;
                                }
                                setLoadError(undefined);
                                setCustomFontSizeOpen(
                                  nextFontSize < 11 || nextFontSize > 20,
                                );
                                if (nextFontSize !== activeScriptFontSize) {
                                  applyScriptFontSizeAndRestoreSelection(nextFontSize);
                                }
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  event.currentTarget.blur();
                                } else if (event.key === "Escape") {
                                  event.currentTarget.value = String(activeScriptFontSize);
                                  event.currentTarget.blur();
                                }
                              }}
                              onPointerDownCapture={captureFontSizeTextSelection}
                              step={1}
                              title={`Custom font size (${MIN_SCRIPT_FONT_SIZE}–${MAX_SCRIPT_FONT_SIZE} px)`}
                              type="number"
                            />
                          </label>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="editor-toolbar-meta">
                    <button
                      aria-label="Undo"
                      className="editor-formatting-button editor-history-button"
                      disabled={!historyAvailability.undo}
                      onClick={undoEdit}
                      title={`Undo (${IS_MACOS ? "Cmd+Z" : "Ctrl+Z"})`}
                      type="button"
                    >
                      <span aria-hidden="true" className="editor-history-icon">↶</span>
                      <span>Undo</span>
                    </button>
                    <button
                      aria-label="Redo"
                      className="editor-formatting-button editor-history-button"
                      disabled={!historyAvailability.redo}
                      onClick={redoEdit}
                      title={`Redo (${IS_MACOS ? "Cmd+Shift+Z" : "Ctrl+Y"})`}
                      type="button"
                    >
                      <span aria-hidden="true" className="editor-history-icon">↷</span>
                      <span>Redo</span>
                    </button>
                    <button
                      aria-label="Edit page formatting"
                      className="editor-formatting-button"
                      onClick={() => setWorkspaceMode("formatting")}
                      title="Edit page formatting"
                      type="button"
                    ><span aria-hidden="true">⚙</span><span>Edit formatting</span></button>
                    <span className="page-indicator">Page {currentPage} of ~{scriptPageCount}</span>
                  </div>
                </div>
                <div
                  aria-label="Screenplay editor"
                  className={`editor-scroll${scriptTextSelected ? " script-text-selected" : ""}`}
                  style={{ gap: `${20 * scriptZoom / 100}px` }}
                  tabIndex={0}
                  onFocus={(event) => {
                    if (event.target !== event.currentTarget) return;
                    focusedScriptBlockId.current = undefined;
                    setSelectedScriptBlockId(undefined);
                    setSelectedImageId(undefined);
                  }}
                  onCopy={handleScriptCopy}
                  onCut={handleScriptCut}
                  onScroll={(event) => {
                    editorScrollPosition.current = {
                      left: event.currentTarget.scrollLeft,
                      top: event.currentTarget.scrollTop,
                    };
                    saveProjectViewSettings(viewProjectId, {
                      scriptFontSize,
                      scriptZoom,
                      scriptZoomCustomized,
                      timelinePageWidth,
                      timelineManuallyZoomed: timelineManuallyZoomed.current,
                      timelineScrollLeft: timelineScrollLeft.current,
                      timelineScrollTop: timelineScrollTop.current,
                      editorScrollLeft: editorScrollPosition.current.left,
                      editorScrollTop: editorScrollPosition.current.top,
                    });
                  }}
                  ref={editorScrollRef}
                >
                  {scriptPages.map(({ page, actTitle, blocks }) => (
                    <article className={`script-page${pageMargins.topRemoved ? " top-margin-removed" : ""}${pageMargins.bottomRemoved ? " bottom-margin-removed" : ""}`} id={`script-page-${page}`} aria-label={`Screenplay page ${page}`} key={page} style={{ fontSize: `${scriptFontSize}px`, fontFamily: PAGE_FONT_FAMILIES[pageFormatting.font], transform: `scale(${scriptZoom / 100})` }}>
                      <div
                        className="page-header"
                        style={{
                          borderBottom: pageRuleBorder(
                            pageFormatting.headerLineStyle,
                            pageFormatting.lineWidth,
                            pageFormatting.lineColor,
                          ),
                        }}
                      >
                        <span>{formatPageCorner(pageFormatting.corners.topLeft, document.title, actTitle, page)}</span>
                        <span>{formatPageCorner(pageFormatting.corners.topRight, document.title, actTitle, page)}</span>
                      </div>
                      <section className="script-content" aria-label={`Screenplay content, page ${page}`}>
                        {(() => {
                          const visibleBlocks = blocks.filter(
                            (block) => !pageFormatting.hiddenElements.includes(block.type),
                          );
                          const gridPositions = getScriptBlockGridPositions(visibleBlocks);
                          return visibleBlocks.map((block) => {
                          const index = blockIndices.get(block.id) ?? 0;
                          const gridPosition = gridPositions.get(block.id);
                          const autocompleteSuggestions =
                            autocompleteBlockId === block.id
                              ? getAutocompleteSuggestions(block, document.blocks)
                              : [];
                          return (
                            <div
                              className={`script-block block-${block.type}${block.bold ? " block-bold" : ""}${block.italic ? " block-italic" : ""}${block.underlined ? " block-underlined" : ""}${block.dualDialogueGroupId ? ` dual-dialogue-column-${block.dualDialogueColumn}` : ""}`}
                              id={block.id}
                              key={block.id}
                              style={{
                                fontSize: `${block.fontSize ?? scriptFontSize}px`,
                                gridColumn: gridPosition?.column,
                                gridRow: gridPosition?.row,
                              }}
                              onDragOver={(event) => handleScriptBlockDragOver(event, block.id)}
                              onDrop={(event) => handleScriptBlockDrop(event, block.id)}
                              onContextMenu={(event) => openScriptContextMenu(event, block)}
                            >
                              <span className="line-number">{String(index + 1).padStart(2, "0")}</span>
                              {block.type !== "image" && (
                                <select
                                  aria-label={`Element type for line ${index + 1}`}
                                  className="element-select"
                                  value={block.type}
                                  onChange={(event) => {
                                    if (isElementType(event.target.value)) updateBlock(block.id, { type: event.target.value });
                                  }}
                                >
                                  {ELEMENT_TYPES.map((type) => <option key={type} value={type}>{ELEMENT_LABELS[type]}</option>)}
                                </select>
                              )}
                              {block.type === "image" ? (
                                <figure
                                  aria-label={`Image: ${block.text}. Use Control or Command+C to copy, X to cut, and the move buttons to reposition.`}
                                  className={`script-image-content${selectedImageId === block.id ? " selected" : ""}`}
                                  draggable
                                  onDragStart={(event) => {
                                    draggedImageId.current = block.id;
                                    event.dataTransfer.effectAllowed = "move";
                                    event.dataTransfer.setData("text/plain", block.id);
                                  }}
                                  onDragEnd={() => {
                                    draggedImageId.current = undefined;
                                  }}
                                  onClick={() => {
                                    focusedScriptBlockId.current = block.id;
                                    setSelectedScriptBlockId(undefined);
                                    verticalCaretColumn.current = undefined;
                                    setCurrentPage(page);
                                    setSelectedImageId(block.id);
                                  }}
                                  onFocus={() => {
                                    focusedScriptBlockId.current = block.id;
                                    setSelectedScriptBlockId(undefined);
                                    setCurrentPage(page);
                                    setSelectedImageId(block.id);
                                  }}
                                  onKeyDown={(event) => {
                                    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
                                      event.preventDefault();
                                      moveImage(block.id, event.key === "ArrowUp" ? -1 : 1);
                                    } else if (
                                      !event.altKey &&
                                      !event.ctrlKey &&
                                      !event.metaKey &&
                                      !event.shiftKey &&
                                      ["ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"].includes(event.key)
                                    ) {
                                      event.preventDefault();
                                      const direction: -1 | 1 = event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1;
                                      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                                        verticalCaretColumn.current = undefined;
                                      }
                                      focusAdjacentScriptBlock(
                                        block.id,
                                        direction,
                                        event.key === "ArrowUp" || event.key === "ArrowDown"
                                          ? "column"
                                          : direction < 0
                                            ? "end"
                                            : "start",
                                      );
                                    } else if (event.key === "Delete" || event.key === "Backspace") {
                                      event.preventDefault();
                                      removeBlock(block.id);
                                    }
                                  }}
                                  tabIndex={0}
                                >
                                  <img alt={block.text} src={block.imageData} title={block.text} />
                                  <figcaption>{block.text}</figcaption>
                                  <div className="image-actions" aria-label="Image actions">
                                    <button
                                      aria-label="Move image up"
                                      disabled={index === 0}
                                      onClick={() => moveImage(block.id, -1)}
                                      title="Move image up"
                                      type="button"
                                    >↑</button>
                                    <button
                                      aria-label="Move image down"
                                      disabled={index === document.blocks.length - 1}
                                      onClick={() => moveImage(block.id, 1)}
                                      title="Move image down"
                                      type="button"
                                    >↓</button>
                                    <button aria-label="Copy image" onClick={() => copyImage(block)} title="Copy image" type="button">Copy</button>
                                    <button aria-label="Cut image" onClick={() => copyImage(block, true)} title="Cut image" type="button">Cut</button>
                                  </div>
                                </figure>
                              ) : (
                                <>
                                  <textarea
                                    aria-label={`${ELEMENT_LABELS[block.type]} ${index + 1}`}
                                    aria-keyshortcuts="Control+B Control+U Control+I Meta+B Meta+U Meta+I Control+D Control+Shift+D Meta+D Meta+Shift+D"
                                    aria-autocomplete={
                                      block.type === "character" || block.type === "scene-heading"
                                        ? "list"
                                        : undefined
                                    }
                                    aria-controls={
                                      autocompleteSuggestions.length
                                        ? `autocomplete-list-${block.id}`
                                        : undefined
                                    }
                                    aria-expanded={autocompleteSuggestions.length > 0}
                                    aria-activedescendant={
                                      autocompleteSuggestions.length
                                        ? `autocomplete-option-${block.id}-${autocompleteActiveIndex}`
                                        : undefined
                                    }
                                    data-block-id={block.id}
                                    rows={Math.max(1, block.text.split("\n").length)}
                                    value={block.text}
                                    placeholder={blockPlaceholder(block.type)}
                                    onFocus={() => {
                                      setCurrentPage(page);
                                      focusedScriptBlockId.current = block.id;
                                      setSelectedScriptBlockId(block.id);
                                      setSelectedImageId(undefined);
                                      setAutocompleteBlockId(block.id);
                                      setAutocompleteActiveIndex(0);
                                    }}
                                    onBlur={() => {
                                      setAutocompleteBlockId((current) =>
                                        current === block.id ? undefined : current,
                                      );
                                    }}
                                    onClick={() => {
                                      verticalCaretColumn.current = undefined;
                                    }}
                                    onChange={(event) => {
                                      allScriptTextSelected.current = false;
                                      setScriptTextSelected(false);
                                      updateBlock(block.id, { text: event.target.value });
                                      if (
                                        block.type === "character" ||
                                        block.type === "scene-heading"
                                      ) {
                                        setAutocompleteBlockId(block.id);
                                        setAutocompleteActiveIndex(0);
                                      }
                                    }}
                                    onKeyDown={(event) => {
                                      if (
                                        handleAutocompleteKeyDown(
                                          event,
                                          block,
                                          autocompleteSuggestions,
                                        )
                                      ) {
                                        return;
                                      }
                                      handleBlockKeyDown(event, block);
                                    }}
                                  />
                                  {autocompleteSuggestions.length > 0 && (
                                    <div
                                      className="autocomplete-suggestions"
                                      id={`autocomplete-list-${block.id}`}
                                      role="listbox"
                                      aria-label={
                                        block.type === "character"
                                          ? "Character name suggestions"
                                          : "Scene heading suggestions"
                                      }
                                    >
                                      {autocompleteSuggestions.map((suggestion, suggestionIndex) => (
                                        <button
                                          aria-selected={suggestionIndex === autocompleteActiveIndex}
                                          className={
                                            suggestionIndex === autocompleteActiveIndex
                                              ? "active"
                                              : ""
                                          }
                                          id={`autocomplete-option-${block.id}-${suggestionIndex}`}
                                          key={suggestion}
                                          onClick={() =>
                                            acceptAutocompleteSuggestion(block, suggestion)
                                          }
                                          onMouseDown={(event) => event.preventDefault()}
                                          role="option"
                                          type="button"
                                        >
                                          {suggestion}
                                        </button>
                                      ))}
                                      <span className="autocomplete-hint">
                                        Use ↑ ↓ and Enter
                                      </span>
                                    </div>
                                  )}
                                  <div className="print-block-text">{block.text}</div>
                                </>
                              )}
                              <button aria-label={`Add note to line ${index + 1}`} className="add-note-block" title="Add ScriptNote" onClick={() => addScriptNote(block.id)}>▧</button>
                              <button aria-label={`Remove ${ELEMENT_LABELS[block.type].toLowerCase()} ${index + 1}`} className="remove-block" onClick={() => removeBlock(block.id)} title="Remove element">×</button>
                            </div>
                          );
                          });
                        })()}
                        {page === scriptPages.length && <button className="add-line" onClick={() => addBlock("action")}><span aria-hidden="true">＋</span> Add action</button>}
                      </section>
                      <footer
                        className="page-footer"
                        style={{
                          borderTop: pageRuleBorder(
                            pageFormatting.footerLineStyle,
                            pageFormatting.lineWidth,
                            pageFormatting.lineColor,
                          ),
                        }}
                      >
                        <span>{formatPageCorner(pageFormatting.corners.bottomLeft, document.title, actTitle, page)}</span>
                        <span>{formatPageCorner(pageFormatting.corners.bottomRight, document.title, actTitle, page)}</span>
                      </footer>
                    </article>
                  ))}
                </div>
              </>
            )}

            {workspaceMode === "scene" && (
              <div className="scene-view">
                <div className="view-heading"><div><small>SCENE VIEW</small><h1>Script scenes</h1></div><button className="button button-primary" onClick={() => addBlock("scene-heading")}>＋ New scene</button></div>
                {sceneGroups.map((scene) => (
                  <article className="scene-view-card" key={scene.block.id}>
                    <header><span>SCENE {String(scene.index + 1).padStart(2, "0")} · PAGE {scene.page}</span><button onClick={() => { setWorkspaceMode("script"); selectScene(scene.block.id); }}>Open in script ↗</button></header>
                    <h2>{scene.block.text || "Untitled scene"}</h2><p>{scene.summary || "No action summary yet."}</p>
                    <div>{scene.blocks.length} elements <button onClick={() => addScriptNote(scene.block.id)}>＋ ScriptNote</button></div>
                  </article>
                ))}
              </div>
            )}

            {workspaceMode === "beats" && (
              <div className="beats-view">
                <div className="view-heading"><div><small>STORY DEVELOPMENT</small><h1>Beat Board</h1><p>Collect story moments and arrange your ideas.</p></div><button className="button button-primary view-action-button" onClick={addBeat}>＋ New beat</button></div>
                <div className="beat-board">
                  {beats.map((beat, index) => (
                    <article className="beat-card" key={beat.id} style={{ backgroundColor: beat.color }}>
                      <div className="beat-card-top"><span>BEAT {String(index + 1).padStart(2, "0")}</span><div><button aria-label="Move beat earlier" disabled={index === 0} onClick={() => moveBeat(beat.id, -1)}>↑</button><button aria-label="Move beat later" disabled={index === beats.length - 1} onClick={() => moveBeat(beat.id, 1)}>↓</button><button aria-label="Delete beat" onClick={() => setBeats((current) => current.filter((item) => item.id !== beat.id))}>×</button></div></div>
                      <input aria-label="Beat title" value={beat.title} onChange={(event) => setBeats((current) => current.map((item) => item.id === beat.id ? { ...item, title: event.target.value } : item))} />
                      <textarea aria-label="Beat description" value={beat.body} placeholder="Describe this story moment…" onChange={(event) => setBeats((current) => current.map((item) => item.id === beat.id ? { ...item, body: event.target.value } : item))} />
                      <div className="beat-card-bottom">
                        <select aria-label="Beat color" value={beat.color} onChange={(event) => setBeats((current) => current.map((item) => item.id === beat.id ? { ...item, color: event.target.value } : item))}>
                          {BEAT_COLORS.map((color, colorIndex) => <option key={color} value={color}>{["Gold", "Rose", "Blue", "Green", "Violet"][colorIndex]}</option>)}
                        </select>
                        <select aria-label="Linked screenplay scene" value={beat.sceneBlockId ?? ""} onChange={(event) => setBeats((current) => current.map((item) => item.id === beat.id ? { ...item, sceneBlockId: event.target.value || undefined } : item))}>
                          <option value="">Link to scene…</option>
                          {scenes.map((scene, sceneIndex) => <option key={scene.id} value={scene.id}>{String(sceneIndex + 1).padStart(2, "0")} · {scene.text || "Untitled scene"}</option>)}
                        </select>
                        {beat.sceneBlockId && scenes.some((scene) => scene.id === beat.sceneBlockId) && (
                          <button title="Open linked scene" onClick={() => {
                            const linkedScene = scenes.find((scene) => scene.id === beat.sceneBlockId);
                            if (linkedScene) {
                              setWorkspaceMode("script");
                              selectScene(linkedScene.id);
                            }
                          }}>Open ↗</button>
                        )}
                      </div>
                    </article>
                  ))}
                  <button className="add-beat-card" onClick={addBeat}>＋<span>Add a beat</span></button>
                </div>
              </div>
            )}

            {workspaceMode === "cards" && (
              <div className="index-cards-view">
                <div className="view-heading"><div><small>SCENE ORGANIZATION</small><h1>Index Cards</h1><p>Review and reorder scenes in your screenplay.</p></div><button className="button button-quiet view-action-button" onClick={() => setWorkspaceMode("script")}>Script View</button></div>
                <div className="index-card-grid">
                  {sceneGroups.map((scene) => (
                    <article className="index-card" key={scene.block.id}>
                      <header><span>SCENE {String(scene.index + 1).padStart(2, "0")} · PAGE {scene.page}</span><div><button aria-label="Move scene earlier" disabled={scene.index === 0} onClick={() => moveScene(scene.block.id, -1)}>↑</button><button aria-label="Move scene later" disabled={scene.index === sceneGroups.length - 1} onClick={() => moveScene(scene.block.id, 1)}>↓</button></div></header>
                      <button className="index-card-title" onClick={() => { setWorkspaceMode("script"); selectScene(scene.block.id); }}>{scene.block.text || "Untitled scene"}</button>
                      <p>{scene.summary || "Add an action line to summarize this scene."}</p>
                      <footer><span>{scene.blocks.length} elements</span><button onClick={() => addScriptNote(scene.block.id)}>＋ Note</button></footer>
                    </article>
                  ))}
                  {sceneGroups.length === 0 && <p className="empty-view">Add scene headings to create index cards.</p>}
                </div>
              </div>
            )}

            {workspaceMode === "reports" && (
              <div className="reports-view">
                <div className="view-heading"><div><small>DOCUMENT ANALYSIS</small><h1>Script Report</h1><p>Local analysis of the current screenplay.</p></div><button className="button button-quiet view-action-button" onClick={printCurrentView}>Print report</button></div>
                <div className="report-print-meta">
                  <span>Project</span>
                  <strong>{document.title || "Untitled Screenplay"}</strong>
                  <span>Prepared {new Date().toLocaleDateString()}</span>
                </div>
                <div className="stats-grid">
                  <article><span>SCENES</span><strong>{scenes.length}</strong></article>
                  <article><span>CHARACTERS</span><strong>{Object.keys(characterStats).length}</strong></article>
                  <article><span>WORDS</span><strong>{wordsWritten.toLocaleString()}</strong></article>
                  <article><span>EST. PAGES</span><strong>{scriptPageCount}</strong></article>
                </div>
                <section className="report-table"><h2>Scene report</h2><table><thead><tr><th>#</th><th>Scene heading</th><th>Page</th><th>Summary</th><th>Characters</th></tr></thead><tbody>
                  {sceneGroups.map((scene) => {
                    const cueNames = [...new Set(scene.blocks.filter((block) => block.type === "character").map((block) => block.text.trim().toUpperCase()).filter(Boolean))];
                    return <tr key={scene.block.id}><td>{String(scene.index + 1).padStart(2, "0")}</td><td>{scene.block.text || "Untitled scene"}</td><td>{scene.page}</td><td>{scene.summary}</td><td>{cueNames.join(", ") || "—"}</td></tr>;
                  })}
                </tbody></table></section>
                <section className="report-table"><h2>Character report</h2><table><thead><tr><th>Character</th><th>Speaking cues</th></tr></thead><tbody>{Object.entries(characterStats).sort(([left], [right]) => left.localeCompare(right)).map(([character, count]) => <tr key={character}><td>{character}</td><td>{count}</td></tr>)}</tbody></table></section>
              </div>
            )}

            {workspaceMode === "title-page" && (
              <div className="title-page-view">
                <div className="view-heading"><div><small>DOCUMENT</small><h1>Title Page</h1><p>These details are included in local print layout.</p></div><button className="button button-primary" onClick={printCurrentView}>Print / PDF</button></div>
                <article className="title-page-paper">
                  <div className="title-page-script-title">{document.title || "Untitled Screenplay"}</div>
                  <span>Written by</span>
                  <input aria-label="Written by" value={titlePage.author} onChange={(event) => setTitlePage((current) => ({ ...current, author: event.target.value }))} placeholder="Writer name" />
                  <div className="print-title-page-value">{titlePage.author}</div>
                  <textarea aria-label="Contact information" value={titlePage.contact} onChange={(event) => setTitlePage((current) => ({ ...current, contact: event.target.value }))} placeholder="Contact information" />
                  <div className="print-title-page-value print-title-page-contact">{titlePage.contact}</div>
                </article>
              </div>
            )}

            {workspaceMode === "formatting" && (
              <div className="page-formatting-view">
                <div className="view-heading">
                  <div>
                    <small>DOCUMENT LAYOUT</small>
                    <h1>Edit page formatting</h1>
                    <p>Changes apply to the screenplay preview and printed pages.</p>
                  </div>
                  <button className="button button-primary page-formatting-back-button" onClick={() => setWorkspaceMode("script")} type="button">
                    Back to Script
                  </button>
                </div>
                <div className="page-formatting-grid">
                  <section className="page-formatting-card">
                    <h2>Page font</h2>
                    <label className="page-formatting-field">
                      <span>Font for the screenplay page</span>
                      <select
                        aria-label="Screenplay page font"
                        value={pageFormatting.font}
                        onChange={(event) => {
                          const font = event.target.value as PageFont;
                          setPageFormatting((current) => ({ ...current, font }));
                        }}
                      >
                        {(["Courier", "Courier Prime", "Courier New", "Special Elite"] as PageFont[]).map((font) => (
                          <option key={font} value={font}>{font}</option>
                        ))}
                      </select>
                    </label>
                    <p className="page-formatting-help">Courier Prime is used when installed on this device; otherwise the next Courier font is used.</p>
                  </section>

                  <section className="page-formatting-card">
                    <h2>Running header and footer</h2>
                    <p className="page-formatting-help">Use {"{title}"}, {"{act}"}, and {"{page}"} to insert the screenplay title, act title, or page number. Leave a field blank to hide that corner.</p>
                    <div className="page-corner-fields">
                      {([
                        ["topLeft", "Top left"],
                        ["topRight", "Top right"],
                        ["bottomLeft", "Bottom left"],
                        ["bottomRight", "Bottom right"],
                      ] as const).map(([corner, label]) => (
                        <label className="page-formatting-field" key={corner}>
                          <span>{label}</span>
                          <input
                            aria-label={`${label} page text`}
                            value={pageFormatting.corners[corner]}
                            onChange={(event) => setPageFormatting((current) => ({
                              ...current,
                              corners: { ...current.corners, [corner]: event.target.value },
                            }))}
                          />
                        </label>
                      ))}
                    </div>
                  </section>

                  <section className="page-formatting-card">
                    <h2>Header and footer lines</h2>
                    <div className="page-formatting-inline-fields">
                      <label className="page-formatting-field">
                        <span>Top line</span>
                        <select
                          aria-label="Top line style"
                          value={pageFormatting.headerLineStyle}
                          onChange={(event) => setPageFormatting((current) => ({
                            ...current,
                            headerLineStyle: event.target.value as PageLineStyle,
                          }))}
                        >
                          <option value="none">None</option>
                          <option value="solid">Solid</option>
                          <option value="dotted">Dotted</option>
                          <option value="dashed">Dashed</option>
                          <option value="double">Double</option>
                        </select>
                      </label>
                      <label className="page-formatting-field">
                        <span>Bottom line</span>
                        <select
                          aria-label="Bottom line style"
                          value={pageFormatting.footerLineStyle}
                          onChange={(event) => setPageFormatting((current) => ({
                            ...current,
                            footerLineStyle: event.target.value as PageLineStyle,
                          }))}
                        >
                          <option value="none">None</option>
                          <option value="solid">Solid</option>
                          <option value="dotted">Dotted</option>
                          <option value="dashed">Dashed</option>
                          <option value="double">Double</option>
                        </select>
                      </label>
                      <label className="page-formatting-field">
                        <span>Line thickness ({pageFormatting.lineWidth}px)</span>
                        <input
                          aria-label="Header and footer line thickness"
                          type="range"
                          min="0.5"
                          max="4"
                          step="0.5"
                          value={pageFormatting.lineWidth}
                          onChange={(event) => setPageFormatting((current) => ({
                            ...current,
                            lineWidth: Number(event.target.value),
                          }))}
                        />
                      </label>
                      <div className="page-formatting-field">
                        <span>Line color</span>
                        <div className="page-line-color-control">
                          <input
                            aria-label="Header and footer line color"
                            type="color"
                            value={pageFormatting.lineColor}
                            onChange={(event) => setPageFormatting((current) => ({
                              ...current,
                              lineColor: event.target.value,
                            }))}
                          />
                          <button
                            className="button button-quiet"
                            onClick={() => setPageFormatting((current) => ({
                              ...current,
                              lineColor: DEFAULT_PAGE_FORMATTING_SETTINGS.lineColor,
                            }))}
                            type="button"
                          >
                            Reset color
                          </button>
                        </div>
                      </div>
                    </div>
                  </section>

                  <section className="page-formatting-card">
                    <h2>Show screenplay elements</h2>
                    <p className="page-formatting-help">Hidden elements remain in your script and can be shown again at any time.</p>
                    <div className="page-element-visibility">
                      {[...ELEMENT_TYPES.map((type) => [type, ELEMENT_LABELS[type]] as const), ["image", "Images"] as const].map(([type, label]) => (
                        <label key={type}>
                          <input
                            type="checkbox"
                            checked={!pageFormatting.hiddenElements.includes(type)}
                            onChange={(event) => setPageFormatting((current) => ({
                              ...current,
                              hiddenElements: event.target.checked
                                ? current.hiddenElements.filter((hidden) => hidden !== type)
                                : [...new Set([...current.hiddenElements, type])],
                            }))}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </section>
                </div>
                <section className="page-formatting-card page-formatting-preview">
                  <h2>Preview</h2>
                  <article style={{ fontFamily: PAGE_FONT_FAMILIES[pageFormatting.font] }}>
                    <header
                      style={{
                        borderBottom: pageRuleBorder(
                          pageFormatting.headerLineStyle,
                          pageFormatting.lineWidth,
                          pageFormatting.lineColor,
                        ),
                      }}
                    >
                      <span>{formatPageCorner(pageFormatting.corners.topLeft, document.title, "ACT TITLE", 1)}</span>
                      <span>{formatPageCorner(pageFormatting.corners.topRight, document.title, "ACT TITLE", 1)}</span>
                    </header>
                    <p>Screenplay page text</p>
                    <footer
                      style={{
                        borderTop: pageRuleBorder(
                          pageFormatting.footerLineStyle,
                          pageFormatting.lineWidth,
                          pageFormatting.lineColor,
                        ),
                      }}
                    >
                      <span>{formatPageCorner(pageFormatting.corners.bottomLeft, document.title, "ACT TITLE", 1)}</span>
                      <span>{formatPageCorner(pageFormatting.corners.bottomRight, document.title, "ACT TITLE", 1)}</span>
                    </footer>
                  </article>
                </section>
              </div>
            )}
          </main>
        </div>
        <footer className="status-bar">
          <div className="status-actions">
            <button className="status-navigator-toggle" onClick={() => setNavigatorVisible((visible) => !visible)} type="button">
              <svg aria-hidden="true" viewBox="0 0 16 16">
                <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
                <path d={navigatorVisible ? "M6 3v10M11 6l-2 2 2 2" : "M6 3v10M9 6l2 2-2 2"} />
              </svg>
              <span>{navigatorVisible ? "Hide Navigator" : "Show Navigator"}</span>
            </button>
            <button
              aria-label="Open Smart Navigator window"
              className="smart-navigation-launch"
              onClick={() => void openSmartNavigator()}
              title="Open keyboard navigation and accessibility tools"
              type="button"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" /><path d="m12.8 7.2-1.6 4-4 1.6 1.6-4z" /></svg>
              <span>Smart Navigator</span>
            </button>
            {workspaceMode === "script" && (
              <div className="page-margin-controls" aria-label="Page margins">
                <button
                  aria-label={pageMargins.topRemoved ? "Restore top margin" : "Remove top margin"}
                  aria-pressed={pageMargins.topRemoved}
                  onClick={() => setPageMargins((margins) => ({ ...margins, topRemoved: !margins.topRemoved }))}
                  title={pageMargins.topRemoved ? "Restore top margin" : "Remove top margin"}
                  type="button"
                ><span aria-hidden="true">↥</span><span>Top margin</span></button>
                <button
                  aria-label={pageMargins.bottomRemoved ? "Restore bottom margin" : "Remove bottom margin"}
                  aria-pressed={pageMargins.bottomRemoved}
                  onClick={() => setPageMargins((margins) => ({ ...margins, bottomRemoved: !margins.bottomRemoved }))}
                  title={pageMargins.bottomRemoved ? "Restore bottom margin" : "Remove bottom margin"}
                  type="button"
                ><span aria-hidden="true">↧</span><span>Bottom margin</span></button>
              </div>
            )}
          </div>
          {sprintRunning && (
            <>
              <span className="sprint-status">SPRINT {String(Math.floor(sprintSeconds / 60)).padStart(2, "0")}:{String(sprintSeconds % 60).padStart(2, "0")}</span>
              <button className="sprint-stop-button" onClick={stopSprint} type="button">Stop Sprint</button>
            </>
          )}
          <span className="status-spacer" />
          <span className="status-page-counter">
            {workspaceMode === "script"
              ? `Page ${currentPage} of ${scriptPageCount} · ${Math.max(0, scriptPageCount - currentPage)} left`
              : workspaceMode.replace("-", " ")}
          </span>
          {workspaceMode === "script" && <span className="status-word-counter">{wordsWritten.toLocaleString()} words</span>}
          <span className="status-scene-counter">{scenes.length} {scenes.length === 1 ? "scene" : "scenes"}</span>
          {workspaceMode === "script" && (
            <div className="zoom-control">
              <button
                aria-label={`Script zoom ${scriptZoom}%`}
                aria-expanded={zoomMenuOpen}
                title="Click for zoom presets · double-click to reset to 100%"
                onClick={() => setZoomMenuOpen((open) => !open)}
                onDoubleClick={() => {
                  setScriptZoomCustomized(true);
                  setScriptZoom(100);
                  setZoomMenuOpen(false);
                }}
              >
                {scriptZoom}%
              </button>
              {zoomMenuOpen && (
                <div className="zoom-menu" role="menu" aria-label="Script zoom presets">
                  {[50, 75, 100, 120, 125, 150, 200].map((zoom) => (
                    <button
                      aria-pressed={scriptZoom === zoom}
                      key={zoom}
                      onClick={() => {
                        setScriptZoomCustomized(true);
                        setScriptZoom(zoom);
                        setZoomMenuOpen(false);
                      }}
                      role="menuitemradio"
                    >
                      {zoom}%
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </footer>
      </div>
      {appContextMenu && (() => {
        const context = appContextMenu;
        const target = context.target;
        const selectedText = target
          ? target.value.slice(context.selectionStart, context.selectionEnd)
          : context.selectedText;
        const canEdit = Boolean(target && !target.readOnly && !target.disabled);
        return (
          <div
            aria-label="Inkscribe context menu"
            className="script-context-menu app-context-menu"
            onContextMenu={(event) => event.preventDefault()}
            ref={appContextMenuRef}
            role="dialog"
            style={{ left: context.x, top: context.y }}
          >
            <header className="script-context-menu-heading">
              <strong>Inkscribe</strong>
              <button
                aria-label="Close context menu"
                onClick={() => setAppContextMenu(undefined)}
                type="button"
              >×</button>
            </header>
            {(target || context.selectedText) && (
              <>
                <div className="script-context-menu-row" aria-label="Text actions">
                  <button
                    disabled={!selectedText || !canEdit}
                    onClick={() => void handleAppContextCutOrCopy(true)}
                    type="button"
                  >Cut</button>
                  <button
                    disabled={!selectedText}
                    onClick={() => void handleAppContextCutOrCopy(false)}
                    type="button"
                  >Copy</button>
                  {target && (
                    <button disabled={!canEdit} onClick={() => void handleAppContextPaste()} type="button">
                      Paste
                    </button>
                  )}
                  {target && (
                    <button onClick={selectAllContextInput} type="button">Select all</button>
                  )}
                </div>
                <div className="script-context-menu-rule" />
              </>
            )}
            <div className="script-context-menu-row" aria-label="Inkscribe actions">
              <button onClick={() => {
                setAppContextMenu(undefined);
                void saveCurrentFile();
              }} type="button">Save screenplay</button>
              <button onClick={() => {
                setAppContextMenu(undefined);
                setFindOpen(true);
              }} type="button">Find / Replace</button>
              <button onClick={() => {
                setAppContextMenu(undefined);
                printCurrentView();
              }} type="button">Print current view</button>
            </div>
          </div>
        );
      })()}
      {scriptContextMenu && (() => {
        const context = scriptContextMenu;
        const targetBlock = document.blocks.find((block) => block.id === context.blockId);
        if (!targetBlock) return null;
        const blockIndex = document.blocks.findIndex((block) => block.id === targetBlock.id);
        const isImage = targetBlock.type === "image";
        const currentFontSize = targetBlock.fontSize ?? scriptFontSize;
        const customFontSize = Number(contextFontSizeDraft);
        const validCustomFontSize =
          /^\d+$/.test(contextFontSizeDraft) &&
          Number.isInteger(customFontSize) &&
          customFontSize >= MIN_SCRIPT_FONT_SIZE &&
          customFontSize <= MAX_SCRIPT_FONT_SIZE;
        const hasTextSelection =
          context.allScriptSelected || context.selectionEnd > context.selectionStart;
        const applyContextFontSize = (fontSize: number) => {
          applyScriptFontSize(fontSize, targetBlock.id);
          setScriptContextMenu(undefined);
          restoreContextTextFocus(context);
        };
        const closeAndRestoreTextFocus = () => {
          setScriptContextMenu(undefined);
          restoreContextTextFocus(context);
        };
        return (
          <div
            aria-label="Screenplay context menu"
            className="script-context-menu"
            onContextMenu={(event) => event.preventDefault()}
            ref={scriptContextMenuRef}
            role="dialog"
            style={{ left: context.x, top: context.y }}
          >
            <header className="script-context-menu-heading">
              <strong>{isImage ? "Image options" : "Screenplay element"}</strong>
              <button
                aria-label="Close context menu"
                onClick={() => setScriptContextMenu(undefined)}
                type="button"
              >×</button>
            </header>

            {!isImage && (
              <>
                <div className="script-context-menu-compact-buttons" aria-label="Font size controls">
                  <button
                    aria-label="Increase font size by 1 px"
                    disabled={currentFontSize >= MAX_SCRIPT_FONT_SIZE}
                    onClick={() => applyContextFontSize(currentFontSize + 1)}
                    title="Increase font size by 1 px"
                    type="button"
                  >A+</button>
                  <button
                    aria-label="Decrease font size by 1 px"
                    disabled={currentFontSize <= MIN_SCRIPT_FONT_SIZE}
                    onClick={() => applyContextFontSize(currentFontSize - 1)}
                    title="Decrease font size by 1 px"
                    type="button"
                  >A−</button>
                  <button
                    aria-expanded={contextCustomFontOpen}
                    aria-label="Set a custom font size"
                    onClick={() => setContextCustomFontOpen((open) => !open)}
                    title={`Custom font size (${MIN_SCRIPT_FONT_SIZE}–${MAX_SCRIPT_FONT_SIZE} px)`}
                    type="button"
                  >Custom</button>
                </div>
                {contextCustomFontOpen && (
                  <form
                    className="script-context-menu-custom-size"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (validCustomFontSize) applyContextFontSize(customFontSize);
                    }}
                  >
                    <label htmlFor="context-font-size">Custom font size (px)</label>
                    <div className="script-context-menu-row">
                      <input
                        id="context-font-size"
                        max={MAX_SCRIPT_FONT_SIZE}
                        min={MIN_SCRIPT_FONT_SIZE}
                        onChange={(event) => setContextFontSizeDraft(event.target.value)}
                        step="1"
                        type="number"
                        value={contextFontSizeDraft}
                      />
                      <button disabled={!validCustomFontSize} type="submit">Set size</button>
                    </div>
                    <small>{MIN_SCRIPT_FONT_SIZE}–{MAX_SCRIPT_FONT_SIZE} px, whole numbers</small>
                  </form>
                )}
                <div className="script-context-menu-compact-buttons" aria-label="Text formatting">
                  <button
                    aria-pressed={Boolean(targetBlock.bold)}
                    onClick={() => {
                      updateBlock(targetBlock.id, { bold: !targetBlock.bold });
                      closeAndRestoreTextFocus();
                    }}
                    type="button"
                  ><strong>B</strong></button>
                  <button
                    aria-pressed={Boolean(targetBlock.italic)}
                    onClick={() => {
                      updateBlock(targetBlock.id, { italic: !targetBlock.italic });
                      closeAndRestoreTextFocus();
                    }}
                    type="button"
                  ><em>I</em></button>
                  <button
                    aria-pressed={Boolean(targetBlock.underlined)}
                    onClick={() => {
                      updateBlock(targetBlock.id, { underlined: !targetBlock.underlined });
                      closeAndRestoreTextFocus();
                    }}
                    type="button"
                  ><u>U</u></button>
                </div>
              </>
            )}

            {isImage ? (
              <div className="script-context-menu-row" aria-label="Image clipboard actions">
                <button onClick={() => void handleContextCutOrCopy(false)} type="button">Copy image</button>
                <button onClick={() => void handleContextCutOrCopy(true)} type="button">Cut image</button>
                {imageClipboard.current && (
                  <button onClick={() => {
                    pasteImage(targetBlock.id);
                    setScriptContextMenu(undefined);
                  }} type="button">Paste image</button>
                )}
              </div>
            ) : (
              <>
                <div className="script-context-menu-row" aria-label="Clipboard actions">
                  <button disabled={!hasTextSelection} onClick={() => void handleContextCutOrCopy(true)} type="button">Cut</button>
                  <button disabled={!hasTextSelection} onClick={() => void handleContextCutOrCopy(false)} type="button">Copy</button>
                  <button onClick={() => void handleContextPaste()} type="button">Paste</button>
                </div>
                <div className="script-context-menu-row" aria-label="Selection actions">
                  <button onClick={selectContextText} type="button">Select all text</button>
                </div>
              </>
            )}

            <div className="script-context-menu-rule" />
            {!isImage && (
              <>
                <label className="script-context-menu-field">
                  Change element
                  <select
                    aria-label="Change screenplay element type"
                    onChange={(event) => {
                      if (isElementType(event.target.value)) {
                        updateBlock(targetBlock.id, { type: event.target.value });
                        closeAndRestoreTextFocus();
                      }
                    }}
                    value={targetBlock.type}
                  >
                    {ELEMENT_TYPES.map((type) => (
                      <option key={type} value={type}>{ELEMENT_LABELS[type]}</option>
                    ))}
                  </select>
                </label>
              </>
            )}

            {!isImage && canToggleDualDialogue(targetBlock) && (
              <>
                <div className="script-context-menu-rule" />
                <button className="script-context-menu-wide-button" onClick={() => {
                  toggleDualDialogue(targetBlock.id);
                  closeAndRestoreTextFocus();
                }} type="button">
                  {targetBlock.dualDialogueGroupId ? "Unpair dual dialogue" : "Make dual dialogue"}
                </button>
              </>
            )}

            <div className="script-context-menu-rule" />
            <div className="script-context-menu-row">
              <button onClick={() => {
                duplicateBlock(targetBlock.id);
                setScriptContextMenu(undefined);
              }} type="button">Duplicate element</button>
              {isImage && (
                <>
                  <button
                    disabled={blockIndex === 0}
                    onClick={() => {
                      moveImage(targetBlock.id, -1);
                      setScriptContextMenu(undefined);
                    }}
                    type="button"
                  >Move up</button>
                  <button
                    disabled={blockIndex === document.blocks.length - 1}
                    onClick={() => {
                      moveImage(targetBlock.id, 1);
                      setScriptContextMenu(undefined);
                    }}
                    type="button"
                  >Move down</button>
                </>
              )}
              <button className="script-context-menu-danger" onClick={() => {
                if (context.allScriptSelected) deleteSelectedScriptElements();
                else removeBlock(targetBlock.id);
                setScriptContextMenu(undefined);
              }} type="button">
                {context.allScriptSelected ? "Delete selected screenplay" : "Delete element"}
              </button>
            </div>
            {!isImage && (
              <>
                <div className="script-context-menu-rule" />
                <label className="script-context-menu-field">
                  Insert after
                  <select
                    aria-label="Insert screenplay element after this line"
                    defaultValue=""
                    onChange={(event) => {
                      if (isElementType(event.target.value)) {
                        insertBlockAfter(targetBlock.id, event.target.value);
                        setScriptContextMenu(undefined);
                      }
                    }}
                  >
                    <option disabled value="">Choose element…</option>
                    {ELEMENT_TYPES.map((type) => (
                      <option key={type} value={type}>{ELEMENT_LABELS[type]}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </div>
        );
      })()}
      {settingsOpen && (
        <div
          className="project-dialog-backdrop settings-dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) setSettingsOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setSettingsOpen(false);
          }}
        >
          <section
            aria-describedby="settings-description"
            aria-labelledby="settings-title"
            aria-modal="true"
            className="project-dialog settings-dialog"
            role="dialog"
          >
            <div className="settings-dialog-heading">
              <h2 id="settings-title">Settings</h2>
              <button
                aria-label="Close settings"
                className="settings-dialog-close"
                onClick={() => setSettingsOpen(false)}
                type="button"
              >
                ×
              </button>
            </div>
            <p id="settings-description">Manage Inkscribe’s system locations and app preferences.</p>
            <section className="settings-section">
              <h3>System locations</h3>
              <div className="settings-location-row">
                <div className="settings-location-details">
                  <strong>Default project folder</strong>
                  <small>Initial folder used by project open, save, and export dialogs.</small>
                  <span className="backup-location-path">
                    {defaultProjectDirectoryDraft || "No default folder selected"}
                  </span>
                </div>
                <div className="settings-location-actions">
                  {defaultProjectDirectoryDraft && (
                    <button
                      className="button button-quiet"
                      onClick={() => setDefaultProjectDirectoryDraft("")}
                      type="button"
                    >
                      Use default
                    </button>
                  )}
                  <button
                    className="button button-quiet"
                    disabled={!isTauri()}
                    onClick={() => void chooseDefaultProjectDirectory()}
                    type="button"
                  >
                    Choose folder…
                  </button>
                </div>
              </div>
              <div className="settings-location-row">
                <div className="settings-location-details">
                  <strong>Recovery backups</strong>
                  <small>Where recent project snapshots are stored.</small>
                  <span className="backup-location-path">
                    {backupLocationDraft || "Default application data location"}
                  </span>
                </div>
                <button
                  className="button button-quiet"
                  disabled={!isTauri()}
                  onClick={() => void chooseBackupLocation()}
                  type="button"
                >
                  Choose folder…
                </button>
              </div>
              <div className="settings-location-row">
                <div className="settings-location-details">
                  <strong>Final Draft templates</strong>
                  <small>Folder scanned for .fdxt templates and .fdx scripts.</small>
                  <span className="backup-location-path">
                    {templateDirectoryDraft || "No custom folder selected"}
                  </span>
                </div>
                <div className="settings-location-actions">
                  {templateDirectoryDraft && (
                    <button
                      className="button button-quiet"
                      onClick={() => setTemplateDirectoryDraft("")}
                      type="button"
                    >
                      Use default
                    </button>
                  )}
                  <button
                    className="button button-quiet"
                    disabled={!isTauri()}
                    onClick={() => void chooseTemplateDirectory()}
                    type="button"
                  >
                    Choose folder…
                  </button>
                </div>
              </div>
            </section>
            <section className="settings-section">
              <h3>Preferences</h3>
              <div className="settings-preference-row">
                <div>
                  <strong>Appearance</strong>
                  <small>Choose the app’s light or dark theme.</small>
                </div>
                <button
                  aria-pressed={nightMode}
                  className="button button-quiet"
                  onClick={() => setNightMode((enabled) => !enabled)}
                  type="button"
                >
                  <ThemeModeIcon mode={nightMode ? "dark" : "light"} />
                  {nightMode ? "Dark mode" : "Light mode"}
                </button>
              </div>
              <div className="settings-preference-row">
                <div>
                  <strong>Startup screen</strong>
                  <small>Choose whether Inkscribe opens Home or resumes the last project on launch.</small>
                </div>
                <select
                  aria-label="Startup screen"
                  className="settings-preference-control"
                  value={startupHomePreferenceDraft ? "home" : "resume"}
                  onChange={(event) => setStartupHomePreferenceDraft(event.target.value === "home")}
                >
                  <option value="home">Open Home</option>
                  <option value="resume">Resume last project</option>
                </select>
              </div>
              <div className="settings-preference-row">
                <div>
                  <strong>Backup retention</strong>
                  <small>Maximum recent recovery snapshots to keep per project (1–{MAX_BACKUP_RETENTION}).</small>
                </div>
                <input
                  aria-label="Backup retention"
                  className="settings-preference-control"
                  max={MAX_BACKUP_RETENTION}
                  min="1"
                  onChange={(event) => setBackupRetentionDraft(event.target.value)}
                  step="1"
                  type="number"
                  value={backupRetentionDraft}
                />
              </div>
            </section>
            {settingsError && <p className="template-editor-error" role="alert">{settingsError}</p>}
            {!isTauri() && <p>Choose system folders from the Inkscribe desktop app.</p>}
            <div className="project-dialog-actions">
              <button className="button button-quiet" onClick={() => setSettingsOpen(false)} type="button">Close</button>
              <button
                autoFocus
                className="button button-primary"
                disabled={isTauri() && !backupLocationDraft.trim()}
                onClick={saveSettingsLocations}
                type="button"
              >
                Save
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function formatMarkerAllocation(marker: OutlineMarker): string {
  if (
    Number.isInteger(marker.startPage) &&
    Number.isInteger(marker.pageLength) &&
    marker.pageLength >= 1
  ) {
    return `Pages ${marker.startPage}–${marker.startPage + marker.pageLength - 1}`;
  }
  return `Page ${marker.startPage.toFixed(1)} · ${marker.pageLength.toFixed(1)} page`;
}

function blockPlaceholder(type: ElementType): string {
  switch (type) {
    case "scene-heading":
      return "INT. LOCATION - DAY";
    case "action":
      return "Describe what we see...";
    case "character":
      return "CHARACTER";
    case "dialogue":
      return "Dialogue...";
    case "parenthetical":
      return "(emotion or direction)";
    case "transition":
      return "CUT TO:";
    case "shot":
      return "CLOSE ON:";
  }
}

function getAutocompleteSuggestions(
  block: ScreenplayBlock,
  blocks: ScreenplayBlock[],
): string[] {
  const query = block.text.trim();
  if (!query) return [];

  if (block.type === "character") {
    const normalizedQuery = query.toLocaleUpperCase();
    return [...new Set(
      blocks
        .filter((candidate) => candidate.type === "character")
        .map((candidate) => candidate.text.trim().toLocaleUpperCase())
        .filter((name) => name && name !== normalizedQuery && name.startsWith(normalizedQuery)),
    )]
      .sort((left, right) => left.localeCompare(right))
      .slice(0, 8);
  }

  if (block.type !== "scene-heading") return [];
  const normalizedQuery = query.toLocaleUpperCase();
  const headings = [...new Set(
    blocks
      .filter((candidate) => candidate.type === "scene-heading")
      .map((candidate) => candidate.text.trim().toLocaleUpperCase())
      .filter(Boolean),
  )];
  const suggestions = new Set(
    headings.filter((heading) => heading.startsWith(normalizedQuery) && heading !== normalizedQuery),
  );
  const queryParts = query.match(/^\s*(INT\.\/EXT\.|INT\.|EXT\.|I\/E\.)\s*(.*?)\s*(?:-\s*(.*))?$/i);

  if (queryParts) {
    const prefix = queryParts[1].toLocaleUpperCase();
    const locationQuery = queryParts[2].trim().toLocaleUpperCase();
    const typedTime = queryParts[3]?.trim();
    for (const heading of headings) {
      const parts = heading.match(/^\s*(INT\.\/EXT\.|INT\.|EXT\.|I\/E\.)\s*(.*?)\s*(?:-\s*(.*))?$/i);
      if (!parts) continue;
      const location = parts[2].trim();
      if (!location || !location.startsWith(locationQuery)) continue;
      const time = typedTime || parts[3]?.trim() || "";
      const suggestion = `${prefix} ${location}${time ? ` - ${time}` : ""}`;
      if (suggestion !== normalizedQuery) suggestions.add(suggestion);
    }
  }

  return [...suggestions].slice(0, 8);
}

function parseScreenplayText(
  contents: string,
  fileName: string,
  allowEmptyFinalDraft = false,
): ScreenplayDocument {
  const title = fileName.replace(/\.[^.]+$/, "") || "Untitled Screenplay";
  const extension = fileName.split(".").pop()?.toLowerCase();
  const blocks: ScreenplayBlock[] = [];

  if (extension === "fdx" || extension === "fdxt") {
    const xml = new DOMParser().parseFromString(contents, "application/xml");
    if (xml.querySelector("parsererror")) throw new Error("The selected FDX file is not valid XML.");
    if (xml.documentElement.localName !== "FinalDraft") {
      throw new Error("The selected file is not a Final Draft document.");
    }
    const titlePage = readFdxTitlePage(xml);
    const activeTitle = titlePage.title || title;
    const typeMap: Record<string, ElementType> = {
      "Scene Heading": "scene-heading",
      Action: "action",
      Character: "character",
      Dialogue: "dialogue",
      Parenthetical: "parenthetical",
      Transition: "transition",
      Shot: "shot",
    };
    const readParagraph = (paragraph: Element, groupId?: string, column?: 0 | 1) => {
      const type = typeMap[paragraph.getAttribute("Type") ?? ""] ?? "action";
      const text = Array.from(paragraph.querySelectorAll("Text"))
        .map((node) => node.textContent ?? "")
        .join("");
      const parsedBlock = createBlock(type, text);
      if (groupId && column !== undefined) {
        parsedBlock.dualDialogueGroupId = groupId;
        parsedBlock.dualDialogueColumn = column;
      }
      blocks.push(parsedBlock);
    };
    const readDualDialogue = (dualDialogue: Element) => {
      const groupId = crypto.randomUUID();
      let column: 0 | 1 = 0;
      let foundCharacterCue = false;
      for (const paragraph of Array.from(dualDialogue.querySelectorAll(":scope > Paragraph"))) {
        if (paragraph.getAttribute("Type") === "Character") {
          if (foundCharacterCue) column = 1;
          foundCharacterCue = true;
        }
        readParagraph(paragraph, groupId, column);
      }
    };
    for (const child of Array.from(xml.querySelector("FinalDraft > Content")?.children ?? [])) {
      if (child.localName !== "Paragraph") continue;
      const dualDialogue = Array.from(child.children).find(
        (element) => element.localName === "DualDialogue",
      );
      if (dualDialogue) {
        readDualDialogue(dualDialogue);
      } else {
        readParagraph(child);
      }
    }
    if (blocks.length === 0 && !allowEmptyFinalDraft) {
      throw new Error("The selected FDX file does not contain screenplay paragraphs.");
    }
    if (blocks.length === 0) blocks.push(createBlock("scene-heading", ""));
    return { title: activeTitle, blocks, outline: createOutlineFromBlocks(blocks), outlineVersion: 1 };
  } else {
    let activeTitle = title;
    const paragraphs = contents.replace(/\r\n?/g, "\n").split(/\n\s*\n/);
    for (const paragraph of paragraphs) {
      const lines = paragraph.replace(/^\uFEFF/, "").split("\n").map((line) => line.trim()).filter(Boolean);
      if (lines.length === 0) continue;
      const titleIndex = blocks.length === 0
        ? lines.findIndex((line) => /^Title:\s*/i.test(line))
        : -1;
      if (titleIndex !== -1) {
        activeTitle = lines[titleIndex].replace(/^Title:\s*/i, "").trim() || activeTitle;
        lines.splice(titleIndex, 1);
      }

      let dialogueContext = false;
      let activeDualDialogueGroupId: string | undefined;
      for (let index = 0; index < lines.length; index += 1) {
        const normalized = lines[index];
        const dualDialogueCue = /\s+\^\s*$/.test(normalized);
        const cueText = dualDialogueCue ? normalized.replace(/\s+\^\s*$/, "") : normalized;
        const nextLine = lines[index + 1];
        let type: ElementType;
        let text = cueText;

        if (/^(?:INT\.\/EXT\.|INT\/EXT\.|I\/E\.|INT\.|EXT\.|EST\.)(?:\s|$)/i.test(cueText)) {
          type = "scene-heading";
          dialogueContext = false;
          activeDualDialogueGroupId = undefined;
        } else if (/^(?:>\s*|CUT TO:|FADE (?:IN|OUT)|DISSOLVE TO:|SMASH CUT TO:)/i.test(cueText)) {
          type = "transition";
          text = cueText.replace(/^>\s*/, "").replace(/<$/, "").trim();
          dialogueContext = false;
          activeDualDialogueGroupId = undefined;
        } else if (/^\([^)]*\)$/.test(cueText)) {
          type = "parenthetical";
          dialogueContext = true;
        } else if (
          cueText.length < 45 &&
          (/^@[A-Z0-9 .()'’\-]+$/.test(cueText) ||
            (nextLine !== undefined &&
              /^[A-Z0-9 .()'’\-]+$/.test(cueText) &&
              /[A-Z]/.test(cueText)))
        ) {
          type = "character";
          text = cueText.replace(/^@/, "");
          dialogueContext = true;
          activeDualDialogueGroupId = undefined;
          if (dualDialogueCue) {
            let leftStart = blocks.length - 1;
            while (
              leftStart >= 0 &&
              (blocks[leftStart].type === "dialogue" || blocks[leftStart].type === "parenthetical")
            ) {
              leftStart -= 1;
            }
            if (leftStart >= 0 && blocks[leftStart].type === "character") {
              activeDualDialogueGroupId = crypto.randomUUID();
              for (let leftIndex = leftStart; leftIndex < blocks.length; leftIndex += 1) {
                blocks[leftIndex].dualDialogueGroupId = activeDualDialogueGroupId;
                blocks[leftIndex].dualDialogueColumn = 0;
              }
            }
          }
        } else if (dialogueContext) {
          type = "dialogue";
        } else if (/^(?:CLOSE ON|WIDE ON|ANGLE ON|POV|INSERT|TRACKING SHOT|ESTABLISHING SHOT)\b/i.test(normalized)) {
          type = "shot";
        } else {
          type = "action";
          dialogueContext = false;
        }
        const parsedBlock = createBlock(type, text);
        if (activeDualDialogueGroupId && (type === "character" || type === "dialogue" || type === "parenthetical")) {
          parsedBlock.dualDialogueGroupId = activeDualDialogueGroupId;
          parsedBlock.dualDialogueColumn = 1;
        }
        blocks.push(parsedBlock);
      }
    }
    if (blocks.length === 0) blocks.push(createBlock("scene-heading", ""));
    const outline = createOutlineFromBlocks(blocks);
    return { title: activeTitle, blocks, outline, outlineVersion: 1 };
  }

}

function parseFinalDraftTemplate(
  contents: string,
  fileName: string,
  directory: string,
): BuiltInTemplate {
  const extension = extensionOf(fileName);
  if (extension !== "fdx" && extension !== "fdxt") {
    throw new Error("Only .fdxt and .fdx files can be imported as Final Draft templates.");
  }
  const xml = new DOMParser().parseFromString(contents, "application/xml");
  if (xml.querySelector("parsererror") || xml.documentElement.localName !== "FinalDraft") {
    throw new Error("The file is not valid Final Draft XML.");
  }
  const parsed = parseScreenplayText(contents, fileName, true);
  const titlePage = readFdxTitlePage(xml);
  const unknownTypes = new Set<string>();
  const supportedTypes = new Set([
    "Scene Heading",
    "Action",
    "Character",
    "Dialogue",
    "Parenthetical",
    "Transition",
    "Shot",
  ]);
  for (const paragraph of Array.from(xml.querySelectorAll("FinalDraft > Content > Paragraph"))) {
    const type = paragraph.getAttribute("Type") ?? "";
    if (!supportedTypes.has(type)) unknownTypes.add(type || "(missing type)");
  }

  let hash = 2166136261;
  for (const character of `${directory}\\${fileName}`) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  const compatibilityWarnings = [
    "Beta conversion: screenplay text, supported element types, and basic title-page fields are imported. Final Draft layout, styles, headers, SmartType, macros, and other metadata may not transfer.",
  ];
  if (unknownTypes.size) {
    compatibilityWarnings.push(
      `Unsupported paragraph types were converted to Action: ${[...unknownTypes].join(", ")}.`,
    );
  }
  return {
    id: `final-draft-${(hash >>> 0).toString(16)}`,
    name: titlePage.title || parsed.title || fileName.replace(/\.[^.]+$/, ""),
    category: "Scripts",
    description: `Imported from ${fileName}. The original template file is left unchanged in its folder.`,
    blocks: parsed.blocks.map(({ type, text }) => ({
      type: type === "image" ? "action" : type,
      text,
    })),
    titlePage: { author: titlePage.author, contact: titlePage.contact },
    sourceFormat: extension,
    compatibilityWarnings,
  };
}

function parseFdxTitlePage(contents: string): TitlePageDetails {
  const xml = new DOMParser().parseFromString(contents, "application/xml");
  if (xml.querySelector("parsererror")) throw new Error("The selected FDX file is not valid XML.");
  const titlePage = readFdxTitlePage(xml);
  return { author: titlePage.author, contact: titlePage.contact };
}

function encodeProjectMetadata(projectJson: string): string {
  const bytes = new TextEncoder().encode(projectJson);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function readEmbeddedProject(contents: string, extension: string): InkscribeProject | undefined {
  const projectMatch = extension === "fdx"
    ? contents.match(/<!--(?:INKSCRIBE|SCREENWRITER)_PROJECT_V1:([A-Za-z0-9+/=]+)-->/)
    : contents.match(/\/\*(?:INKSCRIBE|SCREENWRITER)_PROJECT_V1\s*([\s\S]*?)\s*\*\//);
  if (!projectMatch) {
    if (contents.includes("SCREENWRITER_PROJECT_V1") || contents.includes("INKSCRIBE_PROJECT_V1")) {
      throw new Error("The embedded Inkscribe project metadata is malformed.");
    }
    return undefined;
  }

  try {
    const encoded = projectMatch[1].replace(/\s/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
      throw new Error("The embedded project metadata is not valid base64.");
    }
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!isInkscribeProject(parsed)) {
      throw new Error("The embedded Inkscribe project has an invalid format.");
    }
    return parsed;
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? `Could not read embedded project metadata: ${error.message}`
        : "Could not read embedded project metadata.",
    );
  }
}

function matchesEmbeddedProject(
  contents: string,
  fileName: string,
  project: InkscribeProject,
): boolean {
  const extension = extensionOf(fileName);
  if (extension === "fdx") {
    const imported = parseScreenplayText(contents, fileName);
    const importedTitlePage = parseFdxTitlePage(contents);
    return imported.title === project.document.title &&
      importedTitlePage.author === project.titlePage.author &&
      importedTitlePage.contact === project.titlePage.contact &&
      imported.blocks.length === project.document.blocks.length &&
      imported.blocks.every((block, index) =>
        block.type === project.document.blocks[index].type &&
        block.text === project.document.blocks[index].text,
      );
  }

  const fountainMetadata = /\/\*(?:INKSCRIBE|SCREENWRITER)_PROJECT_V1\s*[\s\S]*?\s*\*\//;
  const screenplayText = contents.replace(fountainMetadata, "").trimEnd();
  return screenplayText === toFountain(project.document).trimEnd();
}

function readFdxTitlePage(xml: Document): { title: string; author: string; contact: string } {
  const values = new Map<string, string>();
  for (const paragraph of Array.from(xml.querySelectorAll("TitlePage > Content > Paragraph"))) {
    const type = paragraph.getAttribute("Type");
    if (!type) continue;
    values.set(
      type,
      Array.from(paragraph.querySelectorAll("Text"))
        .map((node) => node.textContent ?? "")
        .join(""),
    );
  }
  return {
    title: values.get("Title") ?? "",
    author: values.get("Author") ?? "",
    contact: values.get("Contact") ?? "",
  };
}

function safeFileName(title: string): string {
  const normalized = title.trim().replace(/[<>:"/\\|?*]+/g, "-").replace(/[. ]+$/g, "");
  const safeName = normalized || "screenplay";
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safeName)
    ? `_${safeName}`
    : safeName;
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement("a");
  link.href = url;
  link.download = fileName;
  window.document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getTextMatches(
  text: string,
  query: string,
  caseSensitive: boolean,
  wholeWord: boolean,
): { index: number; length: number }[] {
  if (!query) return [];
  const expression = new RegExp(escapeRegExp(query), caseSensitive ? "gu" : "giu");
  return Array.from(text.matchAll(expression), (match) => ({
    index: match.index ?? 0,
    length: match[0].length,
  })).filter(({ index, length }) => {
    if (!wholeWord) return true;
    const firstIsWordCharacter = isWordCharacterAt(text, index);
    const lastIsWordCharacter = isWordCharacterAt(text, index + length - 1);
    const previousIndex =
      index > 0 && /[\uDC00-\uDFFF]/.test(text[index - 1]) ? index - 2 : index - 1;
    return !(
      (firstIsWordCharacter && isWordCharacterAt(text, previousIndex)) ||
      (lastIsWordCharacter && isWordCharacterAt(text, index + length))
    );
  });
}

function isWordCharacterAt(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) return false;
  const codePoint = text.codePointAt(index);
  return codePoint !== undefined && /[\p{L}\p{N}_]/u.test(String.fromCodePoint(codePoint));
}

function replaceTextMatches(
  text: string,
  query: string,
  replacement: string,
  caseSensitive: boolean,
  wholeWord: boolean,
): string {
  const matches = getTextMatches(text, query, caseSensitive, wholeWord);
  return matches.reduceRight(
    (result, match) =>
      `${result.slice(0, match.index)}${replacement}${result.slice(match.index + match.length)}`,
    text,
  );
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export default App;
