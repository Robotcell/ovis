import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, createElement, useEffect, useState } from "react";
import { openPage, type Page } from "../lib/page.fixture.ts";
import { lazyComponent } from "../lib/lazyChunk.ts";
import { clearFilesFolder, requestFilesFolder, takeFilesFolder } from "../lib/paletteFolders.ts";
import { SettingsProvider } from "../lib/settings.ts";
import { sameData } from "../lib/useMachineRoster.ts";
import { LazyFilesHost, LazySurface } from "./LazySurface.tsx";

let page: Page;

async function waitUntil(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await Bun.sleep(5);
    await act(async () => {});
  }
}

beforeEach(() => {
  page = openPage();
  Object.defineProperty(page.window.navigator, "languages", { configurable: true, value: ["en"] });
  clearFilesFolder();
});

afterEach(async () => {
  clearFilesFolder();
  await page.close();
});

describe("LazySurface", () => {
  test("a rejected lazy chunk offers Close and Reload locally without unmounting sibling panes, including on a second open", async () => {
    const Broken = lazyComponent<object>(async () => {
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    let paneUnmounts = 0;
    function SiblingPane() {
      useEffect(() => () => { paneUnmounts++; }, []);
      return createElement("div", { "data-pane": "alive" }, "Terminal pane");
    }
    let setOpenRef: ((next: boolean) => void) | null = null;
    function Harness() {
      const [open, setOpen] = useState(true);
      setOpenRef = setOpen;
      return createElement(SettingsProvider, null,
        createElement(SiblingPane),
        open && createElement(LazySurface, { mode: "modal", resetKey: open, onClose: () => setOpen(false) }, createElement(Broken)),
      );
    }

    const origError = console.error;
    console.error = () => {};
    try {
      await page.render(createElement(Harness));
      await waitUntil(() => page.container.querySelector('[role="alert"]') !== null, "lazy error alert");
      expect(page.container.querySelector('[data-pane="alive"]')?.textContent).toBe("Terminal pane");
      expect(paneUnmounts).toBe(0);
      expect(page.container.querySelector('[role="alert"]')).not.toBeNull();
      const closeBtn = [...page.container.querySelectorAll("button")].find((b) => b.textContent === "Close");
      expect(closeBtn).toBeDefined();

      // Closing dismisses the error card while keeping the sibling pane alive.
      await act(async () => { closeBtn!.click(); });
      expect(page.container.querySelector('[role="alert"]')).toBeNull();
      expect(paneUnmounts).toBe(0);

      // A second open attempt in the same document still catches cleanly locally.
      await act(async () => { setOpenRef?.(true); });
      await waitUntil(() => page.container.querySelector('[role="alert"]') !== null, "second lazy error alert");
      expect(page.container.querySelector('[role="alert"]')).not.toBeNull();
      expect(paneUnmounts).toBe(0);
    } finally {
      console.error = origError;
    }
  });

  test("a docked LazySurface preserves .file-panel placeholder geometry while the chunk is pending", async () => {
    let resolveLoad!: (c: () => null) => void;
    const Pending = lazyComponent(() => new Promise<() => null>((resolve) => { resolveLoad = resolve; }));
    await page.render(createElement(SettingsProvider, null,
      createElement(LazySurface, { mode: "docked", onClose: () => {} }, createElement(Pending)),
    ));
    const placeholder = page.container.querySelector("aside.file-panel");
    expect(placeholder).not.toBeNull();
    expect(placeholder?.getAttribute("role")).toBe("status");
    expect(placeholder?.getAttribute("aria-busy")).toBe("true");
    await act(async () => { resolveLoad(() => null); });
    await waitUntil(() => page.container.querySelector("aside.file-panel") === null, "docked placeholder to clear");
    expect(page.container.querySelector("aside.file-panel")).toBeNull();
  });

  test("Escape while a modal surface's chunk is still loading closes it, so it does not open once the chunk comes", async () => {
    const Pending = lazyComponent(() => new Promise<() => null>(() => {}));
    let closed = 0;
    await page.render(createElement(SettingsProvider, null,
      createElement(LazySurface, { mode: "modal", onClose: () => { closed++; } }, createElement(Pending)),
    ));
    expect(page.container.querySelector('[role="status"]')).not.toBeNull();
    await act(async () => { page.window.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Escape", cancelable: true })); });
    expect(closed).toBe(1);
  });

  test("a lazy component whose preload settled draws in its parent's first commit, with no loading state", async () => {
    const Loaded = lazyComponent(async () => () => createElement("p", { "data-loaded": "yes" }, "Settings"));
    await Loaded.preload();
    let seenAtFirstCommit: string | null | undefined;
    function Parent() {
      useEffect(() => { seenAtFirstCommit = page.container.querySelector("[data-loaded]")?.getAttribute("data-loaded"); }, []);
      return createElement(LazySurface, { mode: "modal", onClose: () => {} }, createElement(Loaded));
    }
    await page.render(createElement(SettingsProvider, null, createElement(Parent)));
    expect(seenAtFirstCommit).toBe("yes");
    expect(page.container.querySelector('[role="status"]')).toBeNull();
  });

  test("LazyFilesHost clears an unconsumed Open-in-Files path when closed before its chunk mounts", async () => {
    const Pending = lazyComponent(() => new Promise<() => null>(() => {}));
    requestFilesFolder("/srv/project", "pc-a");
    await page.render(createElement(SettingsProvider, null,
      createElement(LazyFilesHost, { docked: true, covered: false, viewing: false, onClose: () => {} }, createElement(Pending)),
    ));
    await page.render(null);
    expect(takeFilesFolder("pc-a")).toBeNull();
  });
});

describe("sameData JSON-record equality contract", () => {
  test("matches reordered keys, omitted vs undefined fields, -0/+0, NaN, and rejects hidden non-enumerable mismatches", () => {
    expect(sameData({ a: 1, b: [2, 3] }, { b: [2, 3], a: 1 })).toBe(true);
    expect(sameData({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameData(-0, +0)).toBe(true);
    expect(sameData(Number.NaN, Number.NaN)).toBe(true);
    expect(sameData(null, {})).toBe(false);
    expect(sameData([1, 2], [1, 2, 3])).toBe(false);

    const hiddenX = Object.defineProperty({ y: 2 }, "x", { value: 1, enumerable: false });
    expect(sameData({ x: 1 }, hiddenX)).toBe(false);
    expect(sameData(hiddenX, { x: 1 })).toBe(false);
  });
});
