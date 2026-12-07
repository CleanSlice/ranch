# ee/ — Ranch Enterprise Edition

This folder is where paid features of Ranch live. It is empty today.

Ranch is open core. Everything outside this folder is the core, under the
[Apache License 2.0](../LICENSE): you may run it, change it and ship it. Code
inside this folder is under a [commercial licence](LICENSE) and needs an
agreement with CleanSlice.

## The rule

- A feature that is paid goes here, in full: its API, its data and its UI.
- The core must build, start and pass its tests with this folder removed.
  Nothing outside `ee/` imports from it; the core offers a place to plug in,
  and `ee/` plugs in.
- Moving code from the core into `ee/` takes a decision by CleanSlice, written
  in the pull request that moves it. Code that was released under Apache-2.0
  stays available under Apache-2.0 in the versions that carried it.
