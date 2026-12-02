---
id: "udir-r1-v26"
title: "Eksamen R1 våren 2026"
path: []
type: "Eksamen"
grepCodes: []
license: "Utdanningsdirektoratet"
authors: ["Utdanningsdirektoratet"]
source: "matematikk.net: R1_V26_LK20.pdf (bokmål, side 12–21)"
---
# Eksamen R1 våren 2026

Eksamenen varer i 5 timer. Delen uten hjelpemidler og delen med hjelpemidler blir delt ut samtidig. Del 1 skal leveres etter 3 timer, og i Del 1 kan du bruke skrivesaker og linjal. Etter 3 timer kan du bruke alle hjelpemidler i Del 2, med unntak av internett og andre verktøy som tillater kommunikasjon, og du har ikke lov til å bruke kunstig intelligens. Del 2 skal leveres innen 5 timer. Del 1 har 9 oppgaver, og Del 2 har 5 oppgaver.

# Del 1 – uten hjelpemidler

## Oppgave 1 (2 poeng)

Deriver funksjonen $h$ gitt ved

$$h(x) = 3x^2 - 5 + \frac{3}{x-2}$$

## Oppgave 2 (5 poeng)

En funksjon $f$ er gitt ved

$$f(x) = e^x(6 - e^x)$$

a) Bestem eventuelle nullpunkter til funksjonen $f$.

b) Vis at $f'(x) = 2e^x(3 - e^x)$.

c) Bestem koordinatene til eventuelle topp- eller bunnpunkter på grafen til $f$. Avgjør om eventuelle punkter er topp- eller bunnpunkter.

## Oppgave 3 (4 poeng)

a) Sorter uttrykkene nedenfor i stigende rekkefølge.

$$\log_2 8 \qquad e^{3\ln 1} \qquad \lg 7 \qquad \sqrt[4]{3^3}$$

Husk å begrunne svaret.

b) Skriv så enkelt som mulig

$$\lg(ab) - \lg\frac{a}{b} + \lg(100b^3)$$

## Oppgave 4 (2 poeng)

Bestem grenseverdien dersom den eksisterer

$$\lim\limits_{x \to \infty} \frac{2x+2}{3x^2+3}$$

## Oppgave 5 (3 poeng)

Avgjør om hver påstand nedenfor er sann eller usann. Forklar tydelig hvordan du har resonnert.

a) En funksjon $f$ er gitt ved

$$f(x) = \frac{ax^2 + bx + c}{x - d} \qquad \text{der } a, b, c, d \in \mathbb{R}$$

**Påstand:** Alle funksjoner på denne formen har en vertikal asymptote $x = d$.

b) En funksjon $g$ er gitt ved

$$g(x) = e^{x-3} \qquad \text{der } x \in \mathbb{R}$$

**Påstand:** Den omvendte funksjonen til $g$ er gitt ved $g^{-1}(x) = \ln(x) + 3$ der $D_{g^{-1}} = \langle 0, \rightarrow \rangle$

## Oppgave 6 (2 poeng)

En funksjon $f$ gitt ved $f(x) = \ln(x+2)$, har en omvendt funksjon $g$. Bestem $g'(1)$.

## Oppgave 7 (4 poeng)

Gitt punktene $A(1, -3)$, $B(4, 1)$ og $C(-2, a)$, der $a \in \mathbb{R}$.

a) Bestem $a$ slik at vinkel $BAC$ blir $90^\circ$.

b) Bestem $a$ slik at $|\overrightarrow{AB}| = |\overrightarrow{AC}|$.

## Oppgave 8 (3 poeng)

Gitt trekanten $OAB$ nedenfor.

[Bilde: Trekanten $OAB$ der $O$ er nederst til venstre, $A$ er til høyre og litt høyere enn $O$, og $B$ er øverst, omtrent over midten av $OA$ og noe til høyre for $O$. Punktet $P$ ligger på linjestykket $OA$ nærmere $A$ enn $O$, og punktet $R$ ligger på linjestykket $OB$ nærmere $B$ enn $O$.](figur:udir-r1-v26-d1-o8)

