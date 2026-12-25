"""Follow static imports, including package initializers and re-exports."""

import ast
import importlib.util
from pathlib import Path


def imports(root):
    edges = {}
    for file in root.rglob("*.py"):
        parts = file.relative_to(root.parent).with_suffix("").parts
        initializer = parts[-1] == "__init__"
        key = ".".join(parts[:-1] if initializer else parts)
        package = key if initializer else key.rpartition(".")[0]
        targets = set()
        for node in ast.walk(ast.parse(file.read_text(encoding="utf8"))):
            if isinstance(node, ast.Import):
                targets.update(a.name for a in node.names)
            elif isinstance(node, ast.ImportFrom):
                base = importlib.util.resolve_name("." * node.level + (node.module or ""), package)
                targets.add(base)
                targets.update(base + "." + a.name for a in node.names)
        edges[key] = targets
    return edges


def violations(root):
    graph = imports(root)
    for start in sorted(graph):
        if start.split(".")[:2] == ["aimi", "core"]:
            forbidden = ("aimi.dt",)
        elif start.split(".")[:2] == ["aimi", "feed"]:
            forbidden = ("aimi.core", "aimi.dt", "aimi.worker", "sqlite3", "sqlalchemy", "alembic", "apsw")
        else:
            continue
        todo = [(start,)]
        visited = set()
        while todo:
            path = todo.pop()
            here = path[-1]
            if here in visited:
                continue
            visited.add(here)
            if any(here == mod or here.startswith(mod + ".") for mod in forbidden):
                yield " -> ".join(path)
                continue
            for edge in sorted(graph.get(here, ())):
                todo.append((*path, edge))
                parent = edge.rpartition(".")[0]
                while parent:
                    if parent in graph:
                        todo.append((*path, parent))
                    parent = parent.rpartition(".")[0]


if __name__ == "__main__":
    bad = list(violations(Path(__file__).parent))
    if bad:
        raise SystemExit("\n".join(bad))
    print("Platform and HTTP feed import boundaries passed.")
