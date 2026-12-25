"use client";

import { useState } from "react";

export function CopyButton({
  text,
  label = "Copy",
  className = "btn btn-quiet btn-small",
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed"); // The browser blocked the clipboard.
    }
    setTimeout(() => setState("idle"), 1600);
  }
  return (
    <button type="button" className={className} onClick={copy} aria-live="polite">
      {state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : label}
    </button>
  );
}
