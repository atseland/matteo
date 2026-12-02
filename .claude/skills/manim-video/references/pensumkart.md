# Pensumkart: hva videoene skal dekke

Bredden i VGS-matematikk (LK20), gruppert etter visualiseringsfamilie. Kartlagt fra kapitteloversiktene i
læreverket Sinus (Cappelen Damm) 2026-11-21 og skrevet med egne ord. Ingen tekst eller oppgaver fra bøkene.
Lag egne eksempler.

## Familier

| | Familie | Typisk oppsett | Byggeklosser |
|---|---|---|---|
| A | Likningssteg og algebra | Likning til høyre, figur som begrunner steget til venstre | `MathTex` + `TransformMatchingTex`, arealmodeller, tallinje |
| B | Graf og grenseprosesser | Graf til venstre, regning til høyre | `Axes`, `plot`, `get_area`, `get_riemann_rectangles`, `ValueTracker` |
| C | Statistikk og sannsynlighet | Diagram i midten eller til venstre, tall til høyre | `BarChart`, egne søyler, `plot` for tetthet, valgtre med `Line` + `MathTex` |
| D | Økonomi og vekst over tid | Tidslinje eller søyler per år, tabell | `MathTable`, søyler, `NbDecimal`, `ValueTracker` for år |
| E | Geometri, trigonometri, vektorer i 2D | Figur til venstre, setning og regning til høyre | `Polygon`, `Angle`, `Arrow`, `NumberPlane`, `Brace` |
| F | 3D | Ikke støttet ennå | `ThreeDScene` kommer senere |

## Per kurs

**1P / 1P-Y** (praktisk, Y = yrkesfag)
- A: brøk (forkorting og utviding som delte arealer), potenser og standardform, likninger og formler, enheter.
- B: rette linjer, avlesing av grafer, lineære og eksponentielle modeller, regresjon som en kurve som tilpasses.
- C: søyle-, sektor- og linjediagram, sentralmål (1P-Y).
- D: prosent, vekstfaktor, endring over flere perioder, mva, valuta, lønn og skatt, sparing, serielån mot
  annuitetslån, kredittkort, budsjett og priskalkyle (1P-Y). Mange regneark i 1P-Y.

**2P / 2P-Y**
- A: likninger, ulikheter og likningssett (også grafisk), potenser og røtter, proporsjonalitet.
- B: lineære funksjoner, modeller, gjennomsnittlig og momentan vekstfart (2P-Y).
- C: histogram, sentralmål og spredning, standardavvik, gruppert materiale.
- D: eksponentiell vekst, prisindeks og KPI, reallønn, lån.
- E: formlikhet, Pytagoras, målestokk, areal og volum (skalering av lengde gir k² og k³).

**1T**
- A: kvadratsetninger, faktorisering, fullstendig kvadrat, andregradsformelen, polynomdivisjon, rasjonale uttrykk.
- B: andregradsfunksjoner, polynomer og asymptoter, ulikheter med fortegnslinje, vekstfart og derivasjon, drøfting,
  numeriske metoder (halvering).
- E: trigonometri i trekanter, arealsetningen, sinus- og cosinussetningen.

**R1**
- A: potenser og logaritmer, eksponential- og logaritmelikninger.
- B: grenseverdier og kontinuitet, derivasjon (definisjonen, kjerneregel, produktregel), krumning og vendepunkt,
  e^x og ln x, logistisk vekst.
- E: vektorer i planet (regning, parallellitet, dekomponering), skalarprodukt som projeksjon, parameterframstilling
  og bevegelse.

**R2**
- A: følger og rekker, induksjonsbevis, integrasjonsmetoder (variabelskifte, delvis, delbrøk), trigonometriske likninger.
- B: integral som grense for sum, fundamentalsetningen, areal mellom grafer, Taylorpolynomer, trigonometriske
  funksjoner og modeller.
- E: enhetssirkelen koblet til sinusgrafen, vektorfunksjoner med fart og akselerasjon.
- F: vektorer i rommet, plan og linjer, vektorprodukt, omdreiningslegemer.

**S1**
- A: faktorisering, andregradslikninger og ulikheter, logaritmer.
- B: grenser og derivasjon, drøfting, størst og minst verdi, kostnad, inntekt og overskudd.
- C: kombinatorikk, binomisk og hypergeometrisk sannsynlighet, simulering, hypotesetest med p-verdi.
- D: etterspørsel og elastisitet, trinnskatt.

**S2**
- A: følger og rekker, integrasjonsmetoder.
- B: derivasjonsregler, grensekostnad og grenseinntekt, integral og areal, logistisk vekst.
- C: stokastiske variabler, forventning og varians, binomisk og normalfordeling, sentralgrensesetningen,
  hypotesetest.
- D: serielån og annuitetslån med nåverdi, Gini og Lorenz-kurve.

## Gode videokandidater (de som tjener mest på bevegelse)

Sekant til tangent (1T, R1, S1) · integral som arealsum (R2, S2) · enhetssirkel til sinusgraf (R2) ·
sentralgrensesetningen (S2) · normalfordeling og haleareal som p-verdi (S1, S2) · serielån mot annuitetslån
(1P-Y, 2P, S2) · vekstfaktor over flere perioder (1P, 2P) · formlikhet og k, k², k³ (2P) · skalarprodukt som
projeksjon (R1) · fullstendig kvadrat som areal (1T) · standardavvik som avstander fra snittet (2P).
