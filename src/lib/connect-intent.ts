/**
 * How the student chose to connect an AI account on «Kom i gang» (/welcome), passed to the settings page as
 * ?koble=…, which then goes there: the ChatGPT card (the login starts only when its button is pressed), the note
 * before OpenRouter, or the API key cards.
 */
export const CONNECT_INTENTS = ["chatgpt", "openrouter", "nokkel"] as const;
export type ConnectIntent = (typeof CONNECT_INTENTS)[number];
