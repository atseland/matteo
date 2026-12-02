"""Tale i videoene (V8): taletekst av tekstbiten, ett lydklipp per bit fra ElevenLabs, hurtiglager per video.

Eierens rammer (mandat 2026-11-27): stemmen under, modell eleven_v4, language_code "no", endepunktet
with-timestamps. PCM pakkes i wav med `wave`, så lengden måles eksakt (research/k7-tale-i-videoene.md).
Nøkkelen ELEVENLABS_API_KEY leses fra miljøet eller .env i roten av repoet. Den skrives aldri ut.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import urllib.error
import urllib.request
import uuid
import wave
from dataclasses import dataclass
from pathlib import Path

VOICE_ID = "yIvEFEP6uY0hzsRXzABw"
MODEL_ID = "eleven_v4"
LANGUAGE = "no"
SAMPLE_RATE = 24000  # pcm_44100 krever Pro (403); Creator tillater 24000
OUTPUT_FORMAT = f"pcm_{SAMPLE_RATE}"
ENV_INGEN_KALL = "CAMPUS_ANIM_INGEN_TALE_KALL"  # satt: et manglende klipp gir feil, aldri et API-kall
ENDPOINT = f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE_ID}/with-timestamps"

# --- taletekst ------------------------------------------------------------------------------------------------------

_TALL = ["null", "én", "to", "tre", "fire", "fem", "seks", "sju", "åtte", "ni", "ti", "elleve", "tolv", "tretten",
         "fjorten", "femten", "seksten", "sytten", "atten", "nitten", "tjue"]
_TIERE = {2: "tjue", 3: "tretti", 4: "førti", 5: "femti", 6: "seksti", 7: "sytti", 8: "åtti", 9: "nitti"}
_NEVNER = {3: "tredjedel", 4: "fjerdedel", 5: "femtedel", 6: "sjettedel", 7: "sjuendedel", 8: "åttendedel",
           9: "niendedel", 10: "tidel", 11: "ellevtedel", 12: "tolvtedel", 13: "trettendedel", 14: "fjortendedel",
           15: "femtendedel", 16: "sekstendedel", 17: "syttendedel", 18: "attendedel", 19: "nittendedel",
           20: "tjuendedel"}
_OPERATOR = {"=": " er lik ", "<": " mindre enn ", ">": " større enn ", "+": " pluss "}
# Hele kommandonavnet slås opp, så \leq ikke leses som \le + «q» (T14, C-F5). Ukjent navn gir feil.
_KOMMANDO = {"cdot": " ganger ", "times": " ganger ", "le": " mindre enn eller lik ", "leq": " mindre enn eller lik ",
             "ge": " større enn eller lik ", "geq": " større enn eller lik "}
_DESIMAL = re.compile(r"(\d+)(?:\{,\}|,)(\d+)")


def _tall(n: int) -> str:
    if n <= 20:
        return _TALL[n]
    if n < 100:
        t, e = divmod(n, 10)
        return _TIERE[t] + (_TALL[e] if e else "")
    raise ValueError(f"Tallet {n} er for stort for taleteksten. Skriv taleteksten selv (tale: i briefen).")


def _gruppe(s: str, i: int) -> tuple[str, int]:
    """Innholdet i {...} som starter på s[i], og indeksen etter den."""
    if i >= len(s) or s[i] != "{":
        raise ValueError(f"Forventet {{ i '{s}'")
    dybde = 0
    for j in range(i, len(s)):
        dybde += (s[j] == "{") - (s[j] == "}")
        if dybde == 0:
            return s[i + 1:j], j + 1
    raise ValueError(f"Ubalanserte klammer i '{s}'")


def _desimal_ord(hel: str, rest: str) -> str:
    """2,05 blir «to komma null fem», 0,25 «null komma tjuefem»: nuller først leses hver for seg."""
    nuller = len(rest) - len(rest.lstrip("0"))
    tall = [_TALL[0]] * nuller + ([_tall(int(rest))] if rest.strip("0") else [])
    return f" {_tall(int(hel))} komma {' '.join(tall)} "


def _brok_ord(a: str, b: str) -> str:
    if not (a.isdigit() and b.isdigit()):
        raise ValueError(f"Brøken {a}/{b} er ikke to hele tall. Skriv taleteksten selv (tale: i briefen).")
    t, n = int(a), int(b)
    if n == 2:
        return "en halv" if t == 1 else f"{_tall(t)} halve"
    if n < 2:
        raise ValueError(f"Brøken {a}/{b} har nevner under 2. Skriv taleteksten selv (tale: i briefen).")
    ord_ = _NEVNER.get(n) or f"{_tall(n)}del"  # 24 blir «tjuefiredel», som i briefene («tjuefire-deler»)
    return f"en {ord_}" if t == 1 else f"{_tall(t)} {ord_}er"


def _pakk_ut(m: str) -> str:
    """Fjern \\textcolor{farge}{...} og \\text{...}: de endrer bare utseendet, ikke hva som leses."""
    while True:
        i = min((k for k in (m.find(r"\textcolor"), m.find(r"\text")) if k >= 0), default=-1)
        if i < 0:
            return m
        if m.startswith(r"\textcolor", i):
            _, j = _gruppe(m, i + len(r"\textcolor"))
            inn, j = _gruppe(m, j)
        else:
            inn, j = _gruppe(m, i + len(r"\text"))
        m = m[:i] + inn + m[j:]


def _matte(m: str) -> str:
    """Én $...$-formel til norske ord. Ukjent LaTeX gir feil, så ingen formel leses galt uten at noen ser det."""
    m, ut, i = _DESIMAL.sub(lambda d: _desimal_ord(d[1], d[2]), _pakk_ut(m)), "", 0
    while i < len(m):
        if m.startswith(r"\frac", i):
            a, i = _gruppe(m, i + len(r"\frac"))
            b, i = _gruppe(m, i)
            ut += f" {_brok_ord(a.strip(), b.strip())} "
        elif m[i] == "\\":
            navn = re.match(r"\\([a-zA-Z]+)", m[i:])
            if not navn or navn[1] not in _KOMMANDO:
                raise ValueError(f"Ukjent LaTeX i taleteksten: '{m[i:i + 12]}'. Skriv taleteksten selv "
                                 "(tale: i briefen).")
            ut += _KOMMANDO[navn[1]]
            i += len(navn[0])
        elif m[i] == ":":
            ut += " delt på "
            i += 1
        elif m[i] in "=<>+":
            ut += _OPERATOR[m[i]]
            i += 1
        elif m[i] == "-":
            ut += " minus "
            i += 1
        elif m[i] in "{}":
            i += 1
        else:
            ut += m[i]
            i += 1
    return ut


def taletekst(bit: str) -> str:
    """Tekstbiten som ren norsk tekst for stemmen: matte i $..$ blir ord («$\\frac{3}{5}$» blir «tre femtedeler»)."""
    tekst = re.sub(r"\$([^$]*)\$", lambda m: " " + _matte(m[1]) + " ", bit)
    tekst = re.sub(r"\d+", lambda m: _tall(int(m[0])), tekst)
    tekst = re.sub(r"\s+", " ", tekst).strip()
    tekst = re.sub(r"\s+([.,:;!?])", r"\1", tekst)
    if re.search(r"[\\${}^_]", tekst):
        raise ValueError(f"Taleteksten har igjen LaTeX: '{tekst}'. Skriv taleteksten selv (tale: i briefen).")
    return tekst[:1].upper() + tekst[1:]


# --- klipp og hurtiglager ---------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Klipp:
    wav: Path
    varighet_s: float
    tekst: str
    ord: int


def _nokkel() -> str:
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key:
        for mappe in Path(__file__).resolve().parents:
            env = mappe / ".env"
            if env.is_file():
                for linje in env.read_text("utf-8").splitlines():
                    navn, _, verdi = linje.partition("=")
                    if navn.strip() == "ELEVENLABS_API_KEY":
                        key = verdi.strip().strip("\"'")
                        break
                if key:
                    break
    if not key:
        raise RuntimeError("ELEVENLABS_API_KEY mangler (miljøet eller .env i roten av repoet)")
    return key


def lager_nokkel(tale: str) -> str:
    """Hurtiglagerets nøkkel: taletekst, stemme og modell (og språk og format, som også endrer lyden)."""
    grunnlag = json.dumps([tale, VOICE_ID, MODEL_ID, LANGUAGE, OUTPUT_FORMAT], ensure_ascii=False)
    return hashlib.sha256(grunnlag.encode("utf-8")).hexdigest()[:20]


def _hent(tale: str) -> tuple[bytes, dict]:
    body = json.dumps({"text": tale, "model_id": MODEL_ID, "language_code": LANGUAGE}).encode("utf-8")
    req = urllib.request.Request(
        f"{ENDPOINT}?output_format={OUTPUT_FORMAT}", data=body, method="POST",
        headers={"xi-api-key": _nokkel(), "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            svar = json.load(r)
    except urllib.error.HTTPError as e:  # selve feilteksten, aldri forespørselen med nøkkelen
        raise RuntimeError(f"ElevenLabs avviste forespørselen: HTTP {e.code} {e.read()[:300].decode('utf-8', 'replace')}") from None
    return base64.b64decode(svar["audio_base64"]), svar.get("alignment") or {}


def klipp(lager: Path, tale: str) -> Klipp:
    """Lydklippet for taleteksten. Lages én gang: finnes det i lageret, kalles ikke API-et."""
    lager.mkdir(parents=True, exist_ok=True)
    nokkel = lager_nokkel(tale)
    wav_fil, meta_fil = lager / f"{nokkel}.wav", lager / f"{nokkel}.json"
    if not wav_fil.exists():
        if os.environ.get(ENV_INGEN_KALL):
            raise RuntimeError(f"Lydklippet mangler i {lager}, og {ENV_INGEN_KALL} sperrer kall til ElevenLabs. "
                               "Sett tale: false i briefen, eller lag klippene med `campus-anim tale`.")
        pcm, alignment = _hent(tale)
        # Unikt navn per skriving: to samtidige render (eller `tale` og `render`) deler aldri fil (T14, C-F6).
        # Ferdig fil får det endelige navnet først når den er skrevet ut.
        midlertidig = wav_fil.with_name(f"{wav_fil.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp")
        with wave.open(str(midlertidig), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(SAMPLE_RATE)
            w.writeframes(pcm)
        meta_fil.write_text(json.dumps({"tekst": tale, "alignment": alignment}, ensure_ascii=False), "utf-8")
        midlertidig.replace(wav_fil)
    with wave.open(str(wav_fil), "rb") as w:
        varighet = w.getnframes() / w.getframerate()
    return Klipp(wav_fil, varighet, tale, len(tale.split()))
