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
# If the GitHub code is on the clipboard, save it to the Mac keychain so no typing is needed.
CODE="$(pbpaste 2>/dev/null | tr -d '[:space:]')"
case "$CODE" in
  ghp_*|github_pat_*)
    printf 'protocol=https\nhost=github.com\nusername=timjemrich\npassword=%s\n\n' "$CODE" | git credential approve
    echo "Found the GitHub code on the clipboard and saved it on this Mac."
    ;;
  *)
    echo "(No GitHub code on the clipboard. Using the sign-in saved on this Mac, if there is one.)"
    ;;
esac
CODE=""
export GIT_TERMINAL_PROMPT=0
git add -A
git commit -q -m "Update FOMO app ($(date '+%b %d, %H:%M'))" || echo "No new changes since last time."
git pull -q --rebase origin main --allow-unrelated-histories 2>/dev/null
if git push -u origin main; then
  echo
  echo "DONE. The code is on GitHub. You can close this window."
else
  echo
  echo "IT DID NOT GO THROUGH. On the GitHub page, click the copy icon next to the ghp_ code, then double-click this file again. If it still fails, send Claude a screenshot of this window."
fi
