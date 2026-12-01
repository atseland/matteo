/**
 * Load a small set of original R1 demo chunks, so the app works without the
 * (copyrighted) textbook and exam material. Embeddings are computed locally,
 * so this needs no API key.
 *
 * Skips if real content from the pipeline is already loaded; pass --force to
 * replace it anyway.
 *
 * Usage: npm run db:seed-demo [-- --force]
 */
import "../env";
import { getPool, query } from "../../src/lib/db";
import { replaceChunks, type ChunkInput } from "./chunks";

const chunk = (
  chapter: string,
  topic: string,
  content_type: ChunkInput["content_type"],
  competency_goals: string[],
  content: string
): ChunkInput => ({ subject: "R1", chapter, topic, content_type, content, competency_goals, exam_metadata: null });

const DEMO_CHUNKS: ChunkInput[] = [
  chunk("Grenseverdier", "Grenseverdi og kontinuitet", "theory", ["R1-02", "R1-09"],
    "Grenseverdien $\\lim_{x \\to a} f(x) = L$ betyr at $f(x)$ kommer så nær $L$ vi vil når $x$ er nær nok $a$ (men $x \\neq a$).\n\nFunksjonen $f$ er **kontinuerlig** i $x = a$ hvis\n$$\\lim_{x \\to a} f(x) = f(a).$$\nDet krever at $f(a)$ er definert, at grenseverdien finnes, og at de to er like."),
  chunk("Grenseverdier", "Grenseverdi med faktorisering", "example", ["R1-03"],
    "Finn $\\lim_{x \\to 2} \\dfrac{x^2 - 4}{x - 2}$.\n\nInnsetting gir $\\frac{0}{0}$, så vi faktoriserer telleren:\n$$\\frac{x^2-4}{x-2} = \\frac{(x-2)(x+2)}{x-2} = x + 2, \\quad x \\neq 2.$$\nDermed er $\\lim_{x \\to 2} \\dfrac{x^2-4}{x-2} = 2 + 2 = 4$."),
  chunk("Derivasjon", "Definisjonen av den deriverte", "rule", ["R1-02", "R1-04"],
    "Den deriverte av $f$ i $x$ er grenseverdien\n$$f'(x) = \\lim_{h \\to 0} \\frac{f(x+h) - f(x)}{h},$$\nnår den finnes. Geometrisk er $f'(a)$ stigningstallet til tangenten i punktet $(a, f(a))$."),
  chunk("Derivasjon", "Produktregelen og kjerneregelen", "rule", ["R1-04", "R1-10"],
    "**Produktregelen:** $(u \\cdot v)' = u' v + u v'$.\n\n**Kjerneregelen** brukes til å derivere en sammensatt funksjon (en funksjon inni en annen). Hvis $h(x) = f(g(x))$, der $g$ er kjernen, er\n$$h'(x) = f'(g(x)) \\cdot g'(x).$$\nEksempel: $h(x) = (3x+1)^5$ gir $h'(x) = 5(3x+1)^4 \\cdot 3 = 15(3x+1)^4$."),
  chunk("Derivasjon", "Derivasjon av eksponential- og logaritmefunksjoner", "rule", ["R1-04", "R1-10"],
    "$$(e^x)' = e^x, \\qquad (e^{kx})' = k e^{kx}, \\qquad (\\ln x)' = \\frac{1}{x}, \\qquad (a^x)' = a^x \\ln a.$$\nEksempel: $f(x) = x \\ln x$ gir med produktregelen $f'(x) = \\ln x + x \\cdot \\frac{1}{x} = \\ln x + 1$."),
  chunk("Funksjonsdrøfting", "Topp-, bunn- og vendepunkter", "theory", ["R1-05"],
    "- Der $f'(x) = 0$ og $f'$ skifter fortegn fra $+$ til $-$, har $f$ et **toppunkt**; fra $-$ til $+$ et **bunnpunkt**.\n- Der $f''(x) = 0$ og $f''$ skifter fortegn, har $f$ et **vendepunkt**.\n\nLag gjerne en fortegnslinje for $f'$ for å se hvor funksjonen vokser og avtar."),
  chunk("Funksjonsdrøfting", "Drøfting av et tredjegradspolynom", "example", ["R1-05"],
    "Gitt $f(x) = x^3 - 3x^2 + 4$.\n\n$f'(x) = 3x^2 - 6x = 3x(x-2)$, så $f'(x) = 0$ for $x = 0$ og $x = 2$. Fortegnslinjen viser toppunkt $(0, 4)$ og bunnpunkt $(2, 0)$.\n\n$f''(x) = 6x - 6 = 0$ gir $x = 1$, og $f''$ skifter fortegn der. Vendepunktet er $(1, 2)$."),
  chunk("Logaritmer", "Logaritmeregler", "rule", ["R1-07"],
    "For $a, b > 0$:\n$$\\ln(ab) = \\ln a + \\ln b, \\qquad \\ln\\left(\\frac{a}{b}\\right) = \\ln a - \\ln b, \\qquad \\ln(a^r) = r \\ln a.$$\n$\\ln x$ er den omvendte funksjonen til $e^x$: $e^{\\ln x} = x$ og $\\ln(e^x) = x$."),
  chunk("Logaritmer", "Eksponentiallikninger", "example", ["R1-07"],
    "Løs $e^{2x} = 5$.\n\nTa $\\ln$ på begge sider: $2x = \\ln 5$, så\n$$x = \\frac{\\ln 5}{2} \\approx 0{,}80.$$\nSjekk: $e^{2 \\cdot 0{,}80} = e^{1{,}61} \\approx 5$."),
  chunk("Vekst", "Eksponentiell og logistisk vekst", "theory", ["R1-08"],
    "Eksponentiell vekst: $N(t) = N_0 e^{kt}$, der veksten er proporsjonal med størrelsen.\n\nLogistisk vekst: \n$$N(t) = \\frac{B}{1 + a e^{-kt}},$$\nder $B$ er bæreevnen. Veksten er størst når $N = \\frac{B}{2}$, og flater ut mot $B$."),
  chunk("Vektorer", "Skalarprodukt i planet", "rule", ["R1-12"],
    "For $\\vec{u} = [u_1, u_2]$ og $\\vec{v} = [v_1, v_2]$ er\n$$\\vec{u} \\cdot \\vec{v} = u_1 v_1 + u_2 v_2 = |\\vec{u}|\\,|\\vec{v}| \\cos \\theta.$$\nVektorene står vinkelrett på hverandre ($\\vec{u} \\perp \\vec{v}$) hvis og bare hvis $\\vec{u} \\cdot \\vec{v} = 0$. Lengden er $|\\vec{u}| = \\sqrt{u_1^2 + u_2^2}$."),
  chunk("Vektorer", "Parameterframstilling av en linje", "theory", ["R1-11"],
    "Linjen gjennom punktet $(x_0, y_0)$ med retningsvektor $[a, b]$ har parameterframstillingen\n$$\\ell: \\begin{cases} x = x_0 + a t \\\\ y = y_0 + b t \\end{cases}, \\quad t \\in \\mathbb{R}.$$\nHver verdi av $t$ gir ett punkt på linjen."),
  chunk("Øving", "Øvingsoppgave: derivasjon og tangent", "exercise", ["R1-04", "R1-05"],
    "Gitt $f(x) = x^2 e^{-x}$.\n\na) Vis at $f'(x) = x(2 - x)e^{-x}$.\n\nb) Finn likningen for tangenten i punktet der $x = 1$."),
  chunk("Øving", "Løsning: derivasjon og tangent", "solution", ["R1-04", "R1-05"],
    "a) Produktregelen: $f'(x) = 2x e^{-x} + x^2 \\cdot (-e^{-x}) = x(2 - x)e^{-x}$.\n\nb) $f(1) = e^{-1}$ og $f'(1) = 1 \\cdot 1 \\cdot e^{-1} = e^{-1}$. Tangenten: $y - e^{-1} = e^{-1}(x - 1)$, altså $y = \\frac{x}{e}$."),
];

async function main() {
  const force = process.argv.includes("--force");
  const [{ count }] = await query<{ count: number }>(
    "SELECT count(*)::int AS count FROM content_chunks WHERE subject = 'R1'"
  );
  if (count > DEMO_CHUNKS.length && !force) {
    console.log(`Found ${count} R1 chunks from the pipeline; leaving them alone (use --force to replace).`);
  } else {
    console.log(`Loading ${DEMO_CHUNKS.length} demo chunks (first run downloads the embedding model, ~150 MB)...`);
    await replaceChunks("R1", DEMO_CHUNKS);
    console.log("✓ Demo content loaded.");
  }
  await getPool().end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
