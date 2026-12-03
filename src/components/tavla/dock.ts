"use client";

import { createContext } from "react";

/**
 * The place under the board's scrolling area where the pointing bar stands (TavlaLayout keeps it, TavlaBoard hands it
 * to `Pointing`), so the bar takes room of its own instead of lying over the board. Null until it is in the page;
 * undefined outside the layout.
 */
export const BoardDockContext = createContext<HTMLElement | null | undefined>(undefined);