Punktet $P$ er plassert slik at linjestykket $OP$ er $\frac{2}{3}$ av linjestykket $OA$, og punktet $R$ er plassert slik at linjestykket $OR$ er $\frac{2}{3}$ av linjestykket $OB$. Vektorene $\vec{a}$ og $\vec{b}$ er gitt ved $\vec{a} = \overrightarrow{OA}$ og $\vec{b} = \overrightarrow{OB}$.

a) Uttrykk $\overrightarrow{AB}$ og $\overrightarrow{PR}$ ved hjelp av $\vec{a}$ og $\vec{b}$.

b) Vis at $\overrightarrow{AB} \parallel \overrightarrow{PR}$.

c) Hvor langt er linjestykket $AB$ dersom $\left|\overrightarrow{PR}\right| = \frac{\sqrt{2}}{3}$?

## Oppgave 9 (5 poeng)

Programkoden nedenfor er ikke helt ferdig.

```python
1  def f(x):
2      return 1/3*x**3 + 5/3*x**2 + 25/9*x
3
4  def g(x):
5      h = 0.000001
6      return (f(x + h) - f(x))/h
7
8  x = -4
9  slutt = 4
10 dx = 0.002
11 maks_avvik = 0.000001
12
13 while (x < slutt):
14     x = x + dx
15     if abs(g(x)) < maks_avvik:               #sjekker om g(x) er nær 0
16
17         if g(x - dx) * g(x + dx) > 0:
18             print("f har et A for x =", x)
19
20         elif g(x - dx) < g(x + dx):
21             print("f har et B for x =", x)
22
23         elif g(x - dx) > g(x + dx):
24             print("f har et C for x =", x)
```

a) Forklar sammenhengen mellom $f(x)$ og $g(x)$ i koden.

b) Hvilke tre ulike begreper skal stå i stedet for A, B og C i linje 18, 21 og 24?

Når programmet kjøres, skrives det ut en setning.

c) I hvilken linje står denne setningen? Husk å begrunne svaret.

# Del 2 – med hjelpemidler

## Oppgave 1 (5 poeng)

Tabellen nedenfor viser farten til en rakett noen sekunder etter at raketten har forlatt utskytingsrampen.

| Tid (sekunder) | 1 | 5 | 10 | 20 | 50 | 100 | 150 |
|---|---|---|---|---|---|---|---|
| Fart (meter per sekund) | 7,3 | 9,2 | 10,7 | 25,6 | 61,3 | 183,0 | 218,2 |

a) Lag en modell $V$ på formen

$$V(t) = \frac{C}{1 + a \cdot e^{-kt}}$$

for farten $V(t)$ meter per sekund, $t$ sekunder etter at raketten har forlatt utskytingsrampen.

b) Hvor lang tid tar det før raketten oppnår en fart på $100$ m/s?

c) Når er fartsøkningen til raketten størst? Hvor stor er denne fartsøkningen?

d) Hvor lenge øker farten til raketten med mer enn $2$ m/s$^2$?

## Oppgave 2 (6 poeng)

*Banefart* er lengden av fartsvektoren.

En skøyteløper beveger seg over et islagt vann.

I et koordinatsystem der enhetene langs aksene er meter, er posisjonen til skøyteløperen etter $t$ sekunder gitt ved

$$l: \begin{cases} x = 6t + 120 \\ y = \dfrac{5}{3}t + 50 \end{cases} \qquad t \in [0, 200]$$

a) Bestem banefarten og posisjonen til skøyteløperen etter et halvt minutt.

Samtidig med skøyteløperen kommer en hund springende over isen. I det samme koordinatsystemet er posisjonen til hunden etter $t$ sekunder gitt ved

$$m: \begin{cases} x = \dfrac{13}{2}t + 250 \\ y = -\dfrac{9}{5}t + 520 \end{cases} \qquad t \in [0, 200]$$

