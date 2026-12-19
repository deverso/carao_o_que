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


def test_trim_cuts_word_tail_running_into_silence():
    from app.services.word_timing import TimedWord, trim_trailing_silence

    # Voz até 2,0 s; a última palavra foi esticada até 4,0 s (instrumental).
    words = [TimedWord("a", 1000, 1500), TimedWord("b", 1500, 4000)]
    trimmed = trim_trailing_silence(words, [(900, 2000)])
    assert trimmed[0] == words[0]
    assert trimmed[1] == TimedWord("b", 1500, 2080)


def test_trim_keeps_long_sustained_note():
    from app.services.word_timing import TimedWord, trim_trailing_silence

    # Palavra curta arrastada por 3 s, com voz o tempo todo: fica intacta.
    words = [TimedWord("amor", 1000, 4000)]
    assert trim_trailing_silence(words, [(950, 4100)]) == words


def test_trim_ignores_short_breath_and_respects_offset():
    from app.services.word_timing import TimedWord, trim_trailing_silence

    # Silêncio de 300 ms no fim (menor que o mínimo): não corta.
    assert trim_trailing_silence([TimedWord("x", 0, 1300)], [(0, 1000)]) == [
        TimedWord("x", 0, 1300)
    ]
    # Em escala de LRC com offset +500: áudio = LRC − 500.
    out = trim_trailing_silence([TimedWord("y", 1500, 4500)], [(1000, 2000)], offset_ms=500)
    assert out == [TimedWord("y", 1500, 2580)]


def test_trim_cuts_at_first_silence_even_if_next_phrase_overlaps():
    from app.services.word_timing import TimedWord, trim_trailing_silence

    # Caso real (Boate Azul, ao vivo): "azul" foi esticada até a voz da frase seguinte.
    # Voz até 118,88 s, instrumental até 133,68 s, e a palavra ia até 134,29 s (áudio).
    segments = [(109820, 118880), (133680, 135080)]
    out = trim_trailing_silence([TimedWord("azul", 115470, 133210)], segments, offset_ms=-1080)
    assert out == [TimedWord("azul", 115470, 117880)]


def test_trim_keeps_word_with_short_breaths_inside():
    from app.services.word_timing import TimedWord, trim_trailing_silence

    # Nota longa com respiros curtos (< 400 ms) no meio: fica intacta.
    segments = [(1000, 2000), (2250, 3500), (3800, 5000)]
    assert trim_trailing_silence([TimedWord("ah", 1000, 5000)], segments) == [
        TimedWord("ah", 1000, 5000)
    ]
