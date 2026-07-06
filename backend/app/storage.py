"""
Server-side JSON file storage for entities, galleries, and storyboard shots.

Directory layout under DATA_DIR:
    data/
      entities/
        styles.json        — [ { id, name, tag, ... }, ... ]
        characters.json
        locations.json
        actions.json
      galleries/
        styles.json        — { "<entity_id>": [ { id, url, createdAt }, ... ] }
        characters.json
        locations.json
        actions.json
      storyboard.json      — [ { id, label, styleId, ... }, ... ]
"""
import json
import os
import time
from typing import Any, Dict, List, Optional

from .config import DATA_DIR, ENTITIES_DIR, GALLERIES_DIR, ENTITY_TYPES


# ── Bootstrap directories ───────────────────────────────────────────

def _ensure_dirs() -> None:
    os.makedirs(ENTITIES_DIR, exist_ok=True)
    os.makedirs(GALLERIES_DIR, exist_ok=True)

_ensure_dirs()


# ── Low-level JSON helpers ──────────────────────────────────────────

def _read_json(path: str, default: Any = None):
    if not os.path.exists(path):
        return default if default is not None else []
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _write_json(path: str, data: Any) -> None:
    """Atomic JSON write: dump to a temp file, then os.replace() into place.

    A crash or concurrent read mid-write can no longer corrupt the store —
    readers always see either the old or the new complete file.
    """
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = f"{path}.tmp.{os.getpid()}"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.replace(tmp, path)


def _entity_path(entity_type: str) -> str:
    return os.path.join(ENTITIES_DIR, f"{entity_type}.json")


def _gallery_path(entity_type: str) -> str:
    return os.path.join(GALLERIES_DIR, f"{entity_type}.json")


def _storyboard_path() -> str:
    return os.path.join(DATA_DIR, "storyboard.json")


# ── Entity CRUD ─────────────────────────────────────────────────────

def list_entities(entity_type: str) -> List[Dict[str, Any]]:
    return _read_json(_entity_path(entity_type), [])


def get_entity(entity_type: str, entity_id: str) -> Optional[Dict[str, Any]]:
    for e in list_entities(entity_type):
        if e.get("id") == entity_id:
            return e
    return None


def create_entity(entity_type: str, data: Dict[str, Any]) -> Dict[str, Any]:
    """Append a new entity. Caller must supply 'id'."""
    entities = list_entities(entity_type)
    data["createdAt"] = data.get("createdAt") or int(time.time() * 1000)
    data["updatedAt"] = data["createdAt"]
    entities.append(data)
    _write_json(_entity_path(entity_type), entities)
    return data


def update_entity(
    entity_type: str, entity_id: str, patch: Dict[str, Any]
) -> Optional[Dict[str, Any]]:
    """Merge *patch* into the entity with *entity_id*. Returns updated entity or None."""
    entities = list_entities(entity_type)
    for i, e in enumerate(entities):
        if e.get("id") == entity_id:
            e.update(patch)
            e["updatedAt"] = int(time.time() * 1000)
            entities[i] = e
            _write_json(_entity_path(entity_type), entities)
            return e
    return None


def delete_entity(entity_type: str, entity_id: str) -> bool:
    """Remove entity and its gallery. Returns True if it existed."""
    entities = list_entities(entity_type)
    before = len(entities)
    entities = [e for e in entities if e.get("id") != entity_id]
    if len(entities) == before:
        return False
    _write_json(_entity_path(entity_type), entities)
    # Also clean up gallery
    delete_gallery(entity_type, entity_id)
    return True


# ── Gallery CRUD ────────────────────────────────────────────────────

def _load_gallery_file(entity_type: str) -> Dict[str, List[Dict[str, Any]]]:
    return _read_json(_gallery_path(entity_type), {})


def list_gallery(entity_type: str, entity_id: str) -> List[Dict[str, Any]]:
    galleries = _load_gallery_file(entity_type)
    return galleries.get(entity_id, [])


def add_gallery_image(
    entity_type: str, entity_id: str, image_url: str
) -> Dict[str, Any]:
    """Prepend an image to the entity's gallery. Returns the new entry."""
    galleries = _load_gallery_file(entity_type)
    entry = {
        "id": f"img_{int(time.time()*1000)}_{os.urandom(3).hex()}",
        "url": image_url,
        "createdAt": int(time.time() * 1000),
    }
    gallery = galleries.get(entity_id, [])
    gallery.insert(0, entry)
    galleries[entity_id] = gallery
    _write_json(_gallery_path(entity_type), galleries)
    return entry


def delete_gallery(entity_type: str, entity_id: str) -> None:
    galleries = _load_gallery_file(entity_type)
    if entity_id in galleries:
        del galleries[entity_id]
        _write_json(_gallery_path(entity_type), galleries)


# ── Storyboard shots ────────────────────────────────────────────────

def list_shots() -> List[Dict[str, Any]]:
    return _read_json(_storyboard_path(), [])


def add_shot(shot: Dict[str, Any]) -> Dict[str, Any]:
    shots = list_shots()
    shots.append(shot)
    _write_json(_storyboard_path(), shots)
    return shot


def update_shot(shot_id: str, patch: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    shots = list_shots()
    for i, s in enumerate(shots):
        if s.get("id") == shot_id:
            s.update(patch)
            shots[i] = s
            _write_json(_storyboard_path(), shots)
            return s
    return None


def delete_shot(shot_id: str) -> bool:
    shots = list_shots()
    before = len(shots)
    shots = [s for s in shots if s.get("id") != shot_id]
    if len(shots) == before:
        return False
    _write_json(_storyboard_path(), shots)
    return True


def clear_shots() -> None:
    _write_json(_storyboard_path(), [])


def reorder_shots(shot_ids: List[str]) -> List[Dict[str, Any]]:
    """Reorder shots according to the given ID list."""
    shots = list_shots()
    by_id = {s["id"]: s for s in shots}
    ordered = [by_id[sid] for sid in shot_ids if sid in by_id]
    # Append any shots not in the list (safety)
    seen = set(shot_ids)
    for s in shots:
        if s["id"] not in seen:
            ordered.append(s)
    _write_json(_storyboard_path(), ordered)
    return ordered
