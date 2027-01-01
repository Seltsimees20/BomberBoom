# BomberBoom

A Bomberman-style arena game for 1 to 8 players. Play online with friends by username, join open rooms, or play with up to 4 people at one computer, with the keyboard, the mouse and controllers, or against bots. There are four games: Last man standing, Team wipeout, King of the hill and Bomb plant. There are 13 weapons, a buy menu to choose yours, 26 maps, 5 modes, teams, a party mode for one big screen, and bomb chain reactions. You can install it like an app, and then it also starts without internet.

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

On Cloudflare's free plan the relay costs nothing. When the free share of a day is used up, it stops until midnight UTC. One day is enough for about 10 hours of play with one friend over the relay, or 3 hours with three. If you talk a lot in the voice chat, it is about a third less. Friends who connect directly do not use it at all.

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

New to the game? Click **How to play** on the start page. It explains every game, every weapon and everything else in short films. You also find it in the lobby and when you pause.

Pick a username. The game shows at once whether it is free or taken.

- **With friends:** click **Play**, type a friend's username and click **Invite**. Your friend gets a pop-up and clicks **Join**. If they are not on the site yet, send them the link from **Copy link**.
- **With anybody:** click **Rooms**. You see all open rooms, the nearest first, with their map, mode, teams, number of players and ping. Click **Join**, or click **Make a room** so that others can join you. When a round is going on, you watch it and play from the next one.

Any lobby can be open or private: switch **Open room** on or off in it. Private means that only people you invite can join. Whoever you remove from a room can only come back when you invite them.

