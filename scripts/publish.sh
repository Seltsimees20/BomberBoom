#!/usr/bin/env bash
# Publishes the dist folder to Cloudflare Pages. .github/workflows/deploy.yml runs this.
# "publish.sh check" only looks whether the two secrets are there.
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

wrangler pages deploy dist --project-name="$PROJECT" --branch=main

# Put the address on the summary page of this run.
echo "### The game is online: https://$(address)" >>"${GITHUB_STEP_SUMMARY:-/dev/stdout}"
