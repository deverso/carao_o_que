from app.services.word_timing import MS_PER_SYLLABLE, line_words, syllables


def test_syllables_counts_vowel_groups():
    assert syllables("amor") == 2
    assert syllables("noite") == 2  # "oi" conta como um grupo
    assert syllables("doente") == 2  # aproximação: "oe" vira um grupo
    assert syllables("remédio") == 3
    assert syllables("é") == 1
    assert syllables("brr") == 1


def test_words_follow_voiced_intervals_and_skip_silence():
    # Linha "doente de amor" de 10,0 s a 14,0 s; voz em 10,0–11,0 e 12,0–13,0 s.
    words = line_words("doente de amor", 10_000, 14_000, [(10_000, 11_000), (12_000, 13_000)])
    assert [w.text for w in words] == ["doente", "de", "amor"]
    # 5 "sílabas" em 2000 ms de voz: doente(2)=800, de(1)=400, amor(2)=800 ms.
    assert (words[0].start_ms, words[0].end_ms) == (10_000, 10_800)
    # "de" começa no fim do 1º trecho e termina 200 ms dentro do 2º (pula o silêncio).
    assert (words[1].start_ms, words[1].end_ms) == (10_800, 12_200)
    assert (words[2].start_ms, words[2].end_ms) == (12_200, 13_000)
    assert all(a.end_ms <= b.start_ms for a, b in zip(words, words[1:], strict=False))


def test_offset_converts_between_lrc_and_audio_time():
    # Voz no áudio a 25–26 s; LRC diz 10 s; offset −15 s (áudio = LRC − offset).
    words = line_words("oi tchau", 10_000, 12_000, [(25_000, 26_000)], offset_ms=-15_000)
    assert words[0].start_ms == 10_000
    assert words[-1].end_ms == 11_000


def test_without_voice_uses_typical_singing_rate():
    words = line_words("um dois três", 5_000, 20_000, None)
    assert words[0].start_ms == 5_000
    assert words[-1].end_ms == 5_000 + 3 * MS_PER_SYLLABLE  # um + dois + três


def test_too_little_voice_falls_back_to_estimate():
    # Só 50 ms de voz numa linha de 5 sílabas: não confia.
    words = line_words("doente de amor", 0, 5_000, [(100, 150)])
    assert words[-1].end_ms == 5 * MS_PER_SYLLABLE


def test_empty_line_has_no_words():
    assert line_words("   ", 0, 1000, None) == []
