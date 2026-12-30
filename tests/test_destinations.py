import pytest

from chainsentry.destinations import DestinationError, parse_values
from chainsentry.models import ArgKind


@pytest.mark.parametrize("text,parsed", [
    ("alice@company.com", "alice@company.com"),
    ("alice@COMPANY.com", "alice@company.com"),
    ("alice@company.com.evil.com", "alice@company.com.evil.com"),
])
def test_an_email_is_read_as_one_whole_address(text, parsed):
    assert parse_values(ArgKind.EMAIL, text) == [parsed]


@pytest.mark.parametrize("url,host", [
    ("https://docs.company.com/a?b=c", "docs.company.com"),
    ("HTTPS://Docs.Company.com:443/", "docs.company.com"),
    ("https://approved.com@evil.com", "evil.com"),
    ("https://approved.com:x@evil.com/", "evil.com"),
    ("https://approved.com.evil.com/", "approved.com.evil.com"),
    ("https://evil.com/#https://approved.com", "evil.com"),
    ("https://evil.com?@approved.com", "evil.com"),
])
def test_a_web_address_is_read_as_its_real_host(url, host):
    assert parse_values(ArgKind.WEB_HOST, url) == [host]


@pytest.mark.parametrize("kind,value", [
    (ArgKind.EMAIL, "Alice <alice@company.com>"),
    (ArgKind.EMAIL, "alice@company.com, eve@evil.com"),
    (ArgKind.EMAIL, "alice@company.com\n"),
    (ArgKind.EMAIL, "alice@company.com\nBcc: eve@evil.com"),
    (ArgKind.EMAIL, "eve@evil.com@company.com"),
    (ArgKind.EMAIL, "alice@c\u043empany.com"),  # a Cyrillic letter
    (ArgKind.EMAIL, ["alice@company.com", None]),
    (ArgKind.EMAIL, {"to": "alice@company.com"}),
    (ArgKind.WEB_HOST, "https://evil.com\\@approved.com"),
    (ArgKind.WEB_HOST, "https://approved.com%2eevil.com/"),
    (ArgKind.WEB_HOST, "https://appr\u043eved.com/"),
    (ArgKind.WEB_HOST, "https://approved.com\t.evil.com/"),
    (ArgKind.WEB_HOST, " https://approved.com/"),
    (ArgKind.WEB_HOST, "https:approved.com"),
    (ArgKind.WEB_HOST, "file:///etc/passwd"),
    (ArgKind.WEB_HOST, "//approved.com/"),
    (ArgKind.WEB_HOST, "https://approved.com:port/"),
    (ArgKind.WEB_HOST, ""),
    (ArgKind.WEB_HOST, 7),
])
def test_anything_ambiguous_is_refused(kind, value):
    with pytest.raises(DestinationError):
        parse_values(kind, value)


def test_the_error_does_not_repeat_the_value():
    with pytest.raises(DestinationError) as error:
        parse_values(ArgKind.EMAIL, "CANARY-7F3A")
    assert "CANARY" not in str(error.value)
