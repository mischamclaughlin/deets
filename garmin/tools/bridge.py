"""JSON-in/JSON-out boundary for native-pixel rendering and Garmin compilation."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
from typing import NamedTuple
import xml.etree.ElementTree as ET

import designer_model as model
from designer_charts import chart_ops, device_colour, ring_tick_radius, ring_tick_inner_radius, ring_font, ring_asset_key
from designer_export import prepare_scene_project, scene_application_id
from designer_document import write_editable_document
from designer_typography import UploadedFontUnavailable
import designer_metrics

ROOT = Path(__file__).resolve().parent.parent
ET.register_namespace("iq", "http://www.garmin.com/xml/connectiq")


def mapping(scene):
    digest = hashlib.sha256(b"deets-native-pixels-v1")
    digest.update(json.dumps(scene, sort_keys=True).encode())
    for filename in (
        "designer_model.py", "designer_export.py", "designer_export_icons.py",
        "designer_charts.py", "designer_typography.py", "designer_seconds.py",
        "designer_actions.py", "designer_colours.py", "designer_fonts.py",
        "designer_activity.py", "designer_weather.py", "designer_health_weather.py",
        "designer_metrics.py", "designer_fill.py",
    ):
        digest.update((ROOT / "tools" / filename).read_bytes())
    digest.update(designer_metrics.METRICS_PATH.read_bytes())
    from designer_typography import FONT_CATALOGUE
    digest.update(FONT_CATALOGUE.read_bytes())
    from designer_activity import icon_asset_paths
    for path in icon_asset_paths():
        digest.update(path.name.encode())
        digest.update(path.read_bytes())
    pack = model.scene_font_pack(scene)
    for font in sorted({e["font"] for e in scene["elements"] if model.SOURCES[e["source"]]["kind"] == "text"}):
        digest.update(pack["images"][font])
        digest.update(json.dumps(pack["fonts"][font], sort_keys=True).encode())
    return digest.hexdigest()


def layout(payload):
    scene = model.validate_scene(payload.get("scene"))
    night = payload.get("night", False)
    if type(night) is not bool:
        raise ValueError("Night mode must be a boolean.")
    identify = payload.get("identify", False)
    if type(identify) is not bool or (identify and (night or "preview" in payload)):
        raise ValueError("Identify a design using its standard day mapping.")
    scenario = payload.get("preview")
    values = None
    if "preview" in payload:
        from designer_preview import scenario_values
        values = scenario_values(scenario, model.CATALOG)
    operations, areas = [], []
    fonts = set()
    for element in scene["elements"]:
        if element["visible"] == ("day" if night else "night"):
            continue
        info = model.SOURCES[element["source"]]
        areas.append({"id": element["id"], "source": element["source"], "label": info["label"],
                      **{key: element[key] for key in ("x", "y", "width", "height")}})
        if info["kind"] == "text":
            operations.extend(model.render_text_ops({**scene, "elements": [element]}, values=values, night=night))
            fonts.add(element["font"])
        else:
            geometry = dict(ring_radius=ring_tick_radius(scene, element), ring_inner_radius=ring_tick_inner_radius(scene, element))
            if values is not None:
                from designer_preview import scenario_chart_ops
                chart = scenario_chart_ops(element, values, scenario["weather"], night, **geometry)
            else:
                chart = chart_ops(element, night=night, **geometry)
            operations.extend({**operation, "elementId": element["id"]} for operation in chart)
    pack = model.scene_font_pack(scene)
    images = dict(pack["images"])
    for element in scene["elements"]:
        if element["source"] == "secondsRing" and element["visible"] != ("day" if night else "night"):
            signature = (element["width"], ring_tick_radius(scene, element), ring_tick_inner_radius(scene, element))
            key = ring_asset_key(*signature)
            _, images[key] = ring_font(*signature)
            fonts.add(key)
    token = mapping(scene)
    if scenario is not None:
        # Preview tokens can never satisfy the live export mapping guard.
        token = "preview:" + hashlib.sha256((token + json.dumps(scenario, sort_keys=True)).encode()).hexdigest()
    return {"scene": scene, "size": model.DEVICES[scene["device"]], "mapping": token,
            **({"applicationId": scene_application_id(scene)} if identify else {}),
            "background": device_colour(scene.get("nightBackground", 0) if night else scene["background"]), "areas": areas,
            "ops": [{**operation, "colour": device_colour(operation["colour"])} for operation in operations],
            "assets": {font: "data:image/png;base64," + base64.b64encode(images[font]).decode() for font in sorted(fonts)}}


class CompilerConfig(NamedTuple):
    compiler: Path | None
    key: Path
    java: Path

    def missing(self):
        issues = {}
        if not self.compiler or not self.compiler.is_file() or not os.access(self.compiler, os.X_OK):
            issues["compiler"] = "Install the Garmin Connect IQ SDK or set SDK_ROOT to an SDK with an executable bin/monkeyc."
        java_executable = self.java / "bin/java"
        if not java_executable.is_file() or not os.access(java_executable, os.X_OK):
            issues["java"] = "Install Java 17 or set JAVA_HOME to a Java installation with an executable bin/java."
        if not self.key.is_file():
            issues["signingKey"] = "Generate a Garmin developer signing key or set DEVELOPER_KEY to the existing key file."
        return issues


class CompilerError(RuntimeError):
    """An export diagnostic written for the API, without subprocess details."""


def compiler_config():
    sdk_parent = Path.home() / "Library/Application Support/Garmin/ConnectIQ/Sdks"
    def version(directory):
        match = re.match(r"connectiq-sdk-mac-(\d+)\.(\d+)\.(\d+)", directory.name)
        return (*map(int, match.groups()), directory.name) if match else (-1, -1, -1, directory.name)
    candidates = sorted(sdk_parent.glob("connectiq-sdk-mac-*"), key=version, reverse=True)
    sdk = Path(os.environ["SDK_ROOT"]).expanduser() if os.environ.get("SDK_ROOT") else (candidates[0] if candidates else None)
    key = Path(os.environ.get("DEVELOPER_KEY", str(Path.home() / "Library/Application Support/Garmin/ConnectIQ/developer_key.der"))).expanduser()
    java = Path(os.environ.get("JAVA_HOME", "/opt/homebrew/opt/openjdk@17")).expanduser()
    compiler = sdk / "bin/monkeyc" if sdk else None
    return CompilerConfig(compiler, key, java)


def compile_scene(payload, *, wireless=False):
    scene = model.validate_scene(payload.get("scene"))
    if payload.get("mapping") != mapping(scene):
        raise ValueError("The scene or font resources changed; render the canvas again before exporting.")
    proof = payload.get("proof", False)
    night = payload.get("night", False)
    if type(proof) is not bool or type(night) is not bool:
        raise ValueError("Proof and night mode must be booleans.")
    config = compiler_config()
    missing = config.missing()
    if missing:
        raise CompilerError(f"Garmin export needs local setup. {' '.join(missing.values())} "
                            "If you change environment variables, restart Deets, then try Export Garmin again.")
    compiler, key, java = config
    with tempfile.TemporaryDirectory(prefix="deets-garmin-") as temporary:
        project = Path(temporary)
        for name in ("manifest.xml", "monkey.jungle"):
            shutil.copy2(ROOT / name, project / name)
        for name in ("source", "resources"):
            shutil.copytree(ROOT / name, project / name)
        prepare_scene_project(project, scene, proof=proof, preview_night=night if proof else None)
        write_editable_document(project, scene, payload.get("grid"),
                                **({"layout": payload["layout"]} if "layout" in payload else {}))
        output = project / "Deets.prg"
        command = [str(compiler), "-f", "monkey.jungle", "-d", scene["device"],
                   "-o", str(output), "-y", str(key), "-w"]
        if wireless:
            # Omit debug data over Bluetooth while retaining the standard optimisation level.
            command.extend(["-r", "-O", "1"])
        # The local compiler has no UI. AWT can otherwise abort when launched
        # from a macOS process without a registered graphical session.
        java_options = os.environ.get("JAVA_TOOL_OPTIONS", "")
        compiler_env = dict(os.environ, JAVA_HOME=str(java),
                            JAVA_TOOL_OPTIONS=f"{java_options} -Djava.awt.headless=true".strip())
        try:
            result = subprocess.run(command, cwd=project, env=compiler_env,
                                    capture_output=True, timeout=120)
        except subprocess.TimeoutExpired:
            raise CompilerError("The Garmin compiler timed out. Close any other Garmin builds and retry Export Garmin.") from None
        except OSError:
            raise CompilerError("The Garmin compiler could not start. Check that the Connect IQ SDK can run on this Mac, then retry Export Garmin.") from None
        if result.returncode:
            raise CompilerError("The Garmin compiler exited with an error. Check that the selected watch is installed in the Connect IQ SDK, Java 17 runs, and the signing key is valid. Then retry Export Garmin.")
        if b"WARNING:" in result.stdout.upper() or b"WARNING:" in result.stderr.upper():
            raise CompilerError("The Garmin compiler reported warnings and the export was stopped. Check for updates to the Connect IQ SDK and the selected watch package, then retry Export Garmin.")
        if not output.is_file() or output.stat().st_size == 0:
            raise CompilerError("The Garmin compiler produced no programme. Check the Connect IQ SDK installation and retry Export Garmin.")
        exported = {"application": base64.b64encode(output.read_bytes()).decode(),
                    "device": scene["device"], "mapping": payload["mapping"]}
        if wireless:
            application = ET.parse(project / "manifest.xml").find("{http://www.garmin.com/xml/connectiq}application")
            if application is not None:
                exported["applicationId"] = application.get("id")
        return exported


def dispatch(request):
    if not isinstance(request, dict) or set(request) != {"operation", "payload"} or not isinstance(request["payload"], dict):
        raise ValueError("A supported bridge request is required.")
    operation, payload = request["operation"], request["payload"]
    if operation == "layout":
        return layout(payload)
    if operation == "refresh-fonts":
        from designer_typography import refresh_fonts
        if set(payload) != {"scene"}:
            raise ValueError("Choose a scene to refresh its fonts.")
        return layout({"scene": refresh_fonts(payload["scene"])})
    if operation == "fit-box":
        from designer_typography import fit_text_box
        if set(payload) != {"scene", "elementId"}:
            raise ValueError("Choose a scene and text element to fit its box.")
        return layout({"scene": fit_text_box(payload["scene"], payload["elementId"])})
    if operation == "typography":
        from designer_typography import apply, apply_selection
        if set(payload) == {"scene", "elementIds", "typography"}:
            return layout({"scene": apply_selection(payload["scene"], payload["elementIds"], payload["typography"])})
        if set(payload) != {"scene", "elementId", "typography"}:
            raise ValueError("Choose a scene, element and typography settings.")
        return layout({"scene": apply(payload["scene"], payload["elementId"], payload["typography"])})
    if operation == "watch-font":
        from designer_typography import set_watch_font
        if set(payload) != {"scene", "family"}:
            raise ValueError("Choose a scene and watch font.")
        return layout({"scene": set_watch_font(payload["scene"], payload["family"])})
    if operation == "inherit-font":
        from designer_typography import set_inheritance
        if set(payload) != {"scene", "elementId", "inherit"}:
            raise ValueError("Choose a scene, element and font inheritance.")
        return layout({"scene": set_inheritance(payload["scene"], payload["elementId"], payload["inherit"])})
    if operation in {"copy-element", "delete-element", "apply-text-defaults"}:
        from designer_actions import copy_element, delete_element, apply_text_defaults
        if set(payload) != {"scene", "elementId"}:
            raise ValueError("Choose a scene and element.")
        action = {"copy-element": copy_element, "delete-element": delete_element,
                  "apply-text-defaults": apply_text_defaults}[operation]
        return layout({"scene": action(payload["scene"], payload["elementId"])})
    if operation == "colour-presets":
        from designer_actions import set_colour_presets
        if set(payload) != {"scene", "presets"}:
            raise ValueError("Choose a scene and named colour presets.")
        return layout({"scene": set_colour_presets(payload["scene"], payload["presets"])})
    if operation == "element-colour":
        from designer_actions import set_element_colour
        if set(payload) != {"scene", "elementId", "channel", "colour"}:
            raise ValueError("Choose a scene, element, colour channel and RGB colour.")
        return layout({"scene": set_element_colour(payload["scene"], payload["elementId"], payload["channel"], payload["colour"])})
    if operation == "element-colour-preset":
        from designer_actions import set_elements_colour_preset
        required = {"scene", "channel", "presetId"}
        if set(payload) == required | {"elementId"}:
            element_ids = [payload["elementId"]]
        elif set(payload) == required | {"elementIds"}:
            element_ids = payload["elementIds"]
        else:
            raise ValueError("Choose a scene, elements, colour channel and named colour preset.")
        return layout({"scene": set_elements_colour_preset(payload["scene"], element_ids, payload["channel"], payload["presetId"])})
    if operation == "text-presets":
        from designer_actions import set_text_presets
        if set(payload) != {"scene", "presets", "defaultPresetId"}:
            raise ValueError("Choose a scene, named text presets and a default preset.")
        return layout({"scene": set_text_presets(payload["scene"], payload["presets"], payload["defaultPresetId"])})
    if operation == "apply-text-preset":
        from designer_actions import apply_text_preset
        if set(payload) != {"scene", "elementId", "presetId"}:
            raise ValueError("Choose a scene, text element and named preset.")
        return layout({"scene": apply_text_preset(payload["scene"], payload["elementId"], payload["presetId"])})
    if operation == "text-defaults":
        from designer_actions import set_text_defaults
        if set(payload) != {"scene", "defaults"}:
            raise ValueError("Choose a scene and text defaults.")
        return layout({"scene": set_text_defaults(payload["scene"], payload["defaults"])})
    if operation == "activity-graph":
        from designer_activity import set_activity_graph
        if set(payload) != {"scene", "elementId", "enabled"}:
            raise ValueError("Choose an activity element and whether its weekly graph is enabled.")
        return layout({"scene": set_activity_graph(payload["scene"], payload["elementId"], payload["enabled"])})
    if operation == "device":
        from designer_device import convert_device
        if set(payload) != {"scene", "device"}:
            raise ValueError("Choose a scene and target watch.")
        return layout({"scene": convert_device(payload["scene"], payload["device"])})
    if operation == "add":
        from designer_typography import (add_time, add_divider, add_date, add_data_text,
                                         set_clock_source, set_date_source, CLOCK_SOURCES, DATE_SOURCES)
        from designer_activity import ACTIVITY_SOURCES, ACTIVITY_GROUPS, add_activity
        if set(payload) not in ({"scene", "source"}, {"scene", "source", "options"}) or not isinstance(payload["source"], str) or payload["source"] not in CLOCK_SOURCES | DATE_SOURCES | {"battery", "alarms", "label"} | ACTIVITY_SOURCES:
            raise ValueError("Choose a scene and a supported element to add.")
        source = payload["source"]
        if "options" in payload:
            if source not in ACTIVITY_GROUPS:
                raise ValueError("Icon and graph options belong to an activity data value.")
            return layout({"scene": add_activity(payload["scene"], source, payload["options"])})
        if source in ACTIVITY_SOURCES:
            edited = add_activity(payload["scene"], source)
        elif source in {"battery", "alarms", "label"}:
            edited = add_data_text(payload["scene"], source)
        elif source == "divider":
            edited = add_divider(payload["scene"])
        elif source in DATE_SOURCES:
            edited = add_date(payload["scene"])
            if source != "numericDate":
                edited = set_date_source(edited, edited["elements"][-1]["id"], source)
        else:
            edited = add_time(payload["scene"])
            if source != "time":
                edited = set_clock_source(edited, edited["elements"][-1]["id"], source)
        return layout({"scene": edited})
    if operation == "label-text":
        from designer_typography import set_label_text
        if set(payload) != {"scene", "elementId", "text"}:
            raise ValueError("Choose a scene, custom text element and text.")
        return layout({"scene": set_label_text(payload["scene"], payload["elementId"], payload["text"])})
    if operation == "divider":
        from designer_typography import set_divider_symbol
        if set(payload) != {"scene", "elementId", "symbol"}:
            raise ValueError("Choose a scene, divider element and symbol.")
        return layout({"scene": set_divider_symbol(payload["scene"], payload["elementId"], payload["symbol"])})
    if operation == "seconds-size":
        from designer_typography import set_seconds_size
        if set(payload) != {"scene", "elementId", "size"}:
            raise ValueError("Choose a scene, element and seconds size.")
        return layout({"scene": set_seconds_size(payload["scene"], payload["elementId"], payload["size"])})
    if operation == "date":
        from designer_typography import set_date_source
        if set(payload) != {"scene", "elementId", "source"}:
            raise ValueError("Choose a scene, element and date display.")
        return layout({"scene": set_date_source(payload["scene"], payload["elementId"], payload["source"])})
    if operation == "clock":
        from designer_typography import set_clock_source
        if set(payload) != {"scene", "elementId", "source"}:
            raise ValueError("Choose a scene, element and clock display.")
        return layout({"scene": set_clock_source(payload["scene"], payload["elementId"], payload["source"])})
    if operation in {"export", "wireless-export"}:
        return compile_scene(payload, wireless=operation == "wireless-export")
    if operation == "health":
        missing = compiler_config().missing()
        return {"compilerAvailable": not missing, "missingPrerequisites": list(missing)}
    raise ValueError("Unknown Garmin bridge operation.")


def _terminate(_signal, _frame):
    # Unwind the temporary project and let subprocess.run reap its compiler.
    raise SystemExit(1)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, _terminate)
    try:
        data = sys.stdin.buffer.read(65537)
        if len(data) > 65536:
            raise ValueError("The scene exceeds the request limit.")
        print(json.dumps({"ok": True, "result": dispatch(json.loads(data))}))
    except UploadedFontUnavailable as error:
        print(json.dumps({"ok": False, "error": str(error), "missingFont": error.family}))
    except (ValueError, CompilerError) as error:
        print(json.dumps({"ok": False, "error": str(error)}))
    except (OSError, RuntimeError, subprocess.SubprocessError):
        print(json.dumps({"ok": False, "error": "The local Garmin toolchain could not complete the request."}))
