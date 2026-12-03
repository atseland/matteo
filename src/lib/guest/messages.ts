/** What a guest is told, in Norwegian. No server imports: the browser uses these too. */
export const GUEST_ERRORS = {
  disabled: { code: "GUEST_DISABLED", message: "Det går ikke an å prøve uten konto akkurat nå. Lag en gratis konto i stedet." },
  addressLimit: {
    code: "GUEST_ADDRESS_LIMIT_REACHED",
    message: "Det er laget mange gjestekontoer fra nettverket ditt i dag. Lag en gratis konto, eller prøv igjen i morgen.",
  },
  dailyLimit: {
    code: "GUEST_DAILY_LIMIT_REACHED",
    message: "Det er mange som prøver Matteo i dag. Lag en gratis konto, eller kom tilbake i morgen.",
  },
  notAllowed: { code: "GUEST_NOT_ALLOWED", message: "Dette kan du ikke gjøre som gjest. Lag en konto først." },
} as const;

export const GUEST_CONNECT_MESSAGE = "Som gjest kan du ikke koble til en egen AI-konto. Lag en konto først.";

export const GITHUB_URL = "https://github.com/atseland/matteo";

export const daysLabel = (days: number) => `${days} ${days === 1 ? "dag" : "dager"}`;
