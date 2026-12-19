import pytest

from app.services.youtube import InvalidYouTubeUrl, extract_video_id

ID = "dQw4w9WgXcQ"


@pytest.mark.parametrize(
    "url",
    [
        f"https://www.youtube.com/watch?v={ID}",
        f"https://www.youtube.com/watch?v={ID}&list=PL123&t=42s",
        f"https://youtu.be/{ID}?si=abc",
        f"https://m.youtube.com/watch?v={ID}",
        f"https://music.youtube.com/watch?v={ID}",
        f"https://www.youtube.com/shorts/{ID}",
        f"https://www.youtube.com/embed/{ID}",
        f"youtube.com/watch?v={ID}",
        ID,
    ],
)
def test_extract_video_id(url):
    assert extract_video_id(url) == ID


@pytest.mark.parametrize(
    "url",
    ["https://vimeo.com/123", "https://www.youtube.com/watch?v=curto", "", "https://youtu.be/"],
)
def test_invalid_urls(url):
    with pytest.raises(InvalidYouTubeUrl):
        extract_video_id(url)
