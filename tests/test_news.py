from terminal.news import ago, base_of, merge, mentions, parse_rss

RSS = """<?xml version="1.0"?><rss version="2.0"><channel>
<item><title> Bitcoin tops 50k </title><link>https://a.com/1</link><pubDate>Tue, 08 Dec 2026 12:49:16 +0000</pubDate></item>
<item><title></title><link>https://a.com/2</link><pubDate>Tue, 08 Dec 2026 12:49:16 +0000</pubDate></item>
<item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Tue, 08 Dec 2026 12:49:16 +0000</pubDate></item>
<item><title>Bad date</title><link>https://a.com/3</link><pubDate>whenever</pubDate></item>
</channel></rss>"""


def h(title, t, link=None):
    return {"source": "S", "title": title, "link": link or "https://x.com/" + title, "time": t}


def test_parse_rss_keeps_only_good_items():
    r = parse_rss("CoinDesk", RSS)
    assert len(r) == 1 and r[0]["title"] == "Bitcoin tops 50k" and r[0]["source"] == "CoinDesk"
    assert r[0]["time"] == 1796734156000.0


def test_parse_rss_junk():
    assert parse_rss("X", "not xml") == [] and parse_rss("X", "") == []


def test_mentions_whole_words():
    assert mentions("Bitcoin hits new high", "BTCUSDT")
    assert mentions("Ether ETF inflows", "ETHUSDT")
    assert not mentions("A solution for fees", "SOLUSDT")
    assert mentions("PEPE rallies", "PEPEUSDT")
    assert base_of("ethusdt") == "ETH"


def test_merge_sorts_and_dedupes():
    assert [x["title"] for x in merge([[h("A", 1), h("B", 3)], [h("C", 2)]])] == ["B", "C", "A"]
    assert [x["title"] for x in merge([[h("One", 2, "https://l1")], [h("Two", 3, "https://l1")]])] == ["Two"]
    assert [x["title"] for x in merge([[h("Same", 2, "https://l1")], [h("same", 1, "https://l2")]])] == ["Same"]


def test_ago():
    now = 10_000_000_000
    assert ago(now - 10_000, now) == "just now" and ago(now - 5 * 60000, now) == "5m ago"
    assert ago(now - 3 * 3600000, now) == "3h ago" and ago(now - 72 * 3600000, now) == "3d ago"
    assert ago(now + 5000, now) == "just now"
