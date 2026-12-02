---
id: "udir-r1-h24"
title: "Eksamen R1 høsten 2024"
path: []
type: "Eksamen"
grepCodes: []
license: "Utdanningsdirektoratet"
authors: ["Utdanningsdirektoratet"]
source: "matematikk.net: R1_H24_LK20.pdf (bokmål, side 9–15)"
---
# Eksamen R1 høsten 2024

Eksamenstiden er 5 timer. Del 1 (uten hjelpemidler) og Del 2 (med hjelpemidler) deles ut samtidig. Del 1 skal leveres etter 1 time, og etter 1 time kan kandidaten bruke hjelpemidler. Del 2 skal leveres innen 5 timer. I Del 1 er vanlige skrivesaker, passer, linjal og vinkelmåler tillatt. I Del 2 er alle hjelpemidler tillatt, med unntak av internett og andre verktøy som kan brukes til kommunikasjon. Del 1 har 6 oppgaver, og Del 2 har 6 oppgaver. Bruk av digitale verktøy skal dokumenteres.

# Del 1 – uten hjelpemidler

## Oppgave 1 (2 poeng)

Deriver funksjonen

$$
f(x) = \frac{e^{2x}}{x}
$$

## Oppgave 2 (2 poeng)

Bruk en egnet strategi til å bestemme verdien som skrives ut når programmet nedenfor kjøres.

```python
def O(x):
    return -0.1*x**2 + 2000*x - 50000

x = 0

while O(x + 1) > O(x):
    x = x + 1

print(x)
```

## Oppgave 3 (2 poeng)

Løs likningen

$$
100^x - 3 \cdot 10^x = 4
$$

## Oppgave 4 (2 poeng)

Finn grenseverdien hvis den eksisterer.

$$
\lim\limits_{x \to \infty} \frac{x^2 + x - 12}{2x^2 - 18}
$$

## Oppgave 5 (4 poeng)

Fire vektorer er gitt ved $\vec{u} = [3, -2]$, $\vec{v} = [4, -6]$, $\vec{w} = [2, -3]$ og $\vec{p} = [8, 12]$

a) Avgjør om noen av vektorene er

- like lange
- ortogonale

En vektor er gitt ved $\vec{q} = [2a - 3,\ 1 + 3b]$

b) Bestem $a$ og $b$ slik at $\vec{u} + 2\vec{q} = [7, 5]$

## Oppgave 6 (2 poeng)

I koordinatsystemet nedenfor ser du grafene til tre funksjoner, $f$, $g$ og $h$.

En av funksjonene har gjennomsnittlig vekstfart lik $\frac{1}{2}$ i intervallet $[0, 4]$, og derivert 1 når $x = 1$.

Hvilken av funksjonene er dette? Husk å begrunne svaret ditt.

[Bilde: Koordinatsystem med $x$-akse fra ca. $-3$ til $8$ (merket $-2$, 2, 4, 6, 8) og $y$-akse fra ca. $-3$ til $8$ (merket $-2$, 2, 4, 6, 8). Tre grafer: $g$ (blå) er en rett linje gjennom $(0, 2)$ og $(4, 4)$. $f$ (oransje) er en parabel som åpner nedover med nullpunkter i $(0, 0)$ og $(6, 0)$ og toppunkt ca. $(3, 2,2)$. $h$ (rød) kommer ned fra øvre venstre hjørne (ca. $(-2, 8)$), har et lokalt bunnpunkt i $(0, 4)$, stiger til et toppunkt ca. $(2,7;\ 5,9)$, krysser $g$ i $(4, 4)$ og faller deretter bratt, med nullpunkt ca. $x = 4,8$.](figur:udir-r1-h24-d1-o6)

# Del 2 – med hjelpemidler

## Oppgave 1 (6 poeng)

Et gammelt vannreservoar lekker vann. Mengden vann i reservoaret $V$ er gitt ved

$$
V(t) = 10000 \cdot e^{-0,07t} + 500
$$

Her er $t$ antall timer etter lekkasjen startet, og mengden vann er målt i antall liter.

a) Hvor lang tid vil det gå før vannmengden er halvert?

b) Bestem $V'(12)$ og $V''(12)$. Gi en praktisk tolkning av svarene.

c) Undersøk om $V$ har asymptoter, og gi en praktisk tolkning av verdien til eventuelle asymptoter.

## Oppgave 2 (6 poeng)

Avgjør om hver enkelt påstand nedenfor er sann eller usann. Forklar tydelig hvordan du har resonnert.

a) **Påstand:** Hvis $\lim\limits_{x \to \infty} f(x) = \lim\limits_{x \to \infty} g(x)$ og $\lim\limits_{x \to -\infty} f(x) = \lim\limits_{x \to -\infty} g(x)$ så er $f(x) = g(x)$.

b) **Påstand:** Funksjonen $f(x) = |x|$ er deriverbar for alle $x \in \mathbb{R}$, bortsett fra i $x = 0$.

