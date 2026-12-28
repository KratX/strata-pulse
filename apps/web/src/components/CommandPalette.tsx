"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { TIME_RANGES } from "@stratapulse/contracts";
import { workspaceCache } from "@/lib/workspace-cache";

export type ConsoleCommandDetail =
  | { type: "set_range"; value: (typeof TIME_RANGES)[number] }
  | { type: "toggle_pause" }
  | { type: "open_pipeline" }
  | { type: "filter_service"; slug: string };

let pendingConsoleCommand: ConsoleCommandDetail | null = null;

export function consumePendingConsoleCommand(): ConsoleCommandDetail | null {
  const cmd = pendingConsoleCommand;
  pendingConsoleCommand = null;
  return cmd;
}

export function dispatchConsoleCommand(detail: ConsoleCommandDetail): void {
  if (typeof window !== "undefined" && window.location.pathname === "/app") {
    window.dispatchEvent(new CustomEvent<ConsoleCommandDetail>("stratapulse:command", { detail }));
  } else {
    pendingConsoleCommand = detail;
  }
}

interface CommandItem {
  id: string;
  label: string;
  group: string;
  hint?: string;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSignOut: () => void;
}

export function CommandPalette({ open, onClose, onSignOut }: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const items = useMemo<CommandItem[]>(() => {
    const base: CommandItem[] = [
      { id: "console", label: "Go to Console", group: "Navigate", hint: "/app", action: () => router.push("/app") },
      { id: "services", label: "Go to Services & probes", group: "Navigate", hint: "/app/services", action: () => router.push("/app/services") },
      { id: "alerts", label: "Go to Alerts & incidents", group: "Navigate", hint: "/app/alerts", action: () => router.push("/app/alerts") },
      { id: "settings", label: "Go to Settings & API keys", group: "Navigate", hint: "/app/settings", action: () => router.push("/app/settings") },
      { id: "docs", label: "Open Documentation", group: "Navigate", hint: "/docs", action: () => router.push("/docs") },
      { id: "home", label: "Go to Marketing home", group: "Navigate", hint: "/", action: () => router.push("/") },
      {
        id: "pause",
        label: "Toggle live tail / pause",
        group: "Console",
        hint: "Space",
        action: () => {
          dispatchConsoleCommand({ type: "toggle_pause" });
          router.push("/app");
        },
      },
      {
        id: "pipeline",
        label: "Open Pipeline health drawer",
        group: "Console",
        hint: "Health",
        action: () => {
          dispatchConsoleCommand({ type: "open_pipeline" });
          router.push("/app");
        },
      },
      ...TIME_RANGES.map((r) => ({
        id: `range-${r}`,
        label: `Set time range: Last ${r}`,
        group: "Time range",
        hint: r,
        action: () => {
          dispatchConsoleCommand({ type: "set_range", value: r });
          router.push("/app");
        },
      })),
    ];

    const cachedSvcs = workspaceCache.console?.services ?? [];
    for (const svc of cachedSvcs.slice(0, 8)) {
      base.push({
        id: `svc-${svc.id}`,
        label: `Filter service: ${svc.name}`,
        group: "Services",
        hint: svc.slug,
        action: () => {
          dispatchConsoleCommand({ type: "filter_service", slug: svc.slug });
          router.push("/app");
        },
      });
    }

    base.push({ id: "signout", label: "Sign out", group: "Account", action: onSignOut });
    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router, onSignOut, open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.hint?.toLowerCase().includes(q) ?? false)
    );
  }, [items, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onGlobalKey, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onGlobalKey, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  function runItem(item: CommandItem) {
    onClose();
    item.action();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      className="sp-backdrop-in fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-4 pt-[14vh] backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        className="sp-fade-up w-full max-w-lg overflow-hidden rounded-xl border border-[var(--hairline-strong)] bg-[#0f1620] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setSelectedIndex((i) => Math.min(filtered.length - 1, i + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setSelectedIndex((i) => Math.max(0, i - 1));
          } else if (e.key === "Enter" && filtered[selectedIndex]) {
            e.preventDefault();
            runItem(filtered[selectedIndex]);
          }
        }}
      >
        <div className="flex items-center gap-3 border-b border-[var(--hairline)] px-4 py-3">
          <span className="font-mono text-xs text-[var(--ink-faint)]">⌘</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump, filter service, switch range..."
            className="w-full bg-transparent text-sm text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:outline-none"
          />
          <kbd className="rounded border border-[var(--hairline-strong)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-faint)]">
            ESC
          </kbd>
        </div>

        <ul className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-[var(--ink-faint)]">
              No matching commands.
            </li>
          ) : (
            filtered.map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => runItem(item)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                    idx === selectedIndex
                      ? "bg-[var(--surface-raised)] text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:bg-[var(--surface)]"
                  }`}
                >
                  <span className="truncate pr-3">{item.label}</span>
                  <span className="shrink-0 font-mono text-[11px] text-[var(--ink-faint)]">
                    {item.hint ?? item.group}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
