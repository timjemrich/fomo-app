#!/bin/bash
# Double-click to open the FOMO iPhone project in Xcode.
cd "$(dirname "$0")" || exit 1
if ! [ -d "/Applications/Xcode.app" ] && ! xcode-select -p >/dev/null 2>&1; then
  echo "Xcode is not installed on this Mac. Install it from the App Store, then double-click this file again."; exit 1
fi
echo "Opening the FOMO iPhone project in Xcode..."
open "ios/App/App.xcodeproj"
echo "Done. You can close this window."
