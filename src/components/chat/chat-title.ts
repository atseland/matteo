"use client";

import { createContext } from "react";

/** Lets the open conversation put its title in the chat layout's header (null: no conversation open). */
export const ChatTitleContext = createContext<(title: string | null) => void>(() => {});

/**
 * Lets the open conversation put buttons at the right of the header (on a laptop), such as «Send bilde fra mobilen».
 * Null: none.
 */
export const ChatHeaderActionsContext = createContext<(actions: React.ReactNode | null) => void>(() => {});
