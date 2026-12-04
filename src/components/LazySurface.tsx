import { Suspense, useEffect, type ReactNode } from "react";
import { useT } from "../lib/i18n.ts";
import { clearFilesFolder } from "../lib/paletteFolders.ts";
import { usePhoneSheetBack } from "../lib/sheetHistory.ts";
import { RenderBoundary } from "./RenderBoundary.tsx";

export type LazySurfaceMode = "docked" | "modal" | "page";

/** Escape closes the surface while its chunk loads or after it failed, as the surface itself would once drawn. */
function useEscapeClose(onClose: (() => void) | undefined): void {
  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
}

function LazyLoadError({ mode, onClose }: { mode: LazySurfaceMode; onClose?: () => void }) {
  const t = useT();
  useEscapeClose(onClose);

  const card = (
    <div className="error-state" role="alert">
      <p className="error-message">{t("Ovis could not load. Check your connection, then try again.")}</p>
      <div className="app-crash-actions">
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>{t("Reload app")}</button>
        {onClose && <button type="button" className="btn" onClick={onClose}>{t("Close")}</button>}
      </div>
    </div>
  );

  if (mode === "docked") return <aside className="file-panel">{card}</aside>;
  if (mode === "page") return <main className="file-reader">{card}</main>;
  return (
    <div className="modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <div className="modal">{card}</div>
    </div>
  );
}

function LazyLoading({ mode, hidden, onClose }: { mode: LazySurfaceMode; hidden?: boolean; onClose?: () => void }) {
  const t = useT();
  // a dialog asked for and dismissed before its chunk came stays closed: the key is not lost to the wait
  useEscapeClose(mode === "modal" && !hidden ? onClose : undefined);
  if (hidden) return null;
  if (mode === "docked") {
    return (
      <aside className="file-panel" role="status" aria-busy="true">
        <p className="file-viewer-note">{t("Opening…")}</p>
      </aside>
    );
  }
  if (mode === "page") {
    return (
      <main className="file-reader">
        <p className="file-viewer-note" role="status">{t("Opening…")}</p>
      </main>
    );
  }
  return (
    <div className="modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <div className="modal">
        <p className="file-viewer-note" role="status">{t("Opening…")}</p>
      </div>
    </div>
  );
}

/**
 * Local error boundary + Suspense boundary for optional lazy-loaded surfaces so a failed chunk
 * download offers Close/Reload without crashing sibling panes, and docked/page surfaces hold
 * accessible loading state and layout geometry while the chunk arrives.
 */
export function LazySurface({ mode, resetKey = null, hidden = false, onClose, children }: {
  mode: LazySurfaceMode;
  resetKey?: unknown;
  hidden?: boolean;
  onClose?: () => void;
  children?: ReactNode;
}) {
  return (
    <RenderBoundary resetKey={resetKey} fallback={() => <LazyLoadError mode={mode} onClose={onClose} />}>
      <Suspense fallback={<LazyLoading mode={mode} hidden={hidden} onClose={onClose} />}>
        {children}
      </Suspense>
    </RenderBoundary>
  );
}

/**
 * Eager shell for lazy FilesDialog: claims phone Back history synchronously in the opening commit
 * (preventing a closing sheet's popstate from dismissing Files before its chunk mounts) and clears
 * any unconsumed "Open in Files" path when closed before mount.
 */
export function LazyFilesHost({ docked, covered, viewing, onClose, resetKey, children }: {
  docked: boolean;
  covered: boolean;
  viewing: boolean;
  onClose: () => void;
  resetKey?: unknown;
  children?: ReactNode;
}) {
  usePhoneSheetBack(onClose, !viewing && !docked, false, true);
  useEffect(() => () => clearFilesFolder(), []);
  return (
    <LazySurface mode={docked ? "docked" : "modal"} hidden={docked && covered} onClose={onClose} resetKey={resetKey}>
      {children}
    </LazySurface>
  );
}