- **Alone:** click **Play** and then **Add bot**, see [Bots](#bots).

If you are alone at your computer, online or in practice:

| Move | Look and aim | Fire | Secondary fire | Weapons | Take from the floor | Walk (hold) | Buy menu |
| --- | --- | --- | --- | --- | --- | --- | --- |
| W A S D | Mouse or arrow keys | Click, Space or Enter | Right click, F or / | `1` to `6`, or Q / R | E | Left or right Shift | B |

You start moving the moment you press a key. Moving never turns you: you keep looking where you aimed last, so you can shoot to one side while you move another way. Hold two keys to turn at the next opening.

If you would rather look where you go, switch on **Keyboard friendly** in **Settings**. Then you look where you move for as long as your mouse lies still. When you move the mouse or click, you look and shoot there.

While you hold the walk button, you move at another speed: 70 % of the usual one, unless the host changes it.

The crosshair is always where your mouse is. You look and shoot up, down, left or right, whichever is closest to it. Small dots show the way of your next shot, and a small square marks what it would hit. When you aim with the arrow keys instead, the crosshair itself is on that spot.

With the airstrike, fortification, teleport, implosion and flashbang you can aim anywhere. Their crosshair is there as soon as you hold the weapon. Move it with the mouse or with the arrow keys (two at once go diagonally). One click, or Space, fires.

Secondary fire sets off your satchels, whatever you hold.

Several players at one keyboard each have their own keys, and there is no mouse and no crosshair for the gun. A tap turns you, holding the key moves you. With a weapon that can aim anywhere, the first press of the fire key shows the crosshair, and the second one fires.

| | Move | Fire | Secondary fire | Take from the floor | Previous / next weapon | Walk (hold) |
| --- | --- | --- | --- | --- | --- | --- |
| Player 1 | W A S D | Space | F | E | Q / R | Left Shift |
| Player 2 | Arrow keys | Enter | / | ' (left of Enter) | , / . | Right Shift |
| Player 3 | I J K L | U | H | N | Y / O | ; (right of L) |
| Player 4 | Number pad 8 4 5 6 | Number pad 0 | Number pad . | Number pad + | Number pad 7 / 9 | Number pad Enter |

The number keys pick a weapon at once: `1` to `6`, and `7` to `0` when the host allows more than six. They belong to the first player at the keyboard. You can also click a weapon, or tap it on a phone.

Pause is `P` or `Esc`. Sound is off at first: press `M` or click the button to switch it on. Use a current version of Chrome, Edge, Firefox or Safari.

Phones and tablets get two pads on the screen: the left one moves you, the right one looks and aims, and there too moving does not turn you. The big red button in the corner under your right thumb fires, and shows with what. The small ones around it set off satchels, take what you stand on and change the weapon. The small figure in the corner of the left pad is the walk button: a tap switches it on or off.

**Your own layout.** Tap **Move the buttons** in the settings, or in the menu when you pause the game. Drag every button to where you want it, and tap one to make it bigger or smaller, or to hide it. **Visible** sets how well you can see the buttons. Upright and sideways are two layouts: turn the phone to change the other one. Sideways you can also switch on **Bigger game**: the board then fills the height of the screen, and the buttons lie on it. The panel can be moved by its title if it is in the way. Everything is saved at once on this phone, and **Reset all** brings the usual layout back.

### Settings

All keys can be changed in **Settings**, and so can the order of your weapons, how fast the arrow keys move a crosshair, the sound, and everything about controllers. Next to every slider for a speed is a field where you can type the exact number, and a button that puts it back.

You can also change them in the middle of a game: press `P` or `Esc` and click **Settings**. **Done** leads back into the game. The host finds **Mode and speeds** there as well.

**Your own sounds.** Under **Sound** you can choose a file of your own for six sounds of Bomb plant: when somebody is planting, when it is planted, when somebody is defusing, when it is defused, when the terrorists win a round, and when the counter-terrorists win one. A click on **Sounds of the guns** shows the guns too: listen to each of them there, or choose a file for its shot. WAV, MP3 and whatever else your browser plays will do, up to one minute and 20 MB. The game brings every file to about the same loudness. It stays on this computer, and only you hear it.

If everybody should hear them, put the files into your repository:

1. On GitHub, open the folder `src/audio`.
2. Click **Add file**, then **Upload files**, and drop your files there. You do not need all of them. They have to be called like this, with the ending they have, for example `t.wav` or `defused.mp3`:

   | Name | When you hear it |
   | --- | --- |
   | `planting` | Somebody is planting the C4 |
   | `planted` | The C4 is planted |
   | `defusing` | Somebody is defusing the C4 |
   | `defused` | The C4 is defused |
   | `t` | The terrorists win a round |
   | `ct` | The counter-terrorists win a round |
   | `pistol` | A shot of the pistol. In the other games this is the gun. |
   | `duals`, `burstpistol`, `autopistol`, `revolver` | A shot of one of the other pistols |
   | `smg`, `silencedsmg` | A shot of one of the submachine guns |
   | `shotgun`, `autoshotgun` | A shot of one of the shotguns |
   | `rocket` | The rocket launcher fires |
   | `machinegun` | A shot of the machine gun |
   | `lightrifle`, `rifle`, `silencedrifle` | A shot of one of the rifles |
   | `scout`, `sniper`, `autosniper` | A shot of one of the sniper rifles |

3. Click **Commit changes** and wait until **Deploy** is green.

An update of the game leaves these files alone. Everybody who opens your site gets them, so only use sounds that you are allowed to share. To go back to the sounds of the game, delete them on GitHub.

For a gun, take a file with only one shot in it. The game skips silence at the beginning, and ends a shot after 4 seconds at the latest.

**The music.** While a round is played there is one of the songs in the folder `src/audio/music`. Every round has another one, in the order of their names, and everybody in the room gets the same. If a song is over before the round is, another one follows. Bomb plant has no music, because there it matters what you can hear. How loud it is, is in **Settings** under **Sound**.

To add a song, put its file into that folder on GitHub, the same way as above. Any name will do, and MP3 is best. To get rid of one, delete its file there. Everybody downloads what they hear, so files of 1 to 3 MB are good, and more than 25 MB does not work. With no song at all the game plays techno that it makes up itself.

### Install it, and play without internet

In Chrome or Edge, on a computer or an Android phone, click **Install as an app** on the start page. (The browser may also offer it at the right end of the address bar.) The game then has its own icon and its own window. On an iPhone or iPad, open it in Safari, tap **Share** and then **Add to Home Screen**. In Safari on a Mac it is **File**, **Add to Dock**.

Installed or not, the game starts without internet once you have opened it with internet. Then you can practice, or play with up to 4 people at your computer. For playing with others online, you still need internet. A song plays without internet once you have heard it. When there is internet, the game always loads the newest version by itself.

### Controllers

Connect a controller by cable or Bluetooth and press any button on it. The first one is for you. Press a button on another one, and a new player joins with that. Up to 4 people can play at one computer, for example three with controllers and one with the keyboard and the mouse.

- It is easiest in the lobby, before the game starts. In the middle of a round, whoever joins has to wait for the next one. When you are only practicing, a new round starts at once.
- For somebody at the keyboard, click **Add player**.
- The small sign next to a name in the lobby shows what that player uses. Click it to change it for now.

| Move | Look and aim | Fire | Secondary fire | Weapons | Take from the floor | Walk (hold) | Buy menu | Pause, start |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Left stick or D-pad | Right stick | RT or A | LT or B | LB / RB | X | Press the left stick | Y | Start |

These are the names on an Xbox controller. On other ones it is the button in the same place, and the game shows the right name.

Every player can have a controller and buttons of their own:

1. Open **Settings**, click **Controller**, and then the player: **P1** to **P4**.
2. Choose their controller from the list. If two have the same name, move the sticks: the yellow squares show which one it is. With **Only the keyboard**, that player never gets a controller by accident.
3. Below that you can change what each stick and button does for this player, and their aiming speed.

The game remembers it, and the controller goes to the right player by itself the next time. With **Automatic**, a player gets whichever controller somebody presses a button on.

Moving never turns you, only the right stick does. With a weapon that can aim anywhere, a flick of the right stick moves the crosshair by one tile. Hold it and the crosshair moves on, the faster the further you push.

In menus the left stick or the D-pad goes from button to button, fire presses, secondary fire goes back, and the right stick scrolls. If a controller loses its connection in the middle of a round, press any button on it, or on another one, and that player goes on. At one computer the game waits meanwhile.

### Party mode

For when you all sit in front of one big screen, and everybody has a computer of their own to play with. The host switches on **Party mode** in the lobby, and then every screen shows the crosshairs of all players, each in the color of its player and with the name.

1. Open the game on the computer that has the big screen, and make the room there.
2. Everybody else joins with their own computer. Everybody aims with their own mouse, arrow keys or controller, and looks at the big screen.
3. If nobody plays at the big screen itself, switch on **Just the big screen**. That computer then only shows the game.

The button with the four corners makes the game fill the whole screen. There are no flashbangs in party mode, because nobody could see anything.

### Voice chat

You can talk with everybody in the room, in the lobby and in the game. It is part of the game: nobody has to install or set up anything.

1. Click **Mic** in the lobby, under the players, or the button with the microphone in the game. The first time your browser asks whether this page may listen: allow it.
2. The others now hear you whenever you speak. A click on the same button switches the microphone off again.

If you do not want it to be on all the time, leave it off and hold `V` while you talk. You can take another key in **Settings**.

- Whoever talks is shown on the board, and the speaker next to their name lights up. Click that speaker to mute somebody. That is only for you, they do not notice.
- The host decides under **Voice chat** in the lobby who hears whom: **All**, **Team** (during a game only your own team, also those who are out) or **Off**.
- How loud the others are is in **Settings** under **Sound**. You hear them also when the sound of the game is off.
- **Which microphone:** in **Settings** under **Sound** there is a list of all that are connected, and **Choose a microphone** in the lobby takes you there. The first time, click **Choose a microphone** there too, and allow it in your browser: only then does the browser tell the game which ones there are. **Test the microphone** shows a bar that turns green when the others would hear you. Nobody hears the test, and it also works outside a room. You can change the microphone while you talk. The game remembers it, and if it is not connected, the game uses the default one and tells you.
- **Use headphones.** The browser takes away most of the echo, but two devices in the same room can start to whistle. With Bluetooth headphones everything sounds duller while the microphone is on, because Bluetooth cannot do both at once. If your computer has a microphone of its own, choose that one in the settings.
- In [Party mode](#party-mode) there is no voice chat, because you all sit in the same room.

The microphone is always off until you switch it on, and it goes off by itself when you leave the room. After you let go of `V` it stays ready for a while, so your browser may still show it as in use, but nothing is sent. What you say goes to the host's browser and from there to the others, the same way as the game itself. Nothing is recorded or stored, and none of the public services gets to hear it. In an open room, strangers can hear you too.

Browsers only allow the microphone on addresses that start with `https://`, like your `pages.dev` address.

### Auto clickers

They do not pay off here. Whoever is caught gets a flashing screen, "Nice try!", and a wheel that decides what they get for it. It spins for 3 seconds, and until then they cannot do anything. Everybody else sees it above their head. There are two ways to be caught:

- **Even clicks:** more than 10 per second, and always the same time from one to the next. People are never that even. The more even the clicks are, the fewer of them the game needs to be sure: 8 to 12 are enough for most programs, and that takes 0.5 to 0.8 seconds. With some mice a few speeds take up to 2 seconds, because these mice make people look even too.
- **Too many clicks:** more than 20 per second, for 1.2 seconds without a break, or 80 clicks without one. Nobody can drag a finger over a mouse button for that long.

A program that clicks unevenly, and not more than 20 times per second, looks like a person and is not caught.

| On the wheel | What they get |
| --- | --- |
| Frozen | They cannot move for 2.5 more seconds. |
| Bomb cage | Bombs all around them, which go off a moment later. |
| Mixed-up keys | Left is right and up is down, for 8 seconds. |
| Airstrike | Five planes, one after the other, for wherever they are. In Bomb plant these are grenades. |
| Snail | A quarter of the usual speed, for 8 seconds. |
| Hiccups | They drop a bomb every second, six times. |
| Jammed | Their weapons do not work for 8 seconds. |
| Empty pockets | Everything that they have besides a bomb flies away, and others can pick it up. |

None of that can hurt anybody else. It counts in every game, and for each button on its own: two fast hands are fine. Even clicks count for the mouse and the keyboard, and too many of them also for controllers and phones.

### Loadout and buy menu

You carry 6 weapons. Slot 1 is always the bomb, and only the bomb. The host can change the number of slots in the lobby: the slider under **Limited loadout** goes from 1 (only bombs) to 12, and with **Limited loadout** off everybody carries every weapon.

Choose your weapons in the **buy menu**: press `B` in the lobby or during the game, or click the cart. Click two weapons and they trade places, or drag one onto another. It also works with number keys: first the column, then the weapon, and then the slot.

- Everybody at one computer has a loadout of their own. In the lobby, click **Change** next to a name. In the game, click the cart next to it.
- Online, a change counts at once during the first 10 seconds of a round (**buy time**), and after that from the next round. When everybody plays at one computer, it counts at any time.
- You cannot trade in what you have already used or put down. In practice you can.
- At one computer and in practice the game waits while the menu is open. Online it goes on.

### Power-ups

Broken blocks can drop anything: ammunition, a weapon that you do not have yet, an extra bomb, or a bigger blast. And whoever dies drops everything they still had, each thing on a tile of its own around them.

- For the gun you get 5 bullets. Everything else is one: one bomb, one rocket, or one tile more of blast. What somebody else has left behind is as much as they still had.
- An explosion destroys everything that lies on the floor there. Only what falls out of a block, or out of a player, in that very explosion stays. The same goes for bombs that set each other off, and for all the bombs of one carpet bomb.
- You pick something up as soon as you touch it, if you already have it or a slot is empty. Slots are empty when the mode gives you nothing for them, like all but the bomb in Hard. A weapon that is used up shows 0 and keeps its slot.
- When all your slots are full, any other weapon waits on the floor until you press `E`. Above your head you see what you would get, and what you would put down for it. It takes the slot of a weapon that is used up, if you have one, or else that of the weapon in your hand. The bomb always stays, so if that is in your hand, it takes the last slot.
- What you put down stays there with everything that is left of it, for you or for somebody else.
- An airstrike is locked until you have broken 5 blocks in this round, whether you have chosen it for your loadout or found it. A lock on the weapon shows how many are left. Blocks do not drop one before that either. Everybody has a count of their own.

What you find is yours for this round. In the next one you have your own loadout again.

### Teams

Next to **Teams** in the lobby, the host picks 2 teams of up to 4 players, or 4 teams of 2. The last team with somebody alive wins, and the score counts for teams.

- Click **Join** to change to another team, if there is space in it.
- The host can put everybody in any team: drag a player onto it, with the mouse, or with a finger by the dots in front of the name. If the team is full, two players trade places.
- Whoever has several players at one computer can drag those too, to a team with space.
- **Friendly fire** is off at first: your team's shots go past you, and their explosions do not hurt you. Your own always do. The host can switch it on.

### Maps

The host clicks the map to play in the lobby. For another one every round, the host clicks **Random: off** to switch it on, and then the maps that can come up. Those with a yellow frame are selected. **All** and **None** change all of them at once. The selection is remembered for the next time.

After a round there is **Next map** for another one out of the selection, and **Same map again**. Without random maps it is **Play again**, or **Random map** for one out of the selection.

The Fortress and Empty Box are not for Hard: bombs never get at a block there, so nobody could ever find anything. The same goes for a mode of your own where everybody starts with nothing but bombs.

### Last man standing

At the very top of the lobby the host picks the game:

- **Last man standing**, which is everything up to here: alone or in teams, whoever is still alive at the end wins.
- **Team wipeout**: whoever dies comes back, until a whole team is out at once.
- **King of the hill**: whoever dies comes back, and the first team that has been on the hill for long enough wins.
- **Bomb plant**: two sides, two bombsites, and weapons that cost money.

The last three have chapters of their own below. For all of them but Bomb plant there are five modes:

| Mode | Everybody starts with | Drop chance |
| --- | --- | --- |
| Normal | The amounts in the table below | 80 % |
| Infinite | 1 bomb and 3 flashbangs. Everything else never runs out. Blocks drop the weapons that you do not have in your loadout, and those never run out either. | 10 % |
| Hard | 1 bomb and nothing else. Find the rest in the blocks. | 80 % |
| Custom 1 and Custom 2 | Whatever you like. They come as a copy of Normal. | 80 % |

The host can change every mode: click **Change** next to **Mode**, or press `P` in the middle of a game and click **Mode and speeds**. **Reset** puts a mode back to how it was. Your changes are remembered in your browser.

- **How much of each weapon** everybody starts with. This counts from the next round.
- **Player speed:** 1 is the usual speed, 0.6 is 60 % of it, and 2 is twice as fast. **Speed with the walk button** is what that is multiplied with while somebody holds the button. It can be more than 1 too, and then the button makes you run.
- **Drop chance:** how often a broken block drops something.
- **Advanced drop chances**, the button below that, is what it drops. Every item has a number, and the higher it is the more often it comes. With 1 for the bomb and 2 for the gun, and 0 for everything else, a third of what falls out is bombs and two thirds are guns. You can also just type percent. The game shows the percent next to each number.

The speeds and what blocks drop count at once, for everybody in the game.

The last player or team that is still alive wins. If one of your weapons blows up you and everybody else who is left at the same moment, you win too. If you all got each other, it is a draw.

The score counts the rounds everybody has won. It starts over when the host clicks **Reset score**, or when somebody leaves.

| Weapon | At the start (Normal) | What it does |
| --- | --- | --- |
| Bomb | 1 at a time | Goes off after 3 seconds in a cross and sets off every other bomb it reaches. |
| Satchel | 2 | Lies on the floor, where the others can hardly see it. Clears 5 x 5 tiles when you press secondary fire, when anybody shoots it, or when another explosion reaches it. |
| Kamikaze | 1 | Blows you up, with 5 x 5 tiles around you, even solid walls, and everything in all four directions up to the next wall. If it gets everybody else, you win. If not, the game goes on without you. |
| Gun | 10 | Breaks a brick in 5 shots. Sets off bombs and satchels. |
| Rocket | 2 | Much faster than a player. Blows a 7 x 7 hole when it hits something or touches a player. One bullet from behind sets it off in mid-air. |
| Blockbuster | 5 | Flies through everything and breaks every brick on its way. Strong bricks take two. |
| Block layer | 1 | Leaves a row of bricks behind it. |
| Carpet bomb | 1 | Leaves a row of live bombs behind it, until it touches a player. |
| Airstrike | 1, but locked until you have broken 5 blocks | Aim it anywhere. The plane is there within a second and clears 5 x 5 tiles, even solid walls. |
| Fortification | 1 | Aim it. Builds a thick ring of strong bricks. |
| Teleport | 1 | Aim at a free tile and jump there. |
| Implosion | 2 | Aim it. Pulls players and bombs in for 5 seconds. |
| Flashbang | 2 | Only online, and not in party mode. Goes off half a second after it lands. Blinds everybody who has a clear view of it for 2 to 4 seconds, whichever way they look, and the closer the longer. You too, if you can see it. |

Everything that flies can be shot down with the gun or a rocket. A rocket explodes, everything else vanishes. Only the plane of the airstrike flies too high.

### Bots

The computer can play too, in every game. The host clicks **Add bot** in the lobby, up to 8 players in all. Next to its name is how well it plays. Click that to change it, for each bot on its own:

| Level | What it does |
| --- | --- |
| Easy | Walks slowly, takes its time, and only uses bombs and the gun. Sometimes it overlooks a bomb. |
| Normal | Is about as quick as a person. Uses rockets, satchels, airstrikes and carpet bombs too. |
| Hard | Reacts fast, aims ahead, gets out of the way of bullets, and uses nearly every weapon. |

- Bots follow the same rules as everybody: they break blocks, pick things up, and can blow themselves up.
- They leave you alone for the first seconds of a round. The easier they are, the longer. In Bomb plant they are ready from the start.
- With teams, they are dealt out like people, and the host can drag them to another team.
- When a friend joins and all 8 places are taken, the last bot makes way.
- When only bots are still alive, the host can start the next round at once. In Bomb plant they play it to the end, because it counts for the match.
- In Team wipeout, the last one of a team stays away from the others until somebody is back. In King of the hill they go for the hill, but not all of them at once.
- In Bomb plant they buy their own weapons, plant, guard and defuse the C4, throw grenades, and tell the others on their side whom they have seen. People get the C4 before bots do, and then the bots go with whoever has it. They only know what somebody in their place would know: they cannot see through smoke, and somebody who hides has to be close.

### Team wipeout

2 teams of up to 4 players, or 4 teams of 2, on the same maps and with the same modes, weapons and loadouts as in Last man standing. The last team wins the round.

- If you die, you come back, as long as somebody from your team is still alive. In a team of two that takes 5 seconds, in one of three 7.5, and in one of four 10.
- When everybody in a team is dead at the same time, that team is out, and nobody in it comes back.
- You come back right on a teammate, with what everybody has at the start. If several are alive, it is the one who is furthest from the enemies. For the first 2 seconds you flicker, and nothing can hurt you.
- What you had lies where you died. Another loadout from the buy menu counts from the next time you come back.
- At the top you see all teams, and the seconds until each player is back.

### King of the hill

With the same modes, weapons and loadouts as in Last man standing. In the middle of the map is the hill, with a golden line around it. Next to **Teams**, the host picks 2 teams of up to 4 players, 4 teams of 2, or **Off**: then everybody plays for themselves and has a timer of their own.

- Your team has a timer. It runs while somebody from your team is on the hill, and nobody from another team. It does not matter how many of you are there.
- You do not have to stay there all the time: the timer keeps what it has. The first team that gets it down to zero wins the round.
- While more than one team is there, no timer runs. The hill has the colour of whoever is on it, and stripes when there are several.
- If you die, you come back where you have started, with what everybody has at the start. For the first 2 seconds nothing can hurt you.
- At the top you see all timers, who is out, and when they are back. The last 5 seconds can be heard.

The host sets these in the lobby:

| Setting | What it does |
| --- | --- |
| Seconds to win | How long a team, or without teams a player, has to be on the hill, all in all: 10 to 300 seconds. At first it is 60. The more teams there are, the longer it takes, because they are in each other's way. |
| Seconds until you are back | How long you are out if you die: 0 to 30 seconds. At first it is 5. |
| Secret timers | Everybody only sees their own timer, or that of their own team. |

It has six maps of its own, with roads, so you get everywhere without breaking a block. The blocks between the roads are cover, and drop things as always:

| Map | What it is like |
| --- | --- |
| Crossing | Two wide roads, and the hill where they meet. |
| Roundabout | A wide road all around the hill, and blocks in a big ring. |
| Old Town | Narrow streets with many corners. |
| Canyon | A valley from side to side, with the hill in the middle of it. |
| Twister | The roads wind around the hill. |
| Fort | The hill has walls around it, and a gate on every side. |

### Bomb plant

Terrorists against counter-terrorists on a big map, like a competitive match in CS2. It has its own maps, weapons and speeds, and changes nothing in the other games.

You can only play it online, and everybody needs a computer of their own. Pick a username first, then it is there at the top of the lobby. If nobody else is there, add some bots, or practice it alone: plant the C4, and defuse it again.

The host picks one of six maps. You can get everywhere without breaking a single brick, but the bricks are cover, and some of them are shortcuts:

| Map | What it is like |
| --- | --- |
| Sandstone | A town in the desert. A long way to A, and tunnels to B. |
| Frostbite | Snow. A is above and B below, with a wide middle between them. |
| Tidewater | A harbor. Both sides start close together, with A on the left and B on the right behind the containers. |
| Overgrown | A jungle with a ruin in the middle. The way to A is long and full of trees. |
| Magma | A volcano. A is in the crater in the middle, and you can come from all four sides. |
| Night Shift | A factory at night. B is close to the terrorists, A is far away. |

**A round**

- One of the terrorists has the C4, and only their own side knows who. It has to be planted at bombsite **A** or **B**: stand there and hold `E` for 3 seconds. 40 seconds later it goes off, and the terrorists have won. There is no timer for that: the C4 beeps and blinks, faster and faster the less time there is.
- The counter-terrorists have to stop that. Once it is planted they have to defuse it: stand next to it and hold `E` for 10 seconds, or for 5 with a defuse kit. The bar below them shows how far they are.
- When everybody on one side is out, the other side wins. But once the C4 is planted, somebody still has to defuse it, even if all terrorists are out.
- If nothing is planted after 1:55, the counter-terrorists win.
- If whoever has the C4 dies, it falls to the floor. Any terrorist can walk over it to pick it up.
- If you are out, you watch the others on your side. A click changes to the next one.
- With the sound on, a voice tells everybody when somebody is planting the C4, when it is planted, when somebody is defusing it, when it is defused, and which side wins. Until they are done, or let go, you also hear the tools. You can use sounds of your own for all of these, see [Settings](#settings).

**The match**

The first side with 13 rounds wins. The host can also pick 3, 5 or 8. In the middle, after 12 rounds, the sides change places and everybody starts over with $800. 12 to 12 is a draw. Hold `Tab` to see the score.

**Weapons and what they cost**

| Column | Weapon | Price | What it does |
| --- | --- | --- | --- |
|  | Bomb | Free | Like in the other games. |
|  | Pistol | Free | 30 bullets, 4 hits. |
| Equipment | Defuse kit | $400 | Only counter-terrorists see it in their buy menu. |
| Equipment | Block | $400 | A pack of 8. Puts a block down where you stand. |
| Equipment | Satchel | $600 | Up to 2. Secondary fire sets them off, 5 x 5 tiles. |
| Pistols | Dual pistols | $300 | 40 bullets, 5 hits. One in each hand: they fire as fast as you can click. |
| Pistols | Burst pistol | $500 | 36 bullets, 4 hits. 3 bullets with every click. |
| Pistols | Auto pistol | $600 | 40 bullets, 5 hits. Fires for as long as you hold the button, up to 14 tiles far. |
| Pistols | Revolver | $700 | 12 bullets, 2 hits. |
| Mid-tier | Submachine gun | $1,200 | 120 bullets, 5 hits. Fires very fast for as long as you hold the button, but not very straight. |
| Mid-tier | Shotgun | $1,300 | 24 shots of 7 bullets each, side by side, up to 10 tiles far. Right in front of somebody one shot is enough. |
| Mid-tier | Silenced SMG | $1,600 | 90 bullets, 4 hits. Fires for as long as you hold the button. It is silenced. |
| Mid-tier | Auto shotgun | $2,000 | 30 shots of 6 bullets each, up to 8 tiles far. Fires for as long as you hold the button. 2 shots from close by. |
| Mid-tier | Rocket launcher | $3,500 | 2 rockets with a 5 x 5 hole each. |
| Mid-tier | Machine gun | $4,200 | 200 bullets, 4 hits. Fires for as long as you hold the button. You walk slower with it in your hands. |
| Rifles | Scout rifle | $1,800 | A light sniper rifle with 15 bullets, 2 hits. You see further to where you aim, and do not walk slower. |
| Rifles | Light rifle | $1,900 | 100 bullets, 4 hits. Fires for as long as you hold the button. |
| Rifles | Rifle | $2,700 | 90 bullets, 3 hits. Fires for as long as you hold the button. |
| Rifles | Silenced rifle | $2,900 | 60 bullets, 3 hits. Fires very straight for as long as you hold the button. It is silenced. |
| Rifles | Sniper rifle | $4,750 | 10 bullets, one hit is enough. You see further to where you aim, and walk a bit slower. |
| Rifles | Auto sniper | $5,000 | 20 bullets, 2 hits. Fires for as long as you hold the button. You see further to where you aim, but walk slower. |
| Grenades | Flashbang | $200 | Up to 2. Blinds everybody who can see it, also you and your own side. Only when everybody has a screen of their own. |
| Grenades | Smoke grenade | $300 | Nobody sees what is in 7 x 7 tiles, for 15 seconds. |
| Grenades | Frag grenade | $300 | 5 x 5 tiles. |
| Grenades | Fire grenade | $500 | 5 x 5 tiles burn for 7 seconds. Whoever stands in there loses 40 of their 100 every second. Smoke puts it out. |

The bullets of the three sniper rifles are there at once, however far that is. A silenced gun has no flash, only those within 12 tiles hear it, and it does not give you away for long when you hide.

You carry all of this at the same time. The number of the slot is also the key for it:

| Slot | What is in it |
| --- | --- |
| 1 | One big gun, from mid-tier or rifles |
| 2 | A pistol |
| 3 | The bomb |
| 4 | Grenades. Press `4` again for the next kind. |
| 5 | Satchels and blocks. Press `5` again to change between them. |

`Q` and `R`, or `LB` and `RB` on a controller, go through everything that you have. Every explosion kills at once. All grenades go off half a second after they land.

**Blocks.** Fire puts one down on the tile where you stand. It is solid as soon as you step out of it, and until then bullets still go through it. If somebody else stands in it, it waits for them too. 5 bullets or any explosion break it, like every other block. You can use them to close a way, to hide behind, or to protect the C4. Whoever stands next to the C4 can still defuse it, but they have to get there first.

**Ammo.** In about every second block of the map there is a box of ammo. Break the block and walk over the box: it is for your big gun, or for your pistol if you have none, and it has a third of what the gun comes with in it. You can have up to twice as much as a gun comes with. In the next round it is full again, not more than that.

The bomb, satchels and the C4 stay exactly where you put them, also between two tiles. The explosion begins right there and is as big as always. A bomb between two rows reaches into both of them, and breaks the bricks on both sides if at least a quarter of them is in it.

**Money**

- You start with $800, and can have up to $16,000. A kill is $300.
- A round that you win is $3,250, or $3,500 with the C4. One that you lose is $1,900, and $500 more for each one in a row, up to $3,400.
- Whoever plants or defuses gets $300. If the terrorists have planted it and lose anyway, each of them gets $800 more.
- The buy menu opens before each round, and with `B`. It has five columns: equipment, pistols, mid-tier, rifles and grenades. A click buys. Two number keys do too: first the column, then the weapon in it. `4` and `3` is the rifle, for example. You can buy until 20 seconds after the start, and only where your side starts.
- For as long as you can buy, you can also give back what you have bought in this round, for the full price. Click the red button on it. It has to be unused: with one shot fired, the gun is yours.
- If you survive, you keep everything for the next round, and your guns are full again. If you die, others can pick it up: `E` takes a gun and puts yours down for it, everything else you get by walking over it.
- A gun that you take from the floor is yours until you die, no matter whose it was. That also goes for the moment after a round, before the next one begins.

**Moving and aiming**

You move and shoot in every direction here, not only in four: with two keys at once you go diagonally, and you aim exactly at your mouse. The map scrolls with you, and the small one shows you and your side. At the edge of the picture, arrows point to the bombsites A and B. Nothing points to the C4 when it is off your screen, but the terrorists see it on the small map.

Whoever holds the walk button (`Shift`) makes no sound. If they also stand still, the other side can hardly see them, like a satchel on the floor. Their own side still can. Walking, firing, planting and defusing give them away again.

On a phone, push the right pad all the way to fire. The button for taking things also plants and defuses: hold it.

## How online play works

- The player who makes the lobby is the **host**. Their browser runs the game, and everyone else connects to them. When the host leaves, the game ends.
- **Straight if possible, over the relay if not.** The lobby shows "relay" next to the ping of whoever needs it. If a network changes or starts blocking in the middle of a game, the game changes over by itself within a few seconds.
- **A username is yours while the page is open.** There are no accounts, so when you close the page the name is free again.
- Two browsers cannot find each other with nothing in between. For that, the game uses four free public services side by side: the [PeerJS](https://peerjs.com) matchmaker, and three message services (EMQX, HiveMQ and Mosquitto). With the relay switched on, your own site is the fifth. Only usernames, invites, open rooms and connection details go through them, never the game itself or what you say. One that works is enough.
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

This has no relay, everything else works. `npm test` runs the tests: the game rules, whole 8-player games over simulated bad connections, bots against each other, every film of the tutorial, and a room browser with 60 rooms.

## Change things

| What | Where |
| --- | --- |
| Speeds, damage, what drops, how much a power-up gives, the usual loadout, buy time, colours | `src/game/constants.ts` |
| How many blocks it takes to unlock an airstrike | `blocksBefore` in `src/game/constants.ts` |
| Auto clickers: what is on the wheel, for how long, and from how many clicks on | `FATES` in `src/game/constants.ts`, and `EVEN_CLICKS` and `MOST_CLICKS` in `src/input/keyboard.ts` |
| What the sticks and buttons of a controller do at first | `DEFAULT_PAD` in `src/input/gamepad.ts` |
| The modes as they come | `src/game/modes.ts` |
| Teams: names, colours, who starts where | `src/game/teams.ts` |
| Team wipeout: how long it takes until somebody is back, and how long nothing can hurt them | `BACK_TICKS` and `SAFE_TICKS` in `src/game/constants.ts` |
| King of the hill: the time that the host starts with, and the least and the most of it | `DEFAULT_HILL`, `HILL_GOAL` and `HILL_BACK` in `src/app/settings.ts` |
| Bots: how quick, careful and brave each level is | `LEVELS` in `src/game/bots.ts`, and `SKILLS` there for Bomb plant |
| The tutorial: its texts, and its films | `src/ui/Tutorial.tsx` and `src/play/scenes.ts` |
| What the buy menu says and in which column | `src/game/shop.ts` |
| Whether rockets and airstrikes set off bombs too | `CHAIN_REACTION` in `src/game/constants.ts` |
| Maps | `src/game/maps.ts` |
| Bomb plant: weapons, prices, times, money, rules | `src/game/plant.ts` |
| Bomb plant: its maps | `src/game/sites.ts` |
| Pictures | `src/render/sprites.ts` |
| Sounds. The voice lines are the game's own, made with the open voice model Kokoro (Apache 2.0) | `src/audio/` |
| Music. The songs in there are by other musicians and belong to them | `src/audio/music/`, and how they are played in `src/audio/music.ts` |
| Voice chat | `Voice` and `WORKLET` in `src/audio/audio.ts`, and who hears whom in `hears` in `src/app/app.ts` |
| The rules themselves | `src/game/engine.ts` and `src/game/player.ts` |
| Online play | `src/net/` (connection) and `src/play/` (host and guest) |
| The room browser | `src/app/search.ts` and `src/ui/Search.tsx` |
| The relay | `relay/worker.js`, with its door in `functions/relay.js` |
| How the game fills the screen | `src/ui/layout.ts` |
| The installed app: name, icons, starting without internet | `public/manifest.webmanifest`, `public/sw.js` and `src/app/webapp.ts` |

## What was fixed compared to the first version

- Bombs set each other off in a chain.
- Player 4 can play. The number pad keys never worked before.
- Pausing really pauses. Fuses kept burning, so everything went off when you continued.
- Bombs moved by a vortex can be shot again and no longer let you walk through them.
- You can shoot while running. Your own bullets used to destroy each other.
- Nothing that explodes after the last opponent is gone can undo your win.
- Two rockets that meet explode at once instead of only when they overlapped for two frames.
- Bombs set off by a bullet make a sound, and there is no bomb sound when no bomb was placed.
- Everyone moves at the same speed. It used to depend on how fast the screen refreshes.
- Coming back from another tab no longer makes everything jump.
- Keys no longer get stuck when the window loses focus, and work with Shift, Caps Lock and any language layout.
- When you hold two directions, the one you pressed last wins.
- Changing a key can no longer give one key two jobs, and changed keys no longer scroll the page.
- Controls, volume, loadouts and username are remembered.
- The board and the menus fill any window, from a phone to a big monitor.
- On The Tunnels, players can reach each other. Every strip used to be walled off.
- With infinite ammo, bricks no longer drop items that do nothing.
- Alone in practice, you come back after blowing yourself up.
