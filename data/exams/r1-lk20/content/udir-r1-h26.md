---
id: "udir-r1-h26"
title: "Eksamen R1 høsten 2026"
path: []
type: "Eksamen"
grepCodes: []
license: "Utdanningsdirektoratet"
authors: ["Utdanningsdirektoratet"]
source: "matematikk.net: Eksamen REA3056 Matematikk R1 H26.pdf (bokmål, side 12–21)"
---
# Eksamen R1 høsten 2026

Eksamenen varer i 5 timer. Delen uten hjelpemidler og delen med hjelpemidler blir delt ut samtidig. Del 1 skal leveres etter 3 timer, og i Del 1 kan du bruke skrivesaker og linjal. Etter 3 timer kan du bruke alle hjelpemidler i Del 2, med unntak av internett og andre verktøy som tillater kommunikasjon, og du har ikke lov til å bruke kunstig intelligens. Del 2 skal leveres innen 5 timer. Del 1 har 8 oppgaver, og Del 2 har 6 oppgaver.

# Del 1 – uten hjelpemidler

## Oppgave 1 (4 poeng)

Deriver funksjonene $f$ og $g$ gitt ved

a) $f(x) = \frac{1}{2}x^4 + 2\sqrt{x} - 1$

b) $g(x) = 2x \cdot e^{3x}$

## Oppgave 2 (2 poeng)

Løs likningen

$$2e^x - 3e^{2x} = 0$$

## Oppgave 3 (5 poeng)

En funksjon $f$ er gitt ved

$$f(x) = (\ln x)^2 - 3, \qquad x \in \langle 0, \rightarrow \rangle$$

a) Bestem eventuelle nullpunkter til $f$.

Grafen til $f$ har et ekstremalpunkt.

b) Bestem koordinatene til dette punktet og argumenter for om det er et topp- eller bunnpunkt.

## Oppgave 4 (3 poeng)

Nedenfor ser du 11 ulike grafer. De tre første tilhører funksjonene $f$, $g$ og $h$. Blant de neste 8 grafene finner du grafene til $f'$, $g'$ og $h'$.

Hvilken graf tilhører $f'$, hvilken graf tilhører $g'$, og hvilken graf tilhører $h'$?

Husk å begrunne svarene.

[Bilde: Tre grafer med koordinatsystem ($x$-akse og $y$-akse), merket $f$, $g$ og $h$. Grafen til $f$ er en nedoverbuet parabel som går gjennom origo og skjærer $x$-aksen igjen til venstre for origo; toppunktet ligger midt mellom disse to nullpunktene, til venstre for $y$-aksen, og grafen er avtakende for større $x$. Grafen til $g$ kommer nedenfra til venstre, skjærer $x$-aksen til venstre for origo, har et toppunkt mellom dette nullpunktet og $y$-aksen, avtar til et bunnpunkt i origo, der den tangerer $x$-aksen, og stiger så bratt oppover mot høyre. Grafen til $h$ har to grener med den loddrette asymptoten $x = 0$ og den vågrette asymptoten $y = 0$: for $x < 0$ ligger grenen over $x$-aksen og går mot $+\infty$ når $x$ nærmer seg $0$ fra venstre, og for $x > 0$ ligger grenen under $x$-aksen og kommer fra $-\infty$ ved $x$ litt over $0$ og nærmer seg $x$-aksen nedenfra mot høyre.](figur:udir-r1-h26-d1-o4-a)

[Bilde: Åtte grafer merket Graf 1 til Graf 8, hver i eget koordinatsystem. Graf 1: to grener med loddrett asymptote $x = 0$ og vågrett asymptote $y = 0$; for $x < 0$ ligger grenen under $x$-aksen og går mot $-\infty$ når $x \to 0^-$, for $x > 0$ ligger grenen over $x$-aksen og kommer fra $+\infty$ og avtar mot $x$-aksen. Graf 2: kommer høyt oppe fra venstre, avtar til et bunnpunkt under $x$-aksen til venstre for $y$-aksen, stiger til et toppunkt i origo der den tangerer $x$-aksen, og avtar deretter bratt mot høyre. Graf 3: en rett linje med bratt positiv stigning som skjærer $x$-aksen litt til venstre for origo. Graf 4: to grener som møtes i en skarp spiss nedover ved $y$-aksen ($x = 0$), og som flater ut mot $x$-aksen langt til venstre og langt til høyre. Graf 5: en oppoverbuet parabel med bunnpunkt til venstre for $y$-aksen (ca. $x = -1$) under $x$-aksen, som skjærer $x$-aksen i origo og ved ca. $x = -2$. Graf 6: en rett linje med bratt negativ stigning som skjærer $x$-aksen litt til venstre for origo. Graf 7: to grener med loddrett asymptote $x = 0$ og vågrett asymptote $y = 0$, begge over $x$-aksen; for $x < 0$ går grenen mot $+\infty$ når $x \to 0^-$, og for $x > 0$ kommer grenen fra $+\infty$ og avtar mot $x$-aksen. Graf 8: kommer høyt oppe fra venstre, avtar til et bunnpunkt under $x$-aksen til venstre for $y$-aksen, stiger gjennom origo, flater nesten ut (terrassepunkt) like til høyre for origo og stiger deretter bratt oppover mot høyre.](figur:udir-r1-h26-d1-o4-b)

