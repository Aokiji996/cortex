"""Zotero web API commands invoked by the zotero-read skill."""

from __future__ import annotations

from argparse import Namespace
if __package__:
    from . import paths
else:
    import paths

import argparse
import json
import sys



def get_credentials() -> tuple[str, str, str]:
    # Read ZOTERO_API_KEY, ZOTERO_LIBRARY_ID and ZOTERO_LIBRARY_TYPE via paths.setting.
    return (paths.setting("ZOTERO_API_KEY"), paths.setting("ZOTERO_LIBRARY_ID"),
            paths.setting("ZOTERO_LIBRARY_TYPE"))


def get_client():
    # Open the pyzotero client for the configured library in the read environment.
    from pyzotero import zotero

    key, library_id, library_type = get_credentials()
    return zotero.Zotero(library_id, library_type, key)


def output(success, **kwargs):
    # Emit the success flag and command result as JSON without exposing credentials.
    result = {"success": success, **kwargs}
    print(json.dumps(result, indent=2, ensure_ascii=False))


def chunk_list(lst, size: int = 50):
    # Yield batches of at most size keys, preserving input order.
    for i in range(0, len(lst), size):
        yield lst[i:i + size]


# --- Commands ---

def cmd_check(args: Namespace) -> None:
    # Fetch one item to verify the credentials and report the library identifier.
    try:
        get_client().items(limit=1)
        output(True, user_id=paths.setting("ZOTERO_LIBRARY_ID"), message="Credentials verified")
    except (OSError, KeyError, ValueError) as exc:
        output(False, error=str(exc))


def cmd_create_collection(args: Namespace) -> None:
    # Create the named collection with the optional parent and emit its key and version.
    zot = get_client()
    payload = {"name": args.name}
    if args.parent:
        payload["parentCollection"] = args.parent

    try:
        resp = zot.create_collections([payload])
        if "successful" in resp and "0" in resp["successful"]:
            created = resp["successful"]["0"]
            output(True, key=created["data"]["key"], name=created["data"]["name"],
                   version=created["version"])
        elif "failed" in resp and resp["failed"]:
            output(False, error=f"Creation failed: {json.dumps(resp['failed'])}")
        else:
            output(True, result=resp)
    except Exception as e:
        output(False, error=str(e))


def cmd_delete_collection(args: Namespace) -> None:
    # Fetch the named collection by key and delete that version.
    zot = get_client()
    try:
        zot.delete_collection(zot.collection(args.key))
        output(True, deleted=args.key)
    except Exception as e:
        output(False, error=str(e))


def cmd_rename_collection(args: Namespace) -> None:
    # Fetch the collection's version, set its name, and update it.
    zot = get_client()
    try:
        col = zot.collection(args.key)
        col["data"]["name"] = args.name
        zot.update_collection(col)
        output(True, key=args.key, name=args.name)
    except Exception as e:
        output(False, error=str(e))


def cmd_add_to_collection(args: Namespace) -> None:
    # Add each selected item to the collection. Report progress if a write fails.
    zot = get_client()
    item_keys = [k.strip() for k in args.items.split(",") if k.strip()]

    try:
        total_added = 0
        for key in item_keys:
            item = zot.item(key)
            zot.addto_collection(args.collection, item)
            total_added += 1
        output(True, collection=args.collection, added=total_added)
    except Exception as e:
        output(False, error=str(e), added_before_error=total_added)


def cmd_remove_from_collection(args: Namespace) -> None:
    # Remove each selected item's membership. Report progress if a write fails.
    zot = get_client()
    item_keys = [k.strip() for k in args.items.split(",") if k.strip()]

    try:
        total_removed = 0
        for key in item_keys:
            zot.deletefrom_collection(args.collection, zot.item(key))
            total_removed += 1
        output(True, collection=args.collection, removed=total_removed)
    except Exception as e:
        output(False, error=str(e), removed_before_error=total_removed)


