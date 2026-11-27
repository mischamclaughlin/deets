"""Run non-visual storage and activation checks against the production receiver.

Start Connect IQ Simulator before running this script. All test projects and
credentials are temporary. No Garmin device, relay or browser is contacted.
"""
import argparse
import os
from pathlib import Path
import re
import subprocess
import tempfile

from audit_font_rendering import scenes
from bridge import compiler_config
from designer_export import _mc
from designer_typography import apply
from designer_model import DEVICES, font_pack, validate_scene
from designer_wireless import SUPPORTED, build_chunks, prepare_watch

TEST_SOURCE = r'''
using Toybox.Application.Storage;
using Toybox.Graphics;
using Toybox.System;
using Toybox.Test;

(:test)
function wirelessRecovery(logger) {
    Storage.deleteValue(WirelessStorage.ACTIVE);
    Storage.deleteValue(WirelessStorage.STAGED);
    Storage.deleteValue(WirelessStorage.REJECTED);
    var reference = Graphics.createBufferedBitmap({
        :width => WirelessSchema.SIZE, :height => WirelessSchema.SIZE
    });
    var bitmap = reference.get();
    var dc = bitmap.getDc();
    var initial = @INITIAL@;
    var replacement = @REPLACEMENT@;
    logger.debug("initialising receiver");
    var view = new DesignerView();
    view.onUpdate(dc);
    Test.assertEqual(0, WirelessStorage.revision(WirelessStorage.ACTIVE));

    // A staged partial download may be left behind by a timed-out service.
    Storage.setValue(WirelessStorage.STAGED, [WirelessConfig.TOKEN, 1, initial.size(), [initial[0]]]);
    view.fetchStaged();
    view.onUpdate(dc);
    Test.assertEqual(0, WirelessStorage.revision(WirelessStorage.ACTIVE));

    logger.debug("applying first complete revision");
    Storage.setValue(WirelessStorage.STAGED, [WirelessConfig.TOKEN, 2, initial.size(), initial]);
    view.fetchStaged();
    view.onUpdate(dc);
    Test.assertEqual(2, WirelessStorage.revision(WirelessStorage.ACTIVE));
    Test.assertEqual(2, view.verifiedRevision());

    // The same stage is safe after a restart, and a corrupt update leaves the
    // preceding revision available through the real Application.Storage API.
    view = new DesignerView();
    view.onUpdate(dc);
    Test.assertEqual(2, WirelessStorage.revision(WirelessStorage.ACTIVE));
    Test.assertEqual(2, view.verifiedRevision());
    Storage.setValue(WirelessStorage.STAGED, [WirelessConfig.TOKEN, 3, 1, ["QUJDRA=="]]);
    view.fetchStaged();
    view.onUpdate(dc);
    Test.assertEqual(2, WirelessStorage.revision(WirelessStorage.ACTIVE));
    Test.assertEqual(2, view.verifiedRevision());
    Test.assertEqual(3, WirelessStorage.revision(WirelessStorage.REJECTED));

    logger.debug("applying replacement revision");
    Storage.setValue(WirelessStorage.STAGED, [WirelessConfig.TOKEN, 4, replacement.size(), replacement]);
    view.fetchStaged();
    view.onUpdate(dc);
    Test.assertEqual(4, WirelessStorage.revision(WirelessStorage.ACTIVE));
    Test.assertEqual(4, view.verifiedRevision());
    view.onEnterSleep();
    view.onUpdate(dc);
    logger.debug("receiver memory after low-power draw = " + System.getSystemStats().usedMemory);
    Storage.deleteValue(WirelessStorage.STAGED);
    return true;
}

(:test)
function wirelessRelaunch(logger) {
    Test.assertEqual(4, WirelessStorage.revision(WirelessStorage.ACTIVE));
    Test.assert(WirelessStorage.read(WirelessStorage.STAGED) == null);
    var reference = Graphics.createBufferedBitmap({
        :width => WirelessSchema.SIZE, :height => WirelessSchema.SIZE
    });
    var bitmap = reference.get();
    var dc = bitmap.getDc();
    var view = new DesignerView();
    view.onUpdate(dc);
    Test.assertEqual(4, WirelessStorage.revision(WirelessStorage.ACTIVE));
    Test.assertEqual(4, view.verifiedRevision());
    logger.debug("Applied design reloaded from persistent storage");
    Storage.deleteValue(WirelessStorage.ACTIVE);
    Storage.deleteValue(WirelessStorage.REJECTED);
    return true;
}
'''


