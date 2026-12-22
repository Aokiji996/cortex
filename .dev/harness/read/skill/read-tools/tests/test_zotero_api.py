import json
import sys
from unittest.mock import create_autospec

import pytest
from pyzotero import zotero
from pyzotero._bibtex import BibTeX

from scripts import zotero_api as api


@pytest.fixture
def client(tmp_path, monkeypatch):
    settings = tmp_path / "settings"
    settings.write_text("ZOTERO_API_KEY='fixture key'\nZOTERO_LIBRARY_ID=7\nZOTERO_LIBRARY_TYPE=user")
    monkeypatch.setattr(api.paths, "SETTINGS", settings)
    cls = create_autospec(zotero.Zotero)
    monkeypatch.setattr(zotero, "Zotero", cls)
    fake = api.get_client()
    cls.assert_called_once_with("7", "user", "fixture key")
    fake.item.side_effect = lambda key: {"data": {"key": key, "collections": []}}
    fake.collection.side_effect = lambda key: {"data": {"key": key}}
    fake.create_items.return_value = {"successful": {"0": {"data": {"key": "K", "itemType": "book"}}}}
    fake.create_collections.return_value = {"successful": {"0": {"data": {"key": "C", "name": "N"}, "version": 1}}}
    fake.item_template.return_value = {"itemType": "book"}
    return fake


def run(args, monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["zotero_api.py", *args])
    api.main()
    result = capsys.readouterr().out
    assert "fixture key" not in result
    return json.loads(result)


@pytest.mark.parametrize(("args", "method"), [
    (["check"], "items"),
    (["get-item-template", "--type", "book"], "item_template"),
    (["create-collection", "--name", "N", "--parent", "P"], "create_collections"),
    (["rename-collection", "--key", "C", "--name", "N"], "update_collection"),
    (["delete-collection", "--key", "C"], "delete_collection"),
    (["add-to-collection", "--collection", "C", "--items", "K"], "addto_collection"),
    (["remove-from-collection", "--collection", "C", "--items", "K"], "deletefrom_collection"),
    (["move-items", "--from", "C", "--to", "D", "--items", "K"], "deletefrom_collection"),
    (["create-item", "--json", '{"itemType":"book"}'], "create_items"),
    (["update-item", "--key", "K", "--json", '{"title":"T"}'], "update_item"),
    (["trash-items", "--keys", "K"], "update_item"),
    (["delete-items", "--keys", "K"], "delete_item"),
])
def test_cli_dispatch(client, args, method, monkeypatch, capsys):
    assert run(args, monkeypatch, capsys)["success"]
    getattr(client, method).assert_called_once()


@pytest.mark.parametrize("fmt", ["bibtex", "csljson"])
def test_export(client, fmt, monkeypatch, capsys):
    text = "@book{key, title={Example}}"
    records = [{"title": "Example"}]
    client.items.return_value = BibTeX(text) if fmt == "bibtex" else records
    result = run(["export", "--keys", "K", "--format", fmt], monkeypatch, capsys)
    assert result["count"] == 1
    assert result["content"] == (text if fmt == "bibtex" else records)
    client.items.assert_called_once_with(itemKey="K", limit=1, format=fmt)


def test_missing_key_and_partial_move(client, monkeypatch, capsys):
    api.paths.SETTINGS.write_text("ZOTERO_API_KEY='fixture key'")
    assert not run(["check"], monkeypatch, capsys)["success"]
    monkeypatch.setattr(api, "get_client", lambda: client)
    client.deletefrom_collection.side_effect = ValueError("version conflict")
    result = run(["move-items", "--items", "K", "--from", "C", "--to", "D"], monkeypatch, capsys)
    assert not result["success"]
    assert (result["added_before_error"], result["removed_before_error"]) == (1, 0)