c) **Påstand:** For likningen $a^x = a^y$, der $a \in \mathbb{R}$, er løsningen alltid $x = y$.

## Oppgave 3 (8 poeng)

Forskere har registrert en ny fiskeart i en innsjø. I tabellen nedenfor ser du hvor mange fisk av arten det var i innsjøen noen måneder etter at arten først ble registrert.

| Måneder etter første registrering | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
|---|---|---|---|---|---|---|---|---|---|
| Antall tusen fisk | 1 | 2,5 | 5,5 | 9 | 14 | 22 | 32 | 45 | 60 |

Fiskepopulasjonen kan beskrives med en modell på formen

$$
A(t) = A_0 \cdot k^t
$$

der $A(t)$ er antall tusen fisk $t$ måneder etter første registrering.

a) Bestem $A_0$ og $k$, og gi en praktisk tolkning av disse verdiene.

Fiskepopulasjonen kan også beskrives med en logistisk modell på formen

$$
N(t) = \frac{B}{1 + \frac{B - N_0}{N_0} e^{-r \cdot t}}
$$

$B$ er bæreevnen, $N_0$ er antall tusen fisk ved $t = 0$ og $r$ er vekstparameteren.

b) Bestem $N_0$, $B$ og $r$.

c) Bestem den deriverte til funksjonene du fant i oppgave a) og b). Forklar hvordan vekstfarten endrer seg ifølge hver av de to modellene.

d) Hvilken modell mener du beskriver den praktiske situasjonen best? Hvor mange fisk vil det være 12 måneder etter første registrering, ifølge denne modellen?

## Oppgave 4 (2 poeng)

I koordinatsystemet nedenfor ser du grafen til en funksjon $f$ gitt ved

$$
f(x) = \log_a(x)
$$

Bestem $a$. Husk å argumentere for at svaret ditt er riktig.

[Bilde: Graf til $f(x)$ i et koordinatsystem med $x$-akse fra 0 til ca. 32 (merket 5, 10, 15, 20, 25, 30) og $y$-akse fra $-1$ til 3. Grafen er voksende og konkav, med nullpunkt ca. $(1, 0)$, går gjennom ca. $(5, 1)$, ca. $(10, 1,4)$, ca. $(25, 2)$ og ender ca. $(32, 2,15)$. Den går mot $-\infty$ nær $y$-aksen (ca. $(0,1;\ -1,1)$ er det laveste punktet som er tegnet).](figur:udir-r1-h24-d2-o4)

## Oppgave 5 (4 poeng)

Nedenfor ser du grafene til funksjonene $f$, $g$ og $h$.

a) Avgjør og begrunn for hver av funksjonene om de har en omvendt funksjon.

b) Bestem funksjonsuttrykket og definisjonsmengden til den omvendte funksjonen i de tilfellene den eksisterer.

[Bilde: Tre separate koordinatsystemer. Venstre: grafen til $f$, en voksende, svakt krum kurve fra $(0, 3)$ (lukket endepunkt) via $(1, 4)$ til $(2, 7)$; $x$-aksen er merket 0,5, 1, 1,5, 2, 2,5 og $y$-aksen 1 til 7. Midten: grafen til $g$ består av to rette linjestykker, det ene fra $(-2, -3)$ opp til $(1, 0)$ (gjennom $(0, -1)$), det andre fra $(1, 2)$ ned til $(2, 0)$; $x$-aksen er merket $-2$, $-1$, 1, 2 og $y$-aksen $-3$ til 2. Høyre: grafen til $h$ er en tredjegradskurve som starter i $(-2, 1)$, stiger til et toppunkt ca. $(-0,8;\ 6)$, faller gjennom $(0, 5)$ til et bunnpunkt ca. $(0,9;\ 4)$ og stiger deretter til $(2, 9)$; $x$-aksen er merket $-2$, $-1$, 1, 2 og $y$-aksen 1 til 9.](figur:udir-r1-h24-d2-o5)

## Oppgave 6 (8 poeng)

To småfugler er ute og flyr. Posisjonen til de to fuglene er gitt ved

$$
\overrightarrow{r_1}(t) = [-10 + 6t,\ 35 - 3t] \quad \text{og} \quad \overrightarrow{r_2}(t) = [2 + 5t,\ 4t]
$$

Tiden $t$ er målt i sekunder, og enhetene langs aksene er målt i meter.

a) Hvor fort flyr hver av de to småfuglene?

b) Hvor stor er avstanden mellom småfuglene når $t = 0$?

c) På hvilket tidspunkt er småfuglene nærmest hverandre, og hvor langt unna hverandre er de da?

En rovfugl er også ute og flyr og oppdager småfuglene ved tidspunktet $t = 0$. Posisjonen til rovfuglen de første 6 sekundene er gitt ved

$$
\overrightarrow{r_R}(t) = [7t - 10,\ 2t^2 - 6t + 5]
$$

d) Gjør nødvendige beregninger og beskriv jakten rovfuglen har på småfuglene.
