#!/bin/sh
set -eu

source_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
build_dir="$1"
app="$build_dir/Deets Watch Sender.app"
stage=$(mktemp -d "$build_dir/build.XXXXXXXX")
trap 'rm -r "$stage"' EXIT
bundle="$stage/Deets Watch Sender.app"
mkdir -p "$bundle/Contents/MacOS"
cp "$source_dir/Info.plist" "$bundle/Contents/Info.plist"
xcrun swiftc -O -module-cache-path "$build_dir/module-cache" \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$source_dir/Info.plist" \
    "$source_dir/Gfdi.swift" "$source_dir/GarminLink.swift" "$source_dir/PrgUpload.swift" \
    "$source_dir/WatchFaceInventory.swift" "$source_dir/main.swift" \
    -o "$bundle/Contents/MacOS/DeetsWatchSender"
codesign --force --sign - "$bundle"
mkdir -p "$app/Contents/MacOS"
mv "$bundle/Contents/Info.plist" "$app/Contents/Info.plist"
mv "$bundle/Contents/MacOS/DeetsWatchSender" "$app/Contents/MacOS/DeetsWatchSender"
mv "$bundle/Contents/_CodeSignature" "$stage/signature"
mkdir -p "$app/Contents/_CodeSignature"
mv "$stage/signature/CodeResources" "$app/Contents/_CodeSignature/CodeResources"
