"use client";

import { createContext } from "react";

/** Lets the open conversation put its title in the chat layout's header (null: no conversation open). */
export const ChatTitleContext = createContext<(title: string | null) => void>(() => {});
