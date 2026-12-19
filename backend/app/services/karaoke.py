"""Vídeos que já são karaokê (letra na tela, sem voz): o app só toca o vídeo."""

from __future__ import annotations

import re

from app.models import TrackMetadata

# "karaoke", "karaokê", "videokê", "playback", "sing along", "instrumental com letra"...
# "Instrumental" sozinho não conta: costuma ser só a música, sem letra na tela.
_KARAOKE = re.compile(
    r"karaok[eê]|kara[oô]k[eê]|videok[eê]|v[íi]deo\s*k[eê]|play\s*-?back|sing\s*-?\s*along"
    r"|instrumental\s+(com|with)\s+(letra|lyrics?)|backing\s+track\s+(com|with)\s+(letra|lyrics?)"
    r"|\bmr\b.*\blyrics?\b|off\s*vocal",
    re.IGNORECASE,
)

VIDEO = "video"
SEPARATE = "separate"


def looks_like_karaoke(meta: TrackMetadata) -> bool:
    return bool(_KARAOKE.search(meta.title))
