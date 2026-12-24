# BomberBoom

A Bomberman-style arena game for 1 to 8 players. Play online with friends by username, with up to 4 people on one keyboard, or both together. There are 10 weapons, 14 maps and bomb chain reactions.

Players connect straight to each other. You do not run a server, and nobody has to open ports.

## Put it online

You need a free [GitHub](https://github.com) account and a free [Cloudflare](https://dash.cloudflare.com/sign-up) account. Everything below happens in the browser, and you only do it once.

### 1. Get the Cloudflare API token

The token lets GitHub publish the game for you.

1. Open this link. It fills in the form for you:
   [Create the token](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22page%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=%2A&zoneId=all&name=bomberboom%20deploy)
2. Check that **Permissions** says **Account**, **Cloudflare Pages**, **Edit**.
3. Click **Continue to summary**, then **Create Token**.
4. **Copy the token and keep the page open.** Cloudflare shows it only once.

If the link does not fill in the form: go to [API Tokens](https://dash.cloudflare.com/profile/api-tokens), click **Create Token**, then **Get started** next to **Custom token**. Type any name, choose **Account**, **Cloudflare Pages** and **Edit** under **Permissions**, and continue with step 3.

### 2. Get the Cloudflare account ID

1. Open the [Cloudflare dashboard](https://dash.cloudflare.com) and click **Workers & Pages** in the menu.
2. Find **Account Details** and click the copy button next to **Account ID**. It is 32 letters and numbers.

### 3. Make the GitHub repository and add the two secrets

1. Open [github.com/new](https://github.com/new), type `bomberboom` as the name, leave the rest as it is and click **Create repository**.
2. In the new repository, open **Settings**, then **Secrets and variables**, then **Actions**.
3. Click **New repository secret** and add the first one:
   - Name: `CLOUDFLARE_API_TOKEN`
   - Secret: the token from step 1
4. Click **New repository secret** again and add the second one:
   - Name: `CLOUDFLARE_ACCOUNT_ID`
   - Secret: the account ID from step 2

The names must be exactly like this. Use the **Secrets** tab, not **Variables**.

### 4. Upload the files

1. Go back to the **Code** tab of the repository and click **uploading an existing file**.
2. Open the unzipped `bomberboom` folder, select **everything inside it** and drag it into the page. Drag the contents, not the folder itself.
3. Wait until all files are listed, then click **Commit changes**.

Now you should see `src`, `public`, `package.json` and the other files on the front page of the repository, with this text below them.

### 5. Add the deploy file

GitHub's upload page skips files and folders whose name starts with a dot, so `.github` is missing from the list. Add the one file it holds by hand. (If you do see `.github` in the list, skip this step.)

1. Copy all the text in this box. When you read this on GitHub, there is a copy button in its top right corner.

```yaml
# Tests and builds the game, then publishes it to Cloudflare Pages.
# Needs the repository secrets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (README.md shows how).
name: Deploy

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: deploy
  cancel-in-progress: true

env:
  PROJECT: bomberboom # the address becomes https://bomberboom.pages.dev

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 22
          cache: npm
      - name: Check the secrets
        run: bash scripts/publish.sh check
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
      - name: Install
        run: npm ci
      - name: Test
        run: npm test
      - name: Build
        run: npm run build
        env: # optional, see "If someone cannot connect" in README.md
          VITE_TURN_URLS: ${{ vars.TURN_URLS }}
          VITE_TURN_USERNAME: ${{ vars.TURN_USERNAME }}
          VITE_TURN_CREDENTIAL: ${{ vars.TURN_CREDENTIAL }}
      - name: Publish
        run: bash scripts/publish.sh
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

2. On the front page of the repository, click **Add file**, then **Create new file**.
3. As the name, type `.github/workflows/deploy.yml`. Every `/` you type makes a folder.
4. Paste the text into the big box and click **Commit changes** twice.

### 6. Open your game

1. Click the **Actions** tab. **Deploy** is running. It takes a minute or two.
2. When it turns green, click it. The summary shows the address, normally `https://bomberboom.pages.dev`. If somebody else already has that name, Cloudflare adds a few characters to yours.

The very first time it can take a few minutes until the address opens.

From now on, every change you commit goes online by itself.

### Update to a newer version

1. On the front page of the repository, click **Add file**, then **Upload files**.
2. Unzip the new version, open the `bomberboom` folder, select **everything inside it** and drag it into the page. New files replace the old ones.
3. Click **Commit changes** and wait until **Deploy** in the **Actions** tab is green.
4. Reload the page on every device. Two different versions cannot play together.

`deploy.yml` stays where it is. You do not have to touch it.

### If it turns red

Click the red run, then **deploy**, to see which step failed.

| Message | What to do |
| --- | --- |
| `Secret missing` | Add the secret it names (step 3), then click **Re-run all jobs**. |
| `Authentication error` or `Invalid format for Authorization header` | The token is wrong or incomplete. Make a new one (step 1) and update the secret. |
| `Could not route to /accounts/...` | The account ID is wrong. Copy it again (step 2). |
| `Dependencies lock file is not found` | `package-lock.json` is not on the front page of the repository. Upload the files again (step 4), without the folder around them. |

To use another address, change `PROJECT: bomberboom` in `.github/workflows/deploy.yml`. Do this too if you already have a Cloudflare Pages site called `bomberboom`, because the game would replace it.

## Play

Pick a username. The game shows at once whether it is free or taken. Click **Play**, type a friend's username and click **Invite**. Your friend gets a pop-up and clicks **Join**. If they are not on the site yet, send them the link from **Copy link**.

| | Move | Fire | Previous / next weapon |
| --- | --- | --- | --- |
| Player 1 | W A S D | Space | Q / E |
| Player 2 | Arrow keys | Enter | , / . |
| Player 3 | I J K L | U | Y / O |
| Player 4 | Number pad 8 4 5 6 | Number pad 0 | Number pad 7 / 9 |

The number keys `1` to `0` pick a weapon at once: `1` is the first one in your list, `0` the tenth. They belong to the first player at the keyboard. You can also click a weapon, or tap it on a phone.

Pause is `P` or `Esc`. Sound is off at first: press `M` or click the button to switch it on. All keys, also the ones for the weapons, and the order of the weapons can be changed in Settings. If you are alone on the keyboard, both WASD and the arrow keys control you. Phones and tablets get buttons on the screen. Use a current version of Chrome, Edge, Firefox or Safari.

| Weapon | At the start | Per pickup | What it does |
| --- | --- | --- | --- |
| Bomb | 1 at a time | +1 | Goes off after 3 seconds in a cross and sets off every other bomb it reaches. |
| Gun | 25 | +10 | Breaks a brick in 5 shots. Sets off bombs. |
| Rocket | 2 | +2 | Blows a 7 x 7 hole. Stand back. One bullet from behind sets it off in mid-air. |
| Blockbuster | 5 | +1 | Flies through everything and breaks every brick on its way. Strong bricks take two. |
| Block layer | 1 | +5 | Leaves a row of bricks behind it. |
| Carpet bomb | 1 | +1 | Leaves a row of live bombs behind it. |
| Airstrike | 1 | +1 | Aim it anywhere. Clears 9 x 9 tiles, even solid walls. |
| Fortification | 1 | +1 | Aim it. Builds a thick ring of strong bricks. |
| Teleport | 1 | +1 | Aim at a free tile and jump there. |
| Implosion | 2 | +2 | Aim it. Pulls players and bombs in for 5 seconds. |

## How online play works

- The player who makes the lobby is the **host**. Their browser runs the game, and everyone else connects straight to them. When the host leaves, the game ends.
- **A username is yours while the page is open.** There are no accounts, so when you close the page the name is free again.
- Two browsers cannot find each other with nothing in between. For that, the game uses four free public services side by side: the [PeerJS](https://peerjs.com) matchmaker, and three message services (EMQX, HiveMQ and Mosquitto). Only usernames, invites and connection details go through them, never the game itself. One that works is enough.
- As with any direct connection, the players in a game can find out each other's IP address.

### If an invite does not arrive

The other person needs to have the page open, with the screen on. An invite keeps trying for 90 seconds, so it still arrives if they open the page a little later.

To see what works on a device, pick a username, open **Settings** and click **Check** under **Online**. Names and invites need one line that says "Works". "Direct play" tells whether this network lets browsers connect to each other.

### If someone cannot connect

Most home networks work. Some mobile, school and company networks block direct connections. Try this, in order:

1. Let someone else be the host.
2. Try another network.
3. Add a relay (a "TURN server") that passes the game along when a direct connection is impossible. Make a free account with a provider that gives you a fixed username and password, for example [expressturn.com](https://www.expressturn.com) or [metered.ca](https://www.metered.ca/tools/openrelay/). Then open **Settings**, **Secrets and variables**, **Actions** on GitHub, choose the **Variables** tab, add these three, and run the **Deploy** action again:
   - `TURN_URLS`, for example `turn:relay.example.com:3478,turns:relay.example.com:443?transport=tcp`
   - `TURN_USERNAME`
   - `TURN_CREDENTIAL`

   They become part of the web page, so do not reuse a password you use elsewhere.

## Run it on your own computer

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm run dev
```

`npm test` runs the tests: the game rules, and whole 8-player games over simulated bad connections.

## Change things

| What | Where |
| --- | --- |
| Speeds, damage, ammo, drop chances, colours | `src/game/constants.ts` |
| Whether rockets and airstrikes set off bombs too | `CHAIN_REACTION` in `src/game/constants.ts` |
| Maps | `src/game/maps.ts` |
| Pictures | `src/render/sprites.ts` |
| Sounds and music | `src/audio/` |
| The rules themselves | `src/game/engine.ts` and `src/game/player.ts` |
| Online play | `src/net/` (connection) and `src/play/` (host and guest) |
| How the game fills the screen | `src/ui/layout.ts` |

## What was fixed compared to the first version

- Bombs set each other off in a chain.
- Player 4 can play. The number pad keys never worked before.
- Pausing really pauses. Fuses kept burning, so everything went off when you continued.
- Bombs moved by a vortex can be shot again and no longer let you walk through them.
- You can shoot while running. Your own bullets used to destroy each other.
- Nothing that explodes after the last opponent is gone can undo your win.
- Two rockets that meet explode at once instead of only when they overlapped for two frames.
- Bombs set off by a bullet make a sound, and there is no bomb sound when no bomb was placed.
- Everyone walks at the same speed. It used to depend on how fast the screen refreshes.
- Coming back from another tab no longer makes everything jump.
- Keys no longer get stuck when the window loses focus, and work with Shift, Caps Lock and any language layout.
- When you hold two directions, the one you pressed last wins.
- Changing a key can no longer give one key two jobs, and changed keys no longer scroll the page.
- Controls, volume, weapon order and username are remembered.
- The board and the menus fill any window, from a phone to a big monitor.
- On The Tunnels, players can reach each other. Every strip used to be walled off.
- With infinite ammo, bricks no longer drop items that do nothing.
- Alone in practice, you come back after blowing yourself up.
