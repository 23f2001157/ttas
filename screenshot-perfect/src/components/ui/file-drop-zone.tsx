import React, { useRef, useState, useCallback, useEffect, useMemo } from "react";
import { FileSpreadsheet, UploadCloud, X, AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { isTauriEnvironment } from "@/services/scheduler";

export interface FileDropZoneProps {
  label?: string | undefined;
  description?: string | undefined;
  accept?: string | undefined; // e.g. ".xlsx"
  multiple?: boolean | undefined;
  files?: File[] | undefined;
  onFilesSelected?: ((files: File[]) => void) | undefined;
  onFileSelected?: ((file: File) => void) | undefined;
  onFileRemoved?: ((fileName: string) => void) | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
}

export function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

async function createFilesFromPaths(paths: string[]): Promise<File[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  const files: File[] = [];
  for (const path of paths) {
    try {
      const info = await invoke<{
        name: string;
        path: string;
        size: number;
        bytes: number[];
      }>("read_dropped_file", { path });

      const uint8 = new Uint8Array(info.bytes);
      const file = new File([uint8], info.name, {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        lastModified: Date.now(),
      });
      Object.defineProperty(file, "sourcePath", {
        value: info.path,
        writable: false,
      });
      files.push(file);
    } catch (err) {
      console.error(`Failed to read dropped file at ${path}:`, err);
    }
  }
  return files;
}

export function FileDropZone({
  label = "Select or Drop Excel Workbook (.xlsx)",
  description = "Drag & drop files here, or click to browse",
  accept = ".xlsx",
  multiple = false,
  files = [],
  onFilesSelected,
  onFileSelected,
  onFileRemoved,
  disabled = false,
  className,
}: FileDropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropBoxRef = useRef<HTMLDivElement>(null);
  const dragCounter = useRef(0);
  const isDraggingRef = useRef(false);
  const lastDropTimeRef = useRef(0);

  const onFilesSelectedRef = useRef(onFilesSelected);
  onFilesSelectedRef.current = onFilesSelected;

  const onFileSelectedRef = useRef(onFileSelected);
  onFileSelectedRef.current = onFileSelected;

  const emitSelectedFiles = useCallback((selectedFiles: File[]) => {
    if (selectedFiles.length === 0) return;
    if (onFileSelectedRef.current && selectedFiles[0]) {
      onFileSelectedRef.current(selectedFiles[0]);
    }
    if (onFilesSelectedRef.current) {
      onFilesSelectedRef.current(selectedFiles);
    }
  }, []);

  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const acceptRef = useRef(accept);
  acceptRef.current = accept;

  const multipleRef = useRef(multiple);
  multipleRef.current = multiple;

  useEffect(() => {
    isDraggingRef.current = isDragging;
  }, [isDragging]);

  const acceptedExtensions = useMemo(
    () =>
      accept
        .split(",")
        .map((ext) => ext.trim().toLowerCase()),
    [accept]
  );

  // Prevent default window drop/dragover to prevent webview navigation
  useEffect(() => {
    const prevent = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);

  const isValidFile = useCallback(
    (file: File) => {
      if (acceptedExtensions.length === 0 || accept === "*") return true;
      const lowerName = file.name.toLowerCase();
      return acceptedExtensions.some((ext) => lowerName.endsWith(ext));
    },
    [acceptedExtensions, accept]
  );

  const handleFiles = useCallback(
    (incomingFiles: FileList | File[]) => {
      if (disabledRef.current) return;
      const now = Date.now();
      if (now - lastDropTimeRef.current < 400) return;
      lastDropTimeRef.current = now;

      setValidationError(null);
      const fileArray = Array.from(incomingFiles);
      if (fileArray.length === 0) return;

      const validFiles: File[] = [];
      const invalidNames: string[] = [];

      for (const file of fileArray) {
        if (isValidFile(file)) {
          validFiles.push(file);
        } else {
          invalidNames.push(file.name);
        }
      }

      if (invalidNames.length > 0) {
        setValidationError(
          `Invalid file format: ${invalidNames.join(
            ", "
          )}. Only ${acceptRef.current} files are supported.`
        );
      }

      if (validFiles.length > 0) {
        emitSelectedFiles(validFiles);
      }
    },
    [isValidFile, emitSelectedFiles]
  );

  // Tauri Native OS Drag & Drop Listener
  useEffect(() => {
    if (!isTauriEnvironment()) return;

    let unlistenFn: (() => void) | undefined;
    let cancelled = false;

    const isInsideDropBox = (pos?: { x: number; y: number } | null): boolean => {
      if (!dropBoxRef.current) return false;
      if (!pos) return true;
      const rect = dropBoxRef.current.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;

      // Check logical coordinates (macOS points match CSS client pixels directly)
      const insideLogical =
        pos.x >= rect.left - 30 &&
        pos.x <= rect.right + 30 &&
        pos.y >= rect.top - 30 &&
        pos.y <= rect.bottom + 30;

      // Check physical coordinates (scaled by devicePixelRatio)
      const clientX = pos.x / dpr;
      const clientY = pos.y / dpr;
      const insidePhysical =
        clientX >= rect.left - 30 &&
        clientX <= rect.right + 30 &&
        clientY >= rect.top - 30 &&
        clientY <= rect.bottom + 30;

      return insideLogical || insidePhysical;
    };

    const handleTauriDragDrop = async (event: any) => {
      if (cancelled || disabledRef.current) return;
      const payload = event?.payload;
      if (!payload) return;

      if (payload.type === "enter" || payload.type === "over") {
        const inside = isInsideDropBox(payload.position);
        setIsDragging(inside);
      } else if (payload.type === "leave") {
        setIsDragging(false);
      } else if (payload.type === "drop") {
        const inside = isInsideDropBox(payload.position) || isDraggingRef.current;
        setIsDragging(false);
        if (!inside) return;

        const droppedPaths: string[] = payload.paths || [];
        if (droppedPaths.length === 0) return;

        const now = Date.now();
        if (now - lastDropTimeRef.current < 400) return;
        lastDropTimeRef.current = now;

        const validPaths: string[] = [];
        const invalidNames: string[] = [];

        const exts = acceptRef.current
          .split(",")
          .map((ext) => ext.trim().toLowerCase());

        for (const p of droppedPaths) {
          let clean = p;
          try {
            if (clean.startsWith("file://")) {
              const u = new URL(clean);
              clean = decodeURIComponent(u.pathname);
            } else if (clean.includes("%")) {
              clean = decodeURIComponent(clean);
            }
          } catch {
            // Keep original if decoding fails
          }

          const lower = clean.toLowerCase();
          const fileName = clean.split("/").pop() || clean;
          const isValid =
            exts.length === 0 ||
            acceptRef.current === "*" ||
            exts.some((ext) => lower.endsWith(ext));

          if (isValid) {
            validPaths.push(p);
          } else {
            invalidNames.push(fileName);
          }
        }

        if (invalidNames.length > 0) {
          setValidationError(
            `Invalid file format: ${invalidNames.join(", ")}. Only ${acceptRef.current} files are supported.`
          );
        }

        if (validPaths.length > 0) {
          const targetPaths = multipleRef.current ? validPaths : [validPaths[0]!];
          const files = await createFilesFromPaths(targetPaths);
          if (files.length > 0) {
            emitSelectedFiles(files);
          }
        }
      }
    };

    const attachListener = async () => {
      try {
        let unlisten: (() => void) | undefined;
        try {
          const { getCurrentWebview } = await import("@tauri-apps/api/webview");
          unlisten = await getCurrentWebview().onDragDropEvent(handleTauriDragDrop);
        } catch {
          const { getCurrentWindow } = await import("@tauri-apps/api/window");
          unlisten = await getCurrentWindow().onDragDropEvent(handleTauriDragDrop);
        }

        if (cancelled) {
          unlisten?.();
        } else {
          unlistenFn = unlisten;
        }
      } catch (err) {
        console.warn("Failed to attach Tauri drag drop listener:", err);
      }
    };

    attachListener();

    return () => {
      cancelled = true;
      unlistenFn?.();
    };
  }, []);

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    dragCounter.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    e.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    dragCounter.current -= 1;
    if (dragCounter.current <= 0) {
      setIsDragging(false);
      dragCounter.current = 0;
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    setIsDragging(false);
    dragCounter.current = 0;

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files);
    }
  };

  const handleClickBrowse = () => {
    if (disabled) return;
    inputRef.current?.click();
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFiles(e.target.files);
      // Reset input value so re-selecting same file triggers onChange
      e.target.value = "";
    }
  };

  return (
    <div className={cn("space-y-3", className)}>
      {/* Drop Zone Box */}
      <div
        ref={dropBoxRef}
        onClick={handleClickBrowse}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        role="button"
        tabIndex={disabled ? -1 : 0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleClickBrowse();
          }
        }}
        className={cn(
          "relative flex flex-col items-center justify-center rounded-xl border border-dashed p-6 text-center transition-all cursor-pointer select-none",
          disabled && "opacity-50 cursor-not-allowed pointer-events-none",
          isDragging
            ? "border-silver bg-silver/15 scale-[1.01] shadow-[0_0_20px_0_oklch(0.9_0.01_275/0.25)]"
            : "border-border/80 bg-surface-2/60 hover:border-silver/40 hover:bg-surface-2/80"
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          className="hidden"
          onChange={handleInputChange}
        />

        <div className="flex flex-col items-center gap-2">
          <div
            className={cn(
              "grid size-12 place-items-center rounded-full border transition-all",
              isDragging
                ? "border-silver/60 bg-silver/20 text-silver shadow-[0_0_12px_0_oklch(0.9_0.01_275/0.3)]"
                : "border-border/60 bg-surface-3/80 text-silver/80"
            )}
          >
            {isDragging ? (
              <UploadCloud className="size-6 animate-pulse" />
            ) : (
              <FileSpreadsheet className="size-6" />
            )}
          </div>

          <div className="space-y-0.5">
            <span className="text-[13px] font-medium text-foreground">
              {label}
            </span>
            <p className="text-[11.5px] text-muted-foreground">{description}</p>
          </div>

          <div className="mt-1 flex items-center gap-1.5 rounded-full border border-border/60 bg-surface-3/50 px-2.5 py-0.5 text-[10.5px] text-muted-foreground">
            <span>Click to browse</span>
            <span>•</span>
            <span>Drag & drop</span>
          </div>
        </div>
      </div>

      {/* Validation Error Banner */}
      {validationError && (
        <div className="flex items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger">
          <AlertCircle className="size-4 shrink-0" />
          <span className="flex-1">{validationError}</span>
          <button
            type="button"
            onClick={() => setValidationError(null)}
            className="hover:opacity-80"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* File List / Selected Files Display */}
      {files.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground px-1">
            <span>
              {multiple
                ? `Selected Files (${files.length})`
                : "Selected Workbook"}
            </span>
            {!multiple && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleClickBrowse}
                className="h-6 gap-1 px-2 text-[11px] text-silver hover:text-foreground"
              >
                <RefreshCw className="size-3" />
                Replace File
              </Button>
            )}
          </div>

          <div className="grid gap-1.5 max-h-56 overflow-y-auto pr-1">
            {files.map((file) => (
              <div
                key={file.name}
                className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-surface-2/90 px-3 py-2 text-[12px] transition-colors hover:border-silver/30"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileSpreadsheet className="size-4 shrink-0 text-silver opacity-80" />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">
                      {file.name}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {formatFileSize(file.size)}
                    </div>
                  </div>
                </div>

                {onFileRemoved && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onFileRemoved(file.name);
                    }}
                    className="rounded p-1 text-muted-foreground hover:bg-surface-3 hover:text-danger transition-colors"
                    title={`Remove ${file.name}`}
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
