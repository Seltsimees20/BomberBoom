# BomberBoom

A Bomberman-style arena game for 1 to 8 players. Play online with friends by username, join open rooms, or play with up to 4 people on one keyboard. There are 10 weapons, 14 maps, 5 modes and bomb chain reactions.

Players connect straight to each other. You do not run a server, and nobody has to open ports. When a network blocks the direct way, a small relay on your own free Cloudflare account takes over.

## Put it online

You need a free [GitHub](https://github.com) account and a free [Cloudflare](https://dash.cloudflare.com/sign-up) account. Everything below happens in the browser, and you only do it once.

### 1. Get the Cloudflare API token

The token lets GitHub publish the game for you.

1. Open this link. It fills in the form for you:
   [Create the token](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22page%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=%2A&zoneId=all&name=bomberboom%20deploy)
2. Check that **Permissions** has these two lines:
   - **Account**, **Cloudflare Pages**, **Edit** (for the game)
   - **Account**, **Workers Scripts**, **Edit** (for the relay)
3. Click **Continue to summary**, then **Create Token**.
4. **Copy the token and keep the page open.** Cloudflare shows it only once.

If the link does not fill in the form: go to [API Tokens](https://dash.cloudflare.com/profile/api-tokens), click **Create Token**, then **Get started** next to **Custom token**. Type any name, choose **Account**, **Cloudflare Pages** and **Edit** under **Permissions**, click **Add more**, choose **Account**, **Workers Scripts** and **Edit** in the second line, and continue with step 3.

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
2. When it turns green, click it. The summary shows the address, normally `https://bomberboom.pages.dev`. If somebody else already has that name, Cloudflare adds a few characters to yours. It also says whether the relay is on.

The very first time it can take a few minutes until the address opens.

From now on, every change you commit goes online by itself.

### Update to a newer version

1. On the front page of the repository, click **Add file**, then **Upload files**.
2. Unzip the new version, open the `bomberboom` folder, select **everything inside it** and drag it into the page. New files replace the old ones.
3. Click **Commit changes** and wait until **Deploy** in the **Actions** tab is green.
4. Reload the page on every device. Two different versions cannot play together.

`deploy.yml` stays where it is. You do not have to touch it.

### Switch on the relay

Some networks (many mobile, school and company networks, and some blockers) do not let two browsers connect directly. The relay passes the game along for them. It switches itself on with every **Deploy**, but only if your token may do that. If you made your token before there was a relay, make a new one. You only do this once:

1. Make a new token with the link in [step 1](#1-get-the-cloudflare-api-token) and copy it.
2. In your repository on GitHub, open **Settings**, then **Secrets and variables**, then **Actions**. Click the pencil next to `CLOUDFLARE_API_TOKEN`, paste the new token and click **Update secret**.
3. Open the **Actions** tab, click the newest **Deploy** and then **Re-run all jobs**. (Or upload a new version, that does the same.)
4. When it is green, the summary says **The relay is on**. In the game, **Settings**, **Check** now says "Works" next to **Over the relay**.

On Cloudflare's free plan the relay costs nothing. When the free share of a day is used up, it stops until midnight UTC. One day is enough for about 10 hours of play with one friend over the relay, or 3 hours with three. Friends who connect directly do not use it at all.

### If it turns red

Click the red run, then **deploy**, to see which step failed.

| Message | What to do |
| --- | --- |
| `Secret missing` | Add the secret it names (step 3), then click **Re-run all jobs**. |
| `Authentication error` or `Invalid format for Authorization header` | The token is wrong or incomplete. Make a new one (step 1) and update the secret. |
| `Could not route to /accounts/...` | The account ID is wrong. Copy it again (step 2). |
| The game is online, but without the relay (yellow, not red) | Everything else works. See [Switch on the relay](#switch-on-the-relay). |
| `Dependencies lock file is not found` | `package-lock.json` is not on the front page of the repository. Upload the files again (step 4), without the folder around them. |

To use another address, change `PROJECT: bomberboom` in `.github/workflows/deploy.yml`. Do this too if you already have a Cloudflare Pages site called `bomberboom`, because the game would replace it.

## Play

Pick a username. The game shows at once whether it is free or taken.

- **With friends:** click **Play**, type a friend's username and click **Invite**. Your friend gets a pop-up and clicks **Join**. If they are not on the site yet, send them the link from **Copy link**.
- **With anybody:** click **Rooms**. You see all open rooms, the nearest first, with their map, mode, number of players and ping. Click **Join**, or click **Make a room** so that others can join you. When a round is going on, you watch it and play from the next one.

Any lobby can be open or private: switch **Open room** on or off in it. Private means that only people you invite can join. Whoever you remove from a room can only come back when you invite them.

If you are alone at your computer, online or in practice:

| Walk | Look and aim | Fire | Weapons |
| --- | --- | --- | --- |
| W A S D | Mouse or arrow keys | Click, Space or Enter | `1` to `0`, or Q / E |

You start walking the moment you press a key. Walking never turns you: you keep looking where you aimed last, so you can shoot to one side while you walk another way. You look and shoot up, down, left or right, whichever is closest to the mouse. With the gun and everything that flies straight ahead, a crosshair shows what you would hit. With the airstrike, fortification, teleport and implosion, click on the spot you want. Hold two walking keys to turn at the next opening.

Several players at one keyboard each have their own keys, and there is no mouse and no crosshair for the gun. A tap turns you, holding the key walks.

| | Move | Fire | Previous / next weapon |
| --- | --- | --- | --- |
| Player 1 | W A S D | Space | Q / E |
| Player 2 | Arrow keys | Enter | , / . |
| Player 3 | I J K L | U | Y / O |
| Player 4 | Number pad 8 4 5 6 | Number pad 0 | Number pad 7 / 9 |

The number keys `1` to `0` pick a weapon at once: `1` is the first one in your list, `0` the tenth. They belong to the first player at the keyboard. You can also click a weapon, or tap it on a phone.

Pause is `P` or `Esc`. Sound is off at first: press `M` or click the button to switch it on. All keys, also the ones for the weapons, and the order of the weapons can be changed in Settings. Phones and tablets get two pads on the screen: the left one walks, the right one looks and aims, and there too walking does not turn you. Use a current version of Chrome, Edge, Firefox or Safari.

The host picks the map and the mode in the lobby:

| Mode | Everybody starts with | Drop chance |
| --- | --- | --- |
| Normal | The amounts in the table below | 80 % |
| Infinite | 1 bomb. Everything else never runs out, so blocks only drop more bombs. | 10 % |
| Hard | 1 bomb and nothing else. Find the rest in the blocks. | 80 % |
| Custom 1 and Custom 2 | Whatever you like. They come as a copy of Normal. | 80 % |

The drop chance is how often a broken block drops something. The host can change it in every mode, and also how much of each weapon everybody starts with: click **Change** next to **Mode**. **Reset** puts a mode back to how it was. Your changes are remembered in your browser.

The score counts the rounds everybody has won. It starts over when somebody clicks **Reset score** or leaves.

| Weapon | At the start (Normal) | Per pickup | What it does |
| --- | --- | --- | --- |
| Bomb | 1 at a time | +1 | Goes off after 3 seconds in a cross and sets off every other bomb it reaches. |
| Gun | 25 | +10 | Breaks a brick in 5 shots. Sets off bombs. |
| Rocket | 2 | +2 | Blows a 7 x 7 hole when it hits something or touches a player. One bullet from behind sets it off in mid-air. |
| Blockbuster | 5 | +1 | Flies through everything and breaks every brick on its way. Strong bricks take two. |
| Block layer | 1 | +5 | Leaves a row of bricks behind it. |
| Carpet bomb | 1 | +1 | Leaves a row of live bombs behind it, until it touches a player. |
| Airstrike | 1 | +1 | Aim it anywhere. Clears 9 x 9 tiles, even solid walls. |
| Fortification | 1 | +1 | Aim it. Builds a thick ring of strong bricks. |
| Teleport | 1 | +1 | Aim at a free tile and jump there. |
| Implosion | 2 | +2 | Aim it. Pulls players and bombs in for 5 seconds. |

Everything that flies can be shot down with the gun or a rocket. A rocket explodes, all other missiles vanish. Only the plane of the airstrike flies too high.

## How online play works

- The player who makes the lobby is the **host**. Their browser runs the game, and everyone else connects to them. When the host leaves, the game ends.
- **Straight if possible, over the relay if not.** The lobby shows "relay" next to the ping of whoever needs it. If a network changes or starts blocking in the middle of a game, the game changes over by itself within a few seconds.
- **A username is yours while the page is open.** There are no accounts, so when you close the page the name is free again.
- Two browsers cannot find each other with nothing in between. For that, the game uses four free public services side by side: the [PeerJS](https://peerjs.com) matchmaker, and three message services (EMQX, HiveMQ and Mosquitto). With the relay switched on, your own site is the fifth. Only usernames, invites, open rooms and connection details go through them, never the game itself. One that works is enough.
- **There is no list of rooms on a server.** Whoever has an open room tells everybody who is looking at the room browser. The ping in the list is a guess, the real one is in the lobby. For the guess, an open room also tells roughly where its host is: the country, the time zone and the nearest Cloudflare data center. Private rooms tell nothing.
- As with any direct connection, the players in a game can find out each other's IP address. That goes for strangers in an open room too.

### If an invite does not arrive

The other person needs to have the page open, with the screen on. An invite keeps trying for 90 seconds, so it still arrives if they open the page a little later.

To see what works on a device, pick a username, open **Settings** and click **Check** under **Online**. The first line says what it all means. For usernames and invites, one service that works is enough. For the game itself, either **Straight to friends** or **Over the relay** has to work.

### If someone cannot connect

Most home networks work. Many mobile, school and company networks block direct connections, and so do some blockers. Try this, in order:

1. Click **Check** in the settings, on both devices. If **Over the relay** says "Not set up", [switch on the relay](#switch-on-the-relay). With it, everybody who can open the page can play.
2. Reload the page on both devices, so that both have the newest version.
3. Let someone else be the host, or try another network.

If you would rather use a relay of your own (a "TURN server"), the game can do that too. Get its address, username and password, open **Settings**, **Secrets and variables**, **Actions** on GitHub, choose the **Variables** tab, add these three, and run the **Deploy** action again:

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

This has no relay, everything else works. `npm test` runs the tests: the game rules, whole 8-player games over simulated bad connections, and a room browser with 60 rooms.

## Change things

| What | Where |
| --- | --- |
| Speeds, damage, ammo per pickup, what drops, colours | `src/game/constants.ts` |
| The modes as they come | `src/game/modes.ts` |
| Whether rockets and airstrikes set off bombs too | `CHAIN_REACTION` in `src/game/constants.ts` |
| Maps | `src/game/maps.ts` |
| Pictures | `src/render/sprites.ts` |
| Sounds and music | `src/audio/` |
| The rules themselves | `src/game/engine.ts` and `src/game/player.ts` |
| Online play | `src/net/` (connection) and `src/play/` (host and guest) |
| The room browser | `src/app/search.ts` and `src/ui/Search.tsx` |
| The relay | `relay/worker.js`, with its door in `functions/relay.js` |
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
