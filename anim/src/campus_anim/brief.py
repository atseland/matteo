"""Briefen: kontrakten mellom den som bestiller en video og agenten som lager den.

Briefen er ikke et animasjonsspråk. Den sier hva videoen skal lære bort, og hva hvert steg (beat) viser og sier.
`tekst` vises som undertekst nå, og blir fortellerstemme når tale legges til senere.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Familie = Literal["A", "B", "C", "D", "E", "F"]

FAMILIER: dict[str, str] = {
    "A": "Likningssteg og algebra som omformes",
    "B": "Graf og grenseprosesser (tangent, areal, asymptote, fortegnslinje)",
    "C": "Statistikk og sannsynlighet",
    "D": "Økonomi, vekst over tid og regneark",
    "E": "Geometri, trigonometri og vektorer i 2D",
    "F": "3D",
}

_ID = re.compile(r"^[a-z0-9][a-z0-9_-]*$")


class Beat(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(description="Kort id, brukes i scenen som self.beat('id')")
    skjerm: str = Field(description="Hva som vises og skjer på skjermen (instruks til agenten)")
    tekst: str | list[str] = Field(
        description="Manus skrevet som tale: undertekst nå, fortellerstemme senere. Kan inneholde $matte$. En liste "
        "gir korte biter på høyst 8 ord som vises etter hverandre (self.neste_tekst()), f.eks. først hva som skal "
        "skje, så resultatet når det synes (regel V2)."
    )
    tale: dict[int, str] = Field(
        default_factory=dict,
        description="Overstyrer taleteksten for enkeltbiter når regelen i tale.taletekst() ikke holder. Nøkkel: "
        "tekstbitens nummer (1 er første bit), verdi: ren norsk tekst slik den skal leses opp.",
    )
    kapittel: str | None = Field(
        default=None, description="Kort kapitteltittel (2-5 ord) til spillerens kapittelliste. Røper ikke svaret."
    )

    @property
    def deler(self) -> list[str]:
        """Tekstbitene i rekkefølge (én bit når tekst er en streng)."""
        return [self.tekst] if isinstance(self.tekst, str) else list(self.tekst)

    def taletekst(self, i: int) -> str:
        """Det stemmen sier for tekstbit i (0 er første): overstyringen fra briefen, ellers regelen."""
        from .tale import taletekst

        return self.tale.get(i + 1) or taletekst(self.deler[i])

    @property
    def hele_teksten(self) -> str:
        return " ".join(self.deler)

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        if not _ID.match(v):
            raise ValueError("id må være små bokstaver, tall, - eller _")
        return v

    @field_validator("tekst")
    @classmethod
    def _tekst(cls, v: str | list[str]) -> str | list[str]:
        if isinstance(v, list) and (not v or any(not t.strip() for t in v)):
            raise ValueError("tekst som liste må ha minst én bit, og ingen tomme biter")
        return v


_NAVN = re.compile(r"^[a-z][a-z0-9_]+$")
_RESERVERT = {"pi", "inf", "infinity", "undef", "and", "or", "not"}


class Regning(BaseModel):
    """Et tall eller en liste regnet ut av Giac. Scenen henter det med self.regn("navn")."""

    model_config = ConfigDict(extra="forbid")

    navn: str = Field(description="Minst to tegn, små bokstaver. Senere regninger kan bruke navnet.")
    giac: str = Field(description="Giac-uttrykk, f.eks. 'laan*rente*(1+rente)^5/((1+rente)^5-1)'")
    forventet: float | list[float] | None = Field(default=None, description="Det bestilleren regner med")
    toleranse: float = Field(default=0.0, ge=0, description="Tillatt avvik fra forventet, f.eks. 0.5 for hele kr")

    @field_validator("navn")
    @classmethod
    def _navn(cls, v: str) -> str:
        if not _NAVN.match(v) or v in _RESERVERT:
            raise ValueError("navn må ha minst to tegn (små bokstaver, tall, _) og ikke være et Giac-ord")
        return v


class Brief(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    tittel: str
    undertittel: str | None = None
    fag: str = "matematikk"
    kurs: str = Field(description="F.eks. 1P, 1P-Y, 2P, 2P-Y, 1T, R1, R2, S1, S2")
    familie: Familie
    malgruppe: str
    laeringsmal: str = Field(description="Hva eleven skal forstå etter videoen, én eller to setninger")
    kompetansemal: str | None = None
    maks_varighet_s: int = Field(default=180, ge=20, le=900)
    tekst_i_video: bool = Field(
        default=False,
        description="Standard (False): teksten vises ikke i bildet, men tidene er de samme, og appen som spiller videoen "
        "viser den fra rapporten (tekster). True: teksten brennes inn i bildet, for videoer som vises uten en slik app "
        "(brukerens beslutning 2026-11-26).",
    )
    tale: bool = Field(
        default=False,
        description="True: hver tekstbit leses opp av stemmen (ElevenLabs, V8), og lydklippet er klokka. Klippene "
        "ligger i hurtiglageret videos/<id>/tale/. False: stum video, tekstklokka som før.",
    )
    maks_ord_per_bit: int = Field(
        default=8, ge=1, le=30,
        description="Grensen for advarselen lang_tekstbit (V2). Standard 8. Høyere for videoer der manuset er skrevet "
        "som hele, naturlige setninger, ett lydklipp per setning (eierens valg 2026-11-27, O2, for de to teorivideoene).",
    )
    beats: list[Beat] = Field(min_length=1)
    regning: list[Regning] = Field(default_factory=list, description="Tall videoen bygger på, regnet av Giac")
    notater: str | None = None

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        if not _ID.match(v):
            raise ValueError("id må være små bokstaver, tall, - eller _")
        return v

    @model_validator(mode="after")
    def _unique_beats(self) -> Brief:
        ids = [b.id for b in self.beats]
        dup = {i for i in ids if ids.count(i) > 1}
        if dup:
            raise ValueError(f"beat-id brukt flere ganger: {sorted(dup)}")
        names = [r.navn for r in self.regning]
        dup = {n for n in names if names.count(n) > 1}
        if dup:
            raise ValueError(f"regning-navn brukt flere ganger: {sorted(dup)}")
        return self

    def beat(self, beat_id: str) -> Beat:
        for b in self.beats:
            if b.id == beat_id:
                return b
        raise KeyError(f"beat '{beat_id}' finnes ikke i briefen. Gyldige: {[b.id for b in self.beats]}")


def load_brief(path: Path) -> Brief:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    return Brief.model_validate(data)


TEMPLATE = """\
# Brief for en video. Kontrakten mellom bestiller og agent. Se .claude/skills/manim-video/SKILL.md
id: {id}
tittel: "Tittel som vises i starten"
undertittel: null
kurs: {kurs}            # 1P, 1P-Y, 2P, 2P-Y, 1T, R1, R2, S1, S2
familie: {familie}           # A likning, B graf/grense, C stat/sanns., D økonomi/vekst, E geometri/vektor, F 3D
malgruppe: "VG1, studieforberedende"
laeringsmal: "Eleven forstår ..."
kompetansemal: null
maks_varighet_s: 150
beats:
  - id: intro
    skjerm: "Hva som vises: problemet stilles."
    tekst: ["Manus som tale, høyst 8 ord per bit.", "Neste bit. Matte i $...$."]
    kapittel: "Spørsmålet"
  - id: steg1
    skjerm: "..."
    tekst: "..."
regning: []             # tall videoen bygger på, regnet av Giac. Eksempel:
#  - navn: laan
#    giac: "200000"
#  - navn: terminbelop
#    giac: "laan*0.05*1.05^5/(1.05^5-1)"
#    forventet: 46195
#    toleranse: 0.5
notater: null
"""
