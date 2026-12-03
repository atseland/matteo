"use client";

import { createContext } from "react";
import type { BoardStep } from "@/lib/board/stream";

/**
 * What the chat needs from the board v2's player: the newest answer's sentences wait for their steps (`pending`), and
 * the maths in the sentences takes the roles' colours (`colours`, by the LaTeX as written). Null without the board v2.
 */
export type TavlaChat = { latestId: string | null; pending: readonly BoardStep[]; colours: ReadonlyMap<string, string> };

export const TavlaChatContext = createContext<TavlaChat | null>(null);
