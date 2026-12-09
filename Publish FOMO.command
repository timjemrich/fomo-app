#!/bin/bash
# Double-click this file to send the latest FOMO app code to GitHub (timjemrich/fomo-app).
# It uses the GitHub sign-in already saved on this Mac. Nothing else on the Mac is touched.
cd "$(dirname "$0")" || exit 1
echo "Sending the FOMO app to GitHub..."
if [ ! -d .git ]; then
  git init -q -b main || exit 1
  git remote add origin https://timjemrich@github.com/timjemrich/fomo-app.git
fi
git config credential.helper osxkeychain
echo "When it asks for Password, paste the GitHub code and press Enter (nothing shows as you paste)."
git add -A
git commit -q -m "Update FOMO app ($(date '+%b %d, %H:%M'))" || echo "No new changes since last time."
git pull -q --rebase origin main --allow-unrelated-histories 2>/dev/null
if git push -u origin main; then
  echo
  echo "DONE. The code is on GitHub. You can close this window."
else
  echo
  echo "IT DID NOT GO THROUGH. Take a screenshot of this window and send it to Claude."
fi
