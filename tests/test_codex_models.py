from __future__ import annotations
import hashlib, json, os, shutil, signal, subprocess, stat, sys, tempfile, tomllib, unittest
from pathlib import Path
from unittest.mock import patch
from tests.codex_agent_source import load_source, source_path, source_toml_bytes
from tests.qa_model_cases import current_role
REPO = Path(__file__).resolve().parents[1]
TMP_ROOT = os.path.realpath(tempfile.gettempdir())
def tree_state(root: Path):
    if not os.path.lexists(root):
        return None
    root_mode = root.lstat().st_mode
    root_value = (
        os.readlink(root)
        if stat.S_ISLNK(root_mode)
        else root.read_bytes()
        if stat.S_ISREG(root_mode)
        else None
    )
    state = {".": (root_mode, root_value)}
    if not stat.S_ISDIR(root_mode):
        return state
    for path in sorted(root.rglob("*")):
        mode = path.lstat().st_mode
        if stat.S_ISLNK(mode):
            value = os.readlink(path)
        elif stat.S_ISREG(mode):
            value = path.read_bytes()
        else:
            value = None
        state[path.relative_to(root).as_posix()] = (mode, value)
    return state

SIX_SETTINGS = {
    "arc_scouter": {"model": "gpt-6-luna", "model_reasoning_effort": "high"},
    "arc_architect": {"model": "gpt-6.1-sol", "model_reasoning_effort": "medium"},
    "arc_planner": {"model": "gpt-6.1-sol", "model_reasoning_effort": "medium"},
    "arc_implementer": {"model": "gpt-6.1-sol", "model_reasoning_effort": "low"},
    "arc_tester": {"model": "gpt-6-luna", "model_reasoning_effort": "high"},
    "arc_reviewer": {"model": "gpt-6.1-sol", "model_reasoning_effort": "medium"},
}

BALANCED_SETTINGS = {
    "arc_scouter": {"model": "gpt-6-luna", "model_reasoning_effort": "high"},
    "arc_architect": {"model": "gpt-6.1-sol", "model_reasoning_effort": "xhigh"},
    "arc_planner": {"model": "gpt-6.1-sol", "model_reasoning_effort": "xhigh"},
    "arc_implementer": {"model": "gpt-6.1-sol", "model_reasoning_effort": "medium"},
    "arc_tester": {"model": "gpt-6.1-terra", "model_reasoning_effort": "high"},
    "arc_reviewer": {"model": "gpt-6.1-sol", "model_reasoning_effort": "high"},
}

PACKAGE_DEFAULT_SETTINGS = {
    "arc_scouter": {"model": "gpt-6.2-sol", "model_reasoning_effort": "medium"},
    "arc_architect": {"model": "gpt-6.2-sol", "model_reasoning_effort": "medium"},
    "arc_planner": {"model": "gpt-6.2-sol", "model_reasoning_effort": "medium"},
    "arc_implementer": {"model": "gpt-6.2-sol", "model_reasoning_effort": "medium"},
    "arc_tester": {"model": "gpt-6.2-sol", "model_reasoning_effort": "medium"},
    "arc_reviewer": {"model": "gpt-6.2-sol", "model_reasoning_effort": "medium"},
}

def settings_bytes(roles: dict, version=1, *, legacy=False) -> bytes:
    lines = [f"version = {json.dumps(version)}"]
    if not legacy:
        lines.append('preset = "economy"')
    for role, fields in roles.items():
        for preset in ((None,) if legacy else ('economy', 'balanced', 'smart')):
            lines.append(f"[roles.{role}" + (f".{preset}]" if preset else "]"))
            if isinstance(fields, dict):
                for key, value in fields.items():
                    lines.append(f"{key} = {json.dumps(value)}")
    return ("\n".join(lines) + "\n").encode()

class ModelSettingsTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(dir=TMP_ROOT)
        self.addCleanup(temporary.cleanup)
        self.config = Path(temporary.name) / "models.toml"
        self.module = load_model_module()

    def load(self, roles: dict, version=1):
        self.config.write_bytes(settings_bytes(roles, version))
        return self.module.load_settings(self.config)

    def test_v3_arc_qa_values_upgrade_to_v5_arc_tester(self):
        roles = {role: values for role, values in SIX_SETTINGS.items() if role != 'arc_tester'}
        tester = {'model': 'm-x', 'model_reasoning_effort': 'high'}
        roles['arc_qa'] = tester
        self.config.write_bytes(settings_bytes(roles, 3, legacy=True))
        loaded = self.module.load_settings(self.config)
        self.assertEqual(loaded.get('arc_tester'), tester)
        rewritten = self.module.serialize_settings({'version': 5, 'roles': loaded})
        self.assertEqual(tomllib.loads(rewritten.decode())['roles']['arc_tester'], tester)
        self.assertIn(b'version = 5\n', rewritten)
        self.assertNotIn(b'arc_qa', rewritten)

    def test_v3_round_trip(self):
        config = {"version": 5, "roles": SIX_SETTINGS}
        content = self.module.serialize_settings(config)
        self.assertEqual(tomllib.loads(content.decode()), config)
        self.assertNotIn(b'preset', content)
        self.config.write_bytes(content)
        self.assertEqual(self.module.load_settings(self.config), SIX_SETTINGS)

    def test_legacy_v1_v2_convert_to_active_roles(self):
        import copy
        legacy = tomllib.loads((REPO / 'tests/fixtures/models-codex-v1.toml').read_text())
        for version in (1, 2):
            for preset in ('economy', 'balanced', 'smart', 'custom'):
                if version == 1 and preset == 'custom': continue
                config = copy.deepcopy(legacy)
                config.update(version=version, preset=preset)
                if preset == 'custom': config['custom'] = SIX_SETTINGS
                expected = SIX_SETTINGS if preset == 'custom' else {current_role(role): variants[preset] for role, variants in config['roles'].items()}
                expected['arc_architect'] = expected['arc_planner']
                self.assertEqual(self.module.validate_config(config, self.config), {'version': 5, 'roles': expected})

    def test_model_standard_six_roles(self) -> None:
        try:
            settings = self.load(SIX_SETTINGS)
        except self.module.ValidationError as exc:
            self.fail(f"standard six-role settings must be accepted: {exc}")
        self.assertEqual(settings, SIX_SETTINGS)
        self.assertEqual(set(self.module.ROLE_FILES), set(SIX_SETTINGS))
        self.assertEqual(self.module.load_settings(REPO / "codex/skill/models.toml"), PACKAGE_DEFAULT_SETTINGS)

    def test_model_rejects_unknown_missing_or_invalid_version(self) -> None:
        for roles in ({**SIX_SETTINGS, "unknown": {"model": "x", "model_reasoning_effort": "low"}},
                      {role: fields for role, fields in SIX_SETTINGS.items() if role != "arc_implementer"}):
            with self.subTest(roles=roles), self.assertRaises(self.module.ValidationError):
                self.load(roles)
        for version in (3, 4, 5, 6, True, "1"):
            with self.subTest(version=version), self.assertRaises(self.module.ValidationError):
                self.load(SIX_SETTINGS, version)
        for content in (b'version = 4\nroles = "invalid"\n', b'version = 4\n[roles', b'roles = {}\n'):
            self.config.write_bytes(content)
            with self.subTest(content=content), self.assertRaises(self.module.ValidationError):
                self.module.load_settings(self.config)

    def test_unified_presets_and_legacy_rejection(self):
        source = tomllib.loads((REPO / 'tests/fixtures/models-codex-v1.toml').read_text())
        for preset in ('economy', 'balanced', 'smart'):
            source['preset'] = preset
            self.config.write_bytes(self.module.serialize_settings(source))
            expected = {current_role(role): variants[preset] for role, variants in source['roles'].items()}
            expected['arc_architect'] = expected['arc_planner']
            self.assertEqual(self.module.load_settings(self.config), expected)
        for version in (1, 6):
            self.config.write_bytes(settings_bytes(SIX_SETTINGS, version, legacy=True))
            with self.assertRaisesRegex(self.module.ValidationError, 'reinstall'):
                self.module.load_settings(self.config)
        source['roles']['arc_implementer']['economy']['model'] = 5
        with self.assertRaises(self.module.ValidationError):
            self.module.validate_config(source, self.config)

    def test_custom_roundtrip_and_validation(self):
        import copy
        source = tomllib.loads((REPO / 'tests/fixtures/models-codex-v1.toml').read_text())
        self.assertEqual(self.module.validate_config(source, self.config)['version'], 5)
        source['version'] = 2
        source['custom'] = {role: {'model': f'custom-{index}', 'model_reasoning_effort': 'low'}
                            for index, role in enumerate(SIX_SETTINGS)}
        before = copy.deepcopy(source)
        self.config.write_bytes(self.module.serialize_settings(source))
        self.assertEqual(self.module.load_settings(self.config), BALANCED_SETTINGS)
        expected = {current_role(role): variants['balanced'] for role, variants in source['roles'].items()}
        expected['arc_architect'] = expected['arc_planner']
        self.assertEqual(tomllib.loads(self.config.read_text())['roles'], expected)
        source['preset'] = 'custom'
        self.config.write_bytes(self.module.serialize_settings(source))
        content = self.config.read_bytes()
        self.assertEqual(self.module.load_settings(self.config), source['custom'])
        self.assertEqual(self.config.read_bytes(), content)
        self.assertEqual(before['custom'], source['custom'])
        for active in ('custom', 'balanced'):
            for mutation in ('missing', 'extra', 'field'):
                invalid = copy.deepcopy(source)
                invalid['preset'] = active
                if mutation == 'missing': invalid['custom'].pop('arc_tester')
                if mutation == 'extra': invalid['custom']['extra'] = {}
                if mutation == 'field': invalid['custom']['arc_tester']['model_reasoning_effort'] = ''
                with self.subTest(active=active, mutation=mutation), self.assertRaises(self.module.ValidationError):
                    self.module.validate_config(invalid, self.config)
        invalid = copy.deepcopy(source); invalid.pop('custom')
        with self.assertRaises(self.module.ValidationError): self.module.validate_config(invalid, self.config)
        legacy = copy.deepcopy(source); legacy['version'] = 1
        with self.assertRaises(self.module.ValidationError): self.module.validate_config(legacy, self.config)


    def test_model_v5_and_missing_architect(self):
        import copy
        import tomllib
        module, filename = self.module, self.config
        sources = REPO / 'codex/skill/models.toml'
        current = tomllib.loads(sources.read_text())
        self.assertEqual(current['version'], 5)
        self.assertEqual(module.validate_config(current, filename), current)
        self.assertEqual(current['roles']['arc_architect'], current['roles']['arc_planner'])
        missing = copy.deepcopy(current)
        missing['roles'].pop('arc_architect')
        with self.assertRaisesRegex(module.ValidationError, 'six ARC roles'):
            module.validate_config(missing, filename)
        for version in (3, 4):
            prior = {**missing, 'version': version}
            result = module.validate_config(prior, filename)
            self.assertEqual(result, current)
            self.assertNotIn('arc_architect', prior['roles'])
        prior = copy.deepcopy(current)
        prior['version'] = 4
        prior['roles']['arc_architect']['model_reasoning_effort'] = 'high'
        self.assertEqual(module.validate_config(prior, filename)['roles']['arc_architect'], prior['roles']['arc_architect'])

    def test_model_profile_sets_match_six_roles(self) -> None:
        filenames = {f"{role.replace('_', '-')}.toml" for role in SIX_SETTINGS}
        self.assertEqual(set(self.module.ROLE_FILES.values()), filenames)
        self.assertEqual(set(node_profile_files()), filenames)
        self.assertEqual({p.name for p in (REPO / "codex/agents").glob("*.md")},
                         {f"{role.replace('_', '-')}.md" for role in SIX_SETTINGS})
        self.assertFalse(list((REPO / "codex/agents").glob("*.toml")))

    def test_naming_v5_settings_and_serialization(self) -> None:
        try:
            loaded = self.load(SIX_SETTINGS)
        except self.module.ValidationError as exc:
            self.fail(f"unified version 1 settings must be accepted: {exc}")
        self.assertEqual(loaded, SIX_SETTINGS)
        serialized = self.module.serialize_settings(tomllib.loads(self.config.read_text()))
        self.assertEqual(tomllib.loads(serialized.decode())["version"], 5)
        self.config.write_bytes(serialized)
        self.assertEqual(self.module.load_settings(self.config), SIX_SETTINGS)

    def test_naming_rejects_old_versions_and_keys(self) -> None:
        legacy_prefix = "_".join(("yunho", "team"))
        legacy_roles = {legacy_prefix + role.removeprefix("arc"): fields
                        for role, fields in SIX_SETTINGS.items()}
        for version, roles in ((5, SIX_SETTINGS), (3, legacy_roles),
                               (True, SIX_SETTINGS), (4, legacy_roles)):
            with self.subTest(version=version):
                original = settings_bytes(roles, version)
                self.config.write_bytes(original)
                with self.assertRaises(self.module.ValidationError):
                    self.module.load_settings(self.config)
                self.assertEqual(self.config.read_bytes(), original)

    def test_model_rejects_old_role_ids_and_invalid_fields_without_writes(self) -> None:
        for old in ("arc_secretary", "arc_scout"):
            roles = {key: dict(value) for key, value in SIX_SETTINGS.items()}
            roles[old] = roles.pop("arc_scouter")
            original = settings_bytes(roles)
            self.config.write_bytes(original)
            with self.assertRaises(self.module.ValidationError):
                self.module.load_settings(self.config)
            self.assertEqual(self.config.read_bytes(), original)
        for value in ({"model": "x"}, {"model": "x", "model_reasoning_effort": "low", "extra": "x"},
                      {"model": "x\n", "model_reasoning_effort": "low"},
                      {"model": " x", "model_reasoning_effort": "low"},
                      {"model": "x", "model_reasoning_effort": True}):
            roles = {**SIX_SETTINGS, "arc_scouter": value}
            original = settings_bytes(roles)
            self.config.write_bytes(original)
            with self.assertRaises(self.module.ValidationError):
                self.module.load_settings(self.config)
            self.assertEqual(self.config.read_bytes(), original)
        for version in (3, 4, 5):
            with self.assertRaisesRegex(self.module.ValidationError, r"version [345] requires|update.*version 5"):
                self.load(SIX_SETTINGS, version)

    def test_naming_profile_identity_and_mapping(self) -> None:
        expected = {
            "arc_scouter": "arc-scouter.toml",
            "arc_architect": "arc-architect.toml",
            "arc_planner": "arc-planner.toml",
            "arc_implementer": "arc-implementer.toml",
            "arc_tester": "arc-tester.toml",
            "arc_reviewer": "arc-reviewer.toml",
        }
        self.assertEqual(self.module.ROLE_FILES, expected)
        self.assertEqual(set(node_profile_files()), set(expected.values()))
        self.assertEqual({p.name for p in (REPO / "codex/agents").glob("*.md")},
                         {Path(filename).with_suffix(".md").name for filename in expected.values()})
        self.assertFalse(list((REPO / "codex/agents").glob("*.toml")))
        for role in expected:
            suffix = role.removeprefix("arc_")
            profile = load_source(suffix)
            self.assertEqual(profile["name"], role)
            rendered = self.module.render_profile(source_toml_bytes(suffix),
                                                  role, SIX_SETTINGS[role], source_path(suffix))
            effective = tomllib.loads(rendered.decode())
            self.assertEqual({key: effective[key] for key in SIX_SETTINGS[role]}, SIX_SETTINGS[role])

    def test_naming_rejects_profile_name_mismatch(self) -> None:
        with self.assertRaises(self.module.ValidationError):
            self.module.validate_template(b'name = "unrelated"\n', "arc_implementer", self.config)

class ApplyModelsTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(dir=TMP_ROOT)
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        self.config = self.base / "models.toml"
        self.agents = self.base / "agents"
        self.agents.mkdir()
        self.module = load_model_module()

    def fixture(self, matching=False) -> None:
        roles = dict(SIX_SETTINGS)
        self.config.write_bytes(settings_bytes(roles))
        for role, settings in SIX_SETTINGS.items():
            filename = role.replace("_", "-") + ".toml"
            fields = settings if matching else {"model": "old-model", "model_reasoning_effort": "low"}
            content = (f'name = "{role}"\n' + "".join(
                f'{key} = {json.dumps(value)}\n' for key, value in fields.items())).encode()
            (self.agents / filename).write_bytes(content)

    def cli(self, *flags):
        return subprocess.run(
            [sys.executable, "-B", str(REPO / "codex/skill/scripts/apply-models.py"),
             "--config", str(self.config), "--agents-dir", str(self.agents), *flags],
            capture_output=True, text=True, check=False,
        )

    def test_apply_models_check_standard(self) -> None:
        self.fixture(matching=True)
        before = tree_state(self.base)
        result = self.cli("--check")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("six", result.stdout)
        self.assertNotIn("seven", result.stdout)
        self.assertEqual(tree_state(self.base), before)
        self.fixture()
        before = tree_state(self.base)
        result = self.cli("--check")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(tree_state(self.base), before)
        self.config.write_bytes(b'version = 2\nroles = {}\n')
        before = tree_state(self.base)
        self.assertEqual(self.cli("--check").returncode, 2)
        self.assertEqual(tree_state(self.base), before)

    def test_apply_models_dry_run_preserves_config_profiles(self) -> None:
        self.fixture()
        before = tree_state(self.base)
        result = self.cli("--dry-run")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(tree_state(self.base), before)
        self.assertIn("six", result.stdout)
        self.assertNotIn("seven", result.stdout)

    def test_apply_models_applies_six_profiles_without_mutating_config(self) -> None:
        self.fixture()
        config_before = self.config.read_bytes()
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        for role, settings in SIX_SETTINGS.items():
            profile = tomllib.loads((self.agents / (role.replace("_", "-") + ".toml")).read_text())
            self.assertEqual({key: profile[key] for key in settings}, settings)
        self.assertEqual(self.config.read_bytes(), config_before)
        self.assertIn("six", result.stdout)
        self.assertNotIn("seven", result.stdout)
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("six", result.stdout)

    def test_naming_apply_models_v5_contract(self) -> None:
        self.fixture(matching=True)
        before = tree_state(self.base)
        self.assertEqual(self.cli("--check").returncode, 0)
        self.assertEqual(tree_state(self.base), before)
        self.fixture()
        before = tree_state(self.base)
        self.assertEqual(self.cli("--check").returncode, 1)
        self.assertEqual(self.cli("--dry-run").returncode, 0)
        self.assertEqual(tree_state(self.base), before)
        config_before = self.config.read_bytes()
        self.assertEqual(self.cli().returncode, 0)
        self.assertEqual(self.cli("--check").returncode, 0)
        self.assertEqual(self.config.read_bytes(), config_before)
        for version in (3, 4, 5):
            self.config.write_bytes(settings_bytes(SIX_SETTINGS, version))
            before = tree_state(self.base)
            self.assertEqual(self.cli().returncode, 2)
            self.assertEqual(tree_state(self.base), before)

    def test_all_presets_apply_check_dry_run_and_invalid_input_without_writes(self):
        source = (REPO / 'tests/fixtures/models-codex-v1.toml').read_text()
        config = tomllib.loads(source)
        for preset in ('economy', 'balanced', 'smart'):
            self.fixture()
            self.config.write_text(source.replace('preset = "balanced"', f'preset = "{preset}"'))
            before = tree_state(self.base)
            self.assertEqual(self.cli('--dry-run').returncode, 0)
            self.assertEqual(tree_state(self.base), before)
            result = self.cli()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(self.cli('--check').returncode, 0)
            for role, variants in config['roles'].items():
                profile = tomllib.loads((self.agents / (current_role(role).replace('_', '-') + '.toml')).read_text())
                self.assertEqual({key: profile[key] for key in variants[preset]}, variants[preset])
        for text in (settings_bytes(SIX_SETTINGS, legacy=True).decode(), settings_bytes(SIX_SETTINGS, 6, legacy=True).decode(),
                     source.replace('model = "gpt-6-luna"', 'model = 3', 1)):
            self.config.write_text(text)
            before = tree_state(self.base)
            for flags in ((), ('--check',), ('--dry-run',)):
                self.assertEqual(self.cli(*flags).returncode, 2)
                self.assertEqual(tree_state(self.base), before)

    def test_naming_apply_models_failure_restores_profiles(self) -> None:
        self.fixture()
        for index, path in enumerate(sorted(self.agents.iterdir())):
            path.chmod(0o600 if index % 2 else 0o640)
        before = tree_state(self.base)
        import importlib.util
        spec = importlib.util.spec_from_file_location("apply_models_test", REPO / "codex/skill/scripts/apply-models.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        replacements = 0
        real_replace = os.replace

        def fail_second(source, target):
            nonlocal replacements
            replacements += 1
            if replacements == 2:
                raise OSError("injected second replacement failure")
            return real_replace(source, target)

        import contextlib
        import io
        error = io.StringIO()
        with patch.object(module.os, "replace", fail_second), contextlib.redirect_stderr(error):
            result = module.main(["--config", str(self.config), "--agents-dir", str(self.agents)])
        self.assertEqual(result, 2)
        self.assertIn("injected second replacement failure", error.getvalue())
        self.assertGreaterEqual(replacements, 3)
        self.assertEqual(tree_state(self.base), before)

def load_model_module():
    import importlib.util
    spec = importlib.util.spec_from_file_location("_arc_retained_model_config", REPO / "codex/skill/scripts/model_config.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module

def node_profile_files():
    result = subprocess.run(["node", "--input-type=module", "-e", "import {resolveTarget} from './lib/installer/targets.mjs';console.log(JSON.stringify(resolveTarget('codex',{userHome:'/home/u',env:{}}).profileNames));"], cwd=REPO, capture_output=True, text=True, check=True)
    return json.loads(result.stdout)

class StrictRoleTests(unittest.TestCase):
    def test_unsupported_model_key_is_rejected(self):
        import copy
        module = load_model_module()
        config = tomllib.loads((REPO / 'tests/fixtures/models-codex-v1.toml').read_text())
        config['roles']['arc_unknown'] = config['roles'].pop('arc_implementer')
        before = copy.deepcopy(config)
        with self.assertRaises(module.ValidationError):
            module.validate_config(config, Path('models.toml'))
        self.assertEqual(config, before)


class QASchemaEvidenceTests(unittest.TestCase):
    def test_qa_e2_codex_v1_v2_v3_load_serialize_and_apply_matrix(self):
        from tests.qa_model_cases import exercise_python_model_matrix
        exercise_python_model_matrix(self, load_model_module(), 'codex')
