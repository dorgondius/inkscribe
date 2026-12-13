import { useEffect, useRef, useState, type MouseEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { OutlineLevel } from "./outline";

export type SmartNavigatorAction =
  | { type: "navigate-scene"; direction: -1 | 1 }
  | { type: "navigate-dialogue"; direction: -1 | 1 }
  | { type: "navigate-character"; character: string; direction: -1 | 1 }
  | { type: "set-outline-group"; level: OutlineLevel; collapsed: boolean }
  | { type: "set-all-outline-groups"; collapsed: boolean }
  | { type: "toggle-focus-mode" }
  | { type: "toggle-navigator" }
  | { type: "toggle-smart-navigator" };

export type SmartNavigatorState = {
  characters: Array<{ name: string; count: number }>;
  wordCount: number;
  currentPage: number;
  totalPages: number;
  pagesRemaining: number;
  sceneCount: number;
  dialogueCueCount: number;
  collapsedOutlineLevels: OutlineLevel[];
  focusMode: boolean;
  nightMode: boolean;
};

export type SmartNavigatorMessage =
  | { type: "state"; state: SmartNavigatorState }
  | { type: "request-state" }
  | { type: "action"; action: SmartNavigatorAction };

const CHANNEL_NAME = "inkscribe-smart-navigator";
const EMPTY_STATE: SmartNavigatorState = {
  characters: [],
  wordCount: 0,
  currentPage: 1,
  totalPages: 1,
  pagesRemaining: 0,
  sceneCount: 0,
  dialogueCueCount: 0,
  collapsedOutlineLevels: [],
  focusMode: false,
  nightMode: false,
};

export default function SmartNavigator() {
  const [navigatorState, setNavigatorState] = useState(EMPTY_STATE);
  const [selectedCharacter, setSelectedCharacter] = useState("");
  const [sendError, setSendError] = useState("");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [mainAppFocused, setMainAppFocused] = useState(false);
  const [navigatorFocused, setNavigatorFocused] = useState(false);
  const [pinStateReady, setPinStateReady] = useState(false);
  const channelRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const currentWindow = getCurrentWindow();
    void Promise.all([currentWindow.isAlwaysOnTop(), currentWindow.isFocused()])
      .then(([alwaysOnTop, focused]) => {
        if (!active) return;
        setIsPinned(alwaysOnTop);
        setNavigatorFocused(focused);
      })
      .catch((error: unknown) => {
        console.error("Could not read the smart navigator pin state.", error);
        if (active) setSendError("Could not read the smart navigator pin state.");
      })
      .finally(() => {
        if (active) setPinStateReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlistenMainFocus: (() => void) | undefined;
    let unlistenNavigatorFocus: (() => void) | undefined;
    const setupFocusListeners = async () => {
      try {
        unlistenMainFocus = await listen<boolean>("smart-navigator:main-focus", (event) => {
          setMainAppFocused(event.payload);
        });
        if (!active) {
          unlistenMainFocus();
          return;
        }
        unlistenNavigatorFocus = await getCurrentWindow().onFocusChanged(({ payload }) => {
          setNavigatorFocused(payload);
        });
        if (!active) {
          unlistenNavigatorFocus();
          return;
        }
        await emit("smart-navigator:request-main-focus");
      } catch (error) {
        console.error("Could not track Inkscribe window focus for Smart Navigator.", error);
        setSendError("Could not track Inkscribe window focus for pinning.");
      }
    };
    void setupFocusListeners();
    return () => {
      active = false;
      unlistenMainFocus?.();
      unlistenNavigatorFocus?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri() || !pinStateReady) return;
    const shouldStayOnTop = isPinned && (mainAppFocused || navigatorFocused);
    void getCurrentWindow()
      .setAlwaysOnTop(shouldStayOnTop)
      .catch((error: unknown) => {
        console.error("Could not update the smart navigator pin state.", error);
        setSendError("Could not update the smart navigator pin state.");
      });
  }, [isPinned, mainAppFocused, navigatorFocused, pinStateReady]);

  useEffect(() => {
    let active = true;
    if (isTauri()) {
      let unlistenState: (() => void) | undefined;
      const setup = async () => {
        try {
          unlistenState = await listen<SmartNavigatorState>("smart-navigator:state", (event) => {
            setNavigatorState(event.payload);
            setSelectedCharacter((current) =>
              event.payload.characters.some((character) => character.name === current)
                ? current
                : event.payload.characters[0]?.name ?? "",
            );
          });
          if (active) await emit("smart-navigator:request-state");
        } catch (error) {
          console.error("Could not connect the smart navigator window.", error);
          setSendError("Could not connect to the screenplay window.");
        }
      };
      void setup();
      return () => {
        active = false;
        unlistenState?.();
      };
    }

    if (typeof BroadcastChannel === "undefined") {
      setSendError("This browser does not support window-to-window navigation.");
      return;
    }
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = channel;
    channel.onmessage = (event: MessageEvent<SmartNavigatorMessage>) => {
      if (event.data.type !== "state") return;
      const state = event.data.state;
      setNavigatorState(state);
      setSelectedCharacter((current) =>
        state.characters.some((character) => character.name === current)
          ? current
          : state.characters[0]?.name ?? "",
      );
    };
    channel.postMessage({ type: "request-state" } satisfies SmartNavigatorMessage);
    return () => {
      active = false;
      channel.close();
      channelRef.current = null;
    };
  }, []);

  const sendAction = async (action: SmartNavigatorAction) => {
    setSendError("");
    try {
      if (isTauri()) {
        const { emit } = await import("@tauri-apps/api/event");
        await emit("smart-navigator:action", action);
      } else {
        channelRef.current?.postMessage({ type: "action", action } satisfies SmartNavigatorMessage);
      }
    } catch (error) {
      console.error("Could not send a smart navigator action.", error);
      setSendError("Could not send the navigation command to the screenplay window.");
    }
  };

  const closeWindow = async () => {
    if (!isTauri()) {
      window.close();
      return;
    }
    try {
      await getCurrentWindow().close();
    } catch (error) {
      console.error("Could not close the smart navigator window.", error);
      setSendError("Could not close the smart navigator window.");
    }
  };

  const hideWindow = async () => {
    try {
      await getCurrentWindow().hide();
    } catch (error) {
      console.error("Could not hide the smart navigator window.", error);
      setSendError("Could not hide the smart navigator window.");
    }
  };

  const toggleMaximize = async () => {
    try {
      await getCurrentWindow().toggleMaximize();
    } catch (error) {
      console.error("Could not maximize the smart navigator window.", error);
      setSendError("Could not maximize the smart navigator window.");
    }
  };

  const togglePin = async () => {
    setSendError("");
    setIsPinned((pinned) => !pinned);
  };

  const startHeaderDrag = async (event: MouseEvent<HTMLElement>) => {
    if (!isTauri() || event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest("button, a, input, select, textarea, [contenteditable='true']")) return;

    try {
      await getCurrentWindow().startDragging();
    } catch (error) {
      console.error("Could not move the smart navigator window.", error);
      setSendError("Could not move the smart navigator window.");
    }
  };

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.defaultPrevented || event.isComposing) return;
      let action: SmartNavigatorAction | undefined;
      if (event.key === "ArrowUp") action = { type: "navigate-scene", direction: -1 };
      else if (event.key === "ArrowDown") action = { type: "navigate-scene", direction: 1 };
      else if (event.key === "ArrowLeft") action = { type: "navigate-dialogue", direction: -1 };
      else if (event.key === "ArrowRight") action = { type: "navigate-dialogue", direction: 1 };
      else if (event.key.toLowerCase() === "f") action = { type: "toggle-focus-mode" };
      else if (event.key.toLowerCase() === "n") action = { type: "toggle-navigator" };
      else if (event.key.toLowerCase() === "s") action = { type: "toggle-smart-navigator" };
      if (!action) return;
      if (event.repeat && ["f", "n", "s"].includes(event.key.toLowerCase())) return;
      event.preventDefault();
      void sendAction(action);
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const characterOptions = navigatorState.characters;

  return (
    <main className={`smart-navigator${navigatorState.nightMode ? " night-mode" : ""}`}>
      <header className="smart-navigator-header" onMouseDown={(event) => void startHeaderDrag(event)}>
        <div>
          <p>INKSCRIBE TOOLS</p>
          <div className="smart-navigator-title-row">
            <h1>Smart navigator</h1>
            <button
              aria-controls={shortcutsOpen ? "smart-navigator-shortcuts" : undefined}
              aria-expanded={shortcutsOpen}
              aria-label={shortcutsOpen ? "Hide keyboard shortcuts" : "Show keyboard shortcuts"}
              className="smart-navigator-shortcuts-toggle"
              onClick={() => setShortcutsOpen((open) => !open)}
              title="Keyboard shortcuts"
              type="button"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20">
                <rect x="1.5" y="4" width="17" height="12" rx="2" />
                <path d="M4 7h1m2 0h1m2 0h1m2 0h1m2 0h1M4 10h1m2 0h1m2 0h1m2 0h1m2 0h1M7 13h6" />
              </svg>
            </button>
          </div>
        </div>
        <div aria-label="Smart Navigator window controls" className="smart-navigator-window-controls" role="group">
          {isTauri() && (
            <>
              <button
                aria-label={isPinned ? "Unpin Smart Navigator from Inkscribe" : "Pin Smart Navigator over Inkscribe"}
                aria-pressed={isPinned}
                disabled={!pinStateReady}
                onClick={() => void togglePin()}
                title={isPinned ? "Unpin from Inkscribe" : "Pin over Inkscribe"}
                type="button"
              >
                <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M6 3h8v5l2 3v2H4v-2l2-3zM10 13v4" /></svg>
              </button>
              <button aria-label="Hide Smart Navigator" onClick={() => void hideWindow()} title="Hide" type="button">
                <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M3 10h14" /></svg>
              </button>
              <button aria-label="Maximize or restore Smart Navigator" onClick={() => void toggleMaximize()} title="Maximize or restore" type="button">
                <svg aria-hidden="true" viewBox="0 0 20 20"><rect x="4" y="4" width="12" height="12" rx="1" /></svg>
              </button>
            </>
          )}
          <button aria-label="Close Smart Navigator" className="smart-navigator-close" onClick={() => void closeWindow()} title="Close" type="button">
            <svg aria-hidden="true" viewBox="0 0 20 20"><path d="m5 5 10 10m0-10L5 15" /></svg>
          </button>
        </div>
      </header>

      {shortcutsOpen && (
        <section
          aria-labelledby="smart-navigator-shortcuts-title"
          className="smart-navigator-shortcuts"
          id="smart-navigator-shortcuts"
        >
          <h2 id="smart-navigator-shortcuts-title">Keyboard shortcuts</h2>
          <p>On macOS, use Cmd instead of Ctrl.</p>
          <ul>
            <li><span><kbd>Ctrl</kbd>+<kbd>N</kbd> / <kbd>Cmd</kbd>+<kbd>N</kbd></span><span>New document</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>S</kbd> / <kbd>Cmd</kbd>+<kbd>S</kbd></span><span>Save screenplay</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>F</kbd> / <kbd>Cmd</kbd>+<kbd>F</kbd></span><span>Find &amp; Replace</span></li>
            <li><span><kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd></span><span>Cycle element type</span></li>
            <li><span><kbd>Enter</kbd> / <kbd>Shift</kbd>+<kbd>Enter</kbd></span><span>Next element / line break</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>D</kbd> / <kbd>Cmd</kbd>+<kbd>D</kbd></span><span>Duplicate element</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd></span><span>Toggle dual dialogue</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>C</kbd> / <kbd>Cmd</kbd>+<kbd>C</kbd></span><span>Copy selection</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>X</kbd> / <kbd>Cmd</kbd>+<kbd>X</kbd></span><span>Cut selection</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>V</kbd> / <kbd>Cmd</kbd>+<kbd>V</kbd></span><span>Paste</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd></span><span>Save a copy</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>P</kbd> / <kbd>Cmd</kbd>+<kbd>P</kbd></span><span>Print / PDF</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd></span><span>Export Final Draft</span></li>
            <li><span><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd> / <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd></span><span>Export Fountain</span></li>
            <li><span><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd></span><span>Previous / next scene</span></li>
            <li><span><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>←</kbd>/<kbd>→</kbd></span><span>Previous / next dialogue cue</span></li>
            <li><span><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd></span><span>Toggle Focus Mode</span></li>
            <li><span><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd></span><span>Show / hide Navigator</span></li>
            <li><span><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd></span><span>Open / close Smart Navigator</span></li>
          </ul>
        </section>
      )}

      <div className="smart-navigator-content">
        <section aria-label="Screenplay statistics" className="smart-navigator-stats">
          <div><span>Words</span><strong aria-live="polite">{navigatorState.wordCount.toLocaleString()}</strong></div>
          <div><span>Pages left</span><strong aria-live="polite">{navigatorState.pagesRemaining}</strong></div>
          <div><span>Scenes</span><strong aria-live="polite">{navigatorState.sceneCount}</strong></div>
        </section>

        <section className="smart-navigator-section">
          <h2>Navigate the script</h2>
          <div className="smart-navigator-button-grid">
            <button disabled={navigatorState.sceneCount === 0} onClick={() => void sendAction({ type: "navigate-scene", direction: -1 })} type="button">Previous scene</button>
            <button disabled={navigatorState.sceneCount === 0} onClick={() => void sendAction({ type: "navigate-scene", direction: 1 })} type="button">Next scene</button>
            <button disabled={navigatorState.dialogueCueCount === 0} onClick={() => void sendAction({ type: "navigate-dialogue", direction: -1 })} type="button">Previous dialogue cue</button>
            <button disabled={navigatorState.dialogueCueCount === 0} onClick={() => void sendAction({ type: "navigate-dialogue", direction: 1 })} type="button">Next dialogue cue</button>
          </div>
          <p className="smart-navigator-shortcut-hint">
            Shortcuts: <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd> scenes,
            {" "}<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>←</kbd>/<kbd>→</kbd> dialogue cues.
          </p>
        </section>

        <section className="smart-navigator-section">
          <h2>Character occurrences</h2>
          <label className="smart-navigator-field">
            <span>Character</span>
            <select
              aria-label="Character to navigate"
              disabled={!characterOptions.length}
              onChange={(event) => setSelectedCharacter(event.target.value)}
              value={selectedCharacter}
            >
              {characterOptions.length
                ? characterOptions.map((character) => (
                    <option key={character.name} value={character.name}>
                      {character.name} ({character.count})
                    </option>
                  ))
                : <option value="">No character cues yet</option>}
            </select>
          </label>
          <div className="smart-navigator-button-grid">
            <button disabled={!selectedCharacter} onClick={() => void sendAction({ type: "navigate-character", character: selectedCharacter, direction: -1 })} type="button">Previous occurrence</button>
            <button disabled={!selectedCharacter} onClick={() => void sendAction({ type: "navigate-character", character: selectedCharacter, direction: 1 })} type="button">Next occurrence</button>
          </div>
        </section>

        <section className="smart-navigator-section">
          <h2>Outline groups</h2>
          <div className="smart-navigator-button-grid">
            <button onClick={() => void sendAction({ type: "set-all-outline-groups", collapsed: true })} type="button">Collapse all groups</button>
            <button onClick={() => void sendAction({ type: "set-all-outline-groups", collapsed: false })} type="button">Expand all groups</button>
          </div>
          <div className="smart-navigator-group-list">
            {([
              ["act", "Acts"],
              ["sequence", "Sequences"],
              ["scene", "Scenes"],
            ] as const).map(([level, label]) => {
              const collapsed = navigatorState.collapsedOutlineLevels.includes(level);
              return (
                <button
                  aria-pressed={collapsed}
                  key={level}
                  onClick={() => void sendAction({ type: "set-outline-group", level, collapsed: !collapsed })}
                  type="button"
                >
                  {collapsed ? `Expand ${label}` : `Collapse ${label}`}
                </button>
              );
            })}
          </div>
        </section>

        <section className="smart-navigator-section">
          <h2>Accessibility</h2>
          <div className="smart-navigator-button-grid">
            <button
              className="smart-navigator-focus-toggle"
              onClick={() => void sendAction({ type: "toggle-focus-mode" })}
              type="button"
            >
              {navigatorState.focusMode ? "Exit focus mode" : "Enter focus mode"}
            </button>
          </div>
        </section>

        {sendError && <p className="smart-navigator-error" role="alert">{sendError}</p>}
      </div>
    </main>
  );
}
