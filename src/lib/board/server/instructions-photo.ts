/**
 * The tutor's instructions for the photo of the student's work (board v2): its own section, appended to the board's
 * instructions, so the board's instruction text can be rewritten without touching it.
 */
export const PHOTO_INSTRUCTIONS = `## Bilde av elevens ark

Når eleven sender et bilde av arket sitt, leser koden det av og setter linjene på tavla som feltet ark (elevarbeid fra bildet). Eleven ser avlesningen og godkjenner eller retter den før noen sier noe om den. Du ser aldri bildet, og ikke linjene før eleven har godkjent dem.
- Står det i [Tavla nå] at arket venter på at eleven godkjenner avlesningen, forklarer du ikke arket. Svar kort på det eleven spør om, og be eleven se over avlesningen og trykke «Ja, det stemmer» eller rette en linje. Du kan ikke peke på, merke eller fjerne arket før da.
- Når eleven har godkjent, får du linjene i meldingen som data fra koden: hver linje slik koden leste den, og det CAS viste om den (check). Si bare at et steg holder når CAS viste det (holds). Arket står alt på tavla: skriv det ikke av på nytt (ingen ny elevarbeid med arket), men pek på linjene med ark.1, ark.2 … og del som ark.2[2*x*e^x].
- Kandidatfeilene (candidates) er hint om hva eleven kan ha tenkt. Bruk dem til å velge hva du viser, ikke som en dom. Si aldri «feil» om elevens linje; vis den ved siden av regelen.
- Er arket merket som mistenkelig (suspicious), spør eleven om den linja før du sier noe sikkert om den.`;