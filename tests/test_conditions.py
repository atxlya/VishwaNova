import pytest

from chainsentry.conditions import ConditionError, parse_condition


def test_parses_flags_and_list_check():
    c = parse_condition("session.private_loaded and domain not in approved_domains")
    assert c.holds(tainted=False, private_loaded=True, trusted={"domain": False})
    assert not c.holds(tainted=False, private_loaded=True, trusted={"domain": True})
    assert not c.holds(tainted=True, private_loaded=False, trusted={"domain": False})


def test_always_holds_in_every_state():
    assert parse_condition("always").holds(False, False, {})


def test_a_missing_argument_counts_as_untrusted():
    assert parse_condition("recipient not in known_contacts").holds(False, False, {})


@pytest.mark.parametrize("text", [
    "", " ", "true", "True", "session.admin", "not session.tainted", "session.tainted or always",
    "session.tainted and", "and session.tainted", "session.tainted and always",
    "session.tainted  and session.private_loaded", "(session.tainted)", "session.tainted\n",
    "recipient == 'bob'", "recipient not in ['bob']", "recipient in known_contacts",
    "recipient NOT IN known_contacts", "SESSION.TAINTED", "__import__('os').system('id')",
    "session.tainted; always", None, 1, True,
])
def test_rejects_anything_it_does_not_recognise(text):
    with pytest.raises(ConditionError):
        parse_condition(text)