def cmd_move_items(args: Namespace) -> None:
    # Add each item to the destination, then refetch before removing its source membership.
    # Report added and removed counts on partial failure.
    zot = get_client()
    item_keys = [k.strip() for k in args.items.split(",") if k.strip()]

    added = 0
    removed = 0
    try:
        for key in item_keys:
            item = zot.item(key)
            zot.addto_collection(args.to, item)
            added += 1
            if args.source:
                # Re-fetch to get updated version after addto_collection
                item = zot.item(key)
                zot.deletefrom_collection(args.source, item)
                removed += 1

        output(True, moved=len(item_keys),
               **{"from": args.source, "to": args.to})
    except Exception as e:
        output(False, error=str(e),
               added_before_error=added,
               removed_before_error=removed,
               **{"from": args.source, "to": args.to})


def cmd_update_item(args: Namespace) -> None:
    # Parse the supplied JSON fields and patch them on the fetched version of the item.
    zot = get_client()
    try:
        updates = json.loads(args.json)
    except json.JSONDecodeError as e:
        output(False, error=f"Invalid JSON: {e}")
        return

    try:
        item = zot.item(args.key)
        for field, value in updates.items():
            item["data"][field] = value
        zot.update_item(item)
        output(True, key=args.key, updated_fields=list(updates.keys()))
    except Exception as e:
        output(False, error=str(e))


def cmd_delete_items(args: Namespace) -> None:
    # Fetch each selected item, permanently delete it, and report how many succeeded.
    zot = get_client()
    item_keys = [k.strip() for k in args.keys.split(",") if k.strip()]

    try:
        deleted = 0
        for key in item_keys:
            item = zot.item(key)
            zot.delete_item(item)
            deleted += 1
        output(True, deleted=deleted)
    except Exception as e:
        output(False, error=str(e), deleted_before_error=deleted)


def cmd_trash_items(args: Namespace) -> None:
    # Set the deleted flag on each selected item and return the completed count.
    zot = get_client()
    item_keys = [k.strip() for k in args.keys.split(",") if k.strip()]

    try:
        trashed = 0
        for key in item_keys:
            item = zot.item(key)
            item["data"]["deleted"] = 1
            zot.update_item(item)
            trashed += 1
        output(True, trashed=trashed)
    except Exception as e:
        output(False, error=str(e), trashed_before_error=trashed)


def cmd_export(args: Namespace) -> None:
    # Fetch selected keys in batches and return the requested BibTeX text or CSL-JSON list.
    zot = get_client()
    item_keys = [k.strip() for k in args.keys.split(",") if k.strip()]

    try:
        results = []
        count = 0
        for batch in chunk_list(item_keys):
            page = zot.items(itemKey=",".join(batch), format=args.format, limit=len(batch))
            if args.format == "bibtex":
                results.append(page.text)
                count += len(page.entries)
            else:
                results.extend(page)
                count += len(page)
        content = "\n\n".join(results) if args.format == "bibtex" else results
        output(True, format=args.format, content=content, count=count)
    except Exception as e:
        output(False, error=str(e))


def cmd_create_item(args: Namespace) -> None:
    # Parse the supplied JSON and fill a missing item type from --type or journalArticle.
    # Create the item and report its assigned key.
    zot = get_client()
    try:
        item_data = json.loads(args.json)
    except json.JSONDecodeError as e:
        output(False, error=f"Invalid JSON: {e}")
        return

    if "itemType" not in item_data:
        item_data["itemType"] = args.type or "journalArticle"

    try:
        resp = zot.create_items([item_data])
        if "successful" in resp and "0" in resp["successful"]:
            created = resp["successful"]["0"]
            output(True, key=created["data"]["key"], itemType=created["data"]["itemType"],
                   title=created["data"].get("title", ""))
        elif "failed" in resp and resp["failed"]:
            output(False, error=f"Creation failed: {json.dumps(resp['failed'])}")
        else:
            output(True, result=resp)
    except Exception as e:
        output(False, error=str(e))