## Oppgave 5 (4 poeng)

a) Bestem grenseverdien dersom den eksisterer

$$\lim\limits_{x \to -2} \frac{x+2}{x^2 - 2x - 8}$$

b) Bestem $a$ slik at grenseverdien blir $-2$

$$\lim\limits_{x \to a} \frac{x^3 + 2x^2 - 5x - 6}{3x + 3}$$

## Oppgave 6 (4 poeng)

En funksjon $f$ er gitt ved

$$f(x) = x^2 - x - 3, \qquad D_f = \mathbb{R}$$

a) Argumenter for hvorfor funksjonen $f$ ikke har en omvendt funksjon.

b) Bestem den største mulige definisjonsmengden $D_f$ slik at $f$ har en omvendt funksjon og punktet $(-3, 1)$ ligger på grafen til den omvendte funksjonen.

## Oppgave 7 (2 poeng)

Nedenfor ser du en programkode.

```python
1  def f(x):
2      return x**3 - 4*x + 1
3
4  h = 0.0000001
5  def f_der(x):
6      return (f(x + h) - f(x))/h
7
8  x = -2
9  slutt = 2
10
11 storre = 0
12 mindre = 0
13
14 while x <= slutt:
15     if f_der(x) > 0:
16         storre = storre + 1
17
18     elif f_der(x) < 0:
19         mindre = mindre + 1
20
21     x = x + 1
22
23 print(mindre, storre)
```

Bestem verdiene som blir skrevet ut når programmet kjøres.

## Oppgave 8 (7 poeng)

*Banefart* er lengden av fartsvektoren.

En fotograf har en drone som flyr med jevn fart i konstant høyde over en flat slette. Dronen følger en bane gitt ved en rett linje i et koordinatsystem der enhetene langs aksene er meter.

Fotografen starter et videoopptak idet dronen er i punktet $A(10, 20)$. Etter fire sekunder er dronen i punktet $B(30, 40)$.

a) Forklar at

$$\vec{d}(t) = [10 + 5t, 20 + 5t]$$

gir posisjonen til dronen i koordinatsystemet $t$ sekunder etter at fotografen startet videoopptaket.

b) Bestem banefarten til dronen.

En værballong driver med jevn fart i en rett linje over den samme sletten, i samme høyde som dronen.

Fotografen mener at posisjonen til værballongen $t$ sekunder etter at han startet videoopptaket, er gitt ved

$$\vec{b}(t) = [20 + 3t, 10 + 4t]$$

c) Vis at værballongen og dronen ikke kolliderer dersom fotografen har rett.

Værballongen holder jevn fart, men fotografen brukte feil fartsvektor da han satte opp uttrykket $\vec{b}(t)$ ovenfor. Værballongen kolliderer med dronen 5 sekunder etter at videoopptaket startet.

d) Hva var den riktige fartsvektoren til værballongen?

# Del 2 – med hjelpemidler

## Oppgave 1 (5 poeng)

En gruppe forskere har registrert antall elg i et område noen år. Se tabellen nedenfor.

| År | 1995 | 2000 | 2010 | 2015 | 2020 | 2025 |
|---|---|---|---|---|---|---|
| Antall elg | 11 | 18 | 46 | 60 | 71 | 79 |

a) Bruk informasjonen i tabellen til lage en modell $E$ på formen

$$E(t) = \frac{C}{1 + ae^{-kt}}$$

for antall elg i området $t$ år etter 1995.

b) Når økte antallet elg raskest, og hvor stor var veksten da?

Forskerne har også kartlagt en elgbestand i et annet område.

*Bæreevnen* er den øvre grensen for hvor stor en bestand i et område kan bli.

- I starten var det 50 elger i dette området.
- Bestanden økte med 5 elger i løpet av det fjerde året.
- Bæreevnen til denne bestanden er estimert til å være omtrent 250 individer.

c) Foreslå en logistisk modell for antall elg etter $t$ år som passer med disse opplysningene. Dersom du finner flere mulige modeller, skal du argumentere for hvilken som er den beste.

## Oppgave 2 (4 poeng)

En funksjon $f$ er gitt ved

$$f(x) = \begin{cases} ax^2 + 3x - 4, & x \leq -2 \\ bx + 6, & -2 < x \leq \dfrac{10}{3} \\ -ax^2 + 10x + 6, & x > \dfrac{10}{3} \end{cases}$$

a) Bestem $a$ og $b$ slik at $f$ blir kontinuerlig.

