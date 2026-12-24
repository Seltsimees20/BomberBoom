#!/usr/bin/env bash
# Publishes the dist folder to Cloudflare Pages, and the relay in relay/worker.js next to it.
# .github/workflows/deploy.yml runs this. "publish.sh check" only looks whether the two secrets
# are there.
set -euo pipefail

# A space or line break copied along with a secret would make it invalid.
CLOUDFLARE_API_TOKEN=$(tr -d '[:space:]' <<<"${CLOUDFLARE_API_TOKEN:-}")
CLOUDFLARE_ACCOUNT_ID=$(tr -d '[:space:]' <<<"${CLOUDFLARE_ACCOUNT_ID:-}")
export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

missing=""
[ -n "$CLOUDFLARE_API_TOKEN" ] || missing+=" CLOUDFLARE_API_TOKEN"
[ -n "$CLOUDFLARE_ACCOUNT_ID" ] || missing+=" CLOUDFLARE_ACCOUNT_ID"
if [ -n "$missing" ]; then
  echo "::error title=Secret missing::Add$missing under Settings > Secrets and variables > Actions, then run this again. README.md shows how."
  exit 1
fi
if [ "${1:-}" = check ]; then exit 0; fi

wrangler() { npx --yes wrangler@4.177.0 "$@"; }

# Prints the address of the project, or nothing if there is no such project yet.
address() {
  local list
  list=$(wrangler pages project list --json) || { echo "$list" >&2; return 1; }
  node -e '
    const project = JSON.parse(process.argv[1]).find((p) => p["Project Name"] === process.env.PROJECT);
    if (project) console.log(project["Project Domains"].split(", ")[0]);' "$list"
}

# The first time, create the project.
found=$(address)
[ -n "$found" ] || wrangler pages project create "$PROJECT" --production-branch=main

# The relay needs a token that may also edit Workers. Without that permission the game still goes
# online, only without the relay.
relay="$PROJECT-relay"
rm -f wrangler.jsonc
if wrangler deploy --config relay/wrangler.jsonc --name "$relay" 2>&1 | tee relay.log; then
  # Tells Cloudflare Pages to let the game use it, see functions/relay.js.
  cat >wrangler.jsonc <<EOF
{
  "name": "$PROJECT",
  "pages_build_output_dir": "dist",
  "compatibility_date": "2026-06-01",
  "durable_objects": {
    "bindings": [
      { "name": "ROOMS", "class_name": "Room", "script_name": "$relay" },
      { "name": "BOARDS", "class_name": "Board", "script_name": "$relay" }
    ]
  }
}
EOF
  status="The relay is on: friends on networks that block direct connections can play too."
else
  status="**The relay is off.** Everything else works. To switch it on, follow \"Switch on the relay\" in README.md."
  reason="The API token may not edit Workers yet."
  if grep -q 'workers.dev subdomain\|10063' relay.log; then
    reason="Open Workers & Pages in the Cloudflare dashboard once, then click Re-run all jobs."
  fi
  echo "::warning title=The game is online, but without the relay::$reason README.md shows what to do under \"Switch on the relay\"."
fi
rm -f relay.log

wrangler pages deploy dist --project-name="$PROJECT" --branch=main

# Put the address on the summary page of this run.
printf '### The game is online: https://%s\n\n%s\n' "$(address)" "$status" >>"${GITHUB_STEP_SUMMARY:-/dev/stdout}"
