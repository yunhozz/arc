from pathlib import Path
import subprocess


REPO = Path(__file__).resolve().parents[1]


def source_path(role: str) -> Path:
    return REPO / "codex" / "agents" / f"arc-{role}.md"


def load_source(role: str) -> dict:
    opening, name, description, closing, separator, instructions = (
        source_path(role).read_text(encoding="utf-8").split("\n", 5)
    )
    if (opening, closing, separator) != ("---", "---", "") or name != f"name: arc_{role}" or not description.startswith("description: "):
        raise ValueError(f"Invalid Codex test source: {source_path(role)}")
    return {
        "name": name.removeprefix("name: "),
        "description": description.removeprefix("description: "),
        "developer_instructions": instructions,
    }


def source_toml_bytes(role: str) -> bytes:
    result = subprocess.run(
        ["node", "--input-type=module", "-e", """
import {readFileSync} from 'node:fs';
import {compile} from './lib/platforms/formats/codex-markdown.mjs';
process.stdout.write(compile(readFileSync(process.argv[1]), process.argv[2]));
""", str(source_path(role)), f"arc_{role}"],
        cwd=REPO, stdout=subprocess.PIPE, check=True,
    )
    return result.stdout