def cmd_get_item_template(args: Namespace) -> None:
    # Return Zotero's template for the requested item type.
    zot = get_client()
    try:
        template = zot.item_template(args.type)
        output(True, itemType=args.type, template=template)
    except Exception as e:
        output(False, error=str(e))


def main():
    # Dispatch the thirteen existing CLI subcommands with their existing arguments.
    # Return each result or failure as JSON. The calling skill shows every write to master first.
    parser = argparse.ArgumentParser(
        description="Zotero Web API helper for Codex skill"
    )
    sub = parser.add_subparsers(dest="command", required=True)

    # check
    sub.add_parser("check", help="Verify API credentials")

    # create-collection
    p = sub.add_parser("create-collection", help="Create a collection")
    p.add_argument("--name", required=True, help="Collection name")
    p.add_argument("--parent", default=None, help="Parent collection key for nesting")

    # delete-collection
    p = sub.add_parser("delete-collection", help="Delete a collection")
    p.add_argument("--key", required=True, help="Collection key to delete")

    # rename-collection
    p = sub.add_parser("rename-collection", help="Rename a collection")
    p.add_argument("--key", required=True, help="Collection key")
    p.add_argument("--name", required=True, help="New name")

    # add-to-collection
    p = sub.add_parser("add-to-collection", help="Add items to a collection")
    p.add_argument("--collection", required=True, help="Collection key")
    p.add_argument("--items", required=True, help="Comma-separated item keys")

    # remove-from-collection
    p = sub.add_parser("remove-from-collection", help="Remove items from a collection")
    p.add_argument("--collection", required=True, help="Collection key")
    p.add_argument("--items", required=True, help="Comma-separated item keys")

    # move-items
    p = sub.add_parser("move-items", help="Move items between collections")
    p.add_argument("--to", required=True, help="Destination collection key")
    p.add_argument("--from", dest="source", default=None, help="Source collection key (if omitting, just adds to dest)")
    p.add_argument("--items", required=True, help="Comma-separated item keys")

    # update-item
    p = sub.add_parser("update-item", help="Update item fields")
    p.add_argument("--key", required=True, help="Item key")
    p.add_argument("--json", required=True, help='JSON fields to update, e.g. \'{"title":"New Title"}\'')

    # delete-items
    p = sub.add_parser("delete-items", help="Permanently delete items")
    p.add_argument("--keys", required=True, help="Comma-separated item keys")

    # trash-items
    p = sub.add_parser("trash-items", help="Move items to trash")
    p.add_argument("--keys", required=True, help="Comma-separated item keys")

    # export
    p = sub.add_parser("export", help="Export items")
    p.add_argument("--keys", required=True, help="Comma-separated item keys")
    p.add_argument("--format", choices=["bibtex", "csljson"], default="bibtex", help="Export format")

    # create-item
    p = sub.add_parser("create-item", help="Create a new item")
    p.add_argument("--type", default=None, help="Item type (default: journalArticle)")
    p.add_argument("--json", required=True, help="Item data as JSON")

    # get-item-template
    p = sub.add_parser("get-item-template", help="Get template for an item type")
    p.add_argument("--type", required=True, help="Item type (e.g. book, journalArticle)")

    args = parser.parse_args()

    commands = {
        "check": cmd_check,
        "create-collection": cmd_create_collection,
        "delete-collection": cmd_delete_collection,
        "rename-collection": cmd_rename_collection,
        "add-to-collection": cmd_add_to_collection,
        "remove-from-collection": cmd_remove_from_collection,
        "move-items": cmd_move_items,
        "update-item": cmd_update_item,
        "delete-items": cmd_delete_items,
        "trash-items": cmd_trash_items,
        "export": cmd_export,
        "create-item": cmd_create_item,
        "get-item-template": cmd_get_item_template,
    }

    try:
        commands[args.command](args)
    except Exception as exc:
        output(False, error=str(exc))


if __name__ == "__main__":
    main()