b) Vis at skøyteløperen ikke vil treffe hunden.

Hunden har vært savnet en stund, og skøyteløperen ønsker å fange den. Skøyteløperen oppdager hunden etter 1 minutt, og øker da sin banefart uten å endre retning. Hunden endrer verken retning eller banefart.

c) Hvilken ny konstant banefart må skøyteløperen holde fra dette tidspunktet for å fange hunden?

## Oppgave 3 (3 poeng)

[Bilde: Et koordinatsystem med $x$-akse og $y$-akse. Grafen til $f$ er en avtakende eksponentialkurve som starter høyt oppe til venstre, skjærer $y$-aksen ved ca. $100$ og flater ut mot $x$-aksen mot høyre (ca. $33$ ved $x = 5$). Rektangelet $ABCD$ har hjørnet $A$ på grafen med koordinatene $(a, f(a))$, $B$ rett til høyre for $A$ ved $x = 5$ (samme høyde $f(a)$), $C$ over $B$ og $D$ over $A$, begge i høyden $200$. De stiplede linjene markerer $y = f(a)$ og $y = 200$ på $y$-aksen, og $x = a$ og $x = 5$ på $x$-aksen. Her er $0 < a < 5$.](figur:udir-r1-v26-d2-o3)

Figuren ovenfor viser grafen til en funksjon $f$ gitt ved $f(x) = 100 \cdot 0,8^x$ og et rektangel $ABCD$.

Punktet $A$ har koordinatene $A(a, f(a))$ der $a \in [0, 5\rangle$. Punktene $B$ og $C$ har førstekoordinat $5$, og punktene $C$ og $D$ har andrekoordinat $200$.

a) Uttrykk lengden av linjestykkene $AB$ og $AD$ ved $a$.

b) Bruk derivasjon til å bestemme det største arealet rektangelet $ABCD$ kan få.

## Oppgave 4 (4 poeng)

Utdraget nedenfor er hentet fra regjeringens nettsider om strømtiltak og støtte til husholdningene.

*Spotpris* er den varierende prisen for strøm. Den endrer seg hele tiden, avhengig av hvor mye strøm som produseres, og hvor mye folk bruker.

> **Støtte til husholdningene**
>
> **Husholdninger**
>
> **Ansvar:** Energidepartementet.
>
> Regjeringen har de siste årene gjennomført en rekke tiltak for å skjerme husholdningene mot høye strømpriser og legge til rette for et mer forbrukervennlig strømmarked.
>
> **Strømstønad til husholdningene**
>
> Strømstønadsordningen har siden desember 2021 bidratt til å skjerme husholdninger mot ekstraordinært høye strømpriser. Ordningen gir forutsigbarhet og bidrar til å holde strømutgiftene til husholdningene nede. Når spotprisen i enkelttimer overstiger 75 øre/kWh eksklusive merverdiavgift, vil strømstønaden dekke 90 prosent av prisen over dette nivået. Husholdninger får stønad på strømforbruk på opptil 5 000 kWh per måned per målepunkt. Ordningen administreres gjennom husholdningenes lokale nettselskap og skjer gjennom et automatisk fratrekk på fakturaen for nettleie.

I denne oppgaven kan du se bort fra merverdiavgift og anta et strømforbruk under 5000 kWh per måned per målepunkt.

La $f(x)$ beskrive strømprisen til husholdningen i øre/kWh, etter at strømstønaden er trukket fra, der $x$ er spotprisen i øre/kWh.

a) Forklar hvorfor funksjonen $f$ har delt forskrift, og begrunn hvorfor den må være kontinuerlig.

b) Sett opp et funksjonsuttrykk for $f(x)$.

## Oppgave 5 (2 poeng)

En funksjon $f$ er gitt ved $f(x) = e^{2x}$ der $x \in \mathbb{R}$.

Grafen til $f$ har én tangent som går gjennom origo.

Bestem eksakte verdier for koordinatene til tangeringspunktet.
