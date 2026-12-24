# t3-custom-frontends

Small add-ons for the [T3 Code](https://github.com/pingdotgg/t3code) desktop app, loaded through its **Use Custom Frontend** menu. This repo holds only the add-ons and a build script. The script downloads the T3 Code version you have installed, adds them and builds it.

Not affiliated with T3 Tools.

| Add-on | What it does |
|---|---|
| `pr-threads` | On the Pull requests screen, each row shows the thread working on it, what that thread is doing, and opens it in one click. Finds threads on all your connected machines. |
| `skipper` | A floating chat, bottom right, that manages your threads: names, new threads, settings, archiving. It asks before every change. |

## Set up a Mac

You need T3 Code in Applications, Git, and [Vite+](https://viteplus.dev/guide/) or pnpm.

```sh
git clone https://github.com/balasivagn/t3-custom-frontends.git
cd t3-custom-frontends
./install.sh
```

Then, once per Mac: in T3 Code open **View → Use Custom Frontend…**, paste the path the script prints, and choose **Trust and Use**. A custom frontend runs with your desktop permissions, so only use code you trust.

## Update

Run this after pulling new add-ons, and after T3 Code updates itself:

```sh
git pull && ./install.sh
```

T3 Code reloads by itself when the build finishes. If an add-on does not fit a new T3 Code version, the script stops and keeps your current build.

## Choose add-ons for one Mac

```sh
./install.sh pr-threads   # only this one; remembered on this Mac
./install.sh all          # back to everything
```

## Go back to the normal T3 Code

**View → Restore Bundled Frontend**.

## Add an add-on

```
features/<name>/files/       new files, at their path inside T3 Code
features/<name>/mount.patch  the few lines that hook them into T3 Code's own files
```

Keep the code in `files/` and the patch tiny, so T3 Code updates rarely break it. Only the web UI (`apps/web`) can be changed this way. Server changes need a build of the app itself.

## License

MIT. The patches contain lines from T3 Code, whose license is in [LICENSE-t3code](LICENSE-t3code).
