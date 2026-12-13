import { useEffect, useState } from "react";

const SECTIONS = [
  { id: "getting-started", title: "Getting started" },
  { id: "startup-templates", title: "Home screen and templates" },
  { id: "writing", title: "Writing the screenplay" },
  { id: "images", title: "Images" },
  { id: "navigation", title: "Navigator and notes" },
  { id: "outline", title: "Outline editor" },
  { id: "story-tools", title: "Beat Board and Index Cards" },
  { id: "scene-reports", title: "Scenes and reports" },
  { id: "document-tools", title: "Title page and formatting" },
  { id: "files", title: "Files, JSON, and autosave" },
  { id: "resizing", title: "Resizing and layout" },
  { id: "find-shortcuts", title: "Find and keyboard shortcuts" },
  { id: "sprints-focus", title: "Sprints, focus, and zoom" },
  { id: "appearance", title: "Appearance" },
  { id: "offline-use", title: "Offline use" },
];

const NIGHT_MODE_STORAGE_KEY = "screenwriter.night-mode.v2";

function isNightMode(): boolean {
  try {
    const stored = localStorage.getItem(NIGHT_MODE_STORAGE_KEY);
    return stored === null || stored === "true";
  } catch (error) {
    console.error("Could not load the appearance setting for the manual.", error);
    return true;
  }
}

