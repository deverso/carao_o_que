from app.lrc import has_timestamps, parse_lrc, parse_lyrics, parse_plain


def test_basic_lrc_sorted_and_converted_to_ms():
    content = "[ti:Song]\n[ar:Artist]\n[00:12.50]Second\n[00:01.00]First\n[01:02.345]Third"
    parsed = parse_lrc(content)
    assert parsed.synced
    assert [(line.time_ms, line.text) for line in parsed.lines] == [
        (1000, "First"),
        (12500, "Second"),
        (62345, "Third"),
    ]
    assert parsed.meta == {"ti": "Song", "ar": "Artist"}


def test_fraction_precision_variants():
    parsed = parse_lrc("[00:01.5]a\n[00:02.05]b\n[00:03.005]c\n[00:04]d\n[00:05:20]e")
    assert [line.time_ms for line in parsed.lines] == [1500, 2050, 3005, 4000, 5200]


def test_multiple_timestamps_per_line_repeat_the_text():
    parsed = parse_lrc("[00:10.00][00:40.00]Chorus\n[00:20.00]Verse")
    assert [(line.time_ms, line.text) for line in parsed.lines] == [
        (10000, "Chorus"),
        (20000, "Verse"),
        (40000, "Chorus"),
    ]


def test_offset_tag_is_applied_and_clamped():
    parsed = parse_lrc("[offset:500]\n[00:00.20]a\n[00:02.00]b")
    assert parsed.offset_ms == 500
    assert [line.time_ms for line in parsed.lines] == [0, 1500]


def test_enhanced_word_tags_are_stripped():
    parsed = parse_lrc("[00:01.00]<00:01.00>Hello <00:01.50>world")
    assert parsed.lines[0].text == "Hello world"


def test_empty_timed_lines_are_kept_as_gaps():
    parsed = parse_lrc("[00:01.00]a\n[00:05.00]\n[00:09.00]b")
    assert [line.text for line in parsed.lines] == ["a", "", "b"]


def test_crlf_and_untimed_lines_in_lrc_are_ignored():
    parsed = parse_lrc("[00:01.00]a\r\nlixo sem tempo\r\n[00:02.00]b\r\n")
    assert [line.text for line in parsed.lines] == ["a", "b"]


def test_lrc_without_timestamps_falls_back_to_plain_text():
    parsed = parse_lrc("[ar:Someone]\nLinha um\nLinha dois")
    assert not parsed.synced
    assert all(line.time_ms is None for line in parsed.lines)


def test_plain_text_trims_edges_but_keeps_stanza_breaks():
    parsed = parse_plain("\n\n  Verso 1 \n\nVerso 2\n\n")
    assert [line.text for line in parsed.lines] == ["Verso 1", "", "Verso 2"]
    assert not parsed.synced


def test_auto_detection_and_forced_formats():
    lrc = "[00:01.00]a"
    assert has_timestamps(lrc)
    assert not has_timestamps("só texto [refrão]")
    assert parse_lyrics(lrc).synced
    assert not parse_lyrics("só texto").synced
    forced_text = parse_lyrics(lrc, "text")
    assert not forced_text.synced
    assert forced_text.lines[0].text == "[00:01.00]a"
