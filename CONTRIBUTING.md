# Contributing to Hibr

Hibr (حبر) is Waraq's own plugin repository, and it is under Waraq's
license: see [LICENSE](LICENSE) ([العربية](LICENSE.ar.md)) and
[NOTICE.md](NOTICE.md). Read Section 4 of the license before sending
anything: you keep the copyright in your contribution and give the
author a permanent license to use, change and relicense it for any
purpose, including commercially, as part of Waraq or Hibr or on its own.
Every accepted contribution is credited to you.

## Welcome

- **A broken source:** open an issue with the plugin's name and version,
  what you did, and what you saw. Say whether the site itself opens in a
  normal browser.
- **A fix or a new source:** a pull request (steps below).

## Plugins in Hibr

- Hibr's plugins are free to use: no ads, no paid features, no logins
  to get around a paywall.
- A plugin may be ported from another plugin repository only if that
  repository's license allows it (LNReader's plugins are MIT, so they
  can be). Name the source at the top of the file and keep its notice.
- After changing a plugin, bump its `version` and run
  `node tool/sync-index.mjs` so the checksum in `index.min.json` matches.
  The app refuses a plugin whose checksum doesn't.
- Test it in Waraq: run `node plugin-server.mjs` and add the address it
  prints as a repository.

## Sending a pull request

1. Fork Hibr on GitHub and make your change on a branch.
2. Send only code you wrote yourself, or code whose license lets you
   submit it; say where it came from in the pull request.
3. If you have an employer, make sure they don't own code you write in
   your own time, or that they agree to this contribution.
4. Sign off every commit with `git commit -s`.
5. In the pull request, tick the box that says you have read Section 4
   of the license and agree to it. Pull requests without it can't be
   merged.
6. Say how you would like to be credited.

## Not accepted

- Novel text, covers, or other content copied from sites.
- Plugins that charge, show ads, or get around a paywall or login.
- Code from other repositories whose license doesn't allow it.
