"use client";

import { useEffect, useRef, type RefObject } from "react";

/** Tailwind's md breakpoint: from here the sidebar is always there, and the drawer must not stay open. */
const LAPTOP = "(min-width: 48rem)";

/**
 * The phone's drawer, a modal <dialog>: focus moves into it, the page behind is inert, Escape or a tap outside closes
 * it, and focus goes back to the button that opened it. Render it only while it is open.
 */
export function MobileDrawer({
  label,
  onClose,
  returnFocus,
  children,
}: {
  label: string;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    const trigger = returnFocus.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      dialog.close();
      trigger?.focus();
    };
  }, [returnFocus]);

  // A window widened to laptop size would hide the drawer and leave the page behind it inert.
  useEffect(() => {
    const laptop = window.matchMedia(LAPTOP);
    const onChange = () => {
      if (laptop.matches) onClose();
    };
    laptop.addEventListener("change", onChange);
    return () => laptop.removeEventListener("change", onChange);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // The browser may close it without a cancel event we can stop. A late event from an earlier close is ignored.
      onClose={(e) => {
        if (!e.currentTarget.open) onClose();
      }}
      // A tap on the backdrop lands on the dialog itself.
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none max-w-none overflow-hidden border-0 bg-transparent p-0 backdrop:bg-black/50 md:hidden animate-fade-in"
    >
      {children}
    </dialog>
  );
}
