"""Røyktest: matplotlib tegner til fil uten skjerm."""

from pathlib import Path

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt  # noqa: E402

PNG_SIGNATUR = b"\x89PNG\r\n\x1a\n"


def test_matplotlib_tegner_til_fil(tmp_path: Path) -> None:
    fil = tmp_path / "graf.png"
    figur, akse = plt.subplots()
    akse.plot([0, 1, 2], [1, 3, 5])
    figur.savefig(fil)
    plt.close(figur)

    assert matplotlib.get_backend().lower() == "agg"
    assert fil.read_bytes().startswith(PNG_SIGNATUR)