b) Avgjør om det finnes verdier for $a$ og $b$ slik at $f$ blir deriverbar.

Husk å begrunne svarene.

## Oppgave 3 (3 poeng)

Gitt punktene $A$, $B$ og $C$ og vektorene $\vec{a}$ og $\vec{b}$ som vist i figuren nedenfor.

[Bilde: Tre punkter $A$, $B$ og $C$. Punktet $A$ ligger nederst til venstre. Vektoren $\vec{a}$ går fra $A$ skrått oppover mot høyre til $B$ (stigning ca. $0,5$). Vektoren $\vec{b}$ går fra $A$ bratt oppover (litt mot høyre) til $C$. Vinkelen mellom $\vec{a}$ og $\vec{b}$ er spiss (ca. $45^\circ$).](figur:udir-r1-h26-d2-o3)

Et punkt $D$ er definert ved $\overrightarrow{AD} = 2\vec{a} + \vec{b}$.

a) Bestem $\overrightarrow{BD}$ uttrykt ved $\vec{a}$ og $\vec{b}$.

Du får vite at vektorene $\vec{a}$ og $\vec{b}$ er like lange.

b) Regn ut $\overrightarrow{BC} \cdot \overrightarrow{BD}$. Hva forteller svaret om $\angle CBD$?

## Oppgave 4 (2 poeng)

Gitt to vektorer $\vec{u}$ og $\vec{v}$ der $|\vec{u}| = 2$, $|\vec{v}| = \frac{1}{2}$ og vinkelen mellom vektorene er $45^\circ$.

La to vektorer $\vec{a}$ og $\vec{b}$ være gitt slik at

$$\vec{a} = \vec{u} + 2\vec{v}$$

$$\vec{b} = \vec{u} - 2\vec{v}$$

Bruk vektorregning til å bestemme vinkelen mellom $\vec{a}$ og $\vec{b}$.

## Oppgave 5 (2 poeng)

En funksjon $f$ er gitt ved $f(x) = 3e^{-\frac{3x}{4}}$. Grafen til funksjonen har en tangent i punktet $(a, f(a))$ der $a > 0$.

Tangenten skjærer $x$-aksen i punktet $A$ og $y$-aksen i punktet $B$. Se figuren nedenfor.

[Bilde: Et koordinatsystem med origo $O$. Grafen til $f$ er en avtakende eksponentialkurve som skjærer $y$-aksen i $(0, 3)$ og flater ut mot $x$-aksen mot høyre. Punktet $(a, f(a))$ ligger på grafen i første kvadrant, og tangenten gjennom dette punktet er tegnet som en rett linje (stiplet utenfor trekanten) som ligger under kurven. Tangenten skjærer $y$-aksen i $B$ (litt under kurvens skjæringspunkt med $y$-aksen) og $x$-aksen i $A$ lenger til høyre. Trekanten $OAB$ er rettvinklet i $O$, med $O$ i origo, $A$ på positiv $x$-akse og $B$ på positiv $y$-akse.](figur:udir-r1-h26-d2-o5)

Bestem den eksakte verdien til det største arealet trekanten $OAB$ kan ha.

## Oppgave 6 (3 poeng)

Magika liker å bruke funksjoner og omvendte funksjoner for å trylle med tall.

I figur 1 nedenfor har hun brukt funksjonen $f$ gitt ved $f(x) = \log_3(x)$ for å trylle $x = 9$ til $y = 2$ og den omvendte funksjonen $f^{-1}$ for å trylle $y = 3$ til $x = 27$.

[Bilde: Figur 1. Til venstre, under overskriften $x$, ligger to ovaler med tallene $9$ og $27$. Til høyre, under overskriften $y$, ligger to ovaler med tallene $2$ og $3$. En pil går fra oval $9$ til oval $2$, og en pil går fra oval $3$ til oval $27$. I midten står en tegning av en heks med tryllestav og bok.](figur:udir-r1-h26-d2-o6-a)

I figur 2 har hun brukt tre logaritmiske funksjoner $g$, $h$ og $k$ med ulike grunntall. Hun har brukt hver av funksjonene to ganger.

[Bilde: Figur 2. Under overskriften $x$ til venstre ligger seks ovaler med tallene $64$, $e^2$, $4$, $128$, $a$ og $256$. Under overskriften $y$ til høyre ligger seks ovaler med tallene $b$, $3$, $7$, $6$, $4$ og $2$. Ingen piler er tegnet inn. I midten står en tegning av en heks.](figur:udir-r1-h26-d2-o6-b)

Bestem ett mulig funksjonsuttrykk for hver av de tre funksjonene $g$, $h$ og $k$.

Lag en oversikt som viser én mulig kombinasjon av $x$-verdier og $y$-verdier og ett mulig valg av verdier for $a$ og $b$ når du bruker de tre funksjonsuttrykkene.

Husk å vise hvordan du har tenkt.