export default function UserManual() {
  const [nightMode] = useState(isNightMode);

  useEffect(() => {
    document.title = "Inkscribe User Manual";
  }, []);

  return (
    <div className={`manual-shell${nightMode ? " manual-night" : ""}`}>
      <aside className="manual-sidebar">
        <a className="manual-brand" href="#manual-top">
          <span className="manual-brand-mark" aria-hidden="true">
            <img src="/inkscribe.svg" alt="" />
          </span>
          <span><strong>INKSCRIBE</strong><small>USER MANUAL</small></span>
        </a>
        <nav aria-label="Manual table of contents">
          <h2>Contents</h2>
          {SECTIONS.map((section, index) => (
            <a href={`#${section.id}`} key={section.id}>
              <span>{String(index + 1).padStart(2, "0")}</span>{section.title}
            </a>
          ))}
        </nav>
      </aside>
      <main className="manual-content" id="manual-top">
        <header className="manual-hero">
          <span className="manual-eyebrow">INKSCRIBE · HELP</span>
          <h1>User Manual</h1>
          <p>A guide to writing, organizing, exporting, and customizing your screenplay workspace.</p>
        </header>

        <section id="getting-started">
          <h2>Getting started</h2>
          <p>Inkscribe is an offline-first writing workspace. The top menu tabs switch the ribbon tools; the work area below changes between your script and planning views. The document name is shown in the title bar.</p>
          <ul>
            <li><strong>File</strong> starts a screenplay, opens a local file, saves, exports a project copy, or prints.</li>
            <li><strong>Home</strong> provides screenplay elements, Find, ScriptNotes, Navigator, and story tools.</li>
            <li><strong>Edit</strong> contains Find &amp; Replace, Select All, and Script Statistics.</li>
            <li><strong>View</strong> switches the main workspace and controls the outline and Focus Mode.</li>
            <li><strong>Format</strong> changes script text size and can reformat screenplay elements.</li>
            <li><strong>Insert</strong> adds screenplay elements, notes, or a title page.</li>
            <li><strong>Document</strong> opens title-page and report views and offers print and export actions.</li>
            <li><strong>Tools</strong> contains Navigator, character tools, reports, and writing sprints.</li>
            <li><strong>Production</strong> provides scene reports, production tags, and draft printing.</li>
            <li><strong>Help</strong> opens this manual and restores the default layout.</li>
          </ul>
          <h3>Quick keyboard shortcuts</h3>
          <ul>
            <li><kbd>Ctrl</kbd>+<kbd>N</kbd> / <kbd>Cmd</kbd>+<kbd>N</kbd>: start a new document.</li>
            <li><kbd>Ctrl</kbd>+<kbd>S</kbd> / <kbd>Cmd</kbd>+<kbd>S</kbd>: save the current screenplay.</li>
            <li><kbd>Ctrl</kbd>+<kbd>F</kbd> / <kbd>Cmd</kbd>+<kbd>F</kbd>: open Find &amp; Replace.</li>
            <li><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>: toggle Focus Mode.</li>
            <li><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd>: show or hide the Navigator.</li>
            <li><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>: open or close Smart Navigator.</li>
            <li><kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd>: cycle the focused screenplay line's element type.</li>
            <li><kbd>Enter</kbd>: create the next screenplay element; <kbd>Shift</kbd>+<kbd>Enter</kbd>: insert a line break.</li>
            <li><kbd>Ctrl</kbd>+<kbd>D</kbd> / <kbd>Cmd</kbd>+<kbd>D</kbd>: duplicate the focused screenplay element.</li>
            <li><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd>: toggle dual dialogue.</li>
            <li><kbd>Ctrl</kbd>+<kbd>C</kbd> / <kbd>Cmd</kbd>+<kbd>C</kbd>: copy the selection; <kbd>Ctrl</kbd>+<kbd>X</kbd> / <kbd>Cmd</kbd>+<kbd>X</kbd>: cut it; <kbd>Ctrl</kbd>+<kbd>V</kbd> / <kbd>Cmd</kbd>+<kbd>V</kbd>: paste.</li>
            <li><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>: save a copy of the project.</li>
            <li><kbd>Ctrl</kbd>+<kbd>P</kbd> / <kbd>Cmd</kbd>+<kbd>P</kbd>: print or save the screenplay as a PDF.</li>
            <li><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>: export Final Draft; <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd>: export Fountain.</li>
          </ul>
        </section>

        <section id="startup-templates">
          <h2>Home screen and templates</h2>
          <p>By default, each launch opens the home screen; change this in Settings to resume directly in the last project instead. Choose <strong>New document</strong> to browse templates, <strong>Open document</strong> to select a local project, select a recent project to reopen it, or drag a screenplay file onto the home screen. In the desktop app, dropped files keep their full path, so Save updates the original file and backups remain associated with it. In a browser, file access does not expose the original path, so saving uses the normal download flow.</p>
          <p>The template chooser opens on <strong>Recent</strong>, with <strong>Blank Script</strong> pinned first and selected. Use <strong>Close</strong>, the top-right <strong>×</strong>, or <kbd>Esc</kbd> to dismiss it. The category tabs include Structure, Scripts, TV, Graphic Novel, Text, My Templates, and Imported. Structure templates can start with beat cards; script templates include screenplay, stageplay, podcast, television, and beginner examples.</p>
          <p>Choose a template and select <strong>Create document</strong>. The new project is unsaved until you save it. Text-category templates use the existing script editor and do not provide word-processor page formatting.</p>
          <p>Select <strong>Customize preset</strong> to change its name, category, description, starter script elements, and starter beats. Choose <strong>Save custom preset</strong> to store it on this device under My Templates. Custom presets can be selected, edited, reused for new projects, and deleted from My Templates.</p>
          <p>In the desktop app, open <strong>Imported</strong> and choose a folder containing Final Draft <code>.fdxt</code> templates or <code>.fdx</code> scripts. You can also set or change this folder in <strong>Settings &gt; System locations</strong>. Inkscribe scans the folder when the template chooser opens and leaves original files unchanged. Imported text, supported screenplay element types, and basic title-page fields become editable Inkscribe content. Conversion is in beta and is not exact: Final Draft page layout, element styles, headers and footers, SmartType, macros, and other metadata may not transfer, and some files may fail to import. Review the warning shown for imported templates before using them.</p>
          <p><kbd>Ctrl</kbd>+<kbd>N</kbd> / <kbd>Cmd</kbd>+<kbd>N</kbd> opens the template chooser. If the current project has changes since its last save—or since creating a new document—Inkscribe asks whether to save or discard them before continuing. An untouched new document closes or switches without a prompt.</p>
        </section>

        <section id="writing">
          <h2>Writing the screenplay</h2>
          <p>The Script Editor displays screenplay pages with numbered lines. Each line is a screenplay element with a type selector, text field, add-note button, and remove button.</p>
          <h3>Element types</h3>
          <ul>
            <li><strong>Scene heading:</strong> establishes the scene location and time (for example, INT. OFFICE - DAY).</li>
            <li><strong>Action:</strong> describes visible action, setting, and events.</li>
            <li><strong>Character:</strong> a character cue above their dialogue.</li>
            <li><strong>Dialogue:</strong> spoken text for the preceding character cue.</li>
            <li><strong>Parenthetical:</strong> a brief direction associated with dialogue.</li>
            <li><strong>Transition:</strong> a transition between scenes, such as CUT TO:.</li>
            <li><strong>Shot:</strong> a camera or shot direction.</li>
          </ul>
          <p>Choose an element from the selector beside a line, or use the element buttons in Home, Insert, or the editor toolbar. Press <kbd>Tab</kbd> to cycle to the next element type or <kbd>Shift</kbd>+<kbd>Tab</kbd> to cycle backward. Press <kbd>Enter</kbd> to create the next line using a context-sensitive element type; <kbd>Shift</kbd>+<kbd>Enter</kbd> inserts a line break in the current text field. Use the add-line button at the end of the script to append an action line.</p>
          <p>Character and Scene Heading fields offer suggestions based on names and headings already in the screenplay. Start typing to filter; use <kbd>↑</kbd> / <kbd>↓</kbd> to choose a suggestion, <kbd>Enter</kbd> to accept it, or <kbd>Esc</kbd> to dismiss the list.</p>
          <p>While editing any screenplay text element, press <kbd>Ctrl</kbd>+<kbd>B</kbd> to toggle bold, <kbd>Ctrl</kbd>+<kbd>U</kbd> to toggle underline, or <kbd>Ctrl</kbd>+<kbd>I</kbd> to toggle italics. On macOS, use <kbd>Cmd</kbd> instead of <kbd>Ctrl</kbd>. These shortcuts do not add formatting buttons, and the screenplay element's default styling remains in effect.</p>
          <p>Press <kbd>Ctrl</kbd>+<kbd>A</kbd> / <kbd>Cmd</kbd>+<kbd>A</kbd> in a script text field to select all text in the current element. Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd>, or choose <strong>Select All</strong> in Edit, to select all screenplay elements. Press <kbd>Backspace</kbd> or <kbd>Delete</kbd> to remove all selected elements, or press <kbd>Ctrl</kbd>+<kbd>X</kbd> / <kbd>Cmd</kbd>+<kbd>X</kbd> to cut them; embedded images are kept.</p>
          <p>Use <strong>Smaller Script</strong> and <strong>Larger Script</strong> in Format or choose a preset size in the editor toolbar. To enter a different size, select <strong>Custom size…</strong> at the bottom of the font-size dropdown. Enter a whole number from 8 to 72 px in the field that appears underneath, then press <kbd>Enter</kbd> or leave the field to apply it. The size applies to the selected element and becomes the default for new elements. Screenplay page layout and element indentation are handled by the editor.</p>
          <h3>Dual dialogue</h3>
          <p>To set two adjacent character turns as simultaneous dialogue, focus either character cue or a dialogue line in the pair—including the second cue or its dialogue—and choose <strong>Format &gt; Dual Dialogue</strong>, or press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> (<kbd>Cmd</kbd> equivalent on macOS). The paired turns display side by side in the editor and print/PDF, and pagination keeps each pair together on one page when it fits. Focus any element in the pair and repeat the command to remove the pairing. Use <kbd>Ctrl</kbd>+<kbd>D</kbd> / <kbd>Cmd</kbd>+<kbd>D</kbd> to duplicate the focused screenplay element.</p>
        </section>

        <section id="images">
          <h2>Images</h2>
          <h3>Insert an image</h3>
          <p>In the Script Editor, choose <strong>Insert &gt; Image</strong> and select an image file. The image is added after the focused screenplay element, or at the end of the script if no element is focused. You can also paste an image copied from another app while Inkscribe is open. Image files must be smaller than 15 MB; Inkscribe optimizes them for the screenplay and embeds them in the project.</p>
          <h3>Select and arrange images</h3>
          <p>Select an image in the script to show its controls. Drag the image to another position in the screenplay, or use the move up and move down buttons to reposition it one element at a time. Images remain part of the screenplay flow.</p>
          <h3>Copy, cut, and paste</h3>
          <p>With an image selected, use its Copy or Cut button, or press <kbd>Ctrl</kbd>+<kbd>C</kbd> / <kbd>Cmd</kbd>+<kbd>C</kbd> to copy and <kbd>Ctrl</kbd>+<kbd>X</kbd> / <kbd>Cmd</kbd>+<kbd>X</kbd> to cut. Paste with <kbd>Ctrl</kbd>+<kbd>V</kbd> / <kbd>Cmd</kbd>+<kbd>V</kbd> to insert the copied image after the selected image. Inkscribe keeps an internal copy for reliable pasting within the app; system clipboard access is also attempted where available. Saving an Inkscribe JSON project preserves embedded images.</p>
        </section>

        <section id="navigation">
          <h2>Navigator and notes</h2>
          <p>The Navigator is the left sidebar. Toggle it from Home or the bottom status bar. Its tabs provide four ways to work with the current draft:</p>
          <ul>
            <li><strong>Script:</strong> lists scene headings. Select a scene to jump to it in the script.</li>
            <li><strong>Characters:</strong> lists character cues and their counts. Select a character to jump to a cue.</li>
            <li><strong>Notes:</strong> stores ScriptNotes anchored to screenplay elements. Add notes from a line, a scene, the Home ribbon, or this tab. Select a note anchor to return to its line; edit its text or delete it here.</li>
            <li><strong>Tags:</strong> add production-tag labels to the project. Selecting a listed tag puts its text back into the tag field; duplicate and blank tags are ignored.</li>
          </ul>
          <p>Scene and character lists are generated from screenplay elements. Add scene headings or character cues in the script for them to appear.</p>
          <h3>Smart Navigator</h3>
          <p>Choose <strong>Smart Navigator</strong> beside Hide/Show Navigator in the bottom-left status bar to open a separate window. It displays live word, remaining-page, and scene counts, and provides previous/next navigation for scenes and dialogue cues. To jump between a character's appearances, select that character and choose Previous occurrence or Next occurrence; character and dialogue controls are disabled when the script has no matching cues.</p>
          <p>Use the outline controls to collapse or expand all groups or individual acts, sequences, and scenes. The Accessibility controls toggle Focus Mode and increase or decrease script text size. These actions update the main screenplay.</p>
          <p>Keyboard shortcuts work in the Smart Navigator as well as the script workspace: <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd> moves between scenes, and <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>←</kbd>/<kbd>→</kbd> moves between dialogue cues. Use <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> to toggle Focus Mode, <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd> to show or hide the Navigator, and <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> to open or close Smart Navigator.</p>
        </section>

        <section id="outline">
          <h2>Outline editor</h2>
          <p>The outline timeline sits above the script and organizes the story across planned pages. It includes act, sequence, and scene lanes, plus page labels and a script lane.</p>
          <ul>
            <li>Use the outline controls to add markers and edit the selected marker's title, color, and page allocation.</li>
            <li>Drag a marker to move it. Use <kbd>Ctrl</kbd>+drag to scroll the timeline, the mouse wheel to resize its page scale, or double-click a page to jump to it.</li>
            <li>Select a timeline marker, then press <kbd>Ctrl</kbd>+<kbd>A</kbd> (or <kbd>Cmd</kbd>+<kbd>A</kbd>) to select all timeline markers. Press <kbd>Delete</kbd> to remove the selected marker and its nested markers; if all markers are selected, Delete removes all outline markers.</li>
            <li>Use the chevron in the outline toolbar to minimize the timeline to its title bar or expand it again. Use the resize handle to change its height; hide or show the entire outline with the Outline Editor control in View.</li>
            <li><strong>Send to Script</strong> applies outline scenes to the screenplay. This updates the script from the outline, so review your current script before using it.</li>
          </ul>
          <p>The page scale fits the available width automatically until manually zoomed. Drag markers to adjust story placement; the timeline shows estimated script pages alongside the planned outline.</p>
        </section>

        <section id="story-tools">
          <h2>Beat Board and Index Cards</h2>
          <h3>Beat Board</h3>
          <p>Use Beat Board in Home or View to collect story moments independently of script lines. Add a beat, edit its title and description, choose a color, and optionally link it to a screenplay scene. Move beats up or down to reorder them, delete them with the remove button, and use Open to jump from a linked beat to its scene.</p>
          <h3>Index Cards</h3>
          <p>Index Cards presents the screenplay's scenes as cards with the heading, page, action summary, and element count. Move a scene earlier or later, open it in the Script Editor by selecting its title, or attach a ScriptNote. Summaries are derived from scene action; add action lines to give a scene a useful summary.</p>
        </section>

        <section id="scene-reports">
          <h2>Scenes and reports</h2>
          <h3>Scene View</h3>
          <p>Scene View shows each scene's heading, estimated page, action summary, and number of elements. Open a scene in the script or add a ScriptNote. Create a scene with New scene.</p>
          <h3>Script Reports</h3>
          <p>Reports are local analysis of the current draft. The summary counts scenes, characters, words, and estimated pages. The scene report lists heading, page, action summary, and character cues; the character report counts speaking cues. Use Print report to print or save a PDF.</p>
        </section>

        <section id="document-tools">
          <h2>Title page and formatting</h2>
          <p>Open Title Page from Insert or Document. Enter the writer and contact details on the title page; those details are included in the local print layout. Use Print / PDF to print it. The screenplay title comes from the title shown in the top bar and can be changed with Rename.</p>
          <p>The script editor and print output use screenplay-standard page margins: 1-inch top, right, and bottom margins and a 1.5-inch left margin. These margins apply consistently to scene headings, action, character cues, dialogue, parentheticals, and other screenplay elements. Page headers and footers remain in fixed positions. The bottom-left status bar has independent controls for removing the top or bottom margin, which hide the running header or footer. Format also offers Reformat Elements, which restores screenplay element types and their standard indentation and spacing.</p>
          <p>Print Preview and Print / PDF use the browser or desktop print dialog.</p>
        </section>

        <section id="files">
          <h2>Files, JSON, and autosave</h2>
          <h3>Automatic local saving</h3>
          <p>Changes to the screenplay, outline, beat cards, ScriptNotes, production tags, and title-page details are autosaved on this device. The title-bar status remains Unsaved until those changes are written to a project file. Autosave also flushes when the app is hidden or closed.</p>
          <h3>Inkscribe JSON projects</h3>
          <p><strong>Save</strong> and <strong>Save a copy</strong> create a <code>.inkscribe.json</code> project containing the screenplay document, element IDs and types, outline markers, beat cards, notes, production tags, and title-page details. This is the complete editable format. Use Open local file to reopen it; the app validates the structure before loading it. In the browser, Save downloads this project; in the desktop app it writes the associated file or opens Save As. Use <kbd>Ctrl</kbd>+<kbd>S</kbd> (or <kbd>Cmd</kbd>+<kbd>S</kbd>) to save, or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> (or <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>) to save a separate copy without changing the open file.</p>
          <p>The project JSON uses the format identifier <code>inkscribe-project</code> and a version number. Its main fields are <code>document</code>, <code>beats</code>, <code>notes</code>, <code>tags</code>, and <code>titlePage</code>. JSON is readable text, but avoid editing its structure manually unless you understand the format. Existing project files remain supported.</p>
          <h3>Open, Save, and export formats</h3>
          <ul>
            <li><strong>Open local file</strong> accepts Inkscribe JSON, Final Draft <code>.fdx</code>, Fountain, and plain-text screenplay files. The desktop quick-access Open menu also lists recent projects with their file locations.</li>
            <li><strong>Save a copy</strong> creates a complete Inkscribe JSON project without changing the open file.</li>
            <li><strong>Export Final Draft</strong> creates an FDX screenplay file; <strong>Export Fountain</strong> creates a Fountain text file. Dual dialogue is written using FDX dual-dialogue elements and Fountain's <code>^</code> cue marker. Inkscribe includes a hidden project-data comment in these exports so the app can restore the full project when their screenplay content is unchanged. Other screenplay apps can ignore the comment. Use <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> for Final Draft and <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd> for Fountain.</li>
            <li>When an exported FDX or Fountain file is edited elsewhere, opening it imports the edited screenplay rather than applying outdated embedded project data. External screenplay formats do not carry all Inkscribe-specific metadata.</li>
            <li><strong>Print / PDF</strong> prints the screenplay regardless of the current workspace. Press <kbd>Ctrl</kbd>+<kbd>P</kbd> / <kbd>Cmd</kbd>+<kbd>P</kbd> to print the screenplay. Title-page and report print buttons print their respective views; choose a PDF destination in the system dialog if available.</li>
          </ul>
          <p>The desktop app asks whether to save, discard, or cancel before closing, opening another project, or starting a new one when there are unsaved changes. A newly created document does not prompt until its screenplay, timeline, or other saved content is changed. On first launch, choose where automatic crash-recovery backups should be stored; change the folder later from <strong>File &gt; Backup location</strong> or <strong>Settings &gt; System locations</strong>. Backups are grouped in project-named folders, with UTC date-and-time filenames. While a project has unsaved changes, the app keeps the configured number of recent snapshots per project (20 by default; change this in Settings, from 1 to 100); use <strong>Restore</strong> in the title bar to browse and apply a version. The restore window identifies the open project and lists only its backups, with readable dates and times; unsaved projects are kept separate even if they have the same title. If you switch projects while the window is open, refresh the list before restoring. If a listed backup has gone missing, it is removed from the list; if no backups are found, the restore window explains how to choose another folder. Automatic backups are local to this device and are not a substitute for exporting a portable project copy.</p>
          <p>Keep an exported project backup if you need to move the draft to another device; local browser storage does not sync.</p>
        </section>

        <section id="resizing">
          <h2>Resizing and layout</h2>
          <p>The desktop app opens maximized the first time. After that, it restores the window size and maximized state from the previous session. Resize or restore the window using its title-bar controls; your choice is saved when you close the app.</p>
          <p>Drag the thin separators between panels to adjust the workspace. Each separator can also be focused with the keyboard:</p>
          <ul>
            <li><strong>Toolbar / ribbon height:</strong> drag the horizontal handle below the ribbon. With the handle focused, use Up and Down arrows.</li>
            <li><strong>Navigator width:</strong> drag the vertical handle beside the sidebar. With the handle focused, use Left and Right arrows.</li>
            <li><strong>Outline height:</strong> drag the horizontal handle beneath the outline. With the handle focused, use Up and Down arrows.</li>
          </ul>
          <p>Keyboard resizing changes dimensions in 10-pixel steps. The app enforces minimum and maximum sizes so the script remains usable. Your layout sizes are saved on this device and restored on the next launch. Choose <strong>Help &gt; Restore original layout</strong> to reset the panel dimensions.</p>
          <p>The outline timeline has its own scale: scroll the mouse wheel over it to zoom, and use Ctrl+drag to pan horizontally. This is separate from resizing the outline panel.</p>
        </section>

        <section id="find-shortcuts">
          <h2>Find and keyboard shortcuts</h2>
          <p>Find &amp; Replace is in Edit. It searches screenplay text elements, not notes or image captions. Enter a search term, then use the arrows to move between matches; Enter in the Find field also advances. Turn on <strong>Case sensitive</strong> to match capitalization or <strong>Whole word</strong> to avoid matching inside longer words. Replace changes the selected match; Replace All changes every current match. Replacement text is inserted literally. Press <kbd>Ctrl</kbd>+<kbd>F</kbd> (or <kbd>Cmd</kbd>+<kbd>F</kbd>) to open it. Press <kbd>Esc</kbd> in either field to close the bar.</p>
          <ul>
            <li><kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd>: cycle the current screenplay line's element type.</li>
            <li><kbd>F2</kbd> or <kbd>Fn</kbd>+<kbd>F12</kbd> on Mac: rename the screenplay.</li>
            <li><kbd>Enter</kbd>: add a contextually appropriate next line; <kbd>Shift</kbd>+<kbd>Enter</kbd> inserts a line break.</li>
            <li>In a script text field, <kbd>Ctrl</kbd>+<kbd>A</kbd> (or <kbd>Cmd</kbd>+<kbd>A</kbd>) selects the full script. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd> (or <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd>) selects the full script from elsewhere in the editor as well. Copy or cut this selection to transfer the complete Inkscribe project, including its metadata and layout; pasting that project into the script editor restores it.</li>
            <li>In the outline timeline, select a marker and press <kbd>Ctrl</kbd>+<kbd>A</kbd> (or <kbd>Cmd</kbd>+<kbd>A</kbd>) to select all markers; press <kbd>Delete</kbd> to remove the selection. Deleting a single marker also removes its nested markers.</li>
            <li><kbd>Ctrl</kbd>+<kbd>S</kbd> / <kbd>Cmd</kbd>+<kbd>S</kbd>: save the current file.</li>
            <li>Close the desktop app with <kbd>Alt</kbd>+<kbd>F4</kbd> (Windows/Linux), <kbd>Cmd</kbd>+<kbd>Q</kbd> or <kbd>Cmd</kbd>+<kbd>W</kbd> (macOS), or <kbd>Ctrl</kbd>+<kbd>Q</kbd> / <kbd>Ctrl</kbd>+<kbd>W</kbd> (Windows/Linux). The top-right close button works on all desktop platforms and asks whether to save unsaved changes.</li>
            <li><kbd>Ctrl</kbd>+<kbd>F</kbd> / <kbd>Cmd</kbd>+<kbd>F</kbd>: open Find &amp; Replace.</li>
            <li><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>: toggle Focus Mode.</li>
            <li><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd>: show or hide the Navigator.</li>
            <li><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>: open or close Smart Navigator.</li>
            <li><kbd>Ctrl</kbd>+<kbd>D</kbd> / <kbd>Cmd</kbd>+<kbd>D</kbd>: duplicate the focused screenplay element.</li>
            <li><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd>: toggle dual dialogue for the focused character cue or dialogue line.</li>
            <li><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd>: export Fountain.</li>
            <li><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>: save a copy of the current project.</li>
            <li>Use <strong>Edit &gt; Undo</strong> and <strong>Edit &gt; Redo</strong>, or <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Cmd</kbd>+<kbd>Z</kbd> to undo and <kbd>Ctrl</kbd>+<kbd>Y</kbd> or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> (Cmd equivalents on macOS) to redo. History includes screenplay text and elements, outline changes, beats, notes, tags, title-page fields, images, text formatting, and page layout settings. Text edits in a focused field are grouped together.</li>
          </ul>
        </section>

        <section id="sprints-focus">
          <h2>Sprints, focus, and zoom</h2>
          <p>In Tools, set a sprint duration in minutes and choose Start Sprint. The bottom status bar shows the running countdown. The sprint is a writing timer; it does not change or lock the script.</p>
          <p>Focus Mode is in View. It reduces surrounding workspace controls so you can concentrate on the script; choose Focus Mode again to return to the regular layout.</p>
          <p>The status bar shows the current page and scene count. In Script view, use the percentage control to choose a zoom preset (50%, 75%, 100%, 125%, 150%, or 200%). Double-click the zoom value to return to 100%. This changes viewing scale, not script formatting.</p>
        </section>

        <section id="appearance">
          <h2>Appearance</h2>
          <p>Open Settings from the version badge on the home screen or next to Home in the editor to manage system locations and app preferences. Set a default folder for project open/save dialogs, choose whether launch opens Home or resumes the last project, and adjust how many recovery snapshots are kept. In Preferences, use Appearance to switch between light and dark themes. Your choice is remembered on this device; a first-time launch defaults to dark mode. The manual uses the same saved appearance setting.</p>
        </section>

        <section id="offline-use">
          <h2>Offline use</h2>
          <p>Inkscribe works offline. Drafts, notes, beats, tags, and layout preferences are stored locally on the device. Nothing is synchronized automatically, so export a JSON project when you need a portable backup.</p>
        </section>

        <footer className="manual-footer">
          <a href="#manual-top">Back to top ↑</a>
          <span>Inkscribe User Manual</span>
        </footer>
      </main>
    </div>
  );
}