def run(device):
    config = compiler_config()
    if config.missing():
        raise RuntimeError("The local Garmin compiler is unavailable.")
    compiler, key, java = config
    environment = dict(os.environ, JAVA_HOME=str(java), PATH=str(java / "bin") + os.pathsep + os.environ.get("PATH", ""))
    designs = scenes(device)
    size = DEVICES[device]
    initial = validate_scene({
        **designs["simple"],
        "elements": [{
            "id": "fill", "source": "areaFill", "font": "widget", "x": size // 2 - 44, "y": size // 2 - 23,
            "width": 88, "height": 46, "align": "left", "colour": 0x162238, "nightColour": 0,
            "visible": "both",
        }, {
            "id": "time", "source": "time", "font": "time", "x": size // 2 - 120,
            "y": size // 2 - 44, "width": 240, "height": font_pack(device)["fonts"]["time"]["height"],
            "align": "centre", "colour": 0xDCECCF, "nightColour": 0x8D99AE, "visible": "both",
        }, {
            "id": "icon", "source": "customIcon", "font": "widget", "x": size // 2 - 9, "y": size // 2 + 58,
            "width": 18, "height": 18, "align": "left", "colour": 0xDCECCF, "nightColour": 0x8D99AE,
            "visible": "both", "icon": {"name": "Test icon", "width": 8, "height": 8, "bits": "8142241818244281"},
        }],
    })
    mixed = designs["mixed"]
    for element in mixed["elements"]:
        mixed = apply(mixed, element["id"], {"family": "time", "size": 28,
                      "thickness": 0, "width": 100, "letterSpacing": 1})
    with tempfile.TemporaryDirectory(prefix="deets-receiver-test-") as directory:
        project = Path(directory)
        prepare_watch(project, device, "https://wireless.example.test", "s" * 43)
        view = project / "source/DesignerView.mc"
        source = view.read_text()
        end = source.rindex("}")
        view.write_text(source[:end] + "    function verifiedRevision() as Number { return _activeRevision; }\n" + source[end:])
        test = TEST_SOURCE.replace("@INITIAL@", _mc(build_chunks(initial)))
        test = test.replace("@REPLACEMENT@", _mc(build_chunks(mixed)))
        (project / "source/ReceiverTests.mc").write_text(test)
        manifest = project / "manifest.xml"
        manifest.write_text(manifest.read_text().replace("116cb992002245dcb9d9bfcf588d806e",
                                                         "ab86b61a00694ff58109f5fc89cd26b1"))
        result = subprocess.run([str(compiler), "-f", "monkey.jungle", "-d", device,
                                 "-o", "ReceiverTest.prg", "-y", str(key), "-w", "-t"],
                                cwd=project, env=environment, timeout=120, capture_output=True, text=True)
        diagnostics = (result.stdout + result.stderr).replace(str(key), "<signing-key-path>")
        if result.returncode or "WARNING:" in diagnostics.upper():
            raise RuntimeError(diagnostics)
        for test_name in ("wirelessRecovery", "wirelessRelaunch"):
            result = subprocess.run([str(compiler.parent / "monkeydo"), str(project / "ReceiverTest.prg"),
                                     device, "-t", test_name], env=environment,
                                    timeout=45, text=True, capture_output=True)
            output = result.stdout + result.stderr
            print(output, end="", flush=True)
            if not re.search(r"^PASSED \(passed=1, failed=0, errors=0\)$", output, re.MULTILINE):
                return False
        return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("device", choices=SUPPORTED)
    raise SystemExit(0 if run(parser.parse_args().device) else 1)
